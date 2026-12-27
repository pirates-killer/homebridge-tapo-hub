'use strict';
// How to talk to a camera or a camera hub (H200, H500): with the login of the Tapo app (camera-login.js), or on
// newer firmware with TPAP (camera-tpap.js). The discovery answer says which; when that turns out to be
// wrong, or a firmware update has changed it, the other one is used. Every request has to be a multipleRequest.

const { CameraLogin } = require('./camera-login');
const { CameraTpap } = require('./camera-tpap');
const { TapoError } = require('./klap');

const KINDS = { camera: CameraLogin, tpap: CameraTpap };

class CameraTransport {
  /** @param {object} o { host, port, accounts, timeoutMs, mac, owner, protocol: 'camera' | 'tpap', pake, userHash } */
  constructor(o) {
    this.o = { ...o, port: o.port || 443 };
    this.kind = o.protocol === 'tpap' ? 'tpap' : 'camera';
    this.made = {};
  }

  get current() {
    this.made[this.kind] = this.made[this.kind] || new KINDS[this.kind](this.o);
    return this.made[this.kind];
  }

  /** The password form that worked, to start with after a restart (camera-tpap.js). */
  get form() {return this.made.tpap ? this.made.tpap.form : null;}
  get host() {return this.o.host;}
  get port() {return this.o.port;}
  get session() {return this.current.session;}
  get account() {return this.current.account;}
  get accounts() {return this.o.accounts;}
  set accounts(list) {
    this.o.accounts = list;
    for (const t of Object.values(this.made)) {t.accounts = list;}
  }

  setHost(host, port = this.o.port) {
    if (!host) {return;}
    Object.assign(this.o, { host, port });
    for (const t of Object.values(this.made)) {t.setHost(host, port);}
  }

  /** A newer discovery answer. */
  update({ protocol, owner, pake, userHash } = {}) {
    if (owner) {
      this.o.owner = owner;
      for (const t of Object.values(this.made)) {t.owner = owner;}
    }
    Object.assign(this.o, pake ? { pake } : {}, userHash === undefined ? {} : { userHash });
    if (KINDS[protocol] && !this.current.session) {this.kind = protocol;}
  }

  async send(message, opts) {
    try {
      return await this.current.send(message, opts);
    } catch (err) {
      if (err.code !== 'OTHER_LOGIN') {throw err;}
      this.kind = this.kind === 'tpap' ? 'camera' : 'tpap';
      try {
        return await this.current.send(message, opts);
      } catch (again) {
        if (again.code !== 'OTHER_LOGIN') {throw again;}
        throw new TapoError('it accepts neither of the logins of the Tapo app. Switch Third-Party Compatibility off and on again in the Tapo app (Me → Third-Party Services) while the device is online', 'REFUSED');
      }
    }
  }

  /** Several requests at once → their answers in the same order: [{ error_code, result }]. */
  async ask(requests, opts) {
    const r = await this.send({ method: 'multipleRequest', params: { requests } }, opts);
    const list = r.result && r.result.responses;
    if (r.error_code || !Array.isArray(list)) {throw new TapoError(`${requests[0].method}: device error ${r.error_code}`, r.error_code || -1);}
    return requests.map((q, i) => ({ error_code: 0, ...(list[i] || { error_code: -1 }) }));
  }

  async request(method, params = {}, opts) {
    const [a] = await this.ask([{ method, params }], opts);
    if (a.error_code) {throw new TapoError(`${method}: device error ${a.error_code}`, a.error_code);}
    return a.result || {};
  }
}

module.exports = { CameraTransport };
