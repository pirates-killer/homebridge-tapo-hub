'use strict';
// Settings of a device from the Tapo app as switches, only for devices where they were ticked: light effects,
// a valve's child lock and boost, a vacuum's "empty the bin" and "where are you"; and the keys of infrared remotes (H110).

const { BaseAccessory } = require('./base');
const { labelButton } = require('./sensors');
const { isKasa, b64 } = require('../lib/device');

const READ_MS = 30_000; // settings, not states: they rarely change

const INSIDE = 'set:'; // marks our switches inside the accessory of the device, which can have a switch of its own

/**
 * One or more switches, inside the accessory of the device (`host`: its handler) or as an accessory of their own.
 * `source` gives them:
 *   list(info) → [{ id, name }], read(info) → { id: true/false }, set(id, on), momentary (go back to off by themselves)
 */
class SwitchesAccessory extends BaseAccessory {
  constructor(platform, accessory, device, source, host = null) {
    super(platform, accessory, device);
    this.source = source;
    this.prefix = host ? INSIDE : '';
    if (host && host.svc) {host.svc.setPrimaryService(true);} // the device itself is what its tile is about
    this.setReachable(true);
    // from the last time, until the device has said which ones it has: a tap has to reach it, or be refused
    for (const svc of this.switches()) {this.wire(svc);}
  }

  wire(svc) {
    const id = String(svc.subtype || '').slice(this.prefix.length);
    svc.getCharacteristic(this.hap.Characteristic.On)
      .onGet(() => this.value(this.source.momentary ? false : this.state[id]))
      .onSet((v) => this.change(svc, id, Boolean(v)));
  }

  /** Takes our switches out of the accessory of a device. */
  static clear(hap, accessory) {
    const ours = accessory.services.filter((s) => s.UUID === hap.Service.Switch.UUID && String(s.subtype || '').startsWith(INSIDE));
    for (const svc of ours) {accessory.removeService(svc);}
    return ours.length > 0;
  }

  /** false: not due yet, so the device was not asked. */
  async refresh(info, now = Date.now()) {
    if (this.readAt && now - this.readAt < READ_MS) {return false;}
    this.readAt = now;
    if (!this.known) {
      this.known = await this.source.list(info);
      this.show(this.known);
    }
    if (this.source.read) {
      const states = await this.source.read(info);
      if (this.source.renamed && this.source.renamed(this.known)) {this.show(this.known = await this.source.list(info));}
      this.take(states);
    }
    return true;
  }

  take(states) {
    Object.assign(this.state, states);
    for (const svc of this.switches()) {
      const on = this.state[svc.subtype.slice(this.prefix.length)];
      if (on !== undefined) {svc.updateCharacteristic(this.hap.Characteristic.On, Boolean(on));}
    }
  }

  switches() {
    return this.accessory.services.filter((s) => s.UUID === this.hap.Service.Switch.UUID && (!this.prefix || String(s.subtype || '').startsWith(this.prefix)));
  }

  show(list) {
    const { Service } = this.hap;
    for (const svc of this.switches()) {if (!list.some((x) => this.prefix + x.id === svc.subtype)) {this.accessory.removeService(svc);}}
    for (const { id, name } of list) {
      const svc = this.service(Service.Switch, name, this.prefix + id);
      if (this.prefix || list.length > 1) {this.label(svc, id, name);}
      this.wire(svc);
    }
  }

  /** The name from the Tapo app, also when it changes there. A name that was given in Home stays. */
  label(svc, id, name) {
    const { Characteristic } = this.hap;
    const ours = this.accessory.context.labels || (this.accessory.context.labels = {});
    const now = labelButton(svc, Characteristic, name);
    if (now !== name && now === ours[id]) {svc.getCharacteristic(Characteristic.ConfiguredName).updateValue(name);}
    if (!ours[id] || now === ours[id]) {ours[id] = name;}
  }

  async change(svc, id, on) {
    const { momentary } = this.source;
    if (momentary && !on) {return;}
    try {
      const states = await this.source.set(id, on);
      if (!momentary) {this.take(states || { [id]: on });}
    } catch (err) {
      this.log.warn(`[${this.name}] could not switch: ${err.message}`);
      throw this.commFailure();
    }
    if (momentary) {setTimeout(() => svc.updateCharacteristic(this.hap.Characteristic.On, false), 1000).unref();}
  }
}

/** The status light of a plug, switch or hub, for accessories/status-lights.js. "Night mode" counts as on, and comes back when it was set before. */
function statusLight(device) {
  if (isKasa(device.rec)) {
    return {
      read: (info) => ({ led: !info.raw?.led_off }),
      set: async (_, on) => {await device.command({ system: { set_led_off: { off: on ? 0 : 1 } } });},
    };
  }
  if (device.hasLogs === false) { // H200, H500: like a camera
    return {
      read: async () => ({ led: (await device.request('getLedStatus', { led: { name: ['config'] } })).led?.config?.enabled === 'on' }),
      set: async (_, on) => {await device.request('setLedStatus', { led: { config: { enabled: on ? 'on' : 'off' } } });},
    };
  }
  let last = null;
  let rule = 'always';
  const get = async () => {
    last = await device.request('get_led_info');
    if (last.led_rule && last.led_rule !== 'never') {rule = last.led_rule;}
    return last;
  };
  return {
    read: async () => ({ led: (await get()).led_rule !== 'never' }),
    set: async (_, on) => {await device.request('set_led_info', { ...(last || await get()), led_rule: on ? rule : 'never' });},
  };
}

