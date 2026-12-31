'use strict';
// Live view and snapshots for Tapo cameras through ffmpeg.
// Video is COPIED from the camera's RTSP stream (H.264 already; small computers like a Pi 5 have
// no H.264 encoder, so re-encoding is not an option). Only the audio is converted:
// G.711 A-law 8 kHz from the camera → AAC → AAC-ELD (or Opus) for Apple Home, which costs very little.
// The camera serves each stream to one client only, so everything here reads the shared
// StreamSource (source.js) instead of the camera: several viewers, snapshots and recording at once.

const { spawn, execFile } = require('node:child_process');
const { openRelay } = require('./rtsp-relay');
const dgram = require('node:dgram');
const fs = require('node:fs');
const path = require('node:path');
const { SrtcpReader, parseRtcp } = require('./rtcp');
const { StreamSource } = require('./source');
const { CameraRecorder } = require('./recorder');
const { NO_FILE, mismatch } = require('./ffmpeg-fix');

const FFMPEG_PLACES = ['/usr/local/bin', '/usr/bin', '/opt/homebrew/bin'];
const FFMPEG_EXE = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
const PREPARED_MS = 60_000; // Home asked for a live view and then never started it
// Home hears "started" after ANSWER_MS (time for ffmpeg to fail first). Video sent before the viewer
// is ready is lost, and a copied stream can't make a new full picture when asked: the view then
// stays broken until the camera's next one (2 s on a C200). So the first picture waits a little.
const ANSWER_MS = 300;
const VIEWER_READY_MS = 700;
const FFMPEG_TIMEOUT_MS = 30_000; // a small Pi that is still starting everything else can be slow

/** The file itself is the problem (another ffmpeg would work), not its permissions or a slow start. */
const isBroken = (err) => !err.killed && (Boolean(err.signal) || err.code === 'ENOEXEC' || err.code === 'ENOENT');

/** Why running ffmpeg failed, in words for the log (err from execFile). */
function ffmpegProblem(err, stderr, timeoutMs, file) {
  const wrong = isBroken(err) && mismatch(file);
  if (wrong) {return `it ${err.signal ? `crashes when started (${err.signal})` : 'cannot start'}: ${wrong}`;}
  if (err.killed) {return `no answer within ${Math.round(timeoutMs / 1000)} s`;}
  if (err.signal) {return `it crashes when started (${err.signal}); this ffmpeg may be damaged or not made for this computer`;}
  if (err.code === 'EACCES') {return 'the user Homebridge runs as may not run it (check the file\'s permissions)';}
  if (err.code === 'ENOEXEC') {return 'it is damaged or not made for this computer';}
  // the file is there (checked before): what is missing is the loader it was built for
  if (err.code === 'ENOENT') {return 'it cannot start (made for another system)';}
  if (typeof err.code === 'number') {return `it ends with an error (${String(stderr || '').trim().split('\n').pop().slice(0, 200) || `code ${err.code}`})`;}
  return err.message;
}

/** Files to try, in order: the path from the settings (file or folder), PATH, the usual places. */
function ffmpegCandidates(preferred, dirs) {
  const wanted = String(preferred || '').trim();
  const list = wanted ? [wanted] : [];
  for (const d of dirs || [...(process.env.PATH || '').split(path.delimiter), ...FFMPEG_PLACES]) {
    if (d) {list.push(path.join(d, FFMPEG_EXE));}
  }
  return { wanted, list };
}

/**
 * Finds an ffmpeg that runs, and which audio encoders it has: { path, aacEld, opus, version } or
 * null. `tried` collects { path, why } for each one that is there but can't be used, and for the
 * path from the settings also when nothing is there. `broken: true`: the file itself is no good.
 */
