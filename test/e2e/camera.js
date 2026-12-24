'use strict';
// End-to-end: real Homebridge (insecure mode) + this plugin + a pretend Tapo camera (ONVIF).
// Checks the camera appears with live-view, motion and Secure Video services, and that camera motion reaches HomeKit.
// (Live view itself needs a real RTSP camera; tested by hand.)
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert');
const { OnvifSim } = require('../sim/onvif-sim');
const { CameraHubSim } = require('../sim/camera-hub-sim');
const { probeFfmpeg } = require('../../lib/camera/stream');

const PIN = '031-45-154';
const PORT = 52010 + Math.floor(Math.random() * 8);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function hap(method, p, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: { Authorization: PIN, ...(body ? { 'Content-Type': 'application/hap+json' } : {}) } }, (res) => {
      let t = ''; res.on('data', (c) => (t += c)); res.on('end', () => resolve({ status: res.statusCode, json: t ? JSON.parse(t) : null }));
    });
    req.on('error', reject); req.end(body && JSON.stringify(body));
  });
}

(async () => {
  const cam = await new OnvifSim({ username: 'cam', password: 'secret', mac: 'A8:6E:84:00:00:42' }).start();
  const app = await new CameraHubSim({ password: 'cloud-pw' }).start(); // the same camera, as the Tapo app talks to it
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapohub-cam-'));
  const config = {
    bridge: { name: 'TapoHub Cam E2E', username: '0E:AA:BB:CC:EE:02', port: PORT, pin: PIN },
    platforms: [{
      platform: 'TapoHub', accounts: [{ email: 'me@example.com', password: 'cloud-pw' }], _testPrivacyPort: app.port, sweep: false, discoverySeconds: 3600, _testDevices: [],
      cameraAccounts: [{ name: 'Wrong', username: 'cam', password: 'nope' }, { name: 'Nursery', username: 'cam', password: 'secret' }],
      _testCameras: [{ ip: '127.0.0.1', port: cam.port }],
      cameras: [{ mac: 'A8:6E:84:00:00:42', name: 'Nursery Cam', privacy: true }],
      cameraMotionHoldSeconds: 0,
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
    let acc;
    for (let i = 0; i < 60 && !acc; i++) {
      await sleep(500);
      try {
        const accs = (await hap('GET', '/accessories')).json?.accessories || [];
        acc = accs.find((a) => a.services.some((s) => s.type === '110'));
      } catch {}
    }
    assert.ok(acc, 'no camera accessory (CameraRTPStreamManagement)');
    const chars = acc.services.flatMap((s) => s.characteristics);
    const name = acc.services.find((s) => s.type === '3E').characteristics.find((c) => c.type === '23').value;
    assert.strictEqual(name, 'Nursery Cam');
    assert.ok(acc.services.some((s) => s.type === '85'), 'no motion sensor');
    assert.strictEqual(acc.services.filter((s) => s.type === '110').length, 2, 'two live-view streams');
    // HomeKit Secure Video (only offered with ffmpeg): recording management, operating mode, data
    // stream; the motion sensor is the trigger
    const rec = acc.services.find((s) => s.type === '204');
    if (await probeFfmpeg()) {
      assert.ok(rec, 'no Secure Video (camera recording management)');
      assert.ok(acc.services.some((s) => s.type === '21A') && acc.services.some((s) => s.type === '129'), 'operating mode + data stream');
      const motionSvc = acc.services.find((s) => s.type === '85');
      assert.ok((rec.linked || []).includes(motionSvc.iid), 'motion sensor linked as the recording trigger');
    } else {
      assert.ok(!rec, 'no Secure Video without ffmpeg');
      console.log('(no ffmpeg here: checked that Secure Video is not offered)');
    }
    const md = () => hap('GET', `/characteristics?id=${acc.aid}.${chars.find((c) => c.type === '22').iid}`).then((r) => Boolean(r.json.characteristics[0].value));
    await cam.waitFor(() => cam.subscriptions > 0, 10_000);
    cam.motion(true);
    for (let i = 0; i < 40 && !(await md()); i++) {await sleep(100);}
    assert.strictEqual(await md(), true, 'motion did not reach HomeKit');
    cam.motion(false);
    for (let i = 0; i < 40 && (await md()); i++) {await sleep(100);}
    assert.strictEqual(await md(), false, 'motion did not clear');
    // the opt-in privacy switch: an accessory of its own, the camera tile stays as it was
    const privacy = (await hap('GET', '/accessories')).json.accessories.find((a) => a.services.some((s) => s.type === '49'));
    assert.strictEqual(privacy.services.find((s) => s.type === '3E').characteristics.find((c) => c.type === '23').value, 'Nursery Cam Privacy');
    const on = `${privacy.aid}.${privacy.services.find((s) => s.type === '49').characteristics.find((c) => c.type === '25').iid}`;
    await hap('PUT', '/characteristics', { characteristics: [{ aid: Number(on.split('.')[0]), iid: Number(on.split('.')[1]), value: true }] });
    for (let i = 0; i < 30 && app.mask !== 'on'; i++) {await sleep(100);}
    assert.strictEqual(app.mask, 'on', 'lens not covered');
    assert.deepStrictEqual([app.logins, app.refused], [1, 0]);
    const state = JSON.parse(fs.readFileSync(path.join(dir, 'tapo-hub', 'cameras.json'), 'utf8'));
    assert.strictEqual(state.cameras[0].account, 'cam');
    assert.ok(!JSON.stringify(state).includes('secret'), 'password leaked into cameras.json');
    assert.doesNotMatch(log, /secret|cloud-pw/, 'password in the log');
    if (/characteristic was supplied illegal value|TypeError/.test(log)) {throw new Error('warnings/errors in the Homebridge log');}
    console.log('camera:', name, '| motion on/off OK');
    console.log('CAMERA E2E OK');
  } catch (e) {
    return fail(e);
  }
  hb.kill();
  await cam.stop();
  await app.stop();
  process.exit(0);
})();
