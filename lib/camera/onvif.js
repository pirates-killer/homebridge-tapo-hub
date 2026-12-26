'use strict';
// ONVIF for Tapo cameras: WS-Discovery (finds cameras, which don't answer Tapo discovery),
// a small SOAP client with WS-Security (the camera's "Camera Account"), and a motion watcher
// on a pull-point subscription. Pure Node, no XML library: ONVIF answers are small and flat.

const http = require('node:http');
const crypto = require('node:crypto');
const dgram = require('node:dgram');
const { EventEmitter } = require('node:events');

const WS_DISCOVERY = { host: '239.255.255.250', port: 3702 };
const NS = 'xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:a="http://www.w3.org/2005/08/addressing"'
  + ' xmlns:tds="http://www.onvif.org/ver10/device/wsdl" xmlns:tev="http://www.onvif.org/ver10/events/wsdl"'
  + ' xmlns:wsnt="http://docs.oasis-open.org/wsn/b-2"';

const esc = (s) => String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
const unesc = (s) => String(s).replace(/&(lt|gt|amp|apos|quot);/g, (_, e) => ({ lt: '<', gt: '>', amp: '&', apos: "'", quot: '"' }[e]));

/** Text of the first element with this local name (namespace prefix ignored), or null. */
function tag(xml, name) {
  const m = new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*?(?:/>|>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>)`).exec(xml);
  return m ? unesc((m[1] || '').trim()) : null;
}

/** Every element with this local name, as raw inner XML. */
function tags(xml, name) {
  const re = new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, 'g');
  const out = [];
  let m;
  while ((m = re.exec(xml))) {out.push(m[1]);}
  return out;
}

/** Attribute value on the first element with this local name. */
function attr(xml, name, attribute) {
  const m = new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*\\b${attribute}="([^"]*)"`).exec(xml);
  return m ? unesc(m[1]) : null;
}

const normMac = (m) => String(m || '').toUpperCase().replace(/[^0-9A-F]/g, '').replace(/(..)(?!$)/g, '$1:');

// ------------------------------------------------------------------ discovery

function probeMessage() {
  return '<?xml version="1.0" encoding="UTF-8"?>'
    + '<e:Envelope xmlns:e="http://www.w3.org/2003/05/soap-envelope" xmlns:w="http://schemas.xmlsoap.org/ws/2004/08/addressing"'
    + ' xmlns:d="http://schemas.xmlsoap.org/ws/2005/04/discovery" xmlns:dn="http://www.onvif.org/ver10/network/wsdl">'
    + `<e:Header><w:MessageID>uuid:${crypto.randomUUID()}</w:MessageID>`
    + '<w:To e:mustUnderstand="true">urn:schemas-xmlsoap-org:ws:2005:04:discovery</w:To>'
    + '<w:Action e:mustUnderstand="true">http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe</w:Action></e:Header>'
    + '<e:Body><d:Probe><d:Types>dn:NetworkVideoTransmitter</d:Types></d:Probe></e:Body></e:Envelope>';
}

/** Parses a WS-Discovery ProbeMatch into { ip, port, path, name, hardware, urn } (or null). */
function parseProbeMatch(xml, fromIp) {
  const xaddrs = tag(xml, 'XAddrs');
  if (!xaddrs) {return null;}
  const scopes = (tag(xml, 'Scopes') || '').split(/\s+/);
  const scope = (k) => {
    const s = scopes.find((x) => x.startsWith(`onvif://www.onvif.org/${k}/`));
    return s ? decodeURIComponent(s.slice(`onvif://www.onvif.org/${k}/`.length)) : null;
  };
  // several XAddrs are possible (IPv6, other interfaces): prefer the one on the answering address
  const urls = xaddrs.split(/\s+/).map((u) => {
    try {return new URL(u);} catch {return null;}
  }).filter(Boolean);
  const url = urls.find((u) => u.hostname === fromIp) || urls.find((u) => /^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)) || urls[0];
  if (!url) {return null;}
  return {
    ip: /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname) ? url.hostname : fromIp,
    port: Number(url.port) || 80,
    path: url.pathname || '/onvif/device_service',
    name: scope('name'),
    hardware: scope('hardware'),
    urn: tag(xml, 'Address'),
  };
}

/**
 * Finds ONVIF cameras: multicast probe on every interface plus unicast probes to known
 * addresses (networks that drop multicast). Resolves with unique cameras by IP.
 */
