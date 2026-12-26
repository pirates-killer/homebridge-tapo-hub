'use strict';
// The device's side of the two logins that aren't KLAP, for TapoSim: TPAP (SPAKE2+ verifier, AES-CCM) and
// the older securePassthrough (RSA + AES-CBC). Written on its own, not with the plugin's code, except for the curve.

const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { p256 } = require('@noble/curves/nist.js');

const { Point } = p256;
const Q = Point.Fn.ORDER;
const M = Point.fromHex('02886e2f97ace46e55ba9dd7242579f2993b64e16ef3dcab95afd497333d8fa12f');
const N = Point.fromHex('03d8bbd6c639c62937b04d997f38c3770719c629d7014d49a24b4f98baa1292b49');
const h = (alg, s) => crypto.createHash(alg).update(s).digest('hex');
const raw = (p) => Buffer.from(p.toBytes(false));
const int = (b) => BigInt('0x' + b.toString('hex'));
const kdf = (k, salt, info, n) => Buffer.from(crypto.hkdfSync('sha256', k, salt, info, n));

class TpapLogin {
  /** @param {object} o { email, password, mac, shadow: undefined | 2 | 3 | 4, pake, hashType, lockAfter }
   *  cameras: { camera: 'md5' | 'sha256' | 'plain' (what it holds), crypt (inside SHA-256-crypt), sulk (refuses the first login after a session) } */
  constructor(o) {
    Object.assign(this, { pake: [2], hashType: 0, lockAfter: Infinity }, o);
    this.failed = 0;
    this.logins = 0;
    this.sessions = new Map();
  }

  secret() {
    if (this.camera) {
      const p = { md5: () => h('md5', this.password), sha256: () => h('sha256', this.password).toUpperCase(), plain: () => this.password }[this.camera]();
      if (!this.crypt) {return p;}
      this.salt = crypto.randomBytes(12).toString('base64').replace(/\+/g, '.');
      return execFileSync('openssl', ['passwd', '-5', '-salt', this.salt, '-stdin'], { input: p }).toString().trim(); // OpenSSL's, not the plugin's
    }
    if (this.shadow === 4) {return this.password;}
    if (this.shadow === 2) {return h('sha1', this.password);}
    if (this.shadow === 3) {return h('sha1', `${h('md5', this.email)}_${this.mac.replace(/-/g, ':').toUpperCase()}`);}
    return `${this.email}/${this.password}`;
  }

  /** POST / → the JSON answer */
  answer({ method, params: p }) {
    if (method !== 'login') {return { error_code: -40210 };}
    if (this.camera && p.sub_method === 'discover') {return { error_code: -40209 };}
    // Third-Party Compatibility on: what a real P110 (1.4.8), L510E, L530E and H100 answer
    if (p.sub_method === 'discover' && this.off) {return { error_code: 0, result: { sub_method: 'discover', tpap_preferred: false } };}
    if (p.sub_method === 'discover') {return { error_code: 0, result: { mac: this.mac, tpap: { pake: this.pake, tls: 0, dac: 0, noc: 0, user_hash_type: this.hashType } } };}
    if (this.failed >= this.lockAfter) {return { error_code: -40404, result: { data: { sec_left: 1800 } } };}
    if (p.sub_method === 'pake_register') {
      const user = this.hashType === 1 ? h('sha256', 'admin').toUpperCase() : h('md5', 'admin');
      if (p.username !== user || p.passcode_type !== 'userpw') {return { error_code: -40401 };}
      const salt = crypto.randomBytes(16), random = crypto.randomBytes(32), iterations = 1000;
      const secret = this.secret();
      const d = crypto.pbkdf2Sync(secret, salt, iterations, 80, 'sha256');
      const w0 = int(d.subarray(0, 40)) % Q, w1 = int(d.subarray(40)) % Q;
      const y = (int(crypto.randomBytes(40)) % (Q - 1n)) + 1n;
      const Y = Point.BASE.multiply(y).add(N.multiply(w0));
      this.open = { w0, L: Point.BASE.multiply(w1), y, Y, context: crypto.createHash('sha256').update('PAKE V1').update(Buffer.from(p.user_random, 'base64')).update(random).digest() };
      return { error_code: 0, result: {
        cipher_suites: 1, encryption: 'aes_128_ccm', iterations, dev_salt: salt.toString('base64'), dev_random: random.toString('base64'), dev_share: raw(Y).toString('base64'),
        ...(this.shadow ? { extra_crypt: { type: 'password_shadow', params: { passwd_id: this.shadow } } } : {}),
        ...(this.crypt ? { extra_crypt: { type: 'password_shadow', params: { passwd_id: 5, passwd_prefix: `$5$${this.salt}$` } } } : {}),
      } };
    }
    if (p.sub_method === 'pake_share' && this.open) {
      const { w0, L, y, Y, context } = this.open;
      this.open = null;
      const X = Point.fromHex(Buffer.from(p.user_share, 'base64').toString('hex'));
      const T = X.subtract(M.multiply(w0));
      const w = Buffer.alloc(32);
      Buffer.from(w0.toString(16).padStart(64, '0'), 'hex').copy(w);
      const tt = crypto.createHash('sha256');
      for (const part of [context, Buffer.alloc(0), Buffer.alloc(0), raw(M), raw(N), raw(X), raw(Y), raw(T.multiply(y)), raw(L.multiply(y)), w]) {
        const n = Buffer.alloc(8);
        n.writeUInt32LE(part.length);
        tt.update(n).update(part);
      }
      const main = tt.digest();
      const conf = kdf(main, '', 'ConfirmationKeys', 64);
      const want = crypto.createHmac('sha256', conf.subarray(0, 32)).update(raw(Y)).digest('base64');
      const sulking = this.sulk && this.logins > 0 && !this.sulked;
      this.sulked = sulking;
      if (p.user_confirm !== want || sulking) {
        this.failed++;
        return { error_code: -40401 };
      }
      const shared = kdf(main, '', 'SharedKey', 32);
      const stok = crypto.randomBytes(16).toString('hex');
      this.sessions.clear();
      this.sessions.set(stok, { key: kdf(shared, 'tp-kdf-salt-aes128-key', 'tp-kdf-info-aes128-key', 16), nonce: kdf(shared, 'tp-kdf-salt-aes128-iv', 'tp-kdf-info-aes128-iv', 12), seq: 77 });
      this.logins++;
      return { error_code: 0, result: { stok, start_seq: 77, expired: 86400, dev_confirm: crypto.createHmac('sha256', conf.subarray(32)).update(raw(X)).digest('base64') } };
    }
    return { error_code: -40210 };
  }

