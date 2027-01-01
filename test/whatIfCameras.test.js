'use strict';
// The switches of a camera at an odd moment. A lamp that can only be "turned over" is like a garage door: once too often is wrong.
const test = require('node:test');
const assert = require('node:assert');
const hap = require('@homebridge/hap-nodejs');
const { CameraControls } = require('../lib/camera/controls');
const { homeSettings } = require('../accessories/camera-switches');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const log = { info() {}, warn() {}, debug() {} };

/** A camera behind CameraControls: `cam.state`, `cam.down`, and every request it got. */
function camera(components) {
  const c = new CameraControls({ cam: { ip: '127.0.0.1', name: 'Cam' }, accounts: [], log });
  const cam = { lamp: 0, led: 'on', got: [], down: false };
  const one = async ({ method }) => {
    await wait(5);
    if (cam.down) {throw Object.assign(new Error('no answer'), { code: 'ETIMEDOUT' });}
    cam.got.push(method);
    if (method === 'getAppComponentList') {return { app_component: { app_component_list: components.map((name) => ({ name })) } };}
    if (method === 'getWhitelampStatus') {return { status: cam.lamp };}
    if (method === 'reverseWhitelampStatus') {cam.lamp = 1 - cam.lamp; return {};}
    if (method === 'getLedStatus') {return { led: { config: { enabled: cam.led } } };}
    return {};
  };
  let line = Promise.resolve();
  const next = (fn) => (line = line.then(fn, fn)); // one request at a time, like the real one
  c.link = {
    setHost() {}, update() {},
    request: (method, params) => next(() => one({ method, params })),
    ask: (list) => next(async () => {
      const out = [];
      for (const r of list) {out.push({ error_code: 0, result: await one(r) });}
      return out;
    }),
  };
  return { c, cam };
}

test('a lamp that can only be turned over: two taps at once do not cancel each other', async () => {
  const { c, cam } = camera(['whiteLamp']);
  c.use('light');
  await c.features();
  for (const taps of [[true, true], [false, false], [true, false, true], [false, true]]) {
    await Promise.all(taps.map((v) => c.set('light', v)));
    assert.equal(Boolean(cam.lamp), taps.at(-1), taps.join());
    assert.equal(c.state.light, taps.at(-1));
  }
  cam.down = true;
  await assert.rejects(c.set('light', false));
  cam.down = false;
  await c.set('light', false);
  assert.equal(cam.lamp, 0, 'a tap that failed does not hold up the next one');
});

test('status light in the settings of the camera: No Response while the camera does not answer', async () => {
  const { c, cam } = camera(['led']);
  const svc = new hap.Service.CameraOperatingMode('', '');
  homeSettings(hap, svc, c, log, () => true);
  await c.poll();
  const led = svc.getCharacteristic(hap.Characteristic.CameraOperatingModeIndicator);
  assert.ok(await led.handleGetRequest());
  cam.down = true;
  await c.poll();
  await assert.rejects(led.handleGetRequest());
  await assert.rejects(led.handleSetRequest(false, {}));
  cam.down = false;
  cam.led = 'off';
  await c.poll();
  assert.ok(!await led.handleGetRequest());
  c.stop();
});
