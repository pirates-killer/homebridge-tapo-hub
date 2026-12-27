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
const RING = 42005 + Math.floor(Math.random() * 500);
const PORT = 52010 + Math.floor(Math.random() * 8);
const nameOf = (a) => a.services.find((s) => s.type === '3E').characteristics.find((c) => c.type === '23').value;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const agent = new http.Agent({ keepAlive: true, maxSockets: 1 }); // a timed write belongs to its connection
function hap(method, p, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: p, method, agent, headers: { Authorization: PIN, ...(body ? { 'Content-Type': 'application/hap+json' } : {}) } }, (res) => {
      let t = ''; res.on('data', (c) => (t += c)); res.on('end', () => resolve({ status: res.statusCode, json: t ? JSON.parse(t) : null }));
    });
    req.on('error', reject); req.end(body && JSON.stringify(body));
  });
}

(async () => {
  const cam = await new OnvifSim({ username: 'cam', password: 'secret', mac: 'A8:6E:84:00:00:42' }).start();
  const bell = await new OnvifSim({ username: 'cam', password: 'secret', mac: 'A8:6E:84:00:00:43', model: 'Tapo D130', host: '127.0.0.2' }).start();
  const app = await new CameraHubSim({ password: 'cloud-pw', type: 'SMART.IPCAMERA', camera: { components: ['lensMask', 'led', 'dayNightMode', 'floodlight', 'ptz'], presets: [['1', 'Crib'], ['2', 'Window']] } }).start(); // the same camera, as the Tapo app talks to it
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapohub-cam-'));
  const config = {
    bridge: { name: 'TapoHub Cam E2E', username: '0E:AA:BB:CC:EE:02', port: PORT, pin: PIN },
    platforms: [{
      platform: 'TapoHub', accounts: [{ email: 'me@example.com', password: 'cloud-pw' }], _testPrivacyPort: app.port, _testRingPort: RING, sweep: false, discoverySeconds: 3600, _testDevices: [],
      cameraAccounts: [{ name: 'Wrong', username: 'cam', password: 'nope' }, { name: 'Nursery', username: 'cam', password: 'secret' }],
      _testCameras: [{ ip: '127.0.0.1', port: cam.port }, { ip: '127.0.0.2', port: bell.port, hardware: 'D130', name: 'D130' }],
      cameras: [{ mac: 'A8:6E:84:00:00:42', name: 'Nursery Cam', privacy: true, light: true, positions: ['all'], homeSettings: ['statusLight', 'nightVision'] }, { mac: 'A8:6E:84:00:00:43', name: 'Front Door' }],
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
    let acc, door;
    for (let i = 0; i < 60 && !acc; i++) {
      await sleep(500);
      try {
        const accs = (await hap('GET', '/accessories')).json?.accessories || [];
        const cams = accs.filter((a) => a.services.some((s) => s.type === '110'));
        door = cams.find((a) => nameOf(a) === 'Front Door');
        acc = door && cams.find((a) => a !== door);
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
    // an event of newer cameras
    cam.smart('IsPet', true);
    for (let i = 0; i < 40 && !(await md()); i++) {await sleep(100);}
    assert.strictEqual(await md(), true, 'a pet did not reach HomeKit');
    cam.smart('IsPet', false);
    // the opt-in privacy switch: an accessory of its own, the camera tile stays as it was
    const privacy = (await hap('GET', '/accessories')).json.accessories.find((a) => nameOf(a) === 'Nursery Cam Privacy');
    assert.strictEqual(privacy.services.find((s) => s.type === '3E').characteristics.find((c) => c.type === '23').value, 'Nursery Cam Privacy');
    const on = `${privacy.aid}.${privacy.services.find((s) => s.type === '49').characteristics.find((c) => c.type === '25').iid}`;
    await hap('PUT', '/characteristics', { characteristics: [{ aid: Number(on.split('.')[0]), iid: Number(on.split('.')[1]), value: true }] });
    for (let i = 0; i < 30 && app.mask !== 'on'; i++) {await sleep(100);}
    assert.strictEqual(app.mask, 'on', 'lens not covered');
    // lamp, saved positions, and the camera's own settings where Home has them
    const all = (await hap('GET', '/accessories')).json.accessories;
    const put = (a, svc, type, value) => hap('PUT', '/characteristics', { characteristics: [{ aid: a.aid, iid: svc.characteristics.find((c) => c.type === type).iid, value }] });
    const lamp = all.find((a) => nameOf(a) === 'Nursery Cam Light');
    await put(lamp, lamp.services.find((s) => s.type === '43'), '25', true);
    const pos = all.find((a) => nameOf(a) === 'Nursery Cam Viewpoints').services.filter((s) => s.type === '49');
    assert.strictEqual(pos.length, 2);
    await put(all.find((a) => nameOf(a) === 'Nursery Cam Viewpoints'), pos[1], '25', true);
    if (rec) {
      const mode = all.find((a) => a.aid === acc.aid).services.find((s) => s.type === '21A');
      // Home announces changes to these first (timed write)
      for (const [type, value] of [['21D', 0], ['11B', false]]) { // status light, night vision
        const pid = Math.floor(Math.random() * 1e6);
        await hap('PUT', '/prepare', { ttl: 2000, pid });
        await hap('PUT', '/characteristics', { pid, characteristics: [{ aid: acc.aid, iid: mode.characteristics.find((c) => c.type === type).iid, value }] });
      }
      await sleep(300);
      assert.deepStrictEqual([app.camera.led, app.camera.night], ['off', 'off']);
    }
    await sleep(300);
    assert.deepStrictEqual([app.camera.light, app.camera.moves], [1, ['2']]);
    // the doorbell: a button in Home, pressed when the camera calls
    const press = door.services.find((s) => s.type === '121').characteristics.find((c) => c.type === '73');
    assert.ok(press, 'no doorbell');
    const out = require('node:dgram').createSocket('udp4').bind(0, '127.0.0.2');
    await sleep(100);
    out.send('x', RING, '127.0.0.1');
    for (let i = 0; i < 30 && !/somebody is at the door/.test(log); i++) {await sleep(100);}
    out.close();
    assert.match(log, /Front Door: somebody is at the door/);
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
  await bell.stop();
  await app.stop();
  process.exit(0);
})();
