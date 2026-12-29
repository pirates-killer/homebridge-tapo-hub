'use strict';
// Turns S200 rotation into a change of something: the brightness of a Tapo/Kasa light, or any
// adjustable characteristic of any accessory on this Homebridge (via HomeKitRemote).
// HomeKit automations can't do "relative" changes, so this runs inside the plugin.
//
// One notch of the dial = 30°. A target's "step" is the change per notch, in % of its range.
// With `smooth` (default) each change is played out as a short eased ramp of small writes.

/**
 * New value for a range characteristic.
 * `noop: true` when nothing should change (turning left while already off: a light that is off
 * stays off, instead of coming back on at the minimum and flickering on every further notch).
 */
function stepValue({ current, on, degrees, step = 10, min = 0, max = 100, minStep = 1, offAtMin = true }) {
  const notches = degrees / 30;
  if (notches < 0 && on === false) {return { value: Number.isFinite(current) ? current : min, noop: true };}
  const span = max - min;
  const base = on === false ? min : (Number.isFinite(current) ? current : min);
  let next = base + notches * (step / 100) * span;
  next = Math.round(next / minStep) * minStep;
  next = Math.min(max, Math.max(min, next));
  let turnOn;
  if (notches > 0 && on === false) {
    turnOn = true;
    if (next <= min) {next = Math.min(max, min + Math.max(minStep, (step / 100) * span));}
  } else if (notches < 0 && offAtMin && on !== false && base <= min) {
    // already at the bottom and still turning left: switch off
    turnOn = false;
  }
  return { value: next, turnOn };
}

