'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { OnvifSim } = require('./sim/onvif-sim');
const { parseProbeMatch, parseNotifications, motionOf, tamperOf, OnvifClient, MotionWatcher } = require('../lib/camera/onvif');
const { SrtcpReader, parseRtcp, encryptSrtcp, derive } = require('../lib/camera/rtcp');
const { sourceArgs } = require('../lib/camera/source');
const { streamArgs, snapshotArgs, pickStream, rtspUrl, redact, probeFfmpeg, ffmpegHelp } = require('../lib/camera/stream');
const { binaryInfo, mismatch, installCommand } = require('../lib/camera/ffmpeg-fix');

const PROBE_MATCH = `<?xml version="1.0"?><SOAP-ENV:Envelope><SOAP-ENV:Body><wsdd:ProbeMatches><wsdd:ProbeMatch>
<wsa:EndpointReference><wsa:Address>uuid:00000000-0000-4000-8000-000000000000</wsa:Address></wsa:EndpointReference>
<wsdd:Types>tdn:NetworkVideoTransmitter</wsdd:Types>
<wsdd:Scopes>onvif://www.onvif.org/name/C200 onvif://www.onvif.org/hardware/C200 onvif://www.onvif.org/location/Somewhere</wsdd:Scopes>
<wsdd:XAddrs>http://192.168.1.50:2020/onvif/device_service</wsdd:XAddrs></wsdd:ProbeMatch></wsdd:ProbeMatches></SOAP-ENV:Body></SOAP-ENV:Envelope>`;

test('WS-Discovery answer → camera address, name and hardware', () => {
  const c = parseProbeMatch(PROBE_MATCH, '192.168.1.50');
  assert.deepStrictEqual({ ip: c.ip, port: c.port, path: c.path, name: c.name, hardware: c.hardware },
    { ip: '192.168.1.50', port: 2020, path: '/onvif/device_service', name: 'C200', hardware: 'C200' });
  assert.strictEqual(parseProbeMatch('<x/>', '1.2.3.4'), null);
});

test('motion notifications: Tapo cell motion and people topics, true/false', () => {
  const xml = `<tev:PullMessagesResponse>
    <wsnt:NotificationMessage><wsnt:Topic Dialect="x">tns1:RuleEngine/CellMotionDetector/Motion</wsnt:Topic><wsnt:Message>
      <tt:Message UtcTime="2026-12-16T10:00:00Z" PropertyOperation="Changed"><tt:Source><tt:SimpleItem Name="VideoSourceConfigurationToken" Value="vsconf"/></tt:Source>
      <tt:Data><tt:SimpleItem Name="IsMotion" Value="true"/></tt:Data></tt:Message></wsnt:Message></wsnt:NotificationMessage>
    <wsnt:NotificationMessage><wsnt:Topic Dialect="x">tns1:RuleEngine/PeopleDetector/People</wsnt:Topic><wsnt:Message>
      <tt:Message UtcTime="2026-12-16T10:00:05Z"><tt:Data><tt:SimpleItem Name="IsPeople" Value="false"/></tt:Data></tt:Message></wsnt:Message></wsnt:NotificationMessage>
    <wsnt:NotificationMessage><wsnt:Topic Dialect="x">tns1:Device/Trigger/Relay</wsnt:Topic><wsnt:Message>
      <tt:Message><tt:Data><tt:SimpleItem Name="LogicalState" Value="active"/></tt:Data></tt:Message></wsnt:Message></wsnt:NotificationMessage>
  </tev:PullMessagesResponse>`;
  const notes = parseNotifications(xml);
  assert.strictEqual(notes.length, 3);
  assert.strictEqual(notes[0].operation, 'Changed');
  assert.deepStrictEqual(notes.map(motionOf), [true, false, null]);
});

