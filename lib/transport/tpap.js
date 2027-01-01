'use strict';
// TPAP: the login of newer firmware, used while Third-Party Compatibility is off (and by devices that offer
// nothing else, such as robot vacuums). A SPAKE2+ exchange, then every request sealed with AES-128-CCM.
// Follows the Tapo app 3.23 (IoTTpapTransport, Spake2pRegisterResult). Works on real devices: P110, L510E, L530E, H100.
// Cameras have the same login with other password forms: see camera-tpap.js.

const crypto = require('node:crypto');
const { httpPost } = require('./http');
const { TapoError, parseAnswer, LOGIN_CHANGED } = require('./klap');
const { SessionTransport } = require('./session');
const { prover, passwordScalars, hkdf } = require('./spake2p');
const { sha256Crypt } = require('./sha-crypt');

const hash = (alg, s) => crypto.createHash(alg).update(s).digest('hex');
const HINT = 'If the password is right, switch Third-Party Compatibility off and on again in the Tapo app (Me → Third-Party Services)';
const JSON_TYPE = { 'Content-Type': 'application/json', Accept: 'application/json' };
const TAG = 16;
const EXPIRED = new Set([-2203, -40401, -40404, -40421]);
const TOO_MANY = -2101, REFUSED = new Set([-2203, -40401]); // TlaException in the app: attempts limit, credentials illegal

/** What the device wants hashed as the credential (Spake2pRegisterResult.getSpake2pCredentials in the app). */
function credential({ email, password }, extra, mac) {
  if (!extra || !extra.params) {return `${email}/${password}`;}
  const type = String(extra.type || '').toLowerCase();
  const id = Number(extra.params.passwd_id);
  if (type === 'password_shadow' && id === 2) {return hash('sha1', password);}
  if (type === 'password_shadow' && id === 4) {return password;} // H110, firmware 1.5.4
  if (type === 'password_shadow' && id === 5) {return sha256Crypt(password, extra.params.passwd_prefix);}
  if (type === 'password_shadow' && id === 3) {
    const m = String(mac).replace(/[^0-9a-f]/gi, '').toUpperCase().replace(/(..)(?!$)/g, '$1:');
    return hash('sha1', `${hash('md5', email)}_${m}`);
  }
  throw new TapoError(`its login needs a password form Tapo Hub doesn't know (${type || '?'} ${id})`, 'UNSUPPORTED');
}

class TpapTransport extends SessionTransport {
  constructor(o) {
    super(o);
    this.tls = Boolean(o.tls);
  }

  get base() {
    return `${this.tls ? 'https' : 'http'}://${this.host}:${this.port}`;
  }

  async step(params) {
    const res = await httpPost(`${this.base}/`, Buffer.from(JSON.stringify({ method: 'login', params })), { timeoutMs: this.timeoutMs, headers: JSON_TYPE });
    let json;
    try {
      json = parseAnswer(res.body.toString());
    } catch {
      throw new TapoError(`login ${params.sub_method}: HTTP ${res.status}, not an answer`, 'HANDSHAKE');
    }
    if (json.error_code || !json.result) {
      const more = [json.error_info, json.data, json.result, json.result?.data].find((x) => x && Number(x.sec_left) > 0);
      if (more) {
        throw new TapoError(`it has locked its login for ${Math.ceil(more.sec_left / 60)} more minute(s) after wrong passwords`, 'WRONG_LOGIN', { waitS: Number(more.sec_left) });
      }
      if (json.error_code === TOO_MANY) {throw new TapoError(`it has had too many wrong logins, so it is left alone for an hour. ${HINT}`, 'WRONG_LOGIN');}
      const wrong = params.sub_method === 'pake_share' && REFUSED.has(json.error_code);
      throw new TapoError(wrong ? `it belongs to your account but refuses its password. ${HINT}` : `login ${params.sub_method}: device error ${json.error_code}`, wrong ? 'WRONG_LOGIN' : 'HANDSHAKE', { device: json.error_code });
    }
    return json.result;
  }

  /** What the device offers: { pake, user_hash_type }; null when it wants another login. */
  async offer() {
    return (await this.step({ sub_method: 'discover' })).tpap;
  }

  async open(login) {
    const offer = await this.offer();
    if (!offer) {throw new TapoError(LOGIN_CHANGED, 'LOGIN_CHANGED');} // Third-Party Compatibility is on again: KLAP
    const pake = (Array.isArray(offer.pake) ? offer.pake : []).map(Number);
    if (!pake.includes(2) && !pake.includes(5)) { // 0: not in any account yet, 3: shared with you (needs TP-Link's cloud)
      throw new TapoError(`it doesn't accept a password login (${pake.join(', ') || 'none offered'}). ${HINT}`, 'WRONG_LOGIN');
    }
    return this.prove(offer, (extra) => credential(login, extra, this.mac));
  }

