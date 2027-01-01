'use strict';
// Shared by the end-to-end tests: a real Homebridge with this plugin, read and controlled over HAP.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const hapjs = require('@homebridge/hap-nodejs');

const PIN = '031-45-154';
const root = path.resolve(__dirname, '../..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (uuid) => uuid.replace(/^0*([0-9A-F]+)-0000-1000-8000-0026BB765291$/, '$1');

/** Waits until fn returns something true-ish (errors count as "not yet"). */
async function until(what, fn, ms = 15_000) {
  let last;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) {
    try {
      const r = await fn();
      if (r) {return r;}
      last = r;
    } catch (e) {last = e.message;}
  }
  throw new Error(`timeout: ${what} (last: ${last})`);
}

/** A simulated device as the plugin's _testDevices takes it. */
const record = (sim, extra = {}) => ({
  id: sim.state.device_id, ip: sim.host || '127.0.0.1', port: sim.port, protocol: 'klap', family: 'tapo', model: sim.state.model, type: sim.state.type,
  mac: String(sim.state.mac).replace(/-/g, ':'), ...extra,
});

async function startHomebridge(platform, { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapohub-e2e-')), matter = false, root: plugin = root } = {}) {
  const port = 52000 + Math.floor(Math.random() * 900);
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({
    bridge: { name: 'TapoHub E2E', username: '0E:AA:BB:CC:EE:10', port, pin: PIN, ...(matter ? { matter: { port: port + 1000 } } : {}) },
    platforms: [{ platform: 'TapoHub', sweep: false, discoverySeconds: 3600, pollSeconds: 1, ...platform }],
  }));
  const plugins = path.join(dir, 'plugins');
  if (!fs.existsSync(plugins)) {
    fs.mkdirSync(plugins);
    fs.symlinkSync(plugin, path.join(plugins, 'homebridge-tapo-hub'));
  }
  const hb = spawn(process.execPath, [path.join(process.env.HOMEBRIDGE_DIR || path.join(root, 'node_modules/homebridge'), 'bin/homebridge.js'), '-U', dir, '-P', plugins, '--strict-plugin-resolution', '-I'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const self = { dir, log: '' };
  hb.stdout.on('data', (d) => {self.log += d;});
  hb.stderr.on('data', (d) => {self.log += d;});
  process.on('exit', () => hb.kill('SIGKILL'));

  self.hap = (method, p, body) => new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = http.request({ host: '127.0.0.1', port, path: p, method, headers: { Authorization: PIN, ...(data ? { 'Content-Type': 'application/hap+json', 'Content-Length': data.length } : {}) } }, (res) => {
      let t = '';
      res.on('data', (c) => {t += c;});
      res.on('end', () => resolve({ status: res.statusCode, json: t ? JSON.parse(t) : null }));
    });
    req.on('error', reject);
    req.end(data || undefined);
  });
  /** All accessories: Map name → { aid, services: [{ type, chars: { Name: {iid, value, …} } }], has(service) } */
  self.accessories = async () => {
    const list = (await self.hap('GET', '/accessories')).json.accessories;
    const nameOf = (table) => Object.fromEntries(Object.entries(table).filter(([, v]) => v && v.UUID).map(([k, v]) => [short(v.UUID), k]));
    const S = nameOf(hapjs.Service), C = nameOf(hapjs.Characteristic);
    return new Map(list.map((a) => {
      const services = a.services.map((s) => ({ type: S[s.type] || s.type, chars: Object.fromEntries(s.characteristics.map((c) => [C[c.type] || c.type, c])) }));
      return [services.find((s) => s.type === 'AccessoryInformation').chars.Name.value, { aid: a.aid, services, has: (t) => services.some((s) => s.type === t) }];
    }));
  };
  const find = async (name, service, characteristic, index = 0) => {
    const a = (await self.accessories()).get(name);
    if (!a) {throw new Error(`no accessory "${name}"`);}
    const s = a.services.filter((x) => x.type === service)[index];
    if (!s) {throw new Error(`"${name}" has no ${service} (has ${a.services.map((x) => x.type).join(', ')})`);}
    if (!s.chars[characteristic]) {throw new Error(`${service} of "${name}" has no ${characteristic}`);}
    return { aid: a.aid, ...s.chars[characteristic] };
  };
  /** Reads a characteristic the way Home does: its value, or 'No Response'. */
  self.get = async (name, service, characteristic, index) => {
    const c = await find(name, service, characteristic, index);
    const r = (await self.hap('GET', `/characteristics?id=${c.aid}.${c.iid}`)).json.characteristics[0];
    return r.status ? 'No Response' : r.value;
  };
  self.meta = find;
  /** Writes one or more characteristics in one request, like Home: set(name, service, { On: true, Brightness: 40 }). */
  self.set = async (name, service, values, index) => {
    const characteristics = [];
    for (const [k, value] of Object.entries(values)) {
      const c = await find(name, service, k, index);
      characteristics.push({ aid: c.aid, iid: c.iid, value });
    }
    const r = await self.hap('PUT', '/characteristics', { characteristics });
    return r.status === 204 ? 'ok' : 'failed';
  };
  /** Log lines nobody should ever see. */
  self.complaints = () => self.log.split('\n').filter((l) => /TypeError|ReferenceError|Unhandled|illegal value|This plugin (generated|slows)|exceeded (max|min)imum/i.test(l));
  self.stop = () => new Promise((r) => {
    hb.on('close', r);
    hb.kill('SIGTERM');
    setTimeout(() => hb.kill('SIGKILL'), 4000).unref();
  });
  await until('Homebridge', () => self.hap('GET', '/accessories').then((r) => r.status === 200), 25_000);
  return self;
}

/** Runs a test body and turns its result into the exit code. */
function run(name, body) {
  const ctx = {};
  body(ctx).then(() => {
    console.log(`${name} OK`);
    process.exit(0);
  }, (e) => {
    if (ctx.hb) {console.error(ctx.hb.log.split('\n').slice(-45).join('\n'));}
    console.error('FAIL', e);
    process.exit(1);
  });
}

module.exports = { startHomebridge, record, until, sleep, run };
