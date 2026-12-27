'use strict';
// "Matter fast lane": the hub sends dial turns over Matter as they happen.
//
// Tapo hubs share their S200 buttons over Matter as Dimmer Switches: a *client* of On/Off and
// Level Control that sends commands to whatever its Binding list names. The local Tapo API only
// shows turns in the trigger log, which the hub fills in bursts 1-3 s late. So:
//   1. one matter.js node (in this plugin) joins the hub as an extra Matter admin (multi-admin,
//      next to Apple Home), using a pairing code from the Tapo app or Apple Home;
//   2. it gives each button a receiver endpoint (an invisible dimmable light) and allows the hub
//      to operate it;
//   3. it writes the hub-side Binding of each button endpoint to its receiver;
//   4. Level Control "step" commands that arrive are turned into dial events (stepSize = degrees).
// Our node is never commissionable itself: it only lives in its own fabric.

const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { loadMatter } = require('./load');

const normSerial = (s) => String(s || '').replace(/[^0-9a-f]/gi, '').toUpperCase();

/** Level Control step/move request → signed degrees (Matter StepMode: 0 = up, 1 = down). */
function stepDegrees(req) {
  const size = Number(req && req.stepSize) || 0;
  return (Number(req && req.stepMode) === 1 ? -1 : 1) * size;
}

const OPERATE = 3;
const CASE = 2;
const LEVEL_CONTROL = 8;

class FastLane extends EventEmitter {
  /**
   * @param {object} o
   * @param {string} o.storageDir where matter.js keeps the fabric (survives restarts)
   * @param {number} [o.port] UDP port of our node
   * @param {string} [o.pairingCode] 11-digit code of a hub in pairing mode (used once)
   * @param {object} o.log homebridge logger (info/warn/debug)
   * @param {boolean} [o.quietMatterLog] set matter.js's own log level to warnings
   */
  constructor({ storageDir, port = 5560, pairingCode, log, quietMatterLog = true, loader = loadMatter }) {
    super();
    this.storageDir = storageDir;
    this.port = port;
    this.pairingCode = pairingCode ? String(pairingCode).replace(/[^0-9]/g, '') : '';
    this.log = log;
    this.quietMatterLog = quietMatterLog;
    this.loader = loader;
    this.stateFile = path.join(storageDir, 'fastlane.json');
    this.requestFile = path.join(storageDir, 'pair-request.json'); // written by the settings page
    this.saved = this.readState();
    this.receivers = new Map(); // serial -> endpoint
    this.bound = new Map(); // serial -> { hub nodeId, endpoint number }
    this.status = { state: 'stopped', hubs: [], error: null, matter: null, paired: this.saved.paired }; // paired: also while the hub is away
  }

  readState() {
    try {
      const s = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
      return { usedCodes: s.usedCodes || [], receivers: s.receivers || [], paired: Boolean(s.status?.paired || s.status?.hubs?.length) };
    } catch {
      return { usedCodes: [], receivers: [], paired: false };
    }
  }

  writeState() {
    try {
      fs.mkdirSync(this.storageDir, { recursive: true });
      fs.writeFileSync(this.stateFile, JSON.stringify({ ...this.saved, status: this.status, savedAt: new Date().toISOString() }, null, 2));
    } catch (err) {
      this.log.debug(`fast lane: could not save state: ${err.message}`);
    }
  }

  setStatus(patch) {
    Object.assign(this.status, patch);
    if (this.node && ['running', 'unpaired'].includes(patch.state)) {this.status.paired = this.node.peers.commissioned.length > 0;}
    this.writeState();
  }

