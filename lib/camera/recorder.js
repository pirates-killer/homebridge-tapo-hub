'use strict';
// HomeKit Secure Video for a Tapo camera (HAP CameraRecordingDelegate).
//
// While recording is on in Apple Home, the camera's stream stays open (shared, see source.js)
// and the last few seconds are kept in memory. When the camera reports motion, the home hub asks
// for the recording: a fresh ffmpeg turns those seconds plus what follows into fragmented MP4
// (video copied, audio to AAC), one fragment per key frame, which HAP sends to the hub.

const { spawn } = require('node:child_process');

const RATES = [8000, 16000, 24000, 32000, 44100, 48000]; // AudioRecordingSamplerate → Hz
const MAX_RECORDING_MS = 3 * 60_000; // a recording never runs longer than this

/** ffmpeg arguments: MPEG-TS on stdin → fragmented MP4 on stdout (pure: tested without a camera). */
function recordArgs({ audio = null } = {}) {
  const args = [
    '-hide_banner', '-loglevel', 'error', '-nostats',
    '-f', 'mpegts', '-probesize', '500000', '-analyzeduration', '500000', '-i', 'pipe:0',
    '-map', '0:v:0', '-c:v', 'copy',
  ];
  if (audio) {
    args.push('-map', '0:a:0?');
    if (audio.eld) {args.push('-c:a', 'libfdk_aac', '-profile:a', 'aac_eld');} else {args.push('-c:a', 'aac', '-profile:a', 'aac_low');}
    args.push('-ar', String(audio.rate), '-ac', '1', '-b:a', `${audio.kbps}k`);
  } else {
    args.push('-an');
  }
  args.push('-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof+skip_sidx+skip_trailer',
    '-flush_packets', '1', 'pipe:1');
  return args;
}

/** Splits an MP4 byte stream into top-level boxes. push(chunk) → [{ type, data }]. */
class BoxSplitter {
  constructor() {this.buf = Buffer.alloc(0);}
  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const out = [];
    for (;;) {
      if (this.buf.length < 8) {break;}
      let size = this.buf.readUInt32BE(0);
      const type = this.buf.toString('latin1', 4, 8);
      if (size === 1) {
        if (this.buf.length < 16) {break;}
        size = Number(this.buf.readBigUInt64BE(8));
      }
      if (size < 8) {throw new Error(`bad MP4 box ${type} (${size} bytes)`);}
      if (this.buf.length < size) {break;}
      out.push({ type, data: this.buf.subarray(0, size) });
      this.buf = this.buf.subarray(size);
    }
    return out;
  }
}

/** Boxes → packets: ftyp+moov = the initialization, each moof+mdat = one fragment. */
class FragmentAssembler {
  constructor() {
    this.parts = [];
    this.init = null;
  }
  add(box) {
    this.parts.push(box.data);
    if (!this.init && box.type === 'moov') {
      this.init = Buffer.concat(this.parts);
      this.parts = [];
      return { kind: 'init', data: this.init };
    }
    if (this.init && box.type === 'mdat') {
      const data = Buffer.concat(this.parts);
      this.parts = [];
      return { kind: 'fragment', data };
    }
    return null;
  }
}

class CameraRecorder {
  /** streamer: the CameraStreamer (camera, ffmpeg, shared sources, settings, log). */
  constructor({ hap, streamer }) {
    this.hap = hap;
    this.streamer = streamer;
    this.log = streamer.log;
    this.active = false;
    this.config = undefined;
    this.release = null;
    this.current = null;
    this.onChange = () => {}; // the manager saves the state for the settings page
  }

  get name() {return this.streamer.cam.name;}

