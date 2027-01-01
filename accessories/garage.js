'use strict';
const { BaseAccessory } = require('./base');

const TRAVEL_MS = 30_000; // no news from the door sensor for this long: the door did not get there
/** Errors after which the relay surely didn't press: it was not reached, or said no itself (a number). */
const NOT_PRESSED = new Set(['ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'EHOSTDOWN', 'NO_ACCOUNT', 'WRONG_LOGIN', 'LOGIN_CHANGED', 'REFUSED', 'HANDSHAKE', 'UNSUPPORTED']);

/**
 * An S110E in pulse mode at a garage door opener, together with a door sensor (T110) → Garage Door. The relay only
 * presses the opener's button, so nothing is sent without knowing where the door is: never when it is there already,
 * never while it moves, never while the sensor is away, and never a second time because an answer got lost.
 */
class GarageAccessory extends BaseAccessory {
  constructor(platform, accessory, device, sensorId) {
    super(platform, accessory, device);
    const { Service, Characteristic } = this.hap;
    const { CurrentDoorState: Now, TargetDoorState: Goal } = Characteristic;
    this.sensorId = sensorId;
    this.travelMs = platform.config._testTravelMs || TRAVEL_MS;
    this.svc = this.service(Service.GarageDoorOpener, accessory.displayName);
    this.svc.getCharacteristic(Now).onGet(() => this.known(this.now()));
    this.svc.getCharacteristic(Goal).onGet(() => this.known(this.goal())).onSet((v) => this.move(Number(v)));
    this.svc.getCharacteristic(Characteristic.ObstructionDetected).onGet(() => this.known(false)); // HomeKit asks for it; nothing here can see an obstruction
  }

  /** true: open, false: closed, undefined: the sensor is not there. */
  get open() {
    const s = this.platform.handlers.get(this.sensorId);
    return s && s.reachable && s.state.open !== undefined ? Boolean(s.state.open) : undefined;
  }

  known(v) {
    if (this.open === undefined) {throw this.commFailure();}
    return this.value(v);
  }

  now() {
    const S = this.hap.Characteristic.CurrentDoorState;
    if (this.moving) {return this.moving.open ? S.OPENING : S.CLOSING;}
    return this.open ? S.OPEN : S.CLOSED;
  }

  goal() {
    const G = this.hap.Characteristic.TargetDoorState;
    return (this.moving ? this.moving.open : this.open) ? G.OPEN : G.CLOSED;
  }

  async move(target) {
    const open = target === this.hap.Characteristic.TargetDoorState.OPEN;
    if (this.open === undefined) {
      this.log.warn(`[${this.name}] not moved: its door sensor doesn't answer, so nobody knows where the door is.`);
      throw this.commFailure();
    }
    if (this.moving) {
      if (this.moving.open === open) {return;}
      this.log.warn(`[${this.name}] not turned back: the door is still moving.`);
      throw this.commFailure();
    }
    if (this.open === open) {return;}
    // the sensor sits at the closed door and says "open" as soon as it starts to move: a press now would stop it half way
    if (Date.now() < this.busyUntil) {
      this.log.warn(`[${this.name}] not moved: ${this.unsure ? 'the relay didn\'t confirm the last press, so the door may be moving' : 'the door is still on its way'}. Try again in a moment.`);
      throw this.commFailure();
    }
    // asked again before the relay has answered (a scene and a tap): the same press, never a second one
    if (this.pressing) {
      if (this.pressing.open === open) {
        await this.pressing.done;
        return;
      }
      this.log.warn(`[${this.name}] not turned back: the button was only just pressed.`);
      throw this.commFailure();
    }
    this.pressing = { open, done: this.press(open) };
    try {
      await this.pressing.done;
    } finally {
      this.pressing = null;
    }
  }

  async press(open) {
    try {
      await this.device.setInfo({ device_on: true }, { once: true }); // it lets go by itself (pulse mode)
    } catch (err) {
      if (typeof err.code !== 'number' && !NOT_PRESSED.has(err.code)) {
        this.unsure = true;
        this.busyUntil = Date.now() + this.travelMs;
      }
      this.log.warn(`[${this.name}] could not press the button: ${err.message}`);
      throw this.commFailure();
    }
    this.moving = { open };
    this.unsure = false;
    this.busyUntil = open ? Date.now() + this.travelMs : 0;
    // the sensor sits at the closed door: it says "open" as soon as it starts, and "closed" only at the end
    this.timer = setTimeout(() => {
      this.moving = null;
      if (this.open !== open) {this.log.warn(`${this.name}: the door did not ${open ? 'open' : 'close'} within ${this.travelMs / 1000} s.`);}
      this.publish();
    }, this.travelMs);
    this.timer.unref();
    this.publish();
  }

  /** Called when the door sensor reports. */
  sensorChanged() {
    if (this.moving && this.open === this.moving.open) {
      clearTimeout(this.timer);
      this.moving = null;
    }
    this.publish();
  }

  publish() {
    if (this.open === undefined) {return;}
    const { CurrentDoorState, TargetDoorState } = this.hap.Characteristic;
    this.svc.updateCharacteristic(TargetDoorState, this.goal());
    this.svc.updateCharacteristic(CurrentDoorState, this.now());
  }

  update() {}
}

module.exports = { GarageAccessory };
