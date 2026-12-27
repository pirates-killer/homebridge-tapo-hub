'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { stepDegrees, normSerial, FastLane } = require('../lib/matter/fastlane');
const { RotationArbiter } = require('../lib/matter/arbiter');
const { esmEntry, pickImport, packageDir, findHomebridgeDir, loadMatter } = require('../lib/matter/load');
const { TapoHubPlatform } = require('../platform');

test('fast lane: Level Control step → signed degrees; serials normalised', () => {
  assert.equal(stepDegrees({ stepMode: 0, stepSize: 30 }), 30);
  assert.equal(stepDegrees({ stepMode: 1, stepSize: 90 }), -90);
  assert.equal(stepDegrees({}), 0);
  assert.equal(normSerial('a1-b2-c3-d4-e5-f6'), 'A1B2C3D4E5F6');
  assert.equal(normSerial('A1B2C3D4E5F6'), 'A1B2C3D4E5F6');
  assert.equal(normSerial(undefined), '');
});

test('arbiter: trigger-log turns are skipped while Matter delivers, used again when it is silent', () => {
  let now = 1000;
  const a = new RotationArbiter({ windowMs: 8000, now: () => now });
  assert.equal(a.useLogTurn('btn'), true); // never heard from Matter
  a.matterTurn('btn');
  now += 2500;
  assert.equal(a.useLogTurn('btn'), false); // the log's late copy of that turn
  assert.equal(a.useLogTurn('other'), true);
  now += 8000;
  assert.equal(a.useLogTurn('btn'), true); // Matter silent: fall back
});

test('loader: ESM entry from an exports map (exact, pattern, conditions)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapohub-exports-'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'x',
    exports: {
      '.': { import: { types: './a.d.ts', default: './dist/esm/index.js' }, require: './dist/cjs/index.js' },
      './devices/*': { import: { default: './dist/esm/devices/*.js' }, require: { default: './dist/cjs/devices/*.js' } },
      './platform': { node: { import: { default: './dist/esm/platform/node.js' } }, default: { import: './dist/esm/platform/default.js' } },
    },
  }));
  assert.equal(esmEntry(dir), path.join(dir, 'dist/esm/index.js'));
  assert.equal(esmEntry(dir, 'devices/dimmable-light'), path.join(dir, 'dist/esm/devices/dimmable-light.js'));
  assert.equal(esmEntry(dir, 'platform'), path.join(dir, 'dist/esm/platform/node.js'));
  assert.throws(() => esmEntry(dir, 'nope'), /does not export/);
  assert.equal(pickImport({ require: './c.js' }), null);
});

test('loader: finds the homebridge package from the running script', () => {
  const hb = packageDir(path.join(__dirname, '..'), 'homebridge');
  assert.ok(hb);
  assert.equal(findHomebridgeDir({ argv: ['node', path.join(hb, 'bin', 'homebridge.js')] }), hb);
  assert.equal(findHomebridgeDir({ argv: [] }), hb); // dev fallback
});

function fakePlatform() {
  const seen = [];
  const handler = { serial: 'A1B2C3D4E5F6', onEvent: (ev) => seen.push(ev) };
  const p = Object.create(TapoHubPlatform.prototype);
  Object.assign(p, {
    log: { debug: () => {}, info: () => {}, warn: () => {} },
    handlers: new Map([['child1', handler]]),
    childBySerial: new Map([['A1B2C3D4E5F6', 'child1']]),
    arbiter: new RotationArbiter({ windowMs: 8000 }),
    fastLane: { isBound: () => true },
  });
  return { p, seen };
}

test('platform: Matter turns go to the button, the trigger log copy is dropped, presses stay on the log', () => {
  const { p, seen } = fakePlatform();
  p.onFastLaneEvent({ serial: 'A1B2C3D4E5F6', type: 'rotate', degrees: 30 });
  p.onFastLaneEvent({ serial: 'A1B2C3D4E5F6', type: 'toggle' }); // ignored: presses come from the log
  p.onFastLaneEvent({ serial: 'FFFFFFFFFFFF', type: 'rotate', degrees: 30 }); // unknown button
  p.onHubEvent({ childId: 'child1', type: 'rotate', degrees: 30 }); // late copy
  p.onHubEvent({ childId: 'child1', type: 'single' });
  assert.deepEqual(seen.map((e) => `${e.type}${e.degrees ? ` ${e.degrees}` : ''}${e.source ? ` ${e.source}` : ''}`), ['rotate 30 matter', 'single']);
});

test('platform: without a fast lane every trigger-log event is used', () => {
  const { p, seen } = fakePlatform();
  p.fastLane = null;
  p.onHubEvent({ childId: 'child1', type: 'rotate', degrees: -60 });
  assert.equal(seen.length, 1);
});

