'use strict';
const { BaseAccessory } = require('./base');
const { moment } = require('../lib/device');

// getVacStatus.status, as in the Tapo app (RobotStatusType)
const CLEANING = 1, GOING_HOME = 4, CHARGING = 5, CHARGED = 6;
const WORKING = new Set([CLEANING, 2, 11, 13]); // cleaning, making its map, going to a spot, exploring
const PAUSED = new Set([7, 10, 12, 14]); // the same four, paused
const AT_HOME = new Set([GOING_HOME, CHARGING, CHARGED, 9, 15, 16, 17, 18, 19]); // on its way, or looked after in its base
const PAUSE_OF = { [CLEANING]: 7, 2: 10, 11: 12, 13: 14 };

/**
 * Robot vacuum → a switch (on = cleaning, off = back to its dock) and its battery. HomeKit has no vacuums of
 * its own; a switch works in scenes, automations and with Siri ("turn on the vacuum").
 */
class VacuumAccessory extends BaseAccessory {
  constructor(platform, accessory, device) {
    super(platform, accessory, device);
    const { Service, Characteristic } = this.hap;
    this.state = { status: null };
    this.svc = this.service(Service.Switch, accessory.displayName);
    this.svc.getCharacteristic(Characteristic.On)
      .onGet(() => this.value(this.state.status === null ? null : this.working))
      .onSet((v) => this.run(Boolean(v)));
    this.batterySvc = this.service(Service.Battery, `${accessory.displayName} Battery`);
    this.batterySvc.getCharacteristic(Characteristic.BatteryLevel).onGet(() => this.value(this.state.battery));
    this.batterySvc.getCharacteristic(Characteristic.StatusLowBattery).onGet(() => this.value(this.low));
    this.batterySvc.getCharacteristic(Characteristic.ChargingState).onGet(() => this.value(this.state.status === null ? null : this.charging));
  }

  get working() {return WORKING.has(this.state.status);}
  get low() {return this.state.battery === undefined ? undefined : Number(this.state.battery <= 15);}
  get charging() {return this.state.status === CHARGING ? 1 : 0;}

  /** One command after the other, each from what the vacuum does by then: an "off" right after an "on" has to see the "on". */
  inTurn(fn) {
    const p = (this.line || Promise.resolve()).then(fn, fn);
    this.line = p.catch(() => {});
    return p;
  }

  /** What it does right now: it can have been sent off in the Tapo app, or be away. */
  async look() {
    const { status } = await this.device.request('getVacStatus');
    if (Number.isInteger(status)) {this.state.status = status;}
  }

  pause() {return this.inTurn(() => this.pauseNow());}
  run(on) {return this.inTurn(() => this.runNow(on));}

  async pauseNow() {
    try {
      await this.device.request('setRobotPause', { pause: true });
    } catch (err) {
      this.log.warn(`[${this.name}] could not pause: ${err.message}`);
      throw this.commFailure();
    }
    this.state.status = PAUSE_OF[this.state.status] || 7;
    this.device.wroteAt = moment();
    this.platform.devicePolled(this.device, 'soon');
  }

  async runNow(on) {
    try {
      await this.look();
      // "off" sends it home from anywhere: paused or stopped in the middle of a room it isn't working either
      if (on ? this.working : AT_HOME.has(this.state.status)) {return;}
      if (!on) {
        await this.device.request('setSwitchCharge', { switch_charge: true });
      } else if (PAUSED.has(this.state.status)) {
        await this.device.request('setRobotPause', { pause: false }); // goes on where it was
      } else {
        await this.device.request('setSwitchClean', { clean_mode: 0, clean_on: true, clean_order: true, force_clean: false });
      }
    } catch (err) {
      this.log.warn(`[${this.name}] could not ${on ? 'start' : 'send it to its dock'}: ${err.message}`);
      throw this.commFailure();
    }
    this.state.status = on ? CLEANING : GOING_HOME;
    this.device.wroteAt = moment();
    this.platform.devicePolled(this.device, 'soon');
  }

  /** Its state isn't in get_device_info: read here, with every poll. */
  async read() {
    const { Characteristic } = this.hap;
    const asked = moment();
    const vac = await this.device.request('getVacStatus');
    const battery = await this.device.request('getBatteryInfo');
    if (Number.isInteger(vac.status) && !(this.device.wroteAt > asked)) {this.state.status = vac.status;}
    if (Number.isFinite(battery.battery_percentage)) {this.state.battery = Math.min(100, Math.max(0, battery.battery_percentage));}
    const errors = [].concat(vac.err_status || []).filter((e) => e > 0);
    if (errors.join() !== (this.errors || '')) {
      this.errors = errors.join();
      if (errors.length) {this.log.warn(`${this.name}: the vacuum reports a problem (${this.errors}). The Tapo app says what it is.`);}
    }
    if (this.state.status !== null) {
      this.svc.updateCharacteristic(Characteristic.On, this.working);
      this.batterySvc.updateCharacteristic(Characteristic.ChargingState, this.charging);
    }
    if (this.state.battery !== undefined) {
      this.batterySvc.updateCharacteristic(Characteristic.BatteryLevel, this.state.battery);
      this.batterySvc.updateCharacteristic(Characteristic.StatusLowBattery, this.low);
    }
    if (this.matter) {this.matter.update();}
  }

  update() {}
}

/** D100C chime → a switch that rings it once and goes back to off. */
class ChimeAccessory extends BaseAccessory {
  constructor(platform, accessory, device) {
    super(platform, accessory, device);
    const { Service, Characteristic } = this.hap;
    this.svc = this.service(Service.Switch, accessory.displayName);
    this.svc.getCharacteristic(Characteristic.On)
      .onGet(() => this.value(false))
      .onSet(async (v) => {
        if (!v) {return;}
        try {
          // the sound chosen in the Tapo app, played once
          const c = await device.request('get_chime_alarm_configure').catch(() => ({}));
          await device.request('play_alarm', { ...(c.type ? { alarm_type: c.type } : {}), ...(c.volume ? { alarm_volume: c.volume } : {}), alarm_duration: 0 }, { once: true });
        } catch (err) {
          this.log.warn(`[${this.name}] could not ring: ${err.message}`);
          throw this.commFailure();
        }
        setTimeout(() => this.svc.updateCharacteristic(Characteristic.On, false), 1000).unref();
      });
  }

  update() {}
}

module.exports = { VacuumAccessory, ChimeAccessory, CLEANING, GOING_HOME, CHARGED };
