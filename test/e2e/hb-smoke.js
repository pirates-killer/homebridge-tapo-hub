'use strict';
// End-to-end: real Homebridge (insecure mode) + this plugin + simulated devices.
// Checks accessories appear, HomeKit writes reach the device, and button events are emitted.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert');
const { TapoSim } = require('../sim/tapo-sim');

const ME = { email: 'me@example.com', password: 'pw' };
const WIFE = { email: 'wife@example.com', password: 'pw2' };
const PIN = '031-45-154';
const PORT = 51990 + Math.floor(Math.random() * 8);

function hap(method, p, body) {
  return new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: { Authorization: PIN, ...(data ? { 'Content-Type': 'application/hap+json', 'Content-Length': data.length } : {}) } }, (res) => {
      let t = ''; res.on('data', (c) => (t += c)); res.on('end', () => resolve({ status: res.statusCode, json: t ? JSON.parse(t) : null }));
    });
    req.on('error', reject); req.end(data || undefined);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const plug = await new TapoSim({ ...ME, nickname: 'Desk Plug' }).start();
  const bulb = await new TapoSim({ ...WIFE, kind: 'bulb', nickname: 'Reading Lamp' }).start();
  const hub = await new TapoSim({ ...ME, kind: 'hub', children: [{ model: 'S200B', nickname: 'Front Door Button' }, { model: 'T100', nickname: 'Hall Motion' }, { model: 'S200B', nickname: 'Side Button' }] }).start();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapohub-e2e-'));
  const rec = (sim, kind) => ({ id: sim.state.device_id, ip: '127.0.0.1', port: sim.port, protocol: 'klap', family: 'tapo', model: sim.state.model, type: sim.state.type, mac: sim.state.mac });
  const config = {
    bridge: { name: 'TapoHub E2E', username: '0E:AA:BB:CC:EE:01', port: PORT, pin: PIN },
    platforms: [{
      platform: 'TapoHub', accounts: [ME, WIFE], sweep: false, discoverySeconds: 3600, pollSeconds: 1, buttonPollMs: 200,
      _testDevices: [rec(plug), rec(bulb), rec(hub)],
      buttons: [{ id: hub.children[2].device_id, turnButtons: false }, { id: hub.children[0].device_id, rotate: { target: { type: 'tapo', id: bulb.state.device_id, label: 'Reading Lamp' }, step: 10 } }],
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
  const fail = async (e) => {console.error(log.slice(-4000)); console.error('FAIL', e); hb.kill(); process.exit(1);};
  try {
    let accs;
    for (let i = 0; i < 60; i++) {
      await sleep(500);
      try {
        const r = await hap('GET', '/accessories');
        accs = r.json && r.json.accessories;
        if (accs && accs.length >= 6) {break;}
      } catch {}
    }
    const names = accs.map((a) => a.services.find((s) => s.type === '3E').characteristics.find((c) => c.type === '23').value);
    console.log('accessories:', names.join(', '));
    for (const n of ['Desk Plug', 'Reading Lamp', 'Front Door Button', 'Hall Motion']) {assert.ok(names.includes(n), `missing ${n}`);}

    // each button tile has its own name in Home (ConfiguredName, type E3), not the device name three times
    const btnAcc = accs[names.indexOf('Front Door Button')];
    const labels = btnAcc.services.filter((s) => s.type === '89')
      .map((s) => s.characteristics.find((c) => c.type === 'E3')?.value);
    assert.deepEqual(labels, ['Press', 'Turn right', 'Turn left'], `button labels ${labels}`);
    // a one-button device (turnButtons off): just the press switch + battery, no label list, named after Tapo
    const sideAcc = accs[names.indexOf('Side Button')];
    const sideTypes = sideAcc.services.map((s) => s.type).filter((t) => t !== '3E').sort();
    assert.deepEqual(sideTypes, ['89', '96'], `side button services ${sideTypes}`);
    const sideChars = sideAcc.services.flatMap((s) => s.characteristics);
    assert.ok(!sideChars.some((c) => c.type === 'CB'), 'side button has no ServiceLabelIndex');
    assert.equal(sideChars.find((c) => c.type === 'E3')?.value, 'Side Button', 'side button Home name = Tapo name');

    // switch the plug on through HomeKit
    const plugAcc = accs[names.indexOf('Desk Plug')];
    const onChar = plugAcc.services.flatMap((s) => s.characteristics).find((c) => c.type === '25');
    const put = await hap('PUT', '/characteristics', { characteristics: [{ aid: plugAcc.aid, iid: onChar.iid, value: true }] });
    assert.ok(put.status === 204 || put.status === 207, `PUT ${put.status}`);
    assert.equal(plug.state.device_on, true, 'plug did not switch on');

    // bulb: on + brightness in one go
    const bulbAcc = accs[names.indexOf('Reading Lamp')];
    const bchars = bulbAcc.services.flatMap((s) => s.characteristics);
    await hap('PUT', '/characteristics', { characteristics: [
      { aid: bulbAcc.aid, iid: bchars.find((c) => c.type === '25').iid, value: true },
      { aid: bulbAcc.aid, iid: bchars.find((c) => c.type === '8').iid, value: 40 },
    ] });
    await sleep(150);
    assert.equal(bulb.state.device_on, true);
    assert.equal(bulb.state.brightness, 40);
    const setCalls = bulb.requests.filter((r) => r.method === 'set_device_info').length;
    assert.equal(setCalls, 1, 'On + Brightness should be one request');

    // button press + dial → bulb brightness via rotation binding
    await sleep(600);
    hub.addEvent(0, 'singleClick');
    hub.addEvent(0, 'rotation', { rotate_deg: 30 });
    hub.addEvent(0, 'rotation', { rotate_deg: 30 });
    await sleep(1200);
    assert.match(log, /hub event .* single/);
    assert.equal(bulb.state.brightness, 60, `dial should take 40 → 60, got ${bulb.state.brightness}`);
    hub.addEvent(1, 'motion');
    await sleep(800);
    const motionAcc = (await hap('GET', '/accessories')).json.accessories[names.indexOf('Hall Motion')];
    const md = motionAcc.services.flatMap((s) => s.characteristics).find((c) => c.type === '22');
    assert.equal(md.value, true, 'motion not detected');
    if (/characteristic was supplied illegal value|Error:|TypeError/.test(log)) {throw new Error('warnings/errors in the Homebridge log');}
    console.log('E2E OK');
  } catch (e) {
    return fail(e);
  }
  hb.kill();
  await Promise.all([plug.stop(), bulb.stop(), hub.stop()]);
  process.exit(0);
})();
