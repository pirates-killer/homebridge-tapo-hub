'use strict';
// End-to-end: real Homebridge + simulated boxes with several relays: an S112 as two switches, an S112
// as a roller shutter and a P304M strip. Three starts of the same Homebridge:
//  1. as older versions saw them: one accessory for the whole box
//  2. with relays: the old one goes, every relay works on its own, the work mode changes, offline and back
//  3. again: nobody lost their identity in Home; relay log off
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert');
const { TapoSim } = require('../sim/tapo-sim');

const ME = { email: 'me@example.com', password: 'pw' };
const PIN = '031-45-154';
const PORT = 51900 + Math.floor(Math.random() * 40);
const SW = 'plug.relaymodel.sub-plug', MOTOR = 'plug.relaymodel.sub-motor', SOCKET = 'plug.powerstrip.sub-plug';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T = { info: '3E', name: '23', on: '25', switch: '49', outlet: '47', inUse: '26', blind: '8C', position: '6D', target: '7C', state: '72', hold: '6F' };

function hap(method, p, body) {
  return new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: { Authorization: PIN, ...(data ? { 'Content-Type': 'application/hap+json', 'Content-Length': data.length } : {}) } }, (res) => {
      let t = ''; res.on('data', (c) => (t += c)); res.on('end', () => resolve({ status: res.statusCode, json: t ? JSON.parse(t) : null }));
    });
    req.on('error', reject); req.end(data || undefined);
  });
}
const nameOf = (a) => a.services.find((s) => s.type === T.info).characteristics.find((c) => c.type === T.name).value;
async function home() {
  const list = (await hap('GET', '/accessories')).json.accessories;
  return Object.fromEntries(list.map((a) => [nameOf(a), a]));
}
const char = (a, type) => a.services.filter((s) => s.type !== T.info).flatMap((s) => s.characteristics).find((c) => c.type === type);
const types = (a) => a.services.map((s) => s.type).filter((t) => [T.switch, T.outlet, T.blind].includes(t)).join();
const put = async (a, type, value) => (await hap('PUT', '/characteristics', { characteristics: [{ aid: a.aid, iid: char(a, type).iid, value }] }));
const get = async (a, type) => (await hap('GET', `/characteristics?id=${a.aid}.${char(a, type).iid}`)).json.characteristics[0];

let hb = null, log = '';
async function until(what, test, ms = 12_000) {
  const end = Date.now() + ms;
  for (;;) {
    let ok = false;
    try {ok = await test();} catch {}
    if (ok) {return ok;}
    if (Date.now() > end) {throw new Error(`waited in vain: ${what}`);}
    await sleep(150);
  }
}
function start(dir, plugins) {
  log = '';
  hb = spawn(process.execPath, [path.resolve(__dirname, '../../node_modules/homebridge/bin/homebridge.js'), '-U', dir, '-P', plugins, '--strict-plugin-resolution', '-I'], { stdio: ['ignore', 'pipe', 'pipe'] });
  hb.stdout.on('data', (d) => (log += d));
  hb.stderr.on('data', (d) => (log += d));
}
async function stop() {
  const gone = new Promise((r) => hb.once('exit', r));
  hb.kill('SIGTERM');
  await gone;
}

