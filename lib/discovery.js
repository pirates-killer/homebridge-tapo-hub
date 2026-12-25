'use strict';
// Finds Tapo (UDP 20002) and legacy Kasa (UDP 9999) devices: broadcast on every IPv4 interface,
// optionally followed by a unicast sweep of each /24 (for Wi-Fi/mesh networks that drop broadcasts).
// Devices are identified by device id and MAC, never by IP (addresses change on networks without
// DHCP reservations).

const dgram = require('node:dgram');
const os = require('node:os');
const crypto = require('node:crypto');
const { encrypt, decrypt } = require('./transport/xor');

const TAPO_PORT = 20002;
const KASA_PORT = 9999;
// TDP probe without an RSA key: devices answer with their public discovery info.
const TAPO_PROBE = Buffer.from('020000010000000000000000463cb5d3', 'hex');
const KASA_PROBE = encrypt(JSON.stringify({ system: { get_sysinfo: {} } }));

const normMac = (m) => String(m || '').toUpperCase().replace(/[^0-9A-F]/g, '').replace(/(..)(?!$)/g, '$1:');
const md5Upper = (s) => crypto.createHash('md5').update(String(s)).digest('hex').toUpperCase();

/** IPv4 interfaces: address, netmask, directed broadcast. */
function interfaces() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family !== 'IPv4' || i.internal) {continue;}
      const ip = i.address.split('.').map(Number);
      const mask = i.netmask.split('.').map(Number);
      out.push({ address: i.address, netmask: i.netmask, broadcast: ip.map((b, k) => (b & mask[k]) | (~mask[k] & 255)).join('.') });
    }
  }
  return out;
}

/** Parses a 20002 answer into a device record (or null). */
function parseTapo(msg, ip) {
  let json;
  try {
    json = JSON.parse(msg.subarray(16).toString());
  } catch {
    return null;
  }
  const r = json && (json.result || json);
  if (!r || !r.device_id) {return null;}
  const schm = r.mgt_encrypt_schm || {};
  const methods = [].concat(r.encrypt_type || []).map(String); // cameras and camera hubs list theirs here
  let protocol = 'unknown';
  if (schm.encrypt_type === 'KLAP') {protocol = 'klap';}
  else if (schm.encrypt_type === 'AES') {protocol = 'aes';}
  else if (schm.encrypt_type === 'DLKLAP') {protocol = 'dlklap';} // the DL100 lock
  else if (methods.includes('3')) {protocol = 'camera';}
  else if (methods.includes('4') || r.encrypt_info) {protocol = 'tpap';}
  else if (schm.encrypt_type === 'TPAP') {protocol = 'tpap';}
  // the newer login can have a port (and TLS) of its own
  const own = protocol === 'tpap' && r.tpap && typeof r.tpap === 'object' ? r.tpap : null;
  return {
    id: r.device_id,
    ip: r.ip || ip,
    mac: normMac(r.mac),
    type: r.device_type || '',
    model: String(r.device_model || '').replace(/\(.*\)$/, ''),
    modelFull: r.device_model || '',
    family: /^IOT\./i.test(r.device_type || '') ? 'kasa' : 'tapo', // Kasa devices with newer firmware answer here too
    protocol,
    port: (own && Number(own.port)) || schm.http_port || (protocol === 'camera' ? 443 : 80),
    https: own ? Number(own.tls) > 0 : Boolean(schm.is_support_https),
    loginVersion: schm.lv || 1,
    owner: r.owner || null,
    firmware: r.firmware_version || null,
    factoryDefault: Boolean(r.factory_default),
  };
}

/** Parses a 9999 answer into a device record (or null). */
function parseKasa(msg, ip) {
  let json;
  try {
    json = JSON.parse(decrypt(msg));
  } catch {
    return null;
  }
  const info = json && json.system && json.system.get_sysinfo;
  const s = info && (info.system || info); // Kasa cameras put it one level deeper
  if (!s || !(s.deviceId || s.mac || s.mic_mac)) {return null;}
  return {
    id: s.deviceId || normMac(s.mac || s.mic_mac),
    ip,
    mac: normMac(s.mac || s.mic_mac || s.ethernet_mac),
    type: s.mic_type || s.type || '',
    model: String(s.model || '').replace(/\(.*\)$/, ''),
    modelFull: s.model || '',
    family: 'kasa',
    protocol: 'xor',
    port: KASA_PORT,
    name: s.alias || null,
    firmware: s.sw_ver || null,
    sysinfo: s,
  };
}

/** Every host address of a subnet (max /22 to keep sweeps cheap). */
function subnetHosts(address, netmask) {
  const toInt = (a) => a.split('.').reduce((n, b) => (n << 8) + Number(b), 0) >>> 0;
  const ip = toInt(address), mask = toInt(netmask);
  const bits = 32 - mask.toString(2).replace(/0/g, '').length;
  if (bits > 10 || bits < 2) {return [];}
  const net = (ip & mask) >>> 0;
  const out = [];
  for (let h = 1; h < 2 ** bits - 1; h++) {
    const n = (net + h) >>> 0;
    if (n !== ip) {out.push([n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255].join('.'));}
  }
  return out;
}

/**
 * Discovers devices.
 * @param {object} [o]
 * @param {number} [o.timeoutMs] how long to listen
 * @param {boolean} [o.sweep] also probe every address of the local subnets (unicast)
 * @param {string[]} [o.hosts] extra addresses to probe (e.g. last known IPs)
 * @param {(d:object)=>void} [o.onDevice]
 * @returns {Promise<object[]>}
 */
function discover({ timeoutMs = 3000, sweep = false, hosts = [], onDevice } = {}) {
  return new Promise((resolve) => {
    const found = new Map();
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    const add = (d) => {
      if (!d) {return;}
      const key = d.id;
      if (!found.has(key)) {
        found.set(key, d);
        if (onDevice) {onDevice(d);}
      }
    };
    sock.on('message', (msg, rinfo) => {
      if (rinfo.port === TAPO_PORT) {add(parseTapo(msg, rinfo.address));}
      else if (rinfo.port === KASA_PORT) {add(parseKasa(msg, rinfo.address));}
    });
    sock.on('error', () => {});
    let closed = false;
    const send = (buf, port, host) => new Promise((r) => {
      if (closed) {return r();}
      try {sock.send(buf, port, host, () => r());} catch {r();}
    });
    sock.bind(0, async () => {
      try {sock.setBroadcast(true);} catch {}
      const targets = new Set(['255.255.255.255', ...interfaces().map((i) => i.broadcast), ...hosts]);
      for (let round = 0; round < 3; round++) {
        if (closed) {break;}
        for (const t of targets) {
          await send(TAPO_PROBE, TAPO_PORT, t);
          await send(KASA_PROBE, KASA_PORT, t);
        }
        if (round === 0 && sweep) {
          for (const i of interfaces()) {
            for (const h of subnetHosts(i.address, i.netmask)) {
              await send(TAPO_PROBE, TAPO_PORT, h);
              await send(KASA_PROBE, KASA_PORT, h);
            }
          }
        }
        await new Promise((r) => setTimeout(r, Math.min(600, timeoutMs / 4)));
      }
    });
    setTimeout(() => {
      closed = true;
      try {sock.close();} catch {}
      resolve([...found.values()]);
    }, timeoutMs);
  });
}

module.exports = { discover, parseTapo, parseKasa, subnetHosts, interfaces, normMac, md5Upper, TAPO_PROBE };
