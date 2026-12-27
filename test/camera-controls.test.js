'use strict';
// The switches of a camera, against a pretend one with the older and the newer login; and the doorbell button.
const test = require('node:test');
const assert = require('node:assert');
const dgram = require('node:dgram');
const { CameraControls } = require('../lib/camera/controls');
const { RingListener } = require('../lib/camera/rings');
const { refused } = require('../lib/transport/session');
const { CameraHubSim } = require('./sim/camera-hub-sim');

const ME = { email: 'me@example.com', password: 'pw-me' };
const WIFE = { email: 'wife@example.com', password: 'pw-wife' };
const ALL = ['privacy', 'light', 'siren', 'tracking', 'statusLight', 'nightVision', 'presets'];
const said = () => {
  const lines = [];
  return { lines, info: (m) => lines.push(m), warn: (m) => lines.push(m), debug() {} };
};

async function withCamera({ components, presets, ...options }, fn, o = {}) {
  refused.clear();
  const sim = await new CameraHubSim({ password: ME.password, type: 'SMART.IPCAMERA', model: 'C225', camera: { components, presets }, ...options }).start();
  const log = said();
  const rec = { mac: 'M', owner: sim.owner, protocol: sim.tpap ? 'tpap' : 'camera', port: sim.port, pake: [2] };
  const c = new CameraControls({ cam: { ip: '127.0.0.1', name: 'Cam' }, accounts: [WIFE, ME], rec: () => rec, log, ...o });
  try {await fn(sim, c, log);} finally {c.stop(); await sim.stop();}
}
const answered = (c) => new Promise((r) => {c.use([], () => r()); c.start();});

for (const [name, tpap] of [['older login', null], ['newer login', { camera: 'sha256', crypt: true }]]) {
  for (const lamp of ['floodlight', 'whiteLamp']) {
    test(`every switch reads and sets the camera (${name}, ${lamp})`, async () => {
      await withCamera({ tpap, components: ['lensMask', 'led', 'dayNightMode', 'targetTrack', 'manualAlarm', 'ptz', lamp], presets: [['1', 'Door'], ['2', 'Garden']] }, async (sim, c, log) => {
        c.use(ALL);
        await answered(c);
        assert.deepEqual(c.state, { privacy: false, light: false, siren: false, tracking: false, statusLight: true, nightVision: true });
        assert.deepEqual(c.presets, [{ id: '1', name: 'Door' }, { id: '2', name: 'Garden' }]);
        for (const n of ['privacy', 'light', 'siren', 'tracking']) {await c.set(n, true);}
        await c.set('light', true); // already on: a lamp that can only be turned over stays on
        await c.set('statusLight', false);
        await c.set('nightVision', false);
        await c.goTo('2');
        const s = sim.camera;
        assert.deepEqual([sim.mask, s.light, s.siren, s.track, s.led, s.night, s.moves], ['on', 1, 1, 'on', 'off', 'off', ['2']]);
        s.light = 0; // it goes out by itself after a while
        await c.read();
        assert.equal(c.state.light, false);
        assert.equal(sim.tpap ? sim.tpap.logins : sim.logins, 1, 'one login for all of it');
        assert.deepEqual(log.lines, []);
      });
    });
  }
}

test('only what the camera has; what it lacks is said once', async () => {
  await withCamera({ components: ['lensMask', 'led'] }, async (sim, c, log) => {
    c.use(['privacy', 'light', 'siren', 'presets']);
    await answered(c);
    assert.deepEqual(c.state, { privacy: false });
    assert.equal(log.lines.length, 1);
    assert.match(log.lines[0], /has no lamp, siren, saved positions/);
    await assert.rejects(c.set('light', true), /can't do that/);
  });
});

test('refused: says what the owner has to do, once, and leaves the camera alone', async () => {
  await withCamera({ components: ['lensMask'], tpap: {} }, async (sim, c, log) => {
    c.use('privacy');
    await answered(c);
    assert.equal(c.reachable, false);
    assert.match(log.lines[0], /password of the TP-Link account that owns it.*Third-Party Compatibility has to be on/);
    await c.poll();
    assert.deepEqual([log.lines.length, sim.tpap.failed], [1, 2]);
  }, { accounts: [WIFE, { ...ME, password: 'old' }] });
  await withCamera({ components: ['lensMask'], tpap: {} }, async (sim, c, log) => {
    c.use('privacy');
    await answered(c);
    assert.match(log.lines[0], /account that owns the camera \(step 1/);
    assert.equal(sim.tpap.failed, 0);
  }, { accounts: [WIFE] });
});

test('doorbell: one press per call, only from the doorbell itself', async () => {
  const log = said();
  const r = new RingListener({ log, port: 0 });
  let rings = 0;
  let ip = '127.0.0.1';
  r.add('bell', () => ip, () => rings++);
  await new Promise((res) => r.socket.once('listening', res));
  const out = dgram.createSocket('udp4');
  const call = () => new Promise((res) => out.send(Buffer.from('x'), r.socket.address().port, '127.0.0.1', () => setTimeout(res, 30)));
  for (let i = 0; i < 3; i++) {await call();}
  assert.equal(rings, 1, 'sent several times, pressed once');
  r.last.clear();
  ip = '10.0.0.9';
  await call();
  assert.equal(rings, 1, 'another device');
  out.close();
  r.stop();
});
