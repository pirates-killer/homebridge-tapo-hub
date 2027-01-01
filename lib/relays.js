'use strict';
// Devices with several relays in one box: the S112 module (two switches, or one roller shutter),
// power strips (P300, P304M, P306, P316M…) and wall switches with several buttons. The box itself
// has no on/off; each relay is a "child" with its own id, read with get_child_device_list and
// switched through control_child. Every relay becomes its own accessory.

const { RelayAccessory, BlindAccessory } = require('../accessories/relay');
const { PlugAccessory } = require('../accessories/plug');
const { BulbAccessory } = require('../accessories/bulb');
const { FanAccessory } = require('../accessories/fan');
const { moment } = require('./device');
const { sanitize, changes } = require('./relay-log');
const { version } = require('../package.json');

/**
 * Models known to hold several relays; others are recognised by not having an on/off of their own. The S110E
 * has one relay, and is asked too: a device that lists no relays is a normal switch.
 */
const RELAY_MODELS = /^(S112|S110E|P300M?|P304M?|P306|P316M?|P210M?|P400M?|EP40M|TP25|PW25|TPB65|L73\d|TLB43)\b/i;

const METERED = new Set(['plug', 'switch']);

function mayHaveRelays(rec, info) {
  return typeof info.device_on !== 'boolean' || RELAY_MODELS.test(rec.model || info.model || '');
}

/** What a relay becomes in HomeKit: 'blind', 'light', 'fan', 'plug' (socket), 'switch', or null (nothing to control). */
function relayKind(child) {
  const cat = String(child.category || '');
  if (/\.sub-motor$/.test(cat)) {return 'blind';}
  if (typeof child.device_on !== 'boolean') {return null;}
  if (/^light\.sub-bulb|\.sub-(dimmer|bulb)$/.test(cat)) {return 'light';} // both lamps of an L730; KS240
  if (/\.sub-fan$/.test(cat)) {return 'fan';}
  return /powerstrip/.test(cat) ? 'plug' : 'switch';
}

/**
 * The relays that are in use, in the order they sit in the box. An S112 can list its two switches
 * and its motor together; `active_status` says which ones count in the chosen work mode. A relay set
 * to "wireless switch" only reports its wall button, the Tapo app can't switch it either.
 */
function usedRelays(children, info = {}) {
  const hasMotor = children.some((c) => relayKind(c) === 'blind');
  const used = children.filter((c) => {
    if (c.active_status !== undefined && c.active_status !== null) {return c.active_status === 'active';}
    const mode = c.device_mode || info.device_mode;
    if (!hasMotor || !mode) {return true;}
    return (relayKind(c) === 'blind') === (mode === 'motor');
  }).filter((c) => c.sub_device_mode !== 'wireless_switch');
  const pos = (c) => Number(c.position) || 0;
  return used.sort((a, b) => pos(a) - pos(b));
}

/** A name for each relay: the one from the Tapo app, with a number when there is none or it is used twice. */
function relayNames(relays, boxName) {
  const count = new Map();
  for (const r of relays) {count.set(r.nickname, (count.get(r.nickname) || 0) + 1);}
  return new Map(relays.map((r, i) => {
    const own = String(r.nickname || '').trim();
    const name = own && count.get(r.nickname) === 1 ? own
      : relays.length === 1 ? own || boxName : `${own || boxName} ${Number(r.position) || i + 1}`;
    return [r.device_id, name];
  }));
}

/** One relay, with the same methods as a plug so the accessories (HomeKit and Matter) can use it. */
class Relay {
  constructor(box, child, kind) {
    this.parent = box;
    this.id = child.device_id;
    this.kind = kind;
    this.info = { ...child };
    this.rec = { ...box.rec, id: child.device_id, model: child.model || box.rec.model };
    this.energyCapable = undefined;
    this.lastEnergy = 0;
    this.on = undefined; // as last read from the device
  }

  get ip() {
    return this.parent.ip;
  }

  get accountIndex() {
    return this.parent.accountIndex;
  }

  setInfo(params) {
    return this.call('set_device_info', params);
  }

  async call(method, params) {
    await this.parent.childCall(this.id, [{ method, params }]);
    this.wroteAt = moment();
    return {};
  }

