'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { TapoDevice, KasaDevice, createDevice } = require('../lib/device');
const { KasaSim } = require('./sim/kasa-sim');
const { relayKind, usedRelays, relayNames, mayHaveRelays, Relay } = require('../lib/relays');
const { sanitize, changes, isBeta } = require('../lib/relay-log');
const { BlindAccessory } = require('../accessories/relay');
const { TapoSim } = require('./sim/tapo-sim');

const ME = { email: 'me@example.com', password: 'pw' };
const SW = 'plug.relaymodel.sub-plug', MOTOR = 'plug.relaymodel.sub-motor', SOCKET = 'plug.powerstrip.sub-plug';
const dev = (sim) => new TapoDevice({ id: sim.state.device_id, ip: '127.0.0.1', port: sim.port, protocol: 'klap', family: 'tapo', model: sim.state.model, type: sim.state.type }, { accounts: [ME] });

test('relays: what each one becomes', () => {
  assert.strictEqual(relayKind({ category: SW, device_on: true }), 'switch');
  assert.strictEqual(relayKind({ category: 'switch.sub-plug', device_on: false }), 'switch');
  assert.strictEqual(relayKind({ category: SOCKET, device_on: false }), 'plug');
  assert.strictEqual(relayKind({ category: MOTOR }), 'blind');
  assert.strictEqual(relayKind({ category: 'something.new' }), null);
});

test('relays: a normal plug is left alone, a box without its own on/off is looked into', () => {
  assert.strictEqual(mayHaveRelays({ model: 'P110' }, { device_on: false }), false);
  assert.strictEqual(mayHaveRelays({ model: 'P300' }, {}), true);
  assert.strictEqual(mayHaveRelays({ model: 'S112' }, { device_on: false }), true);
  assert.strictEqual(mayHaveRelays({ model: 'S505' }, { device_on: false }), false);
  assert.strictEqual(mayHaveRelays({ model: 'S110E' }, { device_on: false }), true, 'asked, in case it lists its relay');
  assert.strictEqual(mayHaveRelays({ model: 'NEW1' }, {}), true);
});

test('relays: only the ones of the chosen work mode, in the order they sit in the box', () => {
  const all = (mode, status) => [
    { device_id: 'm', category: MOTOR, position: 3, ...(status && { active_status: mode === 'motor' ? 'active' : 'inactive' }) },
    { device_id: 'b', category: SW, device_on: false, position: 2, ...(status && { active_status: mode === 'motor' ? 'inactive' : 'active' }) },
    { device_id: 'a', category: SW, device_on: false, position: 1, ...(status && { active_status: mode === 'motor' ? 'inactive' : 'active' }) },
  ];
  const ids = (l) => l.map((c) => c.device_id).join('');
  assert.strictEqual(ids(usedRelays(all('switch', true))), 'ab');
  assert.strictEqual(ids(usedRelays(all('motor', true))), 'm');
  // without active_status: by the device's work mode
  assert.strictEqual(ids(usedRelays(all('switch', false), { device_mode: 'switch' })), 'ab');
  assert.strictEqual(ids(usedRelays(all('motor', false), { device_mode: 'motor' })), 'm');
  // a wall button without a relay behind it can't be switched
  assert.strictEqual(ids(usedRelays([{ device_id: 'a', category: SW, device_on: false, sub_device_mode: 'wireless_switch' }, { device_id: 'b', category: SW, device_on: false, sub_device_mode: 'switch' }])), 'b');
});

test('relays: names', () => {
  const n = (list, box = 'Hall') => [...relayNames(list.map((nickname, i) => ({ device_id: String(i), nickname, position: i + 1 })), box).values()];
  assert.deepStrictEqual(n(['Lamp', 'Fan']), ['Lamp', 'Fan']);
  assert.deepStrictEqual(n(['Relay', 'Relay']), ['Relay 1', 'Relay 2']);
  assert.deepStrictEqual(n(['', '']), ['Hall 1', 'Hall 2']);
  assert.deepStrictEqual(n(['']), ['Hall']);
  assert.deepStrictEqual(n(['Lamp', '']), ['Lamp', 'Hall 2']);
});

