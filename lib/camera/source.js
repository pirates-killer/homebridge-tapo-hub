'use strict';
// One shared reader per camera stream. Tapo cameras serve each RTSP stream to ONE client only
// (a second reader is refused), so live view, snapshots and HomeKit Secure Video all take their
// video from here instead of opening the camera themselves.
//
// One ffmpeg reads the camera (video copied, timestamps re-done on arrival, audio to AAC) and
// writes MPEG-TS. This file splits that into 188-byte packets, keeps the last few groups of
// pictures (each starts at a key frame) and hands the stream to any number of consumers:
//   - 'next': from the next key frame on (live view: no old frames, no added delay)
//   - 'buffer': from the oldest kept key frame that is at least `ms` old (recordings: the seconds
//     before the motion), then live
// Each consumer gets the current PAT/PMT first, so an ffmpeg reading it can start right away.

const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');

const TS = 188;
const H265 = 'the camera sends H.265 video, and Apple Home needs H.264. Choose a lower video quality for this camera in the Tapo app';
const H265_RETRY_MS = 10 * 60_000;
const MONOTONIC = 'setts=pts=max(PTS\\,PREV_OUTPTS+0.001/TB):dts=max(DTS\\,PREV_OUTDTS+0.001/TB)';

/** Header of one TS packet: { pid, start, rai, payloadAt }. */
function tsHeader(p) {
  const pid = ((p[1] & 0x1f) << 8) | p[2];
  const start = Boolean(p[1] & 0x40);
  const afc = (p[3] >> 4) & 3;
  let rai = false;
  let payloadAt = 4;
  if (afc & 2) {
    const len = p[4];
    rai = len > 0 && Boolean(p[5] & 0x40);
    payloadAt = 5 + len;
  }
  return { pid, start, rai, payloadAt: afc & 1 ? payloadAt : TS };
}

/** PAT → PMT pid; PMT → { videoPid, audioPid }. Only what ffmpeg's muxer writes (one program). */
function parsePat(p, h) {
  const s = h.payloadAt + 1 + p[h.payloadAt]; // skip pointer field
  if (p[s] !== 0x00) {return null;}
  return ((p[s + 10] & 0x1f) << 8) | p[s + 11];
}

function parsePmt(p, h) {
  const s = h.payloadAt + 1 + p[h.payloadAt];
  if (p[s] !== 0x02) {return null;}
  const sectionLen = ((p[s + 1] & 0x0f) << 8) | p[s + 2];
  const end = Math.min(s + 3 + sectionLen - 4, TS);
  const infoLen = ((p[s + 10] & 0x0f) << 8) | p[s + 11];
  const out = { videoPid: null, audioPid: null, h265: false };
  for (let i = s + 12 + infoLen; i + 5 <= end;) {
    const type = p[i];
    const pid = ((p[i + 1] & 0x1f) << 8) | p[i + 2];
    const esLen = ((p[i + 3] & 0x0f) << 8) | p[i + 4];
    if (type === 0x1b && out.videoPid === null) {out.videoPid = pid;}
    if (type === 0x24) {out.h265 = true;}
    if ((type === 0x0f || type === 0x11) && out.audioPid === null) {out.audioPid = pid;}
    i += 5 + esLen;
  }
  return out;
}

function sourceArgs(input, { audio = true } = {}) {
  const args = [
    '-hide_banner', '-loglevel', 'error', '-nostats',
    '-rtsp_transport', 'tcp', '-use_wallclock_as_timestamps', '1', '-probesize', '256000', '-analyzeduration', '500000',
    '-i', input,
    '-map', '0:v:0', '-c:v', 'copy', '-bsf:v', `dump_extra,${MONOTONIC}`,
  ];
  if (audio) {args.push('-map', '0:a:0?', '-c:a', 'aac', '-ar', '16000', '-ac', '1', '-b:a', '32k');}
  args.push('-f', 'mpegts', '-muxdelay', '0', '-muxpreload', '0', '-flush_packets', '1', 'pipe:1');
  return args;
}

