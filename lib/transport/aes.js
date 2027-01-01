'use strict';
// "securePassthrough": the login of older Tapo firmware (before KLAP), and of some in between. A key wrapped
// with RSA, then the account once, then requests with a token. The account is sent encrypted, as hashes
// (firmware with login version 2) or as the password itself (older).

const crypto = require('node:crypto');
const { httpPost } = require('./http');
const { TapoError, parseAnswer } = require('./klap');
const { SessionTransport } = require('./session');

const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');
const b64 = (s) => Buffer.from(s).toString('base64');
const EXPIRED = new Set([9999, 1002, -1101, -40401]);
const WRONG = -1501;

/** RSA with PKCS#1 v1.5 padding, taken off by hand: Node refuses this old padding on some versions. */
function unwrap(privateKey, data) {
  const m = crypto.privateDecrypt({ key: privateKey, padding: crypto.constants.RSA_NO_PADDING }, data);
  const end = m.indexOf(0, 2);
  if (m[0] !== 0 || m[1] !== 2 || end < 10 || m.length - end - 1 !== 32) {throw new TapoError('the device sent an unusable key', 'HANDSHAKE');}
  return m.subarray(end + 1);
}

class AesTransport extends SessionTransport {
  constructor(o) {
    super(o);
    this.loginVersion = o.loginVersion || 1;
  }

  async post(query, body, cookie, timeoutMs = this.timeoutMs, once = false) {
    const res = await httpPost(`http://${this.host}:${this.port}/app${query}`, Buffer.from(JSON.stringify(body)), { cookie, timeoutMs, once, headers: { 'Content-Type': 'application/json', requestByApp: 'true', Accept: 'application/json' } });
    if (res.status === 403 || res.status === 401) {throw new TapoError('session over', 'EXPIRED');}
    if (res.status !== 200) {throw new TapoError(`request failed (HTTP ${res.status})`, 'HTTP');}
    try {
      return { json: parseAnswer(res.body.toString()), cookie: (res.setCookie || '').split(';')[0] || cookie };
    } catch {
      throw new TapoError('it sent a web page instead of an answer', 'NOT_KLAP');
    }
  }

  async sealed(s, query, request, timeoutMs, once) {
    const c = crypto.createCipheriv('aes-128-cbc', s.key, s.iv);
    const inner = Buffer.concat([c.update(JSON.stringify(request)), c.final()]).toString('base64');
    const { json } = await this.post(query, { method: 'securePassthrough', params: { request: inner } }, s.cookie, timeoutMs, once);
    if (json.error_code) {throw new TapoError(`device error ${json.error_code}`, EXPIRED.has(json.error_code) ? 'EXPIRED' : json.error_code);}
    try {
      const d = crypto.createDecipheriv('aes-128-cbc', s.key, s.iv);
      return parseAnswer(Buffer.concat([d.update(Buffer.from(json.result.response, 'base64')), d.final()]).toString());
    } catch (err) {
      throw new TapoError(`could not read the answer: ${err.message}`, 'DECRYPT');
    }
  }

  async open({ email, password }) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 1024, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
    const { json, cookie } = await this.post('', { method: 'handshake', params: { key: publicKey }, requestTimeMils: Date.now() });
    if (json.error_code || !json.result?.key) {
      // 1003: firmware between two methods (HS200 1.4.0): it only takes the newer one, TPAP, and offers that with Third-Party Compatibility off
      throw new TapoError(json.error_code === 1003 ? 'its firmware refuses this login. Switch Third-Party Compatibility off in the Tapo app (Me → Third-Party Services): Tapo Hub then uses the newer login' : `handshake: device error ${json.error_code}`, json.error_code === 1003 ? 'REFUSED' : 'HANDSHAKE');
    }
    const secret = unwrap(privateKey, Buffer.from(json.result.key, 'base64'));
    const s = { key: secret.subarray(0, 16), iv: secret.subarray(16), cookie };
    const params = this.loginVersion === 2 ? { username: b64(sha1(email)), password2: b64(sha1(password)) } : { username: b64(sha1(email)), password: b64(password) };
    const r = await this.sealed(s, '', { method: 'login_device', params, requestTimeMils: Date.now() });
    if (r.error_code === WRONG) {
      throw new TapoError('it belongs to your account but refuses its password. Check the password; after a password change, remove the device in the Tapo app and add it again', 'WRONG_LOGIN');
    }
    if (r.error_code || !r.result?.token) {throw new TapoError(`login: device error ${r.error_code}`, 'HANDSHAKE');}
    return { ...s, token: r.result.token };
  }

  async talk(request, timeoutMs, once) {
    const json = await this.sealed(this.session, `?token=${encodeURIComponent(this.session.token)}`, { requestTimeMils: Date.now(), ...request }, timeoutMs, once);
    if (EXPIRED.has(json.error_code)) {throw new TapoError('session over', 'EXPIRED');}
    return json;
  }
}

module.exports = { AesTransport };