  /** Watts and Wh. Models differ in which of the three they answer; the most precise one wins. */
  async getEnergy() {
    const r = await this.parent.childCall(this.id, [{ method: 'get_energy_usage' }, { method: 'get_current_power' }, { method: 'get_emeter_data' }], { partial: true });
    const [usage, power, meter] = r.map((x) => (x.error_code === 0 ? x.result || {} : {}));
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const mw = num(meter.power_mw) ?? num(usage.current_power);
    const out = { watts: mw !== null ? mw / 1000 : num(power.current_power), todayWh: num(usage.today_energy), monthWh: num(usage.month_energy) };
    this.energyAnswers = r;
    return out;
  }
}

const SURE_MS = 60_000;
const SURE_TIMES = 5;

/** Counts answers that say the same. `sure`: often enough, and for long enough, to remove an accessory for it. */
function seenAgain(before, layout, sureMs = SURE_MS, now = Date.now()) {
  const same = before && before.layout === layout ? before : { layout, since: now, times: 0 };
  const times = same.times + 1;
  return { ...same, times, sure: times >= SURE_TIMES && now - same.since >= sureMs };
}

class RelayBox {
  constructor(platform, dev) {
    this.platform = platform;
    this.dev = dev;
    this.log = platform.log;
    this.relays = new Map(); // child id -> Relay
    this.layout = null; // which relays are in use, as text
    this.pending = null; // a different layout: { layout, since, times }
    this.steady = null; // the same for the layout in use, before anything is removed
    this.cleaned = false;
    this.logOn = platform.relayLog;
    this.sureMs = platform.config?._testSureMs;
    this.seen = new Map(); // child id -> last reading, for the relay log
    platform.relayBoxes = (platform.relayBoxes || 0) + 1;
    this.tag = `${dev.rec.model} #${platform.relayBoxes}`; // for the relay log: which one, without its name
    if (this.logOn) {dev.trace = (t) => this.trace(t);}
  }

  get name() {
    return this.platform.label(this.dev);
  }

  note(text) {
    if (this.logOn) {this.log.info(`[relay log] ${this.tag} ${text}`);}
  }

  number(id) {
    const child = this.seen.get(id) || this.relays.get(id)?.info;
    return child ? `relay ${Number(child.position) || '?'}` : 'relay ?';
  }

  trace({ childId, requests, form, error, answer }) {
    const what = requests.map((r) => r.method + (r.params ? ` ${JSON.stringify(sanitize(r.params))}` : '')).join(' + ');
    // readings repeat every few seconds: only the first one and errors are worth a line
    const key = `${childId}|${requests[0].method}|${form}|${error ? error.message : 'ok'}`;
    const reading = requests.every((r) => r.method.startsWith('get_'));
    this.traced = this.traced || new Set();
    if (reading && this.traced.has(key)) {return;}
    this.traced.add(key);
    this.note(`${this.number(childId)}: ${what} (${form}) → ${error ? `error ${error.code}: ${sanitize(error.message)}` : `ok${reading ? ` ${JSON.stringify(sanitize(answer))}` : ''}`}`);
  }

  /** First reading. False when this turns out to be a normal device after all. */
  async setup(info) {
    if (this.logOn && !this.introduced) {
      this.introduced = true;
      this.note(`(plugin ${version}): these lines help us support this device; they hold no names, addresses or ids.`);
      this.note(`device: ${JSON.stringify(sanitize(info))}`);
      const parts = await this.dev.request('component_nego').catch((err) => ({ error: err.message }));
      this.note(`features: ${(parts.component_list || []).map((c) => `${c.id} ${c.ver_code}`).join(', ') || sanitize(parts.error || 'none')}`);
    }
    let children;
    try {
      children = await this.dev.getChildren();
    } catch (err) {
      if (this.listError !== err.message) {
        this.listError = err.message;
        this.note(`could not list its relays: ${sanitize(err.message)} (${err.code})`);
      }
      // the device says it doesn't know this: a normal plug. Anything else (network) is tried again.
      if (typeof err.code === 'number' && typeof info.device_on === 'boolean') {return false;}
      throw err;
    }
    if (!children.length && typeof info.device_on === 'boolean') {return false;}
    await this.apply(children);
    return true;
  }

  async poll() {
    const asked = moment();
    await this.apply(await this.dev.getChildren(), asked);
    await this.readEnergy();
  }

