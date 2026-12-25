'use strict';
// Matter wants a lifetime energy total that only goes up. Tapo plugs only report "today" and
// "this month", so the plugin keeps its own total per plug: it adds whatever "today" grew by,
// and when "today" starts over (new day) it adds the new day's value from zero.

const fs = require('node:fs');
const path = require('node:path');

class EnergyCounter {
  constructor(saved) {
    this.totalWh = Number(saved && saved.totalWh) || 0;
    this.lastToday = saved && Number.isFinite(saved.lastToday) ? saved.lastToday : null;
    this.started = Boolean(saved && saved.started);
  }

  /** Feed one reading; returns the lifetime total in Wh. */
  update({ todayWh, monthWh }) {
    if (!Number.isFinite(todayWh)) {return this.totalWh;}
    if (!this.started) {
      // first reading ever: start from this month's use so the Energy view isn't empty
      this.totalWh = Number.isFinite(monthWh) ? monthWh : todayWh;
      this.started = true;
    } else if (this.lastToday === null) {
      this.totalWh += 0;
    } else if (todayWh >= this.lastToday) {
      this.totalWh += todayWh - this.lastToday;
    } else {
      this.totalWh += todayWh; // a new day began
    }
    this.lastToday = todayWh;
    return this.totalWh;
  }

  toJSON() {
    return { totalWh: this.totalWh, lastToday: this.lastToday, started: this.started };
  }
}

/** All counters of this bridge, saved in tapo-hub/energy.json (at most every few minutes). */
class EnergyStore {
  constructor(file) {
    this.file = file;
    this.counters = new Map();
    this.written = '';
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const [id, v] of Object.entries(data.plugs || {})) {this.counters.set(id, new EnergyCounter(v));}
    } catch {}
  }

  counter(id) {
    let c = this.counters.get(id);
    if (!c) {
      c = new EnergyCounter(null);
      this.counters.set(id, c);
      setTimeout(() => this.save(), 15_000).unref?.(); // keep the starting point early
    }
    return c;
  }

  /** Writes the totals when they have changed. After a power cut they go on from the last time: a total may never go back. */
  save() {
    const plugs = Object.fromEntries(this.counters);
    const now = JSON.stringify(plugs);
    if (now === this.written || !this.counters.size) {return;}
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(`${this.file}.tmp`, JSON.stringify({ savedAt: new Date().toISOString(), plugs }, null, 2));
      fs.renameSync(`${this.file}.tmp`, this.file);
      this.written = now;
    } catch {}
  }
}

module.exports = { EnergyCounter, EnergyStore };
