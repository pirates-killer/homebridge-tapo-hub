'use strict';
// Tapo doorbells call out on the home network when somebody presses the button: a broadcast on UDP 20005, from the
// doorbell itself, or from its hub. Known from Home Assistant's Tapo Control and ioBroker.tapo; what is in it isn't read.

const dgram = require('node:dgram');

const PORT = 20005;
const ONE_PRESS_MS = 3000; // it is sent several times
const RETRY_MS = 60_000; // the port is taken: whoever has it may be gone soon

class RingListener {
  constructor({ log, port = PORT, retryMs = RETRY_MS }) {
    Object.assign(this, { log, port, retryMs });
    this.bells = new Map(); // key → { ip: () => address, ring }
    this.last = new Map();
  }

  /** `ip` is a function: addresses change. */
  add(key, ip, ring) {
    this.bells.set(key, { ip, ring });
    this.open();
  }

  open() {
    if (this.socket || this.stopped) {return;}
    this.socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.socket.on('error', (err) => {
      if (!this.failed) {this.log.warn(`The doorbell button can't be heard: UDP port ${this.port} is not free (${err.code}); keeps trying.`);}
      this.failed = true;
      this.close();
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.open(), this.retryMs);
      this.timer.unref();
    });
    this.socket.on('listening', () => {
      if (this.failed) {this.log.info('The doorbell button can be heard again.');}
      this.failed = false;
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
    this.stopped = true;
    clearTimeout(this.timer);
    this.close();
  }

  close() {
    if (!this.socket) {return;}
    try {this.socket.close();} catch {}
    this.socket = null;
  }
}

module.exports = { RingListener };
