'use strict';
// Logins as devices really hold them, answers that are no answer, and a login method that changes.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { KlapTransport, emailForms } = require('../lib/transport/klap');
const { encrypt } = require('../lib/transport/xor');
const { createDevice, kindOf, ownerIndex, unsupportedReason } = require('../lib/device');
const { parseTapo, parseKasa, md5Upper } = require('../lib/discovery');
const { TapoHubPlatform } = require('../platform');
const { TapoSim } = require('./sim/tapo-sim');

const ME = { email: 'me@example.com', password: 'pw-me' };
const WIFE = { email: 'wife@example.com', password: 'pw-wife' };
const MAC = '34:EA:34:5A:C0:DE';
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

async function withSim(options, fn) {
  const sim = await new TapoSim({ ...ME, ...options }).start();
  try {
    await fn(sim, (accounts = [ME], extra = {}) => new KlapTransport({ host: '127.0.0.1', port: sim.port, accounts, mac: MAC, ...extra }));
  } finally {
    await sim.stop();
  }
}
const tapo = (result) => parseTapo(Buffer.concat([Buffer.alloc(16), Buffer.from(JSON.stringify({ result: { device_id: 'D1', ip: '127.0.0.1', mac: MAC.replaceAll(':', '-'), ...result }, error_code: 0 }))]), '127.0.0.1');
const kasa = (sysinfo) => parseKasa(encrypt(JSON.stringify({ system: { get_sysinfo: sysinfo } })), '127.0.0.1');
const KLAP = { encrypt_type: 'KLAP', http_port: 80, is_support_https: false, lv: 2 };
const NEW = { encrypt_type: 'NEW', http_port: 80, is_support_https: false };
const TPAP = { encrypt_type: 'TPAP', http_port: 80, is_support_https: false, lv: 2 };

test('login: the forms of an e-mail address', () => {
  assert.deepEqual(emailForms('me@example.com'), ['me@example.com', 'Me@example.com', 'Me@Example.com', 'Me@Example.Com']);
  assert.deepEqual(emailForms(' mE@example.com '), ['mE@example.com', 'me@example.com', 'Me@example.com', 'Me@Example.com', 'Me@Example.Com']);
  assert.deepEqual(emailForms('nobody'), ['nobody', 'Nobody', 'Nobody@']);
});

test('login: what the device holds is found, whatever its spelling, and which account it is', async () => {
  const cases = [
    ['capital letter', { email: 'Wife@example.com' }, 1],
    ['capitals on both sides', { email: 'Wife@Example.com' }, 1],
    ['older login (v1)', { email: 'Wife@example.com', version: 1 }, 1],
    ['the setup password', { password: 'kasaSetup' }, 1],
    ['the app\'s default password', { password: md5(`${md5('wife@example.com')}_${MAC}`) }, 1],
    ['no account, Tapo', { email: 'test@tp-link.net', password: 'test' }, -1],
    ['no account, Kasa', { email: 'kasa@tp-link.net', password: 'kasaSetup' }, -1],
    ['no account, blank', { email: '', password: '' }, -1],
  ];
  for (const [name, login, account] of cases) {
    await withSim({ ...WIFE, login }, async (sim, transport) => {
      const t = transport([ME, WIFE]);
      assert.equal((await t.send({ method: 'get_device_info' })).error_code, 0, name);
      assert.equal(t.account, account, name);
      sim.dropNext = true; // the next login goes straight to the one that worked
      assert.equal((await t.send({ method: 'get_device_info' })).error_code, 0, `${name}, again`);
      assert.equal(t.account, account, name);
    });
  }
});

test('login: another password than the typed one is never accepted, nor sent', async () => {
  await withSim({ login: { password: 'PW-ME' } }, async (sim, transport) => {
    let second = 0;
    const handle = sim.handle.bind(sim);
    sim.server.removeAllListeners('request');
    sim.server.on('request', (req, res) => {if (req.url.includes('handshake2')) {second++;} handle(req, res);});
    await assert.rejects(transport().send({ method: 'get_device_info' }), (e) => e.code === 'NO_ACCOUNT');
    assert.equal(second, 0, 'a wrong login must not reach the device');
  });
});

