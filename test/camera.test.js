'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { OnvifSim } = require('./sim/onvif-sim');
const { parseProbeMatch, parseNotifications, motionOf, OnvifClient, MotionWatcher } = require('../lib/camera/onvif');
const { streamArgs, snapshotArgs, pickStream, rtspUrl, redact } = require('../lib/camera/stream');

const PROBE_MATCH = `<?xml version="1.0"?><SOAP-ENV:Envelope><SOAP-ENV:Body><wsdd:ProbeMatches><wsdd:ProbeMatch>
<wsa:EndpointReference><wsa:Address>uuid:00000000-0000-4000-8000-000000000000</wsa:Address></wsa:EndpointReference>
<wsdd:Types>tdn:NetworkVideoTransmitter</wsdd:Types>
<wsdd:Scopes>onvif://www.onvif.org/name/C200 onvif://www.onvif.org/hardware/C200 onvif://www.onvif.org/location/Somewhere</wsdd:Scopes>
<wsdd:XAddrs>http://192.168.1.50:2020/onvif/device_service</wsdd:XAddrs></wsdd:ProbeMatch></wsdd:ProbeMatches></SOAP-ENV:Body></SOAP-ENV:Envelope>`;

test('WS-Discovery answer → camera address, name and hardware', () => {
  const c = parseProbeMatch(PROBE_MATCH, '192.168.1.50');
  assert.deepStrictEqual({ ip: c.ip, port: c.port, path: c.path, name: c.name, hardware: c.hardware },
    { ip: '192.168.1.50', port: 2020, path: '/onvif/device_service', name: 'C200', hardware: 'C200' });
  assert.strictEqual(parseProbeMatch('<x/>', '1.2.3.4'), null);
});

test('motion notifications: Tapo cell motion and people topics, true/false', () => {
  const xml = `<tev:PullMessagesResponse>
    <wsnt:NotificationMessage><wsnt:Topic Dialect="x">tns1:RuleEngine/CellMotionDetector/Motion</wsnt:Topic><wsnt:Message>
      <tt:Message UtcTime="2026-12-16T10:00:00Z" PropertyOperation="Changed"><tt:Source><tt:SimpleItem Name="VideoSourceConfigurationToken" Value="vsconf"/></tt:Source>
      <tt:Data><tt:SimpleItem Name="IsMotion" Value="true"/></tt:Data></tt:Message></wsnt:Message></wsnt:NotificationMessage>
    <wsnt:NotificationMessage><wsnt:Topic Dialect="x">tns1:RuleEngine/PeopleDetector/People</wsnt:Topic><wsnt:Message>
      <tt:Message UtcTime="2026-12-16T10:00:05Z"><tt:Data><tt:SimpleItem Name="IsPeople" Value="false"/></tt:Data></tt:Message></wsnt:Message></wsnt:NotificationMessage>
    <wsnt:NotificationMessage><wsnt:Topic Dialect="x">tns1:Device/Trigger/Relay</wsnt:Topic><wsnt:Message>
      <tt:Message><tt:Data><tt:SimpleItem Name="LogicalState" Value="active"/></tt:Data></tt:Message></wsnt:Message></wsnt:NotificationMessage>
  </tev:PullMessagesResponse>`;
  const notes = parseNotifications(xml);
  assert.strictEqual(notes.length, 3);
  assert.strictEqual(notes[0].operation, 'Changed');
  assert.deepStrictEqual(notes.map(motionOf), [true, false, null]);
});

