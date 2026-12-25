'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { newEntries, normaliseEntry, HubWatcher } = require('../lib/hubwatch');
const { stepValue, rampValue, RotationBinding } = require('../lib/rotation');
const { shortType, bridgesFromConfig } = require('../lib/homekit-remote');
const { kindOf, b64 } = require('../lib/device');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('trigger log cursor: baseline, new events in order, no replay, log reset', () => {
  const logs = [{ id: 12, event: 'singleClick' }, { id: 11, event: 'doubleClick' }, { id: 10, event: 'singleClick' }];
  let r = newEntries(logs, null);
  assert.deepEqual(r.events, []);
  assert.equal(r.cursor, 12);
  r = newEntries([{ id: 14, event: 'rotation' }, { id: 13, event: 'singleClick' }, ...logs], 12);
  assert.deepEqual(r.events.map((e) => e.id), [13, 14]);
  assert.equal(r.cursor, 14);
  r = newEntries([{ id: 14 }, { id: 13 }], 14);
  assert.deepEqual(r.events, []);
  r = newEntries([{ id: 3 }], 14); // hub log was reset
  assert.deepEqual(r.events, []);
  assert.equal(r.cursor, 3);
});

test('events: click, double, rotation with direction', () => {
  assert.deepEqual(normaliseEntry({ event: 'singleClick' }), { type: 'single' });
  assert.deepEqual(normaliseEntry({ event: 'doubleClick' }), { type: 'double' });
  assert.deepEqual(normaliseEntry({ event: 'rotation', params: { rotate_deg: -60 } }), { type: 'rotate', degrees: -60 });
  assert.deepEqual(normaliseEntry({ event: 'motion' }), { type: 'motion' });
});

test('rotation steps: up, down, clamp, turn on from off, off at minimum', () => {
  assert.equal(stepValue({ current: 50, on: true, degrees: 30, step: 10 }).value, 60);
  assert.equal(stepValue({ current: 50, on: true, degrees: -90, step: 10 }).value, 20);
  assert.equal(stepValue({ current: 95, on: true, degrees: 60, step: 10 }).value, 100);
  const fromOff = stepValue({ current: 80, on: false, degrees: 30, step: 10, min: 1 });
  assert.equal(fromOff.turnOn, true);
  assert.ok(fromOff.value > 1 && fromOff.value <= 11);
  assert.equal(stepValue({ current: 1, on: true, degrees: -30, step: 10, min: 1 }).turnOn, false);
  assert.equal(stepValue({ current: 1, on: true, degrees: -30, step: 10, min: 1, offAtMin: false }).turnOn, undefined);
  // turning left while off: nothing changes
  assert.equal(stepValue({ current: 1, on: false, degrees: -30, step: 10, min: 1 }).noop, true);
  // ramp: eased, never overshoots, minStep respected
  assert.equal(rampValue(50, 60, 2), 54);
  assert.equal(rampValue(58, 60, 2), 60);
  assert.equal(rampValue(60, 30, 2), 48);
  assert.equal(rampValue(50, 75, 2, 25), 75);
  // fan rotation speed with minStep 25
  assert.equal(stepValue({ current: 50, on: true, degrees: 30, step: 25, minStep: 25 }).value, 75);
});

test('rotation binding: a burst ramps smoothly (eased small steps) to the summed goal on a Tapo bulb', async () => {
  const writes = [];
  const dev = { info: { brightness: 50, device_on: true }, setInfo: async (p) => {writes.push(p); await new Promise((r) => setTimeout(r, 5));} };
  const platform = { tapoDevice: () => dev, deviceChanged: () => {}, log: { warn: (m) => assert.fail(m) } };
  const b = new RotationBinding({ target: { type: 'tapo', id: 'x' }, platform, step: 10, tickMs: 10 });
  b.rotate(30); b.rotate(30); b.rotate(30);
  await new Promise((r) => setTimeout(r, 300));
  const values = writes.map((w) => w.brightness);
  assert.equal(values[values.length - 1], 80);
  assert.ok(values.length >= 3 && values.length <= 10, `writes: ${values}`);
  for (let i = 1; i < values.length; i++) {assert.ok(values[i] > values[i - 1], `not rising: ${values}`);}
  assert.ok(values.every((v, i) => i === 0 || v - values[i - 1] <= 12), `jumps too big: ${values}`);
});

