'use strict';
// The switches of a camera that only the Tapo app has: privacy, lamp, siren, following people, saved positions, and the
// status light and night vision of its settings. The Camera Account can't do any of this, so they need the TP-Link account
// that owns the camera, and its login (lib/transport/camera.js). One connection per camera, read together.
// Requests as the Tapo app sends them (libtapocameranetwork: Method, Module, Section).

const { CameraTransport } = require('../transport/camera');

const POLL_MS = 15_000, RETRY_MS = 10 * 60_000;
const NEEDS_OWNER = ' The camera switches need the TP-Link account that owns the camera (step 1 of the settings).';
const onOff = (v) => (v ? 'on' : 'off');
/** `status` wherever the answer keeps it: some have it on top, some inside their module. */
const statusOf = (r) => {
  if (!r || typeof r !== 'object') {return undefined;}
  if (r.status !== undefined && typeof r.status !== 'object') {return Number(r.status) > 0 || r.status === 'on';}
  for (const v of Object.values(r)) {
    const s = statusOf(v);
    if (s !== undefined) {return s;}
  }
  return undefined;
};
const field = (key, module, section, name) => (r) => {
  const v = r?.[module]?.[section]?.[name];
  return v === undefined ? {} : { [key]: v === 'on' };
};

/** name → the component a camera must have, what reads it, and the requests that set it. The first that fits counts. */
const CONTROLS = {
  privacy: [{
    needs: 'lensMask', read: ['getLensMaskConfig', { lens_mask: { name: ['lens_mask_info'] } }], parse: field('privacy', 'lens_mask', 'lens_mask_info', 'enabled'),
    write: (on) => ['setLensMaskConfig', { lens_mask: { lens_mask_info: { enabled: onOff(on) } } }],
  }],
  light: [{
    needs: 'floodlight', read: ['getFloodlightStatus', { floodlight: { get_floodlight_status: '' } }], parse: (r) => ({ light: statusOf(r) }),
    write: (on) => ['manualFloodlightOp', { floodlight: { manual_floodlight_op: { action: on ? 'start' : 'stop' } } }],
  }, {
    needs: 'whiteLamp', read: ['getWhitelampStatus', { image: { get_wtl_status: ['null'] } }], parse: (r) => ({ light: statusOf(r) }),
    // it can only be turned over, so it is looked at first
    write: (on, now) => (now === on ? null : ['reverseWhitelampStatus', { image: { reverse_wtl_status: ['null'] } }]), lookFirst: true,
  }],
  siren: [{
    needs: 'manualAlarm', read: ['getManualAlarmStatus', { msg_alarm: { get_manual_alarm_status: '' } }], parse: (r) => ({ siren: statusOf(r) }),
    write: (on) => ['doManualAlarm', { msg_alarm: { manual_alarm: { action: on ? 'start' : 'stop' } } }],
  }],
  tracking: [{
    needs: 'targetTrack', read: ['getTargetTrackConfig', { target_track: { name: ['target_track_info'] } }], parse: field('tracking', 'target_track', 'target_track_info', 'enabled'),
    write: (on) => ['setTargetTrackConfig', { target_track: { target_track_info: { enabled: onOff(on) } } }],
  }],
  statusLight: [{
    needs: 'led', read: ['getLedStatus', { led: { name: ['config'] } }], parse: field('statusLight', 'led', 'config', 'enabled'),
    write: (on) => ['setLedStatus', { led: { config: { enabled: onOff(on) } } }],
  }],
  nightVision: [{
    needs: 'dayNightMode', read: ['getLightFrequencyInfo', { image: { name: 'common' } }],
    parse: (r) => (r?.image?.common?.inf_type === undefined ? {} : { nightVision: r.image.common.inf_type !== 'off' }), // auto or on
    write: (on) => ['setDayNightModeConfig', { image: { common: { inf_type: on ? 'auto' : 'off' } } }],
  }],
};

class CameraControls {
  /** @param {object} o { cam: { ip, name }, accounts, port, rec: the camera's discovery answer (or a function giving it), log } */
  constructor({ cam, accounts, port, rec = () => null, log, pollMs = POLL_MS, form = null }) {
    Object.assign(this, { cam, rec, log, pollMs });
    const r = rec() || {};
    this.link = new CameraTransport({ host: cam.ip, port: port || r.port || 443, accounts, mac: r.mac, owner: r.owner, protocol: r.protocol, pake: r.pake, userHash: r.userHash, form });
    this.used = new Map(); // name → the entry of CONTROLS that fits this camera
    this.wanted = new Set();
    this.state = {};
    this.listeners = new Set();
    this.reachable = false;
  }

