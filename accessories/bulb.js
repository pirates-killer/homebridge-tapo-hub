'use strict';
const { BaseAccessory, WriteMerger } = require('./base');

const kelvinToMired = (k) => Math.round(1e6 / k);
const miredToKelvin = (m) => Math.round(1e6 / m);

/** Tapo L5xx / Kasa KL bulb → Lightbulb with brightness and, if supported, colour + white temperature. */
class BulbAccessory extends BaseAccessory {
  constructor(platform, accessory, device, info) {
    super(platform, accessory, device);
    const { Service, Characteristic } = this.hap;
    const kasa = device.rec.family === 'kasa';
    this.hasColor = kasa ? Boolean(info.is_color) : info.hue !== undefined;
    this.hasTemp = kasa ? Boolean(info.is_variable_color_temp) : info.color_temp !== undefined || Array.isArray(info.color_temp_range);
    this.hasBrightness = info.brightness !== undefined;
    const range = Array.isArray(info.color_temp_range) && info.color_temp_range[0] ? info.color_temp_range : (kasa ? [2500, 9000] : [2500, 6500]);
    this.kRange = range;

    this.svc = this.service(Service.Lightbulb, accessory.displayName);
    this.merger = new WriteMerger((p) => this.apply(p));

    this.svc.getCharacteristic(Characteristic.On)
      .onGet(() => this.value(Boolean(this.state.on)))
      .onSet((v) => this.merger.push({ device_on: Boolean(v) }));
    if (this.hasBrightness) {
      this.svc.getCharacteristic(Characteristic.Brightness)
        .onGet(() => this.value(this.state.brightness ?? 100))
        .onSet((v) => this.merger.push({ brightness: Math.max(1, Number(v)) }));
    }
    if (this.hasColor) {
      this.svc.getCharacteristic(Characteristic.Hue)
        .onGet(() => this.value(this.state.hue ?? 0))
        .onSet((v) => this.merger.push({ hue: Math.round(v), color_temp: 0 }));
      this.svc.getCharacteristic(Characteristic.Saturation)
        .onGet(() => this.value(this.state.saturation ?? 0))
        .onSet((v) => this.merger.push({ saturation: Math.round(v), color_temp: 0 }));
    }
    if (this.hasTemp) {
      const minM = Math.max(50, kelvinToMired(range[1])), maxM = Math.min(500, kelvinToMired(range[0]));
      const ct = this.svc.getCharacteristic(Characteristic.ColorTemperature);
      ct.value = Math.min(maxM, Math.max(minM, Number(ct.value) || maxM)); // keep the cached value inside the new range
      ct.setProps({ minValue: minM, maxValue: maxM })
        .onGet(() => this.value(this.state.mired ?? maxM))
        .onSet((v) => {
          const k = Math.min(range[1], Math.max(range[0], miredToKelvin(v)));
          return this.merger.push({ color_temp: k });
        });
    }
  }

  async apply(p) {
    const params = { ...p };
    // Hue/saturation come in pairs from HomeKit; send both so the bulb doesn't jump.
    if (params.hue !== undefined && params.saturation === undefined) {params.saturation = this.state.saturation ?? 100;}
    if (params.saturation !== undefined && params.hue === undefined) {params.hue = this.state.hue ?? 0;}
    if (params.color_temp !== undefined && params.color_temp > 0) {delete params.hue; delete params.saturation;}
    if (this.device.rec.family === 'kasa' && params.color_temp === 0 && params.hue === undefined) {delete params.color_temp;}
    try {
      await this.device.setInfo(params);
    } catch (err) {
      this.log.warn(`[${this.name}] could not set ${JSON.stringify(params)}: ${err.message}`);
      throw this.commFailure();
    }
    this.merge(params);
    if (this.device.info) {Object.assign(this.device.info, params);}
    this.platform.devicePolled(this.device, 'soon');
  }

  merge(p) {
    if (p.device_on !== undefined) {this.state.on = Boolean(p.device_on);}
    if (p.brightness !== undefined) {this.state.brightness = p.brightness;}
    if (p.hue !== undefined) {this.state.hue = p.hue;}
    if (p.saturation !== undefined) {this.state.saturation = p.saturation;}
    if (p.color_temp) {this.state.mired = kelvinToMired(p.color_temp);}
  }

  /** From a poll, or from the rotation engine (partial). */
  update(info) {
    const { Characteristic } = this.hap;
    this.merge(info);
    this.svc.updateCharacteristic(Characteristic.On, Boolean(this.state.on));
    if (this.hasBrightness && this.state.brightness !== undefined) {this.svc.updateCharacteristic(Characteristic.Brightness, this.state.brightness);}
    if (this.hasColor && this.state.hue !== undefined) {
      this.svc.updateCharacteristic(Characteristic.Hue, this.state.hue);
      this.svc.updateCharacteristic(Characteristic.Saturation, this.state.saturation ?? 0);
    }
    if (this.hasTemp && info.color_temp) {this.svc.updateCharacteristic(Characteristic.ColorTemperature, this.state.mired);}
  }
}

module.exports = { BulbAccessory, kelvinToMired, miredToKelvin };