test('login: my own device that refuses the password says so, not "account missing"', async () => {
  await withSim({ login: { password: 'old password' } }, async (sim) => {
    const rec = { id: 'x', ip: '127.0.0.1', port: sim.port, protocol: 'klap', model: 'P115', type: 'SMART.TAPOPLUG' };
    const mine = createDevice({ ...rec, owner: md5Upper('me@example.com') }, { accounts: [ME] });
    await assert.rejects(mine.getInfo(), (e) => e.code === 'WRONG_LOGIN' && /Third-Party Compatibility/.test(e.message) && !e.message.includes('@'));
    const theirs = createDevice({ ...rec, owner: md5Upper('wife@example.com') }, { accounts: [ME] });
    await assert.rejects(theirs.getInfo(), (e) => e.code === 'NO_ACCOUNT');
  });
  assert.equal(ownerIndex({ owner: md5Upper('me@example.com') }, [WIFE, { email: 'Me@Example.com' }]), 1);
  assert.equal(ownerIndex({ owner: null }, [ME]), -1);
  assert.equal(ownerIndex({ owner: 'X' }, undefined), -1);
});

test('answers: the "200 OK" page after a command is asked again, once', async () => {
  for (const pageHeaders of [false, true]) {
    await withSim({}, async (sim) => {
      const dev = createDevice({ id: 'x', ip: '127.0.0.1', port: sim.port, protocol: 'klap', model: 'P110', type: 'SMART.TAPOPLUG' }, { accounts: [ME] });
      sim.pageHeaders = pageHeaders;
      await dev.getInfo();
      sim.pages = 1;
      await dev.setInfo({ device_on: true });
      assert.equal(sim.state.device_on, true);
      sim.pages = 2;
      await assert.rejects(dev.getInfo(), (e) => e.code === 'NOT_KLAP');
      assert.equal(sim.pages, 0, 'two tries, not more');
      assert.equal((await dev.getInfo()).device_on, true, 'works again afterwards');
    });
  }
});

test('answers: that page at the login means refused, not a wrong account', async () => {
  for (const pageHeaders of [false, true]) {
    await withSim({}, async (sim, transport) => {
      Object.assign(sim, { refuse: true, pageHeaders });
      await assert.rejects(transport().send({ method: 'get_device_info' }), (e) => e.code === 'REFUSED' && /Third-Party Compatibility/.test(e.message));
    });
  }
});

test('login method: a device found with a login we don\'t know becomes usable when that changes', async () => {
  await withSim({}, async (sim) => {
    const strange = { ...KLAP, encrypt_type: 'NEW' };
    const dev = createDevice(tapo({ device_type: 'SMART.TAPOPLUG', device_model: 'P115(EU)', mgt_encrypt_schm: strange }), { accounts: [ME] });
    assert.equal(dev.supported, false);
    await assert.rejects(dev.getInfo(), (e) => e.code === 'UNSUPPORTED');
    dev.update(tapo({ device_type: 'SMART.TAPOPLUG', device_model: 'P115(EU)', mgt_encrypt_schm: { ...KLAP, http_port: sim.port } }));
    assert.equal(dev.supported, true);
    assert.equal((await dev.getInfo()).nickname, 'Sim');
    // the unknown one again: the connection stays, so it comes back by itself
    dev.update(tapo({ device_type: 'SMART.TAPOPLUG', device_model: 'P115(EU)', mgt_encrypt_schm: { ...strange, http_port: 4433 } }));
    assert.equal(dev.supported, true);
    assert.equal((await dev.getInfo()).nickname, 'Sim');
  });
});

