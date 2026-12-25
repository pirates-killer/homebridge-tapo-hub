'use strict';
// Things that went wrong, played again.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EnergyStore } = require('../lib/matter/energy');
const { HubWatcher } = require('../lib/hubwatch');
const { CameraRecorder } = require('../lib/camera/recorder');

const quiet = { debug() {}, info() {}, warn() {}, error() {} };
const code = (c, message = 'x') => Object.assign(new Error(message), { code: c });

test('energy totals are written while running: a power cut costs minutes, not everything since the start', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'energy-')), 'energy.json');
  const store = new EnergyStore(file);
  const c = store.counter('plug');
  c.update({ todayWh: 100, monthWh: 100 });
  store.save();
  c.update({ todayWh: 900, monthWh: 900 });
  store.save();
  assert.equal(new EnergyStore(file).counter('plug').totalWh, 900);
  fs.rmSync(file);
  store.save();
  assert.ok(!fs.existsSync(file), 'nothing new: nothing written (SD cards)');
});

test('hub: a button that was taken off it does not silence the buttons after it', async () => {
  const asked = { gone: 0, second: 0 };
  let id = 1;
  const w = new HubWatcher({ triggerLogs: async (child) => {
    asked[child]++;
    if (child === 'gone') {throw code(-1301);}
    return [{ id: id++, event: 'singleClick' }];
  } });
  const got = [];
  w.on('event', (e) => got.push(e.childId));
  w.on('offline', () => assert.fail('the hub is there'));
  w.on('error', () => assert.fail('not a problem of the hub'));
  w.watch('gone', 'button');
  w.watch('second', 'button');
  for (let i = 0; i < 5; i++) {await w.pollOnce(null);}
  assert.deepEqual(asked, { gone: 1, second: 5 });
  assert.equal(got.length, 4);
});

test('recording: ffmpeg that can\'t be started ends that recording, not the bridge', async () => {
  const source = { hold: () => () => {}, consume: () => () => {} };
  const r = new CameraRecorder({ hap: { Characteristic: {} }, streamer: { log: quiet, events() {}, cam: { name: 'c' }, ffmpeg: { path: '/nonexistent/ffmpeg' }, settings: { audio: false }, source: () => source, pick: () => 'hd', redact: (x) => x } });
  r.config = { prebufferLength: 4000, videoCodec: { resolution: [1920, 1080] } };
  await assert.rejects((async () => {for await (const pkt of r.handleRecordingStreamRequest(1)) {assert.fail(pkt);}})(), /ffmpeg could not start/);
});
