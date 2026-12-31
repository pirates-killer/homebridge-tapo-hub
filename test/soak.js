'use strict';
// Does it leak, or get slower? About two hours of normal use in a minute (so give it 600 for a real answer): every kind of device is asked as fast as it answers,
// while sessions are dropped, devices go away and come back, and Home switches things.
//
//   node --expose-gc test/soak.js [seconds]           devices (simulated ones run in a process of their own)
//   node --expose-gc test/soak.js [seconds] camera    live views, snapshots and recordings (needs ffmpeg with libx264)
//
// It prints a line per sample and fails when memory, timers or open files keep growing.
const { fork, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { monitorEventLoopDelay } = require('node:perf_hooks');

const ME = { email: 'me@example.com', password: 'pw' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const quiet = { debug() {}, info() {}, warn() {}, error() {}, success() {}, log() {} };

async function simulate() {
  const { TapoSim } = require('./sim/tapo-sim');
  const { KasaSim } = require('./sim/kasa-sim');
  const { record } = require('./e2e/_homebridge');
  const sims = await Promise.all([
    new TapoSim({ ...ME, nickname: 'Plug' }), new TapoSim({ ...ME, nickname: 'Plug TPAP', tpap: {}, encrypt: 'TPAP' }),
    new TapoSim({ ...ME, kind: 'bulb', nickname: 'Bulb' }),
    new TapoSim({ ...ME, kind: 'hub', nickname: 'Hub', children: [
      { model: 'S200D', nickname: 'Dial' }, { model: 'S200B', nickname: 'Button' }, { model: 'T100', nickname: 'Motion' },
      { model: 'T315', category: 'subg.trigger.temp-hmdt-sensor', nickname: 'Climate', current_temp: 21.4, current_humidity: 61, temp_unit: 'celsius' },
      { model: 'T110', category: 'subg.trigger.contact-sensor', nickname: 'Door', open: false },
      { model: 'KE100', category: 'subg.trv', nickname: 'Valve', current_temp: 19, target_temp: 21, min_control_temp: 5, max_control_temp: 30, trv_states: [] },
    ] }),
    new KasaSim({ ...ME, model: 'HS110', alias: 'Kasa', watts: 12, totalWh: 5 }),
  ].map((s) => s.start()));
  let away = null;
  for (const s of sims) {
    const handle = s.handle.bind(s);
    s.handle = (req, res) => (away === s ? req.socket.destroy() : handle(req, res));
  }
  const hub = sims[3];
  let n = 0;
  setInterval(() => {
    n++;
    hub.addEvent(n % 2, 'rotation', { rotate_deg: n % 3 ? 30 : -30 });
    hub.addEvent(2, 'motion');
    for (const c of hub.children) {if (c.logs.length > 300) {c.logs.length = 100;}}
    if (n % 10 === 0) {for (const s of sims) {s.sessions.clear(); s.tpap?.sessions.clear();}} // every session ends
    if (n % 25 === 0) {away = sims[(n / 25) % sims.length];}
    if (n % 25 === 5) {away = null;}
    for (const s of sims) {s.requests.length = 0; if (s.commands) {s.commands.length = 0;}}
  }, 100);
  process.send(sims.map((s) => record(s, s instanceof KasaSim ? { type: 'IOT.SMARTPLUGSWITCH' } : s.tpap ? { protocol: 'tpap', owner: s.owner } : {})));
}

const open = () => (fs.existsSync('/proc/self/fd') ? fs.readdirSync('/proc/self/fd').length : 0);

/** Samples until the time is up; the first third is warming up. Growth is judged between the middle and the end. */
async function measure(seconds, count, check) {
  const loop = monitorEventLoopDelay({ resolution: 5 });
  loop.enable();
  const samples = [];
  const cpu0 = process.cpuUsage();
  for (let i = 0; i < 12; i++) {
    await sleep((seconds * 1000) / 12);
    global.gc();
    global.gc();
    const m = process.memoryUsage();
    const s = { n: count(), heap: m.heapUsed / 1e6, out: (m.external) / 1e6, rss: m.rss / 1e6, timers: process.getActiveResourcesInfo().length, files: open(), p99: loop.percentile(99) / 1e6, max: loop.max / 1e6 };
    loop.reset();
    samples.push(s);
    console.log(`${String(s.n).padStart(8)} done | heap ${s.heap.toFixed(2)} MB, buffers ${s.out.toFixed(2)}, process ${s.rss.toFixed(0)} | ${s.timers} timers/sockets, ${s.files} files | held up p99 ${s.p99.toFixed(0)} ms, most ${s.max.toFixed(0)}`);
  }
  const cpu = process.cpuUsage(cpu0);
  const mean = (list, k) => list.reduce((a, s) => a + s[k], 0) / list.length;
  const a = samples.slice(4, 8), b = samples.slice(8);
  const grown = { heap: mean(b, 'heap') - mean(a, 'heap'), out: mean(b, 'out') - mean(a, 'out'), timers: mean(b, 'timers') - mean(a, 'timers'), files: mean(b, 'files') - mean(a, 'files') };
  const per = mean(b, 'n') - mean(a, 'n');
  console.log(`grown over ${Math.round(per)}: heap ${(grown.heap * 1000).toFixed(0)} kB, buffers ${(grown.out * 1000).toFixed(0)} kB, timers ${grown.timers.toFixed(1)}, files ${grown.files.toFixed(1)} | CPU ${((cpu.user + cpu.system) / 1000 / samples.at(-1).n).toFixed(2)} ms each`);
  const bad = check(grown);
  console.log(bad ? `LEAK? ${bad}` : 'SOAK OK');
  process.exit(bad ? 1 : 0);
}

async function devices(seconds) {
  const sims = fork(__filename, ['sims']);
  process.on('exit', () => sims.kill('SIGKILL'));
  const records = await new Promise((r) => {sims.once('message', r);});
  const { HomebridgeAPI } = await import('../node_modules/homebridge/dist/api.js');
  const { TapoHubPlatform } = require('../platform');
  const api = new HomebridgeAPI();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapohub-soak-'));
  api.user = { storagePath: () => dir, configPath: () => path.join(dir, 'config.json') };
  const target = { type: 'tapo', id: records[2].id };
  const p = new TapoHubPlatform(quiet, { accounts: [ME], _testDevices: records, sweep: false, buttons: [{ id: 'dial', rotate: { mode: 'level', targets: [target] } }] }, api);
  p.discoverNow = async () => {};
  p.pollMs = 5;
  let n = 0;
  const poll = p.poll.bind(p);
  p.poll = (d) => {n++; return poll(d);};
  await p.start();
  for (let i = 0; i < 100 && p.handlers.size < 10; i++) {await sleep(100);}
  if (p.handlers.size < 10) {throw new Error(`only ${p.handlers.size} accessories`);}
  for (const w of p.watchers.values()) {
    w.intervalMs = 5;
    const ask = w.pollOnce.bind(w);
    w.pollOnce = (o) => {n++; return ask(o);};
  }
  // Home: switches and dims; discovery: the same devices again and again
  const { Service, Characteristic } = api.hap;
  let k = 0;
  setInterval(() => {
    k++;
    for (const r of records) {p.upsertDevice({ ...r });}
    for (const h of p.handlers.values()) {
      const s = h.accessory.getService(Service.Outlet) || h.accessory.getService(Service.Lightbulb);
      if (s) {s.getCharacteristic(Characteristic.On).handleSetRequest(k % 2 === 0).catch(() => {});}
      if (s && s.testCharacteristic(Characteristic.Brightness)) {s.getCharacteristic(Characteristic.Brightness).handleSetRequest(1 + (k % 100)).catch(() => {});}
    }
    p.energy.save();
    p.saveCache();
  }, 200);
  console.log(`${p.handlers.size} accessories; a normal day is about 29 000 looks at a device and 216 000 at a hub`);
  await measure(seconds, () => n, (g) => (g.heap > 1.5 ? 'memory' : g.out > 2 ? 'buffers' : g.timers > 6 ? 'timers or sockets' : g.files > 6 ? 'open files' : null));
}

async function camera(seconds) {
  const hap = require('@homebridge/hap-nodejs');
  const { CameraStreamer, probeFfmpeg } = require('../lib/camera/stream');
  const ffmpeg = await probeFfmpeg();
  const spawnSource = (bin) => spawn(bin, ['-hide_banner', '-loglevel', 'error', '-re', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '10', '-f', 'mpegts', '-flush_packets', '1', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const st = new CameraStreamer({ hap, cam: { name: 'c', ip: '127.0.0.1', username: 'u', password: 'p' }, ffmpeg, log: quiet, settings: { recording: true, audio: false }, spawnSource });
  st.controller = { forceStopStreamingSession() {} };
  for (const w of ['hd', 'sd']) {st.source(w).lingerMs = 50;} // the camera stream is opened again and again
  st.recorder.config = { prebufferLength: 1000, videoCodec: { resolution: [1920, 1080] } };
  let n = 0;
  const side = (port) => ({ port, srtp_key: Buffer.alloc(16, 1), srtp_salt: Buffer.alloc(14, 1) });
  const view = async () => {
    const sessionID = `s${++n}`;
    await new Promise((resolve, reject) => {st.prepareStream({ sessionID, targetAddress: '127.0.0.1', video: side(45678), audio: side(45680) }, (e) => (e ? reject(e) : resolve()));});
    await new Promise((resolve) => {st.handleStreamRequest({ sessionID, type: hap.StreamRequestTypes.START, video: { height: n % 2 ? 1080 : 360, pt: 99, mtu: 1316 }, audio: {} }, resolve);});
    await sleep(1800); // the first picture waits about a second for the viewer
    await new Promise((resolve) => {st.handleStreamRequest({ sessionID, type: hap.StreamRequestTypes.STOP }, resolve);});
  };
  const recording = async () => {
    n++;
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 900);
    try {for await (const pkt of st.recorder.handleRecordingStreamRequest(n, stop.signal)) {void pkt;}} catch {}
  };
  const forever = async (job) => {for (;;) {await job().catch(() => {}); await sleep(100);}};
  forever(view);
  forever(recording);
  forever(async () => {n++; st.snapshotAt = 0; await st.snapshot(320); await sleep(400);});
  await measure(seconds, () => n, (g) => (g.heap > 1.5 ? 'memory' : g.out > 6 ? 'buffers' : g.timers > 8 ? 'timers, sockets or processes' : g.files > 8 ? 'open files' : null));
}

const [what = '55', kind] = process.argv.slice(2);
(what === 'sims' ? simulate() : kind === 'camera' ? camera(Number(what)) : devices(Number(what))).catch((err) => {
  console.error('FAIL', err);
  process.exit(1);
});
