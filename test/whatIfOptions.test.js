'use strict';
// Every setting, with values nobody expects. A config edited by hand may be wrong; it may not stop Homebridge, flood a
// device with requests, or write a password to the log.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Home, hap, wait, sent } = require('./sim/home');
const { TapoSim } = require('./sim/tapo-sim');
const { cleanSettings } = require('../lib/settings');
const { CameraManager } = require('../lib/camera/manager');
const { HomeKitRemote } = require('../lib/homekit-remote');
const { parseAnswer } = require('../lib/transport/klap');
const schema = require('../config.schema.json').schema;

const ME = { email: 'me@example.com', password: 'pw' };
const TIMER_MAX = 2 ** 31 - 1; // a longer one fires at once, and then all the time

function keys(s, out = new Set()) {
  for (const [k, v] of Object.entries(s.properties || {})) {
    out.add(k);
    keys(v, out);
    if (v.items && !Array.isArray(v.items)) {keys(v.items, out);}
  }
  return out;
}

test('every setting is in a test', () => {
  const dir = (d) => fs.readdirSync(path.join(__dirname, d)).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(__dirname, d, f), 'utf8'));
  const all = [...dir('.'), ...dir('e2e')].join('\n');
  assert.deepEqual([...keys(schema)].filter((k) => !new RegExp(`\\b${k}\\b`).test(all)), []);
});

test('numbers: whatever is typed, no timer runs wild', () => {
  const seconds = ['pollSeconds', 'discoverySeconds', 'motionClearSeconds', 'cameraMotionHoldSeconds'];
  for (const v of [0, 1, 1e7, 1e12, '1e12', Number.MAX_VALUE, -1, 'soon', NaN, Infinity, true, [], {}]) {
    const raw = Object.fromEntries([...seconds, 'buttonPollMs', 'cameraMotionRefreshMinutes', 'powerThreshold'].map((k) => [k, v]));
    const { config: c } = cleanSettings(raw);
    for (const k of seconds) {assert.ok(c[k] === undefined || (c[k] >= 0 && c[k] * 1000 <= TIMER_MAX / 16), `${k}: ${String(v)} → ${c[k]}`);} // × 16: backing off
    assert.ok(c.buttonPollMs === undefined || c.buttonPollMs * 32 <= TIMER_MAX, `buttonPollMs: ${String(v)}`);
    assert.ok(c.cameraMotionRefreshMinutes === undefined || c.cameraMotionRefreshMinutes * 60_000 <= TIMER_MAX, `cameraMotionRefreshMinutes: ${String(v)}`);
  }
  for (const port of [0, -1, 99999, 'x', 5560.5, null, {}]) {
    const { config } = cleanSettings({ matterFastLane: { enabled: true, port, pairingCode: 1234 } });
    const p = config.matterFastLane.port;
    assert.ok(p === undefined || (Number.isInteger(p) && p > 0 && p < 65536), `port ${port} → ${p}`);
    assert.equal(typeof config.matterFastLane.pairingCode, 'string', 'a code typed without quotes');
  }
});

test('motionClearSeconds 0 still shows the motion for a moment', async () => {
  const hub = await new TapoSim({ ...ME, kind: 'hub', nickname: 'Hub', children: [{ model: 'T100', nickname: 'Hall' }] }).start();
  const h = new Home({ motionClearSeconds: 0 });
  h.find(hub);
  await h.poll(hub);
  const m = h.p.handlers.get(hub.children[0].device_id);
  m.setListening(true);
  m.onEvent({ type: 'motion' });
  await wait(50);
  assert.equal(await h.get('Hall', 'MotionSensor', 'MotionDetected'), true);
  clearTimeout(m.timer);
  await h.close();
});

test('keepHomeKit: a plug in Matter keeps its HomeKit tile only when that is ticked', async () => {
  for (const keepHomeKit of [true, false]) {
    const plug = await new TapoSim({ ...ME, model: 'P110', nickname: 'Plug' }).start();
    const h = new Home({ devices: [{ id: plug.state.device_id, matter: true, keepHomeKit }] });
    const updates = [];
    Object.assign(h.p.api, {
      isMatterEnabled: () => true,
      matter: { uuid: hap.uuid, deviceTypes: { OnOffOutlet: {} }, registerPlatformAccessories: async () => {}, unregisterPlatformAccessories: async () => {}, updateAccessoryState: async (...a) => {updates.push(a);} },
    });
    h.find(plug);
    await h.poll(plug);
    assert.equal(h.p.matterPlugs.size, 1);
    assert.equal(h.p.cached.size, keepHomeKit ? 1 : 0);
    if (keepHomeKit) { // the two show the same
      assert.equal(await h.set('Plug', 'Outlet', { On: true }), 'ok');
      await h.poll(plug);
      assert.ok(updates.some(([, cluster, v]) => cluster === 'onOff' && v.onOff === true));
      await h.p.matterPlugs.get(plug.state.device_id).switch(false);
      assert.equal(await h.get('Plug', 'Outlet', 'On'), false);
    }
    await h.close();
  }
});

test('cameras: cameraDiscovery off looks for nothing; cameraEventLog off writes to the debug log only; cameraMotionRefreshMinutes 0 is "never"', async () => {
  const h = new Home({ cameraDiscovery: false, cameraEventLog: false });
  const m = new CameraManager(h.p);
  m.findFfmpeg = () => assert.fail('nothing to look for');
  await m.start();
  m.events('motion');
  assert.deepEqual(h.log(/motion/), ['debug: motion']);
  const on = new CameraManager(new Home({}).p);
  assert.equal(on.enabled, true);
  assert.equal(cleanSettings({ cameraMotionRefreshMinutes: 0 }).config.cameraMotionRefreshMinutes, 0);
});

