'use strict';
const { BaseAccessory, WriteMerger } = require('./base');
const { isKasa } = require('../lib/device');

const kelvinToMired = (k) => Math.round(1e6 / k);
const miredToKelvin = (m) => Math.round(1e6 / m);

const OFF_BY = 100; // K: how far a bulb may be from what Home asked before it counts as changed elsewhere
const ANSWER_MS = 100; // Home gets its answer after this, also when the lamp takes longer
const TRIES = 3; // a lamp that can't do the white it is asked for is left alone until Home asks for another

/**
 * A bulb, light strip or dimmer → Lightbulb with brightness and, if supported, colour + white temperature.
 * Lamps with a white temperature get Apple's Adaptive Lighting: Home then writes a new temperature every
 * minute, also while the lamp is off, and Tapo lamps switch on when they get one. So it waits until the lamp is on.
 */
class BulbAccessory extends BaseAccessory {
  constructor(platform, accessory, device, info) {
    super(platform, accessory, device);
    const { Service, Characteristic } = this.hap;
    const kasa = isKasa(device.rec);
    this.hasColor = kasa ? Boolean(info.is_color) : info.hue !== undefined && !/_cct$/.test(info.category || ''); // white half of an L730
    this.hasBrightness = info.brightness !== undefined;
    const range = Array.isArray(info.color_temp_range) && info.color_temp_range[0] ? info.color_temp_range : [2500, 6500];
    this.kRange = range;
    // some report a "range" of one value: an L510 is always 2700 K, an L900 mixes its white from colours
    this.hasTemp = range[0] < range[1] && (kasa ? Boolean(info.is_variable_color_temp) : info.color_temp !== undefined || Array.isArray(info.color_temp_range));

    this.svc = this.service(Service.Lightbulb, accessory.displayName);
    this.merger = new WriteMerger((p) => this.apply(p));

    this.svc.getCharacteristic(Characteristic.On)
      .onGet(() => this.value(this.state.on))
      .onSet((v) => this.merger.push({ device_on: Boolean(v) }));
    if (this.hasBrightness) {
      this.svc.getCharacteristic(Characteristic.Brightness)
        .onGet(() => this.value(this.state.brightness))
        .onSet((v) => this.merger.push({ brightness: Number(v) }));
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
    } else if (this.svc.testCharacteristic(Characteristic.ColorTemperature)) {
      this.svc.removeCharacteristic(this.svc.getCharacteristic(Characteristic.ColorTemperature));
    }
    if (this.hasTemp && this.hasBrightness && this.hap.AdaptiveLightingController) {
      this.adaptive = new this.hap.AdaptiveLightingController(this.svc, { controllerMode: this.hap.AdaptiveLightingControllerMode.AUTOMATIC });
      accessory.configureController(this.adaptive);
    }
  }

  get adapting() {
    return Boolean(this.adaptive && this.adaptive.isAdaptiveLightingActive());
  }