  /** Ask for a control before start(). `fn(state, reachable)` is called after every reading. */
  use(names, fn) {
    for (const n of [].concat(names)) {this.wanted.add(n);}
    if (fn) {this.listeners.add(fn);}
  }

  tell() {
    for (const fn of this.listeners) {fn(this.state, this.reachable);}
  }

  start() {
    this.poll();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  async features() {
    if (this.components) {return;}
    const r = await this.link.request('getAppComponentList', { app_component: { name: 'app_component_list' } });
    const list = r.app_component?.app_component_list;
    if (!Array.isArray(list)) {throw new Error('the camera did not say what it can do');}
    this.components = new Set(list.map((c) => c.name));
    for (const name of this.wanted) {
      const fits = (CONTROLS[name] || []).find((c) => this.components.has(c.needs));
      if (fits) {this.used.set(name, fits);}
    }
    if (this.wanted.has('presets') && this.components.has('ptz')) {await this.readPresets();}
    const missing = [...this.wanted].filter((n) => (n === 'presets' ? !this.presets : !this.used.has(n)));
    if (missing.length) {this.log.info(`${this.cam.name}: this camera has no ${missing.map((n) => LABELS[n]).join(', ')} that can be switched from here.`);}
    if (this.onFeatures) {this.onFeatures(this);}
  }

  /** Saved positions: [{ id, name }]. */
  async readPresets() {
    const p = (await this.link.request('getPresetConfig', { preset: { name: ['preset'] } })).preset?.preset || {};
    this.presets = (p.id || []).map((id, i) => ({ id: String(id), name: p.name?.[i] || `Position ${i + 1}` }));
  }

  async read() {
    const list = [...this.used.values()];
    if (!list.length) {return;}
    const answers = await this.link.ask(list.map((c) => ({ method: c.read[0], params: c.read[1] })));
    answers.forEach((a, i) => {
      for (const [k, v] of Object.entries(a.error_code ? {} : list[i].parse(a.result))) {if (v !== undefined) {this.state[k] = v;}}
    });
  }

  /** One after the other: a lamp that can only be turned over is looked at first, and two taps at once would both see the same. */
  set(name, on) {
    const run = () => this.change(name, on);
    const p = (this.line || Promise.resolve()).then(run, run);
    this.line = p.catch(() => {});
    return p;
  }

  async change(name, on) {
    this.link.setHost(this.cam.ip);
    const c = this.used.get(name);
    if (!c) {throw new Error(this.components ? 'this camera can\'t do that' : 'the camera has not answered yet');}
    if (c.lookFirst) {
      const now = c.parse(await this.link.request(...c.read))[name];
      const request = c.write(on, now);
      if (request) {await this.link.request(...request, { once: true });}
    } else {
      await this.link.request(...c.write(on));
    }
    this.state[name] = on;
    this.tell();
  }

  async goTo(id) {
    this.link.setHost(this.cam.ip);
    await this.link.request('motorMoveToPreset', { preset: { goto_preset: { id: String(id) } } });
  }

  async poll() {
    let wait = this.pollMs;
    try {
      this.link.setHost(this.cam.ip);
      this.link.update(this.rec() || undefined);
      await this.features();
      await this.read();
      if (this.told) {this.log.info(`${this.cam.name}: its switches work again.`);}
      this.told = false;
      this.reachable = true;
    } catch (err) {
      this.reachable = false;
      const refused = ['NO_ACCOUNT', 'WRONG_LOGIN', 'REFUSED'].includes(err.code);
      if (refused) {wait = Math.max(wait, RETRY_MS);}
      if (!this.told) {this.log.warn(`${this.cam.name}: ${err.message}.${err.code === 'NO_ACCOUNT' ? NEEDS_OWNER : ''}`);}
      this.told = true;
    }
    this.tell();
    if (!this.stopped) {
      this.timer = setTimeout(() => this.poll(), wait);
      this.timer.unref();
    }
  }
}

const LABELS = { privacy: 'privacy mode', light: 'lamp', siren: 'siren', tracking: 'following of people', presets: 'saved positions', statusLight: 'status light', nightVision: 'night vision' };

module.exports = { CameraControls, CONTROLS, LABELS };
