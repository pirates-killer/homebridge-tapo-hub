'use strict';
const test = require('node:test');
const assert = require('node:assert');
const hap = require('@homebridge/hap-nodejs');
const { SwitchesAccessory, lightEffects } = require('../accessories/extras');

const { Service, Characteristic } = hap;
const b64 = (s) => Buffer.from(s).toString('base64');

function lamp(answers, info, accessory = Object.assign(new hap.Accessory('Lamp', hap.uuid.generate('lamp')), { displayName: 'Lamp', context: {} })) {
  const svc = accessory.getService(Service.Lightbulb) || accessory.addService(Service.Lightbulb, 'Lamp');
  const device = { rec: { model: 'L530' }, request: async (method) => answers[method] };
  const x = new SwitchesAccessory({ api: { hap }, log: { warn() {} } }, accessory, device, lightEffects(device), { svc });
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
