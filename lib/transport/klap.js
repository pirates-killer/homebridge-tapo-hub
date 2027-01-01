'use strict';
// KLAP v1/v2: the local protocol of current Tapo plugs, bulbs and hubs.
// HTTP POST /app/handshake1, /app/handshake2, /app/request?seq=N; AES-128-CBC + SHA-256 signature.
// The account e-mail/password never leave this machine: only hashes derived from them are compared.

const crypto = require('node:crypto');
const { httpPost } = require('./http');

const sha256 = (...b) => crypto.createHash('sha256').update(Buffer.concat(b)).digest();
const sha1 = (b) => crypto.createHash('sha1').update(b).digest();
const md5 = (b) => crypto.createHash('md5').update(b).digest();

const LOGIN_CHANGED = 'it wants another login than before, which happens when Third-Party Compatibility is switched in the Tapo app';

/** Auth hash a device stores for an account (v2 = current firmware, v1 = older). */
function authHash(version, email, password) {
  const u = Buffer.from(String(email)), p = Buffer.from(String(password));
  return version === 2 ? sha256(sha1(u), sha1(p)) : md5(Buffer.concat([md5(u), md5(p)]));
}

/** What handshake1's server hash must be for a given auth hash. */
function expectedServerHash(version, localSeed, remoteSeed, auth) {
  return version === 2 ? sha256(localSeed, remoteSeed, auth) : sha256(localSeed, auth);
}

/**
 * Ways an e-mail address may have been typed when the account was made. Devices compare it letter by
 * letter, while the Tapo app shows it in lower case: phones like to start it with a capital.
 */
function emailForms(email) {
  const typed = String(email).trim(), low = typed.toLowerCase();
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const [user, domain = ''] = low.split('@');
  return [...new Set([typed, low, cap(low), `${cap(user)}@${cap(domain)}`, `${cap(user)}@${domain.split('.').map(cap).join('.')}`])];
}

/**
 * Logins a device may hold, the likely ones first: { index, email, password }, index = the account, or
 * -1 for a device without an account. All are compared on this side (see handshake), so a long list
 * costs no failed logins. Other passwords than the one typed are the ones TP-Link's own app uses.
 */
function* logins(accounts, mac) {
  for (const [index, a] of accounts.entries()) {if (a) {yield { index, email: String(a.email), password: String(a.password) };}}
  for (const [index, a] of accounts.entries()) {
    if (!a) {continue;}
    for (const email of emailForms(a.email)) {
      yield { index, email, password: String(a.password) };
      yield { index, email, password: 'kasaSetup' }; // Kasa devices that never got the real password
      if (mac) {yield { index, email, password: md5(`${md5(email).toString('hex')}_${mac}`).toString('hex') };}
    }
  }
  // not added to any account
  for (const [email, password] of [['test@tp-link.net', 'test'], ['kasa@tp-link.net', 'kasaSetup'], ['', '']]) {yield { index: -1, email, password };}
}

/**
 * The JSON of an answer. Meters that also count power sent back (seen on a P410M with solar panels) write
 * things like {"energy_mwh":/.0*./-}: such a value becomes null instead of losing the whole answer.
 */