async function probeFfmpeg(preferred, { tried = [], dirs, timeoutMs = FFMPEG_TIMEOUT_MS } = {}) {
  const { wanted, list } = ffmpegCandidates(preferred, dirs);
  const seen = new Set();
  for (const entry of list) {
    let file = entry;
    let real;
    try {
      // a folder is fine too: look for ffmpeg in it
      if (fs.statSync(file).isDirectory()) {file = path.join(file, FFMPEG_EXE);}
      real = fs.realpathSync(file);
      if (!fs.statSync(real).isFile()) {throw new Error('not a file');}
    } catch {
      if (entry === wanted) {tried.push({ path: file, why: NO_FILE });}
      continue;
    }
    if (seen.has(real)) {continue;}
    seen.add(real);
    const run = (args) => new Promise((resolve) => {
      execFile(file, args, { timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 4 << 20 }, (err, stdout, stderr) => resolve({ err, stdout: String(stdout || ''), stderr }));
    });
    const enc = await run(['-hide_banner', '-encoders']);
    if (enc.err || !enc.stdout) {
      tried.push({ path: file, why: enc.err ? ffmpegProblem(enc.err, enc.stderr, timeoutMs, real) : 'it gives no answer (is it really ffmpeg?)', ...(enc.err && isBroken(enc.err) && { broken: true }) });
      continue;
    }
    const ver = await run(['-version']);
    return { path: file, aacEld: /\blibfdk_aac\b/.test(enc.stdout), opus: /\blibopus\b/.test(enc.stdout), version: ver.err ? '' : ver.stdout.split('\n')[0] };
  }
  return null;
}

/** One sentence for the log and the settings page: why there is no usable ffmpeg. */
function ffmpegHelp(tried) {
  if (!tried.length) {return 'ffmpeg was not found on this computer.';}
  return `No usable ffmpeg: ${tried.map((t) => `${t.path}: ${t.why}`).join('; ')}.`;
}

/** The camera's RTSP path for 'hd' (stream1, 1080p) or 'sd' (stream2). */
const streamPath = (which) => (which === 'sd' ? 'stream2' : 'stream1');

/**
 * The full url WITH the login. Never given to ffmpeg (its command line is readable by every
 * account): ffmpeg gets a relay url instead (rtsp-relay.js). Kept for tests and tools.
 */
function rtspUrl(cam, which) {
  const u = encodeURIComponent(cam.username);
  const p = encodeURIComponent(cam.password);
  return `rtsp://${u}:${p}@${cam.ip}:${cam.rtspPort || 554}/${streamPath(which)}`;
}

/**
 * Which camera stream for a requested size: 'hd' (1080p) for 720 lines and up, else 'sd' (720p).
 * Measured on a C200: the SD stream delivers only ~17 of its 25 frames a second, with pauses,
 * while HD runs at a steady 25; so SD is only for the small tiles.
 */
function pickStream(height, setting = 'auto') {
  if (setting === 'hd' || setting === 'sd') {return setting;}
  return height >= 720 ? 'hd' : 'sd';
}

const redact = (s, cam) => String(s).split(encodeURIComponent(cam.password)).join('***').split(cam.password).join('***');

/**
 * ffmpeg arguments for one live view session (pure: tested without a camera). The input is the
 * shared stream (MPEG-TS on stdin) from the next key frame on, timestamps already fixed there.
 */
function streamArgs({ session, video, audio, audioCodec }) {
  const args = [
    '-hide_banner', '-loglevel', 'error', '-nostats',
    '-f', 'mpegts', '-probesize', '100000', '-analyzeduration', '300000', '-i', 'pipe:0',
    // video: copied as it comes (SPS/PPS are repeated on every key frame by the source)
    '-map', '0:v:0', '-c:v', 'copy',
    '-payload_type', String(video.pt), '-ssrc', String(session.videoSsrc),
    '-f', 'rtp', '-srtp_out_suite', 'AES_CM_128_HMAC_SHA1_80', '-srtp_out_params', session.videoSrtp.toString('base64'),
    `srtp://${session.address}:${session.videoPort}?rtcpport=${session.videoPort}&pkt_size=${video.mtu || 1316}`,
  ];
  if (audio && audioCodec) {
    const rate = Number(audio.sample_rate) || 16;
    args.push('-map', '0:a:0?');
    if (audioCodec === 'aac-eld') {
      args.push('-c:a', 'libfdk_aac', '-profile:a', 'aac_eld', '-flags', '+global_header');
    } else {
      args.push('-c:a', 'libopus', '-application', 'lowdelay', '-frame_duration', String(audio.packet_time || 20));
    }
    args.push('-ar', `${rate}k`, '-b:a', `${audio.max_bit_rate || 24}k`, '-ac', '1',
      '-payload_type', String(audio.pt), '-ssrc', String(session.audioSsrc),
      '-f', 'rtp', '-srtp_out_suite', 'AES_CM_128_HMAC_SHA1_80', '-srtp_out_params', session.audioSrtp.toString('base64'),
      `srtp://${session.address}:${session.audioPort}?rtcpport=${session.audioPort}&pkt_size=188`);
  }
  return args;
}

