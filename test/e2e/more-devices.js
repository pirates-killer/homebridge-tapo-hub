'use strict';
// End-to-end: robot vacuums (their logins are inside HTTPS), the chime, and the older login, which is only
// used for a device it was allowed for.
const assert = require('node:assert');
const { TapoSim } = require('../sim/tapo-sim');
const { CameraHubSim } = require('../sim/camera-hub-sim');
const { startHomebridge, until, run, sleep } = require('./_homebridge');

const ME = { email: 'me@example.com', password: 'pw' };
const VAC = { ...ME, type: 'SMART.TAPOROBOVAC', tls: true, meter: false };

run('more devices E2E', async (t) => {
  const sims = [
    new TapoSim({ ...VAC, nickname: 'Robot', model: 'RV30 Max', host: '127.0.0.11', vac: { status: 6, battery: 100 } }),
    new TapoSim({ ...VAC, nickname: 'New Robot', model: 'RV20 Max Plus', host: '127.0.0.12', encrypt: 'TPAP', tpap: {}, vac: { status: 5, battery: 12 } }),
    new TapoSim({ ...ME, nickname: 'Chime', model: 'D100C', type: 'SMART.TAPOCHIME', host: '127.0.0.13', chime: true, meter: false }),
    new TapoSim({ ...ME, nickname: 'Allowed Plug', host: '127.0.0.14', encrypt: 'AES', aes: { version: 2 } }),
    new TapoSim({ ...ME, nickname: 'Not Allowed', model: 'P105', host: '127.0.0.15', encrypt: 'AES', aes: { version: 2 } }),
  ];
  const lock = (n, i, lock_status, more) => new TapoSim({ ...ME, nickname: n, model: 'DL110', type: 'SMART.TAPOLOCK', host: `127.0.0.${i}`, meter: false, lock: { lock_status, door_status: 0, battery_percentage: 44, at_low_battery: false, ...more } });
  sims.push(lock('Locked Door', 21, 0), lock('Open Door', 22, 1, { at_low_battery: true }), lock('Stuck Door', 23, 4), lock('New Door', 24, 2));
  const [robot, robot2, chime, allowed, not] = sims;
  for (const s of sims) {
    delete s.state[s.vac || s.chime || s.lock ? 'device_on' : ''];
    await s.start();
    await s.startDiscovery();
  }
  const h200 = await new CameraHubSim({ ...ME, host: '127.0.0.16', nickname: 'Hallway', children: [
    { model: 'T100', category: 'subg.trigger.motion-sensor', nickname: 'Hall Motion', detected: false },
    { model: 'T110', category: 'subg.trigger.contact-sensor', nickname: 'Gate', open: true },
    { model: 'S220', category: 'subg.plugswitch.switch', nickname: 'Yard Light', slot_number: 1, position: 1, device_on: false },
    { model: 'S200B', category: 'subg.trigger.button', nickname: 'Bell Button' },
    { category: 'camera', device_model: 'D230', device_type: 'SMART.TAPODOORBELL', alias: 'Doorbell', online: true },
  ] }).start();
  await h200.startDiscovery();
  const hb = t.hb = await startHomebridge({ accounts: [ME], discoverySeconds: 30, pollSeconds: 1, hosts: [...sims, h200].map((s) => s.host), devices: [{ id: allowed.discoveryId, olderLogin: true }, { id: h200.discoveryId, alarm: true }] });
  await until('all devices', async () => (await hb.accessories()).size >= 13, 20_000);
  assert.deepEqual([...(await hb.accessories()).keys()].slice(1).sort(), ['Allowed Plug', 'Chime', 'Gate', 'Hall Motion', 'Hallway Alarm', 'Locked Door', 'New Door', 'New Robot', 'Open Door', 'Robot', 'Stuck Door', 'Yard Light']);

  // vacuum: start, pause seen, go on, back to its dock
  assert.equal(await hb.get('Robot', 'Switch', 'On'), 0);
  assert.equal(await hb.get('Robot', 'Battery', 'BatteryLevel'), 100);
  assert.deepEqual([await hb.get('New Robot', 'Battery', 'ChargingState'), await hb.get('New Robot', 'Battery', 'StatusLowBattery')], [1, 1]);
  const sent = (s) => s.requests.filter((r) => /^set/.test(r.method)).map((r) => [r.method, r.params]);
  assert.equal(await hb.set('Robot', 'Switch', { On: true }), 'ok');
  assert.equal(robot.vac.status, 1);
  robot.vac.status = 7; // paused by hand
  await until('paused shows as off', async () => await hb.get('Robot', 'Switch', 'On') === 0);
  assert.equal(await hb.set('Robot', 'Switch', { On: true }), 'ok');
  assert.equal(await hb.set('Robot', 'Switch', { On: false }), 'ok');
  assert.deepEqual(sent(robot), [
    ['setSwitchClean', { clean_mode: 0, clean_on: true, clean_order: true, force_clean: false }],
    ['setRobotPause', { pause: false }],
    ['setSwitchCharge', { switch_charge: true }],
  ]);
  assert.equal(await hb.set('New Robot', 'Switch', { On: true }), 'ok');
  assert.equal(robot2.vac.status, 1);
  robot2.vac.error = 5;
  await until('the problem in the log', () => /New Robot: the vacuum reports a problem \(5\)/.test(hb.log));

  // door locks: 0 is locked, 1 unlocked, stuck is jammed, and what isn't known is unknown; never a command
  const states = {};
  for (const n of ['Locked Door', 'Open Door', 'Stuck Door', 'New Door']) {states[n] = [await hb.get(n, 'LockMechanism', 'LockCurrentState'), await hb.get(n, 'LockMechanism', 'LockTargetState')];}
  assert.deepEqual(states, { 'Locked Door': [1, 1], 'Open Door': [0, 0], 'Stuck Door': [2, 0], 'New Door': [3, 'No Response'] });
  assert.deepEqual([await hb.get('Open Door', 'Battery', 'BatteryLevel'), await hb.get('Open Door', 'Battery', 'StatusLowBattery')], [44, 1]);
  assert.notEqual(await hb.set('Locked Door', 'LockMechanism', { LockTargetState: 0 }), 'ok');
  for (const s of sims.filter((x) => x.lock)) {assert.deepEqual([...new Set(s.requests.map((r) => r.method))].sort(), ['getDeviceInfo', 'getDeviceRunningInfo']);}

  // chime: rings once with the sound chosen in the app, and is off again
  assert.equal(await hb.set('Chime', 'Switch', { On: true }), 'ok');
  await until('off again', async () => await hb.get('Chime', 'Switch', 'On') === 0);
  assert.deepEqual(chime.rings, [{ alarm_type: 'Doorbell Ring 3', alarm_volume: 'low', alarm_duration: 0 }]);

  // the older login: used where allowed; the other device never sees the account
  assert.equal(await hb.set('Allowed Plug', 'Outlet', { On: true }), 'ok');
  assert.equal(allowed.state.device_on, true);
  await sleep(500);
  assert.deepEqual([not.aes.logins, not.aes.failed, not.aes.sessions.size], [0, 0, 0]);
  assert.match(hb.log, /Found P105 at 127\.0\.0\.15: Its firmware uses an older login.*allow the older login/);

  // H200: sensors by their state in the list, switches, the siren; buttons and cameras are explained
  assert.equal(await hb.get('Gate', 'ContactSensor', 'ContactSensorState'), 1);
  h200.children[0].detected = true;
  await until('motion', async () => Boolean(await hb.get('Hall Motion', 'MotionSensor', 'MotionDetected')), 4000);
  h200.children[0].detected = false;
  await until('motion over', async () => !(await hb.get('Hall Motion', 'MotionSensor', 'MotionDetected')), 4000);
  assert.equal(await hb.set('Yard Light', 'Switch', { On: true }), 'ok');
  assert.equal(h200.children[2].device_on, true);
  assert.equal(await hb.set('Hallway Alarm', 'Switch', { On: true }), 'ok');
  assert.equal(h200.siren, 'on');
  assert.match(hb.log, /Bell Button \(S200B\): the H200 doesn't tell other programs about button presses/);
  assert.match(hb.log, /Doorbell \(D230\): cameras on a hub can't be used/);
  assert.equal(h200.log.filter(([m, p]) => m === 'controlChild' && p.childControl.request_data.method === 'get_trigger_logs').length, 0);
}, async () => {});