test('relay log: nothing personal gets in, noise stays out', () => {
  const raw = { device_id: 'A'.repeat(40), mac: '34-EA-34-5A-C0-01', nickname: 'QmVkcm9vbQ==', ssid: 'x', latitude: 5, longitude: 6, region: 'Asia/Kuala_Lumpur', original_device_id: 'B', bind_sensor_id: 'C',
    ip: '192.168.0.4', category: SW, device_on: true, fw_ver: '1.4.1 Build 261021 Rel.152848', current_pos: 40, position: 1, unknown_new: '34:EA:34:5A:C0:01', deep: { hw_id: 'x', motor_type: 1, note: 'me@example.com' }, list: [{ ip: 'x', ok: 1 }] };
  assert.deepStrictEqual(sanitize(raw), { category: SW, device_on: true, fw_ver: '1.4.1 Build 261021 Rel.152848', current_pos: 40, position: 1, unknown_new: '(hidden)', deep: { motor_type: 1, note: '(hidden)' }, list: [{ ok: 1 }] });
  assert.deepStrictEqual(changes({ device_on: true, on_time: 1 }, { device_on: false, on_time: 9 }), { device_on: false });
  assert.strictEqual(changes({ device_on: true, on_time: 1 }, { device_on: true, on_time: 2 }), null);
  assert.strictEqual(isBeta('0.4.0-beta.1'), true);
  assert.strictEqual(isBeta('0.4.0'), false);
});

for (const form of ['both', 'multiple', 'single']) {
  test(`relays: read and switch a device that takes ${form}`, async () => {
    const sim = await new TapoSim({ ...ME, model: 'S112', type: 'SMART.TAPOSWITCH', childForm: form, relays: [{ category: SW, nickname: 'A', watts: 12.4, today: 30, month: 900 }, { category: SW, nickname: 'B' }] }).start();
    try {
      const d = dev(sim);
      assert.strictEqual(d.kind, 'switch');
      const kids = await d.getChildren();
      assert.strictEqual(kids.length, 2);
      assert.strictEqual(kids.complete, true);
      const [a, b] = usedRelays(kids);
      assert.strictEqual(a.nickname, 'A');
      const ra = new Relay(d, a, 'switch'), rb = new Relay(d, b, 'switch');
      await ra.setInfo({ device_on: true });
      assert.deepStrictEqual(sim.relays.map((r) => r.device_on), [true, false], 'only the first one');
      await rb.setInfo({ device_on: true });
      await ra.setInfo({ device_on: false });
      assert.deepStrictEqual(sim.relays.map((r) => r.device_on), [false, true]);
      assert.deepStrictEqual(await ra.getEnergy(), { watts: 12, todayWh: 30, monthWh: 900 });
      await assert.rejects(rb.getEnergy(), /device error -1001/, 'no meter');
      await assert.rejects(ra.setInfo({ nonsense: 1 }), /set_device_info: device error -1008/);
      // the form that worked is used first from then on
      const from = sim.requests.length;
      await ra.setInfo({ device_on: true });
      assert.strictEqual(sim.requests.length - from, 1, 'one request');
    } finally {
      await sim.stop();
    }
  });
}

test('relays: the message is the one the Tapo app sends', async () => {
  const sim = await new TapoSim({ ...ME, model: 'S112', relays: [{ category: MOTOR }] }).start();
  try {
    const d = dev(sim);
    await new Relay(d, (await d.getChildren())[0], 'blind').setInfo({ motor_target_pos: 40 });
    assert.deepStrictEqual(sim.requests.at(-1), { method: 'control_child', params: { device_id: sim.relays[0].device_id, requestData: { method: 'multipleRequest', params: { requests: [{ method: 'set_device_info', params: { motor_target_pos: 40 } }] } } } });
  } finally {
    await sim.stop();
  }
});

