'use strict';
// The small lights on plugs, switches and hubs: one switch in Home for all of them. One per device would be a lot of tiles for
// something people want dark everywhere at once, and inside a plug that is in Matter, Home gives it the name of the plug.

const { BaseAccessory } = require('./base');

const ID = 'tapo-hub:status-lights';
const NAME = 'Status Lights';
const READ_MS = 30_000; // a setting, not a state: it rarely changes

/** One device's light. The platform treats it like the other extras of a device: refresh, setReachable, remove. */
class Member {
  constructor(all, device, source) {
    Object.assign(this, { all, device, source, on: undefined, reachable: true, readAt: 0 });
  }

  get known() {return this.reachable && this.on !== undefined;}

  async refresh(info, now = Date.now()) {
    if (now - this.readAt < READ_MS) {return false;}
    this.readAt = now;
    const { on } = this;
    const { led } = await this.source.read(info);
    if (this.on !== on) {return true;} // switched while it was being read
    this.on = led;
    this.all.show();
    return true;
  }

  async set(on) {
    await this.source.set('led', on);
    this.on = on;
    this.readAt = Date.now();
  }

  setReachable(ok) {
    if (ok === this.reachable) {return;}
    this.reachable = ok;
    if (ok) {this.readAt = 0;} // it may have been changed meanwhile
    this.all.show();
  }

  remove() {this.all.remove(this.device.id);}
}

class StatusLights {
  constructor(platform) {
    this.platform = platform;
    this.members = new Map(); // device id -> Member
  }

  /** At the start: the tile from last time answers at once, or goes when nothing is ticked any more. */
  start(ticked) {
    const uuid = this.platform.uuid(ID);
    if (!ticked) {
      this.platform.unregister(uuid, 'has no devices ticked in the settings: removed from HomeKit');
    } else if (this.platform.cached.has(uuid)) {
      this.tile();
    }
  }

  add(device, source) {
    const m = new Member(this, device, source);
    this.members.set(device.id, m);
    return m;
  }

  remove(id) {
    if (this.members.delete(id)) {this.show();}
  }

  get known() {return [...this.members.values()].filter((m) => m.known);}
  get on() {return this.known.some((m) => m.on);}

  tile() {
    if (this.accessory) {return this.accessory;}
    const { hap } = this.platform.api;
    const { Service, Characteristic } = hap;
    const acc = new BaseAccessory(this.platform, this.platform.accessoryFor(ID, NAME, hap.Categories.SWITCH), null);
    acc.setInfo({ model: NAME, serial: 'status-lights' });
    this.svc = acc.service(Service.Switch, NAME);
    this.svc.getCharacteristic(Characteristic.On)
      .onGet(() => {
        acc.reachable = this.known.length > 0;
        return acc.value(this.on);
      })
      .onSet((v) => this.set(Boolean(v)));
    this.accessory = acc;
    return acc;
  }

  /** Made when the first device has answered, so there is never a tile without a light. */
  show() {
    if (!this.known.length || this.full) {return;}
    try {
      this.tile();
    } catch (err) {
      if (err.code !== 'BRIDGE_FULL') {throw err;}
      this.full = true;
      this.platform.log.warn(`${NAME}: ${err.message}.`);
      return;
    }
    this.svc.updateCharacteristic(this.platform.api.hap.Characteristic.On, this.on);
  }

  /** All of them at once. Home only hears "no" when none of them did it; the log names the others. */
  async set(on) {
    const members = [...this.members.values()].filter((m) => m.reachable && !m.refused); // refused: it says it has no such light (platform.refreshExtra)
    const failed = [];
    await Promise.all(members.map((m) => m.set(on).catch((err) => {failed.push(`${this.platform.label(m.device)} (${err.message})`);})));
    if (failed.length) {this.platform.log.warn(`${NAME}: could not switch ${on ? 'on' : 'off'}: ${failed.join(', ')}`);}
    if (failed.length === members.length) {throw this.accessory.commFailure();}
    this.show();
  }
}

module.exports = { StatusLights };