test('ffmpeg: live view reads the shared stream, video copied, audio to AAC-ELD, both SRTP', () => {
  const session = { address: '10.0.0.9', videoPort: 50000, audioPort: 50002, videoSsrc: 11, audioSsrc: 22, videoSrtp: Buffer.alloc(30, 1), audioSrtp: Buffer.alloc(30, 2) };
  const a = streamArgs({ session, video: { pt: 99, mtu: 1378 }, audio: { pt: 110, sample_rate: 16, max_bit_rate: 24 }, audioCodec: 'aac-eld' });
  const s = a.join(' ');
  assert.match(s, /-f mpegts .*-i pipe:0/);
  assert.match(s, /-c:v copy/);
  assert.doesNotMatch(s, /libx264|-c:v h264|rtsp/);
  assert.match(s, /-c:a libfdk_aac -profile:a aac_eld/);
  assert.match(s, /srtp:\/\/10\.0\.0\.9:50000\?rtcpport=50000&pkt_size=1378/);
  assert.match(s, /srtp:\/\/10\.0\.0\.9:50002\?rtcpport=50002&pkt_size=188/);
  assert.match(s, /-ssrc 11 .*-ssrc 22/);
  const mute = streamArgs({ session, video: { pt: 99 }, audio: { pt: 110 }, audioCodec: null }).join(' ');
  assert.doesNotMatch(mute, /-c:a/);
  assert.match(snapshotArgs(640).join(' '), /-i pipe:0 .*-frames:v 1 .*scale=640:-2/);
  // the one reader of the camera: arrival-time stamps, never backwards, SPS/PPS on key frames, TS out
  const src = sourceArgs('rtsp://x').join(' ');
  assert.match(src, /-use_wallclock_as_timestamps 1 .*-i rtsp:\/\/x/);
  assert.match(src, /-c:v copy -bsf:v dump_extra,setts=pts=max\(PTS\\,PREV_OUTPTS\+0\.001\/TB\)/);
  assert.match(src, /-c:a aac .*-f mpegts .*pipe:1$/);
  assert.doesNotMatch(sourceArgs('rtsp://x', { audio: false }).join(' '), /-c:a/);
});

test('stream choice, RTSP address and password redaction', () => {
  assert.strictEqual(pickStream(1080), 'hd');
  assert.strictEqual(pickStream(720), 'hd');
  assert.strictEqual(pickStream(360), 'sd');
  assert.strictEqual(pickStream(360, 'hd'), 'hd');
  const cam = { ip: '192.168.1.50', username: 'cam user', password: 'p@ss/word' };
  assert.strictEqual(rtspUrl(cam, 'sd'), 'rtsp://cam%20user:p%40ss%2Fword@192.168.1.50:554/stream2');
  assert.strictEqual(redact(`failed ${rtspUrl(cam, 'hd')} and p@ss/word`, cam), 'failed rtsp://cam%20user:***@192.168.1.50:554/stream1 and ***');
});

test('ONVIF client: digest login, MAC, refused password is reported as such', async () => {
  const sim = await new OnvifSim({ username: 'cam', password: 'secret', mac: 'a8-6e-84-00-00-01' }).start();
  try {
    const good = new OnvifClient({ host: '127.0.0.1', port: sim.port, username: 'cam', password: 'secret' });
    await good.syncClock();
    assert.ok(Math.abs(good.clockOffset) < 5000);
    assert.strictEqual((await good.deviceInfo()).model, 'Tapo C200');
    assert.strictEqual(await good.mac(), 'A8:6E:84:00:00:01');
    const bad = new OnvifClient({ host: '127.0.0.1', port: sim.port, username: 'cam', password: 'wrong' });
    await assert.rejects(bad.deviceInfo(), (err) => err.code === 'AUTH');
  } finally {
    await sim.stop();
  }
});

test('motion watcher: subscription on its own port, motion on and off, resubscribes after a camera restart', async () => {
  const sim = await new OnvifSim({ username: 'cam', password: 'secret' }).start();
  const client = new OnvifClient({ host: '127.0.0.1', port: sim.port, username: 'cam', password: 'secret' });
  const w = new MotionWatcher(client);
  const seen = [];
  w.on('motion', (m) => seen.push(m));
  w.on('error', () => {});
  w.pullSeconds = 1;
  try {
    w.start();
    await sim.waitFor(() => sim.subscriptions > 0);
    sim.motion(true);
    await sim.waitFor(() => seen.length >= 1);
    sim.motion(false);
    await sim.waitFor(() => seen.length >= 2);
    assert.deepStrictEqual(seen, [true, false]);
    assert.notStrictEqual(sim.eventPort, sim.port);
    sim.dropSubscriptions(); // camera rebooted: old subscription gone
    await sim.waitFor(() => sim.subscriptions > 1, 10_000);
    sim.motion(true);
    await sim.waitFor(() => seen.length >= 3, 10_000);
    assert.strictEqual(seen[2], true);
  } finally {
    w.stop();
    await sim.stop();
  }
});

