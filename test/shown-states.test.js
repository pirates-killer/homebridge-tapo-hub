'use strict';
// Home may only show what a device said, and only hear "done" when it was done. Played with the real accessories and
// polling, and devices that fail at the wrong moment.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const hap = require('@homebridge/hap-nodejs');
const { TapoHubPlatform } = require('../platform');
const { PlugAccessory } = require('../accessories/plug');
const { BulbAccessory } = require('../accessories/bulb');
const { MatterPlug } = require('../accessories/matter-plug');
const { HomeKitRemote } = require('../lib/homekit-remote');
const { RotationBinding } = require('../lib/rotation');
const { hold, release } = require('../lib/waiting');

const { Service, Characteristic: C, Categories } = hap;
const NO_RESPONSE = 'No Response';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const gone = (code = 'ETIMEDOUT') => Object.assign(new Error('no answer'), { code });

function platform(extra = {}) {
  const lines = [];
  const say = (m) => lines.push(m);
  return Object.assign(Object.create(TapoHubPlatform.prototype), {
    lines, log: { debug() {}, info: say, warn: say, error: say }, config: {}, accounts: [], pollMs: 3000,
    ...Object.fromEntries(['cached', 'handlers', 'devices', 'garages', 'matterPlugs', 'matterTwins', 'matterCached', 'failures', 'overrides', 'buttonCfg', 'watchers', 'childBySerial', 'loops'].map((k) => [k, new Map()])),
    schedule() {}, requestRediscovery() {}, statusLights: { add() {}, remove() {} },
    api: {
      hap, registerPlatformAccessories() {}, unregisterPlatformAccessories() {}, updatePlatformAccessories() {},
      platformAccessory: function make(name, uuid) {return Object.assign(new hap.Accessory(name, uuid), { context: {} });},
    }, ...extra,
  });
}
const char = (h, service, c) => (h.accessory || h).getService(service).getCharacteristic(c);
const answer = (p) => p.catch((status) => {
  assert.equal(status, hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  return NO_RESPONSE;
});
const get = (h, service, c) => answer(char(h, service, c).handleGetRequest());
const set = (h, service, c, v) => answer(char(h, service, c).handleSetRequest(v, {}).then(() => 'ok'));

/** A hub whose list of devices is `hub.kids`; `hub.listDown` and `hub.down` make it fail. */
function hubWith(kids) {
  const hub = {
    id: 'hub', kind: 'hub', hasLogs: true, kids, rec: { model: 'H200', mac: '34:EA:34:00:00:01' },
    getInfo: async () => {if (hub.down) {throw gone();} return { nickname: 'Hub', device_id: 'hub' };},
    getChildren: async () => {if (hub.listDown) {throw gone();} return Object.assign([...hub.kids], { complete: true });},
    triggerLogs: async () => {if (hub.down) {throw gone();} return [];},
  };
  return hub;
}
async function polls(p, dev, n) {
  for (let i = 0; i < n; i++) {
    dev.lastChildren = 0;
    await p.poll(dev);
  }
}
const plugOf = (getInfo) => ({ id: 'd', kind: 'plug', ready: true, rec: { model: 'P110', protocol: 'klap' }, info: {}, getInfo, setInfo: async () => {} });

test('motion sensor: away is not "no motion"', async () => {
  const p = platform({ buttonPollMs: 150 });
  const t100 = { device_id: 'm', category: 'subg.trigger.motion-sensor', model: 'T100', nickname: 'Hall', detected: false, status: 'online' };
  const hub = hubWith([t100]);
  await polls(p, hub, 1);
  assert.equal(await get(p.handlers.get('m'), Service.MotionSensor, C.MotionDetected), false);
  hub.kids = [{ ...t100, status: 'offline' }];
  await polls(p, hub, 1);
  assert.equal(await get(p.handlers.get('m'), Service.MotionSensor, C.MotionDetected), NO_RESPONSE);
  p.watchers.get('hub').stop();
});

test('a device whose errors take turns is away like any other', async () => {
  const p = platform();
  const errors = ['ETIMEDOUT', 'LOGIN_CHANGED'];
  let i = 0;
  const dev = plugOf(async () => {if (dev.fine) {return { device_on: true };} throw gone(errors[i++] || 'ETIMEDOUT');});
  const h = new PlugAccessory(p, p.accessoryFor('d', 'Plug', Categories.OUTLET), dev);
  p.handlers.set('d', h);
  await polls(p, dev, 6);
  assert.equal(await get(h, Service.Outlet, C.On), NO_RESPONSE);
  assert.equal(p.lines.filter((l) => /is not answering/.test(l)).length, 1);
  dev.fine = true;
  await polls(p, dev, 1);
  assert.equal(await get(h, Service.Outlet, C.On), true);
  assert.match(p.lines.join('\n'), /is reachable again/);
});

test('an accessory from last time: no tap is lost while its device has not answered', async () => {
  const acc = new hap.Accessory('Lamp', hap.uuid.generate('lamp'));
  const on = acc.addService(Service.Lightbulb, 'Lamp').getCharacteristic(C.On);
  acc.getService(Service.Lightbulb).getCharacteristic(C.Brightness);
  on.updateValue(true);
  let now = 0;
  hold(hap, acc, { graceMs: 1000, now: () => now });
  assert.equal(await get(acc, Service.Lightbulb, C.On), true, 'a moment to answer: no flash of No Response at every restart');
  assert.equal(await set(acc, Service.Lightbulb, C.On, false), NO_RESPONSE, 'nothing can be sent yet: say so');
  now = 1000;
  assert.equal(await get(acc, Service.Lightbulb, C.On), NO_RESPONSE);
  assert.equal(await get(acc, Service.Lightbulb, C.Name), 'Lamp');
  release(acc);
  assert.equal(await get(acc, Service.Lightbulb, C.On), true, 'the real handlers take over');
  assert.equal(await set(acc, Service.Lightbulb, C.Brightness, 40), 'ok');
});

test('Matter: an unplugged plug is away, and does not keep the watts of its last reading', async () => {
  const p = platform();
  const sent = [];
  p.api.matter = { uuid: { generate: (s) => s }, deviceTypes: {}, registerPlatformAccessories: async () => {}, updateAccessoryState: async (_, cluster, attrs) => {sent.push(attrs);} };
  const dev = plugOf(async () => {if (dev.down) {throw gone();} return { device_on: true };});
  dev.getEnergy = async () => ({ watts: 25, todayWh: 1, monthWh: 1 });
  const mp = new MatterPlug(p, dev, { name: 'Plug', hkId: 'd', counter: { totalWh: 0, update: () => 0 } });
  await mp.register({ device_on: true });
  p.matterPlugs.set('d', mp);
  await polls(p, dev, 1);
  await wait(1);
  assert.deepEqual(sent.splice(0), [{ activePower: 25_000 }]);
  dev.down = true;
  await polls(p, dev, 5);
  await wait(1);
  assert.deepEqual(sent.splice(0), [{ reachable: false }, { activePower: null }]);
  dev.down = false;
  await polls(p, dev, 1);
  await wait(1);
  assert.deepEqual(sent, [{ reachable: true }, { activePower: 25_000 }]);
});

test('plug: off is not in use, and the meter is asked right after a switch', async () => {
  const p = platform();
  const dev = plugOf();
  const h = new PlugAccessory(p, p.accessoryFor('d', 'Plug', Categories.OUTLET), dev);
  h.update({ device_on: true });
  h.updateEnergy({ watts: 40 });
  assert.equal(await get(h, Service.Outlet, C.OutletInUse), true);
  dev.lastEnergy = 123;
  await set(h, Service.Outlet, C.On, false);
  assert.equal(await get(h, Service.Outlet, C.OutletInUse), false);
  assert.equal(dev.lastEnergy, 0);
  h.update({ device_on: true }); // on again, at the plug itself
  assert.equal(await get(h, Service.Outlet, C.OutletInUse), false, 'on, but the meter has not said anything yet');
  h.updateEnergy({ watts: 40 });
  h.update({ device_on: true });
  assert.equal(await get(h, Service.Outlet, C.OutletInUse), true);
});

test('bulb: a command that fails after Home got its answer is taken back at once', async () => {
  const p = platform();
  const dev = { id: 'b', rec: { model: 'L530' }, info: {}, setInfo: () => new Promise((_, no) => {setTimeout(() => no(gone()), 150);}) };
  const info = { device_on: false, brightness: 50, hue: 0, saturation: 0, color_temp: 4000, color_temp_range: [2500, 6500] };
  const h = new BulbAccessory(p, p.accessoryFor('b', 'Bulb', Categories.LIGHTBULB), dev, info);
  h.update(info);
  assert.deepEqual(await Promise.all([set(h, Service.Lightbulb, C.On, true), set(h, Service.Lightbulb, C.Brightness, 90)]), ['ok', 'ok']);
  await wait(100);
  assert.deepEqual([await get(h, Service.Lightbulb, C.On), await get(h, Service.Lightbulb, C.Brightness), await get(h, Service.Lightbulb, C.ColorTemperature)], [false, 50, 250]);
  assert.equal(char(h, Service.Lightbulb, C.On).value, false, 'and Home is told');
});

test('dial: an accessory that refuses is no success, and a missing value is not the lowest one', async () => {
  let status = -70402;
  let value;
  const srv = http.createServer((req, res) => {
    req.resume().on('end', () => {
      const c = { aid: 2, iid: 9, ...(status ? { status } : {}), ...(value === undefined ? {} : { value }) };
      res.writeHead(status ? 207 : 200, { 'Content-Type': 'application/hap+json' });
      res.end(JSON.stringify({ characteristics: [c] }));
    });
  });
  await new Promise((r) => {srv.listen(0, '127.0.0.1', r);});
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dial-'));
  const configPath = path.join(dir, 'config.json');
  fs.writeFileSync(configPath, JSON.stringify({ bridge: { username: 'AA', port: srv.address().port, pin: '1' } }));
  try {
    const remote = new HomeKitRemote({ configPath });
    const target = { bridge: 'AA', aid: 2, iid: 9, kind: 'range', min: 16, max: 30, step: 1 };
    await assert.rejects(remote.set(target, 20), /does not respond/);
    await assert.rejects(remote.get(target), /does not respond/);
    status = -70404;
    await assert.rejects(remote.set(target, 20), /refused it \(HAP status -70404\)/);
    status = 0;
    await assert.rejects(remote.get(target), /gives no value/);
    const wrote = [];
    const lines = [];
    const dial = new RotationBinding({ target, smooth: false, platform: { log: { warn: (m) => lines.push(m) }, remote: { get: (t) => remote.get(t), set: async (t, v) => {wrote.push(v);} } } });
    dial.rotate(30);
    await wait(60);
    assert.deepEqual([wrote, lines.length], [[], 1], 'the heater stays where it is');
    value = 22;
    dial.rotate(30);
    await wait(60);
    assert.deepEqual(wrote, [23]);
  } finally {
    srv.closeAllConnections();
    srv.close();
    fs.rmSync(dir, { recursive: true });
  }
});

test('before the first reading every state is "No Response"', async () => {
  const p = platform();
  const acc = (n) => p.accessoryFor(n, n, Categories.OTHER);
  const dev = plugOf();
  const cases = [
    [new PlugAccessory(p, acc('plug'), dev), Service.Outlet, [C.On, C.OutletInUse]],
    [new BulbAccessory(p, acc('bulb'), dev, { brightness: 1 }), Service.Lightbulb, [C.On, C.Brightness]],
  ];
  for (const [h, service, chars] of cases) {for (const c of chars) {assert.equal(await get(h, service, c), NO_RESPONSE, `${h.name} ${c.name}`);}}
});

test('battery: a percentage only from devices that measure one, also when an older version made it up', async () => {
  const p = platform({ buttonPollMs: 150 });
  const child = { device_id: 'm', category: 'subg.trigger.motion-sensor', model: 'T100', nickname: 'Hall', detected: false, status: 'online', at_low_battery: false };
  const old = p.accessoryFor('m', 'Hall', Categories.SENSOR);
  old.addService(Service.Battery, 'Hall Battery').getCharacteristic(C.BatteryLevel).updateValue(100);
  const hub = hubWith([child]);
  await polls(p, hub, 1);
  const h = p.handlers.get('m');
  assert.equal(await get(h, Service.Battery, C.StatusLowBattery), 0);
  assert.equal(old.getService(Service.Battery).testCharacteristic(C.BatteryLevel), false);
  hub.kids = [{ ...child, battery_percentage: 55 }];
  await polls(p, hub, 1);
  assert.equal(await get(h, Service.Battery, C.BatteryLevel), 55);
  hub.kids = [{ ...child, status: 'offline' }];
  await polls(p, hub, 1);
  assert.equal(await get(h, Service.Battery, C.StatusLowBattery), NO_RESPONSE);
  p.watchers.get('hub').stop();
});

test('motion sensor on an H100: "no motion" only while the hub gives its event log', async () => {
  const p = platform({ buttonPollMs: 150 });
  let down = true;
  const hub = Object.assign(hubWith([{ device_id: 'm', category: 'subg.trigger.motion-sensor', model: 'T100', nickname: 'Hall', status: 'online' }]), {
    hasLogs: true, triggerLogs: async () => {if (down) {throw gone();} return [];},
  });
  await polls(p, hub, 1);
  const h = p.handlers.get('m');
  const w = p.watchers.get('hub');
  const motion = () => get(h, Service.MotionSensor, C.MotionDetected);
  try {
    await w.pollOnce();
    assert.equal(await motion(), NO_RESPONSE, 'not read yet');
    down = false;
    await w.pollOnce();
    assert.equal(await motion(), false);
    down = true;
    for (let i = 0; i < 3; i++) {await w.pollOnce();}
    assert.equal(await motion(), NO_RESPONSE);
    down = false;
    await w.pollOnce();
    assert.equal(await motion(), false);
  } finally {
    p.stopped = true;
    w.stop();
  }
});

test('camera: motion is unknown until the camera reports it, and while it is away', async () => {
  const { CameraAccessory } = require('../accessories/camera');
  const p = platform();
  const acc = p.accessoryFor('c', 'Cam', Categories.IP_CAMERA);
  acc.configureController = () => {};
  const streamer = { controllerOptions: () => ({ cameraStreamCount: 1, delegate: {}, streamingOptions: { supportedCryptoSuites: [0], video: { codec: { profiles: [0], levels: [0] }, resolutions: [[1280, 720, 15]] } } }), stopAll() {}, events() {} };
  const h = new CameraAccessory(p, acc, {}, streamer, { motion: true });
  const motion = () => get(h, Service.MotionSensor, C.MotionDetected);
  assert.equal(await motion(), NO_RESPONSE);
  h.listening();
  assert.equal(await motion(), false);
  h.setMotion(true);
  h.listening(); // the subscription is made again every few minutes
  assert.equal(await motion(), true);
  h.setReachable(false);
  assert.equal(await motion(), NO_RESPONSE);
  h.setReachable(true);
  assert.equal(await motion(), true);
  h.stop();
});

test('hub: a list that fails at the start is asked again, not only after a restart', async () => {
  const p = platform({ buttonPollMs: 150 });
  const hub = hubWith([{ device_id: 'm', category: 'subg.trigger.motion-sensor', model: 'T100', nickname: 'Hall', status: 'online' }]);
  hub.listDown = true;
  await polls(p, hub, 2);
  assert.equal(p.handlers.has('m'), false);
  hub.listDown = false;
  await polls(p, hub, 1);
  assert.equal(p.handlers.has('m'), true);
  p.watchers.get('hub').stop();
});
