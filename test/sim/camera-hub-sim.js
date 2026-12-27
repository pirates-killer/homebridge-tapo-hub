'use strict';
// A pretend H200: HTTPS, the login of Tapo cameras, everything in multipleRequest envelopes. The sensors on
// it look like those on an H100. Written on its own, not with the plugin's code.

const crypto = require('node:crypto');
const dgram = require('node:dgram');
const https = require('node:https');
const { certificate } = require('./tapo-sim');
const { TpapLogin } = require('./logins');

const H = (alg, s) => crypto.createHash(alg).update(s).digest('hex').toUpperCase();
const b64 = (s) => Buffer.from(s).toString('base64');

class CameraHubSim {
  /** @param {object} o { email, password, md5, host, nickname, children, tpap: { camera, crypt … } = newer firmware (sim/logins.js) } */
  constructor({ password, md5 = false, host = '127.0.0.1', port = 0, nickname = 'Hub', model = 'H200', children = [], pageSize = 10, user = 'admin', email = 'me@example.com', tpap = null, type = 'SMART.TAPOHUB', camera = null }) {
    // camera: what a camera can do: { components, presets }; its state is in the same object
    this.camera = camera && { light: 0, siren: 0, track: 'off', led: 'on', night: 'auto', presets: [], moves: [], ...camera };
    Object.assign(this, { host, port, nickname, model, pageSize, user, type, owner: H('md5', email) });
    this.tpap = tpap && new TpapLogin({ camera: 'md5', email, password, mac: '34-EA-34-5A-C1-01', ...tpap });
    this.pwd = H(md5 ? 'md5' : 'sha256', password);
    this.id = crypto.randomBytes(20).toString('hex').toUpperCase();
    this.siren = 'off';
    this.children = children.map((c, i) => ({ device_id: `CAMCHILD${i}`, status: 'online', at_low_battery: false, fw_ver: '1.0', mac: `A1B2C3D4E6F${i}`, ...c, ...(c.nickname ? { nickname: b64(c.nickname) } : {}) }));
    this.open = null;
    this.session = null;
    this.logins = 0;
    this.refused = 0;
    this.log = [];
  }

  async start() {
    this.server = https.createServer(certificate(), (req, res) => {
      const parts = [];
      req.on('data', (c) => parts.push(c));
      req.on('end', () => {
        const body = Buffer.concat(parts);
        const a = this.tpap && req.headers['content-type'] === 'application/octet-stream' ? this.sealed(req.url, body) : this.http(req.url, req.headers, body.toString());
        res.writeHead(a.status || 200);
        res.end(a.body || JSON.stringify(a.json || {}));
      });
    });
    await new Promise((r) => this.server.listen(this.port, this.host, r));
    this.port = this.server.address().port;
    return this;
  }

  get discoveryId() {return H('md5', this.id).toLowerCase();}

  get answerToDiscovery() {
    if (this.tpap) {
      return { device_id: this.discoveryId, device_model: this.model, device_type: this.type, ip: this.host, mac: '34-EA-34-5A-C1-01', owner: this.owner, encrypt_type: ['4'], tpap: { pake: [2], tls: 1, noc: 1, port: this.port }, encrypt_info: { data: '', key: '', sym_schm: 'AES' }, factory_default: false, firmware_version: '1.7.0', mgt_encrypt_schm: { is_support_https: true } };
    }
    return { device_id: this.discoveryId, device_model: this.model, device_type: this.type, ip: this.host, mac: '34-EA-34-5A-C1-01', encrypt_type: ['3'], encrypt_info: { data: '', key: '', sym_schm: 'AES' }, factory_default: false, firmware_version: '1.6.1', mgt_encrypt_schm: { is_support_https: true, ...(this.port === 443 ? {} : { http_port: this.port }) } };
  }

