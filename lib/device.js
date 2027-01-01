'use strict';
// One object per physical device. Requests to a device are serialised by its transport.

const { KlapTransport, TapoError, emailForms } = require('./transport/klap');
const { XorTransport } = require('./transport/xor');
const { TpapTransport } = require('./transport/tpap');
const { AesTransport } = require('./transport/aes');
const { CameraTransport } = require('./transport/camera');
const { md5Upper } = require('./discovery');

const b64 = (s) => {
  if (typeof s !== 'string' || !s) {return s || '';}
  try {
    const t = Buffer.from(s, 'base64').toString('utf8');
    // Nicknames are base64; fall back to the raw string if it doesn't look like base64 text.
    return /^[A-Za-z0-9+/=]+$/.test(s) && !t.includes('�') ? t : s;
  } catch {
    return s;
  }
};

const WRONG_LOGIN = 'it belongs to your account but refuses its password. If the password is right, switch Third-Party Compatibility off and on again in the Tapo app (Me → Third-Party Services)';

/** Speaks Kasa's commands? By its type, since newer firmware answers Tapo's discovery. */
const isKasa = (rec) => rec.family === 'kasa' || /^IOT\./i.test(rec.type || '');

/** H200 and H500: hubs that also hold cameras, and are talked to like one (the app calls them CAMERA_HUB). */
const isCameraHub = (rec) => /^H[2-9]\d\d/.test(rec.model || '') || (Boolean(rec.https) && !/^K?H100/.test(rec.model || ''));

let moments = 0;
/** Counts up. A reading that was asked for before a command was done (`wroteAt`) says what was, not what is. */
const moment = () => ++moments;

const LOGINS = { klap: KlapTransport, tpap: TpapTransport, aes: AesTransport };

/**
 * How to log in to a device; null when we can't, or may not. In the AES login the device gets the account
 * without first proving that it knows it (KLAP and TPAP devices do), so anything on the network that calls
 * itself your plug could ask for it. It is used only for devices the user has allowed it for.
 */
function loginFor(rec, kind, olderLogin) {
  if (kind === 'camera') {return null;} // through their Camera Account (lib/camera)
  if (kind === 'hub' && isCameraHub(rec)) {return ['camera', 'tpap'].includes(rec.protocol) ? CameraTransport : null;}
  if (rec.protocol === 'aes' && (rec.https || !olderLogin)) {return null;} // over HTTPS: old RV20, a third kind
  return LOGINS[rec.protocol] || null;
}

/** What kind of HomeKit accessory a device or hub child becomes. */
function kindOf(rec) {
  const type = String(rec.type || '').toUpperCase();
  const model = String(rec.model || '').toUpperCase();
  const cat = String(rec.category || '');
  if (isKasa(rec)) {
    if (type.includes('CAMERA')) {return 'kasa-camera';}
    if (/LIGHT|BULB/.test(type) || /^(KL|LB|L)\d/.test(model)) {return 'kasa-bulb';}
    if (/ROUTER|HUB|EXTENDER$/.test(type)) {return 'unknown';}
    return 'kasa-plug';
  }
  if (type.includes('HUB')) {return 'hub';}
  if (/CAMERA|DOORBELL/.test(type) || cat === 'camera') {return 'camera';}
  if (type.includes('ROBOVAC')) {return 'vacuum';}
  if (type.includes('CHIME')) {return 'chime';}
  if (/LOCK$/.test(type)) {return 'lock';}
  if (cat === 'ir.remote' || type.includes('REMOTE')) {return 'remote';} // on an H110; its "model" is TV, AC …
  if (cat.includes('button') || /^S200/.test(model)) {return 'button';}
  if (cat.includes('motion') || /^T100/.test(model)) {return 'motion';}
  if (cat.includes('contact') || /^T110/.test(model)) {return 'contact';}
  if (cat.includes('water-leak') || /^T300/.test(model)) {return 'leak';}
  if (cat.includes('temp-hmdt') || /^T31\d/.test(model)) {return 'climate';}
  if (cat.includes('presence')) {return 'presence';}
  if (cat.startsWith('subg.plugswitch') || /^S2[12]0/.test(model)) {return 'hub-switch';}
  if (cat === 'subg.trv' || /^KE1\d0/.test(model)) {return 'valve';}
  if (type.includes('BULB') || /^L\d/.test(model)) {return 'bulb';}
  if (type.includes('PLUG') || /^P\d/.test(model)) {return 'plug';}
  if (type.includes('SWITCH') || /^S5/.test(model)) {return 'switch';}
  return 'unknown';
}

