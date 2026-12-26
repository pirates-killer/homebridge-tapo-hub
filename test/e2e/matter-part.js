'use strict';
// End-to-end over real Matter: a plug that is paired already gets its status light as a second switch inside it, and loses it
// again. The plug has to stay the same device for the home (endpoint number and unique id), and both switches have to work.
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { TapoSim } = require('../sim/tapo-sim');
const { startHomebridge, record, until, run, sleep } = require('./_homebridge');
const { loadMatter } = require('../../lib/matter/load');

const ME = { email: 'me@example.com', password: 'pw' };
const LED = { bri_config: { bri_type: 'overall', overall_bri: 50 }, led_rule: 'always', led_status: true, night_mode: { end_time: 420, night_mode_type: 'sunrise_sunset', start_time: 1140, sunrise_offset: 0, sunset_offset: 0 } };

run('MATTER PART E2E', async (t) => {
  const plug = await new TapoSim({ ...ME, nickname: 'Milk Warmer', settings: { led: LED } }).start();
  const old = await new TapoSim({ ...ME, nickname: 'Old One' }).start(); // ticked too, but has no such setting
  const id = plug.state.device_id;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapohub-part-e2e-'));
  const start = (led) => startHomebridge({
    accounts: [ME], _testDevices: [record(plug), record(old)], devices: [{ id, matter: true, led }, { id: old.state.device_id, matter: true, led }],
  }, { dir, matter: true });
  let hb = t.hb = await start(false);
  await until('both in Matter', () => (hb.log.match(/in Apple Home through Matter/g) || []).length === 2);

  // a home of our own
  const M = await loadMatter();
  M.Logger.defaultLogLevel = M.LogLevel.ERROR;
  const env = new M.Environment('part-e2e', M.Environment.default);
  env.vars.set('storage.path', path.join(dir, 'controller'));
  const home = await M.ServerNode.create({ environment: env, id: 'home', network: { port: 5700 + Math.floor(Math.random() * 90) }, commissioning: { enabled: false }, controller: { adminFabricLabel: 'Test home' } });
  await home.start();
  const matterDir = path.join(dir, 'matter');
  const code = JSON.parse(fs.readFileSync(path.join(matterDir, fs.readdirSync(matterDir)[0], 'commissioning.json'), 'utf8')).manualPairingCode;
  await home.peers.commission({ pairingCode: String(code).replace(/\D/g, '') });
  const [bridge] = home.peers.commissioned;

  /** What the home sees: each device with its endpoint number, unique id, and the switches inside it. */
  const seen = () => {
    const out = {};
    for (const ep of bridge.endpoints) {
      const b = ep.maybeStateOf('bridgedDeviceBasicInformation');
      if (!b) {continue;}
      out[b.nodeLabel] = {
        ep, number: ep.number, uniqueId: b.uniqueId, on: ep.maybeStateOf('onOff')?.onOff, watts: ep.maybeStateOf('electricalPowerMeasurement') !== undefined,
        parts: [...ep.parts].map((p) => ({ ep: p, label: p.maybeStateOf('descriptor')?.tagList?.[0]?.label, on: p.maybeStateOf('onOff')?.onOff })),
      };
    }
    return out;
  };
  const before = await until('the plug in the home', () => seen()['Milk Warmer'], 20_000);
  assert.equal(before.parts.length, 0);
  const same = (now) => {
    assert.equal(now.number, before.number, 'the same endpoint');
    assert.equal(now.uniqueId, before.uniqueId, 'the same unique id');
    assert.ok(now.watts, 'power is still there');
  };

  // ticked
  await hb.stop();
  hb = t.hb = await start(true);
  const now = await until('the status light inside it', () => {const p = seen()['Milk Warmer']; return p?.parts.length === 1 && p;}, 60_000);
  same(now);
  assert.equal(now.parts[0].on, true);
  assert.equal(now.parts[0].label, 'Status Light');
  assert.equal(seen()['Old One'].parts.length, 0);
  assert.ok(![...(await hb.accessories()).keys()].some((n) => /Status Light/.test(n)), 'no accessory of its own');
  await now.parts[0].ep.commandsOf('onOff').off();
  assert.equal(plug.settings.led.led_rule, 'never');
  const on = plug.state.device_on;
  assert.equal(seen()['Milk Warmer'].on, on, 'the plug itself did not move');
  await now.ep.commandsOf('onOff')[on ? 'off' : 'on']();
  await until('the plug switches', () => plug.state.device_on === !on, 4000);
  assert.equal(plug.settings.led.led_rule, 'never');

  // again after a restart, without building it anew
  await hb.stop();
  hb = t.hb = await start(true);
  await until('running', () => (hb.log.match(/in Apple Home through Matter/g) || []).length === 2);
  await sleep(3000);
  assert.doesNotMatch(hb.log, /changed structure/);
  same(seen()['Milk Warmer']);
  await until('off, as it was left', () => seen()['Milk Warmer'].parts[0]?.on === false, 20_000);

  // unticked
  await hb.stop();
  hb = t.hb = await start(false);
  same(await until('gone', () => {const p = seen()['Milk Warmer']; return p?.parts.length === 0 && p;}, 60_000));
  assert.deepEqual(hb.complaints(), []);
  await hb.stop();
});
