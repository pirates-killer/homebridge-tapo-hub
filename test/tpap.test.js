'use strict';
// The logins that aren't KLAP: the TPAP exchange against the RFC's own numbers, both logins against a
// device played by sim/logins.js, and the care they take with wrong passwords.
const test = require('node:test');
const assert = require('node:assert');
const { prover, passwordScalars } = require('../lib/transport/spake2p');
const { credential } = require('../lib/transport/tpap');
const { refused } = require('../lib/transport/session');
const { createDevice } = require('../lib/device');
const { md5Upper } = require('../lib/discovery');
const { TapoSim } = require('./sim/tapo-sim');

// RFC 9383, appendix C: SPAKE2+-P256-SHA256-HKDF-SHA256-HMAC-SHA256
const RFC = {
  w0: 'bb8e1bbcf3c48f62c08db243652ae55d3e5586053fca77102994f23ad95491b3',
  w1: '7e945f34d78785b8a3ef44d0df5a1a97d6b3b460409a345ca7830387a74b1dba',
  x: 'd1232c8e8693d02368976c174e2088851b8365d0d79a9eee709c6a05a2fad539',
  shareP: '04ef3bd051bf78a2234ec0df197f7828060fe9856503579bb1733009042c15c0c1de127727f418b5966afadfdd95a6e4591d171056b333dab97a79c7193e341727',
  shareV: '04c0f65da0d11927bdf5d560c69e1d7d939a05b0e88291887d679fcadea75810fb5cc1ca7494db39e82ff2f50665255d76173e09986ab46742c798a9a68437b048',
  confirmP: '926cc713504b9b4d76c9162ded04b5493e89109f6d89462cd33adc46fda27527',
  confirmV: '9747bcc4f8fe9f63defee53ac9b07876d907d55047e6ff2def2e7529089d3e68',
  shared: '0c5f8ccd1413423a54f6c1fb26ff01534a87f893779c6e68666d772bfd91f3e7',
};
const hex = (s) => Buffer.from(s, 'hex');
const ME = { email: 'me@example.com', password: 'pw-me' };
const WIFE = { email: 'wife@example.com', password: 'pw-wife' };

test('SPAKE2+: the test vectors of RFC 9383', async () => {
  const p = prover({
    w0: BigInt(`0x${RFC.w0}`), w1: BigInt(`0x${RFC.w1}`), x: BigInt(`0x${RFC.x}`), deviceShare: hex(RFC.shareV),
    context: Buffer.from('SPAKE2+-P256-SHA256-HKDF-SHA256-HMAC-SHA256 Test Vectors'), idProver: Buffer.from('client'), idVerifier: Buffer.from('server'),
  });
  assert.equal(p.share.toString('hex'), RFC.shareP);
  assert.equal(p.confirm.toString('hex'), RFC.confirmP);
  assert.equal(p.expected.toString('hex'), RFC.confirmV);
  assert.equal(p.key.toString('hex'), RFC.shared);
  const scalars = await passwordScalars('x', Buffer.alloc(16), 1);
  assert.throws(() => prover({ ...scalars, deviceShare: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]), context: Buffer.alloc(0) }), 'a point that is not on the curve');
});

test('the slow password hash does not hold up the rest of the plugin', async () => {
  let ticks = 0;
  const timer = setInterval(() => ticks++, 5);
  await passwordScalars('x', Buffer.alloc(16), 1_000_000);
  clearInterval(timer);
  assert.ok(ticks >= 5, `only ${ticks} ticks`);
});