/** Which of the accounts a device belongs to, by its discovery answer (-1: none of them, or unknown). */
function ownerIndex(rec, accounts) {
  if (!rec.owner) {return -1;}
  return (accounts || []).findIndex((a) => a && emailForms(a.email).some((e) => md5Upper(e) === rec.owner));
}

/**
 * What Tapo and Kasa devices have in common: an address that can change, a login method that can change
 * (Third-Party Compatibility in the Tapo app switches it, and so do firmware updates), and the accounts.
 */
class NetDevice {
  constructor(rec, { accounts, timeoutMs = 5000, olderLogin = false } = {}) {
    this.rec = { ...rec };
    this.olderLogin = olderLogin;
    this.id = rec.id;
    this.kind = kindOf(rec);
    this.info = null;
    this.accounts = accounts || [];
    this.timeoutMs = timeoutMs;
    this.transport = null;
    this.connect();
  }

  get supported() {
    return this.transport !== null;
  }

  get ip() {
    return this.rec.ip;
  }

  connect() {
    const { ip, port, mac, owner, https, loginVersion, protocol, pake, userHash } = this.rec;
    const Login = loginFor(this.rec, this.kind, this.olderLogin);
    if (Login && !(this.transport instanceof Login)) {
      this.transport = new Login({ host: ip, port: port || 80, accounts: this.accounts, timeoutMs: this.timeoutMs, mac, owner, tls: https, loginVersion, protocol, pake, userHash });
    } else if (this.transport) {
      if (Login && 'tls' in this.transport) {this.transport.tls = Boolean(https);}
      if (this.transport.update) {this.transport.update(this.rec);}
      this.transport.setHost(ip, Login ? port || 80 : undefined); // an answer without a known login: only its address counts
    }
  }

  /** A newer discovery answer. A device that worked keeps its connection either way, so it comes back by itself. */
  update(rec) {
    Object.assign(this.rec, rec);
    this.connect();
  }

  /** Account index that owns the device (after the first successful handshake); null without a login. */
  get accountIndex() {
    return this.transport ? this.transport.account ?? null : null;
  }

  async send(message, opts) {
    if (!this.transport) {throw new TapoError(unsupportedReason(this.rec, this) || `${this.rec.model} is not supported yet`, 'UNSUPPORTED');}
    try {
      return await this.transport.send(message, opts);
    } catch (err) {
      if (err.code === 'NO_ACCOUNT' && ownerIndex(this.rec, this.transport.accounts) >= 0) {throw new TapoError(WRONG_LOGIN, 'WRONG_LOGIN');}
      throw err;
    }
  }
}

class TapoDevice extends NetDevice {
  async request(method, params, opts) {
    const json = await this.send(params === undefined ? { method } : { method, params }, opts);
    if (json.error_code !== 0) {
      throw new TapoError(`${method}: device error ${json.error_code}`, json.error_code);
    }
    return json.result || {};
  }

  async getInfo() {
    const info = await this.request(this.kind === 'lock' ? 'getDeviceInfo' : 'get_device_info');
    info.nickname = b64(info.nickname);
    if (info.ssid) {info.ssid = b64(info.ssid);}
    this.info = info;
    return info;
  }

  /** opts.once: see lib/transport/http.js */
  async setInfo(params, opts) {
    const r = await this.request('set_device_info', params, opts);
    this.wroteAt = moment();
    return r;
  }

  async getEnergy() {
    const e = await this.request('get_energy_usage');
    return { watts: typeof e.current_power === 'number' ? e.current_power / 1000 : null, todayWh: e.today_energy ?? null, monthWh: e.month_energy ?? null };
  }

