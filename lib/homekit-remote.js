'use strict';
// Talks to the HomeKit bridges of this Homebridge (main bridge and child bridges) over their local
// HAP API, the way the Homebridge UI's Accessories page does. Needs Homebridge's "insecure mode"
// (-I, on by default in the Homebridge UI). Used to let S200 rotation dim *any* accessory, also
// ones from other plugins.

const fs = require('node:fs');
const http = require('node:http');

// Short HAP type ids of characteristics a rotation can drive.
const DRIVABLE = {
  '25': { name: 'On', kind: 'bool' },
  '8': { name: 'Brightness', kind: 'range' },
  '29': { name: 'Rotation speed', kind: 'range' },
  '119': { name: 'Volume', kind: 'range' },
  '35': { name: 'Target temperature', kind: 'range' },
  '7C': { name: 'Target position', kind: 'range' },
  'CE': { name: 'Colour temperature', kind: 'range' },
  '13': { name: 'Hue', kind: 'range' },
  '2F': { name: 'Saturation', kind: 'range' },
  'B0': { name: 'Active', kind: 'bool' },
  '34': { name: 'Target relative humidity', kind: 'range' },
  '12D': { name: 'Cooling threshold', kind: 'range' },
  '12E': { name: 'Heating threshold', kind: 'range' },
};
const NAME_TYPES = new Set(['23', 'E3']);
const HIDDEN_SERVICES = new Set(['3E', 'A2', '110', '96']); // info, protocol info, camera mgmt, battery

/** "00000025-0000-1000-8000-0026BB765291" or "25" → "25" */
function shortType(t) {
  const s = String(t || '').toUpperCase();
  const m = /^0*([0-9A-F]+)-0000-1000-8000-0026BB765291$/.exec(s);
  return m ? m[1] : s.replace(/^0+(?=.)/, '');
}

/** Bridges of a Homebridge instance, from its config.json. */
function bridgesFromConfig(configPath) {
  const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const main = cfg.bridge || {};
  const out = [];
  if (main.port) {out.push({ name: main.name || 'Homebridge', username: main.username, port: main.port, pin: main.pin });}
  for (const block of [...(cfg.platforms || []), ...(cfg.accessories || [])]) {
    const b = block && block._bridge;
    if (b && b.username && b.port) {
      out.push({ name: b.name || block.name || block.platform || block.accessory, username: b.username, port: b.port, pin: b.pin || main.pin });
    }
  }
  return out;
}

function hapRequest(method, port, path, pin, body, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = http.request({ host: '127.0.0.1', port, path, method, headers: {
      Authorization: pin,
      ...(data ? { 'Content-Type': 'application/hap+json', 'Content-Length': data.length } : {}),
    } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('error', reject); // the bridge restarted in the middle of its answer
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString();
        if (res.statusCode === 401 || res.statusCode === 470) {
          return reject(new Error('the bridge refused the request: turn on Homebridge "insecure mode" (-I) in the Homebridge UI settings'));
        }
        if (res.statusCode >= 400) {return reject(new Error(`HAP ${method} ${path}: HTTP ${res.statusCode}`));}
        try {resolve(text ? JSON.parse(text) : {});} catch {resolve({});}
      });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('bridge did not answer')));
    req.on('error', reject);
    req.end(data || undefined);
  });
}

/** HAP answers "207" when it refuses a characteristic, and says why in the answer. That is not done, and no value. */
function refusal(answer) {
  const { status } = (answer.characteristics || []).find((c) => c.status) || {};
  if (!status) {return null;}
  return new Error(status === -70402 ? 'the accessory does not respond' : `the accessory refused it (HAP status ${status})`);
}

/** Controllable targets of one bridge: [{ bridge, aid, iid, accessory, service, characteristic, kind, min, max, step, value }] */
async function listTargets(bridge) {
  const r = await hapRequest('GET', bridge.port, '/accessories', bridge.pin);
  const out = [];
  for (const acc of r.accessories || []) {
    let accName = '';
    for (const svc of acc.services || []) {
      if (shortType(svc.type) === '3E') {
        const n = (svc.characteristics || []).find((c) => shortType(c.type) === '23');
        if (n) {accName = n.value;}
      }
    }
    for (const svc of acc.services || []) {
      const st = shortType(svc.type);
      if (HIDDEN_SERVICES.has(st)) {continue;}
      const nameChar = (svc.characteristics || []).find((c) => NAME_TYPES.has(shortType(c.type)) && c.value);
      const onChar = (svc.characteristics || []).find((c) => shortType(c.type) === '25' && (c.perms || []).includes('pw'));
      for (const c of svc.characteristics || []) {
        const d = DRIVABLE[shortType(c.type)];
        if (!d || !(c.perms || []).includes('pw')) {continue;}
        out.push({
          bridge: bridge.username, bridgeName: bridge.name, aid: acc.aid, iid: c.iid,
          accessory: accName, service: (nameChar && nameChar.value) || accName,
          characteristic: d.name, char: shortType(c.type), kind: d.kind,
          min: c.minValue ?? 0, max: c.maxValue ?? (d.kind === 'bool' ? 1 : 100), step: c.minStep ?? 1, value: c.value,
          onIid: d.kind === 'range' && onChar ? onChar.iid : undefined,
        });
      }
    }
  }
  return out;
}

class HomeKitRemote {
  constructor({ configPath, log = () => {} }) {
    this.configPath = configPath;
    this.log = log;
  }

  bridges() {
    try {
      return bridgesFromConfig(this.configPath);
    } catch (err) {
      this.log(`cannot read ${this.configPath}: ${err.code || 'it is not a Homebridge config'}`); // never err.message: it quotes the file, with its passwords
      return [];
    }
  }

  bridge(username) {
    const u = String(username || '').toUpperCase();
    return this.bridges().find((b) => String(b.username).toUpperCase() === u);
  }

  async targets() {
    const all = [];
    const errors = [];
    for (const b of this.bridges()) {
      try {
        all.push(...await listTargets(b));
      } catch (err) {
        errors.push(`${b.name}: ${err.message}`);
      }
    }
    return { targets: all, errors };
  }

  async get(target) {
    const b = this.bridge(target.bridge);
    if (!b) {throw new Error(`bridge ${target.bridge} not found in ${this.configPath}`);}
    const r = await hapRequest('GET', b.port, `/characteristics?id=${target.aid}.${target.iid}`, b.pin);
    const c = (r.characteristics || [])[0];
    if (refusal(r)) {throw refusal(r);}
    // a missing value is not the lowest one: a turn would send a heater or a lamp there
    if (!c || c.value === undefined || c.value === null) {throw new Error('the accessory gives no value');}
    return c.value;
  }

  async set(target, value) {
    const b = this.bridge(target.bridge);
    if (!b) {throw new Error(`bridge ${target.bridge} not found in ${this.configPath}`);}
    const r = await hapRequest('PUT', b.port, '/characteristics', b.pin, { characteristics: [{ aid: target.aid, iid: target.iid, value }] });
    if (refusal(r)) {throw refusal(r);}
  }
}

module.exports = { HomeKitRemote, bridgesFromConfig, listTargets, shortType, DRIVABLE };
