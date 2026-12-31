'use strict';
const { BaseAccessory } = require('./base');

// getDeviceRunningInfo.lock_status, as in the Tapo app (EnumDoorLockStatus). 0 is locked, 1 is unlocked.
const LOCKED = new Set([0, 3, 6]); // 3: got stuck while unlocking, 6: motor trouble while unlocking
const UNLOCKED = new Set([1, 4, 7]); // 4, 7: the same while locking
const STUCK = new Set([3, 4, 6, 7]);

/**
 * Door lock → shows whether it is locked, and its battery. Read only, on purpose: nobody on this project has
 * one, and a door is no place for commands that were never tried on a real lock.
 */
class LockAccessory extends BaseAccessory {
  constructor(platform, accessory, device) {
    super(platform, accessory, device);
    const { Service, Characteristic, Perms, HAPStatus, HapStatusError } = this.hap;
    const L = Characteristic.LockCurrentState;
    this.state = {};
    this.svc = this.service(Service.LockMechanism, accessory.displayName);
    this.svc.getCharacteristic(L).onGet(() => this.value(this.state.current));
    this.svc.getCharacteristic(Characteristic.LockTargetState)
      .setProps({ perms: [Perms.PAIRED_READ, Perms.NOTIFY] })
      .onGet(() => this.value(this.state.target))
      .onSet(() => {throw new HapStatusError(HAPStatus.READ_ONLY_CHARACTERISTIC);});
    this.batterySvc = this.service(Service.Battery, `${accessory.displayName} Battery`);
    this.batterySvc.getCharacteristic(Characteristic.BatteryLevel).onGet(() => this.value(this.state.battery));
    this.batterySvc.getCharacteristic(Characteristic.StatusLowBattery).onGet(() => this.value(this.state.low));
  }

  async read() {
    const { Characteristic } = this.hap;
    const L = Characteristic.LockCurrentState, T = Characteristic.LockTargetState;
    const r = await this.device.request('getDeviceRunningInfo');
    const s = r.lock_status;
    // anything not known for sure is "unknown", never "locked"
    this.state.current = STUCK.has(s) ? L.JAMMED : LOCKED.has(s) ? L.SECURED : UNLOCKED.has(s) ? L.UNSECURED : L.UNKNOWN;
    this.state.target = UNLOCKED.has(s) ? T.UNSECURED : LOCKED.has(s) ? T.SECURED : undefined;
    if (Number.isFinite(r.battery_percentage)) {this.state.battery = Math.min(100, Math.max(0, r.battery_percentage));}
    if (typeof r.at_low_battery === 'boolean') {this.state.low = Number(r.at_low_battery);}
    this.svc.updateCharacteristic(T, this.state.target ?? this.commFailure());
    this.svc.updateCharacteristic(L, this.state.current);
    if (this.state.battery !== undefined) {this.batterySvc.updateCharacteristic(Characteristic.BatteryLevel, this.state.battery);}
    if (this.state.low !== undefined) {this.batterySvc.updateCharacteristic(Characteristic.StatusLowBattery, this.state.low);}
  }

  update() {}
}

module.exports = { LockAccessory };
