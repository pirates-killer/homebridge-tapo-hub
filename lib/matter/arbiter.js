'use strict';
// When the fast lane is on, every turn reaches the plugin twice: at once over Matter and 1-3 s
// later from the hub's trigger log. Matter wins; the log only counts when Matter has been silent
// for that button (fast lane down, or a turn Matter missed), so turning never stops working.

class RotationArbiter {
  constructor({ windowMs = 8000, now = Date.now } = {}) {
    this.windowMs = windowMs;
    this.now = now;
    this.last = new Map(); // childId -> time of last Matter turn
  }

  matterTurn(childId) {
    this.last.set(childId, this.now());
  }

  /** Should a turn read from the trigger log be applied? */
  useLogTurn(childId) {
    const t = this.last.get(childId);
    return !(t && this.now() - t < this.windowMs);
  }
}

module.exports = { RotationArbiter };
