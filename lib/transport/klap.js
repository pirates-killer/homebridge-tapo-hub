'use strict';
// KLAP v1/v2: the local protocol of current Tapo plugs, bulbs and hubs.
// HTTP POST /app/handshake1, /app/handshake2, /app/request?seq=N; AES-128-CBC + SHA-256 signature.
// The account e-mail/password never leave this machine: only hashes derived from them are compared.

const crypto = require('node:crypto');
const { httpPost } = require('./http');

const sha256 = (...b) => crypto.createHash('sha256').update(Buffer.concat(b)).digest();
const sha1 = (b) => crypto.createHash('sha1').update(b).digest();
const md5 = (b) => crypto.createHash('md5').update(b).digest();

/** Auth hash a device stores for an account (v2 = current firmware, v1 = older). */
function authHash(version, email, password) {
  const u = Buffer.from(String(email)), p = Buffer.from(String(password));
  return version === 2 ? sha256(sha1(u), sha1(p)) : md5(Buffer.concat([md5(u), md5(p)]));
}

/** What handshake1's server hash must be for a given auth hash. */
function expectedServerHash(version, localSeed, remoteSeed, auth) {
  return version === 2 ? sha256(localSeed, remoteSeed, auth) : sha256(localSeed, auth);
}

class TapoError extends Error {
  constructor(message, code, extra = {}) {
    super(message);
    this.code = code;
    Object.assign(this, extra);
  }
}

// Error codes after which a fresh handshake fixes things.
const SESSION_ERRORS = new Set([9999, -1101, -1501, 1002, -40401]);

class KlapTransport {
  /**
   * @param {object} o
   * @param {string} o.host
   * @param {number} [o.port]
   * @param {Array<{email:string,password:string}>} o.accounts candidate accounts; the matching one is remembered
   * @param {number} [o.timeoutMs]
   */
  constructor({ host, port = 80, accounts, timeoutMs = 5000 }) {
    this.host = host;
    this.port = port;
    this.accounts = accounts || [];
    this.timeoutMs = timeoutMs;
    this.session = null;
    this.account = null; // index into accounts once known
    this.queue = Promise.resolve();
  }

  setHost(host) {
    if (host && host !== this.host) {
      this.host = host;
      this.session = null;
    }
  }

  url(path) {
    return `http://${this.host}:${this.port}/app/${path}`;
  }

  /**
   * Handshake. Finds the account whose hash the device holds, without ever sending a wrong
   * password: handshake1 lets us check every candidate locally before handshake2.
   */
  async handshake() {
    const localSeed = crypto.randomBytes(16);
    const h1 = await httpPost(this.url('handshake1'), localSeed, { timeoutMs: this.timeoutMs });
    if (h1.status !== 200 || h1.body.length < 48) {
      throw new TapoError(`handshake1 failed (HTTP ${h1.status})`, 'HANDSHAKE');
    }
    const cookie = (h1.setCookie || '').split(';')[0];
    const remoteSeed = h1.body.subarray(0, 16);
    const serverHash = h1.body.subarray(16, 48);

    const order = this.account !== null ? [this.account, ...this.accounts.keys()] : [...this.accounts.keys()];
    let match = null;
    for (const i of order) {
      const a = this.accounts[i];
      if (!a) {continue;}
      for (const v of [2, 1]) {
        const auth = authHash(v, a.email, a.password);
        if (expectedServerHash(v, localSeed, remoteSeed, auth).equals(serverHash)) {
          match = { index: i, version: v, auth };
          break;
        }
      }
      if (match) {break;}
    }
    if (!match) {
      // Unbound/factory devices use well-known credentials.
      for (const [email, password] of [['test@tp-link.net', 'test'], ['kasa@tp-link.net', 'kasaSetup']]) {
        for (const v of [2, 1]) {
          const auth = authHash(v, email, password);
          if (expectedServerHash(v, localSeed, remoteSeed, auth).equals(serverHash)) {
            match = { index: -1, version: v, auth };
          }
        }
      }
    }
    if (!match) {
      throw new TapoError('none of the TP-Link accounts matches this device (add the account that owns it)', 'NO_ACCOUNT');
    }
    const { version, auth } = match;
    const payload = version === 2 ? sha256(remoteSeed, localSeed, auth) : sha256(remoteSeed, auth);
    const h2 = await httpPost(this.url('handshake2'), payload, { cookie, timeoutMs: this.timeoutMs });
    if (h2.status !== 200) {
      throw new TapoError(`handshake2 failed (HTTP ${h2.status})`, 'HANDSHAKE');
    }
    const lh = Buffer.concat([localSeed, remoteSeed, auth]);
    const ivFull = sha256(Buffer.from('iv'), lh);
    this.account = match.index;
    this.session = {
      cookie,
      version,
      key: sha256(Buffer.from('lsk'), lh).subarray(0, 16),
      iv: ivFull.subarray(0, 12),
      seq: ivFull.readInt32BE(28),
      sig: sha256(Buffer.from('ldk'), lh).subarray(0, 28),
      at: Date.now(),
    };
    return this.session;
  }

  /** Sends one request; requests to a device are serialised (sequence numbers). */
  send(request, opts) {
    const run = () => this._send(request, opts);
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  async _send(request, { timeoutMs } = {}, retried = false) {
    if (!this.session || Date.now() - this.session.at > 20 * 3600e3) {
      await this.handshake();
    }
    const s = this.session;
    s.seq = (s.seq + 1) | 0;
    const seqBuf = Buffer.alloc(4);
    seqBuf.writeInt32BE(s.seq);
    const iv = Buffer.concat([s.iv, seqBuf]);
    const c = crypto.createCipheriv('aes-128-cbc', s.key, iv);
    const ct = Buffer.concat([c.update(JSON.stringify(request)), c.final()]);
    const body = Buffer.concat([sha256(s.sig, seqBuf, ct), ct]);
    let res;
    try {
      res = await httpPost(this.url(`request?seq=${s.seq}`), body, { cookie: s.cookie, timeoutMs: timeoutMs || this.timeoutMs });
    } catch (err) {
      this.session = null;
      throw err;
    }
    if (res.status !== 200) {
      // 403: the device dropped our session (another app logged in, reboot, timeout).
      this.session = null;
      if (!retried) {return this._send(request, { timeoutMs }, true);}
      throw new TapoError(`request failed (HTTP ${res.status})`, 'HTTP');
    }
    let json;
    try {
      const d = crypto.createDecipheriv('aes-128-cbc', s.key, iv);
      json = JSON.parse(Buffer.concat([d.update(res.body.subarray(32)), d.final()]).toString());
    } catch (err) {
      this.session = null;
      if (!retried) {return this._send(request, { timeoutMs }, true);}
      throw new TapoError(`could not decrypt the answer: ${err.message}`, 'DECRYPT');
    }
    if (json.error_code !== 0 && SESSION_ERRORS.has(json.error_code) && !retried) {
      this.session = null;
      return this._send(request, { timeoutMs }, true);
    }
    return json;
  }
}

module.exports = { KlapTransport, TapoError, authHash, expectedServerHash };
