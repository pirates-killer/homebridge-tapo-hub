'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { KlapTransport } = require('../lib/transport/klap');
const { encrypt, decrypt } = require('../lib/transport/xor');
const { TapoDevice } = require('../lib/device');
const { parseTapo, parseKasa, subnetHosts, normMac } = require('../lib/discovery');
const { TapoSim } = require('./sim/tapo-sim');

const ME = { email: 'me@example.com', password: 'pw-me' };
const WIFE = { email: 'wife@example.com', password: 'pw-wife' };

test('KLAP: finds the owning account among several, without a failed login', async () => {
  const sim = await new TapoSim({ ...WIFE, nickname: 'Lamp' }).start();
  try {
    const t = new KlapTransport({ host: '127.0.0.1', port: sim.port, accounts: [ME, WIFE] });
    const r = await t.send({ method: 'get_device_info' });
    assert.equal(r.error_code, 0);
    assert.equal(t.account, 1);
    assert.equal(Buffer.from(r.result.nickname, 'base64').toString(), 'Lamp');
  } finally {
    await sim.stop();
  }
});

test('KLAP: no matching account is a clear error', async () => {
  const sim = await new TapoSim({ ...WIFE }).start();
  try {
    const t = new KlapTransport({ host: '127.0.0.1', port: sim.port, accounts: [ME] });
    await assert.rejects(t.send({ method: 'get_device_info' }), (e) => e.code === 'NO_ACCOUNT');
  } finally {
    await sim.stop();
  }
});

test('KLAP: re-handshakes when the device drops the session (403)', async () => {
  const sim = await new TapoSim({ ...ME }).start();
  try {
    const dev = new TapoDevice({ id: 'x', ip: '127.0.0.1', port: sim.port, protocol: 'klap', model: 'P110', type: 'SMART.TAPOPLUG' }, { accounts: [ME] });
    await dev.getInfo();
    sim.dropNext = true;
    await dev.setInfo({ device_on: true });
    assert.equal(sim.state.device_on, true);
    const info = await dev.getInfo();
    assert.equal(info.device_on, true);
  } finally {
    await sim.stop();
  }
});

test('KLAP: concurrent requests are serialised (sequence numbers stay valid)', async () => {
  const sim = await new TapoSim({ ...ME }).start();
  try {
    const dev = new TapoDevice({ id: 'x', ip: '127.0.0.1', port: sim.port, protocol: 'klap', model: 'P110' }, { accounts: [ME] });
    const results = await Promise.all(Array.from({ length: 10 }, () => dev.getInfo()));
    assert.equal(results.length, 10);
  } finally {
    await sim.stop();
  }
});

test('hub: children and trigger logs through control_child', async () => {
  const sim = await new TapoSim({ ...ME, kind: 'hub', children: [{ model: 'S200B', nickname: 'Entry' }, { model: 'T100' }] }).start();
  try {
    const hub = new TapoDevice({ id: 'h', ip: '127.0.0.1', port: sim.port, protocol: 'klap', model: 'H100', type: 'SMART.TAPOHUB' }, { accounts: [ME] });
    const kids = await hub.getChildren();
    assert.deepEqual(kids.map((k) => k.nickname), ['Entry', 'T100']);
    sim.addEvent(0, 'singleClick');
    const logs = await hub.triggerLogs(kids[0].device_id);
    assert.equal(logs[0].event, 'singleClick');
  } finally {
    await sim.stop();
  }
});

test('XOR: round trip', () => {
  const s = JSON.stringify({ system: { get_sysinfo: {} } });
  assert.equal(decrypt(encrypt(s)), s);
  // known vector: first byte of '{' (0x7b) ^ 171 = 0xd0
  assert.equal(encrypt('{')[0], 0xd0);
});

test('discovery: parses Tapo and Kasa answers', () => {
  const body = { result: { device_id: 'ABC', device_type: 'SMART.TAPOPLUG', device_model: 'P110(UK)', ip: '10.0.0.5', mac: '34-EA-34-5A-C0-DE', mgt_encrypt_schm: { encrypt_type: 'KLAP', http_port: 80, lv: 2 }, owner: 'X' }, error_code: 0 };
  const rec = parseTapo(Buffer.concat([Buffer.alloc(16), Buffer.from(JSON.stringify(body))]), '10.0.0.5');
  assert.equal(rec.model, 'P110');
  assert.equal(rec.protocol, 'klap');
  assert.equal(rec.mac, '34:EA:34:5A:C0:DE');
  const kasa = parseKasa(encrypt(JSON.stringify({ system: { get_sysinfo: { alias: 'Table', model: 'KL130(EU)', mic_mac: '34EA345AC0DF', deviceId: 'K1', mic_type: 'IOT.SMARTBULB' } } })), '10.0.0.6');
  assert.equal(kasa.model, 'KL130');
  assert.equal(kasa.family, 'kasa');
  assert.equal(kasa.mac, '34:EA:34:5A:C0:DF');
  const camera = parseTapo(Buffer.concat([Buffer.alloc(16), Buffer.from(JSON.stringify({ result: { device_id: 'C', device_type: 'SMART.IPCAMERA', device_model: 'C200', encrypt_type: ['4'], mgt_encrypt_schm: { is_support_https: true } } }))]), '10.0.0.7');
  assert.equal(camera.protocol, 'tpap');
});

test('discovery: subnet sweep list', () => {
  const h = subnetHosts('192.168.1.50', '255.255.255.0');
  assert.equal(h.length, 253);
  assert.ok(!h.includes('192.168.1.50'));
  assert.equal(normMac('aa-bb-cc-dd-ee-ff'), 'AA:BB:CC:DD:EE:FF');
});
