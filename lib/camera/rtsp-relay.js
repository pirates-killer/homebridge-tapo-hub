'use strict';
// Keeps the camera password off ffmpeg's command line.
//
// A process's command line can be read by every account on the computer (`ps`, /proc), and an RTSP
// url carries the login in it: rtsp://user:password@camera/stream1. So ffmpeg never gets that url.
// It gets rtsp://127.0.0.1:<port>/<one-time token>/stream1 instead, and this relay, inside the
// plugin, forwards that one connection to the camera and does the camera's login itself (Digest or
// Basic), on every request. The relay:
//   - listens on 127.0.0.1 only, on a port the system picks;
//   - takes ONE connection, whose first request must carry the token (random, 128 bits), then stops
//     listening: the url is useless once ffmpeg has connected, or after `acceptMs` if it never does;
//   - only rewrites RTSP requests and answers; the video ($-framed, RTSP over TCP) goes through as is.

const net = require('node:net');
const crypto = require('node:crypto');

const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

/** `WWW-Authenticate: Digest realm="x", nonce="y"` → { scheme: 'digest', realm, nonce, ... } */
function parseChallenge(header) {
  const m = /^\s*(\w+)\s*(.*)$/s.exec(header || '');
  if (!m) {return null;}
  const out = { scheme: m[1].toLowerCase() };
  const re = /(\w+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^,\s]+))/g;
  let p;
  while ((p = re.exec(m[2]))) {out[p[1].toLowerCase()] = p[2] !== undefined ? p[2].replace(/\\(.)/g, '$1') : p[3];}
  return out;
}

/** The Authorization header for one request, or null when the challenge is not one we can answer. */
function authorization(ch, { username, password, method, uri, cnonce = crypto.randomBytes(8).toString('hex') }) {
  if (!ch) {return null;}
  if (ch.scheme === 'basic') {return 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64');}
  if (ch.scheme !== 'digest' || !ch.nonce) {return null;}
  const alg = (ch.algorithm || 'MD5').toUpperCase();
  if (alg !== 'MD5' && alg !== 'MD5-SESS') {return null;}
  let ha1 = md5(`${username}:${ch.realm || ''}:${password}`);
  if (alg === 'MD5-SESS') {ha1 = md5(`${ha1}:${ch.nonce}:${cnonce}`);}
  const ha2 = md5(`${method}:${uri}`);
  const qop = (ch.qop || '').split(',').map((s) => s.trim()).includes('auth') ? 'auth' : null;
  const q = (s) => `"${String(s).replace(/["\\]/g, '\\$&')}"`;
  const parts = [`username=${q(username)}`, `realm=${q(ch.realm || '')}`, `nonce=${q(ch.nonce)}`, `uri=${q(uri)}`];
  if (qop) {
    ch.nc = (ch.nc || 0) + 1;
    const nc = ch.nc.toString(16).padStart(8, '0');
    parts.push(`response=${q(md5(`${ha1}:${ch.nonce}:${nc}:${cnonce}:${qop}:${ha2}`))}`, `qop=${qop}`, `nc=${nc}`, `cnonce=${q(cnonce)}`);
  } else {
    parts.push(`response=${q(md5(`${ha1}:${ch.nonce}:${ha2}`))}`);
  }
  if (ch.opaque) {parts.push(`opaque=${q(ch.opaque)}`);}
  if (ch.algorithm) {parts.push(`algorithm=${ch.algorithm}`);}
  return 'Digest ' + parts.join(', ');
}

/**
 * Splits an RTSP-over-TCP byte stream into messages: { kind: 'data', raw } for a $-framed packet,
 * { kind: 'msg', start, headers: [[name, value]], body } for a request or an answer.
 * Returns the messages found; keeps the incomplete rest for the next call.
 */
class Splitter {
  constructor() {this.buf = Buffer.alloc(0);}
  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const out = [];
    for (;;) {
      if (!this.buf.length) {break;}
      if (this.buf[0] === 0x24) { // '$' channel length(2) payload
        if (this.buf.length < 4) {break;}
        const end = 4 + this.buf.readUInt16BE(2);
        if (this.buf.length < end) {break;}
        out.push({ kind: 'data', raw: this.buf.subarray(0, end) });
        this.buf = this.buf.subarray(end);
        continue;
      }
      const head = this.buf.indexOf('\r\n\r\n');
      if (head < 0) {
        if (this.buf.length > 64 * 1024) {throw new Error('RTSP header too long');}
        break;
      }
      const lines = this.buf.subarray(0, head).toString('latin1').split('\r\n');
      const headers = lines.slice(1).map((l) => {
        const i = l.indexOf(':');
        return i < 0 ? [l.trim(), ''] : [l.slice(0, i).trim(), l.slice(i + 1).trim()];
      });
      const len = Number((headers.find(([k]) => k.toLowerCase() === 'content-length') || [])[1] || 0);
      const end = head + 4 + len;
      if (this.buf.length < end) {break;}
      out.push({ kind: 'msg', start: lines[0], headers, body: this.buf.subarray(head + 4, end) });
      this.buf = this.buf.subarray(end);
    }
    if (out.length) {this.buf = Buffer.from(this.buf);} // don't pin the old chunk
    return out;
  }
}