  /** Options for CameraController's `recording.options`. */
  options() {
    const { hap } = this;
    const codecs = [{
      type: hap.AudioRecordingCodecType.AAC_LC,
      samplerate: [hap.AudioRecordingSamplerate.KHZ_16, hap.AudioRecordingSamplerate.KHZ_24, hap.AudioRecordingSamplerate.KHZ_32],
      audioChannels: 1,
    }];
    if (this.streamer.ffmpeg && this.streamer.ffmpeg.aacEld) {
      codecs.push({ type: hap.AudioRecordingCodecType.AAC_ELD, samplerate: [hap.AudioRecordingSamplerate.KHZ_16], audioChannels: 1 });
    }
    return {
      prebufferLength: 4000,
      mediaContainerConfiguration: [{ type: hap.MediaContainerType.FRAGMENTED_MP4, fragmentLength: 4000 }],
      video: {
        type: hap.VideoCodecType.H264,
        parameters: {
          profiles: [hap.H264Profile.HIGH, hap.H264Profile.MAIN],
          levels: [hap.H264Level.LEVEL3_1, hap.H264Level.LEVEL3_2, hap.H264Level.LEVEL4_0],
        },
        resolutions: [[1920, 1080, 30], [1280, 720, 30], [640, 360, 30]],
      },
      audio: { codecs },
    };
  }

  updateRecordingActive(active) {
    this.active = Boolean(active);
    this.apply();
    this.onChange();
  }

  updateRecordingConfiguration(config) {
    this.config = config;
    this.apply();
  }

  /** Recording on (and configured): keep the camera stream open with a few seconds kept back. */
  apply() {
    const want = this.active && this.config && this.streamer.ffmpeg;
    const which = want ? this.streamer.pick(this.config.videoCodec.resolution[1]) : null;
    if (this.release && this.which === which) {return;}
    if (this.release) {
      this.release();
      this.release = null;
    }
    this.which = which;
    if (!want) {
      this.log.debug(`${this.name}: HomeKit Secure Video ${this.active ? 'on, waiting for Home to choose settings' : 'off'}`);
      return;
    }
    const keepMs = this.config.prebufferLength + 4000;
    this.release = this.streamer.source(which).hold('recording', { keepMs });
    const v = this.config.videoCodec;
    this.log.info(`${this.name}: HomeKit Secure Video on (${which.toUpperCase()} stream, Home asks for ${v.resolution[0]}x${v.resolution[1]}, `
      + `${v.parameters.bitRate} kbit/s, ${this.config.prebufferLength / 1000} s before each event).`);
  }

  /** Audio for this recording, or null: Home's "record audio" switch, the camera's sound setting, the chosen codec. */
  audioFor(config) {
    if (this.streamer.settings.audio === false) {return null;}
    // Home's "record audio" switch lives on the recording management service
    const rm = this.streamer.controller?.recordingManagement?.recordingManagementService;
    const on = rm ? rm.getCharacteristic(this.hap.Characteristic.RecordingAudioActive).value : 1;
    if (!on) {return null;}
    const a = config.audioCodec;
    const eld = a.type === this.hap.AudioRecordingCodecType.AAC_ELD;
    if (eld && !(this.streamer.ffmpeg && this.streamer.ffmpeg.aacEld)) {return null;}
    return { eld, rate: RATES[a.samplerate] || 16000, kbps: Math.max(16, Math.min(64, a.bitrate || 32)) };
  }

