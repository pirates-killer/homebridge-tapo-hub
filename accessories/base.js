'use strict';

/** Shared bits: accessory information, "No Response" while unreachable, change merging. */
class BaseAccessory {
  constructor(platform, accessory, device) {
    this.platform = platform;
    this.accessory = accessory;
    this.device = device;
    this.hap = platform.api.hap;
    this.log = platform.log;
    this.reachable = true;
    this.state = {};
  }

  get name() {
    return this.accessory.displayName;
  }

  setInfo({ manufacturer = 'TP-Link', model, serial, firmware }) {
    const { Service, Characteristic } = this.hap;
    const s = this.accessory.getService(Service.AccessoryInformation) || this.accessory.addService(Service.AccessoryInformation);
    s.setCharacteristic(Characteristic.Manufacturer, manufacturer);
    if (model) {s.setCharacteristic(Characteristic.Model, model);}
    if (serial) {s.setCharacteristic(Characteristic.SerialNumber, serial);}
    if (firmware) {s.setCharacteristic(Characteristic.FirmwareRevision, String(firmware).split(' ')[0]);}
  }

  /** Get (or create) a service, keeping the cached one so HomeKit ids stay the same. */
  service(type, name, subtype) {
    const existing = subtype ? this.accessory.getServiceById(type, subtype) : this.accessory.getService(type);
    if (existing) {return existing;}
    return this.accessory.addService(type, name, subtype);
  }

  /** For Home: "No Response" while the device is unreachable, and for a value it hasn't told (yet). Never a guess. */
  value(v) {
    if (!this.reachable || v === undefined || v === null) {throw this.commFailure();}
    return v;
  }

  setReachable(ok) {
    this.reachable = ok;
  }

  commFailure() {
    return new this.hap.HapStatusError(this.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  }
}

/**
 * Merges the characteristic writes HomeKit sends together (On + Brightness + Hue ...) into one
 * device request, then reports the result to every waiting write.
 */
class WriteMerger {
  constructor(apply, delayMs = 40) {
    this.apply = apply;
    this.delayMs = delayMs;
    this.params = null;
    this.waiters = [];
    this.timer = null;
  }

  push(params) {
    this.params = { ...(this.params || {}), ...params };
    return new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject });
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.flush(), this.delayMs);
    });
  }

  async flush() {
    const params = this.params, waiters = this.waiters;
    this.params = null;
    this.waiters = [];
    try {
      await this.apply(params);
      waiters.forEach((w) => w.resolve());
    } catch (err) {
      waiters.forEach((w) => w.reject(err));
    }
  }
}

module.exports = { BaseAccessory, WriteMerger };