function build(m) {
  const head = [m.start, ...m.headers.map(([k, v]) => `${k}: ${v}`)].join('\r\n') + '\r\n\r\n';
  return m.body && m.body.length ? Buffer.concat([Buffer.from(head, 'latin1'), m.body]) : Buffer.from(head, 'latin1');
}

const header = (m, name) => (m.headers.find(([k]) => k.toLowerCase() === name) || [])[1];

/**
 * Opens a relay to one camera stream. Resolves to { url, close } once it listens.
 * `host`, `port`, `path` (e.g. 'stream1'): the camera; `username`, `password`: its camera account.
 */
function openRelay({ host, port = 554, path, username, password, log = { debug() {} }, acceptMs = 15_000, connect = net.connect }) {
  const token = crypto.randomBytes(16).toString('hex');
  const camHost = net.isIPv6(host) ? `[${host}]` : host;
  const camBase = `rtsp://${camHost}:${port}`;
  let client = null;
  let camera = null;
  let closed = false;
  let listenPort = 0;
  const server = net.createServer({ pauseOnConnect: false });

  function close() {
    if (closed) {return;}
    closed = true;
    clearTimeout(acceptTimer);
    try {server.close();} catch {}
    if (client) {client.destroy();}
    if (camera) {camera.destroy();}
  }
  const acceptTimer = setTimeout(close, acceptMs);
  acceptTimer.unref?.();

  server.on('connection', (sock) => {
    if (client || closed) {sock.destroy(); return;} // one connection only
    client = sock;
    clearTimeout(acceptTimer);
    server.close(); // nobody else can connect from here on
    relay(sock);
  });

  function relay(sock) {
    const prefix = `rtsp://127.0.0.1:${listenPort}/${token}`;
    const fromClient = new Splitter();
    const fromCamera = new Splitter();
    let challenge = null; // the camera's last WWW-Authenticate, answered on every request
    let authed = false; // the first request carried the token
    const sent = new Map(); // CSeq → { msg, tries } (to send again after a 401)

    camera = connect({ host, port });
    camera.setNoDelay(true);
    sock.setNoDelay(true);
    const end = (why) => {
      if (why) {log.debug(`camera relay: ${why}`);}
      close();
    };
    sock.on('error', () => end());
    camera.on('error', (e) => end(`camera: ${e.code || e.message}`));
    sock.on('close', () => end());
    camera.on('close', () => end());

    function toCamera(m) {
      // the camera's own address in the request line; the relay's own login
      const [method, uri, ver] = m.start.split(' ');
      const target = uri && uri.startsWith(prefix) ? camBase + uri.slice(prefix.length) : uri;
      const headers = m.headers.filter(([k]) => k.toLowerCase() !== 'authorization');
      const auth = authorization(challenge, { username, password, method, uri: target });
      if (auth) {headers.push(['Authorization', auth]);}
      const out = { start: `${method} ${target} ${ver}`, headers, body: m.body };
      const cseq = header(m, 'cseq');
      if (cseq !== undefined) {sent.set(cseq, { msg: m, tries: (sent.get(cseq)?.tries || 0) + 1 });}
      camera.write(build(out));
    }

    sock.on('data', (chunk) => {
      let msgs;
      try {msgs = fromClient.push(chunk);} catch (e) {return end(e.message);}
      for (const m of msgs) {
        if (m.kind === 'data') {camera.write(m.raw); continue;} // RTCP receiver reports
        if (!authed) {
          const uri = m.start.split(' ')[1] || '';
          if (!uri.startsWith(prefix + '/') && uri !== prefix) {return end('refused: wrong token');}
          authed = true;
        }
        toCamera(m);
      }
    });

    camera.on('data', (chunk) => {
      let msgs;
      try {msgs = fromCamera.push(chunk);} catch (e) {return end(e.message);}
      const out = [];
      for (const m of msgs) {
        if (m.kind === 'data') {out.push(m.raw); continue;}
        const cseq = header(m, 'cseq');
        const was = cseq !== undefined ? sent.get(cseq) : null;
        if (/^RTSP\/\d\.\d 401\b/.test(m.start) && was && was.tries < 3) {
          const ch = parseChallenge(header(m, 'www-authenticate'));
          // a new challenge (or a stale nonce): answer it and send the request again
          if (ch && (ch.scheme === 'digest' || ch.scheme === 'basic') && (was.tries === 1 || ch.stale === 'true' || ch.stale === 'TRUE')) {
            challenge = ch;
            toCamera(was.msg);
            continue;
          }
        }
        if (cseq !== undefined) {sent.delete(cseq);}
        out.push(build(m));
      }
      if (out.length) {sock.write(out.length === 1 ? out[0] : Buffer.concat(out));}
    });
  }

  return new Promise((resolve, reject) => {
    server.once('error', (e) => {close(); reject(e);});
    server.listen(0, '127.0.0.1', () => {
      listenPort = server.address().port;
      const p = String(path || '').replace(/^\/+/, '');
      resolve({ url: `rtsp://127.0.0.1:${listenPort}/${token}/${p}`, close });
    });
  });
}

module.exports = { openRelay, parseChallenge, authorization, Splitter };