test('relays: a device that refuses gives the first error; a dead one is a network error', async () => {
  const sim = await new TapoSim({ ...ME, model: 'S112', childForm: 'none', relays: [{ category: SW }] }).start();
  const d = dev(sim);
  const r = new Relay(d, (await d.getChildren())[0], 'switch');
  const seen = [];
  d.trace = (t) => seen.push(`${t.form}:${t.error?.code}`);
  await assert.rejects(r.setInfo({ device_on: true }), (e) => e.code === -1001);
  assert.deepStrictEqual(seen, ['multiple:-1001', 'single:-1001']);
  await sim.stop();
  sim.server.closeAllConnections?.();
  await assert.rejects(r.setInfo({ device_on: true }), (e) => typeof e.code !== 'number');
});

test('relays: long lists come in pages', async () => {
  const sim = await new TapoSim({ ...ME, model: 'P316M', relays: Array.from({ length: 6 }, (_, i) => ({ category: SOCKET, nickname: `S${i + 1}` })) }).start();
  sim.page = 4;
  try {
    const kids = await dev(sim).getChildren();
    assert.strictEqual(kids.complete, true);
    assert.deepStrictEqual(usedRelays(kids).map((k) => k.nickname), ['S1', 'S2', 'S3', 'S4', 'S5', 'S6']);
  } finally {
    await sim.stop();
  }
});

test('Kasa: commands and errors, on old and new firmware', async () => {
  const strip = new KasaSim({ ...ME, model: 'HS300', alias: 'Desk', watts: 12.5, totalWh: 900, sysinfo: { children: [{ id: '00', alias: 'Lamp', state: 1 }, { id: '01', alias: 'Fan', state: 0 }] } });
  await strip.start();
  try {
    const d = createDevice({ id: 'x', ip: '127.0.0.1', port: strip.port, protocol: 'klap', family: 'tapo', type: 'IOT.SMARTPLUGSWITCH', model: 'HS300' }, { accounts: [ME] });
    assert.ok(d instanceof KasaDevice, 'Kasa by its type, also when Tapo discovery found it');
    const kids = await d.getChildren();
    assert.deepStrictEqual(kids.map((c) => [c.device_id, c.nickname, c.device_on, c.position]), [[`${strip.sys.deviceId}00`, 'Lamp', true, 1], [`${strip.sys.deviceId}01`, 'Fan', false, 2]]);
    await d.childCall(kids[1].device_id, [{ method: 'set_device_info', params: { device_on: true } }]);
    assert.deepStrictEqual(strip.commands.at(-1), { context: { child_ids: ['01'] }, system: { set_relay_state: { state: 1 } } });
    assert.deepStrictEqual(strip.sys.children.map((c) => c.state), [1, 1]);
    const e = await new Relay(d, kids[0], 'plug').getEnergy();
    assert.deepStrictEqual(e, { watts: 12.5, todayWh: 900, monthWh: 900 });
    await assert.rejects(d.childCall('nope', [{ method: 'set_device_info', params: { device_on: true } }]), (x) => x.code === -1);
    strip.sys.children.pop();
    await assert.rejects(d.childCall(kids[1].device_id, [{ method: 'set_device_info', params: { device_on: true } }]), (x) => x.code === -14, 'the device\'s own error, not silence');
    await assert.rejects(d.setInfo({ brightness: 5 }).then(() => d.command({ 'smartlife.iot.dimmer': { set_brightness: { brightness: 5 } } })), /module not support/);
  } finally {
    await strip.stop();
  }
  const plug = new KasaDevice({ id: 'y', ip: '127.0.0.1', family: 'kasa', type: 'IOT.SMARTPLUGSWITCH', model: 'HS110' });
  plug.send = async () => ({ emeter: { get_realtime: { power: 0.928511, total: 55.139, err_code: 0 } } });
  assert.deepStrictEqual(await plug.getEnergy(), { watts: 0.928511, todayWh: 55139, monthWh: 55139 }, 'the first HS110 counts in W and kWh');
});

