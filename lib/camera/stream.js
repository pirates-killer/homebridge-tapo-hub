'use strict';
// Live view and snapshots for Tapo cameras through ffmpeg.
// Video is COPIED from the camera's RTSP stream (H.264 already; small computers like a Pi 5 have
// no H.264 encoder, so re-encoding is not an option). Only the audio is converted:
// G.711 A-law 8 kHz from the camera → AAC-ELD (or Opus) for Apple Home, which costs very little.

const { spawn, execFile } = require('node:child_process');
const dgram = require('node:dgram');
const fs = require('node:fs');
const { SrtcpReader, parseRtcp } = require('./rtcp');

/** Bitstream filter: each timestamp at least 1 ms after the previous one. */
const MONOTONIC = 'setts=pts=max(PTS\\,PREV_OUTPTS+0.001/TB):dts=max(DTS\\,PREV_OUTDTS+0.001/TB)';

const FFMPEG_CANDIDATES = ['ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg', '/opt/homebrew/bin/ffmpeg'];

/** Finds ffmpeg and which audio encoders it has: { path, aacEld, opus, version } or null. */
async function probeFfmpeg(preferred) {
  const list = preferred ? [preferred] : FFMPEG_CANDIDATES;
  for (const p of list) {
    if (p.startsWith('/') && !fs.existsSync(p)) {continue;}
    const out = await new Promise((resolve) => {
      execFile(p, ['-hide_banner', '-encoders'], { timeout: 10_000, maxBuffer: 4 << 20 }, (err, stdout) => resolve(err ? null : stdout));
    });
    if (!out) {continue;}
    const version = await new Promise((resolve) => {
      execFile(p, ['-version'], { timeout: 10_000 }, (err, stdout) => resolve(err ? '' : String(stdout).split('\n')[0]));
    });
    return { path: p, aacEld: /\blibfdk_aac\b/.test(out), opus: /\blibopus\b/.test(out), version };
  }
  return null;
}

function rtspUrl(cam, which) {
  const u = encodeURIComponent(cam.username);
  const p = encodeURIComponent(cam.password);
  return `rtsp://${u}:${p}@${cam.ip}:${cam.rtspPort || 554}/${which === 'sd' ? 'stream2' : 'stream1'}`;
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

/** ffmpeg arguments for one live view session (pure: tested without a camera). */
function streamArgs({ input, session, video, audio, audioCodec }) {
  const args = [
    '-hide_banner', '-loglevel', 'error', '-nostats',
    // Tapo cameras stamp frames irregularly (about a third repeat or go backwards in time); copied
    // as they are, the iPhone freezes the picture after a few seconds. Arrival time instead, plus a
    // guard that never lets a timestamp go backwards, fixes that without re-encoding.
    '-rtsp_transport', 'tcp', '-use_wallclock_as_timestamps', '1', '-probesize', '256000', '-analyzeduration', '500000',
    '-i', input,
    // video: copied as it comes; SPS/PPS repeated on every key frame so the phone can start anywhere
    '-map', '0:v:0', '-c:v', 'copy', '-bsf:v', `dump_extra,${MONOTONIC}`,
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

function snapshotArgs(input, width) {
  return [
    '-hide_banner', '-loglevel', 'error', '-rtsp_transport', 'tcp', '-probesize', '256000', '-analyzeduration', '500000',
    '-i', input, '-an', '-frames:v', '1', '-vf', `scale=${Math.max(160, Math.min(1920, Number(width) || 640))}:-2`,
    '-q:v', '4', '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1',
  ];
}

/** Binds a UDP socket on a free port (kept open: the phone's RTCP arrives on it). */
function freeUdp(ipv6) {
  return new Promise((resolve, reject) => {
    const s = dgram.createSocket(ipv6 ? 'udp6' : 'udp4');
    s.once('error', reject);
    s.bind(0, () => resolve(s));
  });
}

/**
 * HAP CameraStreamingDelegate for one camera. `cam` is a live object { ip, username, password,
 * name } that the platform keeps up to date (IP changes, account).
 */
class CameraStreamer {
  constructor({ hap, cam, ffmpeg, log, settings = {} }) {
    this.hap = hap;
    this.cam = cam;
    this.ffmpeg = ffmpeg; // from probeFfmpeg
    this.log = log;
    this.settings = settings; // { stream: auto|hd|sd, audio: bool }
    this.pending = new Map();
    this.sessions = new Map();
    this.lastSnapshot = null;
    this.snapshotAt = 0;
    this.snapshotting = null;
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

  /** One JPEG from the small stream; shared by concurrent requests, cached for 8 s. */
  snapshot(width = 640) {
    if (this.lastSnapshot && Date.now() - this.snapshotAt < 8000) {return Promise.resolve(this.lastSnapshot);}
    if (this.snapshotting) {return this.snapshotting;}
    if (!this.ffmpeg) {return Promise.reject(new Error('ffmpeg is not installed'));}
    if (!this.cam.ip) {return Promise.reject(new Error('camera not found on the network yet'));}
    this.snapshotting = new Promise((resolve, reject) => {
      const p = spawn(this.ffmpeg.path, snapshotArgs(rtspUrl(this.cam, 'sd'), width), { stdio: ['ignore', 'pipe', 'pipe'] });
      const chunks = [];
      let err = '';
      const timer = setTimeout(() => p.kill('SIGKILL'), 9000);
      p.stdout.on('data', (c) => chunks.push(c));
      p.stderr.on('data', (c) => (err += c));
      p.on('error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
      p.on('close', (code) => {
        clearTimeout(timer);
        const jpg = Buffer.concat(chunks);
        if (jpg.length > 1000) {
          this.lastSnapshot = jpg;
          this.snapshotAt = Date.now();
          resolve(jpg);
        } else {
          reject(new Error(redact(err.trim().split('\n').pop() || `ffmpeg exited with ${code}`, this.cam)));
        }
      });
    }).finally(() => {this.snapshotting = null;});
    return this.snapshotting;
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
    if (!this.ffmpeg) {return callback(new Error('ffmpeg is not installed'));}
    const which = pickStream(request.video.height, this.settings.stream);
    const args = streamArgs({ input: rtspUrl(this.cam, which), session: s, video: request.video, audio: request.audio, audioCodec: this.audioCodec });
    this.log.debug(`${this.cam.name}: live view ${which} for ${request.video.width}x${request.video.height}@${request.video.fps} (≤${request.video.max_bit_rate} kbit/s asked) → ${s.address}`);
    const p = spawn(this.ffmpeg.path, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    s.process = p;
    s.started = Date.now();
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
    }, 300);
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
    clearInterval(s.watchdog);
    if (s.process) {
      s.process.kill('SIGTERM');
      setTimeout(() => s.process.kill('SIGKILL'), 2000).unref();
      this.log.debug(`${this.cam.name}: live view stopped (${why}) after ${Math.round((Date.now() - s.started) / 1000)} s; phone reported: ${this.describeStats(s)}`);
    }
    this.closeSockets(s);
  }

  closeSockets(s) {
    clearInterval(s.watchdog);
    clearInterval(s.statsTimer);
    for (const sock of [s.videoSock, s.audioSock]) {
      try {sock.close();} catch {}
    }
  }

  stopAll() {
    for (const id of [...this.sessions.keys(), ...this.pending.keys()]) {this.stopSession(id, 'shutdown');}
  }
}

module.exports = { CameraStreamer, probeFfmpeg, streamArgs, snapshotArgs, rtspUrl, pickStream, redact };
