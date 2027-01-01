'use strict';
const { BaseAccessory } = require('./base');

/** Battery service shared by hub children. Most only report "low battery": a percentage is shown when there is one. */
function battery(acc) {
  const { Service, Characteristic } = acc.hap;
  const b = acc.service(Service.Battery, `${acc.accessory.displayName} Battery`);
  b.getCharacteristic(Characteristic.StatusLowBattery).onGet(() => acc.value(acc.state.lowBattery === undefined ? undefined : Number(acc.state.lowBattery)));
  if (b.testCharacteristic(Characteristic.BatteryLevel)) {b.getCharacteristic(Characteristic.BatteryLevel).onGet(() => acc.value(acc.state.batteryPercent));}
  return b;
}

function updateBattery(acc, child) {
  const { Characteristic } = acc.hap;
  if (child.at_low_battery !== undefined || child.is_low !== undefined) { // wall switches say is_low
    acc.state.lowBattery = Boolean(child.at_low_battery || child.is_low);
    acc.batterySvc.updateCharacteristic(Characteristic.StatusLowBattery, Number(acc.state.lowBattery));
  }
  if (typeof child.battery_percentage === 'number') {
    acc.state.batteryPercent = Math.min(100, Math.max(0, child.battery_percentage));
    acc.batterySvc.getCharacteristic(Characteristic.BatteryLevel).onGet(() => acc.value(acc.state.batteryPercent));
    acc.batterySvc.updateCharacteristic(Characteristic.BatteryLevel, acc.state.batteryPercent);
  } else if (acc.state.batteryPercent === undefined && acc.batterySvc.testCharacteristic(Characteristic.BatteryLevel)) {
    // older versions showed 100 % or 10 % here, which nobody had measured
    acc.batterySvc.removeCharacteristic(acc.batterySvc.getCharacteristic(Characteristic.BatteryLevel));
  }
}

/**
 * Give a button its own label in Home. iOS ignores Name on extra services and shows the device name on
 * every tile, so set ConfiguredName (what Home reads and writes on rename). Only once: a name the user
 * gave it in Home is kept.
 */
function labelButton(svc, Characteristic, label) {
  if (!svc.testCharacteristic(Characteristic.ConfiguredName)) {svc.addOptionalCharacteristic(Characteristic.ConfiguredName);}
  const c = svc.getCharacteristic(Characteristic.ConfiguredName);
  if (!c.value) {c.setValue(label);}
  return c.value;
}

/**
 * S200B / S200D button → Stateless Programmable Switch (single, double press).
 * Turning the dial can appear as two more buttons ("Turn right" / "Turn left") for Home automations,
 * and/or drive a dimmer directly (see lib/rotation.js). With turnButtons off it is a plain one-button
 * device: press switch + battery only, named in Home after the Tapo name.
 */
class ButtonAccessory extends BaseAccessory {
  constructor(platform, accessory, device, child, opts = {}) {
    super(platform, accessory, device);
    const { Service, Characteristic } = this.hap;
    const SPE = Characteristic.ProgrammableSwitchEvent;
    this.childId = child.device_id;
    this.press = this.service(Service.StatelessProgrammableSwitch, accessory.displayName, 'press');
    this.press.getCharacteristic(SPE).setProps({ validValues: [SPE.SINGLE_PRESS, SPE.DOUBLE_PRESS] });
    const turnButtons = opts.turnButtons !== false;
    if (turnButtons) {
      // three buttons on one device: Home needs the label list (Button 1/2/3) and a name per button
      this.press.setCharacteristic(Characteristic.ServiceLabelIndex, 1);
      labelButton(this.press, Characteristic, 'Press');
      const labels = this.service(Service.ServiceLabel, accessory.displayName);
      labels.setCharacteristic(Characteristic.ServiceLabelNamespace, Characteristic.ServiceLabelNamespace.ARABIC_NUMERALS);
      this.right = this.service(Service.StatelessProgrammableSwitch, 'Turn right', 'right');
      this.left = this.service(Service.StatelessProgrammableSwitch, 'Turn left', 'left');
      for (const [svc, idx] of [[this.right, 2], [this.left, 3]]) {
        svc.getCharacteristic(SPE).setProps({ validValues: [SPE.SINGLE_PRESS] });
        svc.setCharacteristic(Characteristic.ServiceLabelIndex, idx);
        // name only once: never overwrite what the user renamed it to in Home
        if (!svc.getCharacteristic(Characteristic.Name).value) {svc.setCharacteristic(Characteristic.Name, idx === 2 ? 'Turn right' : 'Turn left');}
        labelButton(svc, Characteristic, idx === 2 ? 'Turn right' : 'Turn left');
      }
    } else {
      // one button: no label list, no own name. Either would show in Home as an extra "<device>" tile.
      for (const sub of ['right', 'left']) {
        const s = accessory.getServiceById(Service.StatelessProgrammableSwitch, sub);
        if (s) {accessory.removeService(s);}
      }
      const labels = accessory.getService(Service.ServiceLabel);
      if (labels) {accessory.removeService(labels);}
      if (this.press.testCharacteristic(Characteristic.ServiceLabelIndex)) {
        this.press.removeCharacteristic(this.press.getCharacteristic(Characteristic.ServiceLabelIndex));
      }
    }
    this.turnButtons = turnButtons;
    this.nameFor = opts.nameFor || null;
    this.batterySvc = battery(this);
    this.rotation = opts.rotation || null;
  }

