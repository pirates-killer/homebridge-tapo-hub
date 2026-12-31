'use strict';
// Cameras: found with ONVIF WS-Discovery (Tapo cameras don't answer Tapo discovery), signed in
// with a Camera Account (made in the Tapo app: camera → Settings → Advanced Settings → Camera
// Account), tracked by MAC so a new IP address is followed. Each one becomes a HomeKit camera
// with a motion sensor. State (no passwords) goes to tapo-hub/cameras.json for the settings page.

const fs = require('node:fs');
const path = require('node:path');
const { wsDiscover, OnvifClient, MotionWatcher, normMac } = require('./onvif');
const { CameraStreamer, probeFfmpeg, ffmpegHelp } = require('./stream');
const { CameraAccessory } = require('../../accessories/camera');
const { anyTicked, isTicked } = require('../settings');
const { CameraSwitchAccessory, CameraPositionsAccessory, homeSettings } = require('../../accessories/camera-switches');
const { CameraControls } = require('./controls');

// camera setting → [its accessory's id and name, HomeKit category]
const SWITCHES = { privacy: ['Privacy', 'SWITCH'], light: ['Light', 'LIGHTBULB'], siren: ['Siren', 'SWITCH'], tracking: ['Auto Tracking', 'SWITCH'], positions: ['Viewpoints', 'SWITCH'] };
/** Wired doorbells: a button, and a Camera Account like a camera. */
const isDoorbell = (cam) => /^T?D\d/i.test(cam.model || '');

const RETRY_REFUSED_MS = 60 * 60_000; // a refused Camera Account is tried again on that camera after an hour

class CameraManager {
  constructor(platform) {
    this.platform = platform;
    this.log = platform.log;
    this.api = platform.api;
    const cfg = platform.config;
    this.accounts = (cfg.cameraAccounts || []).filter((a) => a && a.username && a.password)
      .map((a) => ({ name: a.name || a.username, username: String(a.username).trim(), password: String(a.password) }));
    this.overrides = new Map((cfg.cameras || []).filter((c) => c && c.mac).map((c) => [normMac(c.mac), c]));
    this.file = path.join(this.api.user.storagePath(), 'tapo-hub', 'cameras.json');
    this.cams = new Map(); // MAC -> { mac, ip, port, model, firmware, serial, account, name, status, error, handler, watcher }
    this.refused = new Map(); // `${ip}|${username}` -> time
    this.unknown = new Set(); // IPs already reported as "needs a Camera Account"
    this.enabled = cfg.cameraDiscovery !== false;
    // motion, recordings and camera trouble in the log without Homebridge debug mode (which also
    // brings every other plugin's chatter); false: only in debug mode, as before
    this.events = cfg.cameraEventLog === false ? (m) => this.log.debug(m) : (m) => this.log.info(m);
  }

  async start() {
    if (!this.enabled) {return;}
    await this.findFfmpeg();
    if (this.stopped) {return;}
    for (const rec of this.load()) {
      if (rec.mac) {this.cams.set(rec.mac, { ...rec, status: 'starting', error: null });}
    }
    for (const cam of this.cams.values()) {this.setup(cam);}
    await this.discover();
    if (this.stopped) {return;}
    this.timer = setInterval(() => this.discover(), Math.max(60, Number(this.platform.config.discoverySeconds) || 120) * 1000);
  }

  async findFfmpeg() {
    const tried = [];
    this.ffmpeg = await probeFfmpeg(this.platform.config.ffmpegPath, { tried }).catch((err) => {
      tried.push({ path: 'ffmpeg', why: err.message });
      return null;
    });
    this.ffmpegProblem = this.ffmpeg ? null : ffmpegHelp(tried);
    if (this.ffmpeg && tried.length) {
      this.log.warn(`Using ${this.ffmpeg.path} for the cameras. ${tried.map((t) => `${t.path} can't be used: ${t.why}`).join('; ')}.`);
    }
  }

  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    clearTimeout(this.saveTimer);
    for (const cam of this.cams.values()) {
      if (cam.watcher) {cam.watcher.stop();}
      if (cam.controls) {cam.controls.stop();}
      if (cam.handler) {cam.handler.stop();}
    }
  }

