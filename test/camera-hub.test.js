'use strict';
// H200: the login of Tapo cameras and the hub behind it.
const test = require('node:test');
const assert = require('node:assert');
const { createDevice, unsupportedReason } = require('../lib/device');
const { parseTapo, discover, keyedProbe, crc32 } = require('../lib/discovery');
const { refused } = require('../lib/transport/session');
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
  assert.equal(unsupportedReason(rec), null);
});

for (const [name, tpap] of [
  ['MD5 (C510W, C220)', { camera: 'md5' }], ['SHA-256', { camera: 'sha256' }], ['SHA-256 in SHA-256-crypt (C200)', { camera: 'sha256', crypt: true }],
  ['the password in SHA-256-crypt (C120)', { camera: 'plain', crypt: true }], ['user name as SHA-256', { camera: 'md5', hashType: 1 }],
]) {
  test(`TPAP of cameras and camera hubs, ${name}: finds the form, remembers it, signs in again`, async () => {
    refused.clear();
    await withHub({ tpap, nickname: 'Hall' }, async (sim) => {
      const rec = found(sim);
      if (tpap.hashType) {rec.userHash = 1;}
      assert.deepEqual([rec.protocol, rec.https, rec.port, rec.owner], ['tpap', true, sim.port, sim.owner]);
      const hub = createDevice(rec, { accounts: [WIFE, ME] });
      assert.deepEqual([(await hub.getInfo()).nickname, hub.accountIndex], ['Hall', 1]);
      const tries = sim.tpap.failed;
      assert.ok(tries <= 1, 'one wrong form at most');
      await hub.soundAlarm(true);
      sim.tpap.sessions.clear();
      assert.equal((await hub.getInfo()).in_alarm, true);
      assert.deepEqual([sim.tpap.logins, sim.tpap.failed], [2, tries], 'the second login knows the form');
    });
  });
}

test('TPAP of cameras: a wrong password costs two tries, then it is left alone; the wrong account none', async () => {
  refused.clear();
  await withHub({ tpap: {} }, async (sim) => {
    const old = [WIFE, { ...ME, password: 'old' }];
    for (let i = 0; i < 3; i++) {await assert.rejects(createDevice(found(sim), { accounts: old }).getInfo(), (e) => e.code === 'WRONG_LOGIN');}
    assert.equal(sim.tpap.failed, 2);
    await assert.rejects(createDevice(found(sim), { accounts: [WIFE] }).getInfo(), (e) => e.code === 'NO_ACCOUNT');
    assert.equal(sim.tpap.failed, 2);
  });
});

test('TPAP of cameras: refused for a moment after a session ended (C200 1.4.6): the same form once more', async () => {
  refused.clear();
  await withHub({ tpap: { sulk: true } }, async (sim) => {
    const hub = createDevice(found(sim), { accounts: [ME] });
    await hub.getInfo();
    hub.transport.current.againMs = 20;
    sim.tpap.sessions.clear();
    assert.equal((await hub.getInfo()).nickname, 'Hub');
    assert.deepEqual([sim.tpap.logins, sim.tpap.failed], [2, 1]);
  });
});

test('a camera hub that announces one login and wants the other gets it', async () => {
  for (const tpap of [{}, null]) {
    refused.clear();
    await withHub({ tpap }, async (sim) => {
      const rec = { ...found(sim), protocol: tpap ? 'camera' : 'tpap', owner: sim.owner };
      const hub = createDevice(rec, { accounts: [ME] });
      assert.equal((await hub.getInfo()).nickname, 'Hub');
      assert.equal(hub.transport.kind, tpap ? 'tpap' : 'camera');
    });
  }
});

test('discovery: cameras answer only a probe with a public key, and their owner is read from the sealed part', async () => {
  const sim = await new CameraHubSim({ password: ME.password, host: '127.0.0.9', tpap: {} }).start();
  await sim.startDiscovery();
  try {
    const list = (await discover({ timeoutMs: 700, hosts: ['127.0.0.9'] })).filter((d) => d.ip === '127.0.0.9');
    assert.deepEqual(list.map((d) => [d.model, d.protocol, d.owner, d.port, d.pake]), [['H200', 'tpap', sim.owner, sim.port, [2]]]);
  } finally {await sim.stop();}
  const probe = keyedProbe('KEY');
  const sum = probe.readUInt32BE(12);
  probe.writeUInt32BE(0x5a6b7c8d, 12);
  assert.equal(crc32(probe), sum);
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
});