test('motion watcher: a subscription that answers 200 but went silent is replaced by a fresh one', async () => {
  const sim = await new OnvifSim({ username: 'cam', password: 'secret' }).start();
  const client = new OnvifClient({ host: '127.0.0.1', port: sim.port, username: 'cam', password: 'secret' });
  const w = new MotionWatcher(client, { refreshMs: 1500 });
  const seen = [];
  w.on('motion', (m) => seen.push(m));
  w.on('error', () => {});
  w.pullSeconds = 1;
  try {
    w.start();
    await sim.waitFor(() => sim.subscriptions === 1);
    sim.silenceSubscriptions(); // like the C200 after something else unsubscribed: no error, no events
    sim.motion(true);
    await new Promise((r) => setTimeout(r, 500));
    assert.deepStrictEqual(seen, [], 'nothing gets through the silent subscription');
    await sim.waitFor(() => sim.subscriptions === 2, 6000);
    assert.ok(sim.unsubscribes >= 1, 'the old one is let go first');
    await sim.waitFor(() => seen.length >= 1, 5000);
    assert.strictEqual(seen[0], true, 'the motion arrives on the fresh subscription');
    // while motion is on, no refresh
    const subs = sim.subscriptions;
    assert.strictEqual(w.motion, true);
    await new Promise((r) => setTimeout(r, 2500));
    assert.strictEqual(sim.subscriptions, subs, 'no new subscription while motion is on');
    sim.motion(false);
    await sim.waitFor(() => seen.length >= 2, 5000);
    await sim.waitFor(() => sim.subscriptions > subs, 6000);
  } finally {
    w.stop();
    await sim.stop();
  }
});