function wsDiscover({ timeoutMs = 2500, hosts = [] } = {}) {
  return new Promise((resolve) => {
    const found = new Map();
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    const done = () => {
      try {sock.close();} catch {}
      resolve([...found.values()]);
    };
    sock.on('error', done);
    sock.on('message', (msg, rinfo) => {
      const cam = parseProbeMatch(msg.toString(), rinfo.address);
      if (cam && !found.has(cam.ip)) {found.set(cam.ip, cam);}
    });
    sock.bind(0, () => {
      const msg = Buffer.from(probeMessage());
      const send = (host) => sock.send(msg, WS_DISCOVERY.port, host, () => {});
      send(WS_DISCOVERY.host);
      for (const h of hosts) {send(h);}
      setTimeout(() => send(WS_DISCOVERY.host), 600); // UDP: one repeat
      setTimeout(done, timeoutMs);
    });
  });
}

// ------------------------------------------------------------------ SOAP client

class OnvifError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

class OnvifClient {
  constructor({ host, port = 2020, username, password, timeoutMs = 6000 }) {
    Object.assign(this, { host, port, username, password, timeoutMs });
    this.clockOffset = 0; // camera time - our time, ms
    this.services = null;
  }

  /** WS-Security UsernameToken with PasswordDigest = base64(sha1(nonce + created + password)). */
  security() {
    const nonce = crypto.randomBytes(16);
    const created = new Date(Date.now() + this.clockOffset).toISOString().replace(/\.\d+Z$/, 'Z');
    const digest = crypto.createHash('sha1').update(Buffer.concat([nonce, Buffer.from(created), Buffer.from(String(this.password))])).digest('base64');
    return '<Security s:mustUnderstand="1" xmlns="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd">'
      + `<UsernameToken><Username>${esc(this.username)}</Username>`
      + `<Password Type="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordDigest">${digest}</Password>`
      + `<Nonce EncodingType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary">${nonce.toString('base64')}</Nonce>`
      + `<Created xmlns="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd">${created}</Created>`
      + '</UsernameToken></Security>';
  }

