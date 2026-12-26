'use strict';
// A plug or relay that switched itself off to protect itself, or the charger behind it: HomeKit has no field for the
// reason, so it goes to the log, once each time. Values as in the Tapo app (EnumOverheatStatus and others).

const WHY = {
  overheat_status: { overheated: 'it is too hot', cool_down: 'it is cooling down' },
  overcurrent_status: { lifted: 'the current was too high' },
  power_protection_status: { overloaded: 'more power than the limit set in the Tapo app' },
  charging_status: { finished: 'charging has finished' },
};

/** Reasons that are new since the last reading. `seen` is kept by the caller: a Set. */
function newReasons(info, seen) {
  const now = [];
  for (const [field, values] of Object.entries(WHY)) {
    const why = values[info[field]];
    const key = `${field}:${info[field]}`;
    for (const k of [...seen]) {if (k.startsWith(`${field}:`) && k !== key) {seen.delete(k);}}
    if (why && !seen.has(key)) {
      seen.add(key);
      now.push(why);
    }
  }
  return now;
}

module.exports = { newReasons };