  // ---- hubs
  async getChildren() {
    const out = [];
    let start = 0;
    for (let page = 0; page < 10; page++) {
      const r = await this.request('get_child_device_list', { start_index: start });
      const list = r.child_device_list || [];
      for (const c of list) {
        c.nickname = b64(c.nickname ?? c.name); // the lamps of an L730 call it `name`
        out.push(c);
      }
      start += list.length;
      out.complete = start >= (r.sum || 0);
      if (!list.length || out.complete) {break;}
    }
    return out;
  }

  /**
   * Requests for one relay of a device with several (lib/relays.js). Sent the way the Tapo app does it
   * (several requests in one envelope); a device that refuses that gets them one by one, and what
   * worked is tried first the next time. Answers: [{ method, error_code, result }], in order. An error
   * is thrown, except with `partial`: then only when every request failed.
   */
  async childCall(childId, requests, { partial = false, once = false } = {}) {
    const use = requests.every((r) => r.method.startsWith('get_')) ? 'read' : 'write';
    this.childForm = this.childForm || {};
    const forms = this.childForm[use] === 'single' ? ['single', 'multiple'] : ['multiple', 'single'];
    let first = null;
    for (const form of forms) {
      try {
        const answer = form === 'multiple' ? await this.childMultiple(childId, requests, { once }) : await this.childSingle(childId, requests, { once });
        const bad = answer.filter((a) => a.error_code !== 0);
        if (bad.length && (!partial || bad.length === answer.length)) {
          throw new TapoError(`${bad[0].method}: device error ${bad[0].error_code}`, bad[0].error_code);
        }
        this.childForm[use] = form;
        if (this.trace) {this.trace({ childId, requests, form, answer });}
        return answer;
      } catch (error) {
        if (this.trace) {this.trace({ childId, requests, form, error });}
        if (typeof error.code !== 'number') {throw error;} // not an answer from the device: network, login
        first = first || error;
      }
    }
    throw first;
  }

  async childMultiple(childId, requests, opts) {
    const r = await this.request('control_child', { device_id: childId, requestData: { method: 'multipleRequest', params: { requests } } }, opts);
    const rd = r.responseData || {};
    if (rd.error_code) {throw new TapoError(`control_child: device error ${rd.error_code}`, rd.error_code);}
    const list = rd.result && rd.result.responses;
    if (!Array.isArray(list)) {throw new TapoError('control_child: unexpected answer', -1);}
    return requests.map((q, i) => {
      const a = list.find((x) => x.method === q.method) || list[i] || {};
      return { method: q.method, error_code: a.error_code ?? (a.method ? 0 : -1), result: a.result };
    });
  }

  async childSingle(childId, requests, opts) {
    const out = [];
    for (const { method, params } of requests) {
      try {
        out.push({ method, error_code: 0, result: await this.childRequest(childId, method, params, opts) });
      } catch (err) {
        if (typeof err.code !== 'number') {throw err;}
        out.push({ method, error_code: err.code });
      }
    }
    return out;
  }

  async childRequest(childId, method, params, opts) {
    const r = await this.request('control_child', {
      device_id: childId,
      requestData: params === undefined ? { method } : { method, params },
    }, opts);
    const rd = r.responseData || {};
    if (rd.error_code && rd.error_code !== 0) {
      throw new TapoError(`${method} (child): device error ${rd.error_code}`, rd.error_code);
    }
    return rd.result || {};
  }

  /** A hub's siren, with the sound, volume and duration chosen in the Tapo app. */
  soundAlarm(on) {
    return on ? this.request('play_alarm', {}) : this.request('stop_alarm');
  }

  /** Does this hub hand out the log of its sensors (button presses, motion at once)? */
  get hasLogs() {return true;}

  /** Newest trigger-log entries of a hub child (buttons, sensors), newest first. */
  async triggerLogs(childId, pageSize = 5, opts) {
    const r = await this.childRequest(childId, 'get_trigger_logs', { page_size: pageSize, start_id: 0 }, opts);
    return r.logs || [];
  }
}

/**
 * H200 and H500: hubs that also hold cameras. The sensors on them are the same as on an H100, but the hub is
 * talked to like a camera: other names, and everything in one envelope. What it does not hand out is the
 * log of its sensors, so button presses can't be seen (python-kasa#1699, on firmware 1.6.1).
 */
