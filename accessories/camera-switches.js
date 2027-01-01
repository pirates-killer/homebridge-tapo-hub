'use strict';
const { BaseAccessory } = require('./base');
const { labelButton } = require('./sensors');

/** One switch of a camera (privacy, lamp, siren, following people) → Switch, the lamp → Lightbulb. */
class CameraSwitchAccessory extends BaseAccessory {
  constructor(platform, accessory, controls, control) {
    super(platform, accessory, null);
    const { Service, Characteristic } = this.hap;
    this.svc = this.service(control === 'light' ? Service.Lightbulb : Service.Switch, accessory.displayName);
    this.svc.getCharacteristic(Characteristic.On)
      .onGet(() => this.value(Boolean(this.state.on)))
      .onSet(async (v) => {
        try {
          await controls.set(control, Boolean(v));
        } catch (err) {
          this.log.warn(`[${this.name}] could not switch: ${err.message}`);
          throw this.commFailure();
        }
      });
    this.setReachable(false); // until it has answered once
    controls.use(control, (state, reachable) => {
      this.setReachable(reachable && state[control] !== undefined);
      if (!this.reachable) {return;}
      this.state.on = state[control];
      this.svc.updateCharacteristic(Characteristic.On, this.state.on);
    });
  }
}

/** The saved positions of a camera that can turn → a switch for each, which goes back to off by itself. */
class CameraPositionsAccessory extends BaseAccessory {
  constructor(platform, accessory, controls, wanted) {
    super(platform, accessory, null);
    this.controls = controls;
    for (const svc of this.positions()) {if (!wanted(svc.subtype)) {accessory.removeService(svc);}}
    this.setReachable(false);
    for (const svc of this.positions()) {this.wire(svc);} // from the last time, so Home keeps them while the camera is away
    controls.use('presets', (_, reachable) => {
      this.setReachable(reachable);
      if (reachable) {this.show((controls.presets || []).filter((p) => wanted(p.id)));}
    });
  }

  positions() {
    return this.accessory.services.filter((s) => s.UUID === this.hap.Service.Switch.UUID);
  }

  show(presets) {
    const key = JSON.stringify(presets);
    if (key === this.shown) {return;}
    this.shown = key;
    const { Service, Characteristic } = this.hap;
    for (const svc of this.positions()) {if (!presets.some((p) => p.id === svc.subtype)) {this.accessory.removeService(svc);}}
    for (const p of presets) {
      const svc = this.service(Service.Switch, p.name, p.id);
      labelButton(svc, Characteristic, p.name);
      this.wire(svc);
    }
    this.platform.api.updatePlatformAccessories?.([this.accessory]);
  }

  wire(svc) {
    const { Characteristic } = this.hap;
    svc.getCharacteristic(Characteristic.On)
      .onGet(() => this.value(false))
      .onSet(async (v) => {
        if (!v) {return;}
        try {
          await this.controls.goTo(svc.subtype);
        } catch (err) {
          this.log.warn(`[${this.name}] could not turn the camera: ${err.message}`);
          throw this.commFailure();
        }
        setTimeout(() => svc.updateCharacteristic(Characteristic.On, false), 1000).unref();
      });
  }
}

/** Status light and night vision, where Home has them: in the settings of the camera (part of HomeKit Secure Video). */
function homeSettings(hap, svc, controls, log, wanted) {
  const { Characteristic } = hap;
  const all = [['statusLight', Characteristic.CameraOperatingModeIndicator], ['nightVision', Characteristic.NightVision]];
  for (const [name, type] of all) { // Homebridge keeps what was there before
    if (!wanted(name) && svc.testCharacteristic(type)) {svc.removeCharacteristic(svc.getCharacteristic(type));}
  }
  const pairs = all.filter(([name]) => wanted(name));
  if (!pairs.length) {return;}
  controls.use(pairs.map(([name]) => name), (state, reachable) => {
    for (const [name, type] of pairs) {
      if (!reachable || state[name] === undefined) {continue;}
      if (!svc.testCharacteristic(type)) { // only what this camera has
        svc.getCharacteristic(type).onGet(() => {
          if (controls.reachable === false) {throw new hap.HapStatusError(hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);}
          return Boolean(controls.state[name]);
        }).onSet((v) => controls.set(name, Boolean(v)).catch((err) => {
          log.warn(`${controls.cam.name}: could not change its ${name === 'nightVision' ? 'night vision' : 'status light'}: ${err.message}`);
          throw new hap.HapStatusError(hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
        }));
      }
      svc.updateCharacteristic(type, name === 'statusLight' ? Number(state[name]) : state[name]);
    }
  });
}

module.exports = { CameraSwitchAccessory, CameraPositionsAccessory, homeSettings };