  onEvent(ev) {
    const SPE = this.hap.Characteristic.ProgrammableSwitchEvent;
    if (ev.type === 'single') {
      this.press.getCharacteristic(SPE).sendEventNotification(SPE.SINGLE_PRESS);
    } else if (ev.type === 'double') {
      this.press.getCharacteristic(SPE).sendEventNotification(SPE.DOUBLE_PRESS);
    } else if (ev.type === 'rotate' && ev.degrees) {
      const svc = ev.degrees > 0 ? this.right : this.left;
      if (svc) {svc.getCharacteristic(SPE).sendEventNotification(SPE.SINGLE_PRESS);}
      if (this.rotation) {this.rotation.rotate(ev.degrees);}
    }
  }

  updateChild(child) {
    updateBattery(this, child);
    if (this.nameFor) {this.syncName(this.nameFor(child));}
  }

  /**
   * One-button mode: the name in Home follows the Tapo name. Sent once per Tapo name: a rename in Home
   * is kept until the device is renamed in the Tapo app.
   */
  syncName(name) {
    if (this.turnButtons || !name) {return;}
    const { Characteristic } = this.hap;
    const ctx = this.accessory.context;
    if (ctx.homeName === name && this.press.testCharacteristic(Characteristic.ConfiguredName)) {return;}
    if (!this.press.testCharacteristic(Characteristic.ConfiguredName)) {this.press.addOptionalCharacteristic(Characteristic.ConfiguredName);}
    this.press.getCharacteristic(Characteristic.ConfiguredName).updateValue(name);
    ctx.homeName = name;
    this.platform.api.updatePlatformAccessories?.([this.accessory]);
    this.log.info(`${this.accessory.displayName}: name in Home set to "${name}" (from Tapo).`);
  }
}

/** T100 → Motion Sensor. Trigger-log events make it fast; it clears by itself after a while. */
class MotionAccessory extends BaseAccessory {
  constructor(platform, accessory, device, child) {
    super(platform, accessory, device);
    const { Service, Characteristic } = this.hap;
    this.childId = child.device_id;
    this.svc = this.service(Service.MotionSensor, accessory.displayName);
    this.svc.getCharacteristic(Characteristic.MotionDetected).onGet(() => this.value(this.deaf ? undefined : this.state.motion));
    this.fromList = !device.hasLogs;
    this.batterySvc = battery(this);
    this.clearAfterMs = Math.max(1, platform.config.motionClearSeconds ?? 30) * 1000;
    this.timer = null;
  }

  /** Whether the hub's event log can be read. Without it nobody knows if something moves. */
  setListening(ok) {
    this.deaf = !ok;
    if (ok) {this.setMotion(this.state.motion ?? false);} else {this.svc.updateCharacteristic(this.hap.Characteristic.MotionDetected, this.commFailure());}
  }

  setMotion(on) {
    this.state.motion = on;
    this.svc.updateCharacteristic(this.hap.Characteristic.MotionDetected, on);
  }

  onEvent(ev) {
    if (ev.type !== 'motion') {return;}
    this.setMotion(true);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.setMotion(false), this.clearAfterMs);
  }

  updateChild(child) {
    updateBattery(this, child);
    // a hub without logs (H200): the list says it all
    if (!this.device.hasLogs && typeof child.detected === 'boolean' && child.detected !== this.state.motion) {this.setMotion(child.detected);}
  }
}

module.exports = { ButtonAccessory, MotionAccessory, labelButton, battery, updateBattery };