test('fast lane starts on the dev Homebridge matter.js and waits for a pairing code', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapohub-matter-'));
  const msgs = [];
  const lane = new FastLane({
    storageDir: dir, port: 20000 + Math.floor(Math.random() * 20000),
    log: { info: (m) => msgs.push(m), warn: (m) => msgs.push(m), debug: () => {} },
    loader: () => loadMatter({ homebridgeDir: findHomebridgeDir({ argv: [] }) }),
  });
  await lane.start();
  assert.equal(lane.status.state, 'unpaired');
  assert.match(msgs.join('\n'), /not paired/);
  try {
    // a turn of the dial: an event, and no error back to the hub
    const turns = [];
    lane.on('event', (e) => turns.push([e.type, e.degrees]));
    const ep = await lane.receiver('AABBCC');
    const options = { transitionTime: 0, optionsMask: {}, optionsOverride: {} };
    await ep.act((agent) => agent.levelControl.step({ stepMode: 1, stepSize: 30, ...options }));
    await ep.act((agent) => agent.levelControl.stepWithOnOff({ stepMode: 0, stepSize: 90, ...options }));
    assert.deepEqual(turns, [['rotate', -30], ['rotate', 90]]);
  } finally {
    await lane.stop();
  }
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'fastlane.json'), 'utf8')).status.state, 'stopped');
});

test('energy counter: lifetime total from "today" readings, survives day change and restarts', () => {
  const { EnergyCounter } = require('../lib/matter/energy');
  const HOUR = 3600e3;
  const c = new EnergyCounter(null);
  assert.equal(c.update({ todayWh: 100, monthWh: 5000 }, 0), 5000); // starts from this month
  assert.equal(c.update({ todayWh: 160, monthWh: 5060 }, HOUR), 5060);
  assert.equal(c.update({ todayWh: 20, monthWh: 5080 }, 9 * HOUR), 5080); // new day
  assert.equal(c.update({ todayWh: null }), 5080);
  const again = new EnergyCounter(JSON.parse(JSON.stringify(c)));
  assert.equal(again.update({ todayWh: 50 }), 5110);
});

function matterApi(enabled = true) {
  const calls = [];
  const matter = {
    uuid: { generate: (s) => `uuid-${s}` },
    deviceTypes: { OnOffOutlet: 'OnOffOutlet' },
    registerPlatformAccessories: async (p, pl, accs) => {calls.push(['register', accs[0]]);},
    unregisterPlatformAccessories: async (p, pl, accs) => {calls.push(['unregister', accs[0].UUID]);},
    updateAccessoryState: async (uuid, cluster, attrs) => {calls.push(['update', cluster, attrs]);},
  };
  return { calls, api: { matter: enabled ? matter : undefined, isMatterEnabled: () => enabled } };
}

test('Matter plug: outlet with power + energy, switch handlers, watts and throttled energy updates', async () => {
  const { MatterPlug } = require('../accessories/matter-plug');
  const { EnergyCounter } = require('../lib/matter/energy');
  const { calls, api } = matterApi();
  const sets = [];
  const dev = { id: 'd1', info: { device_on: false }, setInfo: async (p) => {sets.push(p);} };
  const platform = { api, log: { warn: () => {}, debug: () => {}, info: () => {} }, PLUGIN: 'p', PLATFORM: 'P', deviceChanged: () => {}, devicePolled: () => {} };
  const mp = new MatterPlug(platform, dev, { name: 'Milk Warmer', hkId: 'hk1', model: 'P110', serial: '00-11-22-33-44-55', counter: new EnergyCounter({ totalWh: 1.5, lastToday: 0, started: true }) });
  await mp.register({ device_on: false });
  const acc = calls[0][1];
  assert.equal(acc.deviceType, 'OnOffOutlet');
  assert.equal(acc.serialNumber, '001122334455');
  assert.deepEqual(acc.clusters.electricalEnergyMeasurement, { cumulativeEnergyImported: { energy: 1500 } });
  assert.ok('activePower' in acc.clusters.electricalPowerMeasurement);
  await acc.handlers.onOff.on();
  assert.deepEqual(sets, [{ device_on: true }]);
  mp.updateEnergy({ watts: 12.5, todayWh: 2 });
  mp.updateEnergy({ watts: 12.5, todayWh: 3 }); // same watts: no update; energy throttled
  await new Promise((r) => setImmediate(r));
  const updates = calls.filter((c) => c[0] === 'update');
  assert.deepEqual(updates[0], ['update', 'electricalPowerMeasurement', { activePower: 12500 }]);
  assert.deepEqual(updates[1], ['update', 'electricalEnergyMeasurement', { cumulativeEnergyImported: { energy: 3500 } }]);
  assert.equal(updates.length, 2);
});

