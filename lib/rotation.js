'use strict';
// Turns S200 rotation into a change of something: the brightness of a Tapo/Kasa light, or any
// adjustable characteristic of any accessory on this Homebridge (via HomeKitRemote).
// HomeKit automations can't do "relative" changes, so this runs inside the plugin.
//
// One notch of the dial = 30°. A target's "step" is the change per notch, in % of its range.

/** New value for a range characteristic. */
function stepValue({ current, on, degrees, step = 10, min = 0, max = 100, minStep = 1, offAtMin = true }) {
  const notches = degrees / 30;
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

class RotationBinding {
  /**
   * @param {object} o
   * @param {object} o.target config target
   * @param {object} o.platform gives tapoDevice(id), remote (HomeKitRemote), log
   */
  constructor({ target, platform, step = 10, offAtMin = true }) {
    this.target = target;
    this.platform = platform;
    this.step = Number(step) || 10;
    this.offAtMin = offAtMin !== false;
    this.pending = 0;
    this.busy = false;
    this.cache = null; // { value, on, at }
  }

  /** Queue rotation; bursts of events are merged into one write. */
  rotate(degrees) {
    this.pending += degrees;
    if (!this.busy) {this.flush();}
  }

  async flush() {
    this.busy = true;
    try {
      while (this.pending !== 0) {
        const deg = this.pending;
        this.pending = 0;
        try {
          await (this.target.type === 'tapo' ? this.applyTapo(deg) : this.applyHomeKit(deg));
        } catch (err) {
          this.cache = null;
          this.platform.log.warn(`Rotation → ${this.describe()}: ${err.message}`);
        }
      }
    } finally {
      this.busy = false;
    }
  }

  describe() {
    const t = this.target;
    return t.label || (t.type === 'tapo' ? `Tapo device ${t.id}` : `${t.bridge} ${t.aid}.${t.iid}`);
  }

  fresh() {
    return this.cache && Date.now() - this.cache.at < 1500 ? this.cache : null;
  }

  async applyTapo(deg) {
    const dev = this.platform.tapoDevice(this.target.id);
    if (!dev) {throw new Error('device not found (not discovered yet?)');}
    const c = this.fresh() || { value: dev.info?.brightness, on: dev.info?.device_on };
    const dimmable = dev.info && dev.info.brightness !== undefined;
    if (!dimmable) {
      const on = deg > 0;
      await dev.setInfo({ device_on: on });
      this.cache = { value: c.value, on, at: Date.now() };
      this.platform.deviceChanged(dev, { device_on: on });
      return;
    }
    const r = stepValue({ current: c.value, on: c.on, degrees: deg, step: this.step, min: 1, max: 100, offAtMin: this.offAtMin });
    const p = r.turnOn === false ? { device_on: false } : { device_on: true, brightness: r.value };
    await dev.setInfo(p);
    this.cache = { value: r.turnOn === false ? c.value : r.value, on: r.turnOn === false ? false : true, at: Date.now() };
    this.platform.deviceChanged(dev, p);
  }

  async applyHomeKit(deg) {
    const t = this.target;
    const remote = this.platform.remote;
    if (t.kind === 'bool') {
      await remote.set(t, deg > 0 ? (t.char === 'B0' ? 1 : true) : (t.char === 'B0' ? 0 : false));
      return;
    }
    let c = this.fresh();
    if (!c) {
      const value = await remote.get(t);
      const on = t.onIid ? Boolean(await remote.get({ ...t, iid: t.onIid })) : undefined;
      c = { value, on };
    }
    const r = stepValue({ current: c.value, on: c.on, degrees: deg, step: this.step, min: t.min ?? 0, max: t.max ?? 100, minStep: t.step || 1, offAtMin: this.offAtMin && Boolean(t.onIid) });
    if (r.turnOn === false) {
      await remote.set({ ...t, iid: t.onIid }, false);
      this.cache = { value: c.value, on: false, at: Date.now() };
      return;
    }
    if (r.turnOn && t.onIid) {await remote.set({ ...t, iid: t.onIid }, true);}
    await remote.set(t, r.value);
    this.cache = { value: r.value, on: t.onIid ? true : undefined, at: Date.now() };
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
  const bindings = list.map((target) => new RotationBinding({ target, platform, step: rotate.step, offAtMin: rotate.offAtMin }));
  return !bindings.length ? null : bindings.length === 1 ? bindings[0] : new GroupBinding(bindings);
}

module.exports = { RotationBinding, PressBinding, GroupBinding, createRotation, stepValue, toList };