/** ffmpeg arguments: one key frame group (MPEG-TS on stdin) → one JPEG. */
function snapshotArgs(width) {
  return [
    '-hide_banner', '-loglevel', 'error', '-f', 'mpegts', '-probesize', '2000000', '-analyzeduration', '2000000',
    '-i', 'pipe:0', '-an', '-frames:v', '1', '-vf', `scale=${Math.max(160, Math.min(1920, Number(width) || 640))}:-2`,
    '-q:v', '4', '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1',
  ];
}

/** Binds a UDP socket on a free port (kept open: the phone's RTCP arrives on it). */
function freeUdp(ipv6) {
  return new Promise((resolve, reject) => {
    const s = dgram.createSocket(ipv6 ? 'udp6' : 'udp4');
    s.on('error', reject); // stays: a later error must not stop the bridge
    s.bind(0, () => resolve(s));
  });
}

/**
 * HAP CameraStreamingDelegate for one camera. `cam` is a live object { ip, username, password,
 * name } that the platform keeps up to date (IP changes, account).
 */
class CameraStreamer {
  constructor({ hap, cam, ffmpeg, log, events, settings = {}, spawnSource }) {
    this.spawnSource = spawnSource; // tests: a stand-in for the camera
    this.hap = hap;
    this.cam = cam;
    this.ffmpeg = ffmpeg; // from probeFfmpeg
    this.log = log;
    // motion, recordings, stream trouble: the lines worth keeping without debug mode
    this.events = events || ((m) => log.debug(m));
    this.settings = settings; // { stream: auto|hd|sd, audio: bool, recording: bool }
    this.sources = {};
    this.recorder = settings.recording !== false && ffmpeg ? new CameraRecorder({ hap, streamer: this }) : null;
    this.motionService = null; // set by the accessory before controllerOptions(): the recording trigger
    this.pending = new Map();
    this.sessions = new Map();
    this.lastSnapshot = null;
    this.snapshotAt = 0;
    this.snapshotting = null;
  }

  redact(text) {return redact(text, this.cam);}

  pick(height) {return pickStream(height, this.settings.stream);}

  /** The shared reader of the camera's 'hd' or 'sd' stream (opened while anything holds it). */
  source(which) {
    if (!this.sources[which]) {
      this.sources[which] = new StreamSource({
        name: `${this.cam.name} ${which.toUpperCase()}`,
        ffmpegPath: this.ffmpeg.path,
        // ffmpeg reads the camera through a one-time local relay: no password on its command line
        input: () => openRelay({
          host: this.cam.ip, port: this.cam.rtspPort || 554, path: streamPath(which),
          username: this.cam.username, password: this.cam.password, log: this.log,
        }),
        redact: (t) => this.redact(t),
        log: this.log,
        events: this.events,
        audio: this.settings.audio !== false,
        ...(this.spawnSource ? { spawnFn: this.spawnSource } : {}),
      });
    }
    return this.sources[which];
  }

  get audioCodec() {
    if (this.settings.audio === false || !this.ffmpeg) {return null;}
    return this.ffmpeg.aacEld ? 'aac-eld' : this.ffmpeg.opus ? 'opus' : null;
  }

