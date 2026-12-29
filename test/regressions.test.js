'use strict';
// Things that went wrong here, or in other projects for the same devices (python-kasa, Home Assistant), played
// again. The number says where it was reported.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { TapoSim } = require('./sim/tapo-sim');
const { CameraHubSim } = require('./sim/camera-hub-sim');
const { TapoDevice, createDevice, unsupportedReason } = require('../lib/device');
const { parseTapo, md5Upper } = require('../lib/discovery');
const { EnergyCounter, EnergyStore } = require('../lib/matter/energy');
const { HubWatcher } = require('../lib/hubwatch');
const { HomeKitRemote } = require('../lib/homekit-remote');
const { httpPost } = require('../lib/transport/http');
const { refused } = require('../lib/transport/session');
const { StreamSource } = require('../lib/camera/source');
const { CameraRecorder } = require('../lib/camera/recorder');
const { CameraStreamer } = require('../lib/camera/stream');
const { TapoHubPlatform } = require('../platform');

const ME = { email: 'me@example.com', password: 'pw-me' };
const quiet = { debug() {}, info() {}, warn() {}, error() {} };
const code = (c, message = 'x') => Object.assign(new Error(message), { code: c });
const server = (handler) => new Promise((resolve) => {
  const s = http.createServer(handler);
  s.listen(0, '127.0.0.1', () => resolve({ port: s.address().port, stop: () => new Promise((r) => {s.closeAllConnections(); s.close(r);}) }));
});
/** A platform without Homebridge around it: only what the tested method needs. */
const platform = (extra) => Object.assign(Object.create(TapoHubPlatform.prototype), {
  log: quiet, cached: new Map(), handlers: new Map(), matterPlugs: new Map(), matterTwins: new Map(), failures: new Map(), overrides: new Map(), loops: new Map(), pollMs: 3000, ...extra,
});

// ------------------------------------------------------------------ energy

test('energy totals are written while running: a power cut costs minutes, not everything since the start', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'energy-')), 'energy.json');
  const store = new EnergyStore(file);
  const c = store.counter('plug');
  c.update({ todayWh: 100, monthWh: 100 }, 0);
  store.save();
  c.update({ todayWh: 900, monthWh: 900 }, 3600e3);
  store.save();
  assert.equal(new EnergyStore(file).counter('plug').totalWh, 900);
  fs.rmSync(file);
  store.save();
  assert.ok(!fs.existsSync(file), 'nothing new: nothing written (SD cards)');
});

test('energy: a Kasa plug found under a new id after an update goes on counting', () => {
  const store = new EnergyStore('/nonexistent/energy.json');
  store.counter('old').update({ todayWh: 5, monthWh: 700 });
  assert.equal(store.counter('new', 'old').totalWh, 700);
  assert.equal(store.counters.size, 1);
});

test('energy: "today" that falls to 0 for a moment is not counted twice (home-assistant/core#160781)', () => {
  const c = new EnergyCounter({ totalWh: 60_000, lastToday: 500, started: true });
  let t = 0;
  assert.equal(c.update({ todayWh: 510 }, t), 60_010);
  assert.equal(c.update({ todayWh: 0 }, t += 10_000), 60_010);
  assert.equal(c.update({ todayWh: 510 }, t += 10_000), 60_010, 'back again');
  assert.equal(c.update({ todayWh: 515 }, t += 10_000), 60_015, 'and it goes on');
  assert.equal(c.update({ todayWh: 3 }, t += 3600e3), 60_018, 'a real new day');
});

test('energy: a first reading that fails for a moment does not end the power readings (python-kasa#1732, #1845)', async () => {
  for (const [err, after] of [[code('ETIMEDOUT'), undefined], [code(-100001), undefined], [code(-1001), false]]) {
    const dev = { id: 'd', kind: 'plug', ready: true, rec: { model: 'P110M' }, getInfo: async () => ({}), getEnergy: async () => {throw err;} };
    const p = platform({ schedule() {} });
    p.handlers.set('d', { setReachable() {}, update() {}, updateEnergy() {} });
    await p.poll(dev);
    assert.equal(dev.energyCapable, after, String(err.code));
  }
});

