'use strict';
// A fake Tapo device speaking KLAP v2 over HTTP, for tests. Supports plugs, bulbs and an H100-style
// hub with S200/T100 children and a trigger log you can append to, and boxes with several relays
// (`relays`: an S112 with its two switches and its motor, or a power strip).

const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const { authHash } = require('../../lib/transport/klap');
const { TpapLogin, AesLogin } = require('./logins');

const sha256 = (...b) => crypto.createHash('sha256').update(Buffer.concat(b)).digest();
const b64 = (s) => Buffer.from(s).toString('base64');

/** A self-signed certificate, made for this run. */
let made;
function certificate() {
  if (!made) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapo-sim-'));
    try {
      execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '2', '-subj', '/CN=TPRI-DEVICE', '-keyout', `${dir}/k`, '-out', `${dir}/c`], { stdio: 'ignore' });
      made = { key: fs.readFileSync(`${dir}/k`), cert: fs.readFileSync(`${dir}/c`) };
    } finally {fs.rmSync(dir, { recursive: true, force: true });}
  }
  return made;
}

class TapoSim {
  constructor({ email, password, kind = 'plug', model, nickname = 'Sim', children = [], host = '127.0.0.1', encrypt = 'KLAP', relays = null, type, childForm = 'both', login = {}, meter = true, tpap, aes, lock, vac, chime, tls = false, settings = {} }) {
    this.settings = settings; // { led, rules, strip }: see answer()
    this.keysSent = []; // infrared keys, by an H110
    this.lock = lock; // a door lock: its getDeviceRunningInfo
    this.vac = vac; // { status, battery }: a robot vacuum
    this.chime = chime;
    this.rings = [];
    this.tls = tls; // inside HTTPS, with a certificate of its own making
    // tpap / aes: { } or options turn on those logins (sim/logins.js); `encrypt` is what discovery says
    const held = { email: login.email ?? email, password: login.password ?? password };
    this.tpap = tpap && new TpapLogin({ ...held, mac: '', ...tpap });
    this.aes = aes && new AesLogin({ ...held, ...aes });
    this.meter = meter; // false: no power readings
    // login: what the device really holds, when that differs from what the account's owner types
    this.auth = authHash(login.version || 2, login.email ?? email, login.password ?? password);
    this.klap = login.version || 2;
    this.host = host;
    this.encrypt = encrypt;
    this.owner = crypto.createHash('md5').update(email).digest('hex').toUpperCase();
    this.kind = kind;
    this.sessions = new Map();
    this.requests = [];
    this.dropNext = false;
    this.pages = 0; // this many answers are the "200 OK" page of some firmware instead
    this.pageHeaders = false; // … with a normal HTTP header, or without (both exist)
    this.refuse = false; // that page as the answer to every login
    this.state = {
      device_id: crypto.randomBytes(20).toString('hex').toUpperCase(),
      model: model || (kind === 'bulb' ? 'L530' : kind === 'hub' ? 'H100' : 'P110'),
      type: type || (kind === 'bulb' ? 'SMART.TAPOBULB' : kind === 'hub' ? 'SMART.TAPOHUB' : 'SMART.TAPOPLUG'),
      nickname: b64(nickname),
      mac: '34-EA-34-5A-C0-' + crypto.randomBytes(1).toString('hex').toUpperCase(),
      fw_ver: '1.0.0 Build 000000 Rel.000000',
      device_on: false,
      ...(kind === 'bulb' ? { brightness: 50, hue: 0, saturation: 0, color_temp: 2700, color_temp_range: [2500, 6500] } : {}),
      ...(kind === 'hub' ? { in_alarm: false } : {}), // every recording of an H100 and KH100 has it
    };
    this.power = 0;
    // hub children: { model, nickname, … } plus anything the real one reports (category, open, current_temp …)
    this.children = children.map((c, i) => ({
      device_id: `CHILD${i}${crypto.randomBytes(8).toString('hex').toUpperCase()}`,
      model: c.model,
      category: c.model.startsWith('S200') ? 'subg.trigger.button' : 'subg.trigger.motion-sensor',
      at_low_battery: false,
      status: 'online',
      fw_ver: '1.13.0',
      mac: 'A1B2C3D4E5F' + i,
      ...c, nickname: b64(c.nickname ?? c.model),
      logs: [],
    }));
    this.nextLogId = 1000;
    this.childForm = childForm; // which control_child forms it takes: both, multiple, single, none
    if (relays) {
      delete this.state.device_on; // like the real ones: the box has no on/off
      this.state.type = type || 'SMART.TAPOPLUG';
      this.relays = relays.map((r, i) => ({
        device_id: `${this.state.device_id}0${i}`, original_device_id: this.state.device_id, model: this.state.model, type: this.state.type,
        mac: this.state.mac.replace(/-/g, ''), fw_ver: this.state.fw_ver, position: i + 1, slot_number: relays.length, latitude: 512345, longitude: 41234,
        ...(/sub-motor/.test(r.category) ? { motor_status: 'pause', current_pos: 0, target_pos: 0, full_action_time: 2000, max_action_time: 60, motor_stuck: 0 } : { device_on: false, overheat_status: 'normal' }),
        ...r, nickname: b64(r.nickname ?? ''),
      }));
      this.speed = 50; // motor: % per second
    }
  }

