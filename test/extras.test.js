'use strict';
const test = require('node:test');
const assert = require('node:assert');
const hap = require('@homebridge/hap-nodejs');
const { SwitchesAccessory, lightEffects } = require('../accessories/extras');

const { Service, Characteristic } = hap;
const b64 = (s) => Buffer.from(s).toString('base64');

function lamp(answers, info, accessory = Object.assign(new hap.Accessory('Lamp', hap.uuid.generate('lamp')), { displayName: 'Lamp', context: {} }), wanted) {
  const svc = accessory.getService(Service.Lightbulb) || accessory.addService(Service.Lightbulb, 'Lamp');
  const device = { rec: { model: 'L530' }, request: async (method) => answers[method] };
  const x = new SwitchesAccessory({ api: { hap }, log: { warn() {} } }, accessory, device, lightEffects(device, wanted), { svc });
  const names = () => x.switches().map((s) => s.getCharacteristic(Characteristic.ConfiguredName).value);
  let at = 1;
  return { x, accessory, names, rename: (i, n) => x.switches()[i].getCharacteristic(Characteristic.ConfiguredName).updateValue(n), look: () => x.refresh(info, at += 60_000) };
}

test('effects of a bulb have the names of the Tapo app: its own, or what the owner called them', async () => {
  const info = { dynamic_light_effect_enable: false };
  const rules = (a, b) => ({ get_dynamic_light_effect_rules: { rule_list: [{ id: 'L1', scene_name: a }, { id: 'L2', scene_name: b }] } });
  const l = lamp(rules('', ''), info); // an L530 as it comes
  await l.look();
  assert.deepEqual(l.names(), ['Party', 'Relax']);
  l.rename(1, 'Evening'); // in Home
  // after a restart, renamed in the Tapo app meanwhile
  const again = lamp(rules(b64('Disco'), b64('Calm')), info, l.accessory);
  await again.look();
  assert.deepEqual(again.names(), ['Disco', 'Evening'], 'follows the Tapo app, but a name given in Home stays');
});

test('the effect of a light strip has its name, and follows the Tapo app', async () => {
  const answers = { get_lighting_effect: { id: '', name: 'station', enable: 0 } };
  const l = lamp(answers, { lighting_effect: {} });
  await l.look();
  assert.deepEqual(l.names(), ['Effect'], 'none chosen yet: the strip says something meaningless');
  answers.get_lighting_effect = { id: 'TapoStrip_1', name: 'Sunset', enable: 1 };
  await l.look();
  assert.deepEqual(l.names(), ['Sunset']);
  answers.get_lighting_effect = { id: 'TapoStrip_2', name: 'Aurora', enable: 1 };
  await l.look();
  assert.deepEqual(l.names(), ['Aurora']);
  assert.equal(l.x.switches().length, 1);
});

test('only the modes that were ticked get a switch, and one that was unticked goes', async () => {
  const { anyTicked, isTicked } = require('../lib/settings');
  assert.deepEqual([undefined, [], ['L2'], ['all'], true, 'L2', false].map(anyTicked), [false, false, true, true, true, false, false]);
  assert.deepEqual([['L2'], ['all'], true, [2], undefined, []].map((x) => isTicked(x, x && x[0] === 2 ? '2' : 'L2')), [true, true, true, true, false, false]);
  const info = { dynamic_light_effect_enable: false };
  const answers = { get_dynamic_light_effect_rules: { rule_list: [{ id: 'L1' }, { id: 'L2' }] } };
  const both = lamp(answers, info);
  await both.look();
  assert.deepEqual(both.names(), ['Party', 'Relax']);
  const relax = lamp(answers, info, both.accessory, (id) => id === 'L2');
  await relax.look();
  assert.deepEqual(relax.names(), ['Relax']);
});

test('a scene that switches one mode on and the other off: the one that is on stays on', async () => {
  const sent = [];
  let now = { enable: false };
  const e = lightEffects({ request: async (method, params) => {
    if (method === 'get_device_info') {return { dynamic_light_effect_enable: now.enable, dynamic_light_effect_id: now.id };}
    now = params;
    sent.push(params);
    return {};
  } });
  await e.read({ dynamic_light_effect_enable: false });
  await Promise.all([e.set('L1', true), e.set('L2', false)]);
  assert.deepEqual(sent, [{ enable: true, id: 'L1' }]);
  await e.set('L1', false);
  assert.deepEqual(sent.at(-1), { enable: false });
});

test('camera: status light and night vision are chosen one by one', () => {
  const { homeSettings, CameraPositionsAccessory } = require('../accessories/camera-switches');
  const svc = new Service.CameraOperatingMode('Cam', 'x');
  const both = () => [Characteristic.CameraOperatingModeIndicator, Characteristic.NightVision].map((c) => svc.testCharacteristic(c));
  const cam = (state) => ({ state, cam: { name: 'Cam' }, set: async () => {}, use(names, tell) {this.names = names; tell(state, true);} });
  const state = { statusLight: true, nightVision: true };
  homeSettings(hap, svc, cam(state), {}, () => true);
  assert.deepEqual(both(), [true, true]);
  const c = cam(state);
  homeSettings(hap, svc, c, {}, (n) => n === 'nightVision');
  assert.deepEqual([both(), c.names], [[false, true], ['nightVision']]);

  const accessory = Object.assign(new hap.Accessory('Cam Viewpoints', hap.uuid.generate('v')), { displayName: 'Cam Viewpoints', context: {} });
  const controls = { presets: [{ id: '1', name: 'Door' }, { id: '2', name: 'Garden' }], use(_, tell) {tell({}, true);} };
  const make = (wanted) => new CameraPositionsAccessory({ api: { hap }, log: {} }, accessory, controls, wanted).positions().map((s) => s.subtype);
  assert.deepEqual(make(() => true), ['1', '2']);
  assert.deepEqual(make((id) => id === '2'), ['2']);
});