  load() {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8')).cameras || [];
    } catch {
      return [];
    }
  }

  save() {
    const cameras = [...this.cams.values()].map((c) => ({
      mac: c.mac, ip: c.ip, port: c.port, model: c.model, firmware: c.firmware, serial: c.serial,
      account: c.account || null, name: c.name, status: c.status, error: c.error || null, motion: Boolean(c.handler?.state.motion),
      // HomeKit Secure Video: null = not offered (motion off or no ffmpeg); on/off is chosen in the Home app
      recording: c.handler?.streamer?.recorder ? (c.handler.streamer.recorder.active ? 'on' : 'off') : null,
      form: c.controls?.link.form || c.form || null,
      viewpoints: c.controls?.presets || c.viewpoints || null, // for the settings page: which ones there are
      h265: Object.values(c.handler?.streamer?.sources || {}).some((s) => s.h265),
    }));
    const unknown = [...this.unknown];
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify({ savedAt: new Date().toISOString(), ffmpeg: this.ffmpeg || null, ffmpegProblem: this.ffmpegProblem || null, cameras, unknown }, null, 2));
    } catch (err) {
      this.log.debug(`could not save camera state: ${err.message}`);
    }
  }

  /** The Camera Account this camera accepted (by position, then by user name after a restart). */
  accountFor(cam) {
    const byIdx = this.accounts[cam.accountIdx];
    if (byIdx && byIdx.username === cam.account) {return byIdx;}
    return this.accounts.find((a) => a.username === cam.account) || null;
  }

  /** WS-Discovery, then sign in to new addresses to learn which camera (MAC) is there. */
  async discover() {
    if (this.discovering || this.stopped) {return;}
    this.discovering = true;
    try {
      const hosts = [...this.cams.values()].map((c) => c.ip).filter(Boolean);
      // test rigs give cameras by address and never touch real ones on the network
      const test = this.platform.config._testCameras;
      const found = test ? test.map((t) => ({ hardware: 'C200', name: 'C200', ...t })) : await wsDiscover({ timeoutMs: 2500, hosts });
      for (const f of found) {
        if (!/tp-?link|tapo|^C\d{3}|^TC\d|^D[12]\d{2}|^TD\d{2}/i.test(`${f.name} ${f.hardware}`)) {continue;} // other brands: not ours
        const known = [...this.cams.values()].find((c) => c.ip === f.ip && c.verifiedAt);
        if (known) {continue;}
        await this.identify(f);
        if (this.stopped) {return;}
      }
      this.save();
    } catch (err) {
      this.log.debug(`camera discovery: ${err.message}`);
    } finally {
      this.discovering = false;
    }
  }

  async identify(f) {
    if (!this.accounts.length) {
      if (!this.unknown.has(f.ip)) {
        this.unknown.add(f.ip);
        this.log.info(`Found a Tapo camera (${f.hardware || f.name}) at ${f.ip}. To show it in Apple Home, add its Camera Account in the plugin settings (Tapo app → camera → Settings → Advanced Settings → Camera Account).`);
      }
      return;
    }
    // try the account this camera used before first (if it's a known camera at a new address)
    for (const [i, acc] of this.accounts.entries()) {
      const key = `${f.ip}|${i}|${acc.username}`;
      if (Date.now() - (this.refused.get(key) || 0) < RETRY_REFUSED_MS) {continue;}
      const client = new OnvifClient({ host: f.ip, port: f.port, username: acc.username, password: acc.password });
      try {
        await client.syncClock();
        const info = await client.deviceInfo();
        const mac = await client.mac();
        if (!mac) {throw new Error('no MAC address in the answer');}
        this.unknown.delete(f.ip);
        let cam = this.cams.get(mac);
        if (cam && cam.ip && cam.ip !== f.ip) {this.log.info(`${cam.name} moved ${cam.ip} → ${f.ip}`);}
        const rec = { mac, ip: f.ip, port: f.port, model: (info.model || f.hardware || 'Camera').replace(/^Tapo\s+/i, ''), firmware: info.firmware, serial: info.serial, account: acc.username, accountIdx: i, verifiedAt: Date.now() };
        if (cam) {
          Object.assign(cam, rec);
          if (cam.watcher) {Object.assign(cam.watcher.client, { host: f.ip, port: f.port, username: acc.username, password: acc.password });}
          if (cam.live) {Object.assign(cam.live, { ip: f.ip, username: acc.username, password: acc.password });}
          if (!cam.handler) {this.setup(cam);}
        } else {
          cam = { ...rec, name: null, status: 'starting' };
          this.cams.set(mac, cam);
          this.setup(cam);
        }
        return;
      } catch (err) {
        if (err.code === 'AUTH') {
          this.refused.set(key, Date.now());
          this.log.debug(`camera ${f.ip}: Camera Account "${acc.name}" refused`);
        } else {
          this.log.debug(`camera ${f.ip}: ${err.message}`);
          return; // not an account problem: try again next round
        }
      }
    }
    if (!this.unknown.has(f.ip)) {
      this.unknown.add(f.ip);
      this.log.warn(`Tapo camera (${f.hardware || f.name}) at ${f.ip}: none of the Camera Accounts in the settings is accepted. Check the user name and password (Tapo app → camera → Settings → Advanced Settings → Camera Account).`);
    }
  }

  setup(cam) {
    if (this.stopped) {return;}
    try {
      this.show(cam);
    } catch (err) { // no room on the bridge: the other cameras go on
      if (cam.error !== err.message) {this.log.warn(`${cam.name || cam.model}: ${err.message}.`);}
      Object.assign(cam, { status: 'error', error: err.message });
    }
  }

  show(cam) {
    const o = this.overrides.get(cam.mac) || {};
    const uuid = this.api.hap.uuid.generate(`tapo-camera:${cam.mac}`);
    if (o.hidden) {
      this.platform.unregister(uuid);
      for (const s of Object.keys(SWITCHES)) {this.platform.unregister(this.api.hap.uuid.generate(`tapo-camera:${cam.mac}:${s}`));}
      cam.status = 'hidden';
      return;
    }
    const acc = this.accountFor(cam);
    if (!acc) {
      cam.status = 'no-account';
      return;
    }
    cam.name = o.name || cam.name || `Tapo ${cam.model || 'Camera'}`;
    if (!this.ffmpeg) {
      cam.status = 'no-ffmpeg';
      if (!this.warnedFfmpeg) {
        this.warnedFfmpeg = true;
        this.log.warn(`${this.ffmpegProblem || ffmpegHelp([])} Cameras need it for live view, snapshots and recording. The plugin settings (Cameras) show how to fix it.`);
      }
    }
    // live object shared with the streamer: IP and account changes apply to the next stream
    cam.live = { name: cam.name, ip: cam.ip, username: acc.username, password: acc.password, rtspPort: 554 };
    const motion = o.motion !== false;
    // HomeKit Secure Video needs motion to start recordings
    const recording = motion && o.recording !== false;
    const streamer = new CameraStreamer({
      hap: this.api.hap, cam: cam.live, ffmpeg: this.ffmpeg, log: this.log, events: this.events,
      settings: { stream: o.stream || 'auto', audio: o.audio !== false, recording },
    });
    const accessory = this.platform.accessoryFor(`tapo-camera:${cam.mac}`, cam.name, this.api.hap.Categories[isDoorbell(cam) ? 'VIDEO_DOORBELL' : 'IP_CAMERA']);
    const handler = new CameraAccessory(this.platform, accessory, cam.live, streamer, { motion, doorbell: isDoorbell(cam) });
    handler.setInfo({ model: cam.model, serial: cam.mac, firmware: cam.firmware });
    cam.handler = handler;
    if (isDoorbell(cam)) {this.platform.rings.add(cam.mac, () => cam.live.ip, () => handler.ring());}
    this.showControls(cam, o, streamer.controller);
    if (streamer.recorder) {streamer.recorder.onChange = () => this.saveSoon();}
    if (cam.status !== 'no-ffmpeg') {cam.status = 'ok';}
    if (motion) {
      const client = new OnvifClient({ host: cam.ip, port: cam.port || 2020, username: acc.username, password: acc.password });
      const refreshMin = Number(this.platform.config.cameraMotionRefreshMinutes ?? 3);
      const w = new MotionWatcher(client, {
        debug: (m) => this.log.debug(`${cam.name}: ${m}`),
        refreshMs: Number.isFinite(refreshMin) && refreshMin > 0 ? Math.max(1, refreshMin) * 60_000 : 0,
      });
      w.on('motion', (on) => {
        handler.setMotion(on);
        this.saveSoon();
      });
      w.on('tamper', (on) => handler.setTampered(on));
      w.on('subscribed', () => {
        handler.listening();
        this.events(`${cam.name}: listening for motion${w.refreshMs ? ` (subscription made again every ${Math.round(w.refreshMs / 60_000)} min)` : ''}`);
      });
      w.on('error', (err) => {
        cam.error = err.message;
        // the first error of a run is worth keeping; the retries after it only in debug mode
        (w.failures === 1 ? this.events : (m) => this.log.debug(m))(`${cam.name}: motion events: ${err.message} (${err.code || 'error'})`);
        if (err.code === 'TIMEOUT' || err.code === 'NET' || err.code === 'EHOSTUNREACH' || err.code === 'ECONNREFUSED') {this.discoverSoon();}
      });
      w.on('offline', (err) => {
        handler.setReachable(false);
        cam.status = err.code === 'AUTH' ? 'refused' : 'offline';
        this.log.warn(`${cam.name}: not answering (${err.message}); keeps retrying and looks for a new IP address.`);
        this.save();
      });
      w.on('online', () => {
        handler.setReachable(true);
        cam.status = 'ok';
        cam.error = null;
        this.log.info(`${cam.name} is reachable again.`);
        this.save();
      });
      cam.watcher = w;
      w.start();
    }
    this.log.info(`${cam.name}: camera in Apple Home (${this.ffmpeg ? `live view${this.ffmpeg.aacEld ? ' with sound' : ''}` : 'no live view without ffmpeg'}${motion ? ', motion' : ''}`
      + `${streamer.recorder ? ', HomeKit Secure Video ready' : ''}).`);
  }

  /** What was ticked for this camera besides video and motion: needs the owner's TP-Link account. */
  showControls(cam, o, controller) {
    if (cam.controls) {cam.controls.stop();}
    cam.controls = null;
    const { hap } = this.api;
    const controls = new CameraControls({
      cam: cam.live, accounts: this.platform.accounts, port: this.platform.config._testPrivacyPort, log: this.log,
      rec: () => this.platform.tapoCameras.get(cam.mac), form: cam.form,
    });
    let used = false;
    for (const [key, [label, category]] of Object.entries(SWITCHES)) {
      const id = `tapo-camera:${cam.mac}:${key}`;
      if (key === 'positions' ? !anyTicked(o.positions) : o[key] !== true) {
        this.platform.unregister(hap.uuid.generate(id), 'is switched off in the settings: removed from HomeKit');
        continue;
      }
      used = true;
      const accessory = this.platform.accessoryFor(id, `${cam.name} ${label}`, hap.Categories[category]);
      const h = key === 'positions' ? new CameraPositionsAccessory(this.platform, accessory, controls, (p) => isTicked(o.positions, p)) : new CameraSwitchAccessory(this.platform, accessory, controls, key);
      h.setInfo({ model: cam.model, serial: cam.mac, firmware: cam.firmware });
    }
    const svc = controller.recordingManagement?.operatingModeService;
    if (svc) {homeSettings(hap, svc, controls, this.log, (name) => isTicked(o.homeSettings, name));}
    if (anyTicked(o.homeSettings)) {
      if (svc) {
        used = true;
      } else {
        this.log.warn(`${cam.name}: status light and night vision are part of HomeKit Secure Video in Home, so they need Recording and Motion switched on for this camera.`);
      }
    }
    if (!used) {return;}
    cam.controls = controls;
    controls.onFeatures = () => this.saveSoon();
    controls.start();
  }

  /** Lost a camera: look for it again soon (it may have a new IP address). Debounced. */
  discoverSoon() {
    if (this.lastSoon && Date.now() - this.lastSoon < 30_000) {return;}
    this.lastSoon = Date.now();
    for (const c of this.cams.values()) {c.verifiedAt = 0;}
    setTimeout(() => this.discover(), 2000);
  }

  saveSoon() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.save(), 1000);
  }
}

module.exports = { CameraManager };