(async () => {
  const s112 = await new TapoSim({ ...ME, model: 'S112', type: 'SMART.TAPOSWITCH', nickname: 'Hall Module', relays: [{ category: SW, nickname: 'Hall Light' }, { category: SW, nickname: 'Porch Light' }, { category: MOTOR, nickname: 'Hall Shutter' }] }).start();
  s112.workMode('switch');
  const roller = await new TapoSim({ ...ME, model: 'S112', type: 'SMART.TAPOSWITCH', nickname: 'Bedroom Module', relays: [{ category: SW, nickname: 'x' }, { category: SW, nickname: 'x' }, { category: MOTOR, nickname: 'Bedroom Shutter' }] }).start();
  roller.workMode('motor');
  roller.speed = 25;
  const strip = await new TapoSim({ ...ME, model: 'P304M', nickname: 'Desk Strip', relays: [{ category: SOCKET, nickname: 'Socket', watts: 60 }, { category: SOCKET, nickname: 'Socket' }, { category: SOCKET, nickname: 'Hidden One' }] }).start();
  const plug = await new TapoSim({ ...ME, nickname: 'Plain Plug' }).start();
  const sims = [s112, roller, strip, plug];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapohub-relays-'));
  const rec = (sim) => ({ id: sim.state.device_id, ip: '127.0.0.1', port: sim.port, protocol: 'klap', family: 'tapo', model: sim.state.model, type: sim.state.type, mac: sim.state.mac });
  const config = {
    bridge: { name: 'TapoHub Relays', username: '0E:AA:BB:CC:EE:03', port: PORT, pin: PIN },
    platforms: [{ platform: 'TapoHub', accounts: [ME], sweep: false, discoverySeconds: 3600, pollSeconds: 1, relayLog: true, _testSureMs: 3000, _testDevices: sims.map(rec), devices: [{ id: strip.relays[2].device_id, hidden: true }] }],
  };
  const save = () => fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(config));
  save();
  const plugins = path.join(dir, 'plugins');
  fs.mkdirSync(plugins);
  fs.symlinkSync(path.resolve(__dirname, '../..'), path.join(plugins, 'homebridge-tapo-hub'));
  try {
    // 1. the old way: every box is one accessory
    const relays = sims.map((s) => s.relays);
    for (const s of sims) {s.relays = null; s.state.device_on = false;}
    start(dir, plugins);
    let h = await until('the four boxes', async () => {const x = await home(); return Object.keys(x).length >= 5 && x;}, 25_000);
    assert.ok(h['Hall Module'] && h['Desk Strip'] && h['Plain Plug'], Object.keys(h).join());
    const plain = [h['Plain Plug'].aid, char(h['Plain Plug'], T.on).iid];
    await stop();

    // 2. with relays
    sims.forEach((s, i) => {if (relays[i]) {s.relays = relays[i]; delete s.state.device_on;}});
    start(dir, plugins);
    h = await until('relays in, boxes out', async () => {const x = await home(); return x['Hall Light'] && x['Bedroom Shutter'] && x['Socket 2'] && !x['Hall Module'] && !x['Desk Strip'] && !x['Bedroom Module'] && x;}, 25_000);
    console.log('accessories:', Object.keys(h).join(', '));
    assert.deepStrictEqual(Object.keys(h).filter((n) => n !== nameOf(Object.values(h)[0])).sort(), ['Bedroom Shutter', 'Hall Light', 'Plain Plug', 'Porch Light', 'Socket 1', 'Socket 2']);
    assert.strictEqual(types(h['Hall Light']), T.switch);
    assert.strictEqual(types(h['Socket 1']), T.outlet);
    assert.strictEqual(types(h['Bedroom Shutter']), T.blind);
    assert.deepStrictEqual([h['Plain Plug'].aid, char(h['Plain Plug'], T.on).iid], plain, 'a normal plug keeps its identity');

    // each relay on its own, and changes made elsewhere arrive
    assert.strictEqual((await put(h['Porch Light'], T.on, true)).status, 204);
    assert.deepStrictEqual(s112.relays.slice(0, 2).map((r) => r.device_on), [false, true]);
    await sleep(2600);
    assert.ok((await get(h['Porch Light'], T.on)).value, 'stays on: the bug in #10');
    s112.relays[0].device_on = true;
    await until('wall switch', async () => Boolean((await get(h['Hall Light'], T.on)).value));
    await put(h['Socket 2'], T.on, true);
    assert.deepStrictEqual(strip.relays.map((r) => r.device_on), [false, true, false]);
    strip.relays[0].device_on = true;
    await until('60 W: in use', async () => Boolean((await get(h['Socket 1'], T.inUse)).value));

    // the shutter: to 50 %, then all the way with a stop on the road
    const sh = h['Bedroom Shutter'];
    await put(sh, T.target, 50);
    assert.strictEqual((await get(sh, T.target)).value, 50);
    assert.strictEqual((await get(sh, T.state)).value, 1, 'opening');
    const road = new Set();
    await until('50 %', async () => {road.add((await get(sh, T.position)).value); return road.has(50) && (await get(sh, T.state)).value === 2;});
    assert.ok(road.size >= 3, `positions on the way: ${[...road]}`);
    await put(sh, T.target, 0);
    await sleep(900);
    await put(sh, T.hold, true);
    await until('stopped', async () => (await get(sh, T.state)).value === 2);
    const at = (await get(sh, T.position)).value;
    assert.ok(at > 0 && at < 50, `stopped at ${at}`);
    await sleep(1500);
    assert.strictEqual((await get(sh, T.target)).value, (await get(sh, T.position)).value, 'target follows a stop');

    // one odd answer changes nothing, a new work mode does
    const list = s112.relays;
    s112.relays = [list[0]];
    const asked = s112.requests.length;
    await until('one short answer', () => s112.requests.length > asked, 5000);
    s112.relays = list;
    await sleep(2500);
    assert.ok((await home())['Porch Light'], 'still there after one odd answer');
    s112.workMode('motor');
    h = await until('shutter instead of lights', async () => {const x = await home(); return x['Hall Shutter'] && !x['Hall Light'] && !x['Porch Light'] && x;});
    s112.workMode('switch');
    h = await until('lights again', async () => {const x = await home(); return x['Hall Light'] && x['Porch Light'] && !x['Hall Shutter'] && x;});

    // offline and back
    const port = strip.port;
    await new Promise((r) => {strip.server.close(r); strip.server.closeAllConnections();});
    await until('No Response', async () => (await get(h['Socket 1'], T.on)).status === -70402, 15_000);
    strip.server = http.createServer((q, r) => strip.handle(q, r));
    await new Promise((r) => strip.server.listen(port, '127.0.0.1', r));
    await until('back', async () => Boolean((await get(h['Socket 1'], T.on)).value), 20_000);

    // the relay log: useful, and safe to post
    const lines = log.split('\n').filter((l) => l.includes('[relay log]'));
    assert.ok(lines.some((l) => /set_device_info \{"device_on":true\} \(multiple\) → ok/.test(l)), 'commands are in it');
    assert.ok(lines.some((l) => /relay 3 reports: .*"motor_status":"pause"/.test(l)), 'readings are in it');
    for (const s of sims) {
      for (const secret of [s.state.device_id, s.state.mac, s.state.mac.replace(/-/g, ''), s.state.nickname, '127.0.0.1', '512345']) {assert.ok(!lines.join('\n').includes(secret), `private: ${secret}`);}
    }
    assert.ok(!/Hall Light|Porch|Bedroom|Socket/.test(lines.join('\n').replace(/^.*?\[relay log\]/gm, '')), 'no names');
    assert.ok(lines.length < 120, `not too much: ${lines.length} lines`);
    const bad = /illegal value|Error:|TypeError|Unhandled/;
    assert.doesNotMatch(log, bad);
    fs.writeFileSync(path.join(dir, 'run2.log'), log);
    const ids = Object.fromEntries(Object.entries(h).map(([n, a]) => [n, a.aid]));
    const pos = (await get(sh, T.position)).value;
    await stop();

    // 3. a normal restart
    config.platforms[0].relayLog = false;
    save();
    start(dir, plugins);
    h = await until('all back', async () => {const x = await home(); return Object.keys(x).length === Object.keys(ids).length && /in Apple Home/.test(log) && x;}, 25_000);
    await sleep(2500);
    h = await home();
    assert.deepStrictEqual(Object.fromEntries(Object.entries(h).map(([n, a]) => [n, a.aid])), ids, 'same accessories, same ids');
    assert.strictEqual((await get(h['Bedroom Shutter'], T.position)).value, pos);
    assert.doesNotMatch(log, /relay log|Added "|not in use|replaced by/);
    assert.doesNotMatch(log, bad);
    await stop();
    console.log(`RELAYS E2E OK (${lines.length} relay log lines)`);
    if (process.argv.includes('--log')) {console.log(lines.join('\n'));}
  } catch (e) {
    console.error(log.slice(-5000));
    console.error('FAIL', e);
    hb.kill();
    process.exit(1);
  }
  await Promise.all(sims.map((s) => s.stop()));
  process.exit(0);
})();
