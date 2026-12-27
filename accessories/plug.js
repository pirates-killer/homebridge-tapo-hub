'use strict';
const { BaseAccessory } = require('./base');

/** Tapo/Kasa smart plug → Outlet (In Use from the energy meter when the plug has one). */
class PlugAccessory extends BaseAccessory {
  constructor(platform, accessory, device) {
    super(platform, accessory, device);
    const { Service, Characteristic } = this.hap;
    this.svc = this.service(Service.Outlet, accessory.displayName);
    this.svc.getCharacteristic(Characteristic.On)
      .onGet(() => this.value(Boolean(this.state.on)))
      .onSet(async (v) => {
        try {
          await this.device.setInfo({ device_on: Boolean(v) });
          this.state.on = Boolean(v);
          if (this.device.info) {this.device.info.device_on = Boolean(v);}
          if (!this.hasEnergy) {this.svc.updateCharacteristic(Characteristic.OutletInUse, Boolean(v));}
          this.platform.devicePolled(this.device, 'soon');
        } catch (err) {
          this.log.warn(`[${this.name}] could not switch ${v ? 'on' : 'off'}: ${err.message}`);
          throw this.commFailure();
        }
      });
    this.svc.getCharacteristic(Characteristic.OutletInUse).onGet(() => this.value(Boolean(this.state.inUse)));
    this.hasEnergy = false;
  }

  update(info) {
    const { Characteristic } = this.hap;
    this.state.on = Boolean(info.device_on);
    this.svc.updateCharacteristic(Characteristic.On, this.state.on);
    if (!this.hasEnergy) {
      this.state.inUse = this.state.on;
      this.svc.updateCharacteristic(Characteristic.OutletInUse, this.state.inUse);
    }
  }

  updateEnergy(e) {
    if (e.watts === null || e.watts === undefined) {return;}
    this.hasEnergy = true;
    this.state.watts = e.watts; // below zero: solar panels behind it
    this.state.inUse = this.state.on && Math.abs(e.watts) >= (this.platform.config.powerThreshold ?? 2);
    this.svc.updateCharacteristic(this.hap.Characteristic.OutletInUse, this.state.inUse);
  }
}

module.exports = { PlugAccessory };
