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
const { GarageAccessory } = require('../accessories/garage');
const { PlugAccessory } = require('../accessories/plug');
const { BulbAccessory } = require('../accessories/bulb');
const { VacuumAccessory } = require('../accessories/vacuum');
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

const DOOR = { device_id: 'door', category: 'subg.trigger.contact-sensor', model: 'T110', nickname: 'Door', open: false, status: 'online' };
/** A hub whose list of devices is `hub.kids`; `hub.listDown` and `hub.down` make it fail. */
function hubWith(kids) {
  const hub = {
    id: 'hub', kind: 'hub', hasLogs: false, kids, rec: { model: 'H200', mac: '34:EA:34:00:00:01' },
    getInfo: async () => {if (hub.down) {throw gone();} return { nickname: 'Hub', device_id: 'hub' };},
    getChildren: async () => {if (hub.listDown) {throw gone();} return Object.assign([...hub.kids], { complete: true });},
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

// ------------------------------------------------------------------ garage door

function garage(p, setInfo) {
  p.handlers.set('door', { reachable: true, state: { open: 0 } });
  return new GarageAccessory(p, p.accessoryFor('g', 'Garage', Categories.GARAGE_DOOR_OPENER), { id: 'g', setInfo }, 'door');
}

test('garage: asked twice at once is one press, and both hear how it went', async () => {
  const { OPEN, CLOSED } = C.TargetDoorState;
  let presses = 0;
  const g = garage(platform(), async () => {presses++; await wait(20);});
  const all = await Promise.all([OPEN, OPEN, CLOSED].map((v) => set(g, Service.GarageDoorOpener, C.TargetDoorState, v)));
  assert.deepEqual([presses, ...all], [1, 'ok', 'ok', 'ok'], 'closed already: nothing to do for the third');
  clearTimeout(g.timer);

  let tries = 0;
  const bad = garage(platform(), async () => {tries++; await wait(20); throw gone('EHOSTUNREACH');}); // surely not pressed; for an answer that got lost see whatIfGarage
  assert.deepEqual(await Promise.all([set(bad, Service.GarageDoorOpener, C.TargetDoorState, OPEN), set(bad, Service.GarageDoorOpener, C.TargetDoorState, OPEN)]), [NO_RESPONSE, NO_RESPONSE]);
  assert.equal(tries, 1);
  await set(bad, Service.GarageDoorOpener, C.TargetDoorState, OPEN);
  assert.equal(tries, 2, 'a new tap later is a new press');
});

// ------------------------------------------------------------------ hubs

test('hub: a list that keeps failing is not "nothing new": its sensors stop answering, the garage door stays put', async () => {
  const p = platform();
  const hub = hubWith([DOOR]);
  await polls(p, hub, 1);
  const door = p.handlers.get('door');
  let presses = 0;
  const g = new GarageAccessory(p, p.accessoryFor('g', 'Garage', Categories.GARAGE_DOOR_OPENER), { id: 'g', setInfo: async () => {presses++;} }, 'door');
  assert.equal(await get(door, Service.ContactSensor, C.ContactSensorState), 0);
  hub.listDown = true;
  await polls(p, hub, 2);
  assert.equal(await get(door, Service.ContactSensor, C.ContactSensorState), 0, 'a hiccup is nothing');
  await polls(p, hub, 8);
  assert.equal(await get(door, Service.ContactSensor, C.ContactSensorState), NO_RESPONSE);
  assert.equal(await set(g, Service.GarageDoorOpener, C.TargetDoorState, C.TargetDoorState.OPEN), NO_RESPONSE);
  assert.equal(presses, 0);
  assert.equal(p.lines.filter((l) => /doesn't give the state of its devices/.test(l)).length, 1, 'said once');
  hub.listDown = false;
  await polls(p, hub, 1);
  assert.equal(await get(door, Service.ContactSensor, C.ContactSensorState), 0);
  assert.match(p.lines.join('\n'), /its devices can be read again/);
});

test('hub: back again, a sensor that is away itself stays away', async () => {
  const p = platform();
  const hub = hubWith([{ ...DOOR, status: 'offline' }]);
  await polls(p, hub, 1);
  hub.down = true;
  await polls(p, hub, 3);
  hub.down = false;
  await p.poll(hub); // the list was read a moment ago: read again all the same
  assert.equal(await get(p.handlers.get('door'), Service.ContactSensor, C.ContactSensorState), NO_RESPONSE);
  hub.kids = [DOOR];
  await polls(p, hub, 1);
  assert.equal(await get(p.handlers.get('door'), Service.ContactSensor, C.ContactSensorState), 0);
});

test('sensors: no reading is not 0 °C, no water or nobody there', async () => {
  const p = platform();
  const climate = { device_id: 't', category: 'subg.trigger.temp-hmdt-sensor', model: 'T315', nickname: 'Room', status: 'online' };
  const hub = hubWith([climate, { ...climate, device_id: 'l', category: 'subg.trigger.water-leak-sensor', model: 'T300', nickname: 'Leak' }]);
  await polls(p, hub, 1);
  const room = p.handlers.get('t');
  assert.equal(await get(room, Service.TemperatureSensor, C.CurrentTemperature), NO_RESPONSE);
  assert.equal(await get(room, Service.HumiditySensor, C.CurrentRelativeHumidity), NO_RESPONSE);
  assert.equal(await get(p.handlers.get('l'), Service.LeakSensor, C.LeakDetected), NO_RESPONSE);
  hub.kids = [{ ...climate, current_temp: 0, current_humidity: 40 }];
  await polls(p, hub, 1);
  assert.equal(await get(room, Service.TemperatureSensor, C.CurrentTemperature), 0, 'a real 0 is one');
});

test('motion sensor: away is not "no motion"', async () => {
  const p = platform();
  const t100 = { device_id: 'm', category: 'subg.trigger.motion-sensor', model: 'T100', nickname: 'Hall', detected: false, status: 'online' };
  const hub = hubWith([t100]);
  await polls(p, hub, 1);
  assert.equal(await get(p.handlers.get('m'), Service.MotionSensor, C.MotionDetected), false);
  hub.kids = [{ ...t100, status: 'offline' }];
  await polls(p, hub, 1);
  assert.equal(await get(p.handlers.get('m'), Service.MotionSensor, C.MotionDetected), NO_RESPONSE);
});

// ------------------------------------------------------------------ away and back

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

test('vacuum in Matter: one missed answer while it is set up is not the end of it', async () => {
  const p = platform({ matterOn: () => true });
  p.api.matter = { uuid: { generate: (s) => s }, deviceTypes: { RoboticVacuumCleaner: 1 }, registerPlatformAccessories: async () => {}, updateAccessoryState: async () => {} };
  p.overrides.set('v', { matter: true });
  let asked = 0;
  const dev = {
    id: 'v', kind: 'vacuum', rec: { model: 'RV30', mac: '34:EA:34:00:00:02', protocol: 'tpap' }, accountIndex: 0, getInfo: async () => ({ nickname: 'Robot', device_id: 'v' }),
    request: async (m) => {if (!asked++) {throw gone();} return m === 'getVacStatus' ? { status: 6 } : { battery_percentage: 90 };},
  };
  await polls(p, dev, 1);
  assert.equal(p.handlers.has('v'), false);
  await polls(p, dev, 1);
  assert.equal(p.handlers.has('v'), true);
});

// ------------------------------------------------------------------ commands

test('vacuum: "home" works when it is paused or stopped somewhere, and is not sent when it is there', async () => {
  const p = platform();
  const sent = [];
  const v = new VacuumAccessory(p, p.accessoryFor('v', 'Robot', Categories.SWITCH), { id: 'v', request: async (m) => {sent.push(m); return {};} });
  for (const [status, expected] of [[7, 1], [0, 1], [1, 1], [4, 0], [5, 0], [6, 0], [16, 0]]) {
    sent.length = 0;
    v.state.status = status;
    await v.run(false);
    assert.equal(sent.filter((m) => m === 'setSwitchCharge').length, expected, `status ${status}`);
  }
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

// ------------------------------------------------------------------ a value nobody measured

test('before the first reading every state is "No Response"', async () => {
  const p = platform();
  const { FanAccessory } = require('../accessories/fan');
  const { LockAccessory } = require('../accessories/lock');
  const { RelayAccessory } = require('../accessories/relay');
  const acc = (n) => p.accessoryFor(n, n, Categories.OTHER);
  const dev = plugOf();
  const cases = [
    [new PlugAccessory(p, acc('plug'), dev), Service.Outlet, [C.On, C.OutletInUse]],
    [new BulbAccessory(p, acc('bulb'), dev, { brightness: 1 }), Service.Lightbulb, [C.On, C.Brightness]],
    [new RelayAccessory(p, acc('relay'), dev), Service.Switch, [C.On]],
    [new FanAccessory(p, acc('fan'), dev), Service.Fanv2, [C.Active, C.RotationSpeed]],
    [new VacuumAccessory(p, acc('vacuum'), dev), Service.Switch, [C.On]],
    [new VacuumAccessory(p, acc('vacuum2'), dev), Service.Battery, [C.BatteryLevel, C.StatusLowBattery, C.ChargingState]],
    [new LockAccessory(p, acc('lock'), dev), Service.LockMechanism, [C.LockCurrentState, C.LockTargetState]],
    [new LockAccessory(p, acc('lock2'), dev), Service.Battery, [C.BatteryLevel, C.StatusLowBattery]],
  ];
  for (const [h, service, chars] of cases) {for (const c of chars) {assert.equal(await get(h, service, c), NO_RESPONSE, `${h.name} ${c.name}`);}}
});

test('lock: a state this plugin does not know is not "should be locked"', async () => {
  const { LockAccessory } = require('../accessories/lock');
  const p = platform();
  const dev = { ...plugOf(), request: async () => ({ lock_status: 2 }) };
  const h = new LockAccessory(p, p.accessoryFor('l', 'Lock', Categories.DOOR_LOCK), dev);
  await h.read();
  assert.equal(await get(h, Service.LockMechanism, C.LockCurrentState), C.LockCurrentState.UNKNOWN);
  assert.equal(await get(h, Service.LockMechanism, C.LockTargetState), NO_RESPONSE);
});

test('battery: a percentage only from devices that measure one, also when an older version made it up', async () => {
  const p = platform();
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

test('relays: accessories only go after the same answer many times, for a while', () => {
  const { seenAgain } = require('../lib/relays');
  let s = null;
  for (let i = 0; i < 20; i++) {s = seenAgain(s, 'A', undefined, i * 1000);}
  assert.equal(s.sure, false, '20 answers within 20 s can be one hiccup');
  s = seenAgain(s, 'A', undefined, 61_000);
  assert.equal(s.sure, true);
  assert.equal(seenAgain(s, 'B', undefined, 62_000).times, 1, 'something else: from the start');
  assert.equal(seenAgain(seenAgain(null, 'A', undefined, 0), 'A', undefined, 90_000).sure, false, 'two answers are never enough');
});
