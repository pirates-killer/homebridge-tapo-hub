'use strict';
const test = require('node:test');
const assert = require('node:assert');
const hap = require('@homebridge/hap-nodejs');
const { BulbAccessory } = require('../accessories/bulb');
const { kindOf } = require('../lib/device');
const { relayKind } = require('../lib/relays');
const { RotationBinding } = require('../lib/rotation');

/** A lamp with a stand-in for Homebridge; `adaptive` says whether Adaptive Lighting is running. */
function lamp(info = {}) {
  const sent = [];
  const lines = [];
  const accessory = new hap.Accessory('Lamp', hap.uuid.generate(`lamp${Math.random()}`));
  accessory.context = {};
  const platform = { api: { hap }, log: { info: (m) => lines.push(m), warn: (m) => lines.push(m), debug() {} }, config: {}, devicePolled() {} };
  const full = { device_on: false, brightness: 50, hue: 0, saturation: 0, color_temp: 4000, color_temp_range: [2500, 6500], ...info };
  const device = { rec: { family: 'tapo' }, info: full, setInfo: async (p) => {sent.push(p);} };
  const bulb = new BulbAccessory(platform, accessory, device, full);
  let active = false;
  bulb.adaptive = { isAdaptiveLightingActive: () => active, disableAdaptiveLighting: () => {active = false;} };
  return { bulb, sent, lines, start: () => {active = true;}, get active() {return active;}, reading: (p) => bulb.update({ ...full, ...p }) };
}
const tick = () => new Promise((r) => setImmediate(r));

test('Adaptive Lighting: never switches a lamp on, and catches up when somebody else does', async () => {
  const l = lamp();
  l.reading({ device_on: false });
  l.start();
  await l.bulb.apply({ color_temp: 2700 }); // Home's update of every minute
  assert.deepEqual(l.sent, [], 'the lamp is off: nothing is sent');
  l.reading({ device_on: true, color_temp: 4000 }); // wall switch or Tapo app
  await tick();
  assert.deepEqual(l.sent, [{ color_temp: 2700 }]);
  assert.equal(l.active, true);
});

test('Adaptive Lighting: switching on in Home brings the right white at once', async () => {
  const l = lamp();
  l.reading({ device_on: false });
  l.start();
  await l.bulb.apply({ color_temp: 3000 });
  await l.bulb.apply({ device_on: true });
  assert.deepEqual(l.sent, [{ device_on: true, color_temp: 3000 }]);
  await l.bulb.apply({ brightness: 20 });
  assert.deepEqual(l.sent[1], { brightness: 20 });
});

test('Adaptive Lighting: its own changes and rounding don\'t stop it, a colour chosen elsewhere does', async () => {
  const l = lamp({ device_on: true });
  l.reading({ device_on: true });
  l.start();
  await l.bulb.apply({ color_temp: 3003 });
  l.reading({ device_on: true, color_temp: 4000 }); // read before the lamp had it: sent again, not stopped
  await tick();
  assert.equal(l.active, true);
  l.reading({ device_on: true, color_temp: 3000, hue: 240, saturation: 100 }); // the lamp still knows its last colour
  assert.equal(l.active, true);
  await l.bulb.apply({ color_temp: 2900 });
  l.reading({ device_on: true, color_temp: 2898 });
  assert.equal(l.active, true);
  l.reading({ device_on: true, color_temp: 0, hue: 200, saturation: 90 }); // blue, in the Tapo app
  assert.equal(l.active, false);
  assert.match(l.lines.join(), /changed outside Home/);
  const n = l.sent.length;
  await l.bulb.apply({ device_on: true });
  assert.deepEqual(l.sent[n], { device_on: true }, 'the old temperature is forgotten');
});

test('Adaptive Lighting: off means everything goes out as before', async () => {
  const l = lamp();
  l.reading({ device_on: false });
  await l.bulb.apply({ color_temp: 2700 });
  await l.bulb.apply({ hue: 100 });
  assert.deepEqual(l.sent, [{ color_temp: 2700 }, { hue: 100, saturation: 0 }]);
});

test('Adaptive Lighting: a lamp that can\'t do the white it is asked for is not asked again and again', async () => {
  const l = lamp({ device_on: true });
  l.reading({ device_on: true });
  l.start();
  await l.bulb.apply({ color_temp: 2500 });
  for (let i = 0; i < 10; i++) {l.reading({ device_on: true, color_temp: 2700 }); await tick();}
  assert.equal(l.sent.length, 1 + 3);
  assert.equal(l.active, true);
  await l.bulb.apply({ color_temp: 2720 }); // the next minute
  assert.deepEqual(l.sent.at(-1), { color_temp: 2720 });
});

test('Home gets its answer quickly, also when the lamp confirms late; a late failure is shown', async () => {
  const l = lamp();
  let finish;
  const polled = [];
  l.bulb.platform.devicePolled = () => polled.push(1);
  l.bulb.device.setInfo = () => new Promise((ok, no) => {finish = { ok, no };});
  let t0 = Date.now();
  await l.bulb.apply({ device_on: true });
  assert.ok(Date.now() - t0 < 200, 'did not wait for the lamp');
  assert.equal(l.bulb.state.on, true);
  l.reading({ device_id: 'X', device_on: false }); // read before the command had its effect
  assert.equal(l.bulb.state.on, true, 'the tile does not jump back');
  finish.no(new Error('no answer'));
  await tick();
  assert.match(l.lines.join(), /could not set/);
  assert.equal(polled.length, 1, 'looks again');
  l.reading({ device_id: 'X', device_on: false });
  assert.equal(l.bulb.state.on, false, 'and shows the real state');
  // a quick refusal is still an error in Home, and so is a lamp that is known to be away
  l.bulb.device.setInfo = async () => {throw new Error('refused');};
  await assert.rejects(l.bulb.apply({ device_on: true }));
  l.bulb.setReachable(false);
  l.bulb.device.setInfo = () => new Promise((ok, no) => {setTimeout(no, 150, new Error('no answer'));});
  await assert.rejects(l.bulb.apply({ device_on: true }));
});