/**
 * One camera stream, shared. `input()` gives the RTSP url at start time (the camera's IP may
 * change): a string, or a promise of { url, close } (rtsp-relay.js: the url then carries no
 * password, and close() ends the relay with the stream). `redact()` hides the password in errors.
 */
class StreamSource extends EventEmitter {
  constructor({ name, ffmpegPath, input, redact = (s) => s, log, events, audio = true, lingerMs = 20_000, stallMs = 15_000, spawnFn = spawn }) {
    super();
    this.name = name;
    this.ffmpegPath = ffmpegPath;
    this.input = input;
    this.redact = redact;
    this.log = log;
    this.audio = audio;
    this.lingerMs = lingerMs;
    // no video for this long = the camera connection hangs without closing (ffmpeg would wait
    // for ever): the stream is restarted, so live view and recordings don't freeze until a restart
    this.stallMs = stallMs;
    this.events = events || ((m) => log.debug(m)); // lines worth keeping without debug mode
    this.spawnFn = spawnFn;
    this.holders = new Set();
    this.consumers = new Set();
    this.keepMs = 0; // how much to keep: the largest any holder asked for
    this.proc = null;
    this.h265 = false; // the camera sends H.265, which nothing here can use (known until it sends H.264)
    this.reset();
  }

  reset() {
    this.rest = Buffer.alloc(0);
    this.pat = null;
    this.pmt = null;
    this.pmtPid = null;
    this.videoPid = null;
    this.unusable = false; // this run turned out to be H.265
    this.gops = []; // [{ at, packets: Buffer[], bytes }]
    this.startedAt = 0;
    this.videoAt = 0; // last video packet (or the start)
  }

  get running() {return Boolean(this.proc || this.opening);}

  /** Registers a holder (anything that needs the stream running); returns a release function. */
  hold(id, { keepMs = 0 } = {}) {
    this.holders.add(id);
    this.holdKeep = this.holdKeep || new Map();
    this.holdKeep.set(id, keepMs);
    this.keepMs = Math.max(0, ...this.holdKeep.values());
    clearTimeout(this.lingerTimer);
    this.lingerTimer = null;
    if (!this.proc && !this.opening) {this.start();}
    let released = false;
    return () => {
      if (released) {return;}
      released = true;
      this.holders.delete(id);
      this.holdKeep.delete(id);
      this.keepMs = Math.max(0, ...this.holdKeep.values());
      if (!this.holders.size) {
        this.lingerTimer = setTimeout(() => {
          this.lingerTimer = null;
          if (!this.holders.size) {this.stop('nobody watching');}
        }, this.lingerMs);
      }
    };
  }

  start() {
    clearTimeout(this.retryTimer); // a retry that was waiting is this one now
    this.reset();
    this.startedAt = Date.now();
    const gen = (this.gen = (this.gen || 0) + 1);
    let got;
    try {got = this.input();} catch (e) {got = Promise.reject(e);}
    if (typeof got === 'string') {return this.spawnNow(got, null);}
    this.opening = true;
    Promise.resolve(got).then((r) => {
      this.opening = false;
      if (gen !== this.gen || !this.holders.size) {if (r && r.close) {r.close();} return;} // stopped meanwhile
      this.spawnNow(r.url, r.close);
    }, (e) => {
      this.opening = false;
      if (gen !== this.gen) {return;}
      const why = this.redact(`camera stream could not open: ${e && e.message ? e.message : e}`);
      this.log.debug(`${this.name}: ${why}`);
      this.endConsumers(why);
      this.emit('ended', why);
      if (this.holders.size) {
        this.retryTimer = setTimeout(() => {if (this.holders.size && !this.proc && !this.opening) {this.start();}}, 10_000);
      }
    });
  }