/**
 * Bulbs have two effects of their own: Party and Relax, or what they were renamed to in the Tapo app. An L530 sends no name for
 * them until then, others do. Strips keep the effect last chosen in the Tapo app (Sunset, Aurora …): on = that one again.
 * `wanted`(id): which of them get a switch.
 */
function lightEffects(device, wanted = () => true) {
  let strip = null;
  // without an effect chosen yet the name is something like "station"
  const stripName = () => (strip && strip.id && strip.name) || 'Effect';
  return {
    renamed: (known) => Boolean(strip && known.length) && known[0].name !== stripName(),
    list: async (info) => {
      if (info.lighting_effect) {
        strip = strip || await device.request('get_lighting_effect');
        return [{ id: 'effect', name: stripName(), chosen: Boolean(strip.id) }].filter((e) => wanted(e.id));
      }
      const { rule_list: rules = [] } = await device.request('get_dynamic_light_effect_rules', { start_index: 0 });
      return rules.map((r, i) => ({ id: String(r.id), name: b64(r.scene_name) || ['Party', 'Relax'][i] || `Effect ${i + 1}` })).filter((e) => wanted(e.id));
    },
    read: async (info) => {
      if (info.lighting_effect) {
        strip = await device.request('get_lighting_effect');
        return { effect: Boolean(strip.enable) };
      }
      const current = info.dynamic_light_effect_enable ? String(info.dynamic_light_effect_id) : null;
      return { L1: current === 'L1', L2: current === 'L2' };
    },
    set: async (id, on) => {
      if (id === 'effect') {
        strip = await device.request('get_lighting_effect');
        if (!on && !strip.enable) {return { effect: false };} // not on: "off" would change what the strip shows now
        if (on && !strip.id) {throw new Error('no effect to start: choose one in the Tapo app once');}
        await device.request('set_lighting_effect', { ...strip, enable: on ? 1 : 0 });
        return { effect: on };
      }
      if (!on) {
        // "Relax off" is not "Party off": a scene can switch one on and the other off. And it does nothing to a lamp without either.
        const info = await device.request('get_device_info');
        if (!info.dynamic_light_effect_enable || String(info.dynamic_light_effect_id) !== id) {return { [id]: false };}
      }
      await device.request('set_dynamic_light_effect_rule_enable', on ? { enable: true, id } : { enable: false });
      return { L1: false, L2: false, [id]: on };
    },
  };
}

const BOOST_S = 30 * 60;

/** A radiator valve's child lock, and for the KE110 its boost (heats for a while, then goes back by itself). */
function valveSwitches(relay, wanted) {
  const call = (method, params) => relay.call(method, params);
  const list = [];
  if (wanted.childLock) {list.push({ id: 'lock', name: 'Child Lock' });}
  if (wanted.boost) {list.push({ id: 'boost', name: 'Boost' });}
  return {
    list: () => list,
    states: (child) => ({
      ...(typeof child.child_protection === 'boolean' ? { lock: child.child_protection } : {}),
      boost: (child.trv_states || []).includes('boost'),
    }),
    set: async (id, on) => {
      if (id === 'lock') {await call('set_child_protection', { enable: on });}
      else {await call('set_boost_info', on ? { enable: true, boost_time: relay.info.default_boost_time || BOOST_S } : { enable: false });}
    },
  };
}

/** What a robot vacuum can do besides cleaning. */
function vacuumButtons(device, wanted) {
  const list = [];
  if (wanted.emptyBin) {list.push({ id: 'bin', name: 'Empty Bin' });}
  if (wanted.findMe) {list.push({ id: 'find', name: 'Locate' });}
  return {
    momentary: true,
    list: () => list,
    set: (id) => (id === 'bin' ? device.request('setSwitchDustCollection', { switch_dust_collection: true }, { once: true }) : device.request('playSelectAudio', { audio_type: 'seek_me' }, { once: true })),
  };
}

/** The keys of an infrared remote: [{ id: name to send, name: what to call it }]. Learned keys have a made-up name and a short label. */
function remoteKeys(child) {
  return (child.key_list || []).map((k) => {
    const label = Buffer.from(String(k.display_name || ''), 'base64').toString().split('\0')[0].replace(/�/g, '').trim();
    return { id: String(k.name), name: Number(k.id) < 0 ? label || `Key ${k.order || ''}`.trim() : String(k.name) };
  });
}

/** An infrared remote on an H110 → a switch for each key that was ticked. The hub sends the code, it can't know what the TV did. */
function infraredRemote(hub, child, wanted) {
  return {
    momentary: true,
    list: () => remoteKeys(child).filter((k) => wanted.includes(k.id)),
    set: (id) => hub.childCall(child.device_id, [{ method: 'sendIrCmdById', params: { name: id } }], { once: true }), // "power" sent twice switches the TV off again
  };
}

module.exports = { SwitchesAccessory, statusLight, lightEffects, valveSwitches, vacuumButtons, infraredRemote, remoteKeys };
