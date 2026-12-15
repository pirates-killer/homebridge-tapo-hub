// Backend of the Tapo Hub settings page. Runs inside the Homebridge UI (admin login required),
// never inside the bridge. Talks to devices on the LAN directly with its own short sessions.

import { HomebridgePluginUiServer } from '@homebridge/plugin-ui-utils';
import { createRequire } from 'node:module';
import path from 'node:path';
import crypto from 'node:crypto';

const require = createRequire(import.meta.url);
const { discover } = require('../lib/discovery');
const { createDevice, kindOf, unsupportedReason } = require('../lib/device');
const { HubWatcher } = require('../lib/hubwatch');
const { HomeKitRemote } = require('../lib/homekit-remote');
const { findKasa, migrateConfig } = require('../lib/migrate');
const { packageDir } = require('../lib/matter/load');
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const md5Upper = (s) => crypto.createHash('md5').update(String(s)).digest('hex').toUpperCase();
const clean = (accounts) => (accounts || []).filter((a) => a && a.email && a.password)
  .map((a) => ({ email: String(a.email).trim(), password: String(a.password), name: a.name || a.email }));

class TapoHubUiServer extends HomebridgePluginUiServer {
  constructor() {
    super();
    this.devices = new Map();
    this.watcher = null;

    // "Find devices": discovery + a local login to each device to read its name.
    this.onRequest('/discover', async ({ accounts, sweep = true, hosts = [] } = {}) => {
      const acc = clean(accounts);
      const found = await discover({ timeoutMs: 3500, sweep, hosts });
      const out = await Promise.all(found.map((rec) => this.describe(rec, acc)));
      out.sort((a, b) => (a.kind === 'hub') - (b.kind === 'hub') || String(a.name).localeCompare(String(b.name)));
      return { ok: true, devices: out, accounts: acc.map((a) => ({ email: a.email, devices: out.filter((d) => d.account === a.email).length })) };
    });

    // Live button tester: pushes 'button' events while the page is open.
    this.onRequest('/watch/start', async ({ hubId, accounts } = {}) => {
      this.stopWatch();
      const hub = this.devices.get(hubId);
      if (!hub) {return { ok: false, error: 'find devices first' };}
      hub.transport.accounts = clean(accounts);
      const kids = await hub.getChildren();
      const w = new HubWatcher(hub, { intervalMs: 400 });
      for (const k of kids) {
        if (['button', 'motion'].includes(kindOf({ model: k.model, category: k.category }))) {w.watch(k.device_id);}
      }
      w.on('event', (ev) => this.pushEvent('button', { childId: ev.childId, type: ev.type, degrees: ev.degrees || 0, at: Date.now() }));
      w.on('error', () => {});
      w.start();
      this.watcher = w;
      setTimeout(() => {if (this.watcher === w) {this.stopWatch();}}, 10 * 60_000);
      return { ok: true };
    });
    this.onRequest('/watch/stop', async () => {
      this.stopWatch();
      return { ok: true };
    });

    // Everything on this Homebridge a dial can drive.
    this.onRequest('/homekit/targets', async ({ configPath } = {}) => {
      const remote = new HomeKitRemote({ configPath: configPath || path.join(this.homebridgeStoragePath, 'config.json') });
      const { targets, errors } = await remote.targets();
      return { ok: true, targets, errors };
    });

    // Matter fast lane: what the bridge last wrote (lib/matter/fastlane.js)
    this.onRequest('/matter/status', async () => {
      try {
        return JSON.parse(fs.readFileSync(path.join(this.homebridgeStoragePath, 'tapo-hub', 'matter', 'fastlane.json'), 'utf8')).status || {};
      } catch {
        return {};
      }
    });

    // The Matter side of the bridge this plugin runs on: on/off, pairing code + QR, connected apps.
    this.onRequest('/matter/bridge', async () => {
      const config = this.readConfig();
      const block = (config.platforms || []).find((p) => p.platform === 'TapoHub') || {};
      const bridge = block._bridge || config.bridge || {};
      const child = Boolean(block._bridge);
      const enabled = Boolean(bridge.matter && bridge.matter.enabled !== false);
      const out = { child, enabled, bridgeName: bridge.name || 'Homebridge', commissioned: false, apps: [] };
      const id = String(bridge.username || '').replace(/:/g, '').toUpperCase();
      try {
        const c = JSON.parse(fs.readFileSync(path.join(this.homebridgeStoragePath, 'matter', id, 'commissioning.json'), 'utf8'));
        out.running = true;
        out.commissioned = Boolean(c.commissioned);
        out.manualPairingCode = c.manualPairingCode;
        out.qr = qrMatrix(c.qrCode, this.homebridgeStoragePath);
        const vendors = { 4937: 'Apple Home', 4996: 'Apple Home', 24582: 'Google Home', 4362: 'SmartThings', 4631: 'Alexa', 4939: 'Home Assistant' };
        out.apps = [...new Set((c.fabrics || []).map((f) => vendors[f.rootVendorId] || f.label || `app ${f.rootVendorId}`))];
      } catch {}
      return out;
    });

    // "Pair now": hand the code to the running bridge (it checks for this file every 2 s)
    this.onRequest('/matter/pair', async ({ code } = {}) => {
      const digits = String(code || '').replace(/[^0-9]/g, '');
      if (digits.length !== 11 && digits.length !== 21) {return { ok: false, error: 'A pairing code has 11 digits.' }; }
      const dir = path.join(this.homebridgeStoragePath, 'tapo-hub', 'matter');
      if (!fs.existsSync(path.join(dir, 'fastlane.json'))) {return { ok: false, error: 'The fast lane is not running yet: tick "Use the Matter fast lane", press Save and restart the Tapo Hub bridge first.' };}
      fs.writeFileSync(path.join(dir, 'pair-request.json'), JSON.stringify({ code: digits, at: Date.now() }), { mode: 0o600 });
      return { ok: true };
    });

    // Moving from homebridge-kasa-python (see lib/migrate.js).
    this.onRequest('/kasa/check', async () => {
      const k = findKasa(this.readConfig());
      return k ? { found: true, childBridge: k.childBridge, bridgeName: k.bridgeName, hasLogin: k.hasLogin, email: k.email } : { found: false };
    });
    this.onRequest('/kasa/move', async () => {
      const file = this.homebridgeConfigPath;
      const config = this.readConfig();
      const next = migrateConfig(config);
      const dir = path.join(this.homebridgeStoragePath, 'tapo-hub', 'backups');
      fs.mkdirSync(dir, { recursive: true });
      const backup = path.join(dir, `config-before-kasa-move-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
      fs.copyFileSync(file, backup);
      const mode = fs.statSync(file).mode & 0o777;
      fs.writeFileSync(`${file}.tapo-hub-tmp`, JSON.stringify(next, null, 4), { mode });
      fs.renameSync(`${file}.tapo-hub-tmp`, file);
      return { ok: true, backup, block: next.platforms.find((p) => p.platform === 'TapoHub') };
    });

    this.ready();
  }

  readConfig() {
    return JSON.parse(fs.readFileSync(this.homebridgeConfigPath, 'utf8'));
  }

  stopWatch() {
    if (this.watcher) {this.watcher.stop();}
    this.watcher = null;
  }

  async describe(rec, accounts) {
    const kind = kindOf(rec);
    const ownerAccount = rec.owner ? accounts.find((a) => md5Upper(a.email) === rec.owner) : null;
    const d = {
      id: rec.id, ip: rec.ip, mac: rec.mac, model: rec.model, family: rec.family, protocol: rec.protocol, kind,
      name: rec.name || null, account: ownerAccount ? ownerAccount.email : null, status: 'ok', children: [],
    };
    if (kind === 'camera') {
      d.status = 'camera';
      return d;
    }
    const dev = createDevice(rec, { accounts, timeoutMs: 4000 });
    if (!dev.supported) {
      d.status = 'unsupported';
      d.error = unsupportedReason(rec);
      return d;
    }
    try {
      const info = await dev.getInfo();
      d.name = info.nickname || d.name;
      d.on = info.device_on;
      if (dev.accountIndex !== null && dev.accountIndex >= 0) {d.account = accounts[dev.accountIndex].email;}
      if (kind === 'hub') {
        this.devices.set(rec.id, dev);
        d.children = (await dev.getChildren()).map((c) => ({
          id: c.device_id, model: c.model, name: c.nickname || c.model,
          kind: kindOf({ model: c.model, category: c.category }), lowBattery: Boolean(c.at_low_battery), online: c.status !== 'offline',
        }));
      }
    } catch (err) {
      d.status = err.code === 'NO_ACCOUNT' ? 'no-account' : 'error';
      d.error = err.message;
    }
    return d;
  }
}

/** QR modules (rows of 0/1) for a Matter "MT:…" payload, using Homebridge's own QR code library. */
function qrMatrix(text, storagePath) {
  if (!text) {return null;}
  const dirs = [path.join(storagePath, 'node_modules', 'homebridge'), packageDir(path.dirname(fileURLToPath(import.meta.url)), 'homebridge')].filter(Boolean);
  for (const hb of dirs) {
    const q = packageDir(hb, 'qrcode-terminal');
    if (!q) {continue;}
    try {
      const QRCode = require(path.join(q, 'vendor', 'QRCode'));
      const ECL = require(path.join(q, 'vendor', 'QRCode', 'QRErrorCorrectLevel'));
      const code = new QRCode(-1, ECL.M);
      code.addData(text);
      code.make();
      return code.modules.map((row) => row.map((m) => (m ? 1 : 0)).join(''));
    } catch {}
  }
  return null;
}

(() => new TapoHubUiServer())();
