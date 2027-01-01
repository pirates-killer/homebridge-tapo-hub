'use strict';
// Tapo Hub platform: discovers Tapo/Kasa devices on the LAN, logs in locally with the account(s)
// that own them, keeps polling (never gives up on a device), follows IP changes by device id,
// and turns hub button/sensor logs into HomeKit events.

const fs = require('node:fs');
const path = require('node:path');
const { anyTicked, cleanSettings, isTicked } = require('./lib/settings');
const crypto = require('node:crypto');
const { discover } = require('./lib/discovery');
const { createDevice, moment, kindOf, isKasa, unsupportedReason } = require('./lib/device');
const { HubWatcher } = require('./lib/hubwatch');
const { HomeKitRemote } = require('./lib/homekit-remote');
const { createRotation } = require('./lib/rotation');
const { RotationArbiter } = require('./lib/matter/arbiter');
const { normSerial } = require('./lib/matter/fastlane');
const { BaseAccessory } = require('./accessories/base');
const { PlugAccessory } = require('./accessories/plug');
const { BulbAccessory } = require('./accessories/bulb');
const { ButtonAccessory, MotionAccessory } = require('./accessories/sensors');
const { HUB_DEVICES, HubAlarmAccessory } = require('./accessories/hub-devices');
const { LockAccessory } = require('./accessories/lock');
const { VacuumAccessory, ChimeAccessory } = require('./accessories/vacuum');
const { StatusLights } = require('./accessories/status-lights');
const { MatterPlug } = require('./accessories/matter-plug');
const { MatterVacuum } = require('./accessories/matter-vacuum');
const { GarageAccessory } = require('./accessories/garage');
const { SwitchesAccessory, statusLight, lightEffects, valveSwitches, vacuumButtons, infraredRemote, remoteKeys } = require('./accessories/extras');
const { newReasons } = require('./lib/protection');
const { EnergyStore } = require('./lib/matter/energy');
const { CameraManager } = require('./lib/camera/manager');
const { RingListener } = require('./lib/camera/rings');
const { RelayBox, Relay, mayHaveRelays, seenAgain } = require('./lib/relays');
const { isBeta } = require('./lib/relay-log');
const { hold, release } = require('./lib/waiting');
const { version } = require('./package.json');

const PLUGIN = 'homebridge-tapo-hub';
const PLATFORM = 'TapoHub';
const INTERNAL_ERROR = -100001; // comes and goes on some firmware (L530 without internet)
// extra switches of a device: setting → [end of its accessory's id, its name in Home]
const EXTRAS = { effects: 'Effects', vacuum: 'Extras' };
const MAX_ACCESSORIES = 149; // plus the bridge itself: HomeKit's limit
const LIST_TRIES = 3; // a hub that doesn't give its list this often: what its sensors showed last is no longer news

class TapoHubPlatform {
  constructor(log, config, api) {
    this.log = log;
    const settings = cleanSettings(config);
    this.config = settings.config;
    if (settings.ignored.length) {this.log.warn(`These settings can't be used and are ignored: ${settings.ignored.join(', ')}. Open the plugin settings to correct them.`);}
    this.api = api;
    this.cached = new Map(); // uuid -> PlatformAccessory
    this.handlers = new Map(); // device id (discovery id, or child id) -> accessory handler
    this.devices = new Map(); // device id -> device
    this.loops = new Map();
    this.watchers = new Map();
    this.failures = new Map(); // device id -> polls in a row that failed
    this.tapoCameras = new Map(); // MAC -> discovery answer: whose it is, and which login it wants
    this.garages = new Map(); // id of the door sensor -> its garage door
    this.rings = new RingListener({ log, port: this.config._testRingPort });
    this.stopped = false;
    this.childBySerial = new Map(); // hub child MAC (= its Matter serial number) -> child device id
    this.fastLane = null;
    this.arbiter = new RotationArbiter();
    this.PLUGIN = PLUGIN;
    this.PLATFORM = PLATFORM;
    this.matterCached = new Map(); // UUID -> cached Matter accessory (plugs shown over Matter)
    this.matterPlugs = new Map(); // device id -> MatterPlug
    this.statusLights = new StatusLights(this);
    this.matterTwins = new Map(); // the same, of a device that was found again under a new id
    this.energy = new EnergyStore(path.join(api.user.storagePath(), 'tapo-hub', 'energy.json'));

    this.accounts = (this.config.accounts || []).filter((a) => a && a.email && a.password)
      .map((a) => ({ email: String(a.email).trim(), password: String(a.password), name: a.name || a.email }));
    // what devices with several relays report and answer: on in beta versions, to help us support them
    this.relayLog = this.config.relayLog ?? isBeta(version);
    this.pollMs = Math.max(1, Number(this.config.pollSeconds) || 3) * 1000;
    this.buttonPollMs = Math.max(150, Number(this.config.buttonPollMs) || 400);
    this.overrides = new Map((this.config.devices || []).filter((d) => d && d.id).map((d) => [d.id, d]));
    // a Kasa device is found by its own id on old firmware, and by the MD5 of it after an update: same settings
    for (const [id, o] of [...this.overrides]) {
      const alias = crypto.createHash('md5').update(id).digest('hex');
      if (/^[0-9A-F]{40}$/i.test(id) && !this.overrides.has(alias)) {this.overrides.set(alias, o);}
    }
    this.buttonCfg = new Map((this.config.buttons || []).filter((b) => b && b.id).map((b) => [b.id, b]));
    this.cacheFile = path.join(api.user.storagePath(), 'tapo-hub', 'devices.json');
    this.remote = new HomeKitRemote({
      configPath: this.config.homebridgeConfigPath || path.join(api.user.storagePath(), 'config.json'),
      log: (m) => this.log.debug(m),
    });

    if (!this.accounts.length) {
      this.log.warn('No TP-Link account set: only legacy Kasa devices will work. Add your Tapo e-mail and password in the plugin settings (used only on your network).');
    }
    api.on('didFinishLaunching', () => this.start().catch((err) => this.log.error(`startup failed: ${err.stack || err}`)));
    api.on('shutdown', () => this.stop());
  }

  configureAccessory(accessory) {
    this.cached.set(accessory.UUID, accessory);
  }