  /** Options for hap.CameraController. */
  controllerOptions() {
    const { hap } = this;
    const codecs = [];
    if (this.audioCodec === 'aac-eld') {
      codecs.push({ type: hap.AudioStreamingCodecType.AAC_ELD, samplerate: hap.AudioStreamingSamplerate.KHZ_16 });
    } else if (this.audioCodec === 'opus') {
      codecs.push({ type: hap.AudioStreamingCodecType.OPUS, samplerate: [hap.AudioStreamingSamplerate.KHZ_16, hap.AudioStreamingSamplerate.KHZ_24] });
    }
    return {
      cameraStreamCount: 2,
      delegate: this,
      streamingOptions: {
        supportedCryptoSuites: [hap.SRTPCryptoSuites.AES_CM_128_HMAC_SHA1_80],
        video: {
          codec: {
            profiles: [hap.H264Profile.BASELINE, hap.H264Profile.MAIN, hap.H264Profile.HIGH],
            levels: [hap.H264Level.LEVEL3_1, hap.H264Level.LEVEL3_2, hap.H264Level.LEVEL4_0],
          },
          // the camera sends 1080p or 720p at its own frame rate; these are what Home may ask for
          resolutions: [
            [1920, 1080, 30], [1280, 720, 30], [640, 360, 30], [480, 270, 30], [320, 180, 30],
            [1280, 960, 30], [1024, 768, 30], [640, 480, 30], [480, 360, 30], [320, 240, 15],
          ],
        },
        audio: codecs.length ? { codecs } : undefined,
      },
      recording: this.recorder ? { options: this.recorder.options(), delegate: this.recorder } : undefined,
      sensors: this.recorder && this.motionService ? { motion: this.motionService } : undefined,
    };
  }

  // -------------------------------------------------------------- snapshots

  handleSnapshotRequest(request, callback) {
    this.snapshot(request.width).then((jpg) => callback(undefined, jpg), (err) => {
      this.log.debug(`${this.cam.name}: snapshot failed: ${err.message}`);
      if (this.lastSnapshot) {callback(undefined, this.lastSnapshot);}
      else {callback(err);}
    });
  }

  /**
   * One JPEG, shared by concurrent requests, cached for 8 s. Taken from a stream that is already
   * open (live view, recording), else the SD stream is opened for it (and kept a little while:
   * Home asks again every 10 s while the app is open).
   */
  snapshot(width = 640) {
    if (this.lastSnapshot && Date.now() - this.snapshotAt < 8000) {return Promise.resolve(this.lastSnapshot);}
    if (this.snapshotting) {return this.snapshotting;}
    if (!this.ffmpeg) {return Promise.reject(new Error('ffmpeg is not installed'));}
    if (!this.cam.ip) {return Promise.reject(new Error('camera not found on the network yet'));}
    this.snapshotting = this.pictureData().then((ts) => this.decode(ts, width)).then((jpg) => {
      this.lastSnapshot = jpg;
      this.snapshotAt = Date.now();
      return jpg;
    }).finally(() => {this.snapshotting = null;});
    return this.snapshotting;
  }

  /** A complete key frame group from an open stream, or from the SD stream opened for it. */
  async pictureData() {
    for (const w of ['hd', 'sd']) {
      const src = this.sources[w];
      if (src && src.running && src.hasPicture()) {return src.lastPicture();}
    }
    const src = this.source('sd');
    const release = src.hold('snapshot');
    try {
      await new Promise((resolve, reject) => {
        const t0 = Date.now();
        const check = () => {
          if (src.hasPicture()) {return done(resolve);}
          if (Date.now() - t0 > 9000) {return done(() => reject(new Error('no picture from the camera within 9 s')));}
        };
        const timer = setInterval(check, 100);
        const onEnded = (why) => done(() => reject(new Error(why)));
        src.on('ended', onEnded);
        function done(fn) {
          clearInterval(timer);
          src.off('ended', onEnded);
          fn();
        }
      });
      return src.lastPicture();
    } finally {
      release();
    }
  }