  /** The S112's two work modes: only the relays of the chosen one are active. */
  workMode(mode) {
    this.state.device_mode = mode;
    for (const r of this.relays) {
      r.device_mode = mode;
      r.active_status = /sub-motor/.test(r.category) === (mode === 'motor') ? 'active' : 'inactive';
    }
  }

  /** Where the motor is by now. */
  turn(r) {
    if (!r.moveFrom) {return;}
    const { at, from, to } = r.moveFrom;
    const done = Math.min(Math.abs(to - from), ((Date.now() - at) / 1000) * this.speed);
    const pos = Math.round(from + Math.sign(to - from) * done);
    if (r.full_action_time > 0) {r.current_pos = pos;}
    if (done >= Math.abs(to - from)) {
      r.moveFrom = null;
      r.real = to;
      r.motor_status = 'pause';
    } else {
      r.real = pos;
    }
  }

  setRelay(r, p) {
    if (/^light\.|sub-(dimmer|fan)$/.test(r.category)) { // lamps, dimmers and fans take everything they have
      Object.assign(r, p);
      return 0;
    }
    if (!/sub-motor/.test(r.category)) {
      if (p.device_on === undefined) {return -1008;}
      r.device_on = p.device_on;
      return 0;
    }
    this.turn(r);
    const from = r.real ?? r.current_pos ?? 0;
    let to;
    if (p.motor_status === 'pause') {
      r.moveFrom = null;
      r.motor_status = 'pause';
      if (r.full_action_time > 0) {r.target_pos = r.current_pos;}
      return 0;
    } else if (p.motor_status === 'open') {to = 100;} else if (p.motor_status === 'close') {to = 0;} else if (p.motor_target_pos !== undefined && r.full_action_time > 0) {to = p.motor_target_pos;} else {return -1008;}
    if (r.full_action_time > 0) {r.target_pos = to;}
    if (to !== from) {
      r.motor_status = to > from ? 'open' : 'close';
      r.moveFrom = { at: Date.now(), from, to };
    }
    return 0;
  }

  relayAnswer(r, { method, params }) {
    switch (method) {
      case 'get_device_info': return { method, error_code: 0, result: this.relayInfo(r) };
      case 'set_device_info': return { method, error_code: this.setRelay(r, params || {}) };
      case 'get_energy_usage': return r.watts === undefined ? { method, error_code: -1001 } : { method, error_code: 0, result: { today_energy: r.today || 0, month_energy: r.month || 0 } };
      case 'get_current_power': return r.watts === undefined ? { method, error_code: -1001 } : { method, error_code: 0, result: { current_power: Math.round(r.watts) } };
      default: return { method, error_code: -1002 };
    }
  }

  relayInfo(r) {
    this.turn(r);
    const info = { ...r };
    for (const k of ['moveFrom', 'real', 'watts', 'today', 'month']) {delete info[k];} // ours, not the device's
    return info;
  }