  async *handleRecordingStreamRequest(streamId, signal) {
    const config = this.config;
    const source = this.streamer.source(this.which || this.streamer.pick(config.videoCodec.resolution[1]));
    const release = source.hold(`recording-${streamId}`, { keepMs: config.prebufferLength + 4000 });
    const audio = this.audioFor(config);
    const started = Date.now();
    const rec = { streamId, queue: [], wake: null, done: false, why: '' };
    this.current = rec;
    const wakeUp = () => {
      const w = rec.wake;
      rec.wake = null;
      if (w) {w();}
    };
    const finish = (why) => {
      if (rec.done) {return;}
      rec.done = true;
      rec.why = rec.why || why;
      wakeUp();
    };

    const proc = spawn(this.streamer.ffmpeg.path, recordArgs({ audio }), { stdio: ['pipe', 'pipe', 'pipe'] });
    let err = '';
    proc.stderr.on('data', (d) => {err = (err + d).slice(-2000);});
    proc.stdin.on('error', () => {});
    const splitter = new BoxSplitter();
    const assembler = new FragmentAssembler();
    proc.stdout.on('data', (chunk) => {
      try {
        for (const box of splitter.push(chunk)) {
          const pkt = assembler.add(box);
          if (pkt) {
            rec.queue.push(pkt);
            wakeUp();
          }
        }
      } catch (e) {
        finish(e.message);
        proc.kill('SIGKILL');
      }
    });
    proc.on('error', (e) => finish(`ffmpeg could not start (${e.code || e.message})`));
    proc.on('close', (code) => finish(err.trim() ? this.streamer.redact(err.trim().split('\n').pop()) : `ffmpeg ended (${code})`));

    // feed it: the kept seconds before the event, then live
    const stopFeed = source.consume({
      mode: 'buffer',
      ms: config.prebufferLength,
      write: (buf) => {
        if (proc.stdin.writable) {proc.stdin.write(buf);}
        if (proc.stdin.writableLength > 16 * 1024 * 1024) {endInput('recording fell behind');}
      },
      onEnd: (why) => endInput(`camera stream ended: ${why}`),
    });
    let inputEnded = false;
    // ending the input lets ffmpeg write its last fragment, then it exits (→ isLast)
    function endInput(why) {
      if (inputEnded) {return;}
      inputEnded = true;
      rec.why = rec.why || why;
      stopFeed();
      try {proc.stdin.end();} catch {}
    }
    const cap = setTimeout(() => endInput('longest recording reached'), MAX_RECORDING_MS);
    const onAbort = () => {
      rec.closed = true;
      finish('closed by Home');
    };
    if (signal) {signal.addEventListener('abort', onAbort, { once: true });}

    let sent = 0;
    let bytes = 0;
    this.streamer.events(`${this.name}: recording ${streamId} started (${audio ? 'with' : 'without'} sound)`);
    // each fragment is held back until the next one (or the end) is there, so the final one can
    // carry isLast: that's how the hub learns the recording is complete
    const ready = () => rec.closed || rec.done || rec.queue.length >= 2 || (rec.queue[0] && rec.queue[0].kind === 'init');
    try {
      for (;;) {
        while (!ready()) {await new Promise((resolve) => {rec.wake = resolve;});}
        if (rec.closed) {return;}
        if (!rec.queue.length) {break;}
        const pkt = rec.queue.shift();
        if (pkt.kind === 'init' && sent > 0) {continue;}
        const last = pkt.kind !== 'init' && rec.done && !rec.queue.length;
        sent++;
        bytes += pkt.data.length;
        yield { data: pkt.data, isLast: last };
        if (last) {return;}
      }
      if (sent <= 1) {throw new Error(`no video for the recording (${rec.why})`);}
    } finally {
      clearTimeout(cap);
      if (signal) {signal.removeEventListener('abort', onAbort);}
      endInput('done');
      setTimeout(() => {try {proc.kill('SIGKILL');} catch {}}, 3000).unref();
      release();
      if (this.current === rec) {this.current = null;}
      this.streamer.events(`${this.name}: recording ${streamId}: ${sent - 1} fragments, ${Math.round(bytes / 1024)} KB, `
        + `${Math.round((Date.now() - started) / 1000)} s (${rec.why || 'done'})`);
    }
  }

  acknowledgeStream(streamId) {
    this.streamer.events(`${this.name}: recording ${streamId} received by the home hub`);
  }

  closeRecordingStream(streamId, reason) {
    const rec = this.current;
    if (rec && rec.streamId === streamId) {
      rec.closed = true;
      rec.why = rec.why || `closed by Home (${reason})`;
      rec.done = true;
      const w = rec.wake;
      rec.wake = null;
      if (w) {w();}
    }
  }

  stop() {
    if (this.release) {
      this.release();
      this.release = null;
    }
    if (this.current) {this.closeRecordingStream(this.current.streamId, 0);}
  }
}

module.exports = { CameraRecorder, recordArgs, BoxSplitter, FragmentAssembler, RATES };
