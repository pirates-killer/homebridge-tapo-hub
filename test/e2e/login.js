'use strict';
// End-to-end: real Homebridge + simulated devices found by discovery, with the login troubles people
// report: Third-Party Compatibility switched on while Homebridge runs, an e-mail with a capital letter,
// a password the device refuses, a web page instead of an answer, a Kasa camera on the network.
const { spawn } = require('node:child_process');
const dgram = require('node:dgram');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert');
const { TapoSim } = require('../sim/tapo-sim');
const { encrypt } = require('../../lib/transport/xor');

const ME = { email: 'me@example.com', password: 'pw' };
const PIN = '031-45-154';
const PORT = 51970 + Math.floor(Math.random() * 8);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function hap(method, p, body) {
  return new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: { Authorization: PIN, ...(data ? { 'Content-Type': 'application/hap+json', 'Content-Length': data.length } : {}) } }, (res) => {
      let t = ''; res.on('data', (c) => (t += c)); res.on('end', () => resolve({ status: res.statusCode, json: t ? JSON.parse(t) : null }));
    });
    req.on('error', reject); req.end(data || undefined);
  });
}
async function until(what, fn, ms = 20_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(300)) {
    const r = await Promise.resolve().then(fn).catch(() => null);
    if (r) {return r;}
  }
  throw new Error(`timeout: ${what}`);
}
const names = async () => (await hap('GET', '/accessories')).json.accessories
  .map((a) => ({ aid: a.aid, chars: a.services.flatMap((s) => s.characteristics), name: a.services.find((s) => s.type === '3E').characteristics.find((c) => c.type === '23').value }));

(async () => {
  const sims = [
    // Third-Party Compatibility is off, and the device was shared by somebody else: no password login at all
    new TapoSim({ ...ME, nickname: 'Locked Plug', host: '127.0.0.2', encrypt: 'TPAP', tpap: { pake: [3] } }),
    new TapoSim({ ...ME, nickname: 'New Login Plug', host: '127.0.0.6', encrypt: 'TPAP', tpap: { shadow: 2 } }),
    new TapoSim({ ...ME, nickname: 'Old Login Plug', host: '127.0.0.7', encrypt: 'AES', aes: { version: 2 } }),
    new TapoSim({ ...ME, nickname: 'Capital Plug', host: '127.0.0.3', login: { email: 'Me@Example.com' } }),
    new TapoSim({ ...ME, nickname: 'Old Password Plug', model: 'P115', host: '127.0.0.4', login: { password: 'before' } }),
  ];
  const [locked, , , capital] = sims;
  for (const s of sims) {await s.start(); await s.startDiscovery();}
  const camera = dgram.createSocket('udp4');
  camera.on('message', (m, r) => camera.send(encrypt(JSON.stringify({ system: { get_sysinfo: { system: { deviceId: 'CAM', alias: 'Porch', type: 'IOT.IPCAMERA', model: 'EC60(US)' }, err_code: 0 } } })), r.port, r.address));
  await new Promise((r) => camera.bind(9999, '127.0.0.5', r));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapohub-login-'));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({
    bridge: { name: 'TapoHub Login', username: '0E:AA:BB:CC:EE:04', port: PORT, pin: PIN },
    platforms: [{ platform: 'TapoHub', accounts: [ME], sweep: false, discoverySeconds: 30, pollSeconds: 1, devices: [{ id: sims[2].discoveryId, olderLogin: true }], hosts: ['127.0.0.2', '127.0.0.3', '127.0.0.4', '127.0.0.5', '127.0.0.6', '127.0.0.7'] }],
  }));
  const plugins = path.join(dir, 'plugins');
  fs.mkdirSync(plugins);
  fs.symlinkSync(path.resolve(__dirname, '../..'), path.join(plugins, 'homebridge-tapo-hub'));
  const hb = spawn(process.execPath, [path.resolve(__dirname, '../../node_modules/homebridge/bin/homebridge.js'), '-U', dir, '-P', plugins, '--strict-plugin-resolution', '-I'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  hb.stdout.on('data', (d) => (log += d));
  hb.stderr.on('data', (d) => (log += d));
  let code = 0;
  try {
    const plug = await until('the plug with the capital letter', async () => (await names()).find((a) => a.name === 'Capital Plug'));
    await until('the reason for the locked plug', () => /P110 127\.0\.0\.2: it doesn't accept a password login.*Third-Party Compatibility off and on/.test(log));
    await until('the refused password', () => /P115 127\.0\.0\.4: it belongs to your account but refuses its password/.test(log));
    assert.match(log, /Found EC60 at 127\.0\.0\.5: Kasa cameras and doorbells are not supported/);

    for (const n of ['New Login Plug', 'Old Login Plug']) {await until(n, async () => (await names()).some((a) => a.name === n));}

    // a web page instead of the answer to a switch command: Home must not show an error
    capital.pages = 1;
    const on = plug.chars.find((c) => c.type === '25');
    const put = await hap('PUT', '/characteristics', { characteristics: [{ aid: plug.aid, iid: on.iid, value: true }] });
    assert.equal(put.status, 204, `switching: HTTP ${put.status} ${JSON.stringify(put.json)}`);
    assert.equal(capital.state.device_on, true);

    // the user switches Third-Party Compatibility on: no restart needed
    locked.encrypt = 'KLAP';
    await until('the locked plug, without a restart', async () => (await names()).some((a) => a.name === 'Locked Plug'), 45_000);
    assert.match(log, /Locked Plug is reachable again|P110 127\.0\.0\.2 is reachable again/);

    // switched off and on while running: the plug is back within seconds each time, without blaming the password
    const [, moved] = sims;
    const read = async () => {
      const a = (await names()).find((x) => x.name === 'New Login Plug');
      const c = a.chars.find((x) => x.type === '25');
      const w = await hap('PUT', '/characteristics', { characteristics: [{ aid: a.aid, iid: c.iid, value: !moved.state.device_on }] });
      return w.status === 204;
    };
    for (const on of [true, false]) {
      const before = moved.state.device_on, t0 = Date.now();
      moved.thirdParty(on);
      await until(`the plug after switching ${on ? 'on' : 'off'}`, async () => (await read()) && moved.state.device_on !== before, 28_000);
      console.log(`Third-Party Compatibility ${on ? 'on' : 'off'}: back after ${Math.round((Date.now() - t0) / 1000)} s`);
      await sleep(21_000); // searches are at least 20 s apart
    }
    assert.match(log, /New Login Plug: its login has changed/);
    assert.ok(!/New Login Plug[^\n]*(password|not answering)/.test(log), 'nothing about a password');

    const all = (await names()).map((a) => a.name);
    console.log('accessories:', all.join(', '));
    assert.ok(!all.some((n) => /Porch|EC60|P115|Old Password/.test(n)), 'nothing for the camera or the refused plug');
    assert.equal(log.match(/refuses its password/g).length, 1, 'said once');
    assert.ok(!log.includes(ME.email) && !log.includes('Me@Example.com'), 'no e-mail address in the log');
    if (/characteristic was supplied illegal value|Error:|TypeError/.test(log)) {throw new Error('warnings/errors in the Homebridge log');}
    console.log('E2E OK');
  } catch (e) {
    console.error(log.slice(-4000));
    console.error('FAIL', e);
    code = 1;
  }
  hb.kill();
  process.exit(code);
})();
