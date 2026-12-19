'use strict';
// The relay that keeps the camera password off ffmpeg's command line (lib/camera/rtsp-relay.js),
// against a fake camera that wants Digest auth on every request (as Tapo cameras do).
const test = require('node:test');
const assert = require('node:assert');
const net = require('node:net');
const crypto = require('node:crypto');
const { openRelay, parseChallenge, authorization, Splitter } = require('../lib/camera/rtsp-relay');

const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
const USER = 'cam-user';
const PASS = 'p@ss:w"rd';

/** A fake camera: 401 until a correct Digest answer, then plays; sends $-framed video after PLAY. */
function fakeCamera({ nonce = 'n1', staleOnce = false } = {}) {
  const seen = [];
  let stale = staleOnce;
  const server = net.createServer((sock) => {
    const split = new Splitter();
    sock.on('data', (chunk) => {
      for (const m of split.push(chunk)) {
        if (m.kind === 'data') {seen.push({ data: m.raw }); continue;}
        const [method, uri] = m.start.split(' ');
        const h = Object.fromEntries(m.headers.map(([k, v]) => [k.toLowerCase(), v]));
        seen.push({ method, uri, auth: h.authorization || null });
        const reply = (start, extra = [], body = '') => sock.write(
          [start, `CSeq: ${h.cseq}`, ...extra, `Content-Length: ${Buffer.byteLength(body)}`].join('\r\n') + '\r\n\r\n' + body);
        const ch = parseChallenge(h.authorization || '');
        const ok = ch && ch.scheme === 'digest' && ch.nonce === nonce && ch.uri === uri &&
          ch.response === md5(`${md5(`${USER}:cam:${PASS}`)}:${nonce}:${md5(`${method}:${uri}`)}`);
        if (!ok || stale) {
          if (ok && stale) {stale = false; nonce = 'n2';}
          reply('RTSP/1.0 401 Unauthorized', [`WWW-Authenticate: Digest realm="cam", nonce="${nonce}"${ok ? ', stale=TRUE' : ''}`]);
          continue;
        }
        if (method === 'DESCRIBE') {reply('RTSP/1.0 200 OK', ['Content-Type: application/sdp', `Content-Base: ${uri}/`], 'v=0\r\nm=video 0 RTP/AVP 96\r\n');}
        else if (method === 'PLAY') {
          reply('RTSP/1.0 200 OK', ['Session: 7']);
          const pkt = Buffer.alloc(4 + 1000, 7); pkt[0] = 0x24; pkt[1] = 0; pkt.writeUInt16BE(1000, 2);
          sock.write(Buffer.concat([pkt, pkt.subarray(0, 500)])); // one whole frame + half of the next
          setTimeout(() => sock.write(pkt.subarray(500)), 20);
        } else {reply('RTSP/1.0 200 OK', ['Session: 7']);}
      }
    });
  });
  return new Promise((res) => server.listen(0, '127.0.0.1', () => res({ server, port: server.address().port, seen })));
}

/** A minimal ffmpeg stand-in: sends requests one after the other, collects answers and video. */
function client(url) {
  const u = new URL(url);
  const sock = net.connect({ host: u.hostname, port: Number(u.port) });
  const split = new Splitter();
  const waiting = [];
  let video = 0;
  sock.on('data', (c) => {
    for (const m of split.push(c)) {
      if (m.kind === 'data') {video += m.raw.length; continue;}
      waiting.shift()?.(m);
    }
  });
  let cseq = 0;
  const send = (method, uri, extra = []) => new Promise((res) => {
    waiting.push(res);
    sock.write([`${method} ${uri} RTSP/1.0`, `CSeq: ${++cseq}`, ...extra].join('\r\n') + '\r\n\r\n');
  });
  return { sock, send, video: () => video, ended: new Promise((r) => sock.on('close', r)) };
}

