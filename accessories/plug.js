'use strict';
const { BaseAccessory } = require('./base');

/** Tapo/Kasa smart plug → Outlet (In Use from the energy meter when the plug has one). */
class PlugAccessory extends BaseAccessory {
  constructor(platform, accessory, device) {
    super(platform, accessory, device);
    const { Service, Characteristic } = this.hap;
    this.svc = this.service(Service.Outlet, accessory.displayName);
    this.svc.getCharacteristic(Characteristic.On)
      .onGet(() => this.value(this.state.on))
      .onSet(async (v) => {
        try {
          await this.device.setInfo({ device_on: Boolean(v) });
          this.state.on = Boolean(v);
          if (this.device.info) {this.device.info.device_on = Boolean(v);}
          this.switched();
          this.platform.devicePolled(this.device, 'soon');
        } catch (err) {
          this.log.warn(`[${this.name}] could not switch ${v ? 'on' : 'off'}: ${err.message}`);
          throw this.commFailure();
        }
      });
    this.svc.getCharacteristic(Characteristic.OutletInUse).onGet(() => this.value(this.state.inUse));
    this.hasEnergy = false;
  }

  update(info) {
    if (info.device_on === undefined) {return;}
    const was = this.state.on;
    this.state.on = Boolean(info.device_on);
    this.svc.updateCharacteristic(this.hap.Characteristic.On, this.state.on);
    if (this.state.on !== was || !this.hasEnergy) {this.switched();}
  }

  /** Off is never in use. On: the meter says so, if there is one; it is asked at the next poll instead of in up to 30 s. */
  switched() {
    this.device.lastEnergy = 0;
    if (this.state.on && this.hasEnergy) {return;}
    this.state.inUse = this.state.on;
    this.svc.updateCharacteristic(this.hap.Characteristic.OutletInUse, this.state.inUse);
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
