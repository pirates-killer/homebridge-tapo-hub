// Backend of the Tapo Hub settings page. Runs inside the Homebridge UI (admin login required),
// never inside the bridge. Talks to devices on the LAN directly with its own short sessions.

import { HomebridgePluginUiServer } from '@homebridge/plugin-ui-utils';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { discover } = require('../lib/discovery');
const { createDevice, kindOf, ownerIndex, unsupportedReason } = require('../lib/device');
const { HubWatcher } = require('../lib/hubwatch');
const { HomeKitRemote } = require('../lib/homekit-remote');
const { findKasa, migrateConfig } = require('../lib/migrate');
const { packageDir } = require('../lib/matter/load');
const { wsDiscover, OnvifClient } = require('../lib/camera/onvif');
const { CameraStreamer, probeFfmpeg, ffmpegHelp } = require('../lib/camera/stream');
const { Relay, relayKind, usedRelays, relayNames, mayHaveRelays } = require('../lib/relays');
const { installCommand } = require('../lib/camera/ffmpeg-fix');
const { lightEffects, remoteKeys } = require('../accessories/extras');
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const cleanCam = (accounts) => (accounts || []).filter((a) => a && a.username && a.password)
  .map((a) => ({ name: a.name || a.username, username: String(a.username).trim(), password: String(a.password) }));
const clean = (accounts) => (accounts || []).filter((a) => a && a.email && a.password)
  .map((a) => ({ email: String(a.email).trim(), password: String(a.password), name: a.name || a.email }));

