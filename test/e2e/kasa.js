'use strict';
// End-to-end: Kasa devices on old firmware (no login) and new firmware (KLAP login), found by discovery,
// and one that gets its firmware update while Homebridge runs.
const assert = require('node:assert');
const { KasaSim } = require('../sim/kasa-sim');
const { startHomebridge, until, run, sleep } = require('./_homebridge');

const ME = { email: 'me@example.com', password: 'pw' };
const BULB = { mic_type: 'IOT.SMARTBULB', relay_state: undefined, is_dimmable: 1, is_color: 1, is_variable_color_temp: 1 };
const lit = { on_off: 1, brightness: 60, color_temp: 2700, hue: 0, saturation: 0, mode: 'normal' };

run('KASA E2E', async (t) => {
  let n = 10;
  const sim = (o) => new KasaSim({ ...ME, host: `127.0.0.${++n}`, ...o });
  const old = [
    sim({ model: 'HS100', alias: 'Old Plug' }),
    sim({ model: 'HS110', alias: 'Meter Plug', watts: 60, totalWh: 5500 }),
    sim({ model: 'HS220', alias: 'Dimmer', sysinfo: { brightness: 25 } }),
    sim({ model: 'KL130', alias: 'Bulb', sysinfo: { ...BULB, light_state: { on_off: 0, dft_on_state: { ...lit, on_off: undefined } } } }),
    sim({ model: 'KP303', alias: 'Old Strip', sysinfo: { children: [{ id: '00', alias: 'TV', state: 1 }, { id: '01', alias: 'Console', state: 0 }] } }),
  ];
  old[1].oldMeter = true;
  const upgraded = sim({ model: 'KP115', alias: 'Kettle', watts: 0, sysinfo: { relay_state: 1 } });
  const fresh = [
    sim({ model: 'HS103', alias: 'New Plug' }),
    sim({ model: 'HS300', alias: 'New Strip', watts: 7, sysinfo: { children: [1, 2, 3].map((i) => ({ id: `8006E9${String(i).padStart(36, '0')}`, alias: `Desk ${i}`, state: 0 })) } }),
    sim({ model: 'KL430', alias: 'Light Strip', sysinfo: { ...BULB, length: 16, light_state: lit } }),
    sim({ model: 'KL125', alias: 'New Bulb', sysinfo: { ...BULB, light_state: { ...lit, color_temp: 6500 } } }),
  ];
  const router = sim({ model: 'SR20', alias: 'Router', sysinfo: { mic_type: 'IOT.ROUTER' } });
  for (const s of [...old, upgraded, router]) {await s.startXor();}
  for (const s of fresh) {await s.start(); await s.startDiscovery();}
  const all = [...old, upgraded, ...fresh, router];
  const hb = t.hb = await startHomebridge({ accounts: [ME], discoverySeconds: 30, hosts: all.map((s) => s.host), devices: [{ id: upgraded.sys.deviceId, name: 'Kitchen Kettle' }] });
  await until('all Kasa devices', async () => (await hb.accessories()).size >= 14, 20_000);
  const first = await hb.accessories();
  assert.deepEqual([...first.keys()].slice(1).sort(), ['Bulb', 'Console', 'Desk 1', 'Desk 2', 'Desk 3', 'Dimmer', 'Kitchen Kettle', 'Light Strip', 'Meter Plug', 'New Bulb', 'New Plug', 'Old Plug', 'TV'].sort());

  // old firmware
  assert.equal(await hb.set('Old Plug', 'Outlet', { On: true }), 'ok');
  assert.equal(old[0].sys.relay_state, 1);
  await until('in use from the meter', async () => await hb.get('Meter Plug', 'Outlet', 'OutletInUse') === 0);
  assert.equal(await hb.set('Meter Plug', 'Outlet', { On: true }), 'ok');
  assert.equal(await hb.get('Dimmer', 'Lightbulb', 'Brightness'), 25);
  assert.equal(await hb.set('Dimmer', 'Lightbulb', { On: true, Brightness: 80 }), 'ok');
  assert.deepEqual([old[2].sys.brightness, old[2].sys.relay_state], [80, 1]);
  assert.deepEqual(old[2].commands.filter((c) => !c.system), [{ 'smartlife.iot.dimmer': { set_brightness: { brightness: 80 }, set_switch_state: { state: 1 } } }], 'one command, no extra "on"');
  assert.equal(await hb.set('Dimmer', 'Lightbulb', { On: false }), 'ok');
  assert.equal(old[2].sys.relay_state, 0);
  assert.equal(await hb.set('Bulb', 'Lightbulb', { On: true, Hue: 200, Saturation: 70 }), 'ok');
  assert.deepEqual([old[3].sys.light_state.on_off, old[3].sys.light_state.hue], [1, 200]);
  assert.equal(await hb.get('TV', 'Outlet', 'On'), 1);
  assert.equal(await hb.set('Console', 'Outlet', { On: true }), 'ok');
  assert.deepEqual(old[4].sys.children.map((c) => c.state), [1, 1]);
  assert.equal(await hb.set('TV', 'Outlet', { On: false }), 'ok');
  assert.deepEqual(old[4].sys.children.map((c) => c.state), [0, 1], 'only that socket');

  // new firmware
  assert.equal(await hb.set('New Plug', 'Outlet', { On: true }), 'ok');
  assert.equal(fresh[0].sys.relay_state, 1);
  assert.equal(await hb.set('Desk 2', 'Outlet', { On: true }), 'ok');
  assert.deepEqual(fresh[1].sys.children.map((c) => c.state), [0, 1, 0]);
  assert.equal(await hb.set('Light Strip', 'Lightbulb', { Hue: 120, Saturation: 100 }), 'ok');
  assert.deepEqual([fresh[2].sys.light_state.hue, fresh[2].sys.light_state.color_temp], [120, 0]);
  const white = async (name) => {const c = await hb.meta(name, 'Lightbulb', 'ColorTemperature'); return [c.minValue, c.maxValue];};
  assert.deepEqual([await white('New Bulb'), await white('Bulb')], [[154, 400], [111, 400]], 'the white range of each model');
  // a refused command is not silently "done"
  fresh[2].sys.length = 0;
  assert.equal(await hb.set('Light Strip', 'Lightbulb', { Brightness: 10 }), 'failed');
  fresh[2].sys.length = 16;

  // the firmware update: port 9999 closes, the same device comes back with a login and another discovery id
  const before = first.get('Kitchen Kettle').aid;
  await upgraded.stopXor();
  await upgraded.start();
  await upgraded.startDiscovery();
  await until('the updated plug', () => /Kettle has new firmware/.test(hb.log), 45_000);
  await until('the updated plug works', async () => await hb.set('Kitchen Kettle', 'Outlet', { On: false }) === 'ok' && upgraded.sys.relay_state === 0, 10_000);
  const after = await hb.accessories();
  assert.equal(after.get('Kitchen Kettle').aid, before, 'the same accessory: room and automations stay');
  assert.equal(after.size, first.size);
  await sleep(1500);
  assert.equal(await hb.get('Kitchen Kettle', 'Outlet', 'On'), 0);
  assert.match(hb.log, /SR20 .*not supported/);
  assert.deepEqual(hb.complaints(), []);
  await hb.stop();
});