  spawnNow(url, closeRelay) {
    const args = sourceArgs(url, { audio: this.audio });
    const proc = this.spawnFn(this.ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    this.proc = proc;
    this.closeRelay = closeRelay;
    this.videoAt = Date.now();
    let stalled = null;
    clearInterval(this.stallTimer);
    if (this.stallMs) {
      this.stallTimer = setInterval(() => {
        if (this.proc !== proc) {return clearInterval(this.stallTimer);}
        const quiet = Date.now() - this.videoAt;
        if (quiet < this.stallMs) {return;}
        stalled = `no video from the camera for ${Math.round(quiet / 1000)} s`;
        this.stalls = (this.stalls || 0) + 1;
        this.log.warn(`${this.name}: ${stalled}, restarting the camera stream`);
        clearInterval(this.stallTimer);
        try {proc.kill('SIGKILL');} catch {} // → 'close' below: consumers end, holders get it back
      }, Math.min(5000, this.stallMs / 3));
      this.stallTimer.unref?.();
    }
    let err = '';
    proc.stderr.on('data', (d) => {err = (err + d).slice(-2000);});
    proc.stdout.on('data', (chunk) => {if (this.proc === proc) {this.onData(chunk);}}); // not what a stopped one still had
    proc.on('error', (e) => {err += e.message;});
    proc.on('close', (code) => {
      if (closeRelay) {closeRelay();}
      if (this.proc !== proc) {return;}
      this.proc = null;
      clearInterval(this.stallTimer);
      let why = stalled || (this.unusable && H265) || (err.trim() ? this.redact(err.trim().split('\n').pop()) : `ffmpeg exited (${code})`);
      if (/Operation not permitted|453|Not Enough Bandwidth/i.test(why)) {
        why = 'camera busy: it serves each stream to one viewer, and something else is using it';
      }
      // ended by itself while something still needs it: worth a line in the log
      (this.holders.size && !this.unusable ? this.events : (m) => this.log.debug(m))(`${this.name}: camera stream ended: ${why}`);
      this.endConsumers(why);
      this.emit('ended', why);
      if (this.holders.size && !this.stopping) {
        // holders that stay (recording) get the stream back; back off a little
        const wait = this.unusable ? H265_RETRY_MS : Date.now() - this.startedAt < 10_000 ? 10_000 : 1000;
        this.retryTimer = setTimeout(() => {if (this.holders.size && !this.proc && !this.opening) {this.start();}}, wait);
      }
      this.stopping = false;
    });
    this.log.debug(`${this.name}: camera stream opened`);
  }

  stop(why = 'stopped') {
    clearTimeout(this.lingerTimer);
    clearTimeout(this.retryTimer);
    clearInterval(this.stallTimer);
    this.gen = (this.gen || 0) + 1; // a relay still opening is closed when it arrives
    this.opening = false;
    if (this.proc) {
      this.stopping = true;
      const p = this.proc;
      this.proc = null;
      this.log.debug(`${this.name}: camera stream closed (${why})`);
      try {p.kill('SIGKILL');} catch {}
      if (this.closeRelay) {this.closeRelay();}
      this.endConsumers(why);
      this.stopping = false;
    }
    this.reset();
  }

  /** Stops for good (plugin shutdown). */
  close() {
    this.holders.clear();
    if (this.holdKeep) {this.holdKeep.clear();}
    this.stop('shutting down');
  }

  endConsumers(why) {
    for (const c of [...this.consumers]) {
      this.consumers.delete(c);
      c.onEnd(why);
    }
  }

  onData(chunk) {
    let buf = this.rest.length ? Buffer.concat([this.rest, chunk]) : chunk;
    // find sync if we lost it
    let off = 0;
    while (off < buf.length && buf[off] !== 0x47) {off++;}
    const out = new Map(); // consumer → Buffer[]
    for (; off + TS <= buf.length; off += TS) {
      if (buf[off] !== 0x47) {
        // resync
        while (off < buf.length && buf[off] !== 0x47) {off++;}
        off -= TS;
        continue;
      }
      const p = Buffer.from(buf.subarray(off, off + TS));
      this.onPacket(p, out);
    }
    this.rest = Buffer.from(buf.subarray(off));
    for (const [c, list] of out) {
      if (list.length) {c.write(list.length === 1 ? list[0] : Buffer.concat(list));}
    }
    buf = null;
  }

  onPacket(p, out) {
    const h = tsHeader(p);
    if (h.pid === 0 && h.start) {
      this.pat = p;
      const pmtPid = parsePat(p, h);
      if (pmtPid !== null) {this.pmtPid = pmtPid;}
      return; // PAT/PMT are sent to each consumer at its start
    }
    if (h.pid === this.pmtPid && h.start) {
      this.pmt = p;
      const m = parsePmt(p, h);
      if (m && m.videoPid !== null) {
        this.videoPid = m.videoPid;
        this.h265 = false;
      } else if (m && m.h265 && this.proc && !this.unusable) {
        if (!this.h265) {this.log.warn(`${this.name}: ${H265}. Until then there is no video; it is tried again every 10 minutes.`);}
        this.h265 = true;
        this.unusable = true;
        try {this.proc.kill('SIGKILL');} catch {} // → 'close': the viewers hear why, holders get a retry later
      }
      return;
    }
    if (h.pid === 0 || h.pid === this.pmtPid) {return;}
    if (h.pid === this.videoPid) {this.videoAt = Date.now();}
    const key = h.pid === this.videoPid && h.start && h.rai;
    if (key) {
      this.gops.push({ at: Date.now(), packets: [], bytes: 0, frames: 0 });
      this.trim();
      this.emit('keyframe');
    }
    const gop = this.gops[this.gops.length - 1];
    if (!gop) {return;} // nothing before the first key frame is useful
    gop.packets.push(p);
    gop.bytes += TS;
    if (h.pid === this.videoPid && h.start) {gop.frames++;} // frames >= 2: the key frame is complete
    for (const c of this.consumers) {
      if (!c.started) {
        if (!key || Date.now() < c.from) {continue;}
        c.started = true;
        out.set(c, [this.pat, this.pmt].filter(Boolean));
      }
      if (!out.has(c)) {out.set(c, []);}
      out.get(c).push(p);
    }
  }

  /** Keeps enough groups of pictures to cover keepMs (always at least the newest one). */
  trim() {
    const now = Date.now();
    while (this.gops.length > 2) {
      // the second-oldest still starts at least keepMs ago → the oldest is not needed
      if (now - this.gops[1].at >= this.keepMs) {this.gops.shift();} else {break;}
    }
    // hard cap: about 30 s at camera bit rates
    let total = this.gops.reduce((n, g) => n + g.bytes, 0);
    while (this.gops.length > 1 && total > 8 * 1024 * 1024) {total -= this.gops.shift().bytes;}
  }

  /** Whether a complete key frame group is there (snapshots can be made from it). */
  hasPicture() {
    return Boolean(this.pat && this.pmt && this.gops.some((g) => g.frames >= 2));
  }

  /**
   * Adds a consumer. `write(buf)` gets TS bytes, `onEnd(why)` when the camera stream ends.
   * mode 'next' = from the next key frame, not before the time `from` (Date.now() style);
   * 'buffer' = from `ms` back (a key frame), then live.
   * Returns a function that removes it.
   */
  consume({ write, onEnd, mode = 'next', ms = 0, from = 0 }) {
    const c = { write, onEnd, from, started: false };
    if (mode === 'buffer' && this.gops.length && this.pat && this.pmt) {
      const since = Date.now() - ms;
      let i = this.gops.length - 1;
      while (i > 0 && this.gops[i].at > since) {i--;}
      // the newest group is still being filled: everything up to now goes out, the rest live
      const parts = [this.pat, this.pmt];
      for (let j = i; j < this.gops.length; j++) {parts.push(...this.gops[j].packets);}
      c.started = true;
      write(Buffer.concat(parts));
    }
    this.consumers.add(c);
    return () => {this.consumers.delete(c);};
  }

  /** The newest complete group of pictures (with PAT/PMT) for a still picture, or null. */
  lastPicture() {
    if (!this.pat || !this.pmt) {return null;}
    const g = [...this.gops].reverse().find((x) => x.frames >= 2);
    return g ? Buffer.concat([this.pat, this.pmt, ...g.packets]) : null;
  }
}

module.exports = { StreamSource, sourceArgs, tsHeader, parsePat, parsePmt, MONOTONIC, TS };
