'use strict';
// End-to-end of the video path with real ffmpeg and a made-up camera (test picture + tone, H.264
// key frame every 2 s, like a Tapo HD stream): one shared camera stream serving two live viewers
// at once, a snapshot from the open stream, and HomeKit Secure Video recordings (fragmented MP4
// with the seconds before the event, and a final fragment marked as last).
// Skipped when ffmpeg (with libx264) is not installed.
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert');
const hap = require('@homebridge/hap-nodejs');
const { CameraStreamer, probeFfmpeg } = require('../../lib/camera/stream');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = { info: () => {}, warn: (m) => console.log('warn:', m), debug: (m) => process.env.DEBUG && console.log(m) };

// stands in for the camera: the source's own args are dropped, a live test picture comes instead
let opened = 0;
function fakeCamera(bin) {
  opened++;
  return spawn(bin, ['-hide_banner', '-loglevel', 'error', '-re',
    '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=8000',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-profile:v', 'high', '-g', '50', '-keyint_min', '50', '-sc_threshold', '0', '-b:v', '800k',
    '-c:a', 'aac', '-ar', '16000', '-ac', '1', '-f', 'mpegts', '-muxdelay', '0', '-muxpreload', '0', '-flush_packets', '1', 'pipe:1'],
  { stdio: ['ignore', 'pipe', 'pipe'] });
}

