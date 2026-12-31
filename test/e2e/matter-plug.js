'use strict';
// End-to-end: real Homebridge 2.x with Matter on + a simulated P110 set to "Power in Apple Home".
// Checks the plug leaves HomeKit, is registered on the Matter bridge, and power/energy updates run.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert');
const { TapoSim } = require('../sim/tapo-sim');

const ME = { email: 'me@example.com', password: 'pw' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const plug = await new TapoSim({ ...ME, nickname: 'Milk Warmer', settings: { led: { led_rule: 'always', night_mode: {} } } }).start();
  const lamp = await new TapoSim({ ...ME, kind: 'bulb', nickname: 'Lamp' }).start();
  // a strip: one socket with a meter, one without; and an S112 that later becomes a shutter
  const strip = await new TapoSim({ ...ME, model: 'P304M', nickname: 'Strip', relays: [{ category: 'plug.powerstrip.sub-plug', nickname: 'Heater', watts: 900, today: 100, month: 2000 }, { category: 'plug.powerstrip.sub-plug', nickname: 'No Meter' }] }).start();
  const s112 = await new TapoSim({ ...ME, model: 'S112', type: 'SMART.TAPOSWITCH', nickname: 'Module', relays: [{ category: 'plug.relaymodel.sub-plug', nickname: 'Hall Light', watts: 7 }, { category: 'plug.relaymodel.sub-plug', nickname: 'Porch Light', watts: 9 }, { category: 'plug.relaymodel.sub-motor', nickname: 'Shutter' }] }).start();
  s112.workMode('switch');
  // a single relay with a meter becomes a Matter outlet; a wall switch without one stays in HomeKit
  const relay = await new TapoSim({ ...ME, nickname: 'Boiler', model: 'S110E', type: 'SMART.TAPOSWITCH' }).start();
  const wall = await new TapoSim({ ...ME, nickname: 'Wall Switch', model: 'S500', type: 'SMART.TAPOSWITCH', meter: false }).start();
  relay.power = 40;
  const vac = await new TapoSim({ ...ME, nickname: 'Robot', model: 'RV30', type: 'SMART.TAPOROBOVAC', meter: false, vac: { status: 6, battery: 90 } }).start();
  delete vac.state.device_on;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapohub-matter-e2e-'));
  const rec = (sim) => ({ id: sim.state.device_id, ip: '127.0.0.1', port: sim.port, protocol: 'klap', family: 'tapo', model: sim.state.model, type: sim.state.type, mac: sim.state.mac });
  const port = 52000 + Math.floor(Math.random() * 500);
  const config = {
    bridge: { name: 'TapoHub Matter E2E', username: '0E:AA:BB:CC:EE:02', port, pin: '031-45-154', matter: { port: port + 1000 } },
    platforms: [{
      platform: 'TapoHub', accounts: [ME], sweep: false, discoverySeconds: 3600, pollSeconds: 1,
      _testSureMs: 3000, _testDevices: [rec(plug), rec(lamp), rec(strip), rec(s112), rec(relay), rec(wall), rec(vac)],
      devices: [{ id: plug.state.device_id, matter: true, led: true }, { id: vac.state.device_id, matter: true }, { id: relay.state.device_id, matter: true }, { id: wall.state.device_id, matter: true }, ...[...strip.relays, s112.relays[0]].map((r) => ({ id: r.device_id, matter: true }))],
    }],
  };
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(config));
  const hbBin = path.resolve(__dirname, '../../node_modules/homebridge/bin/homebridge.js');
  const plugins = path.join(dir, 'plugins');
  fs.mkdirSync(plugins);
  fs.symlinkSync(path.resolve(__dirname, '../..'), path.join(plugins, 'homebridge-tapo-hub'));
  const hb = spawn(process.execPath, [hbBin, '-U', dir, '-P', plugins, '--strict-plugin-resolution', '-I', '-D'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  hb.stdout.on('data', (d) => (log += d));
  hb.stderr.on('data', (d) => (log += d));
  try {
    for (let i = 0; i < 60 && !/through Matter/.test(log); i++) {await sleep(500);}
    assert.match(log, /Milk Warmer: in Apple Home through Matter/);
    assert.match(log, /Lamp/);
    for (let i = 0; i < 20 && !/Added "Status Lights"/.test(log); i++) {await sleep(250);}
    assert.match(log, /Added "Status Lights" to HomeKit/, 'the small light of a plug in Matter: in the one switch for all');
    assert.doesNotMatch(log, /Creating \d+ child endpoint|Added "Milk Warmer/, 'the plug itself is a plain one');
    for (let i = 0; i < 40 && !(/Hall Light: in Apple Home through Matter/.test(log) && /Added "No Meter"/.test(log)); i++) {await sleep(250);}
    assert.match(log, /Boiler: in Apple Home through Matter/);
    assert.match(log, /Added "Wall Switch" to HomeKit/, 'no meter: stays in HomeKit');
    assert.doesNotMatch(log, /Added "Boiler"|Wall Switch: in Apple Home/);
    for (let i = 0; i < 60 && !/Robot: (a vacuum in Matter|could not)/.test(log); i++) {await sleep(250);}
    assert.match(log, /Robot: a vacuum in Matter/);
    assert.doesNotMatch(log, /Added "Robot" to HomeKit/);
    assert.match(log, /Heater: in Apple Home through Matter/);
    assert.match(log, /Hall Light: in Apple Home through Matter/);
    assert.match(log, /Added "No Meter" to HomeKit/, 'no meter: stays in HomeKit');
    assert.match(log, /Added "Porch Light" to HomeKit/, 'not ticked: stays in HomeKit');
    assert.doesNotMatch(log, /Added "(Heater|Hall Light|Strip|Module)" to HomeKit/);
    await sleep(17_000); // energy rounds + first save
    const energy = JSON.parse(fs.readFileSync(path.join(dir, 'tapo-hub', 'energy.json'), 'utf8'));
    assert.deepEqual(Object.keys(energy.plugs).sort(), [plug.state.device_id, relay.state.device_id, strip.relays[0].device_id, s112.relays[0].device_id].sort(), 'energy counters saved');
    assert.equal(energy.plugs[strip.relays[0].device_id].totalWh, 2000, 'starts at this month');
    s112.workMode('motor');
    for (let i = 0; i < 40 && !/Removed "Hall Light" from Matter/.test(log); i++) {await sleep(250);}
    assert.match(log, /Removed "Hall Light" from Matter/);
    assert.match(log, /Added "Shutter" to HomeKit/);
    // unplugged: away in Apple Home, without the watts of its last reading; and back again
    const told = (what) => new RegExp(`Updated ${what.cluster} state for Milk Warmer[^\\n]*${what.value}`).test(log);
    const { port: plugPort } = plug;
    await plug.stop();
    for (let i = 0; i < 60 && !told({ cluster: 'electricalPowerMeasurement', value: 'null' }); i++) {await sleep(250);}
    assert.ok(told({ cluster: 'bridgedDeviceBasicInformation', value: 'false' }), 'told that it is away');
    assert.ok(told({ cluster: 'electricalPowerMeasurement', value: 'null' }), 'its watts are not known');
    await plug.start(plugPort);
    for (let i = 0; i < 140 && !told({ cluster: 'bridgedDeviceBasicInformation', value: 'true' }); i++) {await sleep(250);}
    assert.ok(told({ cluster: 'bridgedDeviceBasicInformation', value: 'true' }), 'and that it is back');
    assert.doesNotMatch(log, /Failed to update state|[Uu]nknown cluster/);
    const matterCache = fs.readdirSync(dir).join(' ');
    if (/TypeError|Unhandled|could not add it to Matter/.test(log)) {throw new Error('errors in the log');}
    console.log('storage:', matterCache);
    console.log('MATTER E2E OK');
  } catch (e) {
    console.error(log.slice(-5000));
    console.error('FAIL', e);
    hb.kill();
    process.exit(1);
  }
  hb.kill('SIGTERM');
  await sleep(1500);
  await Promise.all([plug.stop(), lamp.stop(), relay.stop(), wall.stop(), strip.stop(), s112.stop(), vac.stop()]);
  process.exit(0);
})();