  controlRelay(r, req) {
    const many = req.method === 'multipleRequest';
    if (this.childForm !== 'both' && this.childForm !== (many ? 'multiple' : 'single')) {return { error_code: -1001 };}
    if (many) {return { error_code: 0, result: { responseData: { error_code: 0, method: 'multipleRequest', result: { responses: req.params.requests.map((q) => this.relayAnswer(r, q)) } } } };}
    const a = this.relayAnswer(r, req);
    return { error_code: 0, result: { responseData: { error_code: a.error_code, result: a.result } } };
  }

  addEvent(childIndex, event, params) {
    const c = this.children[childIndex];
    c.logs.unshift({ id: ++this.nextLogId, event, params, timestamp: Math.floor(Date.now() / 1000), eventId: crypto.randomUUID() });
  }

  /** `port`: the one it had before, for a device that is plugged in again. */
  start(port = 0) {
    return new Promise((resolve) => {
      const handle = (req, res) => this.handle(req, res);
      this.server = this.tls ? https.createServer(certificate(), handle) : http.createServer(handle);
      this.server.listen(port, this.host, () => {
        this.port = this.server.address().port;
        resolve(this);
      });
    });
  }

  /** The user switches Third-Party Compatibility: only KLAP, or only TPAP; open sessions end. */
  thirdParty(on) {
    this.encrypt = on ? 'KLAP' : 'TPAP';
    this.noKlap = !on;
    this.tpap.off = on;
    this.sessions.clear();
    this.tpap.sessions.clear();
  }

  /** Answer Tapo discovery probes on UDP 20002 (own address needed: 127.0.0.2, .3 …). */
  get discoveryId() {
    return crypto.createHash('md5').update(this.state.device_id).digest('hex');
  }

  startDiscovery() {
    const dgram = require('node:dgram');
    this.udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.udp.on('message', (msg, rinfo) => {
      const result = {
        device_id: this.discoveryId,
        device_type: this.state.type, device_model: `${this.state.model}(EU)`, ip: this.host,
        mac: this.state.mac, owner: this.owner, firmware_version: this.state.fw_ver,
        mgt_encrypt_schm: { encrypt_type: this.encrypt, http_port: this.port, is_support_https: this.tls, lv: 2 },
        ...(this.encrypt === 'TPAP' && this.tls ? { tpap: { pake: [2], port: this.port, tls: 2, dac: 1, noc: 1 } } : {}),
      };
      this.udp.send(Buffer.concat([Buffer.alloc(16), Buffer.from(JSON.stringify({ result, error_code: 0 }))]), rinfo.port, rinfo.address);
    });
    return new Promise((r) => this.udp.bind(20002, this.host, () => r(this)));
  }

  stop() {
    if (this.udp) {this.udp.close();}
    return new Promise((r) => this.server.close(() => r()));
  }

  sendPage(req, res) {
    const html = '<html><body><center>200 OK</center></body></html>';
    if (this.pageHeaders) {res.writeHead(200); res.end(html);} else {req.socket.end(html);}
  }

