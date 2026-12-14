'use strict';
const fs = require('node:fs');
const { TapoHubPlatform, PLUGIN, PLATFORM } = require('./platform');
const { adoptCachedAccessories } = require('./lib/migrate');

module.exports = (api) => {
  // Before Homebridge reads this child bridge's cache: take over homebridge-kasa-python's
  // accessories after a move (see lib/migrate.js). Never fails the plugin load.
  try {
    const config = JSON.parse(fs.readFileSync(api.user.configPath(), 'utf8'));
    adoptCachedAccessories(api.user.storagePath(), config, (m) => console.log(`[Tapo Hub] ${m}`));
  } catch {}
  api.registerPlatform(PLUGIN, PLATFORM, TapoHubPlatform);
};
