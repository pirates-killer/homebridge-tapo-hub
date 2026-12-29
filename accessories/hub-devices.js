'use strict';
// Hub children that report a state (door, leak, temperature, presence, battery switches, radiator
// valves). Their state comes with the hub's child list: one request for ten of them, so they are read
// together (platform.js) instead of one by one like the buttons.

const { BaseAccessory, WriteMerger } = require('./base');
const { battery, updateBattery } = require('./sensors');

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const isF = (child) => /^f/i.test(String(child.temp_unit || ''));
/** Sensors and valves count in the unit chosen in the Tapo app; HomeKit always in °C. */
const toC = (v, child) => (isF(child) ? ((v - 32) * 5) / 9 : v);
const fromC = (v, child) => (isF(child) ? Math.round((v * 9) / 5 + 32) : Math.round(v * 2) / 2);
const LUX_MIN = 0.0001; // HomeKit's darkest
const number = (v) => typeof v === 'number' && Number.isFinite(v);

const SHOW_MS = 1000; // each change is shown at least this long
const LIST_LAG_MS = 4000;

class ChildAccessory extends BaseAccessory {
  constructor(platform, accessory, device, child) {
    super(platform, accessory, device);
    this.childId = child.device_id;
    this.fromList = true; // its state is in the hub's list: without that nobody knows it
    this.batterySvc = battery(this);
  }

  /**
   * A change from the hub's event log. A door that was opened and closed between two looks gives both at once:
   * they are shown one after the other, or Home would see none.
   */
  onEvent(ev) {
    if (ev.type !== 'state') {return;}
    this.changes = [...(this.changes || []), ev.state];
    if (this.changes.length === 1) {this.showChange();}
  }

  showChange() {
    this.logState = this.changes[0];
    this.logUntil = Date.now() + LIST_LAG_MS;
    this.read(this.logState);
    setTimeout(() => {
      this.changes.shift();
      if (this.changes.length) {this.showChange();}
    }, SHOW_MS).unref();
  }

  /** From the hub's list, which lags behind the log: for a moment the log counts. */
  updateChild(child) {
    updateBattery(this, child);
    this.read(Date.now() < (this.logUntil || 0) ? { ...child, ...this.logState } : child);
  }

  /** A characteristic that shows state[key]: "No Response" while the device is away, and before its first reading when there is no `first`. */
  show(svc, characteristic, key, first) {
    if (this.state[key] === undefined) {this.state[key] = first;}
    svc.getCharacteristic(characteristic).onGet(() => {
      if (this.state[key] === undefined) {throw this.commFailure();}
      return this.value(this.state[key]);
    });
  }

  set(svc, characteristic, key, v) {
    this.state[key] = v;
    svc.updateCharacteristic(characteristic, v);
  }
}

/** T110 → Contact Sensor. */
class ContactAccessory extends ChildAccessory {
  constructor(...a) {
    super(...a);
    const { Service, Characteristic } = this.hap;
    this.svc = this.service(Service.ContactSensor, this.name);
    this.show(this.svc, Characteristic.ContactSensorState, 'open');
  }

  read(child) {
    if (typeof child.open === 'boolean') {
      this.set(this.svc, this.hap.Characteristic.ContactSensorState, 'open', child.open ? 1 : 0);
      this.platform.garages?.get(this.childId)?.sensorChanged();
    }
  }
}

/** T300 → Leak Sensor. `in_alarm` stays false when the alarm is muted, so the water itself counts. */
class LeakAccessory extends ChildAccessory {
  constructor(...a) {
    super(...a);
    const { Service, Characteristic } = this.hap;
    this.svc = this.service(Service.LeakSensor, this.name);
    this.show(this.svc, Characteristic.LeakDetected, 'leak');
  }

  read(child) {
    const status = String(child.water_leak_status || '');
    if (!status && typeof child.in_alarm !== 'boolean') {return;}
    this.set(this.svc, this.hap.Characteristic.LeakDetected, 'leak', status === 'water_leak' || (!status && child.in_alarm) ? 1 : 0);
  }
}

/** T310 / T315 → Temperature Sensor + Humidity Sensor. */
class ClimateAccessory extends ChildAccessory {
  constructor(platform, accessory, device, child) {
    super(platform, accessory, device, child);
    const { Service, Characteristic } = this.hap;
    this.temp = this.service(Service.TemperatureSensor, `${this.name} Temperature`);
    this.temp.getCharacteristic(Characteristic.CurrentTemperature).setProps({ minValue: -50, maxValue: 100 });
    this.hum = this.service(Service.HumiditySensor, `${this.name} Humidity`);
    // no reading is not 0 °C: that could switch a heater on
    this.show(this.temp, Characteristic.CurrentTemperature, 'temp');
    this.show(this.hum, Characteristic.CurrentRelativeHumidity, 'humidity');
  }