test('rotation binding: smooth off writes one jump; left while off does nothing (no flicker at the bottom)', async () => {
  const writes = [];
  const dev = { info: { brightness: 50, device_on: true }, setInfo: async (p) => {writes.push(p); Object.assign(dev.info, p);} };
  const platform = { tapoDevice: () => dev, deviceChanged: () => {}, log: { warn: (m) => assert.fail(m) } };
  const b = new RotationBinding({ target: { type: 'tapo', id: 'x' }, platform, step: 10, smooth: false, tickMs: 5 });
  b.rotate(30);
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(writes, [{ device_on: true, brightness: 60 }]);
  writes.length = 0;
  dev.info = { brightness: 1, device_on: true };
  const c = new RotationBinding({ target: { type: 'tapo', id: 'y' }, platform, step: 10, tickMs: 5 });
  for (let i = 0; i < 4; i++) {
    c.rotate(-30);
    await new Promise((r) => setTimeout(r, 30));
  }
  assert.deepEqual(writes, [{ device_on: false }]);
});

test('rotation binding: HomeKit target sets On first when the light is off, then fades up from the bottom', async () => {
  const calls = [];
  const values = { 9: 40, 10: false };
  const remote = { get: async (t) => values[t.iid], set: async (t, v) => {calls.push([t.iid, v]); values[t.iid] = v;} };
  const platform = { remote, log: { warn: (m) => assert.fail(m) } };
  const b = new RotationBinding({ target: { type: 'homekit', bridge: 'AA', aid: 2, iid: 9, onIid: 10, kind: 'range', min: 0, max: 100 }, platform, step: 10, tickMs: 5 });
  b.rotate(30);
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(calls[0], [10, true]);
  const levels = calls.filter((c) => c[0] === 9).map((c) => c[1]);
  assert.equal(levels[levels.length - 1], 10);
  assert.ok(levels[0] < 10, `starts low: ${levels}`);
});

test('hub watcher: emits each new event once', async () => {
  let logs = [{ id: 5, event: 'singleClick' }];
  const hub = { triggerLogs: async () => logs };
  const w = new HubWatcher(hub, { intervalMs: 150 });
  w.watch('c1', 'button');
  const got = [];
  w.on('event', (e) => got.push(e));
  await w.pollOnce();
  logs = [{ id: 7, event: 'doubleClick' }, { id: 6, event: 'rotation', params: { rotate_deg: 30 } }, ...logs];
  await w.pollOnce();
  await w.pollOnce();
  assert.deepEqual(got.map((e) => e.type), ['rotate', 'double']);
});

test('hub watcher: more than ten new events at once (fast dial): none is lost', async () => {
  const all = [{ id: 100, event: 'singleClick' }];
  const asked = [];
  const hub = { triggerLogs: async (id, size) => {asked.push(size); return [...all].reverse().slice(0, size);} };
  const w = new HubWatcher(hub, { intervalMs: 150 });
  w.watch('c1', 'button');
  const got = [];
  w.on('event', (e) => got.push(e.id));
  await w.pollOnce();
  const add = (n) => {for (let i = 0; i < n; i++) {all.push({ id: all.at(-1).id + 1, event: 'rotation', params: { rotate_deg: 30 } });}};
  add(12);
  await w.pollOnce();
  assert.deepEqual(got, Array.from({ length: 12 }, (_, i) => 101 + i), 'all of them, in order');
  assert.deepEqual(asked, [10, 10, 50]);
  add(70);
  await w.pollOnce();
  assert.equal(got.length, 82);
  add(10); // exactly a page, nothing lost and nothing twice
  await w.pollOnce();
  await w.pollOnce();
  assert.equal(got.length, 92);
  assert.equal(new Set(got).size, 92);
});

test('hub watcher: a hub that was away for a while does not replay a long list of old turns', async () => {
  const all = [{ id: 1, event: 'singleClick' }];
  const hub = { triggerLogs: async (id, size) => [...all].reverse().slice(0, size) };
  const w = new HubWatcher(hub, { intervalMs: 150 });
  w.watch('c1', 'button');
  let n = 0;
  w.on('event', () => n++);
  await w.pollOnce();
  for (let i = 2; i <= 60; i++) {all.push({ id: i, event: 'rotation', params: { rotate_deg: 30 } });}
  w.children.get('c1').at -= 60_000; // last answer a minute ago
  await w.pollOnce();
  assert.equal(n, 10, 'no more than before');
});

