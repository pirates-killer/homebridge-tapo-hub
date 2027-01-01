'use strict';
// For the what-if tests: the real platform, accessories and logins with simulated devices, without Homebridge. Polls happen
// when the test says so, so an odd moment can be chosen exactly.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const hap = require('@homebridge/hap-nodejs');
const { TapoSim } = require('./tapo-sim');
const { TapoHubPlatform } = require('../../platform');

const ME = { email: 'me@example.com', password: 'pw' };
const NO_RESPONSE = 'No Response';

class Home {
  /** @param {object} config the plugin's settings; `cached`: accessories from before a restart */
  constructor(config = {}, { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapohub-whatif-')), cached = [] } = {}) {
    this.dir = dir;
    this.config = config;
    this.lines = [];
    this.removed = [];
    this.sims = new Map();
    const say = (level) => (m) => {this.lines.push(`${level}: ${m}`);};
    const api = {
      hap, on() {}, user: { storagePath: () => dir }, updatePlatformAccessories() {},
      registerPlatformAccessories() {}, unregisterPlatformAccessories: (_, __, list) => {this.removed.push(...list.map((a) => a.displayName));},
      platformAccessory: function make(name, uuid) {return Object.assign(new hap.Accessory(name, uuid), { context: {} });},
    };
    this.p = new TapoHubPlatform({ info: say('info'), warn: say('warn'), error: say('error'), debug: say('debug') }, { accounts: [ME], ...config }, api);
    this.p.schedule = () => {}; // the test polls
    this.p.requestRediscovery = () => {};
    for (const a of cached) {this.p.configureAccessory(a);}
  }

  /** Adds a simulated device and lets it be found. */
  async add(options) {
    const sim = await new TapoSim({ ...ME, ...options }).start();
    this.find(sim);
    await this.poll(sim);
    return sim;
  }

  find(sim) {
    this.sims.set(sim, this.p.upsertDevice({
      id: sim.state.device_id, ip: sim.host, port: sim.port, protocol: 'klap', family: 'tapo', model: sim.state.model, type: sim.state.type, mac: sim.state.mac.replace(/-/g, ':'),
    }));
    const dev = this.sims.get(sim);
    if (dev?.transport) {dev.transport.timeoutMs = 600;}
  }

  /** `times` polls; of a hub with its list, of a plug with its power. */
  async poll(sim, times = 1) {
    const dev = this.sims.get(sim);
    for (let i = 0; i < times; i++) {
      dev.lastChildren = 0;
      await this.p.poll(dev);
    }
  }

  /** Stops polling timers of hubs, and the simulators. */
  async close({ keep = false } = {}) {
    this.p.stop();
    if (!keep) {await Promise.all([...this.sims.keys()].map((s) => (s.server.listening ? s.stop() : null)));}
  }

  /** A restart of Homebridge: the same accessories from its cache, and the devices found again. */
  async restart(config = this.config) {
    await this.close({ keep: true });
    const cached = [...this.p.cached.values()].map((a) => Object.assign(hap.Accessory.deserialize(hap.Accessory.serialize(a)), { context: JSON.parse(JSON.stringify(a.context)) }));
    const next = new Home(config, { dir: this.dir, cached });
    for (const a of next.p.cached.values()) {require('../../lib/waiting').hold(hap, a, { graceMs: 0 });}
    for (const sim of this.sims.keys()) {next.find(sim);}
    return next;
  }

  accessory(name) {
    const a = [...this.p.cached.values()].find((x) => x.displayName === name);
    if (!a) {throw new Error(`no accessory "${name}" (there are ${[...this.p.cached.values()].map((x) => x.displayName).join(', ')})`);}
    return a;
  }

  char(name, service, c, subtype) {
    const a = this.accessory(name);
    const s = subtype ? a.getServiceById(hap.Service[service], subtype) : a.getService(hap.Service[service]);
    if (!s) {throw new Error(`"${name}" has no ${service}`);}
    return s.getCharacteristic(hap.Characteristic[c]);
  }

  /** What Home shows, asked the way Home asks. */
  async get(name, service, c, subtype) {
    return this.char(name, service, c, subtype).handleGetRequest().then((v) => v, () => NO_RESPONSE);
  }

  /** A tap or a scene: 'ok', or 'No Response' when one of them was refused. */
  async set(name, service, values, subtype) {
    const all = await Promise.allSettled(Object.entries(values).map(([c, v]) => this.char(name, service, c, subtype).handleSetRequest(v, {})));
    return all.some((r) => r.status === 'rejected') ? NO_RESPONSE : 'ok';
  }

  log(re) {return this.lines.filter((l) => re.test(l));}
}

const sent = (sim, method) => sim.requests.filter((r) => r.method === method || JSON.stringify(r).includes(`"${method}"`));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { Home, ME, NO_RESPONSE, hap, sent, wait };