  /** POSTs a SOAP body to a path on the camera; resolves with the answer's XML. */
  request(path, body, { auth = true, action, to, timeoutMs, host, port } = {}) {
    const header = (auth ? this.security() : '')
      + (action ? `<a:Action s:mustUnderstand="1">${action}</a:Action>` : '')
      + (to ? `<a:To s:mustUnderstand="1">${esc(to)}</a:To>` : '');
    const xml = `<?xml version="1.0" encoding="UTF-8"?><s:Envelope ${NS}><s:Header>${header}</s:Header><s:Body>${body}</s:Body></s:Envelope>`;
    const data = Buffer.from(xml);
    return new Promise((resolve, reject) => {
      const req = http.request({
        host: host || this.host, port: port || this.port, path, method: 'POST',
        // a fresh connection per request: cameras close idle keep-alive sockets without a word,
        // and the next request on one fails with "socket hang up"
        agent: false,
        headers: { 'Content-Type': `application/soap+xml; charset=utf-8${action ? `; action="${action}"` : ''}`, 'Content-Length': data.length, Connection: 'close' },
        timeout: timeoutMs || this.timeoutMs,
      }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        // closed in the middle of an answer: 'end' never comes, and without this the caller waits for ever
        res.on('error', () => {});
        res.on('close', () => {
          if (!res.complete) {reject(new OnvifError('the camera closed the connection in the middle of an answer', 'ECONNRESET'));}
        });
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString();
          if (res.statusCode === 200) {return resolve(text);}
          const reason = tag(text, 'Text') || tag(text, 'Reason') || `HTTP ${res.statusCode}`;
          const sub = (tag(text, 'Subcode') || '') + (tag(text, 'Value') || '');
          const authFail = res.statusCode === 401 || /NotAuthorized|FailedAuthentication|InvalidSecurity|Sender not Authorized/i.test(sub + reason);
          reject(new OnvifError(authFail ? 'the camera refused the Camera Account (user name or password)' : reason, authFail ? 'AUTH' : 'SOAP'));
        });
      });
      req.on('timeout', () => req.destroy(new OnvifError(`no answer within ${timeoutMs || this.timeoutMs} ms`, 'TIMEOUT')));
      req.on('error', (err) => reject(err.code === 'TIMEOUT' ? err : new OnvifError(err.message, err.code || 'NET')));
      req.end(data);
    });
  }

  /** Reads the camera clock (no login needed) so WS-Security timestamps match it. */
  async syncClock() {
    try {
      const xml = await this.request('/onvif/device_service', '<tds:GetSystemDateAndTime/>', { auth: false });
      const utc = tags(xml, 'UTCDateTime')[0];
      if (!utc) {return;}
      const n = (k) => Number(tag(utc, k));
      const cam = Date.UTC(n('Year'), n('Month') - 1, n('Day'), n('Hour'), n('Minute'), n('Second'));
      if (Number.isFinite(cam)) {this.clockOffset = cam - Date.now();}
    } catch {}
  }

  device(body) {
    return this.request('/onvif/device_service', body);
  }

  async deviceInfo() {
    const xml = await this.device('<tds:GetDeviceInformation/>');
    return {
      manufacturer: tag(xml, 'Manufacturer'),
      model: tag(xml, 'Model'),
      firmware: tag(xml, 'FirmwareVersion'),
      serial: tag(xml, 'SerialNumber'),
      hardwareId: tag(xml, 'HardwareId'),
    };
  }

  async mac() {
    const xml = await this.device('<tds:GetNetworkInterfaces/>');
    return normMac(tag(xml, 'HwAddress'));
  }

  /** Path of the events service (from GetCapabilities). */
  async eventsPath() {
    const xml = await this.device('<tds:GetCapabilities><tds:Category>Events</tds:Category></tds:GetCapabilities>');
    const x = tag(tags(xml, 'Events')[0] || '', 'XAddr');
    try {return x ? new URL(x).pathname : '/onvif/service';} catch {return '/onvif/service';}
  }

  async createPullPoint() {
    const events = await this.eventsPath();
    const xml = await this.request(events, '<tev:CreatePullPointSubscription><tev:InitialTerminationTime>PT120S</tev:InitialTerminationTime></tev:CreatePullPointSubscription>', {
      action: 'http://www.onvif.org/ver10/events/wsdl/EventPortType/CreatePullPointSubscriptionRequest',
    });
    const address = tag(tags(xml, 'SubscriptionReference')[0] || xml, 'Address');
    if (!address) {throw new OnvifError('the camera did not create a motion subscription', 'SOAP');}
    let p;
    try {p = new URL(address);} catch {p = { pathname: address, search: '', port: '' };}
    // the subscription can live on another port than the device service (Tapo: :1024)
    return { address, path: p.pathname + (p.search || ''), port: Number(p.port) || this.port };
  }

  async pull(sub, { seconds = 10, limit = 20 } = {}) {
    const xml = await this.request(sub.path, `<tev:PullMessages><tev:Timeout>PT${seconds}S</tev:Timeout><tev:MessageLimit>${limit}</tev:MessageLimit></tev:PullMessages>`, {
      action: 'http://www.onvif.org/ver10/events/wsdl/PullPointSubscription/PullMessagesRequest',
      to: sub.address, port: sub.port,
      timeoutMs: (seconds + 8) * 1000,
    });
    return parseNotifications(xml);
  }

  renew(sub) {
    return this.request(sub.path, '<wsnt:Renew><wsnt:TerminationTime>PT120S</wsnt:TerminationTime></wsnt:Renew>', {
      action: 'http://docs.oasis-open.org/wsn/bw-2/SubscriptionManager/RenewRequest', to: sub.address, port: sub.port,
    });
  }

  unsubscribe(sub) {
    return this.request(sub.path, '<wsnt:Unsubscribe/>', {
      action: 'http://docs.oasis-open.org/wsn/bw-2/SubscriptionManager/UnsubscribeRequest', to: sub.address, port: sub.port, timeoutMs: 3000,
    }).catch(() => {});
  }
}