test('HAP helpers', () => {
  assert.equal(shortType('00000025-0000-1000-8000-0026BB765291'), '25');
  assert.equal(shortType('0000007C-0000-1000-8000-0026BB765291'), '7C');
  assert.equal(shortType('8'), '8');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'th-'));
  const p = path.join(dir, 'config.json');
  fs.writeFileSync(p, JSON.stringify({ bridge: { username: 'AA', port: 51826, pin: '031-45-154' }, platforms: [{ platform: 'X', _bridge: { username: 'BB', port: 4000 } }, { platform: 'Y' }] }));
  const b = bridgesFromConfig(p);
  assert.deepEqual(b.map((x) => [x.username, x.port, x.pin]), [['AA', 51826, '031-45-154'], ['BB', 4000, '031-45-154']]);
});

test('device kinds and nickname decoding', () => {
  assert.equal(kindOf({ type: 'SMART.TAPOPLUG', model: 'P110' }), 'plug');
  assert.equal(kindOf({ type: 'SMART.TAPOBULB', model: 'L530E' }), 'bulb');
  assert.equal(kindOf({ type: 'SMART.TAPOHUB', model: 'H100' }), 'hub');
  assert.equal(kindOf({ model: 'S200D', category: 'subg.trigger.button' }), 'button');
  assert.equal(kindOf({ model: 'T100' }), 'motion');
  assert.equal(kindOf({ family: 'kasa', type: 'IOT.SMARTBULB', model: 'KL130' }), 'kasa-bulb');
  assert.equal(kindOf({ type: 'SMART.IPCAMERA', model: 'C200' }), 'camera');
  assert.equal(b64(Buffer.from('Kettle').toString('base64')), 'Kettle');
});

test('press mode: one press per notch, right/left targets, capped', async () => {
  const { PressBinding, createRotation } = require('../lib/rotation');
  const sets = [];
  const platform = { log: { warn: () => {} }, remote: { set: async (t, v) => {sets.push([t.label, v]);} } };
  const b = new PressBinding({ right: { type: 'homekit', label: 'Brighter', kind: 'bool' }, left: { type: 'homekit', label: 'Dimmer', kind: 'bool' }, platform, gapMs: 5, maxNotches: 3 });
  b.rotate(300); // 10 notches in one event: capped to 3
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(sets, [['Brighter', true], ['Brighter', true], ['Brighter', true]]);
  sets.length = 0;
  b.rotate(-30);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(sets, [['Dimmer', true]]);
  assert.equal(createRotation({ mode: 'press' }, platform), null);
  assert.ok(createRotation({ mode: 'press', left: { label: 'x' } }, platform) instanceof PressBinding);
  assert.equal(createRotation({ step: 10 }, platform), null);
});

test('several targets on one dial: each moves on every notch; old single target still works', async () => {
  const { createRotation, GroupBinding, RotationBinding } = require('../lib/rotation');
  const writes = [];
  const mk = (id, brightness) => ({ info: { device_on: true, brightness }, setInfo: async (p) => {writes.push([id, p.brightness]);} });
  const devs = { a: mk('a', 50), b: mk('b', 20) };
  const vals = { 9: 40 };
  const platform = { log: { warn: () => {} }, tapoDevice: (id) => devs[id], deviceChanged: () => {},
    remote: { get: async (t) => vals[t.iid], set: async (t, v) => {writes.push([`hk${t.iid}`, v]);} } };
  const hk = { type: 'homekit', bridge: 'AA', aid: 2, iid: 9, kind: 'range', min: 0, max: 100, label: 'Fan speed' };
  const g = createRotation({ step: 10, targets: [{ type: 'tapo', id: 'a', label: 'Lamp' }, { type: 'tapo', id: 'b' }, hk], target: { type: 'tapo', id: 'a' } }, platform);
  assert.ok(g instanceof GroupBinding);
  assert.equal(g.bindings.length, 3); // the duplicate legacy target is merged
  g.rotate(30);
  await new Promise((r) => setTimeout(r, 600));
  const last = {};
  for (const [id, v] of writes) {last[id] = v;}
  assert.deepEqual(last, { a: 60, b: 30, hk9: 50 });
  assert.ok(createRotation({ step: 10, target: { type: 'tapo', id: 'a' } }, platform) instanceof RotationBinding);
  assert.equal(createRotation({ step: 10, targets: [] }, platform), null);
  // press mode with lists: both targets pressed on each notch
  const presses = [];
  const p2 = { log: { warn: () => {} }, remote: { set: async (t) => {presses.push(t.label);} } };
  const pb = createRotation({ mode: 'press', right: [{ type: 'homekit', label: 'TV up' }, { type: 'homekit', label: 'Bar up' }] }, p2);
  pb.rotate(30);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(presses.sort(), ['Bar up', 'TV up']);
  assert.equal(pb.describe(), 'right → TV up + Bar up, left → nothing');
});

