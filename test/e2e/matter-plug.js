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
  const plug = await new TapoSim({ ...ME, nickname: 'Milk Warmer' }).start();
  const lamp = await new TapoSim({ ...ME, kind: 'bulb', nickname: 'Lamp' }).start();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapohub-matter-e2e-'));
  const rec = (sim) => ({ id: sim.state.device_id, ip: '127.0.0.1', port: sim.port, protocol: 'klap', family: 'tapo', model: sim.state.model, type: sim.state.type, mac: sim.state.mac });
  const port = 52000 + Math.floor(Math.random() * 500);
  const config = {
    bridge: { name: 'TapoHub Matter E2E', username: '0E:AA:BB:CC:EE:02', port, pin: '031-45-154', matter: { port: port + 1000 } },
    platforms: [{
      platform: 'TapoHub', accounts: [ME], sweep: false, discoverySeconds: 3600, pollSeconds: 1,
      _testDevices: [rec(plug), rec(lamp)],
      devices: [{ id: plug.state.device_id, matter: true }],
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
    await sleep(17_000); // energy rounds + first save
    const energy = JSON.parse(fs.readFileSync(path.join(dir, 'tapo-hub', 'energy.json'), 'utf8'));
    assert.ok(Object.keys(energy.plugs).length === 1, 'energy counter saved');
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
  await Promise.all([plug.stop(), lamp.stop()]);
  process.exit(0);
})();