  decode(ts, width) {
    return new Promise((resolve, reject) => {
      const p = spawn(this.ffmpeg.path, snapshotArgs(width), { stdio: ['pipe', 'pipe', 'pipe'] });
      const chunks = [];
      let err = '';
      const timer = setTimeout(() => p.kill('SIGKILL'), 9000);
      p.stdout.on('data', (c) => chunks.push(c));
      p.stderr.on('data', (c) => (err += c));
      p.stdin.on('error', () => {});
      p.on('error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
      p.on('close', (code) => {
        clearTimeout(timer);
        const jpg = Buffer.concat(chunks);
        if (jpg.length > 1000) {resolve(jpg);} else {reject(new Error(this.redact(err.trim().split('\n').pop() || `ffmpeg exited with ${code}`)));}
      });
      p.stdin.end(ts);
    });
  }

  // -------------------------------------------------------------- live view

  async prepareStream(request, callback) {
    try {
      const ipv6 = request.addressVersion === 'ipv6';
      const videoSock = await freeUdp(ipv6);
      const audioSock = await freeUdp(ipv6);
      const { CameraController } = this.hap;
      const s = {
        address: request.targetAddress,
        videoPort: request.video.port,
        videoSrtp: Buffer.concat([request.video.srtp_key, request.video.srtp_salt]),
        videoSsrc: CameraController.generateSynchronisationSource(),
        audioPort: request.audio.port,
        audioSrtp: Buffer.concat([request.audio.srtp_key, request.audio.srtp_salt]),
        audioSsrc: CameraController.generateSynchronisationSource(),
        videoSock,
        audioSock,
      };
      this.pending.set(request.sessionID, s);
      s.expire = setTimeout(() => this.stopSession(request.sessionID, 'never started'), PREPARED_MS);
      s.expire.unref();
      callback(undefined, {
        video: { port: videoSock.address().port, ssrc: s.videoSsrc, srtp_key: request.video.srtp_key, srtp_salt: request.video.srtp_salt },
        audio: { port: audioSock.address().port, ssrc: s.audioSsrc, srtp_key: request.audio.srtp_key, srtp_salt: request.audio.srtp_salt },
      });
    } catch (err) {
      callback(err);
    }
  }

  handleStreamRequest(request, callback) {
    const { StreamRequestTypes } = this.hap;
    if (request.type === StreamRequestTypes.START) {
      this.start(request, callback);
    } else if (request.type === StreamRequestTypes.RECONFIGURE) {
      // a copied stream can't change size or bit rate on the fly; keep going
      const v = request.video || {};
      this.log.debug(`${this.cam.name}: Home asks for ${v.width}x${v.height}@${v.fps}, ≤${v.max_bit_rate} kbit/s (stream is copied, unchanged)`);
      callback();
    } else {
      this.stopSession(request.sessionID, 'stopped by Home');
      callback();
    }
  }

  start(request, callback) {
    const s = this.pending.get(request.sessionID);
    this.pending.delete(request.sessionID);
    if (!s) {return callback(new Error('unknown session'));}
    clearTimeout(s.expire);
    if (!this.ffmpeg) {
      this.closeSockets(s);
      return callback(new Error('ffmpeg is not installed'));
    }
    const which = this.pick(request.video.height);
    const args = streamArgs({ session: s, video: request.video, audio: request.audio, audioCodec: this.audioCodec });
    const src = this.source(which);
    this.log.debug(`${this.cam.name}: live view ${which} for ${request.video.width}x${request.video.height}@${request.video.fps} (≤${request.video.max_bit_rate} kbit/s asked) → ${s.address}${src.running ? ' (stream already open)' : ''}`);
    const p = spawn(this.ffmpeg.path, args, { stdio: ['pipe', 'ignore', 'pipe'] });
    s.process = p;
    p.stdin.on('error', () => {});
    s.release = src.hold(`live-${request.sessionID}`);
    s.started = Date.now();
    s.unfeed = src.consume({
      mode: 'next',
      from: s.started + ANSWER_MS + VIEWER_READY_MS,
      write: (buf) => {
        s.firstVideo ??= Date.now();
        if (p.stdin.writable) {p.stdin.write(buf);}
        if (p.stdin.writableLength > 8 * 1024 * 1024) {
          this.stopSession(request.sessionID, 'viewer fell behind');
          this.controller?.forceStopStreamingSession(request.sessionID);
        }
      },
      onEnd: (why) => {
        if (this.sessions.get(request.sessionID) === s) {
          this.log.warn(`${this.cam.name}: live view ended: ${why}`);
          this.stopSession(request.sessionID, why);
          this.controller?.forceStopStreamingSession(request.sessionID);
        }
      },
    });
    let err = '';
    let answered = false;
    p.stderr.on('data', (c) => {err = (err + c).slice(-2000);});
    p.on('error', (e) => {
      if (!answered) {answered = true; callback(e);}
    });
    p.on('close', (code, signal) => {
      if (this.sessions.get(request.sessionID) === s) {
        this.sessions.delete(request.sessionID);
        this.closeSockets(s);
        if (!s.stopping) {
          const why = redact(err.trim().split('\n').pop() || `ffmpeg ended (${code ?? signal})`, this.cam);
          this.log.warn(`${this.cam.name}: live view ended: ${why}`);
          this.controller?.forceStopStreamingSession(request.sessionID);
        }
      }
    });
    // the phone sends RTCP reports every few seconds while it watches; none for 20 s = it's gone
    s.lastRtcp = Date.now();
    s.stats = { reports: 0, lost: 0, fraction: 0, jitterMs: 0, pli: 0, fir: 0, firstSeq: null, highestSeq: 0, bad: 0 };
    let reader = null;
    try {reader = new SrtcpReader(s.videoSrtp);} catch {}
    s.videoSock.on('message', (msg) => {
      s.lastRtcp = Date.now();
      s.firstRtcp ??= s.lastRtcp;
      if (reader) {this.readReport(s, reader, msg);}
    });
    s.statsTimer = setInterval(() => this.log.debug(`${this.cam.name}: live view on the phone: ${this.describeStats(s)}`), 10_000);
    s.watchdog = setInterval(() => {
      if (Date.now() - s.lastRtcp > 20_000) {
        this.stopSession(request.sessionID, 'no answer from the viewer');
        this.controller?.forceStopStreamingSession(request.sessionID);
      }
    }, 5000);
    this.sessions.set(request.sessionID, s);
    // HAP wants an answer quickly; ffmpeg reports problems on its own later
    setTimeout(() => {
      if (!answered) {answered = true; callback();}
    }, ANSWER_MS);
  }

  /** One SRTCP packet from the phone: keep its reception report about our video. */
  readReport(s, reader, msg) {
    const plain = reader.decrypt(msg);
    if (!plain) {
      s.stats.bad++;
      return;
    }
    const r = parseRtcp(plain);
    s.stats.pli += r.pli;
    s.stats.fir += r.fir;
    const rep = r.reports.find((x) => x.ssrc === s.videoSsrc);
    if (!rep) {return;}
    const st = s.stats;
    st.reports++;
    if (st.firstSeq === null) {st.firstSeq = rep.highestSeq;}
    st.highestSeq = rep.highestSeq;
    st.lost = rep.lost;
    st.fraction = Math.max(st.fraction, rep.fractionLost);
    st.jitterMs = Math.round(rep.jitter / 90);
  }

  describeStats(s) {
    const st = s.stats;
    if (!st || !st.reports) {return st && st.bad ? `no readable reports (${st.bad} unreadable)` : 'no reports yet';}
    const expected = Math.max(1, st.highestSeq - (st.firstSeq || 0));
    return `${st.lost} packets lost so far (worst interval ${Math.round(st.fraction * 100)} %), `
      + `jitter ${st.jitterMs} ms, ${st.pli} picture-lost requests${st.fir ? `, ${st.fir} full-frame requests` : ''}, ~${expected} packets in reports`;
  }

  stopSession(id, why) {
    const s = this.sessions.get(id) || this.pending.get(id);
    this.pending.delete(id);
    if (!s) {return;}
    this.sessions.delete(id);
    s.stopping = true;
    const since = (at) => (at ? `${at - s.started} ms` : '- (none)');
    clearTimeout(s.expire);
    clearInterval(s.watchdog);
    if (s.process) {
      try {s.process.stdin.end();} catch {}
      s.process.kill('SIGTERM');
      setTimeout(() => s.process.kill('SIGKILL'), 2000).unref();
      this.log.debug(`${this.cam.name}: live view stopped (${why}) after ${Math.round((Date.now() - s.started) / 1000)} s; `
        + `first picture after ${since(s.firstVideo)}, first word from the viewer after ${since(s.firstRtcp)}; phone reported: ${this.describeStats(s)}`);
    }
    this.closeSockets(s);
  }

  closeSockets(s) {
    if (s.unfeed) {s.unfeed(); s.unfeed = null;}
    if (s.release) {s.release(); s.release = null;}
    clearInterval(s.watchdog);
    clearInterval(s.statsTimer);
    for (const sock of [s.videoSock, s.audioSock]) {
      try {sock.close();} catch {}
    }
  }

  stopAll() {
    for (const id of [...this.sessions.keys(), ...this.pending.keys()]) {this.stopSession(id, 'shutdown');}
    if (this.recorder) {this.recorder.stop();}
    for (const src of Object.values(this.sources)) {src.close();}
  }
}

module.exports = { CameraStreamer, probeFfmpeg, ffmpegHelp, streamArgs, snapshotArgs, rtspUrl, pickStream, redact };
