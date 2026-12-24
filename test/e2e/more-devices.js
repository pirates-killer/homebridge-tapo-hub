'use strict';
// End-to-end: robot vacuums (their logins are inside HTTPS), the chime, and the older login, which is only
// used for a device it was allowed for.
const assert = require('node:assert');
const { TapoSim } = require('../sim/tapo-sim');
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
  const [robot, robot2, chime, allowed, not] = sims;
  for (const s of sims) {
    delete s.state[s.vac || s.chime ? 'device_on' : ''];
    await s.start();
    await s.startDiscovery();
  }
  const hb = t.hb = await startHomebridge({ accounts: [ME], discoverySeconds: 30, pollSeconds: 1, hosts: sims.map((s) => s.host), devices: [{ id: allowed.discoveryId, olderLogin: true }] });
  await until('all devices', async () => (await hb.accessories()).size >= 5, 20_000);
  assert.deepEqual([...(await hb.accessories()).keys()].slice(1).sort(), ['Allowed Plug', 'Chime', 'New Robot', 'Robot']);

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
}, async () => {});