  configureMatterAccessory(accessory) {
    this.matterCached.set(accessory.UUID, accessory);
  }

  /** Should this plug show its power in Apple Home (Matter)? Per plug, or "all plugs" with per-plug opt-out. */
  wantsMatter(id) {
    const o = this.overrides.get(id) || {};
    if (o.matter !== undefined) {return Boolean(o.matter);}
    return Boolean(this.config.matterAllPlugs);
  }

  /** Is Matter switched on for the bridge this plugin runs on? */
  matterOn() {
    return typeof this.api.isMatterEnabled === 'function' && this.api.isMatterEnabled() && Boolean(this.api.matter);
  }

  // ------------------------------------------------------------------ lifecycle

  async start() {
    for (const acc of this.cached.values()) {hold(this.api.hap, acc);}
    // Devices given by address (networks that block discovery) and test rigs.
    this.statusLights.start([...this.overrides.values()].some((o) => o.led === true && !o.hidden));
    for (const rec of this.config._testDevices || []) {this.upsertDevice(rec);}
    const known = this.loadCache();
    for (const rec of known) {this.upsertDevice(rec);}
    if (known.length) {this.log.info(`Starting with ${known.length} known device(s) while looking for changes on the network.`);}
    this.startFastLane();
    await this.discoverNow(true);
    if (this.stopped) {return;}
    this.discoveryTimer = setInterval(() => this.discoverNow(false), Math.max(30, Number(this.config.discoverySeconds) || 120) * 1000);
    this.energyTimer = setInterval(() => this.energy.save(), 5 * 60_000);
    this.removeHidden();
    this.removeStaleMatter();
    this.cameras = new CameraManager(this);
    this.cameras.start().catch((err) => this.log.warn(`cameras: ${err.message}`));
  }

  /**
   * Matter fast lane (opt-in): dial turns straight from the hub over Matter, see
   * lib/matter/fastlane.js. Runs next to the trigger-log watcher, which stays the fallback.
   */
  startFastLane() {
    const m = this.config.matterFastLane;
    if (!m || !m.enabled) {return;}
    let FastLane;
    try {
      ({ FastLane } = require('./lib/matter/fastlane'));
    } catch (err) {
      this.log.warn(`Matter fast lane: ${err.message}`);
      return;
    }
    const lane = new FastLane({
      storageDir: path.join(this.api.user.storagePath(), 'tapo-hub', 'matter'),
      port: Number(m.port) || 5560,
      pairingCode: m.pairingCode,
      log: this.log,
      // matter.js logs to the console; keep it quiet unless Homebridge's own Matter runs here
      quietMatterLog: !(typeof this.api.isMatterEnabled === 'function' && this.api.isMatterEnabled()),
    });
    lane.on('event', (ev) => this.onFastLaneEvent(ev));
    this.fastLane = lane;
    lane.start().catch((err) => {
      lane.setStatus({ state: 'error', error: err.message });
      this.log.warn(`Matter fast lane is off: ${err.message}. Turning the dial keeps working the usual way.`);
    });
  }

  onFastLaneEvent(ev) {
    const childId = this.childBySerial.get(ev.serial);
    if (!childId) {
      this.log.debug(`fast lane: ${ev.type} from unknown button ${ev.serial}`);
      return;
    }
    if (ev.type !== 'rotate') {
      // presses keep coming from the trigger log (it tells single from double)
      this.log.debug(`fast lane: ${ev.type} from ${ev.serial}`);
      return;
    }
    this.arbiter.matterTurn(childId);
    this.log.debug(`fast lane: ${ev.serial} ${ev.degrees}°`);
    const h = this.handlers.get(childId);
    if (h) {h.onEvent({ childId, type: 'rotate', degrees: ev.degrees, source: 'matter' });}
  }

  /** A trigger-log event for a hub child; turns already delivered over Matter are skipped. */
  onHubEvent(ev) {
    const h = this.handlers.get(ev.childId);
    if (!h) {return;}
    if (ev.type === 'rotate' && this.fastLane && !this.arbiter.useLogTurn(ev.childId)) {
      this.log.debug(`trigger log turn ${ev.degrees}° skipped (came over Matter)`);
      return;
    }
    if (ev.type === 'rotate' && this.fastLane && this.fastLane.isBound(h.serial)) {
      this.log.debug(`fast lane silent for a turn of ${ev.degrees}°: using the trigger log`);
    }
    h.onEvent(ev);
  }

  stop() {
    this.stopped = true;
    if (this.fastLane) {this.fastLane.stop();}
    if (this.cameras) {this.cameras.stop();}
    this.rings.stop();
    clearInterval(this.discoveryTimer);
    clearInterval(this.energyTimer);
    this.energy.save();
    for (const t of this.loops.values()) {clearTimeout(t);}
    for (const w of this.watchers.values()) {w.stop();}
  }

  loadCache() {
    try {
      return JSON.parse(fs.readFileSync(this.cacheFile, 'utf8')).devices || [];
    } catch {
      return [];
    }
  }

  saveCache() {
    try {
      fs.mkdirSync(path.dirname(this.cacheFile), { recursive: true });
      const devices = [...this.devices.values()].map((d) => ({ ...d.rec, sysinfo: undefined }));
      const now = JSON.stringify(devices);
      if (now === this.savedDevices) {return;} // SD cards wear out
      this.savedDevices = now;
      fs.writeFileSync(this.cacheFile, JSON.stringify({ savedAt: new Date().toISOString(), devices }, null, 2));
    } catch (err) {
      this.log.debug(`could not save device cache: ${err.message}`);
    }
  }

  async discoverNow(first) {
    if (this.discovering) {return this.discovering;}
    const lastIps = [...this.devices.values()].map((d) => d.ip).filter(Boolean)
      .concat((this.config.hosts || []).map((h) => String(h.address || h).trim()).filter(Boolean));
    this.discovering = discover({ timeoutMs: first ? 3500 : 2500, sweep: this.config.sweep !== false, hosts: lastIps })
      .then(async (found) => {
        this.log.debug(`discovery: ${found.length} device(s)`);
        for (const rec of found) {
          if (kindOf(rec) === 'camera') { // added through their Camera Account (lib/camera/manager.js)
            this.tapoCameras.set(rec.mac, rec);
            continue;
          }
          const before = this.devices.get(rec.id);
          if (before && before.ip !== rec.ip) {this.log.info(`${this.label(before)} moved ${before.ip} → ${rec.ip}`);}
          this.upsertDevice(rec);
        }
        this.saveCache();
      })
      .catch((err) => this.log.warn(`discovery failed: ${err.message}`))
      .finally(() => {this.discovering = null;});
    return this.discovering;
  }