/** Frames and duration of a media file (ffmpeg decode). */
function inspect(bin, file) {
  let out = '';
  try {
    out = execFileSync(bin, ['-hide_banner', '-i', file, '-map', '0:v:0', '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  } catch (e) {out = String(e.stderr || e.message);}
  const err = execFileSync('sh', ['-c', `"${bin}" -hide_banner -i "${file}" -map 0:v:0 -f null - 2>&1 || true`]).toString();
  const frames = Number((err.match(/frame=\s*(\d+)/g) || ['frame=0']).pop().replace(/\D/g, ''));
  const audio = /Audio: aac/.test(err);
  return { frames, audio, text: out + err };
}

(async () => {
  const ff = await probeFfmpeg();
  const hasX264 = ff && /libx264/.test(execFileSync(ff.path, ['-hide_banner', '-encoders'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString());
  if (!hasX264) {
    console.log('SKIP recording e2e: ffmpeg with libx264 not found');
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapohub-rec-'));
  const cam = { name: 'Test Cam', ip: '127.0.0.1', username: 'u', password: 'p' };
  const streamer = new CameraStreamer({ hap, cam, ffmpeg: ff, log, settings: { recording: true }, spawnSource: fakeCamera });
  // HAP accepts the recording options with the motion sensor as trigger
  const accessory = new hap.Accessory('Test Cam', hap.uuid.generate('tapo-hub-recording-e2e'));
  streamer.motionService = accessory.addService(hap.Service.MotionSensor, 'Motion');
  const controller = new hap.CameraController(streamer.controllerOptions());
  streamer.controller = controller;
  accessory.configureController(controller);
  assert.ok(streamer.recorder, 'recorder');

  // ---- two live viewers on ONE camera stream
  const viewers = [0, 1].map(() => {
    const p = spawn(ff.path, ['-hide_banner', '-f', 'mpegts', '-i', 'pipe:0', '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-'], { stdio: ['pipe', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.stdin.on('error', () => {});
    const src = streamer.source('hd');
    const release = src.hold(`viewer-${Math.random()}`);
    const stop = src.consume({ mode: 'next', write: (b) => p.stdin.write(b), onEnd: () => p.stdin.end() });
    return { p, done: new Promise((r) => p.on('close', () => r(err))), end: () => {stop(); release(); p.stdin.end();} };
  });
  await sleep(6000);
  viewers.forEach((v) => v.end());
  const outs = await Promise.all(viewers.map((v) => v.done));
  const counts = outs.map((e) => Number((e.match(/frame=\s*(\d+)/g) || ['0']).pop().replace(/\D/g, '')));
  console.log('two viewers, frames:', counts.join(' + '), '| camera opened', opened, 'time(s)');
  assert.ok(counts.every((n) => n >= 60), `each viewer gets video (${counts})`);
  assert.strictEqual(opened, 1, 'one camera stream for both viewers');

  // ---- recording on: the stream stays open with seconds kept back
  const cfg = {
    prebufferLength: 4000, eventTriggerTypes: [1],
    mediaContainerConfiguration: { type: 0, fragmentLength: 4000 },
    videoCodec: { type: 0, parameters: { profile: 2, level: 2, bitRate: 2000, iFrameInterval: 4000 }, resolution: [1920, 1080, 30] },
    audioCodec: { type: 0, samplerate: hap.AudioRecordingSamplerate.KHZ_32, bitrate: 32, audioChannels: 1 },
  };
  // Home's "record audio" switch on
  controller.recordingManagement.recordingManagementService.updateCharacteristic(hap.Characteristic.RecordingAudioActive, 1);
  streamer.recorder.updateRecordingConfiguration(cfg);
  streamer.recorder.updateRecordingActive(true);
  await sleep(7000);

  // ---- snapshot from the open stream: quick, no second camera stream
  const t0 = Date.now();
  const jpg = await streamer.snapshot(640);
  const snapMs = Date.now() - t0;
  console.log(`snapshot ${jpg.length} bytes in ${snapMs} ms`);
  assert.strictEqual(jpg[0], 0xff); assert.strictEqual(jpg[1], 0xd8);
  assert.ok(snapMs < 3000, 'snapshot from the open stream');
  assert.strictEqual(opened, 1, 'snapshot used the open stream');

  // ---- a recording, closed by Home after ~6 s
  async function record(stopAfterMs, how) {
    const ac = new AbortController();
    const packets = [];
    const gen = streamer.recorder.handleRecordingStreamRequest(7, ac.signal);
    const timer = setTimeout(() => {
      if (how === 'home') {
        streamer.recorder.closeRecordingStream(7, 0);
        ac.abort();
      } else {
        streamer.source('hd').stop('test: camera stream gone');
      }
    }, stopAfterMs);
    const started = Date.now();
    for await (const pkt of gen) {packets.push({ ...pkt, at: Date.now() - started });}
    clearTimeout(timer);
    return packets;
  }
  const rec = await record(6000, 'home');
  assert.ok(rec.length >= 3, `init + fragments (${rec.length})`);
  assert.strictEqual(rec[0].data.toString('latin1', 4, 8), 'ftyp', 'starts with the initialization');
  assert.ok(rec[0].data.includes(Buffer.from('moov')));
  for (const f of rec.slice(1)) {assert.strictEqual(f.data.toString('latin1', 4, 8), 'moof', 'each fragment is moof+mdat');}
  const file = path.join(dir, 'rec.mp4');
  fs.writeFileSync(file, Buffer.concat(rec.map((p) => p.data)));
  const info = inspect(ff.path, file);
  const seconds = info.frames / 25;
  console.log(`recording: ${rec.length - 1} fragments, ${info.frames} frames (${seconds.toFixed(1)} s for ~6 s asked), audio ${info.audio}, first fragment after ${rec[1].at} ms`);
  // the 4 s before the event go out at once (two 2-s fragments; each waits for the next one, so
  // the final can be marked last); the picture covers more than the 6 s the recording ran
  assert.ok(rec[1].at < 1500, 'the kept seconds go out at once');
  assert.ok(seconds >= 7, `includes the seconds before the event (${seconds} s)`);
  assert.ok(info.audio, 'AAC audio in the recording');

  // ---- a recording that ends on our side: the last fragment says so
  // switch off: no sound in the next recording (Home's setting is respected)
  controller.recordingManagement.recordingManagementService.updateCharacteristic(hap.Characteristic.RecordingAudioActive, 0);
  assert.strictEqual(streamer.recorder.audioFor(cfg), null, 'no sound when Home says so');
  assert.ok(!controller.recordingManagement.operatingModeService.characteristics.some((c) => c.UUID === hap.Characteristic.RecordingAudioActive.UUID), 'switch not on the operating mode service');
  const rec2 = await record(5000, 'camera');
  const last = rec2[rec2.length - 1];
  console.log(`recording 2: ${rec2.length - 1} fragments, last marked isLast=${last.isLast}`);
  assert.strictEqual(last.isLast, true, 'final fragment marked last');
  assert.ok(rec2.slice(0, -1).every((p) => !p.isLast));

  streamer.recorder.updateRecordingActive(false);
  streamer.stopAll();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('recording e2e OK');
  process.exit(0);
})().catch((e) => {
  console.error('recording e2e FAILED:', e);
  process.exit(1);
});
