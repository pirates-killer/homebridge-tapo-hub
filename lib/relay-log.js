'use strict';
// The relay log: what a device with several relays reports and answers, for devices nobody on the
// project owns. On by default in beta versions, off in normal ones ("relayLog" in the settings).
// People post these lines in public issues, so ids, names, network and location never get in.

const PRIVATE = /(_id|mac|ssid|nickname|ip|region|owner|avatar|location_info|email|password|token|key|lang|time_diff)$|^(latitude|longitude|la|lo|specs)$/i;
// change all the time and say nothing about the relay's state
const NOISE = new Set(['on_time', 'auto_off_remain_time', 'rssi', 'signal_level', 'current_power', 'local_time', 'today_runtime', 'month_runtime']);

/** A copy without anything personal: private fields are left out, long texts are cut. */
function sanitize(v, depth = 0) {
  if (Array.isArray(v)) {return depth > 5 ? '[…]' : v.slice(0, 20).map((x) => sanitize(x, depth + 1));}
  if (v && typeof v === 'object') {
    if (depth > 5) {return '{…}';}
    return Object.fromEntries(Object.entries(v).filter(([k]) => !PRIVATE.test(k)).map(([k, x]) => [k, sanitize(x, depth + 1)]));
  }
  if (typeof v === 'string') {
    // addresses and ids can also sit in a field we don't know yet
    if (/(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}|\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f]{12,}|@/i.test(v)) {return '(hidden)';}
    return v.length > 60 ? `${v.slice(0, 60)}…` : v;
  }
  return v;
}

/** Fields that differ between two readings, without the ones that always change. */
function changes(before, after) {
  const a = sanitize(before || {}), b = sanitize(after || {});
  const out = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!NOISE.has(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k])) {out[k] = b[k] === undefined ? null : b[k];}
  }
  return Object.keys(out).length ? out : null;
}

const isBeta = (version) => String(version).includes('-');

module.exports = { sanitize, changes, isBeta };