test('homebridgeConfigPath: a file that is missing or broken: no crash, and nothing of what is in it in the log', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tapohub-')), 'config.json');
  const lines = [];
  const remote = new HomeKitRemote({ configPath: file, log: (l) => lines.push(l) });
  assert.deepEqual(remote.bridges(), []);
  for (const broken of ['{"bridge":{"pin":"031-45-154"},"password":"hunter2"', '{"password":hunter2}', 'hunter2', '[]', 'null', '{"bridge":null,"platforms":{"a":1}}']) {
    fs.writeFileSync(file, broken);
    assert.deepEqual(remote.bridges(), [], broken);
  }
  assert.doesNotMatch(lines.join('\n'), /hunter2|031-45/);
});

test('an answer that can\'t be read: the error does not quote it', async () => {
  for (const text of ['{"ssid":"hunter2"', 'hunter2', '{"a":1}hunter2']) {
    assert.throws(() => parseAnswer(text), (e) => !/hunter2/.test(e.message), text);
  }
  const plug = await new TapoSim({ ...ME, model: 'P100', nickname: 'Plug', meter: false }).start();
  const h = new Home();
  h.find(plug);
  await h.poll(plug);
  const { stringify } = JSON;
  plug.answer = () => ({ toJSON: () => undefined });
  JSON.stringify = (v, ...a) => (v && typeof v.toJSON === 'function' && v.toJSON() === undefined ? '{"latitude":51234,"ssid":"hunter2"' : stringify(v, ...a));
  try {
    await h.poll(plug, 3);
  } finally {
    JSON.stringify = stringify;
  }
  assert.ok(h.log(/not answering/).length, 'it is reported');
  assert.doesNotMatch(h.lines.join('\n'), /hunter2|51234/);
  await h.close();
});

test('the owner\'s password and e-mail are in no log line, also not when everything fails', async () => {
  const plug = await new TapoSim({ ...ME, model: 'P100', nickname: 'Plug', login: { password: 'other' } }).start();
  const h = new Home({ accounts: [{ email: 'somebody@example.com', password: 'hunter2' }] });
  h.find(plug);
  await h.poll(plug, 3);
  assert.ok(h.lines.length);
  assert.doesNotMatch(h.lines.join('\n'), /hunter2|somebody@/);
  await h.close();
});

test('a switch that was ticked: one odd error does not take it out of Home with its automations', async () => {
  const lamp = await new TapoSim({ ...ME, kind: 'bulb', nickname: 'Lamp', settings: { rules: [{ id: 'L1', scene_name: '' }, { id: 'L2', scene_name: '' }] } }).start();
  lamp.state.dynamic_light_effect_enable = false;
  const plug = await new TapoSim({ ...ME, model: 'P100', nickname: 'Plug', meter: false, settings: { led: { led_rule: 'always', night_mode: {} } } }).start();
  const config = { devices: [{ id: lamp.state.device_id, effects: true }, { id: plug.state.device_id, led: true }] };
  let h = new Home(config);
  for (const s of [lamp, plug]) {
    h.find(s);
    await h.poll(s);
  }
  const has = () => Boolean(h.accessory('Lamp').getServiceById(hap.Service.Switch, 'set:L2'));
  assert.ok(has());
  h = await h.restart();
  const { rules, led } = lamp.settings, plugLed = plug.settings.led;
  lamp.settings.rules = plug.settings.led = undefined; // "I don't know that", while it is starting
  for (const s of [lamp, plug]) {await h.poll(s);}
  assert.ok(has(), 'still there');
  if (await h.set('Lamp', 'Switch', { On: true }, 'set:L2') === 'ok') {assert.equal(lamp.state.dynamic_light_effect_id, 'L2', 'done is done');}
  lamp.settings.rules = rules;
  plug.settings.led = plugLed;
  for (const d of h.sims.values()) {for (const x of d.extras || []) {x.readAt = 0;}}
  for (const s of [lamp, plug]) {await h.poll(s);}
  assert.equal(await h.set('Lamp', 'Switch', { On: true }, 'set:L2'), 'ok');
  assert.equal(await h.get('Status Lights', 'Switch', 'On'), true);
  assert.deepEqual(h.removed, []);
  assert.equal(led, undefined);
  assert.ok(sent(lamp, 'set_dynamic_light_effect_rule_enable').length);
  await h.close();
});

test('a switch that the device really doesn\'t have goes, after it has said so for a while, and that is said once', async () => {
  const lamp = await new TapoSim({ ...ME, kind: 'bulb', nickname: 'Lamp', settings: { rules: [{ id: 'L1', scene_name: '' }, { id: 'L2', scene_name: '' }] } }).start();
  lamp.state.dynamic_light_effect_enable = false;
  const h = new Home({ _testSureMs: 60, devices: [{ id: lamp.state.device_id, effects: true }] });
  h.find(lamp);
  await h.poll(lamp);
  const has = () => Boolean(h.accessory('Lamp').getServiceById(hap.Service.Switch, 'set:L1'));
  const [x] = h.sims.get(lamp).extras;
  const look = async (n) => {
    for (let i = 0; i < n; i++) {
      Object.assign(x, { readAt: 0, known: null }); // asked from the start, like after a restart
      await h.poll(lamp, 3); // the next two don't ask: not due
    }
  };
  lamp.settings.rules = undefined;
  await look(4);
  assert.ok(has());
  await wait(70);
  await look(3);
  assert.equal(has(), false);
  assert.equal(h.log(/not something the L530 can do/).length, 1);
  assert.ok(h.accessory('Lamp').getService(hap.Service.Lightbulb), 'the lamp itself stays');
  await h.close();
});