test('ffmpeg: video copied with SPS/PPS repeated, audio to AAC-ELD, both SRTP', () => {
  const session = { address: '10.0.0.9', videoPort: 50000, audioPort: 50002, videoSsrc: 11, audioSsrc: 22, videoSrtp: Buffer.alloc(30, 1), audioSrtp: Buffer.alloc(30, 2) };
  const a = streamArgs({ input: 'rtsp://x', session, video: { pt: 99, mtu: 1378 }, audio: { pt: 110, sample_rate: 16, max_bit_rate: 24 }, audioCodec: 'aac-eld' });
  const s = a.join(' ');
  assert.match(s, /-use_wallclock_as_timestamps 1/);
  assert.match(s, /-c:v copy -bsf:v dump_extra,setts=pts=max\(PTS\\,PREV_OUTPTS\+0\.001\/TB\)/);
  assert.doesNotMatch(s, /libx264|-c:v h264/);
  assert.match(s, /-c:a libfdk_aac -profile:a aac_eld/);
  assert.match(s, /srtp:\/\/10\.0\.0\.9:50000\?rtcpport=50000&pkt_size=1378/);
  assert.match(s, /srtp:\/\/10\.0\.0\.9:50002\?rtcpport=50002&pkt_size=188/);
  assert.match(s, /-ssrc 11 .*-ssrc 22/);
  const mute = streamArgs({ input: 'rtsp://x', session, video: { pt: 99 }, audio: { pt: 110 }, audioCodec: null }).join(' ');
  assert.doesNotMatch(mute, /-c:a/);
  assert.match(snapshotArgs('rtsp://x', 640).join(' '), /-frames:v 1 .*scale=640:-2/);
});

test('stream choice, RTSP address and password redaction', () => {
  assert.strictEqual(pickStream(1080), 'hd');
  assert.strictEqual(pickStream(720), 'hd');
  assert.strictEqual(pickStream(360), 'sd');
  assert.strictEqual(pickStream(360, 'hd'), 'hd');
  const cam = { ip: '192.168.1.50', username: 'cam user', password: 'p@ss/word' };
  assert.strictEqual(rtspUrl(cam, 'sd'), 'rtsp://cam%20user:p%40ss%2Fword@192.168.1.50:554/stream2');
  assert.strictEqual(redact(`failed ${rtspUrl(cam, 'hd')} and p@ss/word`, cam), 'failed rtsp://cam%20user:***@192.168.1.50:554/stream1 and ***');
});

test('ONVIF client: digest login, MAC, refused password is reported as such', async () => {
  const sim = await new OnvifSim({ username: 'cam', password: 'secret', mac: 'a8-6e-84-00-00-01' }).start();
  try {
    const good = new OnvifClient({ host: '127.0.0.1', port: sim.port, username: 'cam', password: 'secret' });
    await good.syncClock();
    assert.ok(Math.abs(good.clockOffset) < 5000);
    assert.strictEqual((await good.deviceInfo()).model, 'Tapo C200');
    assert.strictEqual(await good.mac(), 'A8:6E:84:00:00:01');
    const bad = new OnvifClient({ host: '127.0.0.1', port: sim.port, username: 'cam', password: 'wrong' });
    await assert.rejects(bad.deviceInfo(), (err) => err.code === 'AUTH');
  } finally {
    await sim.stop();
  }
});

test('motion watcher: subscription on its own port, motion on and off, resubscribes after a camera restart', async () => {
  const sim = await new OnvifSim({ username: 'cam', password: 'secret' }).start();
  const client = new OnvifClient({ host: '127.0.0.1', port: sim.port, username: 'cam', password: 'secret' });
  const w = new MotionWatcher(client);
  const seen = [];
  w.on('motion', (m) => seen.push(m));
  w.on('error', () => {});
  w.pullSeconds = 1;
  try {
    w.start();
    await sim.waitFor(() => sim.subscriptions > 0);
    sim.motion(true);
    await sim.waitFor(() => seen.length >= 1);
    sim.motion(false);
    await sim.waitFor(() => seen.length >= 2);
    assert.deepStrictEqual(seen, [true, false]);
    assert.notStrictEqual(sim.eventPort, sim.port);
    sim.dropSubscriptions(); // camera rebooted: old subscription gone
    await sim.waitFor(() => sim.subscriptions > 1, 10_000);
    sim.motion(true);
    await sim.waitFor(() => seen.length >= 3, 10_000);
    assert.strictEqual(seen[2], true);
  } finally {
    w.stop();
    await sim.stop();
  }
});