// ------------------------------------------------------------------ hubs

test('hub: a button that was taken off it does not silence the buttons after it', async () => {
  const asked = { gone: 0, second: 0 };
  let id = 1;
  const w = new HubWatcher({ triggerLogs: async (child) => {
    asked[child]++;
    if (child === 'gone') {throw code(-1301);}
    return [{ id: id++, event: 'singleClick' }];
  } });
  const got = [];
  w.on('event', (e) => got.push(e.childId));
  w.on('offline', () => assert.fail('the hub is there'));
  w.on('error', () => assert.fail('not a problem of the hub'));
  w.watch('gone', 'button');
  w.watch('second', 'button');
  for (let i = 0; i < 5; i++) {await w.pollOnce(null);}
  assert.deepEqual(asked, { gone: 1, second: 5 });
  assert.equal(got.length, 4);
});

test('hub: twelve devices, more than fit in one answer (home-assistant/core#190810)', async () => {
  const children = Array.from({ length: 12 }, (_, i) => ({ model: 'KE100', category: 'subg.trv', nickname: `Valve ${i + 1}`, target_temp: 20 }));
  const sim = await new TapoSim({ ...ME, kind: 'hub', children }).start();
  try {
    const hub = new TapoDevice({ id: 'h', ip: '127.0.0.1', port: sim.port, protocol: 'klap', model: 'KH100', type: 'SMART.KASAHUB' }, { accounts: [ME] });
    for (let i = 0; i < 5; i++) {
      const kids = await hub.getChildren();
      assert.deepEqual([kids.length, new Set(kids.map((k) => k.device_id)).size, kids.complete], [12, 12, true]);
    }
  } finally {await sim.stop();}
});

test('H200 with nothing on it, or an answer without a list (python-kasa#1722, #1728, #1773)', async () => {
  const sim = await new CameraHubSim({ password: ME.password, children: [] }).start();
  try {
    const rec = parseTapo(Buffer.concat([Buffer.alloc(16), Buffer.from(JSON.stringify({ result: sim.answerToDiscovery }))]), '127.0.0.1');
    const hub = createDevice(rec, { accounts: [ME] });
    await hub.getInfo();
    assert.equal((await hub.getChildren()).length, 0);
    const ask = hub.ask.bind(hub);
    for (const result of [{}, { sum: 0 }, { child_device_list: null }, undefined]) {
      hub.ask = async () => [{ error_code: 0, result }];
      assert.deepEqual([...await hub.getChildren()], []);
    }
    hub.ask = ask;
  } finally {await sim.stop();}
});

test('a full bridge: the device without room is named in the log, the others are added', () => {
  const lines = [], added = [];
  const p = platform({ log: { ...quiet, warn: (m) => lines.push(m) }, addChild: (hub, c) => {
    if (c.device_id === 'b') {throw code('BRIDGE_FULL', 'no room for "b"');}
    added.push(c.device_id);
  } });
  const hub = { id: 'h', rec: { model: 'H100' }, known: new Set() };
  for (let i = 0; i < 3; i++) {p.addChildren(hub, ['a', 'b', 'c'].map((device_id) => ({ device_id })));}
  assert.deepEqual([added, lines.length], [['a', 'c'], 1]);
});

// ------------------------------------------------------------------ logins and connections

test('a device that counts too many logins is left alone (python-kasa#1752: ACCOUNT_ERROR -2101)', async () => {
  refused.clear();
  let asked = 0;
  const s = await server((req, res) => {
    let body = '';
    req.on('data', (d) => {body += d;});
    req.on('end', () => {
      const { params } = JSON.parse(body);
      if (params.sub_method !== 'discover') {asked++;}
      res.end(JSON.stringify(params.sub_method === 'discover' ? { error_code: 0, result: { tpap: { pake: [2], user_hash_type: 0 } } } : { error_code: -2101 }));
    });
  });
  try {
    const dev = createDevice({ id: 'x', ip: '127.0.0.1', port: s.port, protocol: 'tpap', model: 'P115', type: 'SMART.TAPOPLUG', mac: 'AA', owner: md5Upper(ME.email) }, { accounts: [ME] });
    for (let i = 0; i < 4; i++) {await assert.rejects(dev.getInfo(), (e) => e.code === 'WRONG_LOGIN' && /too many/.test(e.message));}
    assert.equal(asked, 1, 'asked once, then not for an hour');
  } finally {
    refused.clear();
    await s.stop();
  }
});