// ---- roller shutter: the HomeKit side, with a stand-in for hap
function blind(opts = {}) {
  const names = ['CurrentPosition', 'TargetPosition', 'PositionState', 'HoldPosition', 'ObstructionDetected'];
  const Characteristic = Object.fromEntries(names.map((n) => [n, { n }]));
  Object.assign(Characteristic.PositionState, { DECREASING: 0, INCREASING: 1, STOPPED: 2 });
  const chars = {}, sent = [], logs = [];
  const char = (c) => (chars[c.n] = chars[c.n] || { onGet(f) {this.get = f; return this;}, onSet(f) {this.set = f; return this;} });
  const svc = { getCharacteristic: char, updateCharacteristic: (c, v) => {char(c).value = v; return svc;} };
  const accessory = { displayName: 'Blind', context: { ...opts.context }, getService: () => svc };
  const platform = { api: { hap: { Service: { WindowCovering: {} }, Characteristic, HapStatusError: Error, HAPStatus: {} }, updatePlatformAccessories() {} }, log: { info: (m) => logs.push(m), warn: (m) => logs.push(m), debug() {} }, devicePolled() {} };
  const b = new BlindAccessory(platform, accessory, { setInfo: async (p) => {if (opts.fail) {throw new Error('nope');} sent.push(p);} });
  const v = () => [chars.CurrentPosition.value, chars.TargetPosition.value, chars.PositionState.value];
  return { b, sent, logs, chars, v, accessory };
}
const cal = { full_action_time: 20000 };

test('roller: positions, direction and stop when calibrated', async () => {
  const { b, sent, chars, v } = blind();
  b.update({ ...cal, motor_status: 'pause', current_pos: 0, target_pos: 0 });
  assert.deepStrictEqual(v(), [0, 0, 2]);
  await chars.TargetPosition.set(60);
  assert.deepStrictEqual(sent, [{ motor_target_pos: 60 }]);
  assert.deepStrictEqual(v(), [0, 60, 1], 'opening at once');
  b.update({ ...cal, motor_status: 'pause', current_pos: 0, target_pos: 0 });
  assert.deepStrictEqual(v(), [0, 60, 1], 'not started yet: no jumping back');
  b.update({ ...cal, motor_status: 'open', current_pos: 30, target_pos: 60 });
  assert.deepStrictEqual(v(), [30, 60, 1]);
  assert.strictEqual(b.moving, true);
  b.update({ ...cal, motor_status: 'pause', current_pos: 60, target_pos: 60 });
  assert.deepStrictEqual(v(), [60, 60, 2]);
  assert.strictEqual(b.moving, false);
  await chars.TargetPosition.set(0);
  await chars.TargetPosition.set(100);
  assert.deepStrictEqual(sent.slice(1), [{ motor_status: 'close' }, { motor_status: 'open' }]);
  // moved with the wall switch, stopped halfway
  b.update({ ...cal, motor_status: 'close', current_pos: 50, target_pos: 0 });
  assert.deepStrictEqual(v(), [50, 0, 0]);
  b.update({ ...cal, motor_status: 'pause', current_pos: 35, target_pos: 0 });
  assert.deepStrictEqual(v(), [35, 35, 2], 'not "closing" for ever');
});

test('roller: a slider sends one command, stop cancels a waiting one', async () => {
  const { b, sent, chars } = blind();
  b.update({ ...cal, motor_status: 'pause', current_pos: 0, target_pos: 0 });
  await Promise.all([10, 20, 45].map((p) => chars.TargetPosition.set(p)));
  assert.deepStrictEqual(sent, [{ motor_target_pos: 45 }]);
  await Promise.all([chars.TargetPosition.set(80), chars.HoldPosition.set(true)]);
  assert.deepStrictEqual(sent.slice(1), [{ motor_status: 'pause' }]);
  await chars.HoldPosition.set(false);
  assert.strictEqual(sent.length, 2);
});