  async apply(p) {
    const params = { ...p };
    if (params.brightness <= 0) { // "0 %" is off, and the lamp keeps the brightness it had
      delete params.brightness;
      params.device_on = false;
    }
    // Hue/saturation come in pairs from HomeKit; send both so the bulb doesn't jump.
    if (params.hue !== undefined && params.saturation === undefined) {params.saturation = this.state.saturation ?? 100;}
    if (params.saturation !== undefined && params.hue === undefined) {params.hue = this.state.hue ?? 0;}
    if (params.color_temp !== undefined && params.color_temp > 0) {delete params.hue; delete params.saturation;}
    if (this.adapting && params.color_temp > 0) {
      this.wantK = params.color_temp;
      this.agreed = false;
      this.tries = 0;
      if (Object.keys(params).length === 1 && (!this.state.on || this.goingOff)) {return;} // off: see update()
    }
    // switched on: with the right white at once, unless the lamp already has it (it answers a lot sooner then)
    const has = this.state.white && Math.abs(miredToKelvin(this.state.mired) - this.wantK) <= OFF_BY;
    if (this.adapting && params.device_on && this.wantK && !has && params.color_temp === undefined && params.hue === undefined) {params.color_temp = this.wantK;}
    if (isKasa(this.device.rec) && params.color_temp === 0 && params.hue === undefined) {delete params.color_temp;}
    this.writing = (this.writing || 0) + 1;
    const before = { ...this.state };
    const t0 = Date.now();
    const write = this.device.setInfo(params);
    if (params.device_on === false) {this.turningOff(write);}
    const sent = write.finally(() => {this.writing--;}).then(() => {
      this.log.debug(`${this.name}: ${JSON.stringify(params)} confirmed in ${Date.now() - t0} ms`);
      this.merge(params);
      if (this.device.info) {Object.assign(this.device.info, params);}
      this.platform.devicePolled(this.device, 'soon');
    });
    const failed = (err) => this.log.warn(`[${this.name}] could not set ${JSON.stringify(params)}: ${err.message}`);
    // Home shows "loading" until it has an answer, and some lamps confirm long after they have switched
    let timer;
    const enough = new Promise((resolve) => {if (this.reachable) {timer = setTimeout(resolve, ANSWER_MS, 'enough');}});
    try {
      if (await Promise.race([sent, enough]) === 'enough') {
        this.merge(params);
        sent.catch((err) => {
          failed(err);
          this.putBack(before);
          this.platform.devicePolled(this.device, 'soon'); // and what it really is
        });
      }
    } catch (err) {
      failed(err);
      throw this.commFailure();
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * An "off" is on its way, from Home or from the dial. Dimming makes Adaptive Lighting write a new white, and
   * one that is sent after the "off" switches the lamp on again. Readings from before the "off" don't count either.
   */
  turningOff(write) {
    this.goingOff = (this.goingOff || 0) + 1;
    this.writing = (this.writing || 0) + 1;
    const done = () => {
      this.goingOff--;
      this.writing--;
    };
    write.then(done, done);
  }

  /** Home was told "done" and it wasn't: show again what was there, unless something newer is on its way. */
  putBack(before) {
    if (this.writing) {return;}
    this.state = before;
    this.update(before.white && before.mired ? { color_temp: miredToKelvin(before.mired) } : {});
  }

  merge(p) {
    if (p.device_on !== undefined) {this.state.on = Boolean(p.device_on);}
    if (p.brightness !== undefined) {this.state.brightness = p.brightness;}
    if (p.hue !== undefined) {this.state.hue = p.hue;}
    if (p.saturation !== undefined) {this.state.saturation = p.saturation;}
    if (p.color_temp) {this.state.mired = kelvinToMired(p.color_temp);}
    if (p.color_temp !== undefined) {this.state.white = p.color_temp > 0;} else if (p.hue !== undefined) {this.state.white = false;}
  }

  /** From a poll, or from the rotation engine (partial). */
  update(info) {
    if (this.writing && info.device_id) {return;} // read before the command had its effect
    const { Characteristic } = this.hap;
    const wasOn = this.state.on;
    this.merge(info);
    if (this.adapting && this.wantK && info.device_on && info.color_temp !== undefined) {this.followAdaptive(info, wasOn);}
    if (this.state.on !== undefined) {this.svc.updateCharacteristic(Characteristic.On, this.state.on);}
    if (this.hasBrightness && this.state.brightness !== undefined) {this.svc.updateCharacteristic(Characteristic.Brightness, this.state.brightness);}
    if (this.hasColor && this.state.hue !== undefined) {
      // while it is white, a lamp still reports its last colour: show the white's own tint, like Home does
      const white = this.hasTemp && info.color_temp > 0 && this.hap.ColorUtils?.colorTemperatureToHueAndSaturation(this.state.mired);
      this.svc.updateCharacteristic(Characteristic.Hue, white ? white.hue : this.state.hue);
      this.svc.updateCharacteristic(Characteristic.Saturation, white ? white.saturation : this.state.saturation ?? 0);
    }
    if (this.hasTemp && info.color_temp) {this.svc.updateCharacteristic(Characteristic.ColorTemperature, this.state.mired);}
  }
}

/** Adaptive Lighting and a reading of a lamp that is on: catch up after it was switched on, stop when somebody chose a colour elsewhere. */
BulbAccessory.prototype.followAdaptive = function followAdaptive(info, wasOn) {
  const same = info.color_temp > 0 && Math.abs(info.color_temp - this.wantK) <= OFF_BY;
  if (same) {
    this.agreed = true;
  } else if (wasOn && this.agreed) {
    this.log.info(`${this.name}: its colour was changed outside Home, Adaptive Lighting is off.`);
    this.agreed = false;
    this.wantK = null;
    this.adaptive.disableAdaptiveLighting();
  } else if (!this.catchingUp && this.tries < TRIES) {
    this.catchingUp = true;
    this.tries++;
    this.device.setInfo({ color_temp: this.wantK })
      .catch((err) => this.log.debug(`${this.name}: Adaptive Lighting: ${err.message}`))
      .finally(() => {this.catchingUp = false;});
  }
};

module.exports = { BulbAccessory, kelvinToMired, miredToKelvin };
