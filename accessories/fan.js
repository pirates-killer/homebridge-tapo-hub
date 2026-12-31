'use strict';
const { BaseAccessory, WriteMerger } = require('./base');

const LEVELS = 4;

/** The fan half of a KS240 (four speeds) → Fan. */
class FanAccessory extends BaseAccessory {
  constructor(platform, accessory, device) {
    super(platform, accessory, device);
    const { Service, Characteristic } = this.hap;
    this.state = {};
    this.svc = this.service(Service.Fanv2, accessory.displayName);
    this.merger = new WriteMerger((p) => this.apply(p));
    this.svc.getCharacteristic(Characteristic.Active)
      .onGet(() => this.value(this.state.on === undefined ? undefined : Number(this.state.on)))
      .onSet((v) => this.merger.push({ on: Boolean(Number(v)) }));
    this.svc.getCharacteristic(Characteristic.RotationSpeed).setProps({ minValue: 0, maxValue: 100, minStep: 100 / LEVELS })
      .onGet(() => this.value(this.speed()))
      .onSet((v) => this.merger.push(Number(v) > 0 ? { level: Math.ceil((Number(v) / 100) * LEVELS) } : { on: false }));
  }

  speed() {
    return this.state.level && (this.state.level / LEVELS) * 100;
  }

  async apply({ on, level }) {
    const params = on === false ? { device_on: false } : { device_on: true, fan_speed_level: level || this.state.level || 1 };
    try {
      await this.device.setInfo(params);
    } catch (err) {
      this.log.warn(`[${this.name}] could not set ${JSON.stringify(params)}: ${err.message}`);
      throw this.commFailure();
    }
    this.state = { on: params.device_on, level: params.fan_speed_level || this.state.level };
    this.platform.devicePolled(this.device, 'soon');
  }

  update(info) {
    const { Characteristic } = this.hap;
    if (typeof info.device_on === 'boolean') {this.state.on = info.device_on;}
    if (info.fan_speed_level >= 1) {this.state.level = Math.min(LEVELS, info.fan_speed_level);}
    if (this.state.on !== undefined) {this.svc.updateCharacteristic(Characteristic.Active, Number(this.state.on));}
    if (this.state.level) {this.svc.updateCharacteristic(Characteristic.RotationSpeed, this.speed());}
  }
}

module.exports = { FanAccessory };