  read(child) {
    const { Characteristic } = this.hap;
    if (number(child.current_temp)) {this.set(this.temp, Characteristic.CurrentTemperature, 'temp', clamp(Math.round(toC(child.current_temp, child) * 10) / 10, -50, 100));}
    if (number(child.current_humidity)) {this.set(this.hum, Characteristic.CurrentRelativeHumidity, 'humidity', clamp(child.current_humidity, 0, 100));}
  }
}

/** Presence sensor → Occupancy Sensor, and Light Sensor when it measures the light. */
class PresenceAccessory extends ChildAccessory {
  constructor(...a) {
    super(...a);
    const { Service, Characteristic } = this.hap;
    this.svc = this.service(Service.OccupancySensor, this.name);
    this.show(this.svc, Characteristic.OccupancyDetected, 'present');
    const child = a[3] || {};
    if (number(child.illuminance)) {
      this.light = this.service(Service.LightSensor, `${this.name} Light`);
      this.show(this.light, Characteristic.CurrentAmbientLightLevel, 'lux', LUX_MIN);
    }
  }

  read(child) {
    if (this.light && number(child.illuminance)) {this.set(this.light, this.hap.Characteristic.CurrentAmbientLightLevel, 'lux', clamp(child.illuminance, LUX_MIN, 100_000));}
    if (typeof child.human_presence === 'boolean') {this.set(this.svc, this.hap.Characteristic.OccupancyDetected, 'present', child.human_presence ? 1 : 0);}
  }
}

/** S210 / S220 battery wall switches → Switch (an S220 is two children). */
class HubSwitchAccessory extends ChildAccessory {
  constructor(...a) {
    super(...a);
    const { Service, Characteristic } = this.hap;
    this.svc = this.service(Service.Switch, this.name);
    this.state.on = false;
    this.svc.getCharacteristic(Characteristic.On)
      .onGet(() => this.value(this.state.on))
      .onSet(async (v) => {
        const on = Boolean(v);
        try {
          await this.device.setInfo({ device_on: on });
        } catch (err) {
          this.log.warn(`[${this.name}] could not switch ${on ? 'on' : 'off'}: ${err.message}`);
          throw this.commFailure();
        }
        this.state.on = on;
        this.platform.devicePolled(this.device, 'soon');
      });
  }

  read(child) {
    if (typeof child.device_on === 'boolean') {this.set(this.svc, this.hap.Characteristic.On, 'on', child.device_on);}
  }
}

/**
 * KE100 / KE110 radiator valve → Thermostat with "off" and "heat". Off is the valve's frost protection,
 * the closest it has: it only heats to keep the pipes from freezing.
 */
class ValveAccessory extends ChildAccessory {
  constructor(platform, accessory, device, child) {
    super(platform, accessory, device, child);
    const { Service, Characteristic } = this.hap;
    const { TargetHeatingCoolingState: Mode, CurrentHeatingCoolingState: Doing } = Characteristic;
    this.child = child;
    this.svc = this.service(Service.Thermostat, this.name);
    const min = number(child.min_control_temp) ? Math.round(toC(child.min_control_temp, child)) : 5;
    const max = number(child.max_control_temp) ? Math.round(toC(child.max_control_temp, child)) : 30;
    Object.assign(this, { min, max });
    const target = this.svc.getCharacteristic(Characteristic.TargetTemperature);
    if (!(target.value >= min && target.value <= max)) {target.value = clamp(20, min, max);} // before the range is narrowed
    target.setProps({ minValue: min, maxValue: max, minStep: 0.5 });
    this.svc.getCharacteristic(Characteristic.CurrentTemperature).setProps({ minValue: -50, maxValue: 100 });
    this.svc.getCharacteristic(Mode).setProps({ validValues: [Mode.OFF, Mode.HEAT] });
    this.svc.getCharacteristic(Doing).setProps({ validValues: [Doing.OFF, Doing.HEAT] });
    this.show(this.svc, Characteristic.CurrentTemperature, 'temp', 20);
    this.show(this.svc, Characteristic.TargetTemperature, 'target', clamp(20, min, max));
    this.show(this.svc, Mode, 'mode', Mode.HEAT);
    this.show(this.svc, Doing, 'doing', Doing.OFF);
    this.svc.getCharacteristic(Characteristic.TemperatureDisplayUnits).onGet(() => (isF(this.child) ? 1 : 0)).onSet(() => {});
    if (number(child.current_humidity)) {this.show(this.svc, Characteristic.CurrentRelativeHumidity, 'humidity', 0);}
    this.merger = new WriteMerger((p) => this.send(p), 100); // Home sends mode and temperature together
    target.onSet((v) => this.merger.push({ target: Number(v) }));
    this.svc.getCharacteristic(Mode).onSet((v) => this.merger.push({ mode: Number(v) }));
  }