class CameraHubDevice extends TapoDevice {
  /** Several requests at once → their answers in the same order: [{ error_code, result }]. */
  async ask(requests, opts) {
    const r = await this.send({ method: 'multipleRequest', params: { requests } }, opts);
    const list = r.result && r.result.responses;
    if (r.error_code || !Array.isArray(list)) {throw new TapoError(`${requests[0].method}: device error ${r.error_code}`, r.error_code || -1);}
    return requests.map((q, i) => ({ error_code: 0, ...(list[i] || { error_code: -1 }) }));
  }

  async request(method, params, opts) {
    const [a] = await this.ask([{ method, params: params || {} }], opts);
    if (a.error_code) {throw new TapoError(`${method}: device error ${a.error_code}`, a.error_code);}
    return a.result || {};
  }

  async getInfo() {
    const [info, siren] = await this.ask([
      { method: 'getDeviceInfo', params: { device_info: { name: ['basic_info'] } } },
      { method: 'getSirenStatus', params: { siren: {} } },
    ]);
    const b = info.result?.device_info?.basic_info || info.result?.device_info?.info;
    if (info.error_code || !b) {throw new TapoError(`getDeviceInfo: device error ${info.error_code}`, info.error_code || -1);}
    const status = siren.error_code ? null : siren.result?.status;
    this.info = { device_id: b.dev_id, nickname: b.device_alias, model: b.device_model, type: b.device_type, mac: b.mac, fw_ver: b.sw_version, hw_ver: b.hw_version, ...(status ? { in_alarm: status !== 'off' } : {}) };
    return this.info;
  }

  async getChildren() {
    const out = [];
    for (let page = 0; page < 10; page++) {
      const r = await this.request('getChildDeviceList', { childControl: { start_index: out.length } });
      const list = r.child_device_list || [];
      for (const c of list) {
        out.push(c.category === 'camera' || c.device_model // a camera on the hub describes itself in its own words
          ? { ...c, category: 'camera', type: c.device_type, model: c.device_model, nickname: c.alias, status: c.online === false ? 'offline' : 'online' }
          : { ...c, nickname: b64(c.nickname) });
      }
      out.complete = out.length >= (r.sum || 0);
      if (!list.length || out.complete) {break;}
    }
    return out;
  }

  async childMultiple(childId, requests, opts) {
    const answers = await this.ask(requests.map(({ method, params }) => ({ method: 'controlChild', params: { childControl: { device_id: childId, request_data: params === undefined ? { method } : { method, params } } } })), opts);
    return requests.map(({ method }, i) => {
      const inner = answers[i].result?.response_data;
      return { method, error_code: answers[i].error_code || (inner ? inner.error_code || 0 : -1), result: inner?.result };
    });
  }

  async childRequest(childId, method, params, opts) {
    const [a] = await this.childMultiple(childId, [{ method, params }], opts);
    if (a.error_code) {throw new TapoError(`${method} (child): device error ${a.error_code}`, a.error_code);}
    return a.result || {};
  }

  soundAlarm(on) {
    return this.request('setSirenStatus', { siren: { status: on ? 'on' : 'off' } });
  }

  get hasLogs() {return false;}
}

const LAMP = 'smartlife.iot.smartbulb.lightingservice', STRIP = 'smartlife.iot.lightStrip', DIMMER = 'smartlife.iot.dimmer';
/** White range of Kasa lamps by model (they don't report it); the widest for ones not listed. */
const KASA_WHITE = [[/^(KL125|KL400|KL420)/, [2500, 6500]], [/^KL120/, [2700, 5000]], [/^LB120/, [2700, 6500]]];

/**
 * Kasa devices. All speak the same commands ({ system: { get_sysinfo } } …): older firmware on port 9999
 * without a login (XOR), newer firmware inside the KLAP login of Tapo devices.
 */
class KasaDevice extends NetDevice {
  connect() {
    if (this.kind === 'kasa-camera' || this.kind === 'unknown') {return;}
    if (['klap', 'aes', 'tpap'].includes(this.rec.protocol)) {return super.connect();}
    if (this.transport) {this.transport.setHost(this.rec.ip);} else {this.transport = new XorTransport({ host: this.rec.ip, port: this.rec.port || 9999, timeoutMs: this.timeoutMs });}
  }