test('hub watcher: after a button event it follows that button closely, others keep the normal pace', async () => {
  const { HubWatcher } = require('../lib/hubwatch');
  const logs = { A: [{ id: 1, event: 'singleClick' }], M: [{ id: 1, event: 'motion' }] };
  const calls = { A: 0, M: 0 };
  const hub = { triggerLogs: async (id) => {calls[id]++; return logs[id];} };
  const w = new HubWatcher(hub, { intervalMs: 300, hotMs: 500, hotGapMs: 20 });
  w.watch('A', 'button');
  w.watch('M', 'motion');
  const seen = [];
  w.on('event', (e) => seen.push(`${e.childId}:${e.type}`));
  w.start();
  await new Promise((r) => setTimeout(r, 100));
  logs.A = [...logs.A, { id: 2, event: 'singleClick' }];
  await new Promise((r) => setTimeout(r, 350)); // the next full round (t≈300) sees it, then A is hot
  const a0 = calls.A, m0 = calls.M;
  await new Promise((r) => setTimeout(r, 300));
  const hotA = calls.A - a0, hotM = calls.M - m0;
  await new Promise((r) => setTimeout(r, 700)); // hot period over: back to normal
  const a1 = calls.A;
  await new Promise((r) => setTimeout(r, 600));
  w.stop();
  assert.deepEqual(seen, ['A:single']);
  assert.ok(hotA >= 8, `hot button polled ${hotA}x in 300 ms`);
  assert.ok(hotM <= 2, `motion polled ${hotM}x in 300 ms`);
  assert.ok(calls.A - a1 <= 3, `idle button polled ${calls.A - a1}x in 600 ms`);
});

test('kasa-python move: config swap keeps the child bridge and login; cache adopted only after the swap', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { findKasa, migrateConfig, adoptCachedAccessories } = require('../lib/migrate');
  const kasaBridge = { username: '0E:11:22:33:44:55', port: 50000, name: 'Homebridge Kasa Python' };
  const config = { bridge: {}, platforms: [
    { platform: 'config' },
    { platform: 'KasaPython', username: 'me@example.com', password: 'pw', powerThreshold: 3, _bridge: kasaBridge },
    { platform: 'TapoHub', accounts: [{ email: 'wife@example.com', password: 'x' }], buttons: [{ id: 'b' }] },
  ] };
  assert.deepEqual(findKasa(config), { index: 1, childBridge: true, bridgeName: 'Homebridge Kasa Python', hasLogin: true, email: 'me@example.com' });
  const next = migrateConfig(config);
  assert.equal(next.platforms.length, 2);
  const hub = next.platforms[1];
  assert.equal(hub.platform, 'TapoHub');
  assert.deepEqual(hub._bridge, { ...kasaBridge, name: 'Tapo Hub' });
  assert.deepEqual(hub.accounts.map((a) => a.email), ['me@example.com', 'wife@example.com']);
  assert.equal(hub.powerThreshold, 3);
  assert.deepEqual(hub.buttons, [{ id: 'b' }]);
  assert.equal(findKasa(next), null);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapohub-mig-'));
  fs.mkdirSync(path.join(dir, 'accessories'));
  const file = path.join(dir, 'accessories', 'cachedAccessories.0E1122334455');
  fs.writeFileSync(file, JSON.stringify([{ plugin: 'homebridge-kasa-python', platform: 'KasaPython', UUID: 'u1' }, { plugin: 'other', UUID: 'u2' }]));
  assert.equal(adoptCachedAccessories(dir, config), 0, 'never while kasa-python is still configured');
  assert.equal(adoptCachedAccessories(dir, next), 1);
  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(after.map((a) => a.plugin), ['homebridge-tapo-hub', 'other']);
  assert.equal(after[0].platform, 'TapoHub');
  assert.equal(adoptCachedAccessories(dir, next), 0, 'idempotent');
  assert.ok(fs.existsSync(`${file}.before-tapo-hub`));
});

