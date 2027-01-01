'use strict';
// End-to-end: the settings that can be ticked per device: status light, light effects, child lock and boost, vacuum buttons,
// infrared keys, a garage door, and why a plug switched itself off. Nothing of it appears without its tick.
const assert = require('node:assert');
const { TapoSim } = require('../sim/tapo-sim');
const { startHomebridge, record, until, run, sleep } = require('./_homebridge');

const ME = { email: 'me@example.com', password: 'pw' };
const LED = { bri_config: { bri_type: 'overall', overall_bri: 50 }, led_rule: 'night_mode', led_status: true, night_mode: { end_time: 420, night_mode_type: 'sunrise_sunset', start_time: 1140, sunrise_offset: 0, sunset_offset: 0 } };
const b64 = (s) => Buffer.from(s).toString('base64');
const RULES = [{ id: 'L1', scene_name: '', change_mode: 'direct' }, { id: 'L2', scene_name: b64('Calm'), change_mode: 'bln' }];
const KEYS = [{ display_name: 'UE9XRQ==', id: 1, name: 'POWER', pwm: 26 }, { display_name: 'Vk9MKw==', id: 50, name: 'VOL+', pwm: 26 }, { display_name: b64('Film'), id: -1, name: 'm8B637k', order: 1, pwm: 24 }];

