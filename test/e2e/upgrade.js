'use strict';
// End-to-end: from the last 0.3 version to this one, and back. Every accessory has to keep its identity in HomeKit (the
// numbers Home knows it by), or its room, scenes and automations are gone.
// Needs the older version: OLD_PLUGIN=<folder of an installed homebridge-tapo-hub 0.3.x> node test/e2e/upgrade.js
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { TapoSim } = require('../sim/tapo-sim');
const { startHomebridge, record, until, run } = require('./_homebridge');

const ME = { email: 'me@example.com', password: 'pw' };
const OLD = process.env.OLD_PLUGIN;
if (!OLD) {
  console.log('SKIPPED: set OLD_PLUGIN to the folder of an installed homebridge-tapo-hub 0.3.x');
  process.exit(0);
}

/** What Home knows: accessory → its number, and the number of each characteristic that can be in a scene or automation. */
async function identity(hb) {
  const out = {};
  for (const [name, a] of await hb.accessories()) {
    if (name === 'TapoHub E2E') {continue;}
    out[name] = { aid: a.aid };
    for (const [i, s] of a.services.entries()) {
      for (const [c, x] of Object.entries(s.chars)) {
        if (/^(On|Brightness|Hue|Saturation|ColorTemperature|MotionDetected|ProgrammableSwitchEvent|OutletInUse)$/.test(c)) {out[name][`${s.type} ${s.chars.ServiceLabelIndex?.value ?? i} ${c}`] = x.iid;}
      }
    }
  }
  return out;
}

run('UPGRADE E2E', async (t) => {
  const sims = {
    plug: await new TapoSim({ ...ME, nickname: 'Plug' }).start(),
    dimmer: await new TapoSim({ ...ME, model: 'S505D', type: 'SMART.TAPOSWITCH', nickname: 'Dimmer', meter: false }).start(),
    lamp: await new TapoSim({ ...ME, kind: 'bulb', nickname: 'Lamp' }).start(),
    hub: await new TapoSim({ ...ME, kind: 'hub', nickname: 'Hub', children: [{ model: 'S200B', nickname: 'Button' }, { model: 'S200D', nickname: 'Dial' }, { model: 'T100', nickname: 'Hall' }] }).start(),
  };
  sims.dimmer.state.brightness = 60;
  const config = {
    accounts: [ME], _testDevices: Object.values(sims).map((s) => record(s)), cameraDiscovery: false,
    buttons: [{ id: sims.hub.children[1].device_id, turnButtons: false, rotate: { mode: 'level', step: 10, target: { type: 'tapo', id: sims.lamp.state.device_id } } }],
  };
  const names = ['Plug', 'Dimmer', 'Lamp', 'Button', 'Dial', 'Hall'];
  const all = (hb) => until('all six', async () => {const a = await hb.accessories(); return names.every((n) => a.has(n));}, 30_000);
  let dir, first;
  for (const version of ['old', 'new', 'old', 'new']) {
    if (dir) {
      fs.rmSync(path.join(dir, 'plugins'), { recursive: true });
      fs.mkdirSync(path.join(dir, 'plugins'));
      fs.symlinkSync(version === 'old' ? OLD : path.resolve(__dirname, '../..'), path.join(dir, 'plugins', 'homebridge-tapo-hub'));
    }
    const hb = t.hb = await startHomebridge(config, { dir, root: version === 'old' ? OLD : undefined });
    dir = hb.dir;
    await all(hb);
    await until('they answer', async () => await hb.set('Plug', 'Outlet', { On: true }) === 'ok' && await hb.set('Lamp', 'Lightbulb', { On: true, Brightness: 40 }) === 'ok');
    assert.equal(sims.lamp.state.brightness, 40);
    assert.equal(await hb.set('Dimmer', 'Outlet', { On: true }), 'ok', 'a dimmer that is an outlet stays one');
    const now = await identity(hb);
    first = first || now;
    assert.deepEqual(now, first, `${version}: everything keeps its place in Home`);
    assert.doesNotMatch(hb.log, /removed from HomeKit|Removed "/);
    if (version === 'new') {assert.deepEqual(hb.complaints(), []);}
    await hb.stop();
  }
  await Promise.all(Object.values(sims).map((s) => s.stop()));
});