  /** Rediscovery soon (an unreachable device may have a new IP). Debounced. */
  requestRediscovery() {
    const now = Date.now();
    if (this.lastRediscovery && now - this.lastRediscovery < 20_000) {return;}
    this.lastRediscovery = now;
    this.discoverNow(false);
  }

  label(dev) {
    return (dev.info && dev.info.nickname) || this.overrides.get(dev.id)?.name || `${dev.rec.model} ${dev.ip}`;
  }

  upsertDevice(rec) {
    let dev = this.devices.get(rec.id);
    if (dev) {
      const before = dev.supported, was = dev.rec.protocol;
      dev.update(rec);
      // refused before, and now it has another login method: try at once
      if (before && dev.refused && was !== dev.rec.protocol) {this.schedule(dev, 0);}
      if (before || !dev.supported) {return dev;}
      this.log.info(`${this.label(dev)} can be used now.`); // its login method changed, see TapoDevice.update
    } else {
      if (isKasa(rec) && !this.replaceTwin(rec)) {return null;}
      dev = createDevice(rec, { accounts: this.accounts, olderLogin: this.overrides.get(rec.id)?.olderLogin === true });
      this.devices.set(rec.id, dev);
    }
    if (this.overrides.get(rec.id)?.hidden) {
      this.purgeHidden(dev);
      return dev;
    }
    if (!dev.supported) {
      this.log.info(`Found ${rec.model} at ${rec.ip}: ${unsupportedReason(rec, dev) || 'not supported yet.'}`);
      if (dev.kind === 'kasa-camera') {this.unregister(this.uuid(dev.id), 'is a camera, not an outlet: removed from HomeKit');}
      return dev;
    }
    this.schedule(dev, 0);
    return dev;
  }

  /**
   * A Kasa device that got newer firmware is found again under another id (and login). The old one is
   * dropped, unless it still works; the accessory stays the same, it belongs to the device's own id.
   */
  replaceTwin(rec) {
    const twin = rec.mac && [...this.devices.values()].find((d) => d.id !== rec.id && isKasa(d.rec) && d.rec.mac === rec.mac);
    if (!twin) {return true;}
    if (twin.ready && !(this.failures.get(twin.id) >= 2)) {return false;}
    clearTimeout(this.loops.get(twin.id));
    twin.retired = true;
    for (const id of [twin.id, ...(twin.relays ? twin.relays.relays.keys() : [])]) {this.handlers.delete(id);}
    this.devices.delete(twin.id);
    this.statusLights.remove(twin.id);
    this.matterTwins.set(rec.id, this.matterPlugs.get(twin.id));
    this.matterPlugs.delete(twin.id);
    this.log.info(`${this.label(twin)} has new firmware or a new login method; it keeps its place in Home.`);
    return true;
  }

  tapoDevice(id) {
    return this.devices.get(id);
  }

  // ------------------------------------------------------------------ polling

  schedule(dev, ms) {
    clearTimeout(this.loops.get(dev.id));
    if (this.stopped || dev.retired) {return;}
    this.loops.set(dev.id, setTimeout(() => this.poll(dev), ms));
  }

  /** Called by accessories after a write: read the real state back soon. */
  devicePolled(dev, when) {
    if (when === 'soon') {this.schedule(dev.parent || dev, 1200);} // a relay is read with its box
  }

  /** Called by the rotation engine when it sends an "off": nothing may switch the device on again behind it. */
  deviceTurningOff(dev, write) {
    this.handlers.get(dev.id)?.turningOff?.(write);
  }

  /** Called by the rotation engine after it changed a device. */
  deviceChanged(dev, partial) {
    const h = this.handlers.get(dev.id);
    if (h && h.update) {h.update(partial);}
    if (dev.info) {Object.assign(dev.info, partial);}
    const mp = this.matterPlugs.get(dev.id);
    if (mp) {mp.update({ ...(dev.info || {}), ...partial });}
  }

  /** Everything in Home that belongs to a device: "No Response" from now on. */
  away(dev) {
    dev.away = true;
    for (const h of [this.handlers.get(dev.id), ...(dev.childHandlers || []), ...(dev.extras || [])]) {if (h) {h.setReachable(false);}}
    for (const id of [dev.id, ...(dev.relays ? dev.relays.relays.keys() : [])]) {this.matterPlugs.get(id)?.setReachable(false);}
  }

