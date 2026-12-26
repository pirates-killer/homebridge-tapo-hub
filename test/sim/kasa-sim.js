'use strict';
// A fake Kasa device: the old firmware (XOR on port 9999, no login), or the new one (the same commands
// inside a KLAP login). `sysinfo` is what the real ones report; strips have `children`.

const net = require('node:net');
const dgram = require('node:dgram');
const crypto = require('node:crypto');
const { TapoSim } = require('./tapo-sim');
const { encrypt, decrypt } = require('../../lib/transport/xor');

let serial = 0;

class KasaSim extends TapoSim {
  /** @param {object} o { email, password, host, model, alias, sysinfo, watts, totalWh } */
  constructor(o) {
    super({ ...o, nickname: o.alias, type: o.sysinfo?.mic_type || 'IOT.SMARTPLUGSWITCH' });
    const n = ++serial;
    this.sys = {
      sw_ver: '1.0.10 Build 200109', hw_ver: '1.0', model: `${o.model}(US)`, alias: o.alias || o.model,
      deviceId: crypto.createHash('sha1').update(`kasa${n}`).digest('hex').toUpperCase(), mac: `34:EA:34:5B:00:${String(n).padStart(2, '0')}`,
      mic_type: 'IOT.SMARTPLUGSWITCH', feature: o.watts === undefined ? 'TIM' : 'TIM:ENE', err_code: 0, relay_state: 0, ...o.sysinfo,
    };
    if (this.sys.children) {delete this.sys.relay_state;}
    this.watts = o.watts;
    this.totalWh = o.totalWh || 0;
    this.commands = [];
    this.state = { ...this.state, device_id: this.sys.deviceId, model: o.model, mac: this.sys.mac.replace(/:/g, '-') };
  }

  /** The old firmware. */
  startXor() {
    this.tcp = net.createServer((s) => {
      s.on('error', () => {});
      let buf = Buffer.alloc(0);
      s.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        if (buf.length < 4 || buf.length < 4 + buf.readUInt32BE(0)) {return;}
        const out = encrypt(JSON.stringify(this.answer(JSON.parse(decrypt(buf.subarray(4))))));
        const head = Buffer.alloc(4);
        head.writeUInt32BE(out.length);
        s.end(Buffer.concat([head, out]));
      });
    });
    this.old = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.old.on('message', (m, r) => this.old.send(encrypt(JSON.stringify({ system: { get_sysinfo: this.sys } })), r.port, r.address));
    return new Promise((r) => this.tcp.listen(9999, this.host, () => this.old.bind(9999, this.host, () => r(this))));
  }

  stopXor() {
    this.old.close();
    return new Promise((r) => this.tcp.close(() => r()));
  }

  answer(req) {
    this.commands.push(req);
    const { context, ...services } = req;
    if (!Object.keys(services).some((k) => k === 'system' || k.includes('.') || k === 'emeter')) {return { error_code: -1 };} // Tapo's commands
    const child = context && this.sys.children?.find((c) => c.id === context.child_ids[0]);
    if (context && !child) {return Object.fromEntries(Object.keys(services).map((k) => [k, { err_code: -14, err_msg: 'entry not exist' }]));}
    const out = {};
    for (const [service, commands] of Object.entries(services)) {
      out[service] = {};
      for (const [name, p] of Object.entries(commands)) {out[service][name] = this.run(service, name, p || {}, child);}
      if (Object.values(out[service]).includes(null)) {out[service] = { err_code: -1, err_msg: 'module not support' };}
    }
    return out;
  }

  run(service, name, p, child) {
    const s = this.sys;
    const ok = { err_code: 0 };
    switch (`${service} ${name}`) {
      case 'system get_sysinfo': return JSON.parse(JSON.stringify(s));
      case 'system set_led_off': s.led_off = p.off; return ok;
      case 'system set_relay_state':
        if (child) {child.state = p.state;} else if (s.children) {s.children.forEach((c) => {c.state = p.state;});} else {s.relay_state = p.state;}
        return ok;
      case 'emeter get_realtime':
        if (this.watts === undefined) {return null;}
        return this.oldMeter ? { ...ok, power: this.watts, total: this.totalWh / 1000, voltage: 230, current: 1 } : { ...ok, power_mw: this.watts * 1000, total_wh: this.totalWh, voltage_mv: 230000 };
      case 'smartlife.iot.dimmer set_brightness':
        if (s.brightness === undefined) {return null;}
        s.brightness = p.brightness;
        return ok;
      case 'smartlife.iot.dimmer set_switch_state': s.relay_state = p.state; return ok;
      case 'smartlife.iot.smartbulb.lightingservice transition_light_state':
        return s.light_state && !s.length ? this.light(p) : null;
      case 'smartlife.iot.lightStrip set_light_state': return s.length ? this.light(p) : null;
      default: return null;
    }
  }

  light(p) {
    const { on_off } = p;
    const rest = Object.fromEntries(Object.entries(p).filter(([k]) => !['on_off', 'ignore_default', 'transition_period', 'transition'].includes(k)));
    const ls = this.sys.light_state;
    const now = { ...(ls.on_off ? ls : ls.dft_on_state), ...rest };
    delete now.on_off;
    const on = on_off ?? ls.on_off;
    this.sys.light_state = on ? { on_off: 1, ...now } : { on_off: 0, dft_on_state: now };
    return { ...this.sys.light_state, err_code: 0 };
  }

  async stop() {
    if (this.tcp?.listening) {await this.stopXor();}
    if (this.server) {await super.stop();}
  }
}

module.exports = { KasaSim };