function parseAnswer(text) {
  try {
    return JSON.parse(text);
  } catch {
    const fixed = text.replace(/("\w+"\s*:)(?!\s*(?:["{[]|(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)\s*[,}\]]))[^,}\]]*/g, '$1null');
    try {
      return JSON.parse(fixed);
    } catch {
      throw new TapoError('it is not JSON', 'DECRYPT'); // JSON.parse's own message quotes the answer: names, places
    }
  }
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

// Some firmware answers with a bare "<html>…200 OK…</html>" page, often without even an HTTP status line
// (which Node reports as HPE_…): for a moment after a command, or always when it wants no local login.
const badHttp = (err) => String(err.code).startsWith('HPE_');
const REFUSED = 'it refuses the local login. Switch Third-Party Compatibility off in the Tapo app (Me → Third-Party Services): newer firmware then offers the newer login. If that doesn\'t help, switch it on again and look for a firmware update';
const BUSY_MS = 500;

class KlapTransport {
  /**
   * @param {object} o
   * @param {string} o.host
   * @param {number} [o.port]
   * @param {Array<{email:string,password:string}>} o.accounts candidate accounts; the matching one is remembered
   * @param {number} [o.timeoutMs]
   * @param {string} [o.mac] as in the device's discovery answer, with colons
   */
  constructor({ host, port = 80, accounts, timeoutMs = 5000, mac = '', tls = false }) {
    this.host = host;
    this.port = port;
    this.accounts = accounts || [];
    this.timeoutMs = timeoutMs;
    this.mac = mac;
    this.tls = Boolean(tls); // robot vacuums: the same login, inside HTTPS
    this.session = null;
    this.account = null; // index into accounts once known
    this.login = null; // the login that worked
    this.queue = Promise.resolve();
  }

  setHost(host, port = this.port) {
    if (host && (host !== this.host || port !== this.port)) {
      this.host = host;
      this.port = port;
      this.session = null;
    }
  }

  url(path) {
    return `${this.tls ? 'https' : 'http'}://${this.host}:${this.port}/app/${path}`;
  }

  /**
   * Handshake. Finds the account whose hash the device holds, without ever sending a wrong
   * password: handshake1 lets us check every candidate locally before handshake2.
   */
  async handshake() {
    const localSeed = crypto.randomBytes(16);
    let h1;
    try {
      h1 = await httpPost(this.url('handshake1'), localSeed, { timeoutMs: this.timeoutMs });
    } catch (err) {
      throw badHttp(err) ? new TapoError(REFUSED, 'REFUSED') : err;
    }
    if (h1.status === 403) {throw new TapoError(LOGIN_CHANGED, 'LOGIN_CHANGED');} // Third-Party Compatibility is off now
    if (h1.status !== 200) {
      throw new TapoError(`handshake1 failed (HTTP ${h1.status})`, 'HANDSHAKE');
    }
    if (h1.body.length !== 48) {throw new TapoError(REFUSED, 'REFUSED');} // the page is 49 bytes
    const cookie = (h1.setCookie || '').split(';')[0];
    const remoteSeed = h1.body.subarray(0, 16);
    const serverHash = h1.body.subarray(16, 48);

    const find = (candidates) => {
      for (const login of candidates) {
        for (const version of [2, 1]) {
          const auth = authHash(version, login.email, login.password);
          if (expectedServerHash(version, localSeed, remoteSeed, auth).equals(serverHash)) {return { login, version, auth };}
        }
      }
      return null;
    };
    const match = (this.login && find([this.login])) || find(logins(this.accounts, this.mac));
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
    this.login = match.login;
    this.account = match.login.index;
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

  /**
   * A session the device has dropped is opened again: it did nothing then. When the answer to a command gets lost it may have
   * been done, so that is asked again only without `once`.
   */
  async _send(request, { timeoutMs, once = false } = {}, retried = false) {
    if (!this.session || Date.now() - this.session.at > 20 * 3600e3 || this.session.seq >= 0x7fffffff) { // … or its numbers are used up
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
      res = await httpPost(this.url(`request?seq=${s.seq}`), body, { cookie: s.cookie, timeoutMs: timeoutMs || this.timeoutMs, once });
    } catch (err) {
      this.session = null;
      if (!badHttp(err)) {throw err;}
      if (!retried && !once) {return this.again(request, timeoutMs);}
      throw new TapoError('it sent a web page instead of an answer', 'NOT_KLAP');
    }
    if (res.status === 200 && (res.body.length < 48 || res.body.length % 16)) {
      this.session = null;
      if (!retried && !once) {return this.again(request, timeoutMs);}
      throw new TapoError('it sent a web page instead of an answer', 'NOT_KLAP');
    }
    if (res.status !== 200) {
      // 403: the device dropped our session (another app logged in, reboot, timeout).
      this.session = null;
      if (!retried) {return this._send(request, { timeoutMs, once }, true);}
      throw new TapoError(`request failed (HTTP ${res.status})`, 'HTTP');
    }
    let json;
    try {
      const d = crypto.createDecipheriv('aes-128-cbc', s.key, iv);
      json = parseAnswer(Buffer.concat([d.update(res.body.subarray(32)), d.final()]).toString());
    } catch (err) {
      this.session = null;
      if (!retried && !once) {return this._send(request, { timeoutMs }, true);}
      throw new TapoError(`could not decrypt the answer: ${err.message}`, 'DECRYPT');
    }
    if (json.error_code !== 0 && SESSION_ERRORS.has(json.error_code) && !retried) {
      this.session = null;
      return this._send(request, { timeoutMs, once }, true);
    }
    return json;
  }

  /** Once more, after giving a busy device a moment. Only for requests that set a value or read one: twice is safe there. */
  async again(request, timeoutMs) {
    await new Promise((r) => setTimeout(r, BUSY_MS));
    return this._send(request, { timeoutMs }, true);
  }
}

module.exports = { LOGIN_CHANGED, KlapTransport, TapoError, authHash, expectedServerHash, emailForms, parseAnswer };