  async poll(dev) {
    let ok = false;
    const back = dev.away || dev.refused || this.failures.get(dev.id) >= 2;
    try {
      // a box of relays: the relays have the state, the box itself only its name (read now and then)
      const boxDue = dev.relays && (this.handlers.has(dev.id) || Date.now() - dev.lastInfo > 5 * 60_000);
      const info = dev.relays && !boxDue ? dev.info : await dev.getInfo();
      if (!dev.relays || boxDue) {dev.lastInfo = Date.now();}
      if (!dev.ready) {
        try {
          await this.setupDevice(dev, info);
        } catch (err) {
          dev.ready = false; // all of it again at the next poll
          throw err;
        }
        this.setupExtras(dev, info);
      } else if (dev.relays) {
        await dev.relays.poll();
      }
      ok = true;
      const h = this.handlers.get(dev.id);
      const mp = this.matterPlugs.get(dev.id);
      if (h) {
        if (h.read) {await h.read();}
        h.setReachable(true);
        h.update(info);
      }
      if (mp) {
        mp.setReachable(true);
        mp.update(info);
      }
      if (dev.alarm) {dev.alarm.update(info);}
      if (['plug', 'switch', 'kasa-plug'].includes(dev.kind)) {this.explain(dev, info);}
      for (const x of dev.extras || []) {await this.refreshExtra(dev, x, info);}
      // energy: every 30 s for HomeKit "In Use", every 10 s when Apple Home shows the watts (Matter)
      const every = mp ? 10_000 : 30_000;
      if (!dev.relays && (h && h.updateEnergy || mp) && dev.energyCapable !== false && (!dev.lastEnergy || Date.now() - dev.lastEnergy > every - 500)) {
        dev.lastEnergy = Date.now();
        try {
          const e = await dev.getEnergy();
          if (h && h.updateEnergy) {h.updateEnergy(e);}
          if (mp) {mp.updateEnergy(e);}
          dev.energyCapable = true;
        } catch (err) {
          // only a clear no: after a network problem, or a hiccup inside the device, it is asked again
          if (dev.energyCapable === undefined && typeof err.code === 'number' && err.code !== INTERNAL_ERROR) {dev.energyCapable = false;}
        }
      }
      // doors, leaks, temperatures…: their state is in the list; otherwise it only has the batteries
      if (dev.kind === 'hub' && (back || !dev.lastChildren || Date.now() - dev.lastChildren > (dev.hasStates ? 1000 : 60_000))) {
        await this.refreshChildren(dev);
      }
      if (back) {
        dev.refused = dev.away = false;
        this.log.info(`${this.label(dev)} is reachable again.`);
        // not the devices on a hub: one of them can be away itself, the hub's list says so (refreshChildren)
        for (const c of [...(dev.childHandlers || []), ...(dev.extras || [])]) {if (!c.childId) {c.setReachable(true);}}
      }
      this.failures.set(dev.id, 0);
    } catch (err) {
      const n = (this.failures.get(dev.id) || 0) + 1;
      this.failures.set(dev.id, n);
      if (['NO_ACCOUNT', 'WRONG_LOGIN', 'BRIDGE_FULL'].includes(err.code)) {
        // the owner has to do something first: no point in asking every few seconds
        if (!dev.refused) {
          dev.refused = true;
          this.log.warn(`${this.label(dev)}: ${err.message}.`);
          this.away(dev);
          dev.away = false; // still worth a line in the log when it stops answering at all
        }
        if (err.code === 'BRIDGE_FULL') {dev.ready = false;}
        this.schedule(dev, 10 * 60_000);
        return;
      }
      // switched in the Tapo app: discovery tells which login it wants now, so look and try again soon
      if (err.code === 'LOGIN_CHANGED' && n <= 5) {
        if (n === 1) {this.log.info(`${this.label(dev)}: its login has changed (Third-Party Compatibility in the Tapo app), looking for the new one.`);}
        this.requestRediscovery();
        this.schedule(dev, 5000);
        return;
      }
      const why = unsupportedReason(dev.rec, dev) || (err.code === 'REFUSED' ? `${err.message}.` : null);
      // "at least", not "exactly": the errors can take turns
      if (!dev.away && n >= (err.code === 'LOGIN_CHANGED' ? 6 : 2)) {
        this.log.warn(why ? `${this.label(dev)}: ${why}` : `${this.label(dev)} is not answering (${err.message}); keeps retrying and looks for a new IP address.`);
        this.away(dev);
      }
      if (n >= 2) {this.requestRediscovery();}
    }
    // never stop polling: back off to at most 30 s while a device is away
    const n = this.failures.get(dev.id) || 0;
    // locks run on batteries; an ES20M can hang when it is asked every few seconds (home-assistant/core#150044)
    const slowest = /^ES20M/i.test(dev.rec.model) ? 60_000 : { lock: 60_000, vacuum: 5000, chime: 30_000 }[dev.kind] || 0;
    const pollMs = slowest ? Math.max(slowest, this.pollMs) : dev.relays && dev.relays.moving ? Math.min(1000, this.pollMs) : dev.hasStates ? Math.min(1500, this.pollMs) : this.pollMs;
    this.schedule(dev, ok || dev.kind === 'lock' ? pollMs : Math.min(30_000, this.pollMs * 2 ** Math.min(n, 4)));
  }

  // ------------------------------------------------------------------ extras

  /** Switches for settings of the device, where they were ticked (accessories/extras.js). */
  setupExtras(dev, info) {
    const o = this.overrides.get(dev.id) || {};
    const hkId = info.device_id || dev.id;
    const tapo = !isKasa(dev.rec);
    const sources = {
      effects: anyTicked(o.effects) && dev.kind === 'bulb' && tapo && lightEffects(dev, (id) => isTicked(o.effects, id)),
      vacuum: dev.kind === 'vacuum' && (o.emptyBin === true || o.findMe === true) && vacuumButtons(dev, o),
    };
    const host = this.hostOf(dev.id);
    dev.extras = [];
    for (const [key, label] of Object.entries(EXTRAS)) {
      const id = `${hkId}:${key}`;
      if (!sources[key]) {
        this.unregister(this.uuid(id), 'is switched off in the settings: removed from HomeKit');
        continue;
      }
      const x = this.extra(id, `${o.name || info.nickname || dev.rec.model} ${label}`, dev, sources[key], dev.id, host);
      if (!x) {continue;}
      if (!host) {x.setInfo({ model: dev.rec.model, serial: dev.rec.mac, firmware: info.fw_ver });}
      dev.extras.push(x);
    }
    if (host && !dev.extras.length) {this.clearExtras(host);}
    if (o.led === true && ['plug', 'switch', 'kasa-plug', 'hub'].includes(dev.kind)) {dev.extras.push(this.statusLights.add(dev, statusLight(dev)));}
  }

  /** The accessory in Home that a device's switches go into. None for devices that are only in Matter. */
  hostOf(id) {
    const h = this.handlers.get(id);
    return h && h.accessory && this.cached.get(h.accessory.UUID) === h.accessory ? h : null;
  }

  clearExtras(host) {
    if (SwitchesAccessory.clear(this.api.hap, host.accessory)) {this.api.updatePlatformAccessories?.([host.accessory]);}
  }

  extra(id, name, dev, source, parentId, host = null) {
    if (host) {
      this.unregister(this.uuid(id), `is inside "${host.accessory.displayName}" now`);
      return new SwitchesAccessory(this, host.accessory, dev, source, host);
    }
    try {
      const x = new SwitchesAccessory(this, this.accessoryFor(id, name, this.api.hap.Categories.SWITCH, parentId), dev, source);
      this.handlers.set(id, x);
      return x;
    } catch (err) {
      if (err.code !== 'BRIDGE_FULL') {throw err;}
      this.log.warn(`${name}: ${err.message}.`);
      return null;
    }
  }