  handle(req, res) {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const url = new URL(req.url, 'http://x');
      const cookie = (req.headers.cookie || '').split('=')[1];
      const run = (r) => {
        this.requests.push(r);
        return this.answer(r);
      };
      if (this.tpap && url.pathname === '/') {
        this.tpap.mac = this.state.mac;
        res.writeHead(200);
        return res.end(JSON.stringify(this.tpap.answer(JSON.parse(body))));
      }
      if (this.tpap && /^\/stok=[^/]+\/ds$/.test(url.pathname)) {
        const a = this.tpap.sealed(url.pathname.slice(6, -3), body, run);
        res.writeHead(a.status);
        return res.end(a.body);
      }
      if (this.aes && url.pathname === '/app') {
        const a = this.aes.answer(JSON.parse(body), req.headers.cookie, url.searchParams.get('token'), run);
        res.writeHead(a.status, a.cookie ? { 'Set-Cookie': a.cookie } : {});
        return res.end(JSON.stringify(a.json));
      }
      if (url.pathname === '/app/handshake1') {
        if (this.refuse) {return this.sendPage(req, res);}
        if (this.noKlap) {res.writeHead(403); return res.end();}
        const id = crypto.randomBytes(8).toString('hex');
        const remoteSeed = crypto.randomBytes(16);
        this.sessions.set(id, { localSeed: body, remoteSeed, ok: false });
        res.writeHead(200, { 'Set-Cookie': `TP_SESSIONID=${id};TIMEOUT=86400` });
        return res.end(Buffer.concat([remoteSeed, this.klap === 1 ? sha256(body, this.auth) : sha256(body, remoteSeed, this.auth)]));
      }
      const s = this.sessions.get(cookie);
      if (!s) {res.writeHead(403); return res.end();}
      if (url.pathname === '/app/handshake2') {
        if (!(this.klap === 1 ? sha256(s.remoteSeed, this.auth) : sha256(s.remoteSeed, s.localSeed, this.auth)).equals(body)) {res.writeHead(403); return res.end();}
        s.ok = true;
        const lh = Buffer.concat([s.localSeed, s.remoteSeed, this.auth]);
        s.key = sha256(Buffer.from('lsk'), lh).subarray(0, 16);
        s.iv = sha256(Buffer.from('iv'), lh).subarray(0, 12);
        res.writeHead(200);
        return res.end();
      }
      if (url.pathname === '/app/request' && s.ok) {
        if (this.dropNext) {
          this.dropNext = false;
          this.sessions.clear();
          res.writeHead(403);
          return res.end();
        }
        const seq = Number(url.searchParams.get('seq'));
        const seqBuf = Buffer.alloc(4);
        seqBuf.writeInt32BE(seq);
        const iv = Buffer.concat([s.iv, seqBuf]);
        const d = crypto.createDecipheriv('aes-128-cbc', s.key, iv);
        const reqJson = JSON.parse(Buffer.concat([d.update(body.subarray(32)), d.final()]).toString());
        this.requests.push(reqJson);
        const answer = this.answer(reqJson);
        if (this.pages > 0) {
          this.pages--;
          return this.sendPage(req, res);
        }
        const c = crypto.createCipheriv('aes-128-cbc', s.key, iv);
        const ct = Buffer.concat([c.update(JSON.stringify(answer)), c.final()]);
        res.writeHead(200);
        return res.end(Buffer.concat([Buffer.alloc(32), ct]));
      }
      res.writeHead(404);
      res.end();
    });
  }

  answer({ method, params }) {
    switch (method) {
      case 'getDeviceRunningInfo': return this.lock ? { error_code: 0, result: this.lock } : { error_code: -1002 };
      case 'getDeviceInfo':
      case 'get_device_info':
        if (Boolean(this.lock) !== (method === 'getDeviceInfo')) {return { error_code: -1002 };}
        return { error_code: 0, result: { ...this.state } };
      case 'component_nego':
        return { error_code: 0, result: { component_list: [{ id: 'device', ver_code: 2 }, ...(this.relays ? [{ id: 'child_device', ver_code: 2 }, { id: 'control_child', ver_code: 2 }] : [])] } };
      case 'set_device_info':
        Object.assign(this.state, params);
        return { error_code: 0 };
      case 'getVacStatus': return this.vac ? { error_code: 0, result: { err_status: [this.vac.error || 0], errorCode_id: [0], prompt: [], promptCode_id: [], status: this.vac.status } } : { error_code: -1002 };
      // settings, in the shapes of recorded devices; `settings` holds what this one has
      case 'get_led_info': return this.settings.led ? { error_code: 0, result: this.settings.led } : { error_code: -1002 };
      case 'set_led_info':
        if (!params.night_mode || this.settings.led.broken) {return { error_code: -1008 };} // it wants all of it back
        this.settings.led = params;
        return { error_code: 0 };
      case 'get_dynamic_light_effect_rules': return this.settings.rules ? { error_code: 0, result: { enable: false, max_count: 2, rule_list: this.settings.rules, start_index: 0, sum: 2 } } : { error_code: -1002 };
      case 'set_dynamic_light_effect_rule_enable':
        Object.assign(this.state, { dynamic_light_effect_enable: params.enable, dynamic_light_effect_id: params.id });
        return { error_code: 0 };
      case 'get_lighting_effect': return this.settings.strip ? { error_code: 0, result: this.settings.strip } : { error_code: -1002 };
      case 'set_lighting_effect':
        this.settings.strip = params;
        return { error_code: 0 };
      case 'setSwitchDustCollection':
      case 'playSelectAudio':
        return this.vac ? { error_code: 0 } : { error_code: -1002 };
      case 'getBatteryInfo': return this.vac ? { error_code: 0, result: { battery_percentage: this.vac.battery } } : { error_code: -1002 };
      case 'setSwitchClean':
        this.vac.status = params.clean_on ? 1 : 0;
        return { error_code: 0 };
      case 'setRobotPause':
        this.vac.status = params.pause ? 7 : 1;
        return { error_code: 0 };
      case 'setSwitchCharge':
        this.vac.status = params.switch_charge ? 4 : 7;
        return { error_code: 0 };
      case 'get_chime_alarm_configure':
        return this.chime ? { error_code: 0, result: { type: 'Doorbell Ring 3', volume: 'low', duration: 5 } } : { error_code: -1002 };
      case 'play_alarm':
      case 'stop_alarm':
        if (this.chime) {
          this.rings.push(params);
          return { error_code: 0 };
        }
        if (this.kind !== 'hub') {return { error_code: -1002 };}
        this.state.in_alarm = method === 'play_alarm';
        return { error_code: 0 };
      case 'get_energy_usage':
        if (!this.meter) {return { error_code: -1001 };}
        return { error_code: 0, result: { current_power: this.power * 1000, today_energy: 12 } };
      case 'get_child_device_list': {
        if (!this.relays && this.kind !== 'hub') {return { error_code: -1002 };}
        // strips list their sockets last to first; at most `page` in one answer
        const list = this.relays ? [...this.relays].reverse().map((r) => this.relayInfo(r)) : this.children.map(({ logs, ...c }) => c);
        const start = params?.start_index || 0;
        return { error_code: 0, result: { child_device_list: list.slice(start, start + (this.page || 10)), start_index: start, sum: list.length } };
      }
      case 'control_child': {
        const relay = this.relays && this.relays.find((x) => x.device_id === params.device_id);
        if (relay) {return this.controlRelay(relay, params.requestData);}
        const c = this.children.find((x) => x.device_id === params.device_id);
        if (!c) {return { error_code: -1001 };}
        const r = params.requestData;
        if (r.method === 'multipleRequest') {
          const responses = r.params.requests.map((q) => {
            if (q.method === 'sendIrCmdById' && c.key_list) {
              this.keysSent.push(q.params.name);
              return { method: q.method, error_code: 0 };
            }
            if (q.method === 'set_child_protection' && 'child_protection' in c) {
              c.child_protection = q.params.enable;
              return { method: q.method, error_code: 0 };
            }
            if (q.method === 'set_boost_info' && 'default_boost_time' in c) {
              c.trv_states = q.params.enable ? ['heating', 'boost'] : [];
              c.boosted = q.params.boost_time;
              return { method: q.method, error_code: 0 };
            }
            if (q.method !== 'set_device_info' || c.refuse) {return { method: q.method, error_code: -1001 };}
            Object.assign(c, q.params);
            return { method: q.method, error_code: 0 };
          });
          return { error_code: 0, result: { responseData: { error_code: 0, method: 'multipleRequest', result: { responses } } } };
        }
        if (r.method === 'get_trigger_logs') {
          return { error_code: 0, result: { responseData: { error_code: 0, result: { start_id: 0, logs: c.logs.slice(0, r.params.page_size || 5) } } } };
        }
        return { error_code: 0, result: { responseData: { error_code: -1002 } } };
      }
      default:
        return { error_code: -1002 };
    }
  }
}

module.exports = { TapoSim, certificate };
