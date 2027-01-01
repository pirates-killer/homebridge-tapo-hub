'use strict';
// The login of Tapo cameras, which the camera hubs (H200, H500) share: HTTPS, a nonce from each side, then
// AES with a counter. The device shows first that it knows the password, so every account can be compared
// here, and a wrong password is never sent. Its certificate is of its own making (see http.js).

const crypto = require('node:crypto');
const { httpPost } = require('./http');
const { TapoError, emailForms, parseAnswer } = require('./klap');
const { SessionTransport } = require('./session');

const hex = (alg, ...parts) => crypto.createHash(alg).update(parts.join('')).digest('hex').toUpperCase();
const NONCE = -40413, BLOCKED = -40404, OTHER = -40211; // OTHER: the firmware has moved on to TPAP (camera-tpap.js)
const EXPIRED = new Set([-40401, -40413]);

class CameraLogin extends SessionTransport {
  async post(path, text, headers = {}, timeoutMs = this.timeoutMs, once = false) {
    const base = `https://${this.host}:${this.port}`;
    const res = await httpPost(`${base}${path}`, Buffer.from(text), { timeoutMs, once, headers: {
      'Content-Type': 'application/json; charset=UTF-8', requestByApp: 'true', Accept: 'application/json', 'User-Agent': 'Tapo CameraClient Android', Referer: base, ...headers,
    } });
    if (res.status === 401 || res.status === 500) {throw new TapoError('session over', 'EXPIRED');} // 500: somebody else signed in from here
    if (res.status !== 200) {throw new TapoError(`request failed (HTTP ${res.status})`, 'HTTP');}
    try {
      return JSON.parse(res.body.toString());
    } catch {
      throw new TapoError('it sent something else than an answer', 'HTTP');
    }
  }

  async login1(username) {
    const cnonce = crypto.randomBytes(8).toString('hex').toUpperCase();
    const r = await this.post('/', JSON.stringify({ method: 'login', params: { cnonce, encrypt_type: '3', username } }));
    const data = (r.result && r.result.data) || r.data || {};
    if (r.error_code === BLOCKED || data.code === BLOCKED) {
      throw new TapoError(`it has locked its login${data.sec_left > 0 ? ` for ${Math.ceil(data.sec_left / 60)} more minute(s)` : ''} after wrong passwords`, 'WRONG_LOGIN');
    }
    if (r.error_code === OTHER) {throw new TapoError(`login: device error ${OTHER}`, 'OTHER_LOGIN');}
    return r.error_code === NONCE && data.nonce && data.device_confirm ? { username, cnonce, nonce: data.nonce, proof: data.device_confirm } : null;
  }

  async handshake() {
    let offer = await this.login1('admin');
    for (const a of offer ? [] : this.accounts) {
      for (const email of emailForms(a.email)) {offer = offer || await this.login1(email);}
    }
    if (!offer) {throw new TapoError('it doesn\'t accept the login of the Tapo app. Switch Third-Party Compatibility on in the Tapo app (Me → Third-Party Services); if it is on already, switch it off and on again while the device is online', 'REFUSED');}
    const { username, cnonce, nonce, proof } = offer;
    for (const [index, a] of this.accounts.entries()) {
      for (const pwd of [hex('sha256', a.password), hex('md5', a.password)]) {
        const mix = hex('sha256', cnonce, pwd, nonce);
        if (proof !== mix + nonce + cnonce) {continue;}
        const r = await this.post('/', JSON.stringify({ method: 'login', params: { cnonce, encrypt_type: '3', digest_passwd: hex('sha256', pwd, cnonce, nonce) + cnonce + nonce, username } }));
        if (r.error_code || !r.result?.stok) {throw new TapoError(`login: device error ${r.error_code}`, r.error_code === OTHER ? 'OTHER_LOGIN' : 'HANDSHAKE');}
        const part = (name) => crypto.createHash('sha256').update(name + cnonce + nonce + mix).digest().subarray(0, 16);
        this.session = { stok: r.result.stok, seq: Number(r.result.start_seq), key: part('lsk'), iv: part('ivb'), tag: hex('sha256', pwd, cnonce) };
        this.account = index;
        return;
      }
    }
    throw new TapoError('none of the TP-Link accounts matches this device (add the account that owns it, and check its password)', 'NO_ACCOUNT');
  }

  async talk(request, timeoutMs, once) {
    const s = this.session;
    const c = crypto.createCipheriv('aes-128-cbc', s.key, s.iv);
    const text = JSON.stringify({ method: 'securePassthrough', params: { request: Buffer.concat([c.update(JSON.stringify(request)), c.final()]).toString('base64') } });
    const seq = s.seq++;
    const r = await this.post(`/stok=${encodeURIComponent(s.stok)}/ds`, text, { Seq: String(seq), Tapo_tag: hex('sha256', s.tag, text, seq) }, timeoutMs, once);
    if (r.error_code) {throw new TapoError(`device error ${r.error_code}`, EXPIRED.has(r.error_code) ? 'EXPIRED' : r.error_code);}
    if (typeof r.result?.response !== 'string') {return r;}
    try {
      const d = crypto.createDecipheriv('aes-128-cbc', s.key, s.iv);
      return parseAnswer(Buffer.concat([d.update(Buffer.from(r.result.response, 'base64')), d.final()]).toString());
    } catch (err) {
      throw new TapoError(`could not read the answer: ${err.message}`, 'DECRYPT');
    }
  }
}

module.exports = { CameraLogin };
