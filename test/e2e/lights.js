'use strict';
// End-to-end: dimmers, a lamp with two lights, a fan, fixed-white lamps, and what an update does to a
// dimmer that is already in Home as an outlet.
const assert = require('node:assert');
const { TapoSim } = require('../sim/tapo-sim');
const { startHomebridge, record, until, run } = require('./_homebridge');

const ME = { email: 'me@example.com', password: 'pw' };
const SWITCH = 'SMART.TAPOSWITCH';
const lamp = { device_on: false, brightness: 52, color_temp: 4000, color_temp_range: [2700, 6500], hue: 0, saturation: 0 };

run('LIGHTS E2E', async (t) => {
  const old = await new TapoSim({ ...ME, model: 'S505D', type: SWITCH, nickname: 'Old Dimmer' }).start();
  const dimmer = await new TapoSim({ ...ME, model: 'S505D', type: SWITCH, nickname: 'Dimmer' }).start();
  const plug = await new TapoSim({ ...ME, model: 'P135', nickname: 'Lamp Plug' }).start();
  const ceiling = await new TapoSim({ ...ME, model: 'L730', type: 'SMART.TAPOBULB', nickname: 'Ceiling', relays: [
    { category: 'light.sub-bulb_cct', nickname: 'Down', ...lamp }, { category: 'light.sub-bulb_color', nickname: 'Ring', ...lamp },
  ] }).start();
  Object.assign(ceiling.state, { device_on: false, brightness: 22 }); // the lamp as a whole has these as well
  const fan = await new TapoSim({ ...ME, model: 'KS240', type: 'SMART.KASASWITCH', nickname: 'Den', relays: [
    { category: 'kasa.switch.outlet.sub-fan', nickname: 'Den Fan', device_on: false, fan_speed_level: 3 },
    { category: 'kasa.switch.outlet.sub-dimmer', nickname: 'Den Light', device_on: false, brightness: 100 },
  ] }).start();
  const l510 = await new TapoSim({ ...ME, kind: 'bulb', model: 'L510', nickname: 'Fixed White' }).start();
  for (const k of ['hue', 'saturation', 'color_temp']) {delete l510.state[k];}
  l510.state.color_temp_range = [2700, 2700];
  const l900 = await new TapoSim({ ...ME, kind: 'bulb', model: 'L900', nickname: 'Strip' }).start();
  l900.state.color_temp_range = [9000, 9000];
  const l530 = await new TapoSim({ ...ME, kind: 'bulb', model: 'L530', nickname: 'Colour' }).start();
  const sims = [old, dimmer, plug, ceiling, fan, l510, l900, l530];
  const config = { accounts: [ME], relayLog: false };

  // an older version knew the dimmer as an outlet: played with a device that doesn't report a brightness
  let hb = t.hb = await startHomebridge({ ...config, _testDevices: [record(old)] });
  await until('the old outlet', async () => (await hb.accessories()).get('Old Dimmer')?.has('Outlet'));
  await hb.stop();
  for (const s of [old, dimmer, plug]) {s.state.brightness = 40;}

  hb = t.hb = await startHomebridge({ ...config, _testDevices: sims.map((s) => record(s)) }, { dir: hb.dir });
  await until('all lights', async () => (await hb.accessories()).size >= 11);
  assert.deepEqual([...(await hb.accessories()).keys()].slice(1).sort(), ['Colour', 'Den Fan', 'Den Light', 'Dimmer', 'Down', 'Fixed White', 'Lamp Plug', 'Old Dimmer', 'Ring', 'Strip']);
  const all = await hb.accessories();
  assert.ok(all.get('Old Dimmer').has('Outlet') && !all.get('Old Dimmer').has('Lightbulb'), 'an outlet in Home stays one');
  assert.match(hb.log, /Old Dimmer is a dimmer, and in Home as an outlet/);

  // dimmers: brightness, and on + brightness as one request
  assert.equal(await hb.get('Dimmer', 'Lightbulb', 'Brightness'), 40);
  assert.equal(await hb.set('Dimmer', 'Lightbulb', { On: true, Brightness: 70 }), 'ok');
  assert.deepEqual([dimmer.state.device_on, dimmer.state.brightness], [true, 70]);
  assert.equal(dimmer.requests.filter((r) => r.method === 'set_device_info').length, 1);
  assert.equal(await hb.set('Lamp Plug', 'Lightbulb', { On: true }), 'ok');
  assert.deepEqual([plug.state.device_on, plug.state.brightness], [true, 40]);

  // the two lights of one lamp
  const chars = (name, service) => Object.keys(all.get(name).services.find((s) => s.type === service).chars);
  assert.ok(!chars('Down', 'Lightbulb').includes('Hue') && chars('Ring', 'Lightbulb').includes('Hue'));
  assert.equal(await hb.set('Ring', 'Lightbulb', { On: true, Hue: 120, Saturation: 80 }), 'ok');
  assert.deepEqual(ceiling.relays.map((r) => [r.device_on, r.hue]), [[false, 0], [true, 120]]);

  // fan: four speeds
  assert.equal(await hb.get('Den Fan', 'Fanv2', 'RotationSpeed'), 75);
  assert.equal(await hb.set('Den Fan', 'Fanv2', { Active: 1, RotationSpeed: 50 }), 'ok');
  assert.deepEqual([fan.relays[0].device_on, fan.relays[0].fan_speed_level, fan.relays[1].device_on], [true, 2, false]);
  assert.equal(await hb.set('Den Fan', 'Fanv2', { RotationSpeed: 0 }), 'ok');
  assert.equal(fan.relays[0].device_on, false);
  assert.equal(await hb.set('Den Light', 'Lightbulb', { On: true, Brightness: 30 }), 'ok');
  assert.deepEqual([fan.relays[1].device_on, fan.relays[1].brightness], [true, 30]);

  // white temperature and Adaptive Lighting only where the lamp can really change it
  const adaptive = (name) => chars(name, 'Lightbulb').includes('CharacteristicValueTransitionControl');
  assert.deepEqual(['Colour', 'Down', 'Ring', 'Fixed White', 'Strip', 'Dimmer'].map((n) => [chars(n, 'Lightbulb').includes('ColorTemperature'), adaptive(n)]),
    [[true, true], [true, true], [true, true], [false, false], [false, false], [false, false]]);
  // white: the tile shows the white's tint, not the colour the lamp remembers
  Object.assign(l530.state, { device_on: true, hue: 240, saturation: 100, color_temp: 2700 });
  await until('white', async () => await hb.get('Colour', 'Lightbulb', 'ColorTemperature') === 370 && await hb.get('Colour', 'Lightbulb', 'Hue') < 60, 4000);
  assert.deepEqual(hb.complaints(), []);
  await hb.stop();
});
