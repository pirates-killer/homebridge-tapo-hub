'use strict';
// Shared by the logins that show the device an account (TPAP, AES): one request at a time, and care with
// wrong passwords. With KLAP every account can be compared on this side first; these two only find out by
// trying, and a device locks its local login after a few refusals. So: only the account that owns the
// device is used, and a refused login is not tried again for an hour (not even by the settings page).

const crypto = require('node:crypto');
const { TapoError, emailForms } = require('./klap');

const RETRY_MS = 60 * 60_000;
const refused = new Map(); // device + account → { until, message }

const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

class SessionTransport {
  constructor({ host, port = 80, accounts, timeoutMs = 5000, mac = '', owner = null }) {
    Object.assign(this, { host, port, accounts: accounts || [], timeoutMs, mac, owner });
    this.session = null;
    this.account = null;
    this.queue = Promise.resolve();
  }

  setHost(host, port = this.port) {
    if (host && (host !== this.host || port !== this.port)) {
      this.host = host;
      this.port = port;
      this.session = null;
    }
  }

  /** The login to use: { index, email, password }. */
  login() {
    for (const [index, a] of this.accounts.entries()) {
      if (!a) {continue;}
      const email = this.owner ? emailForms(a.email).find((e) => md5(e).toUpperCase() === this.owner) : this.accounts.length === 1 && String(a.email).trim();
      if (email) {return { index, email, password: String(a.password) };}
    }
    throw new TapoError('none of the TP-Link accounts matches this device (add the account that owns it)', 'NO_ACCOUNT');
  }

  key({ email, password }) {
    return crypto.createHash('sha256').update(JSON.stringify([this.mac || this.host, email, password])).digest('hex');
  }

  async handshake() {
    const login = this.login();
    const known = refused.get(this.key(login));
    if (known && known.until > Date.now()) {throw new TapoError(known.message, 'WRONG_LOGIN');}
    try {
      this.session = await this.open(login);
    } catch (err) {
      if (err.code === 'WRONG_LOGIN') {refused.set(this.key(login), { until: Date.now() + Math.max(RETRY_MS, (err.waitS || 0) * 1000), message: err.message });}
      throw err;
    }
    this.account = login.index;
  }

  send(request, opts) {
    const run = () => this.exchange(request, opts);
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  /** One request; a session the device has ended (EXPIRED) is opened again once. */
  async exchange(request, { timeoutMs = this.timeoutMs, once = false } = {}) {
    for (let last = false; ; last = true) {
      if (!this.session) {await this.handshake();}
      try {
        return await this.talk(request, timeoutMs, once);
      } catch (err) {
        this.session = null;
        if (err.code !== 'EXPIRED' || last || (once && err.maybeDone)) {throw err;}
      }
    }
  }
}

module.exports = { SessionTransport, refused };
