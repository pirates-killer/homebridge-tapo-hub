'use strict';
// Tapo doorbells call out on the home network when somebody presses the button: a broadcast on UDP 20005, from the
// doorbell itself, or from its hub. Known from Home Assistant's Tapo Control and ioBroker.tapo; what is in it isn't read.

const dgram = require('node:dgram');

const PORT = 20005;
const ONE_PRESS_MS = 3000; // it is sent several times

class RingListener {
  constructor({ log, port = PORT }) {
    Object.assign(this, { log, port });
    this.bells = new Map(); // key → { ip: () => address, ring }
    this.last = new Map();
  }

  /** `ip` is a function: addresses change. */
  add(key, ip, ring) {
    this.bells.set(key, { ip, ring });
    this.open();
  }

  open() {
    if (this.socket || this.failed) {return;}
    this.socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.socket.on('error', (err) => {
      this.failed = true;
      this.log.warn(`The doorbell button can't be heard: UDP port ${this.port} is not free (${err.message}).`);
      this.stop();
    });
    this.socket.on('message', (_, from) => this.heard(from.address));
    this.socket.bind(this.port);
    this.socket.unref();
  }

  heard(address) {
    const now = Date.now();
    for (const [key, bell] of this.bells) {
      if (bell.ip() !== address || now - (this.last.get(key) || 0) < ONE_PRESS_MS) {continue;}
      this.last.set(key, now);
      bell.ring();
    }
  }

  stop() {
    if (!this.socket) {return;}
    try {this.socket.close();} catch {}
    this.socket = null;
  }
}

module.exports = { RingListener };