  /** The exchange itself. `secret`: the password in the form the device asks for (its extra_crypt). */
  async prove(offer, secret) {
    const random = crypto.randomBytes(32);
    const r = await this.step({
      sub_method: 'pake_register', username: Number(offer.user_hash_type) === 1 ? hash('sha256', 'admin').toUpperCase() : hash('md5', 'admin'),
      user_random: random.toString('base64'), cipher_suites: [1], encryption: ['aes_128_ccm'], passcode_type: 'userpw',
    });
    if (Number([].concat(r.cipher_suites)[0]) !== 1 || String([].concat(r.encryption)[0]) !== 'aes_128_ccm') {throw new TapoError('its login uses a cipher Tapo Hub doesn\'t know', 'UNSUPPORTED');}
    const b64 = (s) => Buffer.from(String(s || ''), 'base64');
    const iterations = Number(r.iterations);
    if (!(iterations >= 1 && iterations <= 1_000_000)) {throw new TapoError('odd login parameters', 'HANDSHAKE');}
    const p = prover({
      ...await passwordScalars(secret(r.extra_crypt), b64(r.dev_salt), iterations),
      deviceShare: b64(r.dev_share),
      context: crypto.createHash('sha256').update(Buffer.concat([Buffer.from('PAKE V1'), random, b64(r.dev_random)])).digest(),
    });
    const s = await this.step({ sub_method: 'pake_share', user_share: p.share.toString('base64'), user_confirm: p.confirm.toString('base64') });
    const confirm = b64(s.dev_confirm);
    if (confirm.length !== p.expected.length || !crypto.timingSafeEqual(confirm, p.expected)) {
      throw new TapoError('something that doesn\'t know the password answered instead of the device', 'HANDSHAKE');
    }
    const seq = Number(s.start_seq);
    // the token goes into the address as it is: encoded, cameras don't know it any more (-40421)
    if (!/^[\x21-\x7e]+$/.test(s.stok || '') || /[/?#]/.test(s.stok) || !Number.isInteger(seq)) {throw new TapoError('the login gave no session', 'HANDSHAKE');}
    return {
      stok: String(s.stok), seq, until: Date.now() + (Number(s.expired) || 3600) * 1000,
      key: hkdf(p.key, 'tp-kdf-info-aes128-key', 16, 'tp-kdf-salt-aes128-key'),
      nonce: hkdf(p.key, 'tp-kdf-info-aes128-iv', 12, 'tp-kdf-salt-aes128-iv'),
    };
  }

  async talk(request, timeoutMs, once) {
    const s = this.session;
    if (Date.now() >= s.until) {throw new TapoError('session over', 'EXPIRED');}
    const seq = Buffer.alloc(4);
    seq.writeUInt32BE(s.seq >>> 0);
    const nonce = Buffer.concat([s.nonce.subarray(0, 8), seq]);
    s.seq++;
    const c = crypto.createCipheriv('aes-128-ccm', s.key, nonce, { authTagLength: TAG });
    const sealed = Buffer.concat([seq, c.update(JSON.stringify(request)), c.final(), c.getAuthTag()]);
    const res = await httpPost(`${this.base}/stok=${s.stok}/ds`, sealed, { timeoutMs, once, headers: { 'Content-Type': 'application/octet-stream' } });
    if (res.status === 401 || res.status === 403) {throw new TapoError('session over', 'EXPIRED');}
    if (res.status !== 200) {throw new TapoError(`request failed (HTTP ${res.status})`, 'HTTP');}
    if (res.body[0] === 0x7b) { // in the clear: only errors come that way
      const code = Number(parseAnswer(res.body.toString()).error_code);
      throw new TapoError(`device error ${code}`, EXPIRED.has(code) ? 'EXPIRED' : code || 'HTTP');
    }
    if (res.body.length < 4 + TAG || !res.body.subarray(0, 4).equals(seq)) {throw new TapoError('an answer out of order', 'EXPIRED', { maybeDone: true });}
    try {
      const d = crypto.createDecipheriv('aes-128-ccm', s.key, nonce, { authTagLength: TAG });
      d.setAuthTag(res.body.subarray(-TAG));
      return parseAnswer(Buffer.concat([d.update(res.body.subarray(4, -TAG)), d.final()]).toString());
    } catch (err) {
      throw new TapoError(`could not read the answer: ${err.message}`, 'DECRYPT');
    }
  }
}

module.exports = { TpapTransport, credential, hash };
