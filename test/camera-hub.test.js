'use strict';
// H200: the login of Tapo cameras and the hub behind it.
const test = require('node:test');
const assert = require('node:assert');
const { createDevice, unsupportedReason } = require('../lib/device');
const { parseTapo } = require('../lib/discovery');
const { CameraHubSim } = require('./sim/camera-hub-sim');

const ME = { email: 'me@example.com', password: 'pw-me' };
const WIFE = { email: 'wife@example.com', password: 'pw-wife' };
const found = (sim) => parseTapo(Buffer.concat([Buffer.alloc(16), Buffer.from(JSON.stringify({ result: sim.answerToDiscovery }))]), '127.0.0.1');
async function withHub(options, fn) {
  const sim = await new CameraHubSim({ password: ME.password, ...options }).start();
  try {await fn(sim);} finally {await sim.stop();}
}

test('H200: signs in as the right account, reads the hub and its children, page by page', async () => {
  for (const md5 of [false, true]) {
    await withHub({ md5, nickname: 'Hallway', pageSize: 2, children: [
      { model: 'T110', nickname: 'Door', category: 'subg.trigger.contact-sensor', open: true },
      { model: 'S220', nickname: 'Lamp', category: 'subg.trigger.switch', device_on: false },
      { category: 'camera', device_model: 'D230', device_type: 'SMART.TAPODOORBELL', alias: 'Doorbell', online: false, status: undefined },
    ] }, async (sim) => {
      const rec = found(sim);
      assert.deepEqual([rec.protocol, rec.https], ['camera', true]);
      const hub = createDevice(rec, { accounts: [WIFE, ME] });
      const info = await hub.getInfo();
      assert.deepEqual([info.device_id, info.nickname, info.in_alarm, hub.accountIndex], [sim.id, 'Hallway', false, 1]);
      const children = await hub.getChildren();
      assert.deepEqual(children.map((c) => [c.model, c.nickname, c.status]), [['T110', 'Door', 'online'], ['S220', 'Lamp', 'online'], ['D230', 'Doorbell', 'offline']]);
      assert.equal(children.complete, true);
      await hub.childCall('CAMCHILD1', [{ method: 'set_device_info', params: { device_on: true } }]);
      assert.equal(sim.children[1].device_on, true);
      await assert.rejects(hub.childCall('CAMCHILD1', [{ method: 'nonsense' }]), (e) => e.code === -1001);
      await hub.soundAlarm(true);
      assert.equal((await hub.getInfo()).in_alarm, true);
      sim.session = null; // signed out by the hub
      assert.equal((await hub.getInfo()).nickname, 'Hallway');
      assert.deepEqual([sim.logins, sim.refused], [2, 0]);
    });
  }
});

test('H200: a wrong password is never sent, and each trouble says what it is', async () => {
  await withHub({}, async (sim) => {
    await assert.rejects(createDevice(found(sim), { accounts: [WIFE, { ...ME, password: 'old' }] }).getInfo(), (e) => e.code === 'NO_ACCOUNT');
    assert.equal(sim.refused, 0);
    sim.locked = true;
    await assert.rejects(createDevice(found(sim), { accounts: [ME] }).getInfo(), (e) => e.code === 'WRONG_LOGIN' && /20 more minute/.test(e.message));
  });
  await withHub({ user: 'me@example.com' }, async (sim) => {
    assert.equal((await createDevice(found(sim), { accounts: [ME] }).getInfo()).nickname, 'Hub');
  });
  const rec = { family: 'tapo', type: 'SMART.TAPOHUB', model: 'H200', protocol: 'tpap', https: true };
  assert.match(unsupportedReason(rec), /Third-Party Compatibility/);
});
