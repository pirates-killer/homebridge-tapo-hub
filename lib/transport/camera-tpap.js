'use strict';
// TPAP as cameras, doorbells and the camera hubs speak it. The exchange is the one in tpap.js; different are:
// - what is on offer stands in the discovery answer; many refuse to be asked again in the login itself;
// - the password goes in as a hash, and models differ in which. Reported so far: MD5 (C510W, C120, C220), SHA-256
//   inside SHA-256-crypt (C200), the password itself inside SHA-256-crypt (C120 after an update).
// A wrong form counts as a wrong password, and cameras lock their login after some. So: two forms at most, the
// likely one first, and the one that worked is remembered.

const { TpapTransport, credential, hash } = require('./tpap');
const { TapoError } = require('./klap');

const FORMS = {
  md5: (password) => hash('md5', password),
  sha256: (password) => hash('sha256', password).toUpperCase(),
  plain: (password) => password,
};
const REFUSED = -40401;
// with that switch off, cameras hold a token of TP-Link's cloud instead of the password (tapo-v4-protocol#3)
const ADVICE = 'it refuses the password of the TP-Link account that owns it. Check that password in the plugin settings, and in the Tapo app of the owner: Me → Third-Party Services → Third-Party Compatibility has to be on. If it is, switch it off and on again, open the live view once at home and restart the camera. It is tried again in an hour';
const AGAIN_MS = 2000; // a C200 (1.4.6) refuses the right password for a moment after a session has ended

class CameraTpap extends TpapTransport {
  constructor(o) {
    super({ ...o, port: o.port || 443, tls: true });
    this.asked = { pake: o.pake || [2], user_hash_type: o.userHash || 0 };
    this.form = o.form || null; // the one that worked
    this.againMs = o.againMs ?? AGAIN_MS;
  }

  async offer() {
    return this.asked;
  }

  async prove(offer, _secret, password = this.login().password) {
    let forms = this.form ? [this.form, this.form] : null;
    for (let i = 0; ; i++) {
      if (i && this.form) {await new Promise((r) => setTimeout(r, this.againMs));}
      let form;
      try {
        const session = await super.prove(offer, (extra) => {
          const crypt = Number(extra?.params?.passwd_id) === 5;
          forms = forms || (crypt ? ['sha256', 'plain'] : ['md5', 'sha256']);
          form = forms[i];
          const secret = FORMS[form](password);
          return extra ? credential({ password: secret }, extra, this.mac) : secret;
        });
        this.form = form;
        return session;
      } catch (err) {
        // -40210, -40211: this firmware doesn't know the login
        if ([-40210, -40211].includes(err.device)) {throw new TapoError(err.message, 'OTHER_LOGIN');}
        if (err.device !== REFUSED || err.code !== 'WRONG_LOGIN') {throw err;}
        if (i + 1 >= (forms || []).length) {throw new TapoError(ADVICE, 'WRONG_LOGIN');}
      }
    }
  }
}

module.exports = { CameraTpap };