test('relay: url has no password; Digest login is done by the relay; video passes through', async () => {
  const cam = await fakeCamera();
  const relay = await openRelay({ host: '127.0.0.1', port: cam.port, path: 'stream1', username: USER, password: PASS });
  assert.match(relay.url, /^rtsp:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}\/stream1$/);
  assert.ok(!relay.url.includes(PASS) && !relay.url.includes(USER));
  const c = client(relay.url);
  const o = await c.send('OPTIONS', relay.url);
  assert.match(o.start, / 200 /);
  const d = await c.send('DESCRIBE', relay.url, ['Accept: application/sdp']);
  assert.match(d.start, / 200 /);
  assert.match(d.body.toString(), /m=video/);
  const base = d.headers.find(([k]) => k === 'Content-Base')[1];
  assert.ok(base.startsWith(`rtsp://127.0.0.1:${cam.port}/stream1`), 'the camera sees its own address');
  assert.match((await c.send('SETUP', base + 'trackID=1', ['Transport: RTP/AVP/TCP;unicast;interleaved=0-1'])).start, / 200 /);
  assert.match((await c.send('PLAY', base, ['Session: 7'])).start, / 200 /);
  // a receiver report from ffmpeg ($-framed) reaches the camera untouched
  c.sock.write(Buffer.from([0x24, 1, 0, 2, 9, 9]));
  await new Promise((r) => setTimeout(r, 80)); // (the fake sends its second frame in two parts)
  assert.strictEqual(c.video(), 2 * 1004, 'both video frames, the split one too');
  assert.match((await c.send('GET_PARAMETER', base, ['Session: 7'])).start, / 200 /, 'keep-alive is logged in too');
  const reqs = cam.seen.filter((x) => x.method);
  assert.ok(reqs.every((x) => !x.uri.includes('127.0.0.1:' + new URL(relay.url).port)), 'no relay address reaches the camera');
  assert.ok(cam.seen.some((x) => x.data && x.data.length === 6));
  relay.close();
  await c.ended;
  cam.server.close();
});

test('relay: one connection only, and it must carry the token', async () => {
  const cam = await fakeCamera();
  const relay = await openRelay({ host: '127.0.0.1', port: cam.port, path: 'stream1', username: USER, password: PASS });
  const wrong = client(relay.url.replace(/\/[0-9a-f]{32}\//, '/' + '0'.repeat(32) + '/'));
  wrong.send('OPTIONS', relay.url.replace(/\/[0-9a-f]{32}\//, '/' + '0'.repeat(32) + '/'));
  await wrong.ended; // refused
  const second = net.connect(Number(new URL(relay.url).port), '127.0.0.1');
  const refused = await new Promise((r) => {second.on('error', () => r(true)); second.on('close', () => r(true)); second.on('connect', () => {});});
  assert.ok(refused, 'the relay stopped listening after its one connection');
  assert.strictEqual(cam.seen.filter((x) => x.method).length, 0, 'nothing reached the camera');
  relay.close();
  cam.server.close();
});

test('relay: a stale nonce is answered again; nobody connecting closes it', async () => {
  const cam = await fakeCamera({ staleOnce: true });
  const relay = await openRelay({ host: '127.0.0.1', port: cam.port, path: 'stream2', username: USER, password: PASS });
  const c = client(relay.url);
  assert.match((await c.send('OPTIONS', relay.url)).start, / 200 /);
  assert.match((await c.send('DESCRIBE', relay.url)).start, / 200 /);
  relay.close();
  cam.server.close();
  const idle = await openRelay({ host: '127.0.0.1', port: 9, path: 's', username: 'u', password: 'p', acceptMs: 50 });
  await new Promise((r) => setTimeout(r, 120));
  const late = net.connect(Number(new URL(idle.url).port), '127.0.0.1');
  assert.ok(await new Promise((r) => {late.on('error', () => r(true)); late.on('connect', () => r(false));}));
});

test('relay: Digest with qop=auth and Basic', () => {
  const ch = parseChallenge('Digest realm="r", nonce="abc", qop="auth,auth-int", opaque="o"');
  const a = authorization(ch, { username: 'u', password: 'p', method: 'DESCRIBE', uri: 'rtsp://h/s', cnonce: 'c' });
  const ha1 = md5('u:r:p');
  const ha2 = md5('DESCRIBE:rtsp://h/s');
  assert.ok(a.includes(`response="${md5(`${ha1}:abc:00000001:c:auth:${ha2}`)}"`));
  assert.ok(a.includes('nc=00000001') && a.includes('opaque="o"'));
  assert.strictEqual(authorization(parseChallenge('Basic realm="x"'), { username: 'u', password: 'p', method: 'X', uri: 'y' }), 'Basic dTpw');
  assert.strictEqual(authorization(parseChallenge('Digest realm="x", nonce="n", algorithm=SHA-256'), { username: 'u', password: 'p', method: 'X', uri: 'y' }), null);
});