test('Adaptive Lighting: a lamp that already has the right white is only switched on', async () => {
  const l = lamp({ color_temp: 3020 });
  l.reading({ device_on: false, color_temp: 3020 });
  l.start();
  await l.bulb.apply({ color_temp: 3000 });
  await l.bulb.apply({ device_on: true });
  assert.deepEqual(l.sent, [{ device_on: true }]);
  l.reading({ device_on: false, color_temp: 0, hue: 200, saturation: 90 }); // blue before it was switched off
  await l.bulb.apply({ color_temp: 3000 });
  await l.bulb.apply({ device_on: true });
  assert.deepEqual(l.sent.at(-1), { device_on: true, color_temp: 3000 });
});

test('Adaptive Lighting: a dial turned all the way down switches the lamp off, and it stays off', async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const l = lamp({ device_on: true, brightness: 40 });
  const real = { device_on: true };
  let line = Promise.resolve();
  l.bulb.device.setInfo = (p) => (line = line.then(async () => { // one request at a time; a white switches a Tapo lamp on
    await wait(60);
    l.sent.push(p);
    real.device_on = p.device_on ?? (p.color_temp ? true : real.device_on);
  }));
  l.reading({ device_on: true, brightness: 40 });
  l.start();
  const { Brightness } = hap.Characteristic;
  l.bulb.svc.getCharacteristic(Brightness).on('change', ({ newValue }) => setTimeout(() => l.bulb.merger.push({ color_temp: 2500 + newValue }), 0)); // what Homebridge does
  const platform = { log: { warn: assert.fail }, tapoDevice: () => l.bulb.device, deviceTurningOff: (d, w) => l.bulb.turningOff(w), deviceChanged: (d, p) => {l.bulb.update(p); Object.assign(d.info, p);} };
  const dial = new RotationBinding({ target: { type: 'tapo', id: 'x' }, platform, tickMs: 5 });
  for (const deg of [-60, -60, -60, -30]) {
    dial.rotate(deg);
    await wait(90);
  }
  await wait(500);
  assert.ok(l.sent.some((p) => p.color_temp), 'the white follows while it dims');
  assert.deepEqual(l.sent.at(-1), { device_on: false }, 'nothing goes out after the off');
  assert.equal(real.device_on, false);
  assert.equal(l.bulb.state.on, false);
  assert.deepEqual([l.bulb.goingOff, l.bulb.writing], [0, 0]);
});

test('Adaptive Lighting: switched off in Home, a white of the same moment is not sent after it', async () => {
  const l = lamp({ device_on: true });
  l.reading({ device_on: true });
  l.start();
  l.bulb.device.setInfo = (p) => new Promise((ok) => {setTimeout(() => {l.sent.push(p); ok();}, 30);});
  const off = l.bulb.apply({ device_on: false });
  await l.bulb.apply({ color_temp: 2700 });
  l.bulb.update({ ...l.bulb.device.info, device_id: 'x', device_on: true, color_temp: 4000 }); // read before the off
  await off;
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(l.sent, [{ device_on: false }]);
  assert.equal(l.bulb.state.on, false);
  // an off that fails: the lamp is on, and gets its white again
  l.reading({ device_on: true });
  l.sent.length = 0;
  l.bulb.device.setInfo = async () => {throw new Error('refused');};
  await assert.rejects(l.bulb.apply({ device_on: false }));
  l.bulb.device.setInfo = async (p) => {l.sent.push(p);};
  await l.bulb.apply({ color_temp: 2800 });
  assert.deepEqual(l.sent, [{ color_temp: 2800 }]);
});

test('kinds: what each model and category becomes', () => {
  const k = (model, category, type) => kindOf({ family: 'tapo', model, category, type });
  assert.deepEqual([k('T110', 'subg.trigger.contact-sensor'), k('T300', 'subg.trigger.water-leak-sensor'), k('T315', 'subg.trigger.temp-hmdt-sensor'), k('X', 'subg.trigger.presence-sensor'),
    k('S220', 'subg.plugswitch.switch', 'SMART.TAPOSWITCH'), k('KE100', 'subg.trv', 'SMART.KASAENERGY'), k('S200B', 'subg.trigger.button'), k('T100', 'subg.trigger.motion-sensor')],
  ['contact', 'leak', 'climate', 'presence', 'hub-switch', 'valve', 'button', 'motion']);
  assert.deepEqual([k('S505D', '', 'SMART.TAPOSWITCH'), k('KH100', '', 'SMART.KASAHUB'), k('HS200', '', 'SMART.KASASWITCH'), k('KP125M', '', 'SMART.KASAPLUG')], ['switch', 'hub', 'switch', 'plug']);
  const r = (category) => relayKind({ category, device_on: true });
  assert.deepEqual([r('light.sub-bulb_cct'), r('light.sub-bulb_color'), r('kasa.switch.outlet.sub-dimmer'), r('kasa.switch.outlet.sub-fan'), r('plug.powerstrip.sub-bulb'), r('plug.powerstrip.sub-plug')], ['light', 'light', 'light', 'fan', 'light', 'plug']);
});