test('platform: a Matter plug replaces its HomeKit copy; with Matter off it stays in HomeKit', async () => {
  for (const enabled of [true, false]) {
    const { calls, api } = matterApi(enabled);
    const p = Object.create(TapoHubPlatform.prototype);
    const removed = [];
    Object.assign(p, {
      api, log: { warn: () => {}, debug: () => {}, info: () => {} }, PLUGIN: 'p', PLATFORM: 'P',
      matterPlugs: new Map(), matterTwins: new Map(), matterCached: new Map(), handlers: new Map(), accounts: [],
      energy: { counter: () => new (require('../lib/matter/energy').EnergyCounter)(null) },
      overrides: new Map([['d1', { id: 'd1', matter: true }]]),
      unregister: (uuid) => removed.push(uuid), uuid: (id) => `hap-${id}`,
      accessoryFor: () => ({ getService: () => null, addService: () => ({ setCharacteristic() {}, getCharacteristic: () => ({ onGet() {return this;}, onSet() {return this;} }) }), getServiceById: () => null, displayName: 'x' }),
    });
    const dev = { id: 'd1', kind: 'plug', rec: { model: 'P110', mac: 'AA' }, accountIndex: null, setInfo: async () => {} };
    api.hap = { Categories: { OUTLET: 7 }, Service: {}, Characteristic: {} };
    try {
      await p.setupDevice(dev, { device_on: true, nickname: 'Milk Warmer', device_id: 'hk1' });
    } catch {
      // HomeKit accessory construction with the stub is not the point of this test
    }
    if (enabled) {
      assert.equal(calls[0][0], 'register');
      assert.deepEqual(removed, ['hap-hk1']);
      assert.ok(p.matterPlugs.has('d1'));
    } else {
      assert.equal(calls.length, 0);
      assert.deepEqual(removed, []);
    }
  }
});

test('wantsMatter: per plug, or all plugs with a per-plug opt-out', () => {
  const p = Object.create(TapoHubPlatform.prototype);
  p.config = { matterAllPlugs: true };
  p.overrides = new Map([['off', { id: 'off', matter: false }], ['on', { id: 'on', matter: true }]]);
  assert.equal(p.wantsMatter('x'), true);
  assert.equal(p.wantsMatter('off'), false);
  p.config = {};
  assert.equal(p.wantsMatter('x'), false);
  assert.equal(p.wantsMatter('on'), true);
});

test('vacuum over Matter: its states, and what each button of Apple Home sends', async () => {
  const { MatterVacuum, operationalState, runMode, IDLE, CLEANING, OP } = require('../accessories/matter-vacuum');
  // standby, cleaning, mapping, on its way home, charging, charged, paused, asleep, looked after in its base
  assert.deepEqual([0, 1, 2, 4, 5, 6, 7, 8, 15].map(operationalState), [OP.stopped, OP.running, OP.running, OP.seekingDock, OP.charging, OP.docked, OP.paused, OP.stopped, OP.docked]);
  assert.deepEqual([1, 7, 4, 6].map(runMode), [CLEANING, CLEANING, IDLE, IDLE], 'a pause is still a cleaning');
  const sent = [], did = [];
  let acc;
  const api = { matter: {
    uuid: { generate: (s) => s }, deviceTypes: { RoboticVacuumCleaner: 'RVC' },
    registerPlatformAccessories: async (_p, _n, [a]) => {acc = a;}, updateAccessoryState: async (_id, cluster, attrs) => {sent.push([cluster, attrs]);},
  } };
  const vacuum = { device: { id: 'v' }, state: { status: 6, battery: 100 }, run: async (on) => {did.push(on ? 'clean' : 'dock'); vacuum.state.status = on ? 1 : 4;}, pause: async () => {did.push('pause'); vacuum.state.status = 7;} };
  const mv = new MatterVacuum({ api, log: { debug() {} } }, vacuum, { name: 'Robot', hkId: 'X', model: 'RV30' });
  await mv.register();
  assert.equal(acc.clusters.rvcOperationalState.operationalState, OP.docked);
  assert.deepEqual(acc.clusters.powerSource, { batPercentRemaining: 200, batChargeLevel: 0, batChargeState: 2 });
  await acc.handlers.rvcRunMode.changeToMode({ newMode: CLEANING });
  await acc.handlers.rvcOperationalState.pause();
  await acc.handlers.rvcOperationalState.resume();
  await acc.handlers.rvcRunMode.changeToMode({ newMode: IDLE });
  await acc.handlers.rvcOperationalState.goHome();
  assert.deepEqual(did, ['clean', 'pause', 'clean', 'dock', 'dock']);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(sent.filter(([c]) => c === 'rvcOperationalState').map(([, a]) => a.operationalState), [OP.running, OP.paused, OP.running, OP.seekingDock]);
});

test('why a plug switched itself off: once per reason, again after it was over', () => {
  const { newReasons } = require('../lib/protection');
  const seen = new Set();
  assert.deepEqual(newReasons({ overheat_status: 'normal', power_protection_status: 'normal' }, seen), []);
  assert.deepEqual(newReasons({ overheat_status: 'overheated' }, seen), ['it is too hot']);
  assert.deepEqual(newReasons({ overheat_status: 'overheated' }, seen), []);
  assert.deepEqual(newReasons({ overheat_status: 'cool_down' }, seen), ['it is cooling down']);
  newReasons({ overheat_status: 'normal' }, seen);
  assert.deepEqual(newReasons({ overheat_status: 'overheated', charging_status: 'finished' }, seen), ['it is too hot', 'charging has finished']);
});