test('button labels: Home sees Press / Turn right / Turn left, and a rename in Home is kept', () => {
  const { Service, Characteristic } = require('@homebridge/hap-nodejs');
  const { labelButton } = require('../accessories/sensors');
  const svc = new Service.StatelessProgrammableSwitch('Entry Button', 'right');
  assert.equal(labelButton(svc, Characteristic, 'Turn right'), 'Turn right');
  assert.ok(svc.testCharacteristic(Characteristic.ConfiguredName));
  svc.getCharacteristic(Characteristic.ConfiguredName).setValue('Dim up'); // user renames it in Home
  assert.equal(labelButton(svc, Characteristic, 'Turn right'), 'Dim up'); // next restart: kept
});

test('button tiles: one button = press + battery only; three buttons = labelled list; switching cleans up', () => {
  const hap = require('@homebridge/hap-nodejs');
  const { Service, Characteristic } = hap;
  const { ButtonAccessory } = require('../accessories/sensors');
  const platform = { api: { hap }, log: { info() {}, warn() {}, debug() {} } };
  const acc = new hap.Accessory('Entry Button', hap.uuid.generate('btn-test'));
  const kinds = () => acc.services.filter((s) => s.UUID !== Service.AccessoryInformation.UUID)
    .map((s) => `${s.constructor.name}${s.subtype ? `:${s.subtype}` : ''}`).sort();

  // was three buttons (like an older cache), now turnButtons off
  new ButtonAccessory(platform, acc, {}, { device_id: 'c' }, { turnButtons: true });
  assert.deepEqual(kinds(), ['Battery', 'ServiceLabel', 'StatelessProgrammableSwitch:left', 'StatelessProgrammableSwitch:press', 'StatelessProgrammableSwitch:right']);
  acc.context = {};
  const one = new ButtonAccessory(platform, acc, {}, { device_id: 'c' }, { turnButtons: false, nameFor: (c) => c.nickname });
  assert.deepEqual(kinds(), ['Battery', 'StatelessProgrammableSwitch:press']);
  assert.equal(one.press.testCharacteristic(Characteristic.ServiceLabelIndex), false);
  // the leftover "Press" name is replaced by the Tapo name at the first update
  one.updateChild({ nickname: 'Entry Button' });
  assert.equal(one.press.getCharacteristic(Characteristic.ConfiguredName).value, 'Entry Button');
});

test('one-button name follows Tapo: set once, a rename in Home is kept, a rename in Tapo wins', () => {
  const hap = require('@homebridge/hap-nodejs');
  const { Characteristic } = hap;
  const { ButtonAccessory } = require('../accessories/sensors');
  let saves = 0;
  const platform = { api: { hap, updatePlatformAccessories: () => saves++ }, log: { info() {}, warn() {}, debug() {} } };
  const nameFor = (c) => c.nickname;
  const acc = new hap.Accessory('Entry Button', hap.uuid.generate('btn-name-test'));
  acc.context = {};
  const b = new ButtonAccessory(platform, acc, {}, { device_id: 'c' }, { turnButtons: false, nameFor });
  const cn = () => b.press.getCharacteristic(Characteristic.ConfiguredName).value;
  b.updateChild({ nickname: 'Entry Button' });
  assert.equal(cn(), 'Entry Button');
  assert.equal(saves, 1);
  b.updateChild({ nickname: 'Entry Button' }); // every poll: nothing sent again
  assert.equal(saves, 1);
  b.press.getCharacteristic(Characteristic.ConfiguredName).setValue('Door'); // renamed in Home
  b.updateChild({ nickname: 'Entry Button' });
  assert.equal(cn(), 'Door');
  b.updateChild({ nickname: 'Front Door' }); // renamed in the Tapo app
  assert.equal(cn(), 'Front Door');
  // after a restart (cached accessory, context kept): no change
  const again = new ButtonAccessory(platform, acc, {}, { device_id: 'c' }, { turnButtons: false, nameFor });
  again.updateChild({ nickname: 'Front Door' });
  assert.equal(saves, 2);

  // three-button mode: names stay Press / Turn right / Turn left
  const acc3 = new hap.Accessory('Dial', hap.uuid.generate('btn-name-test-3'));
  acc3.context = {};
  const b3 = new ButtonAccessory(platform, acc3, {}, { device_id: 'd' }, { turnButtons: true, nameFor });
  b3.updateChild({ nickname: 'Dial' });
  assert.equal(b3.press.getCharacteristic(Characteristic.ConfiguredName).value, 'Press');
});