  get moving() {
    return [...this.relays.values()].some((r) => this.platform.handlers.get(r.id)?.moving);
  }

  /** `asked`: when the list was asked for. A relay that was switched since then is not what the list says. */
  async apply(children, asked = Infinity) {
    if (!children.length) {throw new Error('the device lists no relays');}
    for (const c of children) {
      const diff = this.logOn && changes(this.seen.get(c.device_id), c);
      const first = !this.seen.has(c.device_id);
      this.seen.set(c.device_id, c);
      if (diff) {this.note(`${this.number(c.device_id)} ${first ? 'reports' : 'changed'}: ${JSON.stringify(diff)}`);}
    }
    const used = usedRelays(children, this.dev.info || {});
    const layout = JSON.stringify(used.map((c) => [c.device_id, relayKind(c)]));
    if (this.layout === null) {
      await this.build(used, layout);
    } else if (layout !== this.layout) {
      // the work mode was changed in the Tapo app. Wait until that is sure: removing an accessory
      // costs its room and automations, so a few odd answers must not do that.
      this.pending = seenAgain(this.pending, layout, this.sureMs);
      if (this.pending.sure) {
        this.log.info(`${this.name}: the relays are used differently now, changing the accessories.`);
        await this.build(used, layout);
      }
    } else {
      this.pending = null;
      if (!this.cleaned && children.complete !== false) {
        this.steady = seenAgain(this.steady, layout, this.sureMs);
        if (this.steady.sure) {this.cleanUp();}
      }
    }
    for (const c of used) {
      const relay = this.relays.get(c.device_id);
      if (!relay || relay.kind !== relayKind(c) || relay.wroteAt > asked) {continue;}
      // switched here or on the wall: its power is worth a look now, not in 30 s
      if (relay.on !== c.device_on) {relay.lastEnergy = 0;}
      relay.on = c.device_on;
      this.platform.explain(relay, c);
      Object.assign(relay.info, c);
      const h = this.platform.handlers.get(c.device_id);
      if (h) {
        h.setReachable(true);
        h.update(c);
      }
      const mp = this.platform.matterPlugs.get(c.device_id);
      if (mp) {
        mp.setReachable(true);
        mp.update(c);
      }
    }
  }

  /** Accessories for the relays in use. Ones that already exist keep their place in Home. */
  async build(used, layout) {
    const p = this.platform;
    const names = relayNames(used, this.name);
    // first everything that asks the device, so a network problem can't leave this half done
    const made = new Map();
    for (const c of used) {
      const kind = relayKind(c);
      if (!kind || p.overrides.get(c.device_id)?.hidden || this.relays.get(c.device_id)?.kind === kind) {continue;}
      const relay = new Relay(this.dev, c, kind);
      made.set(c.device_id, relay);
      if (METERED.has(kind) && p.wantsMatter(relay.id)) {await this.hasEnergy(relay);}
    }
    const next = new Map();
    this.dev.childHandlers = [];
    for (const c of used) {
      const kind = relayKind(c);
      const o = p.overrides.get(c.device_id) || {};
      if (o.hidden) {continue;}
      const name = o.name || names.get(c.device_id);
      if (!kind) {
        this.log.info(`${name} (${c.category || c.model}) is not supported yet.`);
        continue;
      }
      const old = this.relays.get(c.device_id);
      if (old && old.kind === kind) {
        next.set(c.device_id, old);
        const h = p.handlers.get(c.device_id);
        if (h) {this.dev.childHandlers.push(h);}
        continue;
      }
      const relay = made.get(c.device_id);
      next.set(c.device_id, relay);
      const serial = `${this.dev.rec.mac || this.dev.id}-${Number(c.position) || next.size}`;
      if (METERED.has(kind) && p.wantsMatter(relay.id) && relay.energyCapable) {
        const ok = await p.setupMatterPlug(relay, c, { name, hkId: relay.id, serial });
        if (ok && !o.keepHomeKit) {
          p.handlers.delete(relay.id);
          p.unregister(p.uuid(relay.id), 'is now in Apple Home through Matter: removed its HomeKit copy');
          continue;
        }
      }
      const { Categories } = p.api.hap;
      const [Type, category, service] = {
        blind: [BlindAccessory, Categories.WINDOW_COVERING, 'WindowCovering'],
        plug: [PlugAccessory, Categories.OUTLET, 'Outlet'],
        switch: [RelayAccessory, Categories.SWITCH, 'Switch'],
        light: [BulbAccessory, Categories.LIGHTBULB, 'Lightbulb'],
        fan: [FanAccessory, Categories.FAN, 'Fanv2'],
      }[kind];
      const accessory = p.accessoryFor(relay.id, name, category, this.dev.id);
      accessory.category = category;
      const { Service } = p.api.hap;
      // the same relay in another work mode: only one of these at a time
      for (const other of ['WindowCovering', 'Outlet', 'Switch', 'Lightbulb', 'Fanv2']) {
        const s = other !== service && accessory.getService(Service[other]);
        if (s) {accessory.removeService(s);}
      }
      const h = new Type(p, accessory, relay, c);
      h.setInfo({ model: relay.rec.model, serial, firmware: c.fw_ver });
      p.handlers.set(relay.id, h);
      this.dev.childHandlers.push(h);
    }
    for (const id of this.relays.keys()) {if (!next.has(id)) {p.handlers.delete(id);}}
    this.relays = next;
    this.layout = layout;
    this.pending = null;
    this.steady = null;
    this.cleaned = false;
    const kinds = [...next.values()].map((r) => ({ blind: 'roller shutter', plug: 'socket', switch: 'switch', light: 'light', fan: 'fan' })[r.kind]);
    this.log.info(`${this.name} (${this.dev.rec.model}): ${kinds.length ? kinds.join(' + ') : 'no relay to show'} in Apple Home.`);
  }