  async start() {
    this.setStatus({ state: 'starting', error: null });
    const M = this.M = await this.loader();
    this.status.matter = M.version;
    if (this.quietMatterLog) {
      try {
        M.Logger.defaultLogLevel = M.LogLevel.WARN;
      } catch {}
    }
    const env = new M.Environment('tapo-hub-fastlane', M.Environment.default);
    env.vars.set('storage.path', this.storageDir);

    const lane = this;
    const Req = M.DimmableLightRequirements;
    class RxOnOff extends Req.OnOffServer {
      // the S200 sends Toggle for a press (toggle() calls on()/off() itself, so only hook this)
      toggle() {
        lane.command(this.endpoint, 'toggle');
        return super.toggle();
      }
    }
    // Only the command counts: there is no light here, so no level to change (matter.js would answer the hub
    // with an error, "CurrentLevel is null").
    class RxLevel extends Req.LevelControlServer {
      step(r) {
        lane.command(this.endpoint, 'step', r);
      }
      stepWithOnOff(r) {
        lane.command(this.endpoint, 'step', r);
      }
      move(r) {
        lane.command(this.endpoint, 'move', r);
      }
      moveWithOnOff(r) {
        lane.command(this.endpoint, 'move', r);
      }
    }
    this.RxDevice = M.DimmableLightDevice.with(RxOnOff, RxLevel);

    this.node = await M.ServerNode.create({
      environment: env,
      id: 'fastlane',
      network: { port: this.port },
      commissioning: { enabled: false },
      controller: { adminFabricLabel: 'Homebridge Tapo Hub' },
      productDescription: { name: 'Tapo Hub fast lane', deviceType: M.DimmableLightDevice.deviceType },
      basicInformation: {
        vendorName: 'homebridge-tapo-hub', vendorId: 0xfff1, productName: 'Tapo Hub fast lane', productId: 0x8001,
        nodeLabel: 'Tapo Hub fast lane', serialNumber: 'tapo-hub-fastlane',
        hardwareVersion: 1, softwareVersion: 1,
      },
    });
    // receivers known from earlier runs must exist before the node starts (same endpoint numbers)
    for (const serial of this.saved.receivers) {await this.receiver(serial);}
    await this.node.start();

    if (this.pairingCode && !this.saved.usedCodes.includes(this.pairingCode)) {
      await this.commission(this.pairingCode);
    }
    this.watchRequests();
    const hubs = this.node.peers.commissioned;
    if (!hubs.length) {
      this.setStatus({ state: 'unpaired' });
      this.log.info('Matter fast lane: not paired with a hub yet. Put the hub in pairing mode and press "Pair now" in the plugin settings.');
      return;
    }
    for (const hub of hubs) {await this.setupHub(hub);}
    this.setStatus({ state: 'running' });
  }

  /** "Pair now" on the settings page drops a request file; pair while running, no restart. */
  watchRequests() {
    this.requestTimer = setInterval(() => this.checkRequest().catch((err) => this.log.debug(`fast lane request: ${err.message}`)), 2000);
    if (this.requestTimer.unref) {this.requestTimer.unref();}
  }

  async checkRequest() {
    if (this.pairing || !fs.existsSync(this.requestFile)) {return;}
    let req;
    try {
      req = JSON.parse(fs.readFileSync(this.requestFile, 'utf8'));
    } finally {
      fs.rmSync(this.requestFile, { force: true });
    }
    const code = String(req.code || '').replace(/[^0-9]/g, '');
    if (!code) {return;}
    this.pairing = true;
    this.setStatus({ state: 'pairing', error: null });
    try {
      const before = new Set(this.node.peers.commissioned.map((h) => String(h.state.commissioning.peerAddress.nodeId)));
      await this.commission(code);
      for (const hub of this.node.peers.commissioned) {
        if (!before.has(String(hub.state.commissioning.peerAddress.nodeId))) {await this.setupHub(hub);}
      }
      this.setStatus({ state: this.node.peers.commissioned.length ? 'running' : 'unpaired' });
    } catch (err) {
      this.setStatus({ state: this.node.peers.commissioned.length ? 'running' : 'unpaired', error: err.message });
    } finally {
      this.pairing = false;
    }
  }

  async commission(code) {
    this.log.info('Matter fast lane: pairing with the hub…');
    try {
      await this.node.peers.commission({ pairingCode: code });
      this.saved.usedCodes.push(code);
      this.writeState();
      this.log.info('Matter fast lane: paired with the hub.');
      this.setStatus({ error: null, pairedAt: new Date().toISOString() });
    } catch (err) {
      this.saved.usedCodes.push(code); // never retry a code: they expire, a new one is needed
      this.setStatus({ error: `pairing failed: ${err.message}` });
      this.log.warn(`Matter fast lane: pairing failed (${err.message}). Pairing codes only work for a few minutes: put the hub in pairing mode again and press "Pair now" with the new code.`);
    }
  }

  /** Receiver endpoint for one button (created once, kept by id). */
  async receiver(serial) {
    let ep = this.receivers.get(serial);
    if (ep) {return ep;}
    ep = await this.node.add(this.RxDevice, { id: `rx-${serial.toLowerCase()}` });
    ep.rxSerial = serial;
    this.receivers.set(serial, ep);
    if (!this.saved.receivers.includes(serial)) {
      this.saved.receivers.push(serial);
      this.writeState();
    }
    return ep;
  }