/** NotificationMessages → [{ topic, time, operation, data: { Name: Value } }]. */
function parseNotifications(xml) {
  return tags(xml, 'NotificationMessage').map((n) => {
    const data = {};
    for (const part of [...tags(n, 'Source'), ...tags(n, 'Data')]) {
      // attributes in any order (some cameras write Value before Name), quotes ' or "
      const re = /<(?:[\w-]+:)?SimpleItem\b([^>]*)>/g;
      let m;
      while ((m = re.exec(part))) {
        const a = {};
        const ra = /([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
        let x;
        while ((x = ra.exec(m[1]))) {a[x[1].replace(/^.*:/, '')] = x[3] !== undefined ? x[3] : x[4];}
        if (a.Name !== undefined && a.Value !== undefined) {data[a.Name] = unesc(a.Value);}
      }
    }
    return {
      raw: n,
      topic: (tag(n, 'Topic') || '').replace(/^\s+|\s+$/g, ''),
      time: attr(n, 'Message', 'UtcTime'),
      operation: attr(n, 'Message', 'PropertyOperation'),
      data,
    };
  });
}

// Newer cameras name what they saw in the event (TPSmartEventDetector/TPSmartEvent and others). All of it counts as
// motion: Home then looks at the video itself. Known from the ONVIF integration of Home Assistant and Tapo Control.
const SEEN = ['IsPeople', 'IsPerson', 'IsVehicle', 'IsPet', 'IsLineCross', 'IsIntrusion', 'IsPackageDeliver', 'IsPackagePickup'];
const yes = (v) => /^(true|1)$/i.test(v);

/** Somebody covers or moves the camera: true/false, or null if the notification is about something else. */
function tamperOf(note) {
  return note.data.IsTamper === undefined ? null : yes(note.data.IsTamper);
}

/** Motion (or person) state from one notification, or null if it is about something else. */
function motionOf(note) {
  if (tamperOf(note) !== null) {return null;}
  const seen = SEEN.filter((k) => note.data[k] !== undefined);
  if (seen.length) {return seen.some((k) => yes(note.data[k]));}
  const t = note.topic.toLowerCase();
  if (!/motion|people|person|human/.test(t)) {return null;}
  for (const k of ['IsMotion', 'State', 'Value']) {
    if (note.data[k] !== undefined) {return yes(note.data[k]);}
  }
  // another name for the same thing: the one true/false item
  const flags = Object.values(note.data).filter((v) => /^(true|false)$/i.test(v));
  return flags.length === 1 ? /^true$/i.test(flags[0]) : null;
}

/**
 * Keeps a pull-point subscription open and emits 'motion' (true/false) as the camera reports
 * it; resubscribes after errors with back-off, never gives up. Also 'offline' / 'online'.
 *
 * The subscription is also made again from scratch every `refreshMs` (default 3 min), even when
 * everything answers fine: a Tapo C200 has ONE pull point shared by everyone who subscribes, and
 * once anything unsubscribes it (another ONVIF app, a test) it keeps answering Renew and
 * PullMessages with 200 and no events, for good. Nothing in the answers shows that, so the only
 * cure is a new subscription now and then. A refresh waits while motion is on (the camera
 * reports the current state on a new subscription anyway).
 *
 * A poll with nothing to report ends in one of two ways, depending on the camera: an empty
 * answer (C200), or the camera just closes the connection when the wait is over ("socket hang
 * up"; reported for a C110). Both mean "no motion", so the second is not a failure either.
 */
const STALE_MS = 60_000;

class MotionWatcher extends EventEmitter {
  constructor(client, { debug = () => {}, refreshMs = 3 * 60_000 } = {}) {
    super();
    this.client = client;
    this.debug = debug;
    this.refreshMs = refreshMs;
    this.running = false;
    this.failures = 0;
    this.sub = null;
    this.motion = false; // is anything going on?
    this.active = new Map(); // what the camera sees now (motion, a person, a pet …) → since when
    this.refreshes = 0;
    this.pullSeconds = 10; // how long the camera may hold a pull open when nothing happens
  }

  /** Time for a fresh subscription: refreshMs old, and no motion going on (unless it is long overdue). */
  dueForRefresh(now = Date.now()) {
    if (!this.sub || !this.refreshMs) {return false;}
    const age = now - this.subscribedAt;
    return age >= this.refreshMs && (!this.motion || age >= this.refreshMs + 5 * 60_000);
  }

  /**
   * One poll → notifications. The camera closing the connection after it held the poll for a
   * while = nothing happened ([]). Closing it at once is a real error (and would make us ask
   * again without a pause). A subscription that is really gone still shows: Renew (every
   * minute) and the refresh (every few minutes) fail then.
   */
  async poll() {
    const asked = Date.now();
    try {
      return await this.client.pull(this.sub, { seconds: this.pullSeconds });
    } catch (err) {
      const held = Date.now() - asked;
      if (err.code !== 'ECONNRESET' || held < Math.min(2000, this.pullSeconds * 500)) {throw err;}
      if (!this.hangsUp) {
        this.hangsUp = true;
        this.debug(`motion: this camera closes the connection when there is nothing to report (after ${(held / 1000).toFixed(1)} s); that is fine`);
      }
      return [];
    }
  }

  start() {
    if (this.running) {return;}
    this.running = true;
    this.loop();
  }

  stop() {
    this.running = false;
    clearTimeout(this.timer);
    if (this.sub) {this.client.unsubscribe(this.sub);}
    this.sub = null;
  }

  async loop() {
    while (this.running) {
      try {
        if (this.dueForRefresh()) {
          const old = this.sub;
          this.sub = null;
          await this.client.unsubscribe(old);
          if (!this.running) {break;}
          this.refreshes++;
          await this.sleep(1000); // let the camera finish with the old one
          if (!this.running) {break;}
        }
        if (!this.sub) {
          await this.client.syncClock();
          this.sub = await this.client.createPullPoint();
          this.renewedAt = this.subscribedAt = Date.now();
          this.debug(`motion: subscribed (${this.sub.address})${this.refreshes ? `, fresh subscription #${this.refreshes}` : ''}`);
          if (!this.announced) {
            this.announced = true;
            this.emit('subscribed', this.sub);
          }
        }
        if (Date.now() - this.renewedAt > 60_000) {
          await this.client.renew(this.sub);
          this.renewedAt = Date.now();
        }
        const notes = await this.poll();
        if (this.failures >= 3) {this.emit('online');}
        this.failures = 0;
        for (const n of notes) {
          const m = motionOf(n);
          // cameras repeat their state many times a second while something moves: log changes only
          const key = `${n.topic} ${JSON.stringify(n.data)}`;
          this.seen = this.seen || new Map();
          if (this.seen.get(n.topic) !== key) {
            this.seen.set(n.topic, key);
            this.debug(`motion: ${n.topic} ${JSON.stringify(n.data)}${n.operation ? ` (${n.operation})` : ''}`);
          }
          if (m === null && /motion|people|person|human/i.test(n.topic) && (this.unread = (this.unread || 0) + 1) <= 2) {
            this.debug(`motion: could not read this event, please report it: ${String(n.raw).replace(/\s+/g, ' ').slice(0, 1500)}`);
          }
          if (m !== null) {
            this.motion = this.track(n, m);
            this.emit('motion', this.motion, n);
          }
          const tampered = tamperOf(n);
          if (tampered !== null) {this.emit('tamper', tampered);}
        }
      } catch (err) {
        if (!this.running) {break;}
        this.failures++;
        this.emit('error', err);
        // a network hiccup: try the same subscription once more before making a new one
        if (this.sub && this.failures === 1 && err.code !== 'AUTH' && err.code !== 'SOAP') {
          await this.sleep(1000);
          continue;
        }
        if (this.sub) {this.client.unsubscribe(this.sub);} // don't leave old ones on the camera
        this.sub = null;
        if (this.failures === 3) {this.emit('offline', err);}
        if (err.code === 'AUTH' && this.failures >= 2) {
          // wrong Camera Account: don't hammer the camera (it may lock the account)
          await this.sleep(10 * 60_000);
          continue;
        }
        await this.sleep(Math.min(60_000, 2000 * 2 ** Math.min(this.failures, 5)));
      }
    }
  }

  /** Several detectors report on their own: it is over when the last one says so (or has said nothing for a while). */
  track(note, on, now = Date.now()) {
    const what = `${note.topic} ${Object.keys(note.data).filter((k) => /^Is/.test(k)).join()}`;
    if (on) {this.active.set(what, now);} else {this.active.delete(what);}
    for (const [k, at] of this.active) {if (now - at > STALE_MS) {this.active.delete(k);}}
    return this.active.size > 0;
  }

  sleep(ms) {
    return new Promise((r) => {this.timer = setTimeout(r, ms);});
  }
}

module.exports = { wsDiscover, parseProbeMatch, OnvifClient, OnvifError, MotionWatcher, parseNotifications, motionOf, tamperOf, tag, tags, normMac };