  /** A device that doesn't know a setting is told once, and not asked again. Network trouble is the caller's. */
  async refreshExtra(dev, x, info) {
    if (x.gone) {return;}
    try {
      await x.refresh(info);
      x.refused = null;
    } catch (err) {
      if (typeof err.code !== 'number' || err.code === INTERNAL_ERROR) {throw err;}
      // not after one odd answer: its automations go with it
      x.refused = seenAgain(x.refused, 'no', this.config._testSureMs, Date.now());
      if (!x.refused.sure) {
        x.readAt = Date.now() - 15_000; // asked again a bit sooner
        return;
      }
      x.gone = true;
      this.log.info(`${this.label(dev)}: a switch that was ticked is not something the ${dev.rec.model} can do (${err.message}): removed from Home.`);
      if (x.remove) {x.remove();} else if (x.prefix) {this.clearExtras(x);} else {this.unregister(x.accessory.UUID, 'removed from HomeKit');}
    }
  }

  /** Why a plug or relay switched itself off. What was so already at the start is no news. */
  explain(dev, info) {
    const first = !dev.reasons;
    dev.reasons = dev.reasons || new Set();
    const now = newReasons(info, dev.reasons);
    if (!first && now.length) {this.log.warn(`${info.nickname || this.label(dev)}: ${now.join(', ')}. The Tapo app has the setting for this.`);}
  }

  // ------------------------------------------------------------------ accessories

  /**
   * HomeKit identity of a device: generated from the device's own id (the 40-character
   * device_id / Kasa deviceId), the same way homebridge-kasa-python does. Switching from that
   * plugin on the same bridge therefore keeps every accessory, room and automation.
   */
  uuid(deviceId) {
    return this.api.hap.uuid.generate(String(deviceId));
  }

  accessoryFor(deviceId, name, category, parentId) {
    const uuid = this.uuid(deviceId);
    let acc = this.cached.get(uuid);
    if (!acc && this.cached.size >= MAX_ACCESSORIES) {
      throw Object.assign(new Error(`no room for "${name}": HomeKit allows ${MAX_ACCESSORIES} accessories on one bridge. Untick some in the plugin settings (In Home)`), { code: 'BRIDGE_FULL' });
    }
    if (!acc) {
      acc = new this.api.platformAccessory(name, uuid, category);
      acc.context.deviceId = deviceId;
      if (parentId) {acc.context.parentId = parentId;}
      this.api.registerPlatformAccessories(PLUGIN, PLATFORM, [acc]);
      this.cached.set(uuid, acc);
      this.log.info(`Added "${name}" to HomeKit.`);
    } else if (parentId && acc.context.parentId !== parentId) {
      acc.context.parentId = parentId;
      this.api.updatePlatformAccessories?.([acc]);
    }
    release(acc);
    return acc;
  }

  async setupDevice(dev, info) {
    dev.ready = true;
    const o = this.overrides.get(dev.id) || {};
    const name = o.name || info.nickname || `${dev.rec.model}`;
    const { Categories } = this.api.hap;
    const hkId = info.device_id || dev.id;
    let handler = null;
    if (['plug', 'switch', 'bulb', 'kasa-plug'].includes(dev.kind) && mayHaveRelays(dev.rec, info)) {
      dev.ready = false; // tried again when the relays can't be read
      dev.relayBox = dev.relayBox || new RelayBox(this, dev);
      const isBox = await dev.relayBox.setup(info);
      dev.ready = true;
      if (isBox) {
        dev.relays = dev.relayBox;
        if (dev.kind === 'bulb' && this.cached.has(this.uuid(hkId))) { // see RelayBox.cleanUp
          this.handlers.set(dev.id, new BulbAccessory(this, this.accessoryFor(hkId, name, Categories.LIGHTBULB), dev, info));
        }
        return;
      }
    }
    const garageId = `${hkId}:garage`;
    if (o.garage && dev.kind === 'switch' && info.is_pulse_mode === undefined && this.cached.has(this.uuid(garageId))) {
      dev.ready = false;
      throw Object.assign(new Error('it doesn\'t say whether it is in pulse mode'), { code: 'INCOMPLETE' }); // it was a garage door: asked again, nothing is removed
    }
    if (o.garage && dev.kind === 'switch' && Number(info.is_pulse_mode) === 1) {
      handler = new GarageAccessory(this, this.accessoryFor(garageId, name, Categories.GARAGE_DOOR_OPENER, dev.id), dev, String(o.garage));
      handler.setInfo({ model: dev.rec.model, serial: dev.rec.mac, firmware: info.fw_ver });
      this.garages.set(String(o.garage), handler);
      this.handlers.set(dev.id, handler);
      this.handlers.set(garageId, handler);
      this.unregister(this.uuid(hkId), 'is a garage door now: removed its switch from HomeKit');
      return;
    }
    if (o.garage) {this.log.warn(`${name} can't be a garage door: that takes an S110E in pulse mode (Tapo app → device settings).`);}
    if (dev.kind === 'switch') {this.unregister(this.uuid(garageId), 'is no garage door any more: removed from HomeKit');}
    const dimmer = ['plug', 'switch', 'kasa-plug'].includes(dev.kind) && typeof info.brightness === 'number' && this.dimmerAsLight(dev, hkId, name);
    // switches and Kasa plugs only when they have a meter: the power readings are all it gains there
    if (!dimmer && (dev.kind === 'plug' || (['switch', 'kasa-plug'].includes(dev.kind) && await this.hasMeter(dev))) && this.wantsMatter(dev.id)) {
      const ok = await this.setupMatterPlug(dev, info, { name, hkId });
      if (ok && !o.keepHomeKit) {
        this.unregister(this.uuid(hkId), 'is now in Apple Home through Matter: removed its HomeKit copy');
        return;
      }
    }
    if (dimmer) {
      handler = new BulbAccessory(this, this.accessoryFor(hkId, name, Categories.LIGHTBULB), dev, info);
    } else if (dev.kind === 'plug' || dev.kind === 'kasa-plug' || dev.kind === 'switch') {
      handler = new PlugAccessory(this, this.accessoryFor(hkId, name, Categories.OUTLET), dev);
    } else if (dev.kind === 'bulb' || dev.kind === 'kasa-bulb') {
      handler = new BulbAccessory(this, this.accessoryFor(hkId, name, Categories.LIGHTBULB), dev, info);
    } else if (dev.kind === 'lock') {
      handler = new LockAccessory(this, this.accessoryFor(hkId, name, Categories.DOOR_LOCK), dev);
    } else if (dev.kind === 'vacuum' || dev.kind === 'chime') {
      const Type = dev.kind === 'vacuum' ? VacuumAccessory : ChimeAccessory;
      const asVacuum = dev.kind === 'vacuum' && o.matter === true && await this.setupMatterVacuum(dev, info, { name, hkId });
      handler = asVacuum || new Type(this, this.accessoryFor(hkId, name, Categories.SWITCH), dev);
    } else if (dev.kind === 'hub') {
      dev.alarm = null;
      await this.setupHub(dev);
    } else {
      this.log.info(`${name} (${dev.rec.model}) is not supported yet.`);
    }
    if (handler) {
      handler.setInfo({ model: dev.rec.model, serial: dev.rec.mac, firmware: info.fw_ver });
      this.handlers.set(dev.id, handler);
      if (dev.accountIndex !== null && dev.accountIndex >= 0 && this.accounts.length > 1) {
        this.log.debug(`${name}: account ${this.accounts[dev.accountIndex].name}`);
      }
    }
  }