  startDiscovery() {
    this.udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    // like the real ones: no answer without a public key, and the owner comes sealed with it
    this.udp.on('message', (m, r) => {
      let pem;
      try {pem = JSON.parse(m.subarray(16)).params.rsa_key;} catch {return;}
      const secret = crypto.randomBytes(32);
      const c = crypto.createCipheriv('aes-128-cbc', secret.subarray(0, 16), secret.subarray(16));
      const data = Buffer.concat([c.update(JSON.stringify({ http_port: 443, owner: this.owner })), c.final()]).toString('base64');
      const key = crypto.publicEncrypt({ key: pem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' }, secret).toString('base64');
      const result = { ...this.answerToDiscovery, encrypt_info: { sym_schm: 'AES', key, data } };
      delete result.owner;
      this.udp.send(Buffer.concat([Buffer.alloc(16), Buffer.from(JSON.stringify({ result, error_code: 0 }))]), r.port, r.address);
    });
    return new Promise((r) => this.udp.bind(20002, this.host, () => r(this)));
  }

  stop() {
    if (this.udp) {this.udp.close();}
    this.server.closeAllConnections();
    return new Promise((r) => this.server.close(r));
  }

  run(req) {
    return { error_code: 0, result: { responses: req.params.requests.map((q) => ({ method: q.method, ...this.answer(q) })) } };
  }

  sealed(url, body) {
    let bare = false;
    const a = this.tpap.sealed(url.slice(6, -3), body, (req) => {
      bare = req.method !== 'multipleRequest';
      return bare ? {} : this.run(req);
    });
    if (a.status === 401) {return { json: { error_code: -40401 } };}
    return bare ? { json: { error_code: -40209 } } : a;
  }

  http(url, headers, text) {
    const body = JSON.parse(text);
    if (url === '/' && this.tpap) {return { json: body.params.sub_method ? this.tpap.answer(body) : { error_code: -40211 } };}
    if (url === '/' && body.params.sub_method) {return { json: { error_code: -40210 } };}
    if (url === '/') {return { json: this.login(body.params) };}
    const s = this.session;
    if (!s || url !== `/stok=${s.stok}/ds`) {return { json: { error_code: -40401 } };}
    if (Number(headers.seq) !== s.seq || headers.tapo_tag !== H('sha256', H('sha256', this.pwd + s.cnonce) + text + s.seq)) {return { json: { error_code: -40401 } };}
    s.seq++;
    const d = crypto.createDecipheriv('aes-128-cbc', s.key, s.iv);
    const req = JSON.parse(Buffer.concat([d.update(Buffer.from(body.params.request, 'base64')), d.final()]));
    const out = req.method === 'multipleRequest'
      ? this.run(req)
      : { error_code: -40210 };
    const c = crypto.createCipheriv('aes-128-cbc', s.key, s.iv);
    return { json: { error_code: 0, seq: s.seq - 1, result: { response: Buffer.concat([c.update(JSON.stringify(out)), c.final()]).toString('base64') } } };
  }

  login(p) {
    if (this.locked) {return { error_code: -40404, data: { code: -40404, sec_left: 1200 } };}
    if (p.username !== this.user || p.encrypt_type !== '3') {return { error_code: -40401, result: { data: { code: -40411, encrypt_type: ['3'] } } };}
    if (!p.digest_passwd) {
      const nonce = crypto.randomBytes(8).toString('hex').toUpperCase();
      this.open = { cnonce: p.cnonce, nonce };
      return { error_code: -40413, result: { data: { code: -40413, encrypt_type: ['3'], key: '', nonce, device_confirm: H('sha256', p.cnonce + this.pwd + nonce) + nonce + p.cnonce } } };
    }
    const { cnonce, nonce } = this.open || {};
    if (p.cnonce !== cnonce || p.digest_passwd !== H('sha256', this.pwd + cnonce + nonce) + cnonce + nonce) {
      this.refused++;
      return { error_code: -40413 };
    }
    const token = (name) => crypto.createHash('sha256').update(name + cnonce + nonce + H('sha256', cnonce + this.pwd + nonce)).digest().subarray(0, 16);
    this.session = { cnonce, stok: crypto.randomBytes(16).toString('hex'), seq: 100, key: token('lsk'), iv: token('ivb') };
    this.logins++;
    return { error_code: 0, result: { stok: this.session.stok, start_seq: 100, user_group: 'root' } };
  }

  /** What a camera answers, in the shapes of recorded C225, C720 and C200 (lamp and siren: as the Tapo app reads them). */
  cameraAnswer(method, p) {
    const c = this.camera;
    const ok = (result = {}) => ({ error_code: 0, result });
    const can = (name) => c.components.includes(name);
    const no = { error_code: -40106 };
    switch (method) {
      case 'getAppComponentList': return ok({ app_component: { app_component_list: c.components.map((name) => ({ name, version: 1 })) } });
      case 'getFloodlightStatus': return can('floodlight') ? ok({ status: c.light, timer: 0 }) : no;
      case 'manualFloodlightOp': c.light = p.floodlight.manual_floodlight_op.action === 'start' ? 1 : 0; return ok();
      case 'getWhitelampStatus': return can('whiteLamp') ? ok({ rest_time: 0, status: c.light }) : no;
      case 'reverseWhitelampStatus': c.light = c.light ? 0 : 1; return ok();
      case 'getManualAlarmStatus': return can('manualAlarm') ? ok({ rest_time: 0, status: c.siren }) : no;
      case 'doManualAlarm': c.siren = p.msg_alarm.manual_alarm.action === 'start' ? 1 : 0; return ok();
      case 'getTargetTrackConfig': return can('targetTrack') ? ok({ target_track: { target_track_info: { back_time: '30', enabled: c.track } } }) : no;
      case 'setTargetTrackConfig': c.track = p.target_track.target_track_info.enabled; return ok();
      case 'getLedStatus': return ok({ led: { config: { enabled: c.led } } });
      case 'setLedStatus': c.led = p.led.config.enabled; return ok();
      case 'getLightFrequencyInfo': return ok({ image: { common: { inf_type: c.night, light_freq_mode: 'auto' } } });
      case 'setDayNightModeConfig': c.night = p.image.common.inf_type; return ok();
      case 'getPresetConfig': return ok({ preset: { preset: { id: c.presets.map((x) => x[0]), name: c.presets.map((x) => x[1]), read_only: [] } } });
      case 'motorMoveToPreset': c.moves.push(p.preset.goto_preset.id); return ok();
      default: return null;
    }
  }

  answer({ method, params }) {
    this.log.push([method, params]);
    const ok = (result = {}) => ({ error_code: 0, result });
    if (method === 'getDeviceInfo') {return ok({ device_info: { basic_info: { dev_id: this.id, device_alias: this.nickname, device_model: this.model, device_type: this.type, mac: '34-EA-34-5A-C1-01', sw_version: '1.6.1 Build 1', hw_version: '1.0' } } });}
    if (method === 'getLensMaskConfig') {return ok({ lens_mask: { lens_mask_info: { enabled: this.mask || 'off' } } });}
    if (method === 'setLensMaskConfig') {
      this.mask = params.lens_mask.lens_mask_info.enabled;
      return ok();
    }
    if (this.camera) {
      const a = this.cameraAnswer(method, params);
      if (a) {return a;}
    }
    if (method === 'getSirenStatus') {return ok({ status: this.siren, time_left: 0 });}
    if (method === 'setSirenStatus') {
      this.siren = params.siren.status;
      return ok();
    }
    if (method === 'getChildDeviceList') {
      const i = params.childControl.start_index;
      return ok({ child_device_list: this.children.slice(i, i + this.pageSize), start_index: i, sum: this.children.length });
    }
    if (method === 'controlChild') {
      const c = this.children.find((x) => x.device_id === params.childControl.device_id);
      if (!c) {return { error_code: -40210 };}
      const q = params.childControl.request_data;
      if (q.method === 'set_device_info') {Object.assign(c, q.params);} else if (q.method !== 'get_device_info') {return ok({ response_data: { method: q.method, error_code: -1001 } });}
      return ok({ response_data: { method: q.method, error_code: 0, result: q.method === 'get_device_info' ? c : {} } });
    }
    return { error_code: -40106 };
  }
}

module.exports = { CameraHubSim };
