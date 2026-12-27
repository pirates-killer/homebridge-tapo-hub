'use strict';
const { BaseAccessory, WriteMerger } = require('./base');

/** One relay of an S112 (or a wall switch with several buttons) → Switch. */
class RelayAccessory extends BaseAccessory {
  constructor(platform, accessory, device) {
    super(platform, accessory, device);
    const { Service, Characteristic } = this.hap;
    this.svc = this.service(Service.Switch, accessory.displayName);
    this.svc.getCharacteristic(Characteristic.On)
      .onGet(() => this.value(Boolean(this.state.on)))
      .onSet(async (v) => {
        const on = Boolean(v);
        try {
          await this.device.setInfo({ device_on: on });
        } catch (err) {
          this.log.warn(`[${this.name}] could not switch ${on ? 'on' : 'off'}: ${err.message}`);
          throw this.commFailure();
        }
        this.state.on = on;
        this.platform.deviceChanged(this.device, { device_on: on });
        this.platform.devicePolled(this.device, 'soon');
      });
  }

  update(info) {
    if (typeof info.device_on !== 'boolean') {return;}
    this.state.on = info.device_on;
    this.svc.updateCharacteristic(this.hap.Characteristic.On, this.state.on);
  }
}

const START_MS = 6000; // the device may need a moment before it says it is moving
const percent = (v) => (Number.isFinite(v) && v >= 0 && v <= 100 ? Math.round(v) : null);

/**
 * An S112 in roller mode → Window Covering. The device counts like HomeKit: 0 = closed, 100 = open.
 * It knows positions only after its calibration (`full_action_time` > 0); before that it can just
 * open, close and stop, so a position is rounded to one of the two ends.
 */
class BlindAccessory extends BaseAccessory {
  constructor(platform, accessory, device) {
    super(platform, accessory, device);
    const { Service, Characteristic } = this.hap;
    this.svc = this.service(Service.WindowCovering, accessory.displayName);
    // the last known values survive a restart, until the first reading
    this.state.position = percent(accessory.context.position) ?? 0;
    this.state.target = this.state.position;
    this.moving = false;
    this.merger = new WriteMerger((p) => this.send(p.command), 300);
    this.svc.getCharacteristic(Characteristic.CurrentPosition).onGet(() => this.value(this.state.position));
    this.svc.getCharacteristic(Characteristic.PositionState).onGet(() => this.value(this.positionState()));
    this.svc.getCharacteristic(Characteristic.TargetPosition)
      .onGet(() => this.value(this.state.target))
      .onSet((v) => this.command(Number(v)));
    this.svc.getCharacteristic(Characteristic.HoldPosition).onSet((v) => (v ? this.command('pause') : undefined));
    this.svc.getCharacteristic(Characteristic.ObstructionDetected).onGet(() => this.value(Boolean(this.state.stuck)));
  }

  positionState() {
    const { PositionState } = this.hap.Characteristic;
    if (!this.moving) {return PositionState.STOPPED;}
    return this.state.up ? PositionState.INCREASING : PositionState.DECREASING;
  }

  /** The last command wins: a slider sends several values, and "stop" cancels a waiting one. */
  command(command) {
    return this.merger.push({ command });
  }

  async send(command) {
    let params, target = null;
    if (command === 'pause') {
      params = { motor_status: 'pause' };
    } else {
      target = this.state.calibrated ? command : command >= 50 ? 100 : 0;
      params = target === 100 ? { motor_status: 'open' } : target === 0 ? { motor_status: 'close' } : { motor_target_pos: target };
    }
    try {
      await this.device.setInfo(params);
    } catch (err) {
      this.log.warn(`[${this.name}] could not ${command === 'pause' ? 'stop' : `move to ${target} %`}: ${err.message}`);
      throw this.commFailure();
    }
    if (target === null) {
      if (!this.state.calibrated && this.moving) { // stopped somewhere: the device can't say where
        this.state.position = 50;
        this.end = undefined;
      }
      this.asked = null;
      this.moving = false;
      this.state.target = this.state.position;
    } else {
      if (!this.state.calibrated && !this.saidCalibrate) {
        this.saidCalibrate = true;
        this.log.info(`${this.name}: not calibrated, so it can only open and close completely. For positions, calibrate it in the Tapo app (device → Settings → Position Calibration).`);
      }
      this.asked = { target, at: Date.now() };
      this.state.target = target;
      this.state.up = target > this.state.position || target === 100;
      this.moving = target !== this.state.position || !this.state.calibrated;
      this.since = Date.now();
    }
    this.publish();
    this.platform.devicePolled(this.device, 'soon');
  }

  update(info) {
    const s = this.state;
    s.calibrated = Number(info.full_action_time) > 0;
    s.stuck = Number(info.motor_stuck) > 0;
    const status = info.motor_status;
    const now = Date.now();
    if (status !== this.status) {
      this.status = status;
      this.since = now;
    }
    const running = status === 'open' || status === 'close';
    const reached = percent(info.current_pos);
    const heading = percent(info.target_pos);
    if (s.calibrated) {
      if (reached !== null) {s.position = reached;}
      this.moving = running && !(heading !== null && heading === reached);
    } else {
      // no positions: moving for as long as the relay is on, but not longer than any shutter takes
      const longest = (Number(info.max_action_time) > 0 ? Number(info.max_action_time) + 5 : 180) * 1000;
      this.moving = running && now - this.since < longest;
      if (running) {this.end = status === 'open' ? 100 : 0;}
      if (!this.moving && this.end !== undefined) {
        s.position = this.end;
        this.end = undefined;
      }
    }
    if (this.moving) {
      s.up = status === 'open';
      s.target = s.calibrated && heading !== null ? heading : (s.up ? 100 : 0);
      this.asked = null;
    } else if (this.asked && now - this.asked.at < START_MS && this.asked.target !== s.position) {
      this.moving = true; // just asked: it has not started yet
    } else {
      this.asked = null;
      s.target = s.position;
    }
    this.publish();
  }

  publish() {
    const { Characteristic } = this.hap;
    const s = this.state;
    this.svc.updateCharacteristic(Characteristic.CurrentPosition, s.position);
    this.svc.updateCharacteristic(Characteristic.TargetPosition, s.target);
    this.svc.updateCharacteristic(Characteristic.PositionState, this.positionState());
    this.svc.updateCharacteristic(Characteristic.ObstructionDetected, Boolean(s.stuck));
    if (!this.moving && this.accessory.context.position !== s.position) {
      this.accessory.context.position = s.position;
      this.platform.api.updatePlatformAccessories?.([this.accessory]);
    }
  }
}

module.exports = { RelayAccessory, BlindAccessory };
