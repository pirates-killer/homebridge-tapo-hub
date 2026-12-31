'use strict';
// A fake Tapo device speaking KLAP v2 over HTTP, for tests. Supports plugs, bulbs and an H100-style
// hub with S200/T100 children and a trigger log you can append to.

const http = require('node:http');
const crypto = require('node:crypto');
const { authHash } = require('../../lib/transport/klap');

const sha256 = (...b) => crypto.createHash('sha256').update(Buffer.concat(b)).digest();
const b64 = (s) => Buffer.from(s).toString('base64');

class TapoSim {
  constructor({ email, password, kind = 'plug', model, nickname = 'Sim', children = [], host = '127.0.0.1', encrypt = 'KLAP', login = {}, type }) {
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
    };
    this.power = 0;
    this.children = children.map((c, i) => ({
      device_id: `CHILD${i}${crypto.randomBytes(8).toString('hex').toUpperCase()}`,
      model: c.model,
      category: c.model.startsWith('S200') ? 'subg.trigger.button' : 'subg.trigger.motion-sensor',
      nickname: b64(c.nickname || c.model),
      at_low_battery: false,
      status: 'online',
      fw_ver: '1.13.0',
      mac: 'A1B2C3D4E5F' + i,
      logs: [],
    }));
    this.nextLogId = 1000;
  }

  addEvent(childIndex, event, params) {
    const c = this.children[childIndex];
    c.logs.unshift({ id: ++this.nextLogId, event, params, timestamp: Math.floor(Date.now() / 1000), eventId: crypto.randomUUID() });
  }

  start(port = 0) {
    return new Promise((resolve) => {
      this.server = http.createServer((req, res) => this.handle(req, res));
      this.server.listen(port, this.host, () => {
        this.port = this.server.address().port;
        resolve(this);
      });
    });
  }

  /** Answer Tapo discovery probes on UDP 20002 (own address needed: 127.0.0.2, .3 …). */
  startDiscovery() {
    const dgram = require('node:dgram');
    this.udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.udp.on('message', (msg, rinfo) => {
      const result = {
        device_id: crypto.createHash('md5').update(this.state.device_id).digest('hex'),
        device_type: this.state.type, device_model: `${this.state.model}(EU)`, ip: this.host,
        mac: this.state.mac, owner: this.owner, firmware_version: this.state.fw_ver,
        mgt_encrypt_schm: { encrypt_type: this.encrypt, http_port: this.port, is_support_https: false, lv: 2 },
      };
      this.udp.send(Buffer.concat([Buffer.alloc(16), Buffer.from(JSON.stringify({ result, error_code: 0 }))]), rinfo.port, rinfo.address);
    });
    return new Promise((r) => this.udp.bind(20002, this.host, () => r(this)));
  }

  stop() {
    if (this.udp) {this.udp.close();}
    return new Promise((r) => this.server.close(() => r()));
  }

  page(req, res) {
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
      if (url.pathname === '/app/handshake1') {
        if (this.refuse) {return this.page(req, res);}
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
          return this.page(req, res);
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
      case 'get_device_info':
        return { error_code: 0, result: { ...this.state } };
      case 'set_device_info':
        Object.assign(this.state, params);
        return { error_code: 0 };
      case 'get_energy_usage':
        return { error_code: 0, result: { current_power: this.power * 1000, today_energy: 12 } };
      case 'get_child_device_list': {
        const list = this.children.map(({ logs, ...c }) => c);
        const start = params?.start_index || 0;
        return { error_code: 0, result: { child_device_list: list.slice(start, start + 10), start_index: start, sum: list.length } };
      }
      case 'control_child': {
        const c = this.children.find((x) => x.device_id === params.device_id);
        if (!c) {return { error_code: -1001 };}
        const r = params.requestData;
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

module.exports = { TapoSim };