  /** Whether a relay measures power. Only a clear answer counts: a network problem is thrown. */
  async hasEnergy(relay) {
    try {
      const e = await relay.getEnergy();
      relay.energyCapable = e.watts !== null || e.todayWh !== null;
    } catch (err) {
      if (typeof err.code !== 'number') {throw err;}
      relay.energyCapable = false;
    }
    return relay.energyCapable;
  }

  /** Power: every 10 s for relays that show it in Apple Home (Matter), every 30 s for a socket's "In Use". */
  async readEnergy() {
    const p = this.platform;
    for (const relay of this.relays.values()) {
      const mp = p.matterPlugs.get(relay.id);
      const h = p.handlers.get(relay.id);
      if (!METERED.has(relay.kind) || relay.energyCapable === false || !(mp || h?.updateEnergy)) {continue;}
      if (Date.now() - relay.lastEnergy < (mp ? 9_500 : 29_500)) {continue;}
      relay.lastEnergy = Date.now();
      try {
        const e = await relay.getEnergy();
        if (e.watts === null && e.todayWh === null) {
          if (relay.energyCapable === undefined) {relay.energyCapable = false;}
          continue;
        }
        relay.energyCapable = true;
        if (h?.updateEnergy) {h.updateEnergy(e);}
        if (mp) {mp.updateEnergy(e);}
      } catch (err) {
        if (relay.energyCapable === undefined && typeof err.code === 'number') {relay.energyCapable = false;}
        this.log.debug(`${this.name}: power reading: ${err.message}`);
      }
    }
  }

  /**
   * Accessories this device no longer needs: the single dead outlet older versions made for the box
   * (or homebridge-kasa-python's), and relays of the other work mode.
   */
  cleanUp() {
    this.cleaned = true;
    const p = this.platform;
    const box = p.uuid(this.dev.info?.device_id || this.dev.id);
    // an L730 worked as one light before: whoever has that one keeps it, next to its two lamps
    if (this.dev.kind !== 'bulb') {p.unregister(box, 'was the whole device: replaced by its relays');}
    for (const [uuid, acc] of [...p.cached]) {
      const id = acc.context.deviceId;
      if (acc.context.parentId !== this.dev.id || p.handlers.has(id)) {continue;}
      p.unregister(uuid, 'is not in use on the device any more: removed from HomeKit');
    }
    p.dropMatter((ctx) => ctx.deviceId === this.dev.id || (ctx.parentId === this.dev.id && !['plug', 'switch'].includes(this.relays.get(ctx.deviceId)?.kind)));
  }
}

module.exports = { seenAgain, RelayBox, Relay, relayKind, usedRelays, relayNames, mayHaveRelays };