  /**
   * Dimmers (S505D, P135 …) are lights with a brightness. Before 1.0 they were outlets: one that is in Home as
   * an outlet stays that way, because changing it would break its automations, until its owner adds it again.
   */
  dimmerAsLight(dev, hkId, name) {
    if (this.overrides.get(dev.id)?.matter === true) {return false;} // chosen as a power reading
    const acc = this.cached.get(this.uuid(hkId));
    if (!acc || !acc.getService(this.api.hap.Service.Outlet)) {
      this.dropMatter((ctx) => ctx.deviceId === dev.id);
      return true;
    }
    this.log.info(`${name} is a dimmer, and in Home as an outlet from an older version. For a light with brightness: untick "In Home" in the plugin settings, save, restart, then tick it again (its room and automations have to be set again).`);
    return false;
  }

  /** Whether a switch measures power. Only a clear answer counts; after a network problem it is asked again. */
  async hasMeter(dev) {
    if (!this.wantsMatter(dev.id)) {return false;}
    try {
      const e = await dev.getEnergy();
      return e.watts !== null || e.todayWh !== null;
    } catch (err) {
      if (typeof err.code === 'number') {return false;}
      dev.ready = false;
      throw err;
    }
  }

  /**
   * A plug the user switched to Matter (power and energy in Apple Home). Falls back to HomeKit
   * when Matter is off on this bridge or registration fails, so the plug never disappears.
   */
  async setupMatterPlug(dev, info, { name, hkId, serial = dev.rec.mac }) {
    if (!this.matterOn()) {
      if (!this.warnedMatterOff) {
        this.warnedMatterOff = true;
        this.log.warn('Some plugs are set to show their power in Apple Home (Matter), but Matter is off for this bridge. Turn it on in the plugin settings ("Power in Apple Home") or in the bridge settings, restart, and add the bridge to Apple Home with its Matter code. Until then they stay in HomeKit.');
      }
      return false;
    }
    const before = this.matterTwins.get(dev.id);
    if (before) { // already there: only what it talks to is new
      before.device = dev;
      this.matterPlugs.set(dev.id, before);
      this.matterTwins.delete(dev.id);
      return true;
    }
    const mp = new MatterPlug(this, dev, { name, hkId, model: dev.rec.model, serial, firmware: info.fw_ver, counter: this.energy.counter(dev.id, hkId) });
    try {
      await mp.register(info);
    } catch (err) {
      this.log.warn(`${name}: could not add it to Matter (${err.message || err}); it stays in HomeKit.`);
      return false;
    }
    this.matterPlugs.set(dev.id, mp);
    this.matterCached.delete(mp.uuid);
    this.log.info(`${name}: in Apple Home through Matter (power and energy).`);
    return true;
  }

  /** A vacuum as a vacuum: only Matter has those. Null when that can't be: it stays a switch. */
  async setupMatterVacuum(dev, info, { name, hkId }) {
    if (!this.matterOn() || !this.api.matter.deviceTypes?.RoboticVacuumCleaner) {
      this.log.warn(`${name}: to show it as a vacuum, Matter has to be on for this bridge (Homebridge 2.0 or newer). Until then it is a switch.`);
      return null;
    }
    // the same as the switch, but its switch is never published
    const v = new VacuumAccessory(this, new this.api.platformAccessory(name, this.uuid(`${hkId}:matter`)), dev);
    await v.read();
    const mv = new MatterVacuum(this, v, { name, hkId, model: dev.rec.model, serial: dev.rec.mac, firmware: info.fw_ver });
    try {
      await mv.register();
    } catch (err) {
      this.log.warn(`${name}: could not add it to Matter (${err.message || err}); it stays a switch.`);
      return null;
    }
    v.matter = mv;
    if (!this.overrides.get(dev.id)?.keepHomeKit) {this.unregister(this.uuid(hkId), 'is a vacuum in Matter now: removed its switch from HomeKit');}
    this.log.info(`${name}: a vacuum in Matter. Add it to Apple Home once, with its own code (Homebridge log and UI).`);
    return v;
  }

  /** Matter plugs the user switched back to HomeKit only: remove them from Matter. */
  removeStaleMatter() {
    if (!this.matterOn()) {return;}
    for (const [uuid, acc] of this.matterCached) {
      const id = acc.context && acc.context.deviceId;
      if (id && this.wantsMatter(id)) {continue;} // still wanted: registered once it answers
      this.matterCached.delete(uuid);
      Promise.resolve(this.api.matter.unregisterPlatformAccessories(PLUGIN, PLATFORM, [acc]))
        .then(() => this.log.info(`Removed "${acc.displayName}" from Matter.`))
        .catch((err) => this.log.debug(`Matter unregister: ${err.message || err}`));
    }
  }

