'use strict';
// Legacy Kasa protocol (older Kasa plugs/bulbs such as the KL130): JSON with an autokey XOR,
// TCP port 9999 (4-byte length prefix) or UDP 9999 (no prefix). No login.

const net = require('node:net');

function encrypt(text) {
  const plain = Buffer.from(text);
  const out = Buffer.alloc(plain.length);
  let key = 171;
  for (let i = 0; i < plain.length; i++) {
    key ^= plain[i];
    out[i] = key;
  }
  return out;
}

function decrypt(buf) {
  const out = Buffer.alloc(buf.length);
  let key = 171;
  for (let i = 0; i < buf.length; i++) {
    out[i] = key ^ buf[i];
    key = buf[i];
  }
  return out.toString();
}

class XorTransport {
  constructor({ host, port = 9999, timeoutMs = 5000 }) {
    this.host = host;
    this.port = port;
    this.timeoutMs = timeoutMs;
    this.queue = Promise.resolve();
  }

  setHost(host) {
    if (host) {this.host = host;}
  }

  send(request, opts) {
    const run = () => this._send(request, opts);
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  _send(request, { timeoutMs } = {}) {
    return new Promise((resolve, reject) => {
      const payload = encrypt(JSON.stringify(request));
      const head = Buffer.alloc(4);
      head.writeUInt32BE(payload.length);
      const sock = net.connect({ host: this.host, port: this.port });
      let buf = Buffer.alloc(0);
      const done = (err, val) => {
        sock.destroy();
        clearTimeout(timer);
        if (err) {reject(err);} else {resolve(val);}
      };
      const timer = setTimeout(() => {
        const err = new Error(`no answer within ${timeoutMs || this.timeoutMs} ms`);
        err.code = 'ETIMEDOUT';
        done(err);
      }, timeoutMs || this.timeoutMs);
      sock.on('connect', () => sock.write(Buffer.concat([head, payload])));
      sock.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        if (buf.length >= 4 && buf.length >= 4 + buf.readUInt32BE(0)) {
          try {
            done(null, JSON.parse(decrypt(buf.subarray(4, 4 + buf.readUInt32BE(0)))));
          } catch {
            done(Object.assign(new Error('its answer can\'t be read'), { code: 'DECRYPT' })); // without quoting it
          }
        }
      });
      sock.on('error', (err) => done(err));
    });
  }
}

module.exports = { XorTransport, encrypt, decrypt };