test('roller: not calibrated, only fully open and closed', async () => {
  const { b, sent, chars, v, logs } = blind();
  b.update({ full_action_time: 0, motor_status: 'pause', current_pos: 0, target_pos: 0, max_action_time: 60 });
  await chars.TargetPosition.set(70);
  assert.deepStrictEqual(sent, [{ motor_status: 'open' }]);
  assert.match(logs.join(), /not calibrated/);
  assert.deepStrictEqual(v(), [0, 100, 1]);
  b.update({ full_action_time: 0, motor_status: 'open', current_pos: 0, max_action_time: 60 });
  assert.deepStrictEqual(v(), [0, 100, 1]);
  b.update({ full_action_time: 0, motor_status: 'pause', current_pos: 0, max_action_time: 60 });
  assert.deepStrictEqual(v(), [100, 100, 2]);
  await chars.TargetPosition.set(20);
  assert.deepStrictEqual(sent.at(-1), { motor_status: 'close' });
  b.update({ full_action_time: 0, motor_status: 'close' });
  await chars.HoldPosition.set(true);
  assert.deepStrictEqual(v(), [50, 50, 2], 'stopped somewhere');
  // a device that keeps saying "open" must not move for ever
  b.update({ full_action_time: 0, motor_status: 'open', max_action_time: 1 });
  assert.strictEqual(b.moving, true);
  b.since -= 10_000;
  b.update({ full_action_time: 0, motor_status: 'open', max_action_time: 1 });
  assert.strictEqual(b.moving, false);
  assert.deepStrictEqual(v(), [100, 100, 2]);
});

test('roller: odd values, a stuck motor, errors and a restart', async () => {
  const { b, chars, v, accessory } = blind({ context: { position: 40 } });
  assert.strictEqual(chars.CurrentPosition.get(), 40, 'last position after a restart');
  b.update({ ...cal, motor_status: 'pause', current_pos: null, target_pos: 255, motor_stuck: 1 });
  assert.deepStrictEqual(v(), [40, 40, 2]);
  assert.strictEqual(chars.ObstructionDetected.value, true);
  b.update({ ...cal, motor_status: 'pause', current_pos: 70, target_pos: 70, motor_stuck: 0 });
  assert.strictEqual(accessory.context.position, 70);
  assert.strictEqual(chars.ObstructionDetected.value, false);
  b.update({});
  assert.deepStrictEqual(v().slice(0, 2), [70, 70]);
  const bad = blind({ fail: true });
  bad.b.update({ ...cal, motor_status: 'pause', current_pos: 0, target_pos: 0 });
  await assert.rejects(bad.chars.TargetPosition.set(50));
  assert.deepStrictEqual(bad.v(), [0, 0, 2]);
});

test('meters: what solar panels do to the readings', async () => {
  const { parseAnswer } = require('../lib/transport/klap');
  const { PlugAccessory } = require('../accessories/plug');
  const { EnergyCounter } = require('../lib/matter/energy');
  // as a P410M sent it (python-kasa issue 1758)
  assert.deepStrictEqual(parseAnswer('{"result":{"current_ma":2210,"power_mw":-507062,"energy_wh":-1206,"energy_mwh":/.0*./-},"error_code":0}'),
    { result: { current_ma: 2210, power_mw: -507062, energy_wh: -1206, energy_mwh: null }, error_code: 0 });
  assert.deepStrictEqual(parseAnswer('{"a":-,"b":-/.5,"c":"x:y, z","d":[1,2],"e":{"f":1.5e3},"g":true}'), { a: null, b: null, c: 'x:y, z', d: [1, 2], e: { f: 1500 }, g: true });
  assert.throws(() => parseAnswer('<html>'));
  assert.throws(() => parseAnswer('{"a":1'));
  const seen = [];
  const plug = Object.assign(Object.create(PlugAccessory.prototype), { state: { on: true }, platform: { config: {} }, hap: { Characteristic: { OutletInUse: 'inUse' } }, svc: { updateCharacteristic: (c, v) => seen.push(v) } });
  for (const watts of [-507, 0.4, -0.4, 60]) {plug.updateEnergy({ watts });}
  assert.deepStrictEqual(seen, [true, false, false, true]);
  const c = new EnergyCounter(null);
  c.update({ todayWh: 5, monthWh: 100 });
  assert.strictEqual(c.update({ todayWh: -3 }), 100, 'the total never goes down');
  assert.strictEqual(c.update({ todayWh: 7 }), 102);
});