test('TPAP: the credential in the form the device asks for', () => {
  assert.equal(credential(ME, undefined, ''), 'me@example.com/pw-me');
  const shadow = (id) => ({ type: 'password_shadow', params: { passwd_id: id } });
  assert.equal(credential(ME, shadow(2), ''), '7b338411324a6bc52b6790861a4b32c97fc79f6e');
  assert.equal(credential(ME, shadow(3), '34-EA-34-5A-C0-DE'), credential(ME, shadow(3), '34:ea:34:5a:c0:de'));
  assert.equal(credential(ME, shadow(4), ''), 'pw-me'); // H110
  // SHA-256-crypt against the numbers of its author, and OpenSSL's
  const crypt = (password, prefix) => credential({ password }, { type: 'password_shadow', params: { passwd_id: 5, passwd_prefix: prefix } }, '');
  assert.equal(crypt('Hello world!', '$5$saltstring'), '$5$saltstring$5B8vYYiY.CVt1RlTTf8KbXBH3hsxY/GNooZaBBGWEc5');
  assert.equal(crypt('Hello world!', '$5$rounds=10000$saltstringsaltstring'), '$5$rounds=10000$saltstringsaltst$3xv.VbSHBb41AL9AvLeujZkZRBAwqFMz2.opqey6IcA');
  assert.equal(crypt('hunter2', '$5$SanLv2iJ5eS/8F85$'), '$5$SanLv2iJ5eS/8F85$bpyBLtYAtKvh8tnNopK6r.tH3KYe39JLToe4minczu6');
  assert.throws(() => crypt('x', '$5$rounds=999999999$abc'), /too many rounds/);
  assert.throws(() => credential(ME, shadow(9), ''), (e) => e.code === 'UNSUPPORTED');
});

const rec = (sim, protocol, extra = {}) => ({ id: 'x', ip: '127.0.0.1', port: sim.port, protocol, model: 'P115', type: 'SMART.TAPOPLUG', mac: sim.state.mac, owner: md5Upper(ME.email), ...extra });
async function withSim(options, fn) {
  const sim = await new TapoSim({ ...ME, nickname: 'Plug', ...options }).start();
  try {await fn(sim);} finally {await sim.stop();}
}

for (const [name, protocol, options] of [
  ['TPAP, plain credential', 'tpap', { tpap: {} }], ['TPAP, hashed password', 'tpap', { tpap: { shadow: 2, hashType: 1 } }], ['TPAP, MAC form', 'tpap', { tpap: { shadow: 3 } }], ['TPAP, H110', 'tpap', { tpap: { shadow: 4 } }],
  ['AES, version 1', 'aes', { aes: {} }], ['AES, version 2', 'aes', { aes: { version: 2 } }],
]) {
  test(`${name}: reads, switches, and signs in again when the session is gone`, async () => {
    await withSim(options, async (sim) => {
      const side = sim.tpap || sim.aes;
      const dev = createDevice(rec(sim, protocol, { loginVersion: side.version }), { accounts: [WIFE, ME], olderLogin: true });
      assert.equal((await dev.getInfo()).nickname, 'Plug');
      assert.equal(dev.accountIndex, 1);
      await Promise.all([dev.setInfo({ device_on: true }), dev.getInfo(), dev.getInfo()]);
      assert.equal(sim.state.device_on, true);
      assert.equal(side.logins, 1);
      side.sessions.clear();
      assert.equal((await dev.getInfo()).device_on, true);
      assert.deepEqual([side.logins, side.failed], [2, 0]);
    });
  });
}

test('wrong password: said once, and not tried again for an hour, not even by a new connection', async () => {
  for (const [protocol, options] of [['tpap', { tpap: {} }], ['aes', { aes: {} }]]) {
    await withSim({ ...options, login: { password: 'other' } }, async (sim) => {
      refused.clear();
      for (let i = 0; i < 3; i++) {
        const dev = createDevice(rec(sim, protocol), { accounts: [ME], olderLogin: true });
        for (let k = 0; k < 2; k++) {await assert.rejects(dev.getInfo(), (e) => e.code === 'WRONG_LOGIN' && /refuses its password/.test(e.message) && !e.message.includes('@'));}
      }
      assert.equal((sim.tpap || sim.aes).failed, 1, 'one refusal, no lock-out');
      // a corrected password in the settings is a new login
      const fixed = createDevice(rec(sim, protocol), { accounts: [{ ...ME, password: 'other' }], olderLogin: true });
      assert.equal((await fixed.getInfo()).nickname, 'Plug');
    });
  }
});

