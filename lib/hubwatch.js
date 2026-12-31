'use strict';
// Watches the trigger logs of hub children (S200 buttons, T100 motion, doors, leaks, presence). Tapo hubs have no local
// push: even the official app polls get_trigger_logs when it talks to a hub locally. Each entry has
// an increasing id, used as a cursor so events are emitted exactly once and in order.

const { EventEmitter } = require('node:events');

// How many entries to ask for. A dial turned fast gives more than ten between two looks, so when a whole page
// is new there may be more behind it. Not after the hub was away: that would play back a list of old turns.
const PAGES = [10, 50, 200];
const CATCH_UP_MS = 10_000;
const SENSORS = new Set(['contact', 'leak', 'presence']); // nothing is lost between two looks, the log keeps it
const SENSOR_MS = 800;
const REFUSED_MS = 60_000; // a button the hub has no log for (taken off the hub): asked again after this

// Sensors that report a state write each change here, sooner than the hub's list shows it and also when it lasted
// only a moment. In the words of the list.
const STATES = {
  open: { state: { open: true } }, close: { state: { open: false } }, // keepOpen: "still open", nothing new
  waterleak: { state: { water_leak_status: 'water_leak' } }, waterdry: { state: { water_leak_status: 'water_dry' } },
  humanpresence: { state: { human_presence: true } }, humanabsence: { state: { human_presence: false } },
};

/**
 * Turns a raw log entry into an event: single | double | rotate | motion | state (a sensor's own state changed) | other.
 * Rotation: params.rotate_deg, positive = clockwise.
 */
function normaliseEntry(e) {
  const name = String(e.event || '').toLowerCase().replace(/[_\s-]/g, '');
  const p = e.params || {};
  if (name === 'singleclick') {return { type: 'single' };}
  if (name === 'doubleclick') {return { type: 'double' };}
  if (name === 'rotation') {
    const deg = Number(p.rotate_deg ?? p.rotation_degrees ?? 0);
    return { type: 'rotate', degrees: Number.isFinite(deg) ? deg : 0 };
  }
  if (name === 'motion') {return { type: 'motion' };}
  if (STATES[name]) {return { type: 'state', ...STATES[name] };}
  return { type: 'other', name: e.event };
}

/**
 * New entries since the cursor, oldest first. Returns { events, cursor }.
 * The first call (cursor null) only sets the baseline, so old presses never replay at startup.
 * If ids went backwards (hub reset its log), re-baseline.
 */
function newEntries(logs, cursor) {
  const sorted = [...(logs || [])].filter((l) => Number.isFinite(l.id)).sort((a, b) => a.id - b.id);
  const newest = sorted.length ? sorted[sorted.length - 1].id : null;
  if (cursor === null || cursor === undefined) {
    return { events: [], cursor: newest ?? 0 };
  }
  if (newest !== null && newest < cursor) {
    return { events: [], cursor: newest };
  }
  const fresh = sorted.filter((l) => l.id > cursor);
  return { events: fresh, cursor: newest !== null ? Math.max(newest, cursor) : cursor };
}

class HubWatcher extends EventEmitter {
  /**
   * @param {import('./device').TapoDevice} hub
   * @param {object} o
   * @param {number} [o.intervalMs] poll interval per round
   * @param {(msg:string)=>void} [o.debug]
   */
  constructor(hub, { intervalMs = 400, hotMs = 4000, hotGapMs = 60, debug = () => {} } = {}) {
    super();
    this.hub = hub;
    this.intervalMs = Math.max(150, intervalMs);
    // after a child reports something, follow it closely for a moment (double press, dial spin),
    // while the others keep their normal interval
    this.hotMs = hotMs;
    this.hotGapMs = hotGapMs;
    this.lastFull = 0;
    this.children = new Map(); // id -> { cursor, kind }
    this.debug = debug;
    this.timer = null;
    this.running = false;
    this.failures = 0;
  }

  watch(childId, kind) {
    if (!this.children.has(childId)) {this.children.set(childId, { cursor: null, kind, hotUntil: 0, at: 0 });}
  }

  start() {
    if (this.running) {return;}
    this.running = true;
    const loop = async () => {
      if (!this.running) {return;}
      const t0 = Date.now();
      const full = t0 - this.lastFull >= this.intervalMs - 20;
      if (full) {this.lastFull = t0;}
      await this.pollOnce(full ? null : (st) => st.hotUntil > t0);
      // back off while the hub is unreachable (max 10 s), never give up
      if (this.failures) {
        this.timer = setTimeout(loop, Math.min(10_000, this.intervalMs * 2 ** Math.min(this.failures, 5)));
        return;
      }
      const now = Date.now();
      const hot = [...this.children.values()].some((st) => st.hotUntil > now);
      const nextFull = this.lastFull + this.intervalMs - now;
      this.timer = setTimeout(loop, Math.max(hot ? 0 : 50, hot ? Math.min(this.hotGapMs, nextFull) : nextFull));
    };
    loop();
  }

  stop() {
    this.running = false;
    clearTimeout(this.timer);
  }

  /** The newest entries of one child, enough of them to reach the last one seen. */
  async entries(id, st) {
    let logs = [];
    for (const size of PAGES) {
      logs = await this.hub.triggerLogs(id, size, { timeoutMs: 3000 });
      if (st.cursor === null || logs.length < size || logs.some((l) => l.id <= st.cursor) || Date.now() - st.at > CATCH_UP_MS) {break;}
    }
    return logs;
  }

  async pollOnce(only) {
    for (const [id, st] of this.children) {
      if ((only && !only(st)) || st.skipUntil > Date.now() || (SENSORS.has(st.kind) && Date.now() - st.at < SENSOR_MS)) {continue;}
      try {
        const { events, cursor } = newEntries(await this.entries(id, st), st.cursor);
        st.cursor = cursor;
        const first = !st.at;
        st.at = Date.now();
        if (this.failures >= 3) {this.emit('online');} // only after an 'offline' was reported
        this.failures = 0;
        if (first) {this.emit('listening', id);}
        if (events.length && st.kind !== 'motion' && !SENSORS.has(st.kind)) {st.hotUntil = Date.now() + this.hotMs;}
        for (const e of events) {
          const ev = { childId: id, id: e.id, timestamp: e.timestamp, raw: e, ...normaliseEntry(e) };
          this.debug(`hub event ${id.slice(-6)} ${ev.type}${ev.degrees ? ` ${ev.degrees}°` : ''} (#${e.id})`);
          this.emit('event', ev);
        }
      } catch (err) {
        if (typeof err.code === 'number') { // the hub answered, it's about this one only: the others go on
          st.skipUntil = Date.now() + REFUSED_MS;
          this.debug(`hub: no log for ${id.slice(-6)} (${err.message})`);
          continue;
        }
        this.failures++;
        if (this.failures === 3) {this.emit('offline', err);}
        this.emit('error', err);
        break;
      }
    }
  }
}

module.exports = { HubWatcher, newEntries, normaliseEntry };
