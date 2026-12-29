'use strict';
// End-to-end: Homebridge starts while a device is unplugged. Its accessory comes back from the cache, and must not
// say "ok" to a tap that goes nowhere, nor show last time's state for as long as the device is away.
const assert = require('node:assert');
const { TapoSim } = require('../sim/tapo-sim');
const { startHomebridge, record, until, run } = require('./_homebridge');

const ME = { email: 'me@example.com', password: 'pw' };

run('AWAY AT THE START E2E', async (t) => {
  const plug = await new TapoSim({ ...ME, model: 'P100', nickname: 'Heater', meter: false }).start();
  const lamp = await new TapoSim({ ...ME, kind: 'bulb', nickname: 'Lamp' }).start();
  const config = { accounts: [ME], _testDevices: [record(plug), record(lamp)] };
  let hb = t.hb = await startHomebridge(config);
  await until('both devices', async () => (await hb.accessories()).size === 3);
  assert.equal(await hb.set('Heater', 'Outlet', { On: true }), 'ok');
  assert.equal(plug.state.device_on, true);
  const { dir } = hb;
  await hb.stop();

  const { port } = plug;
  await plug.stop();
  hb = t.hb = await startHomebridge(config, { dir });
  await until('the lamp answers', async () => await hb.set('Lamp', 'Lightbulb', { On: true, Brightness: 30 }) === 'ok');
  assert.deepEqual([lamp.state.device_on, lamp.state.brightness], [true, 30]);
  assert.equal(await hb.set('Heater', 'Outlet', { On: false }), 'failed', 'nothing was sent: Home hears it');
  await until('No Response', async () => await hb.get('Heater', 'Outlet', 'On') === 'No Response');
  assert.equal(await hb.get('Lamp', 'Lightbulb', 'Brightness'), 30);

  await plug.start(port); // plugged in again
  await until('it is back', async () => Number(await hb.get('Heater', 'Outlet', 'On')) === 1, 40_000);
  assert.equal(await hb.set('Heater', 'Outlet', { On: false }), 'ok');
  assert.equal(plug.state.device_on, false);
  assert.deepEqual(hb.complaints(), []);
  await hb.stop();
  await Promise.all([plug.stop(), lamp.stop()]);
});