class TapoHubUiServer extends HomebridgePluginUiServer {
  constructor() {
    super();
    this.devices = new Map();
    this.watcher = null;

    // "Find devices": discovery + a local login to each device to read its name.
    this.onRequest('/discover', async ({ accounts, sweep = true, hosts = [], olderLogin = [] } = {}) => {
      const acc = clean(accounts);
      const found = await discover({ timeoutMs: 3500, sweep, hosts });
      const out = await Promise.all(found.map((rec) => this.describe(rec, acc, olderLogin.includes(rec.id))));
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

    // Cameras: ONVIF discovery, then each Camera Account is tried once on each Tapo camera.
    this.onRequest('/cameras/scan', async ({ accounts } = {}) => {
      const accs = cleanCam(accounts);
      const found = (await wsDiscover({ timeoutMs: 2500, hosts: this.knownCameraIps() }))
        .filter((f) => /tp-?link|tapo|^C\d{3}|^TC\d|^D[12]\d{2}|^TD\d{2}/i.test(`${f.name} ${f.hardware}`));
      const cameras = [];
      for (const f of found) {
        const cam = { ip: f.ip, port: f.port, model: f.hardware || f.name, status: accs.length ? 'refused' : 'needs-account' };
        for (const a of accs) {
          const c = new OnvifClient({ host: f.ip, port: f.port, username: a.username, password: a.password, timeoutMs: 4000 });
          try {
            await c.syncClock();
            const info = await c.deviceInfo();
            Object.assign(cam, { mac: await c.mac(), model: (info.model || cam.model || '').replace(/^Tapo\s+/i, ''), firmware: info.firmware, account: a.username, status: 'ok' });
            break;
          } catch (err) {
            if (err.code !== 'AUTH') {Object.assign(cam, { status: 'error', error: err.message }); break;}
          }
        }
        cameras.push(cam);
      }
      return { cameras, running: this.cameraState() };
    });
    this.onRequest('/cameras/status', async () => this.cameraState());
    // Is there an ffmpeg that runs? Tested now, so the page also sees that a fix worked; `restart`:
    // the bridge started without one, so the cameras get it at the next restart.
    this.onRequest('/cameras/ffmpeg', async ({ path: preferred } = {}) => {
      const tried = [];
      this.ffmpeg = await probeFfmpeg(preferred, { tried });
      if (this.ffmpeg) {return { ok: true, restart: this.cameraState().ffmpeg === null };}
      return { ok: false, problem: ffmpegHelp(tried), command: installCommand(tried) };
    });
    this.onRequest('/cameras/snapshot', async ({ ip, account } = {}) => {
      const a = cleanCam([account])[0];
      if (!a || !ip) {throw new Error('pick a camera first');}
      const tried = [];
      this.ffmpeg = this.ffmpeg || await probeFfmpeg(this.readTapoBlock().ffmpegPath, { tried });
      if (!this.ffmpeg) {throw new Error(`${ffmpegHelp(tried)} Live view and pictures need it.`);}
      const st = new CameraStreamer({ hap: null, cam: { name: ip, ip, username: a.username, password: a.password }, ffmpeg: this.ffmpeg, log: { debug() {} }, settings: { recording: false } });
      try {
        const jpg = await st.snapshot(640);
        return { jpeg: jpg.toString('base64') };
      } finally {
        st.stopAll(); // close the camera stream now: the camera serves it to one viewer only
      }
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

  /** What the running plugin knows about cameras (tapo-hub/cameras.json, no passwords). */
  cameraState() {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.homebridgeStoragePath, 'tapo-hub', 'cameras.json'), 'utf8'));
    } catch {
      return { cameras: [] };
    }
  }

  knownCameraIps() {
    return (this.cameraState().cameras || []).map((c) => c.ip).filter(Boolean);
  }

  readTapoBlock() {
    try {
      return (this.readConfig().platforms || []).find((p) => p.platform === 'TapoHub') || {};
    } catch {
      return {};
    }
  }

  readConfig() {
    return JSON.parse(fs.readFileSync(this.homebridgeConfigPath, 'utf8'));
  }

  stopWatch() {
    if (this.watcher) {this.watcher.stop();}
    this.watcher = null;
  }

  /** Which of the optional switches this device can have (platform.js, setupExtras). */
  async extrasOf(dev, kind, info) {
    const can = [];
    const more = {};
    if (kind === 'kasa-plug' && info.raw?.led_off !== undefined) {can.push('led');}
    if (['plug', 'switch', 'hub'].includes(kind)) {
      const led = dev.hasLogs === false ? dev.request('getLedStatus', { led: { name: ['config'] } }) : dev.request('get_led_info');
      if (await led.then(() => true, () => false)) {can.push('led');}
    }
    if (kind === 'bulb' && (info.lighting_effect || info.dynamic_light_effect_enable !== undefined)) {
      more.effects = await lightEffects(dev).list(info).catch(() => []); // by the names they have in the Tapo app
      if (more.effects.length) {can.push('effects');}
    }
    if (kind === 'vacuum') {can.push('matter', 'emptyBin', 'findMe');}
    if (kind === 'switch' && Number(info.is_pulse_mode) === 1) {can.push('garage');}
    return { can, ...more };
  }

  async describe(rec, accounts, olderLogin = false) {
    const kind = kindOf(rec);
    const ownerAccount = accounts[ownerIndex(rec, accounts)];
    const d = {
      id: rec.id, ip: rec.ip, mac: rec.mac, model: rec.model, family: rec.family, protocol: rec.protocol, kind,
      name: rec.name || null, account: ownerAccount ? ownerAccount.email : null, status: 'ok', children: [],
    };
    if (kind === 'camera') {
      d.status = 'camera';
      return d;
    }
    const dev = createDevice(rec, { accounts, timeoutMs: 4000, olderLogin });
    d.olderLogin = rec.protocol === 'aes' && !rec.https && kind !== 'hub'; // can be allowed
    if (!dev.supported) {
      d.status = 'unsupported';
      d.error = unsupportedReason(rec, dev);
      return d;
    }
    try {
      const info = await dev.getInfo();
      d.name = info.nickname || d.name;
      d.on = info.device_on;
      if (dev.accountIndex !== null && dev.accountIndex >= 0) {d.account = accounts[dev.accountIndex].email;}
      if (['plug', 'switch', 'bulb', 'kasa-plug'].includes(kind) && mayHaveRelays(rec, info)) {
        const all = await dev.getChildren().catch((err) => {
          if (typeof info.device_on === 'boolean') {return [];}
          throw err;
        });
        const used = usedRelays(all, info);
        const names = relayNames(used, d.name || rec.model);
        d.relays = all.length > 0;
        for (const c of used) {
          const k = relayKind(c);
          // does it measure power? (the "Power in Apple Home" list)
          const e = k === 'plug' || k === 'switch' ? await new Relay(dev, c, k).getEnergy().catch(() => null) : null;
          d.children.push({ id: c.device_id, model: c.model || rec.model, name: names.get(c.device_id), kind: k || 'unknown', relay: true, online: true, energy: Boolean(e && (e.watts !== null || e.todayWh !== null)) });
        }
      }
      // a single relay with a meter (S110E) can show its power in Apple Home like a plug
      if (['plug', 'switch', 'kasa-plug'].includes(kind) && typeof info.brightness === 'number') {d.kind = 'dimmer';}
      if (['switch', 'kasa-plug'].includes(d.kind) && !d.relays) {d.energy = await dev.getEnergy().then((e) => e.watts !== null || e.todayWh !== null, () => false);}
      Object.assign(d, await this.extrasOf(dev, kind, info));
      if (kind === 'hub') {
        this.devices.set(rec.id, dev);
        d.children = (await dev.getChildren()).map((c) => ({
          id: c.device_id, model: c.model, name: c.nickname || c.model,
          kind: !dev.hasLogs && kindOf(c) === 'button' ? 'button-h100' : kindOf({ model: c.model, category: c.category, type: c.type }), lowBattery: Boolean(c.at_low_battery), online: c.status !== 'offline',
          ...(kindOf(c) === 'valve' ? { can: ['childLock', ...(c.default_boost_time === undefined ? [] : ['boost'])], boostMinutes: Math.round(c.default_boost_time / 60) || undefined } : {}),
          ...(kindOf(c) === 'remote' ? { keys: remoteKeys(c), online: true } : {}),
        }));
        if (d.children.some((c) => c.kind === 'camera' && /^T?D\d/i.test(c.model || ''))) {d.can.push('doorbell');}
      }
    } catch (err) {
      const why = unsupportedReason(rec, dev);
      d.status = why ? 'unsupported' : { NO_ACCOUNT: 'no-account', WRONG_LOGIN: 'login', REFUSED: 'login' }[err.code] || 'error';
      d.error = why || err.message;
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
