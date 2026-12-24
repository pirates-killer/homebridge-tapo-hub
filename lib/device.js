'use strict';
// One object per physical device. Requests to a device are serialised by its transport.

const { KlapTransport, TapoError, emailForms } = require('./transport/klap');
const { XorTransport } = require('./transport/xor');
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

/** What kind of HomeKit accessory a device or hub child becomes. */
function kindOf(rec) {
  const type = String(rec.type || '').toUpperCase();
  const model = String(rec.model || '').toUpperCase();
  const cat = String(rec.category || '');
  if (rec.family === 'kasa') {
    if (type.includes('CAMERA')) {return 'kasa-camera';}
    if (/LIGHT|BULB/.test(type) || /^K?L\d/.test(model)) {return 'kasa-bulb';}
    return 'kasa-plug';
  }
  if (type.includes('HUB')) {return 'hub';}
  if (type.includes('CAMERA')) {return 'camera';}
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

class TapoDevice {
  constructor(rec, { accounts, timeoutMs = 5000 } = {}) {
    this.rec = { ...rec };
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

  connect() {
    const { protocol, ip, port, mac } = this.rec;
    if (this.transport) {
      this.transport.setHost(ip, protocol === 'klap' ? port || 80 : undefined); // the port of another login is no use here
    } else if (protocol === 'klap') {
      this.transport = new KlapTransport({ host: ip, port: port || 80, accounts: this.accounts, timeoutMs: this.timeoutMs, mac });
    }
  }

  get ip() {
    return this.rec.ip;
  }

  /**
   * A newer discovery answer. The login method can change: Third-Party Compatibility in the Tapo app
   * switches it, and so do firmware updates. A device that worked keeps its connection either way, so
   * it comes back by itself.
   */
  update(rec) {
    Object.assign(this.rec, rec);
    this.connect();
  }

  /** Account index that owns the device (after the first successful handshake). */
  get accountIndex() {
    return this.transport ? this.transport.account : null;
  }

  async request(method, params, opts) {
    if (!this.transport) {
      throw new TapoError(`${this.rec.model} uses the ${this.rec.protocol.toUpperCase()} protocol, not supported yet`, 'UNSUPPORTED');
    }
    let json;
    try {
      json = await this.transport.send(params === undefined ? { method } : { method, params }, opts);
    } catch (err) {
      if (err.code === 'NO_ACCOUNT' && ownerIndex(this.rec, this.transport.accounts) >= 0) {throw new TapoError(WRONG_LOGIN, 'WRONG_LOGIN');}
      throw err;
    }
    if (json.error_code !== 0) {
      throw new TapoError(`${method}: device error ${json.error_code}`, json.error_code);
    }
    return json.result || {};
  }

  async getInfo() {
    const info = await this.request('get_device_info');
    info.nickname = b64(info.nickname);
    if (info.ssid) {info.ssid = b64(info.ssid);}
    this.info = info;
    return info;
  }

  setInfo(params) {
    return this.request('set_device_info', params);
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
  async childCall(childId, requests, { partial = false } = {}) {
    const use = requests.every((r) => r.method.startsWith('get_')) ? 'read' : 'write';
    this.childForm = this.childForm || {};
    const forms = this.childForm[use] === 'single' ? ['single', 'multiple'] : ['multiple', 'single'];
    let first = null;
    for (const form of forms) {
      try {
        const answer = form === 'multiple' ? await this.childMultiple(childId, requests) : await this.childSingle(childId, requests);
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

  async childMultiple(childId, requests) {
    const r = await this.request('control_child', { device_id: childId, requestData: { method: 'multipleRequest', params: { requests } } });
    const rd = r.responseData || {};
    if (rd.error_code) {throw new TapoError(`control_child: device error ${rd.error_code}`, rd.error_code);}
    const list = rd.result && rd.result.responses;
    if (!Array.isArray(list)) {throw new TapoError('control_child: unexpected answer', -1);}
    return requests.map((q, i) => {
      const a = list.find((x) => x.method === q.method) || list[i] || {};
      return { method: q.method, error_code: a.error_code ?? (a.method ? 0 : -1), result: a.result };
    });
  }

  async childSingle(childId, requests) {
    const out = [];
    for (const { method, params } of requests) {
      try {
        out.push({ method, error_code: 0, result: await this.childRequest(childId, method, params) });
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

  /** Newest trigger-log entries of a hub child (buttons, sensors), newest first. */
  async triggerLogs(childId, pageSize = 5, opts) {
    const r = await this.childRequest(childId, 'get_trigger_logs', { page_size: pageSize, start_id: 0 }, opts);
    return r.logs || [];
  }
}

/** Legacy Kasa device (XOR protocol, no login). */
class KasaDevice {
  constructor(rec, { timeoutMs = 5000 } = {}) {
    this.rec = { ...rec };
    this.id = rec.id;
    this.kind = kindOf(rec);
    this.supported = this.kind !== 'kasa-camera';
    this.info = null;
    this.transport = new XorTransport({ host: rec.ip, port: rec.port || 9999, timeoutMs });
  }

  get ip() {
    return this.rec.ip;
  }

  get accountIndex() {
    return null;
  }

  update(rec) {
    Object.assign(this.rec, rec);
    this.transport.setHost(rec.ip);
  }

  async getInfo() {
    const r = await this.transport.send({ system: { get_sysinfo: {} } });
    const s = r.system.get_sysinfo;
    const ls = s.light_state || {};
    const lit = ls.on_off === 1;
    const st = lit ? ls : (ls.dft_on_state || s.preferred_state?.[0] || ls);
    this.info = {
      nickname: s.alias,
      model: s.model,
      fw_ver: s.sw_ver,
      hw_ver: s.hw_ver,
      mac: s.mac || s.mic_mac,
      device_id: s.deviceId,
      device_on: this.kind === 'kasa-bulb' ? lit : s.relay_state === 1,
      brightness: st.brightness,
      hue: st.hue,
      saturation: st.saturation,
      color_temp: st.color_temp,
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
      const st = { ignore_default: 1, transition_period: 0 };
      if (p.device_on !== undefined) {st.on_off = p.device_on ? 1 : 0;}
      for (const k of ['brightness', 'hue', 'saturation', 'color_temp']) {
        if (p[k] !== undefined) {st[k] = p[k];}
      }
      if (p.brightness !== undefined && p.device_on === undefined) {st.on_off = 1;}
      return this.transport.send({ 'smartlife.iot.smartbulb.lightingservice': { transition_light_state: st } });
    }
    if (p.device_on !== undefined) {
      return this.transport.send({ system: { set_relay_state: { state: p.device_on ? 1 : 0 } } });
    }
    return {};
  }
}

function createDevice(rec, opts) {
  return rec.family === 'kasa' ? new KasaDevice(rec, opts) : new TapoDevice(rec, opts);
}

module.exports = { TapoDevice, KasaDevice, createDevice, kindOf, ownerIndex, WRONG_LOGIN, b64 };

/** Why a device can't be used yet, in words for the user (null when it can). */
function unsupportedReason(rec) {
  const kind = kindOf(rec);
  if (kind === 'kasa-camera') {return 'Kasa cameras and doorbells are not supported.';}
  if (kind === 'camera') {return 'Cameras are added through their Camera Account (plugin settings → Cameras).';}
  if (rec.family === 'tapo' && /^IOT\./.test(rec.type)) {return 'This Kasa device has newer firmware that needs a login. Tapo Hub can\'t control these yet; support is planned.';}
  if (rec.family === 'kasa' || rec.protocol === 'klap') {return null;}
  if (kind === 'hub' && rec.https && !/^K?H100/.test(rec.model)) {return `The ${rec.model} hub uses a login that Tapo Hub doesn't support yet. Buttons and sensors work with an H100.`;}
  if (rec.protocol === 'aes') {return 'This device uses an older login method. Update its firmware in the Tapo app (device → Settings → Firmware Update) and check that Me → Third-Party Services → Third-Party Compatibility is on.';}
  if (rec.protocol === 'tpap') {return 'Local access is switched off for this device. In the Tapo app, switch Me → Third-Party Services → Third-Party Compatibility on. Already on? Switch it off and on again.';}
  return `Unknown login method (${rec.protocol}): please open an issue with the model and firmware version.`;
}
module.exports.unsupportedReason = unsupportedReason;
