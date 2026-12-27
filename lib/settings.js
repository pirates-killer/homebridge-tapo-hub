'use strict';
// The settings as the rest of the plugin expects them. The settings page writes them correctly, but a config
// edited by hand can hold anything: whatever can't be used is left out and named in the log, the rest works.

const LISTS = { accounts: 'object', devices: 'object', buttons: 'object', cameraAccounts: 'object', cameras: 'object', hosts: 'host', _testDevices: 'object', _testCameras: 'object' };
const NUMBERS = ['pollSeconds', 'buttonPollMs', 'discoverySeconds', 'powerThreshold', 'motionClearSeconds', 'cameraMotionHoldSeconds', 'cameraMotionRefreshMinutes'];
const TEXTS = ['ffmpegPath', 'homebridgeConfigPath'];

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const isText = (x) => typeof x === 'string';
const usable = { object: isObject, host: (x) => (isText(x) && x.trim() !== '') || (isObject(x) && isText(x.address)) };

/** One target, a list of them, or nothing: only entries that are objects. */
const targets = (x) => (Array.isArray(x) ? x : [x]).filter(isObject);

/** @returns {{ config: object, ignored: string[] }} a cleaned copy, and the names of settings that were left out */
function cleanSettings(raw) {
  const config = isObject(raw) ? { ...raw } : {};
  const ignored = [];
  const drop = (key) => {
    delete config[key];
    ignored.push(key);
  };
  const set = (key) => config[key] !== undefined && config[key] !== null;
  for (const [key, kind] of Object.entries(LISTS)) {
    if (config[key] === null) {delete config[key];}
    if (!set(key)) {continue;}
    if (!Array.isArray(config[key])) {
      drop(key);
      continue;
    }
    const good = config[key].filter(usable[kind]);
    if (good.length < config[key].length) {ignored.push(`${key} (${config[key].length - good.length} of ${config[key].length})`);}
    config[key] = good;
  }
  for (const key of NUMBERS) {
    if (config[key] === null || config[key] === '') {delete config[key];}
    if (!set(key)) {continue;}
    const n = Number(config[key]);
    if (typeof config[key] === 'object' || typeof config[key] === 'boolean' || !Number.isFinite(n) || n < 0) {drop(key);} else {config[key] = n;}
  }
  for (const key of TEXTS) {if (set(key) && !isText(config[key])) {drop(key);}}
  if (set('matterFastLane') && !isObject(config.matterFastLane)) {drop('matterFastLane');}
  for (const [i, b] of (config.buttons || []).entries()) {
    if (b.rotate === undefined || b.rotate === null) {continue;}
    if (!isObject(b.rotate)) {
      ignored.push(`buttons[${i}].rotate`);
      config.buttons[i] = { ...b, rotate: undefined };
      continue;
    }
    const rotate = { ...b.rotate };
    for (const key of ['target', 'targets', 'right', 'left']) {
      if (rotate[key] === undefined || rotate[key] === null) {continue;}
      const list = targets(rotate[key]);
      if (list.length < (Array.isArray(rotate[key]) ? rotate[key].length : 1)) {ignored.push(`buttons[${i}].rotate.${key}`);}
      rotate[key] = key === 'target' ? list[0] : list;
    }
    config.buttons[i] = { ...b, rotate };
  }
  return { config, ignored };
}

/**
 * Options that are ticked one by one are a list of ids: effects ["L2"], positions ["1", "3"], homeSettings ["nightVision"].
 * "all" (or just `true`) is every one of them, also those that come later.
 */
const anyTicked = (list) => list === true || (Array.isArray(list) && list.length > 0);
const isTicked = (list, id) => list === true || (Array.isArray(list) && list.some((x) => x === 'all' || String(x) === String(id)));

module.exports = { cleanSettings, anyTicked, isTicked };