test('only the account that owns the device is shown to it', async () => {
  for (const [protocol, options] of [['tpap', { tpap: {} }], ['aes', { aes: {} }]]) {
    await withSim(options, async (sim) => {
      refused.clear();
      const side = sim.tpap || sim.aes;
      await assert.rejects(createDevice(rec(sim, protocol), { accounts: [WIFE], olderLogin: true }).getInfo(), (e) => e.code === 'NO_ACCOUNT');
      await assert.rejects(createDevice(rec(sim, protocol, { owner: null }), { accounts: [WIFE, ME], olderLogin: true }).getInfo(), (e) => e.code === 'NO_ACCOUNT', 'no guessing between two');
      assert.equal(side.failed, 0);
      assert.equal((await createDevice(rec(sim, protocol, { owner: null }), { accounts: [ME], olderLogin: true }).getInfo()).nickname, 'Plug');
    });
  }
});

test('the older login is not used unless it was allowed: the device could be anybody', async () => {
  await withSim({ aes: {} }, async (sim) => {
    const dev = createDevice(rec(sim, 'aes'), { accounts: [ME] });
    assert.equal(dev.supported, false);
    await assert.rejects(dev.getInfo(), (e) => e.code === 'UNSUPPORTED' && /older login/.test(e.message));
    // nor by a known device that suddenly asks for it
    const known = createDevice(rec(sim, 'klap'), { accounts: [ME] });
    await known.getInfo();
    known.update(rec(sim, 'aes'));
    assert.equal((await known.getInfo()).nickname, 'Plug');
    assert.equal(known.transport.constructor.name, 'KlapTransport');
    assert.equal(sim.aes.logins + sim.aes.failed + sim.aes.sessions.size, 0);
  });
});

test('KLAP inside HTTPS (robot vacuums)', async () => {
  await withSim({ tls: true }, async (sim) => {
    assert.equal((await createDevice(rec(sim, 'klap', { https: true }), { accounts: [ME] }).getInfo()).nickname, 'Plug');
  });
});

test('locked, not offered, and firmware that takes no login: each says what it is', async () => {
  const why = async (options, protocol, re, code) => withSim(options, async (sim) => {
    refused.clear();
    if (sim.tpap && options.failed) {sim.tpap.failed = options.failed;}
    await assert.rejects(createDevice(rec(sim, protocol), { accounts: [ME], olderLogin: true }).getInfo(), (e) => re.test(e.message) && e.code === code, `${re}`);
  });
  await why({ tpap: { lockAfter: 1 }, failed: 1 }, 'tpap', /locked its login for 30 more minute/, 'WRONG_LOGIN');
  await why({ tpap: { pake: [3] } }, 'tpap', /doesn't accept a password login.*Third-Party Compatibility/, 'WRONG_LOGIN');
  await why({ aes: { broken: true } }, 'aes', /Switch Third-Party Compatibility off/, 'REFUSED');
});

test('the login method changes while running: the new one is used', async () => {
  await withSim({ tpap: {} }, async (sim) => {
    refused.clear();
    const dev = createDevice(rec(sim, 'tpap'), { accounts: [ME] });
    await dev.getInfo();
    dev.update(rec(sim, 'klap'));
    await dev.getInfo();
    assert.equal(dev.transport.constructor.name, 'KlapTransport');
    dev.update(rec(sim, 'unknown'));
    await dev.getInfo();
    dev.update(rec(sim, 'tpap'));
    await dev.getInfo();
    assert.deepEqual([dev.transport.constructor.name, sim.tpap.logins], ['TpapTransport', 2]);
  });
});

test('Third-Party Compatibility switched while connected: said as such, never taken for a wrong password', async () => {
  await withSim({ tpap: {} }, async (sim) => {
    refused.clear();
    const changed = (e) => e.code === 'LOGIN_CHANGED' && /Third-Party Compatibility/.test(e.message);
    const dev = createDevice(rec(sim, 'klap'), { accounts: [ME] });
    await dev.getInfo();
    sim.thirdParty(false);
    await assert.rejects(dev.getInfo(), changed);
    dev.update(rec(sim, 'tpap'));
    await dev.getInfo();
    sim.thirdParty(true);
    await assert.rejects(dev.getInfo(), changed);
    assert.equal(refused.size, 0, 'no waiting time');
    dev.update(rec(sim, 'klap'));
    await dev.getInfo();
    sim.thirdParty(false); // and straight back again
    dev.update(rec(sim, 'tpap'));
    assert.equal((await dev.getInfo()).nickname, 'Plug');
  });
});