  /** Take plugs out of Matter whose context ({ deviceId, parentId }) matches: a relay that is gone. */
  dropMatter(match) {
    if (!this.matterOn()) {return;}
    const gone = new Map();
    for (const [uuid, acc] of this.matterCached) {
      if (acc.context && match(acc.context)) {
        gone.set(uuid, acc);
        this.matterCached.delete(uuid);
      }
    }
    for (const [id, mp] of this.matterPlugs) {
      if (match({ deviceId: id, parentId: mp.device.parent?.id })) {
        gone.set(mp.uuid, mp.accessory);
        this.matterPlugs.delete(id);
      }
    }
    for (const acc of gone.values()) {
      Promise.resolve(this.api.matter.unregisterPlatformAccessories(PLUGIN, PLATFORM, [acc]))
        .then(() => this.log.info(`Removed "${acc.displayName}" from Matter.`))
        .catch((err) => this.log.debug(`Matter unregister: ${err.message || err}`));
    }
  }

  async setupHub(hub) {
    const children = await hub.getChildren();
    hub.lastChildren = Date.now();
    hub.childHandlers = [];
    hub.known = new Set();
    this.addChildren(hub, children);
    if (this.overrides.get(hub.id)?.alarm) {
      const id = `${hub.info?.device_id || hub.id}:alarm`;
      try {
        hub.alarm = new HubAlarmAccessory(this, this.accessoryFor(id, `${this.label(hub)} Alarm`, this.api.hap.Categories.SWITCH, hub.id), hub);
        hub.alarm.setInfo({ model: hub.rec.model, serial: hub.rec.mac, firmware: hub.info?.fw_ver });
        hub.childHandlers.push(hub.alarm);
      } catch (err) {
        if (err.code !== 'BRIDGE_FULL') {throw err;}
        this.log.warn(`${this.label(hub)}: ${err.message}.`);
      }
    } else {
      this.unregister(this.uuid(`${hub.info?.device_id || hub.id}:alarm`), 'is switched off in the settings: removed from HomeKit');
    }
    if (hub.childHandlers.length) {this.log.info(`Hub ${this.label(hub)}: ${hub.childHandlers.length} device(s) in Apple Home.`);}
  }

  /** Accessories for hub children that don't have one yet: at the start, and when one is added to the hub later. */
  addChildren(hub, children) {
    const twins = (c) => children.filter((x) => x.nickname === c.nickname && x.slot_number > 1).length > 1;
    for (const child of children) {
      if (hub.known.has(child.device_id)) {continue;}
      hub.known.add(child.device_id);
      try {
        this.addChild(hub, child, twins(child));
      } catch (err) {
        if (err.code !== 'BRIDGE_FULL') {throw err;}
        this.log.warn(`${this.label(hub)}: ${err.message}.`); // the others go on
      }
    }
  }

  addChild(hub, child, twin) {
    const { Categories } = this.api.hap;
    const kind = kindOf({ model: child.model, category: child.category, type: child.type, family: 'tapo' });
    const o = this.overrides.get(child.device_id) || {};
    if (o.hidden) {return;}
    // the two halves of an S220 can have one name
    const name = o.name || `${child.nickname || child.model}${twin ? ` ${child.position}` : ''}`;
    let h = null;
    if (kind === 'button' && !hub.hasLogs) {
      this.log.info(`${name} (${child.model}): the ${hub.rec.model} doesn't tell other programs about button presses. Buttons work with an H100.`);
      return;
    }
    if (kind === 'camera' && /DOORBELL/.test(String(child.type).toUpperCase()) && this.overrides.get(hub.id)?.doorbell === true) {
      this.hubDoorbell(hub, child, name);
      return;
    }
    if (kind === 'remote') {
      this.addRemote(hub, child, name, o);
      return;
    }
    if (kind === 'camera') {
      this.log.info(`${name} (${child.model}): cameras on a hub can't be used without the Tapo app.`);
      return;
    }
    if (kind === 'button') {
      const bc = this.buttonCfg.get(child.device_id) || {};
      const rot = createRotation(bc.rotate, this);
      h = new ButtonAccessory(this, this.accessoryFor(child.device_id, name, Categories.PROGRAMMABLE_SWITCH), hub, child, {
        turnButtons: bc.turnButtons !== false,
        rotation: rot,
        nameFor: (c) => (this.overrides.get(c.device_id) || {}).name || c.nickname || c.model,
      });
      if (rot) {this.log.info(`${name}: turning the dial controls ${rot.describe()}.`);}
    } else if (kind === 'motion') {
      h = new MotionAccessory(this, this.accessoryFor(child.device_id, name, Categories.SENSOR), hub, child);
      if (!hub.hasLogs) {hub.hasStates = true;} // its state in the list is all there is
    } else if (HUB_DEVICES[kind]) {
      const [Type, category] = HUB_DEVICES[kind];
      h = new Type(this, this.accessoryFor(child.device_id, name, Categories[category]), new Relay(hub, child, kind), child);
      hub.hasStates = true;
    } else {
      this.log.info(`${name} (${child.model}) on the hub is not supported yet.`);
      return;
    }
    h.setInfo({ model: child.model, serial: child.mac, firmware: child.fw_ver });
    h.serial = normSerial(child.mac);
    if (h.serial) {this.childBySerial.set(h.serial, child.device_id);}
    h.setReachable(child.status !== 'offline');
    h.updateChild(child);
    this.handlers.set(child.device_id, h);
    hub.childHandlers.push(h);
    if (kind === 'valve') {this.valveExtras(hub, child, name, o);}
    if (hub.hasLogs && ['button', 'motion', 'contact', 'leak', 'presence'].includes(kind)) {this.watchHub(hub).watch(child.device_id, kind);}
  }

  /** Child lock and boost of a radiator valve. */
  valveExtras(hub, child, name, o) {
    const id = `${child.device_id}:extras`;
    const host = this.hostOf(child.device_id);
    if (o.childLock !== true && o.boost !== true) {
      this.unregister(this.uuid(id), 'is switched off in the settings: removed from HomeKit');
      if (host) {this.clearExtras(host);}
      return;
    }
    const source = valveSwitches(this.handlers.get(child.device_id).device, o);
    const x = this.extra(id, `${name} Extras`, hub, source, hub.id, host);
    if (!x) {return;}
    if (!host) {x.setInfo({ model: child.model, serial: child.mac, firmware: child.fw_ver });}
    x.show(source.list());
    x.childId = child.device_id;
    x.fromList = true;
    x.updateChild = (c) => x.take(source.states(c));
    x.updateChild(child);
    this.handlers.get(child.device_id).extras = x;
    hub.childHandlers.push(x);
  }