test('HS200 with firmware 1.4.0 (python-kasa#1847, #1890): the advice is the setting that works', () => {
  const why = unsupportedReason({ protocol: 'aes', family: 'tapo', model: 'HS200', type: 'SMART.KASASWITCH' });
  assert.match(why, /Switch Third-Party Compatibility off/);
  assert.equal(unsupportedReason({ protocol: 'tpap', family: 'tapo', model: 'HS200', type: 'SMART.KASASWITCH' }), null, 'and then it can be used');
});

const answer = (result) => Buffer.concat([Buffer.alloc(16), Buffer.from(JSON.stringify({ result: { device_id: 'x', mac: '00-00-5E-00-53-01', ...result } }))]);
test('DL100 lock (python-kasa#1693): its login goes through the cloud, and that is what we say', () => {
  const rec = parseTapo(answer({ device_type: 'SMART.TAPOLOCK', device_model: 'DL100(US)', mgt_encrypt_schm: { encrypt_type: 'DLKLAP', http_port: 80, lv: 2 } }), '192.0.2.1');
  assert.equal(rec.protocol, 'dlklap');
  assert.match(unsupportedReason(rec), /cloud/);
  assert.equal(createDevice(rec, { accounts: [ME] }).supported, false);
});

test('discovery: fields of newer firmware do no harm (home-assistant-tapo-p100#1030)', () => {
  const rec = parseTapo(answer({ device_type: 'SMART.TAPOPLUG', device_model: 'P110M(EU)', something: { new: 1 }, mgt_encrypt_schm: { encrypt_type: 'KLAP', http_port: 80, lv: 2, new_klap: 1, is_support_https: false } }), '192.0.2.1');
  assert.deepEqual([rec.protocol, rec.model, rec.port], ['klap', 'P110M', 80]);
});

test('KLAP: a session whose numbers are used up is opened again (python-kasa#1904)', async () => {
  const sim = await new TapoSim({ ...ME }).start();
  try {
    const dev = createDevice({ id: 'x', ip: '127.0.0.1', port: sim.port, protocol: 'klap', model: 'P110', type: 'SMART.TAPOPLUG' }, { accounts: [ME] });
    await dev.getInfo();
    dev.transport.session.seq = 0x7fffffff;
    const before = dev.transport.session;
    await dev.getInfo();
    assert.notEqual(dev.transport.session, before);
  } finally {await sim.stop();}
});

test('a kept connection the device closes at the wrong moment: asked once more, on a new one', async () => {
  let drop = 0, seen = 0;
  const s = await server((req, res) => {
    seen++;
    req.resume();
    if (drop > 0) {
      drop--;
      return req.socket.destroy();
    }
    req.on('end', () => res.end('ok'));
  });
  const url = `http://127.0.0.1:${s.port}/`;
  try {
    await httpPost(url, Buffer.from('1'));
    await new Promise((r) => setTimeout(r, 20));
    drop = 1;
    assert.equal((await httpPost(url, Buffer.from('2'))).body.toString(), 'ok');
    assert.equal(seen, 3);
    await new Promise((r) => setTimeout(r, 20));
    drop = 5;
    await assert.rejects(httpPost(url, Buffer.from('3')), (e) => e.code === 'ECONNRESET');
    assert.equal(seen, 5, 'one more time, not for ever');
  } finally {await s.stop();}
});

test('ES20M (home-assistant/core#150044): hangs when asked every few seconds, so once a minute', async () => {
  for (const [model, ms] of [['ES20M', 60_000], ['HS200', 3000]]) {
    let next;
    const p = platform({ schedule: (dev, t) => {next = t;} });
    await p.poll({ id: 'd', kind: 'kasa-plug', ready: true, rec: { model }, getInfo: async () => ({}) });
    assert.equal(next, ms, model);
  }
});