/** Next value on the way from `from` to `to`: eases in (40 % of the rest per tick, at least `least`). */
function rampValue(from, to, least = 2, minStep = 1) {
  const diff = to - from;
  if (Math.abs(diff) <= least) {return to;}
  let move = Math.max(least, Math.abs(diff) * 0.4);
  move = Math.max(minStep, Math.round(move / minStep) * minStep);
  return Math.abs(move) >= Math.abs(diff) ? to : from + Math.sign(diff) * move;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Dial → one adjustable target. Keeps a goal (where the turns so far lead) and what the device
 * shows; with `smooth` the device is moved to the goal in small eased steps (one write per tick)
 * instead of one jump per notch. New turns move the goal while a ramp runs.
 */
class RotationBinding {
  /**
   * @param {object} o
   * @param {object} o.target config target
   * @param {object} o.platform gives tapoDevice(id), remote (HomeKitRemote), log
   */
  constructor({ target, platform, step = 10, offAtMin = true, smooth = true, tickMs = 70 }) {
    this.target = target;
    this.platform = platform;
    this.step = Number(step) || 10;
    this.offAtMin = offAtMin !== false;
    this.smooth = smooth !== false;
    this.tickMs = tickMs;
    this.pending = 0;
    this.busy = false;
    this.goal = null; // { value, on, at }: where the turns lead
    this.shown = null; // { value, on }: what was last written
  }

  rotate(degrees) {
    this.pending += degrees;
    if (!this.busy) {this.run();}
  }

  describe() {
    const t = this.target;
    return t.label || (t.type === 'tapo' ? `Tapo device ${t.id}` : `${t.bridge} ${t.aid}.${t.iid}`);
  }

  needsRamp() {
    const g = this.goal, s = this.shown;
    if (!g || !s) {return false;}
    if (g.on !== s.on) {return true;}
    return g.on !== false && g.value !== s.value;
  }

  async run() {
    this.busy = true;
    try {
      while (this.pending !== 0 || this.needsRamp()) {
        const t0 = Date.now();
        try {
          if (this.pending !== 0) {
            const deg = this.pending;
            this.pending = 0;
            await this.advance(deg);
          }
          if (this.needsRamp()) {await this.writeNext();}
        } catch (err) {
          this.goal = this.shown = null;
          this.platform.log.warn(`Rotation → ${this.describe()}: ${err.message}`);
          continue;
        }
        const wait = this.tickMs - (Date.now() - t0);
        if (this.needsRamp() && this.pending === 0 && wait > 0) {await sleep(wait);}
      }
    } finally {
      this.busy = false;
    }
  }

  /** Range of the target and whether it can be ramped at all. */
  range() {
    const t = this.target;
    if (t.type === 'tapo') {
      const dev = this.platform.tapoDevice(t.id);
      if (!dev) {throw new Error('device not found (not discovered yet?)');}
      const dimmable = dev.info && dev.info.brightness !== undefined;
      return { dev, dimmable, min: 1, max: 100, minStep: 1, hasOn: true };
    }
    if (t.kind === 'bool') {return { dimmable: false, hasOn: true };}
    return { dimmable: true, min: t.min ?? 0, max: t.max ?? 100, minStep: t.step || 1, hasOn: Boolean(t.onIid) };
  }

  /** Reads the current state when we have no recent one (the user may have changed it in Home). */
  async current(r) {
    if (this.goal && (this.busy && this.needsRamp() || Date.now() - this.goal.at < 1500)) {return;}
    const t = this.target;
    let value, on;
    if (t.type === 'tapo') {
      value = r.dev.info?.brightness;
      on = r.dev.info?.device_on;
    } else if (t.kind === 'bool') {
      on = Boolean(await this.platform.remote.get(t));
    } else {
      value = await this.platform.remote.get(t);
      on = t.onIid ? Boolean(await this.platform.remote.get({ ...t, iid: t.onIid })) : undefined;
    }
    this.goal = { value, on, at: Date.now() };
    this.shown = { value, on };
  }

  /** Moves the goal by a number of degrees. */
  async advance(deg) {
    const r = this.range();
    await this.current(r);
    const g = this.goal;
    if (!r.dimmable) {
      this.goal = { value: g.value, on: deg > 0, at: Date.now() };
      return;
    }
    const s = stepValue({ current: g.value, on: r.hasOn ? g.on : undefined, degrees: deg, step: this.step, min: r.min, max: r.max, minStep: r.minStep, offAtMin: this.offAtMin && r.hasOn });
    if (s.noop) {
      g.at = Date.now();
      return;
    }
    if (s.turnOn === false) {
      this.goal = { value: g.value, on: false, at: Date.now() };
    } else {
      if (s.turnOn && this.shown.on === false) {this.shown.value = r.min;} // fade in from the bottom
      this.goal = { value: s.value, on: r.hasOn ? true : undefined, at: Date.now() };
    }
  }

  /** One write towards the goal. */
  async writeNext() {
    const r = this.range();
    const t = this.target;
    const g = this.goal, sh = this.shown;
    if (g.on === false || !r.dimmable) {
      await this.writeOn(r, g.on);
      this.shown = { value: sh.value, on: g.on };
      if (!r.dimmable) {this.shown.value = g.value;}
      return;
    }
    const from = Number.isFinite(sh.value) ? sh.value : r.min;
    const next = this.smooth ? rampValue(from, g.value, Math.max(r.minStep, (r.max - r.min) * 0.02), r.minStep) : g.value;
    if (t.type === 'tapo') {
      const p = { device_on: true, brightness: next };
      await r.dev.setInfo(p);
      this.platform.deviceChanged(r.dev, p);
    } else {
      if (r.hasOn && sh.on === false) {await this.platform.remote.set({ ...t, iid: t.onIid }, true);}
      await this.platform.remote.set(t, next);
    }
    this.shown = { value: next, on: g.on };
  }

  async writeOn(r, on) {
    const t = this.target;
    if (t.type === 'tapo') {
      const write = r.dev.setInfo({ device_on: on });
      if (!on) {this.platform.deviceTurningOff?.(r.dev, write);}
      await write;
      this.platform.deviceChanged(r.dev, { device_on: on });
    } else if (t.kind === 'bool') {
      await this.platform.remote.set(t, on ? (t.char === 'B0' ? 1 : true) : (t.char === 'B0' ? 0 : false));
    } else {
      await this.platform.remote.set({ ...t, iid: t.onIid }, on);
    }
  }
}

/**
 * "Press" mode: every notch to the right switches target `right` on, every notch to the left
 * switches `left` on. Meant for momentary switches such as an IR "Brighter"/"Dimmer" button
 * from another plugin. Notches are sent one by one with a gap, capped per burst.
 */
class PressBinding {
  constructor({ right, left, platform, gapMs = 350, maxNotches = 6 }) {
    this.targets = { right: toList(right), left: toList(left) };
    this.platform = platform;
    this.gapMs = gapMs;
    this.maxNotches = maxNotches;
    this.queue = 0; // signed notches
    this.busy = false;
  }

  rotate(degrees) {
    const n = Math.round(degrees / 30) || Math.sign(degrees);
    this.queue = Math.max(-this.maxNotches, Math.min(this.maxNotches, this.queue + n));
    if (!this.busy) {this.flush();}
  }

  async flush() {
    this.busy = true;
    try {
      while (this.queue !== 0) {
        const dir = this.queue > 0 ? 'right' : 'left';
        this.queue -= Math.sign(this.queue);
        const list = this.targets[dir];
        if (!list.length) {continue;}
        const res = await Promise.allSettled(list.map((t) => this.press(t)));
        res.forEach((r, i) => {
          if (r.status === 'rejected') {this.platform.log.warn(`Turn ${dir} → ${list[i].label || 'target'}: ${r.reason?.message || r.reason}`);}
        });
        if (res.every((r) => r.status === 'rejected')) {this.queue = 0;}
        if (this.queue !== 0) {await new Promise((r) => setTimeout(r, this.gapMs));}
      }
    } finally {
      this.busy = false;
    }
  }

  describe() {
    const names = (l) => l.length ? l.map((t) => t.label || 'target').join(' + ') : 'nothing';
    return `right → ${names(this.targets.right)}, left → ${names(this.targets.left)}`;
  }

  async press(t) {
    if (t.type === 'tapo') {
      const dev = this.platform.tapoDevice(t.id);
      if (!dev) {throw new Error('device not found (not discovered yet?)');}
      await dev.setInfo({ device_on: true });
      this.platform.deviceChanged(dev, { device_on: true });
      return;
    }
    await this.platform.remote.set(t, t.char === 'B0' ? 1 : true);
  }
}

/** Several level targets on one dial: every target gets each notch, independently and in parallel. */
class GroupBinding {
  constructor(bindings) {
    this.bindings = bindings;
  }

  rotate(degrees) {
    for (const b of this.bindings) {b.rotate(degrees);}
  }

  describe() {
    return this.bindings.map((b) => b.describe()).join(' + ');
  }
}

/** A target, a list of targets, or nothing → a list without empty entries. */
function toList(x) {
  return !x ? [] : (Array.isArray(x) ? x : [x]).filter((t) => t && typeof t === 'object');
}

const targetKey = (t) => t.type === 'tapo' ? `tapo:${t.id}` : `hk:${t.bridge}:${t.aid}:${t.iid}`;

/**
 * Builds the binding a button's `rotate` config asks for, or null.
 * Level mode reads `targets` (list) and the older single `target`; press mode reads `right`/`left`
 * (each a target or a list).
 */
function createRotation(rotate, platform) {
  if (!rotate) {return null;}
  if (rotate.mode === 'press') {
    const right = toList(rotate.right), left = toList(rotate.left);
    return right.length || left.length ? new PressBinding({ right, left, platform }) : null;
  }
  const seen = new Set();
  const list = [...toList(rotate.targets), ...toList(rotate.target)].filter((t) => {
    const k = targetKey(t);
    return seen.has(k) ? false : seen.add(k);
  });
  const bindings = list.map((target) => new RotationBinding({ target, platform, step: rotate.step, offAtMin: rotate.offAtMin, smooth: rotate.smooth }));
  return !bindings.length ? null : bindings.length === 1 ? bindings[0] : new GroupBinding(bindings);
}

module.exports = { RotationBinding, PressBinding, GroupBinding, createRotation, stepValue, rampValue, toList };
