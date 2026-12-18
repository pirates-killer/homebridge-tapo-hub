'use strict';
const { BaseAccessory } = require('./base');

/** Battery service shared by hub children (they only report "low battery"). */
function battery(acc) {
  const { Service, Characteristic } = acc.hap;
  const b = acc.service(Service.Battery, `${acc.accessory.displayName} Battery`);
  b.getCharacteristic(Characteristic.StatusLowBattery).onGet(() => (acc.state.lowBattery ? 1 : 0));
  b.getCharacteristic(Characteristic.BatteryLevel).onGet(() => acc.state.batteryPercent ?? (acc.state.lowBattery ? 10 : 100));
  return b;
}

function updateBattery(acc, child) {
  const { Characteristic } = acc.hap;
  acc.state.lowBattery = Boolean(child.at_low_battery);
  if (typeof child.battery_percentage === 'number') {acc.state.batteryPercent = child.battery_percentage;}
  acc.batterySvc.updateCharacteristic(Characteristic.StatusLowBattery, acc.state.lowBattery ? 1 : 0);
  acc.batterySvc.updateCharacteristic(Characteristic.BatteryLevel, acc.state.batteryPercent ?? (acc.state.lowBattery ? 10 : 100));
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
 * and/or drive a dimmer directly (see lib/rotation.js).
 */
class ButtonAccessory extends BaseAccessory {
  constructor(platform, accessory, device, child, opts = {}) {
    super(platform, accessory, device);
    const { Service, Characteristic } = this.hap;
    const SPE = Characteristic.ProgrammableSwitchEvent;
    this.childId = child.device_id;
    this.press = this.service(Service.StatelessProgrammableSwitch, accessory.displayName, 'press');
    this.press.getCharacteristic(SPE).setProps({ validValues: [SPE.SINGLE_PRESS, SPE.DOUBLE_PRESS] });
    this.press.setCharacteristic(Characteristic.ServiceLabelIndex, 1);
    labelButton(this.press, Characteristic, 'Press');

    const turnButtons = opts.turnButtons !== false;
    const labels = this.service(Service.ServiceLabel, accessory.displayName);
    labels.setCharacteristic(Characteristic.ServiceLabelNamespace, Characteristic.ServiceLabelNamespace.ARABIC_NUMERALS);
    if (turnButtons) {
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
      for (const sub of ['right', 'left']) {
        const s = accessory.getServiceById(Service.StatelessProgrammableSwitch, sub);
        if (s) {accessory.removeService(s);}
      }
    }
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
  }
}

/** T100 → Motion Sensor. Trigger-log events make it fast; "detected" from the child list clears it. */
class MotionAccessory extends BaseAccessory {
  constructor(platform, accessory, device, child) {
    super(platform, accessory, device);
    const { Service, Characteristic } = this.hap;
    this.childId = child.device_id;
    this.svc = this.service(Service.MotionSensor, accessory.displayName);
    this.svc.getCharacteristic(Characteristic.MotionDetected).onGet(() => Boolean(this.state.motion));
    this.batterySvc = battery(this);
    this.clearAfterMs = (platform.config.motionClearSeconds ?? 30) * 1000;
    this.timer = null;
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
  }
}

module.exports = { ButtonAccessory, MotionAccessory, labelButton };