run('EXTRAS E2E', async (t) => {
  const plug = await new TapoSim({ ...ME, nickname: 'Heater', settings: { led: LED } }).start();
  const old = await new TapoSim({ ...ME, nickname: 'Old Plug', model: 'P100' }).start(); // ticked, but it can't
  const bulb = await new TapoSim({ ...ME, kind: 'bulb', nickname: 'Lamp', settings: { rules: RULES } }).start();
  bulb.state.dynamic_light_effect_enable = false;
  const strip = await new TapoSim({ ...ME, kind: 'bulb', model: 'L900', nickname: 'Strip', settings: { strip: { id: 'TapoStrip_X', name: 'Sunset', enable: 0, brightness: 80, sequence: [[1, 2, 3]] } } }).start();
  strip.state.lighting_effect = { id: 'TapoStrip_X', enable: 0 };
  const vac = await new TapoSim({ ...ME, nickname: 'Robot', model: 'RV30', type: 'SMART.TAPOROBOVAC', meter: false, vac: { status: 6, battery: 100 } }).start();
  const opener = await new TapoSim({ ...ME, nickname: 'Garage Door', model: 'S110E', type: 'SMART.TAPOSWITCH', meter: false }).start();
  Object.assign(opener.state, { is_pulse_mode: 1, wire_mode: 1, pulse_time: 500 });
  const hub = await new TapoSim({ ...ME, kind: 'hub', model: 'H110', nickname: 'Hub', settings: { led: { ...LED, led_rule: 'always' } }, children: [
    { model: 'T110', category: 'subg.trigger.contact-sensor', nickname: 'Door Sensor', open: false },
    { model: 'KE110', category: 'subg.trv', nickname: 'Radiator', current_temp: 19, target_temp: 21, min_control_temp: 5, max_control_temp: 30, temp_unit: 'celsius', trv_states: [], frost_protection_on: false, child_protection: false, default_boost_time: 1800 },
    { model: 'TV', category: 'ir.remote', type: 'SMART.TAPOREMOTE', nickname: 'Living Room TV', key_list: KEYS },
    { model: 'AC', category: 'ir.remote', type: 'SMART.TAPOREMOTE', nickname: 'Air Con', key_list: KEYS },
  ] }).start();
  const kid = (i) => hub.children[i].device_id;
  const id = (s) => s.state.device_id;
  const hb = t.hb = await startHomebridge({
    accounts: [ME], pollSeconds: 1, _testTravelMs: 2500, _testDevices: [plug, old, bulb, strip, vac, opener, hub].map(record),
    devices: [
      { id: id(hub), led: true }, { id: id(plug), led: true }, { id: id(old), led: true }, { id: id(bulb), effects: ['L2'] }, { id: id(strip), effects: ['all'] }, { id: id(vac), emptyBin: true, findMe: true },
      { id: id(opener), garage: kid(0) }, { id: kid(1), childLock: true, boost: true }, { id: kid(2), keys: ['POWER', 'm8B637k'] },
    ],
  });
  await until('all of it', async () => (await hb.accessories()).size >= 11, 15_000);
  await sleep(1500);
  const names = [...(await hb.accessories()).keys()].slice(1).sort();
  assert.deepEqual(names, ['Door Sensor', 'Garage Door', 'Heater', 'Lamp', 'Living Room TV', 'Old Plug', 'Radiator', 'Robot', 'Status Lights', 'Strip']);
  assert.match(hb.log, /Air Con: an infrared remote with 3 keys\. Tick the ones you want/);
  assert.doesNotMatch(hb.log, /Old Plug.*not something the P100 can do/, 'not after one answer: see whatIfOptions');
  // inside the device, which stays the main thing of its tile
  for (const [n, main, count] of [['Heater', 'Outlet', 0], ['Old Plug', 'Outlet', 0], ['Lamp', 'Lightbulb', 1], ['Strip', 'Lightbulb', 1], ['Radiator', 'Thermostat', 2], ['Robot', 'Switch', 3]]) {
    const { services } = (await hb.accessories()).get(n);
    assert.ok(services.some((x) => x.type === main), n);
    assert.equal(services.filter((x) => x.type === 'Switch').length, count, n);
  }

  // status lights: one switch for the plug and the hub, and the night mode of the plug comes back
  const lights = (On) => hb.set('Status Lights', 'Switch', { On });
  assert.equal(await hb.get('Status Lights', 'Switch', 'On'), 1);
  assert.equal(await lights(false), 'ok');
  assert.deepEqual([plug.settings.led, hub.settings.led.led_rule], [{ ...LED, led_rule: 'never' }, 'never']);
  assert.equal(await hb.get('Status Lights', 'Switch', 'On'), 0);
  assert.equal(await lights(true), 'ok');
  assert.deepEqual([plug.settings.led, hub.settings.led.led_rule], [LED, 'always']);
  assert.equal(await hb.get('Heater', 'Outlet', 'On'), Number(plug.state.device_on), 'the plug itself did not move');
  // one that refuses is named in the log; the others still switch
  const { led } = hub.settings;
  hub.settings.led = { ...led, broken: true };
  assert.equal(await lights(false), 'ok');
  assert.equal(plug.settings.led.led_rule, 'never');
  assert.match(hb.log, /Status Lights: could not switch off: Hub/);
  hub.settings.led = led;
  assert.equal(await lights(true), 'ok');

  // effects
  const switches = async (n) => (await hb.accessories()).get(n).services.filter((x) => x.type === 'Switch').map((x) => ({ name: x.chars.ConfiguredName?.value, iid: x.chars.On.iid }));
  const press = async (n, label, value) => {
    const { aid } = (await hb.accessories()).get(n);
    const { iid } = (await switches(n)).find((x) => x.name === label);
    const r = await hb.hap('PUT', '/characteristics', { characteristics: [{ aid, iid, value }] });
    assert.ok(r.status === 204 || r.json.characteristics.every((c) => !c.status), `${n} ${label}`);
  };
  assert.deepEqual((await switches('Lamp')).map((s) => s.name), ['Calm']);
  await press('Lamp', 'Calm', true);
  assert.deepEqual([bulb.state.dynamic_light_effect_enable, bulb.state.dynamic_light_effect_id], [true, 'L2']);
  await press('Lamp', 'Calm', false);
  assert.equal(bulb.state.dynamic_light_effect_enable, false);
  assert.deepEqual((await switches('Strip')).map((s) => s.name), ['Sunset']);
  assert.equal(await hb.set('Strip', 'Switch', { On: true }), 'ok');
  assert.deepEqual([strip.settings.strip.enable, strip.settings.strip.name, strip.settings.strip.sequence], [1, 'Sunset', [[1, 2, 3]]]);

  // radiator valve
  await press('Radiator', 'Child Lock', true);
  assert.equal(hub.children[1].child_protection, true);
  await press('Radiator', 'Boost', true);
  assert.deepEqual([hub.children[1].trv_states, hub.children[1].boosted], [['heating', 'boost'], 1800]);
  hub.children[1].trv_states = ['window_open'];
  await until('open window in the log', () => /Radiator: stopped heating, it has noticed an open window/.test(hb.log), 4000);

  // vacuum
  await press('Robot', 'Empty Bin', true);
  await press('Robot', 'Locate', true);
  assert.deepEqual(vac.requests.filter((r) => /Dust|Audio/.test(r.method)).map((r) => r.params), [{ switch_dust_collection: true }, { audio_type: 'seek_me' }]);

  // infrared: the key's own name is sent, once, and only the ticked ones are there
  assert.deepEqual((await switches('Living Room TV')).map((s) => s.name), ['POWER', 'Film']);
  await press('Living Room TV', 'Film', true);
  assert.deepEqual(hub.keysSent, ['m8B637k']);

  // garage door: the button is pressed only when that moves the door the right way
  const door = () => Promise.all(['CurrentDoorState', 'TargetDoorState'].map((c) => hb.get('Garage Door', 'GarageDoorOpener', c)));
  const pressed = () => {
    const n = opener.state.device_on;
    opener.state.device_on = false; // pulse mode: lets go by itself
    return n;
  };
  assert.deepEqual(await door(), [1, 1]);
  await hb.set('Garage Door', 'GarageDoorOpener', { TargetDoorState: 1 });
  assert.equal(pressed(), false, 'closed already');
  assert.equal(await hb.set('Garage Door', 'GarageDoorOpener', { TargetDoorState: 0 }), 'ok');
  assert.equal(pressed(), true);
  assert.deepEqual(await door(), [2, 0], 'opening');
  assert.notEqual(await hb.set('Garage Door', 'GarageDoorOpener', { TargetDoorState: 1 }), 'ok', 'not while it moves');
  assert.equal(pressed(), false);
  hub.children[0].open = true;
  await until('open', async () => (await door())[0] === 0, 4000);
  assert.notEqual(await hb.set('Garage Door', 'GarageDoorOpener', { TargetDoorState: 1 }), 'ok', 'the sensor says "open" as soon as it starts: not yet');
  assert.equal(pressed(), false);
  await sleep(2600);
  assert.equal(await hb.set('Garage Door', 'GarageDoorOpener', { TargetDoorState: 1 }), 'ok');
  assert.equal(pressed(), true);
  await until('it did not close: shown as open again', async () => (await door()).join() === '0,0', 5000);
  assert.match(hb.log, /Garage Door: the door did not close within 2\.5 s/);
  hub.children[0].status = 'offline';
  await until('sensor away', async () => (await door())[0] === 'No Response', 4000);
  assert.notEqual(await hb.set('Garage Door', 'GarageDoorOpener', { TargetDoorState: 1 }), 'ok');
  assert.equal(pressed(), false, 'never without knowing where the door is');

  // a plug that switched itself off
  Object.assign(plug.state, { device_on: false, power_protection_status: 'overloaded' });
  await until('the reason', () => /more power than the limit set in the Tapo app/.test(hb.log), 4000);
  await sleep(1500);
  assert.equal(hb.log.match(/more power than the limit/g).length, 1, 'said once');
}, async () => {});