  /** Sends { service: { command: params } }, for one socket of a strip with its id. Every part has its own error. */
  async command(services, socket) {
    const answer = await this.send(socket === undefined ? services : { context: { child_ids: [socket] }, ...services });
    for (const [service, commands] of Object.entries(services)) {
      const part = answer && answer[service];
      if (!part) {throw new TapoError(`${service}: no answer from the device`, -1);}
      if (part.err_code) {throw new TapoError(`${service}: ${part.err_msg || `device error ${part.err_code}`}`, part.err_code);}
      for (const name of Object.keys(commands)) {
        const r = part[name];
        if (r && r.err_code) {throw new TapoError(`${name}: ${r.err_msg || `device error ${r.err_code}`}`, r.err_code);}
      }
    }
    return answer;
  }

  async getInfo() {
    const s = (await this.command({ system: { get_sysinfo: {} } })).system.get_sysinfo;
    const ls = s.light_state || {};
    const lit = ls.on_off === 1;
    const st = lit ? ls : (ls.dft_on_state || s.preferred_state?.[0] || ls);
    const lamp = this.kind === 'kasa-bulb';
    this.strip = Number(s.length) > 0; // light strips have a service of their own
    this.dimmer = !lamp && typeof s.brightness === 'number';
    this.metered = /ENE/.test(s.feature || '');
    this.info = {
      nickname: s.alias,
      model: s.model,
      fw_ver: s.sw_ver,
      hw_ver: s.hw_ver,
      mac: s.mac || s.mic_mac,
      device_id: s.deviceId,
      device_on: lamp ? lit : s.relay_state === undefined ? undefined : s.relay_state === 1,
      brightness: lamp ? st.brightness : s.brightness,
      hue: st.hue,
      saturation: st.saturation,
      color_temp: st.color_temp,
      color_temp_range: lamp ? (KASA_WHITE.find(([re]) => re.test(s.model)) || [0, [2500, 9000]])[1] : undefined,
      is_color: s.is_color === 1,
      is_variable_color_temp: s.is_variable_color_temp === 1,
      is_dimmable: s.is_dimmable === 1,
      raw: s,
    };
    return this.info;
  }

  /** Same shape as Tapo's set_device_info: device_on, brightness, hue, saturation, color_temp. */
  async setInfo(p) {
    if (this.kind === 'kasa-bulb') {
      const st = this.strip ? { transition: 0 } : { ignore_default: 1, transition_period: 0 };
      if (p.device_on !== undefined) {st.on_off = p.device_on ? 1 : 0;}
      for (const k of ['brightness', 'hue', 'saturation', 'color_temp']) {
        if (p[k] !== undefined) {st[k] = p[k];}
      }
      if (p.brightness !== undefined && p.device_on === undefined) {st.on_off = 1;}
      return this.command(this.strip ? { [STRIP]: { set_light_state: st } } : { [LAMP]: { transition_light_state: st } });
    }
    if (this.dimmer && p.brightness !== undefined && p.device_on !== false) {
      // both in one request, like the Kasa app: an extra "on" makes these dimmers fade back to the old level
      return this.command({ [DIMMER]: { set_brightness: { brightness: p.brightness }, set_switch_state: { state: 1 } } });
    }
    if (p.device_on !== undefined) {return this.command({ system: { set_relay_state: { state: p.device_on ? 1 : 0 } } });}
    return {};
  }

  /** Watts, and the plug's own running total in Wh (it only starts over when it is reset). */
  async getEnergy(socket) {
    if (this.metered === false) {return { watts: null, todayWh: null, monthWh: null };}
    const r = (await this.command({ emeter: { get_realtime: {} } }, socket)).emeter.get_realtime;
    const pick = (milli, whole, factor) => (Number.isFinite(r[milli]) ? r[milli] / (factor === 1 ? 1000 : 1) : Number.isFinite(r[whole]) ? r[whole] * factor : null);
    const total = pick('total_wh', 'total', 1000);
    return { watts: pick('power_mw', 'power', 1), todayWh: total, monthWh: total };
  }