  /** An infrared remote on an H110: the keys chosen in the settings. */
  addRemote(hub, child, name, o) {
    const keys = [].concat(o.keys || []).map(String);
    if (!keys.length) {
      this.unregister(this.uuid(child.device_id), 'has no keys ticked in the settings: removed from HomeKit');
      this.log.info(`${name}: an infrared remote with ${remoteKeys(child).length} keys. Tick the ones you want in the plugin settings (Devices → the hub).`);
      return;
    }
    const source = infraredRemote(hub, child, keys);
    const x = this.extra(child.device_id, name, hub, source, hub.id);
    if (!x) {return;}
    x.setInfo({ model: child.model, serial: child.device_id.slice(0, 32), firmware: '1.0' });
    x.show(source.list());
    x.childId = child.device_id;
    x.updateChild = () => {};
    hub.childHandlers.push(x);
  }

  /** The button of a doorbell that belongs to a hub. The call doesn't say which one rang, so there is one for all. */
  hubDoorbell(hub, child, name) {
    const id = `${hub.info?.device_id || hub.id}:doorbell`;
    if (this.handlers.has(id)) {return;}
    const { Service, Characteristic, Categories } = this.api.hap;
    const bell = new BaseAccessory(this, this.accessoryFor(id, name, Categories.PROGRAMMABLE_SWITCH, hub.id), hub);
    bell.setInfo({ model: child.model, serial: child.mac || id.slice(0, 32), firmware: hub.info?.fw_ver });
    const press = bell.service(Service.StatelessProgrammableSwitch, name).getCharacteristic(Characteristic.ProgrammableSwitchEvent);
    press.setProps({ validValues: [Characteristic.ProgrammableSwitchEvent.SINGLE_PRESS] });
    this.handlers.set(id, bell);
    this.rings.add(id, () => hub.ip, () => {
      this.log.info(`${name}: somebody is at the door`);
      press.sendEventNotification(Characteristic.ProgrammableSwitchEvent.SINGLE_PRESS);
    });
  }

  /** The hub's event watcher (buttons and motion), started when the first of them shows up. */
  watchHub(hub) {
    let watcher = this.watchers.get(hub.id);
    if (watcher) {return watcher;}
    watcher = new HubWatcher(hub, { intervalMs: this.buttonPollMs, debug: (m) => this.log.debug(m) });
    watcher.on('event', (ev) => this.onHubEvent(ev));
    watcher.on('error', () => {});
    const listening = (id, ok) => this.handlers.get(id)?.setListening?.(ok);
    watcher.on('listening', (id) => listening(id, true));
    watcher.on('offline', (err) => {
      this.log.warn(`Hub ${this.label(hub)}: button/sensor updates paused (${err.message}), retrying.`);
      for (const id of watcher.children.keys()) {listening(id, false);}
    });
    watcher.on('online', () => {
      this.log.info(`Hub ${this.label(hub)}: button/sensor updates working again.`);
      for (const [id, st] of watcher.children) {if (st.at) {listening(id, true);}}
    });
    this.watchers.set(hub.id, watcher);
    setImmediate(() => {if (!this.stopped) {watcher.start();}});
    this.log.info(`Hub ${this.label(hub)}: checking its buttons and sensors every ${this.buttonPollMs} ms.`);
    return watcher;
  }

  async refreshChildren(hub) {
    hub.lastChildren = Date.now();
    const asked = moment();
    try {
      const children = await hub.getChildren();
      if (hub.listFails >= LIST_TRIES) {this.log.info(`Hub ${this.label(hub)}: its devices can be read again.`);}
      hub.listFails = 0;
      this.addChildren(hub, children);
      for (const c of children) {
        const h = this.handlers.get(c.device_id);
        if (h) {
          h.setReachable(c.status !== 'offline');
          if (h.device?.wroteAt > asked) {continue;} // switched since the list was asked for
          h.updateChild(c);
          if (h.extras) {
            h.extras.setReachable(c.status !== 'offline');
            h.extras.updateChild(c);
          }
        }
      }
      if (children.complete) { // taken off the hub in the Tapo app
        const there = new Set(children.map((c) => c.device_id));
        for (const h of hub.childHandlers) {if (h.childId && !there.has(h.childId)) {h.setReachable(false);}}
      }
    } catch (err) {
      this.log.debug(`hub children refresh: ${err.message}`);
      hub.lastChildren -= 50_000; // sooner than the usual minute
      hub.listFails = (hub.listFails || 0) + 1;
      if (hub.listFails !== LIST_TRIES) {return;}
      this.log.warn(`Hub ${this.label(hub)} answers, but doesn't give the state of its devices (${err.message}): the ones that depend on it show No Response, retrying.`);
      for (const h of hub.childHandlers || []) {if (h.fromList) {h.setReachable(false);}}
    }
  }

  /** Hub children the user hid in the settings: remove them from HomeKit. */
  removeHidden() {
    for (const [id, o] of this.overrides) {
      if (o.hidden) {this.unregister(this.uuid(id));}
    }
  }

  /** A hidden device: read its id once (never switch it) and remove its accessory if there is one. */
  async purgeHidden(dev) {
    if (!dev.supported) {return;}
    for (const [uuid, acc] of [...this.cached]) {if (acc.context.parentId === dev.id) {this.unregister(uuid);}}
    this.dropMatter((ctx) => ctx.parentId === dev.id);
    try {
      const info = await dev.getInfo();
      if (info.device_id) {this.unregister(this.uuid(info.device_id));}
    } catch {}
  }

  unregister(uuid, why = 'hidden') {
    const acc = this.cached.get(uuid);
    if (!acc) {return;}
    this.cached.delete(uuid);
    this.api.unregisterPlatformAccessories(PLUGIN, PLATFORM, [acc]);
    this.log.info(why === 'hidden' ? `Removed hidden "${acc.displayName}" from HomeKit.` : `"${acc.displayName}" ${why}.`);
  }
}

module.exports = { TapoHubPlatform, PLUGIN, PLATFORM };