test('ffmpeg: says why one cannot be used, accepts a folder, falls back when the set path is wrong', { skip: process.platform === 'win32' }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tapo-ffmpeg-'));
  const make = (name, script, mode = 0o755) => {
    fs.mkdirSync(path.join(root, name), { recursive: true });
    fs.writeFileSync(path.join(root, name, 'ffmpeg'), script);
    fs.chmodSync(path.join(root, name, 'ffmpeg'), mode);
    return path.join(root, name);
  };
  const good = make('good', '#!/bin/sh\ncase "$*" in *encoders*) echo " A..... libfdk_aac  x"; echo " A..... libopus x";; *) echo "ffmpeg version test";; esac\n');
  const why = async (dir, opts = {}) => {
    const tried = [];
    assert.strictEqual(await probeFfmpeg(null, { tried, dirs: [dir], ...opts }), null);
    return ffmpegHelp(tried);
  };
  try {
    const ok = { path: path.join(good, 'ffmpeg'), aacEld: true, opus: true, version: 'ffmpeg version test' };
    assert.deepStrictEqual(await probeFfmpeg(null, { dirs: [good] }), ok);
    assert.deepStrictEqual(await probeFfmpeg(good, { dirs: [] }), ok, 'a folder');
    assert.deepStrictEqual(await probeFfmpeg(` ${good}/ffmpeg `, { dirs: [] }), ok, 'spaces around the path');
    const tried = [];
    assert.deepStrictEqual(await probeFfmpeg('/nope/ffmpeg', { tried, dirs: [good] }), ok, 'falls back');
    assert.deepStrictEqual(tried, [{ path: '/nope/ffmpeg', why: 'there is no such file' }]);
    assert.match(await why(make('crash', '#!/bin/sh\nkill -SEGV $$\n')), /crashes when started \(SIGSEGV\)/);
    assert.match(await why(make('noexec', '#!/bin/sh\n', 0o644)), /may not run it/);
    assert.match(await why(make('fails', '#!/bin/sh\necho "bad option" >&2; exit 3\n')), /ends with an error \(bad option\)/);
    assert.match(await why(make('slow', '#!/bin/sh\nexec sleep 20\n'), { timeoutMs: 300 }), /no answer within/);
    assert.match(await why(path.join(root, 'empty')), /was not found on this computer/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('ffmpeg fix: names a 32-bit file on a 64-bit system, and offers the command only where it helps', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapo-elf-'));
  const elf = (name, cls, machine) => {
    const b = Buffer.alloc(64);
    b.writeUInt32BE(0x7f454c46, 0);
    b[4] = cls; b[5] = 1; b[6] = 1;
    b.writeUInt16LE(2, 16); b.writeUInt16LE(machine, 18);
    fs.writeFileSync(path.join(dir, name), b, { mode: 0o755 });
    return path.join(dir, name);
  };
  try {
    const arm32 = elf('arm32', 1, 40), arm64 = elf('arm64', 2, 183), x64 = elf('x64', 2, 62);
    assert.deepStrictEqual(binaryInfo(arm32), { bits: 32, cpu: 'ARM', arch: 'arm' });
    assert.match(mismatch(arm32, 'arm64'), /32-bit ffmpeg on a 64-bit system/);
    assert.match(mismatch(arm64, 'arm'), /64-bit ffmpeg on a 32-bit system/);
    assert.match(mismatch(x64, 'arm64'), /made for x86 processors.*an ARM one/);
    assert.strictEqual(mismatch(arm64, 'arm64'), null);
    assert.strictEqual(mismatch(path.join(dir, 'nope'), 'arm64'), null);
    fs.writeFileSync(path.join(dir, 'script'), '#!/bin/sh\n');
    assert.strictEqual(mismatch(path.join(dir, 'script'), 'arm64'), null);
    // one that crashes is marked as broken, a wrong path is not (no ELF here: some computers emulate them)
    const tried = [];
    fs.mkdirSync(path.join(dir, 'bin'));
    fs.writeFileSync(path.join(dir, 'bin', 'ffmpeg'), '#!/bin/sh\nkill -SEGV $$\n', { mode: 0o755 });
    assert.strictEqual(await probeFfmpeg('/nope', { tried, dirs: [path.join(dir, 'bin')] }), null);
    assert.deepStrictEqual(tried.map((t) => Boolean(t.broken)), [false, true]);

    const pi = { platform: 'linux', arch: 'arm64', container: false };
    assert.match(installCommand(tried, pi), /ffmpeg-alpine-aarch64/);
    assert.match(installCommand([], pi), /ffmpeg-alpine-aarch64/, 'none there');
    assert.strictEqual(installCommand([{ path: 'x', why: 'no answer within 30 s' }], pi), null, 'a new file would not help');
    assert.strictEqual(installCommand(tried, { ...pi, container: true }), null);
    assert.strictEqual(installCommand(tried, { ...pi, arch: 'arm' }), null);
    assert.strictEqual(installCommand(tried, { ...pi, platform: 'darwin' }), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

for (const quiet of ['hangup', 'partial']) {
  test(`motion watcher: a camera that closes a quiet poll (${quiet}) is not offline, and motion still arrives`, async () => {
    const sim = await new OnvifSim({ model: 'Tapo C110' }).start();
    sim.quiet = quiet;
    const w = new MotionWatcher(new OnvifClient({ host: '127.0.0.1', port: sim.port, username: 'cam', password: 'secret' }));
    const seen = [], errors = [];
    let offline = 0;
    w.on('motion', (m) => seen.push(m));
    w.on('error', (e) => errors.push(e.message));
    w.on('offline', () => offline++);
    w.pullSeconds = 1;
    try {
      w.start();
      await sim.waitFor(() => sim.hangups >= 4, 9000);
      assert.deepStrictEqual(errors, []);
      assert.strictEqual(offline, 0);
      assert.strictEqual(sim.subscriptions, 1, 'keeps its subscription');
      sim.motion(true);
      await sim.waitFor(() => seen.length === 1);
      sim.motion(false);
      await sim.waitFor(() => seen.length === 2);
      assert.deepStrictEqual(seen, [true, false]);
    } finally {
      w.stop();
      await sim.stop();
    }
  });
}

test('motion watcher: a camera that closes every poll at once is still an error, with pauses in between', async () => {
  const sim = await new OnvifSim().start();
  sim.quiet = 'instant';
  const w = new MotionWatcher(new OnvifClient({ host: '127.0.0.1', port: sim.port, username: 'cam', password: 'secret' }));
  const errors = [];
  w.on('error', (e) => errors.push(e.code));
  try {
    w.start();
    await new Promise((r) => setTimeout(r, 2500));
    assert.ok(errors.length >= 2 && errors.length <= 3, `errors: ${errors.length}`);
    assert.strictEqual(errors[0], 'ECONNRESET');
  } finally {
    w.stop();
    await sim.stop();
  }
});

test('motion watcher: refresh can be turned off', () => {
  const w = new MotionWatcher({}, { refreshMs: 0 });
  w.sub = {}; w.subscribedAt = 0;
  assert.strictEqual(w.dueForRefresh(Date.now()), false);
  const v = new MotionWatcher({}, { refreshMs: 60_000 });
  v.sub = {}; v.subscribedAt = 0;
  assert.strictEqual(v.dueForRefresh(59_000), false);
  assert.strictEqual(v.dueForRefresh(60_000), true);
  v.motion = true;
  assert.strictEqual(v.dueForRefresh(60_000), false, 'waits while motion is on');
  assert.strictEqual(v.dueForRefresh(60_000 + 5 * 60_000), true, 'but not for ever');
});

test('SRTCP: key derivation matches RFC 3711 B.3, reception reports and picture-lost requests are read', () => {
  const k = Buffer.from('E1F97A0D3E018BE0D64FA32C06DE4139', 'hex'), salt = Buffer.from('0EC675AD498AFEEBB6960B3AABE6', 'hex');
  assert.strictEqual(derive(k, salt, 0, 16).toString('hex').toUpperCase(), 'C61E7A93744F39EE10734AFE3FF7A087');
  assert.strictEqual(derive(k, salt, 2, 14).toString('hex').toUpperCase(), '30CBBC08863D8C85D49DB34A9AE1');
  const keySalt = Buffer.concat([k, salt]);
  // RR from the phone (ssrc 0xAABBCCDD) about our video (ssrc 1234): 25 % lost in the interval, 40 total, jitter 900 = 10 ms
  const rr = Buffer.alloc(8 + 24);
  rr.writeUInt8(0x81, 0); rr.writeUInt8(201, 1); rr.writeUInt16BE(7, 2); rr.writeUInt32BE(0xAABBCCDD, 4);
  rr.writeUInt32BE(1234, 8); rr.writeUInt8(64, 12); rr.writeUIntBE(40, 13, 3); rr.writeUInt32BE(5000, 16); rr.writeUInt32BE(900, 20);
  const pli = Buffer.alloc(12);
  pli.writeUInt8(0x81, 0); pli.writeUInt8(206, 1); pli.writeUInt16BE(2, 2); pli.writeUInt32BE(0xAABBCCDD, 4); pli.writeUInt32BE(1234, 8);
  const pkt = encryptSrtcp(keySalt, Buffer.concat([rr, pli]), 7);
  const reader = new SrtcpReader(keySalt);
  const r = parseRtcp(reader.decrypt(pkt));
  assert.deepStrictEqual(r.reports[0], { ssrc: 1234, fractionLost: 0.25, lost: 40, highestSeq: 5000, jitter: 900 });
  assert.strictEqual(r.pli, 1);
  const tampered = Buffer.from(pkt); tampered[10] ^= 1;
  assert.strictEqual(reader.decrypt(tampered), null);
});

// ---- shared camera stream (MPEG-TS) and recording (fragmented MP4)
const { StreamSource } = require('../lib/camera/source');
const { BoxSplitter, FragmentAssembler, recordArgs } = require('../lib/camera/recorder');
const { EventEmitter } = require('node:events');

function tsPacket(pid, { start = false, rai = false, payload = Buffer.alloc(0) } = {}) {
  const p = Buffer.alloc(188, 0xff);
  p[0] = 0x47; p[1] = (start ? 0x40 : 0) | ((pid >> 8) & 0x1f); p[2] = pid & 0xff;
  if (rai) {
    p[3] = 0x30; p[4] = 7; p[5] = 0x40; // adaptation field with random access indicator, then payload
    payload.copy(p, 12);
  } else {
    p[3] = 0x10;
    payload.copy(p, 4);
  }
  return p;
}
const PAT = tsPacket(0, { start: true, payload: Buffer.from([0, 0x00, 0xb0, 13, 0, 1, 0xc1, 0, 0, 0, 1, 0xf0, 0x00, 0, 0, 0, 0]) });
// PMT on 0x1000: video (H.264, 0x1b) on 0x100, audio (AAC, 0x0f) on 0x101
const PMT = tsPacket(0x1000, { start: true, payload: Buffer.from([0, 0x02, 0xb0, 23, 0, 1, 0xc1, 0, 0, 0xe1, 0x00, 0xf0, 0, 0x1b, 0xe1, 0x00, 0xf0, 0, 0x0f, 0xe1, 0x01, 0xf0, 0, 0, 0, 0, 0]) });
const KEY = () => tsPacket(0x100, { start: true, rai: true });
const FRAME = () => tsPacket(0x100, { start: true });
const MORE = () => tsPacket(0x100);
const AUDIO = () => tsPacket(0x101, { start: true, rai: true }); // audio packets carry RAI too: not key frames

function fakeSource() {
  const proc = new EventEmitter();
  proc.stdout = new EventEmitter(); proc.stderr = new EventEmitter(); proc.kill = () => {};
  const src = new StreamSource({ name: 't', ffmpegPath: 'ffmpeg', input: () => 'rtsp://x', log: { debug() {}, warn() {} }, spawnFn: () => proc });
  return { src, feed: (...pk) => proc.stdout.emit('data', Buffer.concat(pk)) };
}

test('shared stream: a camera connection that hangs without closing is restarted', async () => {
  const procs = [];
  const warns = [];
  const ended = [];
  const spawnFn = () => {
    const p = new EventEmitter();
    p.stdout = new EventEmitter(); p.stderr = new EventEmitter();
    p.kill = () => setImmediate(() => p.emit('close', null));
    procs.push(p);
    return p;
  };
  const src = new StreamSource({ name: 't', ffmpegPath: 'ffmpeg', input: () => 'rtsp://x', log: { debug() {}, info() {}, warn: (m) => warns.push(m) }, events() {}, stallMs: 300, spawnFn });
  const release = src.hold('recording');
  src.consume({ write() {}, onEnd: (why) => ended.push(why) });
  const feed = () => procs[0].stdout.emit('data', Buffer.concat([PAT, PMT, KEY(), FRAME()]));
  try {
    // video keeps coming: no restart
    for (let i = 0; i < 4; i++) {feed(); await new Promise((r) => setTimeout(r, 100));}
    assert.strictEqual(warns.length, 0);
    // then nothing, and the connection stays open (it ran > 10 s in real life: quick retry)
    src.startedAt = 0;
    await new Promise((r) => setTimeout(r, 700));
    assert.strictEqual(warns.length, 1, warns.join());
    assert.match(warns[0], /no video from the camera for \d+ s, restarting/);
    assert.match(ended[0], /no video from the camera/, 'consumers (a recording, live view) are told why');
    assert.strictEqual(src.proc, null);
    // the holder still wants it: started again
    await new Promise((r) => setTimeout(r, 1200));
    assert.strictEqual(procs.length, 2, 'a new camera stream');
  } finally {
    release();
    src.close();
  }
});

test('shared stream: an H.265 camera gets one clear line and no restarts', async () => {
  const procs = [];
  const warns = [];
  const ended = [];
  const spawnFn = () => {
    const p = new EventEmitter();
    p.stdout = new EventEmitter(); p.stderr = new EventEmitter();
    p.kill = () => setImmediate(() => p.emit('close', null));
    procs.push(p);
    return p;
  };
  const PMT265 = Buffer.from(PMT);
  PMT265[PMT265.indexOf(Buffer.from([0x1b, 0xe1, 0x00]))] = 0x24;
  const src = new StreamSource({ name: 't', ffmpegPath: 'ffmpeg', input: () => 'rtsp://x', log: { debug() {}, info() {}, warn: (m) => warns.push(m) }, events: (m) => warns.push(m), stallMs: 200, spawnFn });
  const release = src.hold('recording');
  try {
    src.consume({ write() {}, onEnd: (why) => ended.push(why) });
    procs[0].stdout.emit('data', Buffer.concat([PAT, PMT265, KEY(), PAT, PMT265, KEY()]));
    src.startedAt = 0;
    await new Promise((r) => setTimeout(r, 1500));
    assert.strictEqual(procs.length, 1, 'no restart every few seconds');
    assert.strictEqual(warns.length, 1, warns.join());
    assert.match(warns[0], /H\.265.*lower video quality/);
    assert.match(ended[0], /H\.265/);
    assert.strictEqual(src.h265, true);
    // somebody opens live view again: tried at once, not said again
    src.hold('live');
    src.consume({ write() {}, onEnd: (why) => ended.push(why) });
    assert.strictEqual(procs.length, 2);
    procs[1].stdout.emit('data', Buffer.concat([PAT, PMT265]));
    await new Promise((r) => setTimeout(r, 50));
    assert.strictEqual(warns.length, 1);
    assert.match(ended[1], /H\.265/);
    // the quality was changed in the Tapo app
    src.hold('live2');
    procs[2].stdout.emit('data', Buffer.concat([PAT, PMT, KEY(), FRAME()]));
    assert.strictEqual(src.h265, false);
    assert.ok(src.videoPid);
  } finally {
    release();
    src.close();
  }
});

test('shared stream: key frames found from the PMT, viewers start at a key frame with PAT/PMT, kept seconds for recordings', () => {
  const { src, feed } = fakeSource();
  const release = src.hold('a', { keepMs: 60_000 });
  const early = [];
  src.consume({ write: (b) => early.push(b), onEnd() {} });
  feed(PAT, PMT, MORE(), AUDIO(), KEY(), MORE(), FRAME());
  assert.strictEqual(src.videoPid, 0x100);
  assert.strictEqual(src.gops.length, 1, 'audio RAI is not a key frame');
  const got = Buffer.concat(early);
  assert.strictEqual(got.length, 188 * 5, 'PAT, PMT, key frame and what follows (not what came before)');
  assert.ok(got.subarray(0, 188).equals(PAT) && got.subarray(188, 376).equals(PMT));
  assert.ok(src.hasPicture(), 'a complete key frame (the next frame started)');
  // split across chunks: packets are put back together
  const both = Buffer.concat([KEY(), MORE()]);
  feed(both.subarray(0, 100));
  feed(both.subarray(100));
  assert.strictEqual(src.gops.length, 2);
  // a recording gets the kept groups at once
  const rec = [];
  src.consume({ mode: 'buffer', ms: 60_000, write: (b) => rec.push(b), onEnd() {} });
  assert.strictEqual(Buffer.concat(rec).length, 188 * (2 + 3 + 2), 'PAT, PMT and both kept groups');
  assert.ok(src.lastPicture().subarray(0, 188).equals(PAT));
  release();
  src.close();
});

test('shared stream: a live view starts at the first key frame after its viewer is ready, not at an earlier one', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const { src, feed } = fakeSource();
  const release = src.hold('a');
  const got = [];
  src.consume({ from: 1_001_000, write: (b) => got.push(b), onEnd() {} });
  feed(PAT, PMT, KEY(), FRAME());
  t.mock.timers.setTime(1_000_999);
  feed(KEY(), FRAME());
  assert.strictEqual(got.length, 0, 'too early: the viewer would lose it');
  t.mock.timers.setTime(1_001_200);
  feed(FRAME(), MORE());
  assert.strictEqual(got.length, 0, 'ready, but a view can only start at a key frame');
  feed(KEY(), MORE());
  assert.strictEqual(Buffer.concat(got).length, 188 * 4, 'PAT, PMT, the key frame and what follows');
  release();
  src.close();
});

test('recording: MP4 boxes split across chunks, init = ftyp+moov, one fragment per moof+mdat', () => {
  const box = (type, n) => {const b = Buffer.alloc(8 + n, 1); b.writeUInt32BE(8 + n, 0); b.write(type, 4, 'latin1'); return b;};
  const all = Buffer.concat([box('ftyp', 12), box('moov', 40), box('moof', 20), box('mdat', 300), box('moof', 20), box('mdat', 50)]);
  const sp = new BoxSplitter();
  const asm = new FragmentAssembler();
  const out = [];
  for (let i = 0; i < all.length; i += 37) {for (const b of sp.push(all.subarray(i, i + 37))) {const p = asm.add(b); if (p) {out.push(p);}}}
  assert.deepStrictEqual(out.map((p) => [p.kind, p.data.length]), [['init', 68], ['fragment', 336], ['fragment', 86]]);
  const a = recordArgs({ audio: { eld: false, rate: 32000, kbps: 32 } }).join(' ');
  assert.match(a, /-f mpegts .*-i pipe:0 .*-c:v copy .*-c:a aac -profile:a aac_low -ar 32000/);
  assert.match(a, /-movflags frag_keyframe\+empty_moov\+default_base_moof/);
  assert.match(recordArgs({}).join(' '), /-an/);
});

test('ONVIF events: SimpleItem attributes in any order and quote style', () => {
  const xml = `<tev:PullMessagesResponse><wsnt:NotificationMessage><wsnt:Topic Dialect="x">tns1:RuleEngine/CellMotionDetector/Motion</wsnt:Topic>
    <wsnt:Message><tt:Message UtcTime="2026-12-17T00:00:00Z" PropertyOperation="Initialized"><tt:Source><tt:SimpleItem Value="vsconf" Name="VideoSourceConfigurationToken"/></tt:Source>
    <tt:Data><tt:SimpleItem Value="true" Name="IsMotion"/></tt:Data></tt:Message></wsnt:Message></wsnt:NotificationMessage>
    <wsnt:NotificationMessage><wsnt:Topic>tns1:RuleEngine/PeopleDetector/People</wsnt:Topic><wsnt:Message><tt:Message PropertyOperation='Changed'>
    <tt:Data><tt:SimpleItem Value='false' Name='IsPeople'></tt:SimpleItem></tt:Data></tt:Message></wsnt:Message></wsnt:NotificationMessage></tev:PullMessagesResponse>`;
  const notes = parseNotifications(xml);
  assert.deepStrictEqual(notes.map((n) => n.data), [{ VideoSourceConfigurationToken: 'vsconf', IsMotion: 'true' }, { IsPeople: 'false' }]);
  assert.deepStrictEqual(notes.map(motionOf), [true, false]);
  assert.strictEqual(motionOf({ topic: 'tns1:RuleEngine/X/Motion', data: { Rule: 'r', Detected: 'true' } }), true);
});

test('events of newer cameras: pets, vehicles and the rest are motion, covering the camera is not', () => {
  const smart = (data, topic = 'tns1:RuleEngine/TPSmartEventDetector/TPSmartEvent') => ({ topic, data });
  for (const k of ['IsPeople', 'IsVehicle', 'IsPet', 'IsLineCross', 'IsIntrusion', 'IsPackageDeliver', 'IsPackagePickup']) {
    assert.deepStrictEqual([motionOf(smart({ [k]: 'true' })), motionOf(smart({ [k]: 'false' }))], [true, false], k);
  }
  for (const topic of ['tns1:RuleEngine/TPSmartEventDetector/TPSmartEvent', 'tns1:RuleEngine/CellMotionDetector/Tamper']) {
    assert.deepStrictEqual([motionOf(smart({ IsTamper: 'true' }, topic)), tamperOf(smart({ IsTamper: 'true' }, topic))], [null, true]);
  }
  assert.strictEqual(motionOf(smart({ IsSomethingNew: 'true' })), null);
});

test('several detectors at once: motion is over when the last one says so, or has been silent for a minute', () => {
  const w = new MotionWatcher({});
  const cell = { topic: 'Motion', data: { IsMotion: 'x' } }, pet = { topic: 'Smart', data: { IsPet: 'x' } };
  assert.strictEqual(w.track(cell, true, 0), true);
  assert.strictEqual(w.track(pet, true, 1000), true);
  assert.strictEqual(w.track(cell, false, 2000), true, 'the pet is still there');
  assert.strictEqual(w.track(pet, false, 3000), false);
  w.track(pet, true, 4000);
  assert.strictEqual(w.track(cell, false, 70_000), false, 'a detector that never says it is over');
});