  // ---- power strips and double outlets: the same methods as Tapo's, for lib/relays.js

  async getChildren() {
    const s = (await this.getInfo()).raw;
    const out = (s.children || []).map((c, i) => ({
      // older firmware counts "00", "01"…: made unique with the strip's own id
      device_id: String(c.id).length > 2 ? c.id : `${s.deviceId}${c.id}`,
      socket: c.id,
      nickname: c.alias,
      device_on: c.state === 1,
      category: 'plug.powerstrip.sub-plug',
      position: i + 1,
      slot_number: s.children.length,
      model: this.rec.model,
      fw_ver: s.sw_ver,
      mac: this.rec.mac,
    }));
    out.complete = true;
    this.sockets = new Map(out.map((c) => [c.device_id, c.socket]));
    return out;
  }

  /** Tapo's requests for one socket, translated. Same answers and errors as TapoDevice.childCall. */
  async childCall(childId, requests, { partial = false } = {}) {
    const socket = this.sockets && this.sockets.get(childId);
    if (socket === undefined) {throw new TapoError('unknown socket', -1);}
    const out = [];
    let first = null;
    for (const { method, params } of requests) {
      try {
        if (method === 'set_device_info' && params.device_on !== undefined) {
          await this.command({ system: { set_relay_state: { state: params.device_on ? 1 : 0 } } }, socket);
          out.push({ method, error_code: 0 });
        } else if (method === 'get_energy_usage' && this.metered) {
          const e = await this.getEnergy(socket);
          out.push({ method, error_code: 0, result: { current_power: e.watts === null ? undefined : Math.round(e.watts * 1000), today_energy: e.todayWh, month_energy: e.monthWh } });
        } else {
          out.push({ method, error_code: -1 });
        }
      } catch (err) {
        if (typeof err.code !== 'number') {throw err;}
        first = first || err;
        out.push({ method, error_code: err.code });
      }
    }
    const bad = out.filter((a) => a.error_code !== 0);
    if (bad.length && (!partial || bad.length === out.length)) {throw first || new TapoError(`${bad[0].method}: not available on this device`, -1);}
    return out;
  }

  async request() {
    throw new TapoError('not a Tapo device', -1);
  }
}

function createDevice(rec, opts) {
  if (isKasa(rec)) {return new KasaDevice(rec, opts);}
  return kindOf(rec) === 'hub' && isCameraHub(rec) ? new CameraHubDevice(rec, opts) : new TapoDevice(rec, opts);
}

module.exports = { moment, TapoDevice, KasaDevice, createDevice, kindOf, isKasa, ownerIndex, WRONG_LOGIN, b64 };

/** Why a device can't be used yet, in words for the user (null when it can). */
function unsupportedReason(rec, { olderLogin = false } = {}) {
  const kind = kindOf(rec);
  if (kind === 'kasa-camera') {return 'Kasa cameras and doorbells are not supported.';}
  if (kind === 'camera') {return 'Cameras are added through their Camera Account (plugin settings → Cameras).';}
  if (kind === 'unknown' && isKasa(rec)) {return 'Routers and range extenders are not supported.';}
  if (rec.protocol === 'xor' || loginFor(rec, kind, olderLogin)) {return null;}
  if (kind === 'hub' && isCameraHub(rec)) {return `The ${rec.model} announces a login Tapo Hub doesn't know (${rec.protocol}): please open an issue with its firmware version.`;}
  if (rec.protocol === 'aes' && rec.https) {return 'Its firmware is too old for Tapo Hub: update it in the Tapo app.';}
  if (rec.protocol === 'aes') {return 'Its firmware uses an older login. Switch Third-Party Compatibility off in the Tapo app (Me → Third-Party Services) or update the device: newer firmware then offers a safer login. If neither helps, allow the older login for it (plugin settings → Devices).';}
  if (rec.protocol === 'dlklap') {return `The ${rec.model} needs TP-Link's cloud for every login, and Tapo Hub works on your own network only.`;}
  return `Unknown login method (${rec.protocol}): please open an issue with the model and firmware version.`;
}
module.exports.unsupportedReason = unsupportedReason;
