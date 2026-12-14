'use strict';
// Moving from homebridge-kasa-python without losing anything in the Home app.
//
// Accessories here have the same HomeKit identity as in kasa-python (uuid of the device id). When
// the TapoHub block takes over kasa-python's child bridge (same username and port), the only other
// thing to change is the owner of that bridge's cached accessories. A child bridge loads the plugin
// before it reads its cache from disk, so adoptCachedAccessories() runs at plugin load.

const fs = require('node:fs');
const path = require('node:path');

const KASA_PLUGIN = 'homebridge-kasa-python';
const KASA_PLATFORM = 'KasaPython';

const bridgeFileId = (username) => String(username || '').replace(/:/g, '').toUpperCase();

/** The KasaPython block of a Homebridge config, with what moving it means. */
function findKasa(config) {
  const platforms = (config && config.platforms) || [];
  const index = platforms.findIndex((p) => p && p.platform === KASA_PLATFORM);
  if (index < 0) {return null;}
  const k = platforms[index];
  return {
    index,
    childBridge: Boolean(k._bridge && k._bridge.username),
    bridgeName: k._bridge ? k._bridge.name || 'Homebridge Kasa Python' : null,
    hasLogin: Boolean(k.username && k.password),
    email: k.username || null,
  };
}

/**
 * New config: the KasaPython block replaced by a TapoHub block (merged into an existing one, if
 * any) that keeps kasa-python's child bridge and login. Does not touch anything else.
 */
function migrateConfig(config) {
  const out = JSON.parse(JSON.stringify(config));
  const k = findKasa(out);
  if (!k) {throw new Error('No homebridge-kasa-python platform in this config.');}
  const kasa = out.platforms[k.index];
  const existingIndex = out.platforms.findIndex((p) => p && p.platform === 'TapoHub');
  const hub = existingIndex >= 0 ? out.platforms[existingIndex] : { platform: 'TapoHub', name: 'Tapo Hub' };
  hub.accounts = Array.isArray(hub.accounts) ? hub.accounts : [];
  if (kasa.username && kasa.password && !hub.accounts.some((a) => String(a.email).toLowerCase() === String(kasa.username).toLowerCase())) {
    hub.accounts.unshift({ name: 'Me', email: kasa.username, password: kasa.password });
  }
  if (kasa.powerThreshold !== undefined && hub.powerThreshold === undefined) {hub.powerThreshold = kasa.powerThreshold;}
  if (kasa._bridge) {hub._bridge = { ...kasa._bridge, name: 'Tapo Hub' };}
  out.platforms[k.index] = hub;
  if (existingIndex >= 0) {out.platforms.splice(existingIndex, 1);}
  return out;
}

/**
 * Hands kasa-python's cached accessories on this plugin's child bridge to this plugin. Only when
 * kasa-python is no longer configured, so it can never take accessories from a running kasa-python.
 * Returns the number adopted.
 */
function adoptCachedAccessories(storagePath, config, log = () => {}) {
  if (!config || findKasa(config)) {return 0;}
  const hub = (config.platforms || []).find((p) => p && p.platform === 'TapoHub');
  if (!hub || !hub._bridge || !hub._bridge.username) {return 0;}
  const file = path.join(storagePath, 'accessories', `cachedAccessories.${bridgeFileId(hub._bridge.username)}`);
  let cached;
  try {
    cached = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return 0;
  }
  if (!Array.isArray(cached)) {return 0;}
  let n = 0;
  for (const acc of cached) {
    if (acc && acc.plugin === KASA_PLUGIN) {
      acc.plugin = 'homebridge-tapo-hub';
      acc.platform = 'TapoHub';
      n++;
    }
  }
  if (!n) {return 0;}
  fs.copyFileSync(file, `${file}.before-tapo-hub`);
  const tmp = `${file}.tmp-tapo-hub`;
  fs.writeFileSync(tmp, JSON.stringify(cached));
  fs.renameSync(tmp, file);
  log(`Took over ${n} accessory(ies) from homebridge-kasa-python: rooms, scenes and automations stay as they were.`);
  return n;
}

module.exports = { findKasa, migrateConfig, adoptCachedAccessories, bridgeFileId, KASA_PLUGIN };