test('a Kasa plug with new firmware keeps its place in Matter', async () => {
  const mp = { uuid: 'u', device: { id: 'old' } };
  const p = platform({ matterOn: () => true, energy: { counter: () => assert.fail('a second counter') } });
  p.matterTwins.set('new', mp);
  const dev = { id: 'new', rec: { model: 'KP125' } };
  assert.equal(await p.setupMatterPlug(dev, {}, { name: 'x', hkId: 'hk' }), true);
  assert.deepEqual([p.matterPlugs.get('new'), mp.device, p.matterTwins.size], [mp, dev, 0]);
});

test('stopped while it was still looking for devices: nothing is started after that', async () => {
  const p = platform({ config: {}, devices: new Map(), loadCache: () => [], statusLights: { start() {} }, startFastLane() {}, removeHidden: () => assert.fail('went on') });
  p.discoverNow = async () => {p.stopped = true;};
  await p.start();
  assert.deepEqual([p.discoveryTimer, p.energyTimer, p.cameras], [undefined, undefined, undefined]);
});

test('dial: another bridge that restarts in the middle of its answer is an error, not an endless wait', async () => {
  const s = await server((req, res) => {
    res.writeHead(200, { 'Content-Length': 1000 });
    res.write('{"characteristics":');
    setTimeout(() => req.socket.destroy(), 20);
  });
  const configPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'remote-')), 'config.json');
  fs.writeFileSync(configPath, JSON.stringify({ bridge: { username: 'AA', port: s.port, pin: '1' } }));
  try {
    await assert.rejects(new HomeKitRemote({ configPath }).get({ bridge: 'AA', aid: 1, iid: 2 }), (e) => e.code === 'ECONNRESET');
  } finally {await s.stop();}
});

// ------------------------------------------------------------------ cameras

test('recording: ffmpeg that can\'t be started ends that recording, not the bridge', async () => {
  const source = { hold: () => () => {}, consume: () => () => {} };
  const r = new CameraRecorder({ hap: { Characteristic: {} }, streamer: { log: quiet, events() {}, cam: { name: 'c' }, ffmpeg: { path: '/nonexistent/ffmpeg' }, settings: { audio: false }, source: () => source, pick: () => 'hd', redact: (x) => x } });
  r.config = { prebufferLength: 4000, videoCodec: { resolution: [1920, 1080] } };
  await assert.rejects((async () => {for await (const pkt of r.handleRecordingStreamRequest(1)) {assert.fail(pkt);}})(), /ffmpeg could not start/);
});

test('live view that Home prepares and never starts gives its ports back', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const st = new CameraStreamer({ hap: { CameraController: { generateSynchronisationSource: () => 1 } }, cam: { name: 'c', password: 'x' }, ffmpeg: null, log: quiet, settings: {} });
  const side = { port: 1, srtp_key: Buffer.alloc(16), srtp_salt: Buffer.alloc(14) };
  await new Promise((resolve, reject) => {st.prepareStream({ sessionID: 's', targetAddress: '127.0.0.1', video: side, audio: side }, (err) => (err ? reject(err) : resolve()));});
  const { videoSock, audioSock } = st.pending.get('s');
  const closed = Promise.all([videoSock, audioSock].map((s) => new Promise((r) => {s.on('close', r);})));
  t.mock.timers.tick(61_000);
  await closed;
  assert.equal(st.pending.size, 0);
});

test('camera reader: what a stopped ffmpeg still had does not end up in the next one', () => {
  const { EventEmitter } = require('node:events');
  const procs = [];
  const src = new StreamSource({ name: 'c', ffmpegPath: 'x', input: () => 'rtsp://x', log: quiet, stallMs: 0, spawnFn: () => {
    const p = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill() {} });
    procs.push(p);
    return p;
  } });
  src.hold('a');
  src.stop();
  src.start();
  let got = 0;
  src.onData = () => {got++;};
  procs[0].stdout.emit('data', Buffer.alloc(188));
  assert.equal(got, 0);
  procs[1].stdout.emit('data', Buffer.alloc(188));
  assert.equal(got, 1);
  src.close();
});