test('reasons: each device that can\'t be used gets the advice that helps', () => {
  const why = (r) => unsupportedReason(tapo(r));
  // as an H200 really answers (python-kasa issues 1410, 1647)
  const h200 = { device_type: 'SMART.TAPOHUB', device_model: 'H200', encrypt_type: ['3'], encrypt_info: { sym_schm: 'AES', key: '', data: '' }, mgt_encrypt_schm: { is_support_https: true } };
  assert.equal(createDevice(tapo(h200), { accounts: [ME] }).supported, true);
  assert.equal(why(h200), null);
  assert.match(why({ ...h200, encrypt_type: ['4'] }), /H200 can be used while Third-Party Compatibility is on/);
  assert.match(why({ device_type: 'SMART.TAPODOORBELL', device_model: 'D130(US)', encrypt_type: ['3'], mgt_encrypt_schm: { is_support_https: true } }), /Camera Account/);
  assert.equal(why({ device_type: 'SMART.TAPOHUB', device_model: 'H100(EU)', mgt_encrypt_schm: { ...TPAP, is_support_https: true } }), null);
  assert.equal(why({ device_type: 'SMART.TAPOPLUG', device_model: 'P115(EU)', mgt_encrypt_schm: TPAP }), null);
  const own = tapo({ device_type: 'SMART.TAPOPLUG', device_model: 'P115(EU)', tpap: { tls: 1, pake: [2], port: 4433 }, mgt_encrypt_schm: TPAP });
  assert.deepEqual([own.protocol, own.port, own.https], ['tpap', 4433, true]);
  assert.match(why({ device_type: 'SMART.TAPOPLUG', device_model: 'P999', mgt_encrypt_schm: { ...KLAP, encrypt_type: 'NEW' } }), /Unknown login method/);
  const old = { device_type: 'SMART.KASASWITCH', device_model: 'HS200(US)', mgt_encrypt_schm: { ...KLAP, encrypt_type: 'AES' } };
  assert.match(why(old), /older login.*allow the older login/);
  assert.equal(unsupportedReason(tapo(old), { olderLogin: true }), null);
  assert.equal(why({ device_type: 'IOT.SMARTPLUGSWITCH', device_model: 'HS300(US)', mgt_encrypt_schm: { ...KLAP, new_klap: 1 } }), null);
  assert.match(why({ device_type: 'IOT.ROUTER', device_model: 'SR20(US)', mgt_encrypt_schm: KLAP }), /not supported/);
  assert.match(why({ device_type: 'SMART.IPCAMERA', device_model: 'C200', encrypt_type: ['4'], mgt_encrypt_schm: { is_support_https: true } }), /Camera Account/);
  assert.equal(why({ device_type: 'SMART.TAPOPLUG', device_model: 'P110(UK)', mgt_encrypt_schm: KLAP }), null);
  assert.equal(why({ device_type: 'SMART.KASASWITCH', device_model: 'KS225(US)', mgt_encrypt_schm: KLAP }), null);
  assert.equal(unsupportedReason(kasa({ deviceId: 'K', type: 'IOT.SMARTPLUGSWITCH', model: 'HS100(UK)' })), null);
});

test('Kasa cameras: recognised in both answer formats, never an outlet', () => {
  const info = { deviceId: 'CAM', alias: 'Porch', type: 'IOT.IPCAMERA', model: 'EC60(US)', mac: '34:EA:34:5A:C0:01', sw_ver: '2.3.22' };
  for (const rec of [kasa(info), kasa({ system: info, err_code: 0 })]) {
    assert.equal(rec.id, 'CAM');
    assert.equal(rec.model, 'EC60');
    assert.equal(kindOf(rec), 'kasa-camera');
    assert.equal(createDevice(rec, {}).supported, false);
    assert.match(unsupportedReason(rec), /not supported/);
  }
  assert.equal(kindOf(kasa({ deviceId: 'P', type: 'IOT.SMARTPLUGSWITCH', model: 'HS100(UK)' })), 'kasa-plug');
});

// ------------------------------------------------------------ the platform, without Homebridge