  async send({ target, mode }) {
    const { TargetHeatingCoolingState: Mode } = this.hap.Characteristic;
    // choosing a temperature switches heating on, like in the Tapo app
    const off = mode === undefined ? target === undefined && this.state.mode === Mode.OFF : mode === Mode.OFF;
    const params = off ? { frost_protection_on: true } : { frost_protection_on: false, target_temp: fromC(target ?? this.state.target, this.child) };
    try {
      await this.device.setInfo(params);
    } catch (err) {
      this.log.warn(`[${this.name}] could not set ${JSON.stringify(params)}: ${err.message}`);
      throw this.commFailure();
    }
    this.state.mode = off ? Mode.OFF : Mode.HEAT;
    if (!off && target !== undefined) {this.state.target = target;}
    this.platform.devicePolled(this.device, 'soon');
  }

  read(child) {
    const { Characteristic } = this.hap;
    const { TargetHeatingCoolingState: Mode, CurrentHeatingCoolingState: Doing } = Characteristic;
    this.child = child;
    if (number(child.current_temp)) {this.set(this.svc, Characteristic.CurrentTemperature, 'temp', clamp(Math.round(toC(child.current_temp, child) * 10) / 10, -50, 100));}
    const states = Array.isArray(child.trv_states) ? child.trv_states : [];
    if (states.includes('window_open') !== Boolean(this.windowOpen)) {
      this.windowOpen = !this.windowOpen;
      this.log.info(`${this.name}: ${this.windowOpen ? 'stopped heating, it has noticed an open window' : 'heats again, the window is closed'}.`);
    }
    const off = Boolean(child.frost_protection_on) || states.includes('shutdown');
    this.set(this.svc, Mode, 'mode', off ? Mode.OFF : Mode.HEAT);
    this.set(this.svc, Doing, 'doing', states.includes('heating') ? Doing.HEAT : Doing.OFF);
    // with frost protection on, the valve's target is the frost temperature: keep showing the chosen one
    if (number(child.target_temp) && !off) {
      this.set(this.svc, Characteristic.TargetTemperature, 'target', clamp(Math.round(toC(child.target_temp, child) * 2) / 2, this.min, this.max));
    }
    if (number(child.current_humidity)) {this.set(this.svc, Characteristic.CurrentRelativeHumidity, 'humidity', clamp(child.current_humidity, 0, 100));}
  }
}

/** The siren of an H100 / KH100 → Switch, only when chosen in the settings. */
class HubAlarmAccessory extends BaseAccessory {
  constructor(platform, accessory, hub) {
    super(platform, accessory, hub);
    const { Service, Characteristic } = this.hap;
    this.state.on = false;
    this.svc = this.service(Service.Switch, this.name);
    this.svc.getCharacteristic(Characteristic.On)
      .onGet(() => this.value(this.state.on))
      .onSet(async (v) => {
        const on = Boolean(v);
        try {
          await hub.soundAlarm(on);
        } catch (err) {
          this.log.warn(`[${this.name}] could not ${on ? 'sound' : 'stop'} the alarm: ${err.message}`);
          throw this.commFailure();
        }
        this.state.on = on;
        platform.devicePolled(hub, 'soon');
      });
  }

  update(info) {
    if (typeof info.in_alarm !== 'boolean') {return;}
    this.state.on = info.in_alarm;
    this.svc.updateCharacteristic(this.hap.Characteristic.On, this.state.on);
  }
}

/** kind (lib/device.js) → [class, HomeKit category] */
const HUB_DEVICES = {
  contact: [ContactAccessory, 'SENSOR'],
  leak: [LeakAccessory, 'SENSOR'],
  climate: [ClimateAccessory, 'SENSOR'],
  presence: [PresenceAccessory, 'SENSOR'],
  'hub-switch': [HubSwitchAccessory, 'SWITCH'],
  valve: [ValveAccessory, 'THERMOSTAT'],
};

module.exports = { HUB_DEVICES, HubAlarmAccessory, ContactAccessory, LeakAccessory, ClimateAccessory, PresenceAccessory, HubSwitchAccessory, ValveAccessory };