  /** POST /stok=…/ds → { status, body } */
  sealed(stok, body, run) {
    const s = this.sessions.get(stok);
    if (!s) {return { status: 401, body: Buffer.alloc(0) };}
    const seq = body.readUInt32BE(0);
    if (seq !== s.seq) {return { status: 200, body: Buffer.from(JSON.stringify({ error_code: -40404 })) };}
    s.seq++;
    const nonce = Buffer.from(s.nonce);
    nonce.writeUInt32BE(seq, 8);
    const d = crypto.createDecipheriv('aes-128-ccm', s.key, nonce, { authTagLength: 16 });
    d.setAuthTag(body.subarray(-16));
    const out = JSON.stringify(run(JSON.parse(Buffer.concat([d.update(body.subarray(4, -16)), d.final()]))));
    const c = crypto.createCipheriv('aes-128-ccm', s.key, nonce, { authTagLength: 16 });
    return { status: 200, body: Buffer.concat([body.subarray(0, 4), c.update(out), c.final(), c.getAuthTag()]) };
  }
}

class AesLogin {
  /** @param {object} o { email, password, version: 1 | 2, broken } */
  constructor(o) {
    Object.assign(this, { version: 1 }, o);
    this.sessions = new Map();
    this.failed = 0;
    this.logins = 0;
  }

  /** POST /app[?token=] → { status, json, cookie } */
  answer(req, cookie, token, run) {
    if (req.method === 'handshake') {
      if (this.broken) {return { status: 200, json: { error_code: 1003 } };}
      const id = crypto.randomBytes(8).toString('hex');
      const secret = crypto.randomBytes(32);
      this.sessions.set(id, { key: secret.subarray(0, 16), iv: secret.subarray(16) });
      const key = crypto.publicEncrypt({ key: req.params.key, padding: crypto.constants.RSA_PKCS1_PADDING }, secret).toString('base64');
      return { status: 200, json: { error_code: 0, result: { key } }, cookie: `TP_SESSIONID=${id};TIMEOUT=1440` };
    }
    const s = this.sessions.get(String(cookie || '').replace('TP_SESSIONID=', ''));
    if (!s) {return { status: 200, json: { error_code: 9999 } };}
    const d = crypto.createDecipheriv('aes-128-cbc', s.key, s.iv);
    const inner = JSON.parse(Buffer.concat([d.update(Buffer.from(req.params.request, 'base64')), d.final()]));
    let out;
    if (inner.method === 'login_device') {
      const b = (x) => Buffer.from(x).toString('base64');
      const ok = inner.params.username === b(h('sha1', this.email)) && (this.version === 2 ? inner.params.password2 === b(h('sha1', this.password)) : inner.params.password === b(this.password));
      if (ok) {
        this.logins++;
        s.token = crypto.randomBytes(8).toString('hex');
      } else {this.failed++;}
      out = ok ? { error_code: 0, result: { token: s.token } } : { error_code: -1501 };
    } else {
      out = s.token && s.token === token ? run(inner) : { error_code: 9999 };
    }
    const c = crypto.createCipheriv('aes-128-cbc', s.key, s.iv);
    return { status: 200, json: { error_code: 0, result: { response: Buffer.concat([c.update(JSON.stringify(out)), c.final()]).toString('base64') } } };
  }
}

module.exports = { TpapLogin, AesLogin };