function platform(accounts = [ME]) {
  const lines = [];
  const say = (level) => (m) => lines.push(`${level} ${m}`);
  const p = Object.assign(Object.create(TapoHubPlatform.prototype), {
    log: { info: say('info'), warn: say('warn'), debug() {}, error: say('error') },
    config: {}, accounts, pollMs: 1000, lines, scheduled: [], removed: [],
    cached: new Map(), handlers: new Map(), devices: new Map(), failures: new Map(), matterPlugs: new Map(), overrides: new Map(), loops: new Map(),
    api: { hap: { uuid: { generate: (id) => `uuid-${id}` } }, unregisterPlatformAccessories: (a, b, list) => p.removed.push(...list) },
    schedule: (dev, ms) => p.scheduled.push([dev.id, ms]),
    requestRediscovery: () => {p.searches = (p.searches || 0) + 1;},
  });
  return p;
}

test('platform: a login method we know at last starts the device without a restart', () => {
  const p = platform();
  const rec = (m) => tapo({ device_type: 'SMART.TAPOPLUG', device_model: 'P115(EU)', mgt_encrypt_schm: m });
  p.upsertDevice(rec(NEW));
  p.upsertDevice(rec(NEW));
  assert.equal(p.lines.length, 1, 'said once, not at every search');
  assert.match(p.lines[0], /Unknown login method/);
  assert.deepEqual(p.scheduled, []);
  p.upsertDevice(rec(KLAP));
  assert.match(p.lines[1], /can be used now/);
  assert.deepEqual(p.scheduled, [['D1', 0]]);
  p.upsertDevice(rec(KLAP));
  assert.equal(p.scheduled.length, 1);
  assert.equal(p.lines.length, 2);
});

test('platform: a hidden device stays hidden when it becomes usable', () => {
  const p = platform();
  p.overrides.set('D1', { hidden: true });
  let purged = 0;
  p.purgeHidden = () => {purged++;};
  p.upsertDevice(tapo({ device_type: 'SMART.TAPOPLUG', device_model: 'P115', mgt_encrypt_schm: NEW }));
  p.upsertDevice(tapo({ device_type: 'SMART.TAPOPLUG', device_model: 'P115', mgt_encrypt_schm: KLAP }));
  assert.deepEqual(p.scheduled, []);
  assert.equal(purged, 2);
});

test('platform: the dead outlet of a Kasa camera is removed, other accessories stay', () => {
  const p = platform();
  p.cached.set('uuid-CAM', { displayName: 'Porch' });
  p.cached.set('uuid-P', { displayName: 'Lamp' });
  p.upsertDevice(kasa({ deviceId: 'CAM', type: 'IOT.IPCAMERA', model: 'KC410S' }));
  assert.deepEqual(p.removed.map((a) => a.displayName), ['Porch']);
  assert.deepEqual(p.scheduled, []);
  assert.equal(p.cached.size, 1);
});

test('platform: a refused login is said once, shows No Response, and clears when it works', async () => {
  await withSim({ login: { password: 'old' } }, async (sim) => {
    const p = platform();
    const dev = createDevice({ id: 'x', ip: '127.0.0.1', port: sim.port, protocol: 'klap', model: 'P115', type: 'SMART.TAPOPLUG', owner: md5Upper(ME.email) }, { accounts: [ME] });
    dev.ready = true;
    dev.energyCapable = false;
    const seen = [];
    p.handlers.set('x', { setReachable: (v) => seen.push(v), update() {} });
    await p.poll(dev);
    await p.poll(dev);
    assert.equal(p.lines.length, 1);
    assert.match(p.lines[0], /^warn P115 127\.0\.0\.1: it belongs to your account but refuses its password/);
    assert.deepEqual(p.scheduled, [['x', 600_000], ['x', 600_000]]);
    assert.deepEqual(seen, [false]);
    sim.auth = require('../lib/transport/klap').authHash(2, ME.email, ME.password);
    await p.poll(dev);
    assert.match(p.lines[1], /reachable again/);
    assert.deepEqual(seen, [false, true]);
    await p.poll(dev);
    assert.equal(p.lines.length, 2);
  });
});