  async setupHub(hub) {
    const M = this.M;
    if (!hub.lifecycle.isOnline) {await hub.start();}
    if (!hub.lifecycle.isSeeded) {
      await withTimeout(new Promise((r) => hub.lifecycle.seeded.once(r)), 60_000, 'hub did not answer over Matter');
    }
    const addr = hub.state.commissioning.peerAddress;
    const fabricIndex = addr.fabricIndex;
    const own = this.node.state.operationalCredentials.fabrics.find((f) => f.fabricIndex === fabricIndex);
    if (!own) {throw new Error('own fabric missing');}

    // allow the hub to operate our receivers
    const acl = this.node.state.accessControl.acl;
    const has = acl.some((e) => e.fabricIndex === fabricIndex && e.privilege >= OPERATE && (e.subjects || []).some((s) => String(s) === String(addr.nodeId)));
    if (!has) {
      await this.node.setStateOf(M.AccessControlServer, {
        acl: [...acl, { privilege: OPERATE, authMode: CASE, subjects: [addr.nodeId], targets: null, fabricIndex }],
      });
    }

    const info = { nodeId: String(addr.nodeId), name: safe(() => hub.state.basicInformation.productName) || 'hub', buttons: [] };
    for (const number of safe(() => hub.state.descriptor.partsList) || []) {
      const ep = hub.endpoints.require(number);
      const clientList = safe(() => ep.state.descriptor.clientList) || [];
      const serial = normSerial(safe(() => ep.state.bridgedDeviceBasicInformation.serialNumber));
      if (!clientList.includes(LEVEL_CONTROL) || !serial) {continue;}
      const name = safe(() => ep.state.bridgedDeviceBasicInformation.nodeLabel) || serial;
      const rx = await this.receiver(serial);
      const want = [6, LEVEL_CONTROL].map((cluster) => ({ node: own.nodeId, endpoint: rx.number, cluster }));
      const current = safe(() => ep.state.binding.binding) || [];
      const same = want.every((w) => current.some((c) => String(c.node) === String(w.node) && c.endpoint === w.endpoint && c.cluster === w.cluster));
      if (!same) {
        await ep.setStateOf(M.BindingClient, {
          binding: want.map((w) => ({ node: w.node, endpoint: M.types.EndpointNumber(w.endpoint), cluster: M.types.ClusterId(w.cluster), fabricIndex: M.types.FabricIndex.OMIT_FABRIC })),
        });
        this.log.info(`Matter fast lane: ${name} now sends its turns directly.`);
      }
      this.bound.set(serial, { hub: info.nodeId, endpoint: number, name });
      info.buttons.push({ serial, name, endpoint: number });
    }
    this.status.hubs = this.status.hubs.filter((h) => h.nodeId !== info.nodeId).concat(info);
    this.writeState();
    this.log.info(`Matter fast lane: ${info.buttons.length ? info.buttons.map((b) => b.name).join(', ') : 'no dial buttons found'} on ${info.name}.`);
    this.emit('bound', info);
  }

  /** A command arrived at a receiver endpoint. */
  command(endpoint, cmd, req) {
    const serial = endpoint.rxSerial || normSerial(String(endpoint.id).replace(/^rx-/, ''));
    const at = Date.now();
    if (cmd === 'step') {
      const degrees = stepDegrees(req);
      if (degrees) {this.emit('event', { serial, type: 'rotate', degrees, at });}
    } else {
      this.emit('event', { serial, type: cmd, at, req });
    }
  }

  isBound(serial) {
    return this.status.state === 'running' && this.bound.has(normSerial(serial));
  }

  async stop() {
    clearInterval(this.requestTimer);
    if (this.status.state !== 'error') {this.setStatus({ state: 'stopped' });}
    try {
      if (this.node) {await this.node.close();}
    } catch (err) {
      this.log.debug(`fast lane: close: ${err.message}`);
    }
  }
}

function safe(fn) {
  try {
    return fn();
  } catch {
    return undefined;
  }
}

function withTimeout(p, ms, msg) {
  let t;
  return Promise.race([p, new Promise((_, rej) => {t = setTimeout(() => rej(new Error(msg)), ms);})]).finally(() => clearTimeout(t));
}

module.exports = { FastLane, stepDegrees, normSerial };
