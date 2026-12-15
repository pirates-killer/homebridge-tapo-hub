'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { stepDegrees, normSerial, FastLane } = require('../lib/matter/fastlane');
const { RotationArbiter } = require('../lib/matter/arbiter');
const { esmEntry, pickImport, packageDir, findHomebridgeDir, loadMatter } = require('../lib/matter/load');
const { TapoHubPlatform } = require('../platform');

test('fast lane: Level Control step → signed degrees; serials normalised', () => {
  assert.equal(stepDegrees({ stepMode: 0, stepSize: 30 }), 30);
  assert.equal(stepDegrees({ stepMode: 1, stepSize: 90 }), -90);
  assert.equal(stepDegrees({}), 0);
  assert.equal(normSerial('a1-b2-c3-d4-e5-f6'), 'A1B2C3D4E5F6');
  assert.equal(normSerial('A1B2C3D4E5F6'), 'A1B2C3D4E5F6');
  assert.equal(normSerial(undefined), '');
});

test('arbiter: trigger-log turns are skipped while Matter delivers, used again when it is silent', () => {
  let now = 1000;
  const a = new RotationArbiter({ windowMs: 8000, now: () => now });
  assert.equal(a.useLogTurn('btn'), true); // never heard from Matter
  a.matterTurn('btn');
  now += 2500;
  assert.equal(a.useLogTurn('btn'), false); // the log's late copy of that turn
  assert.equal(a.useLogTurn('other'), true);
  now += 8000;
  assert.equal(a.useLogTurn('btn'), true); // Matter silent: fall back
});

test('loader: ESM entry from an exports map (exact, pattern, conditions)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapohub-exports-'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'x',
    exports: {
      '.': { import: { types: './a.d.ts', default: './dist/esm/index.js' }, require: './dist/cjs/index.js' },
      './devices/*': { import: { default: './dist/esm/devices/*.js' }, require: { default: './dist/cjs/devices/*.js' } },
      './platform': { node: { import: { default: './dist/esm/platform/node.js' } }, default: { import: './dist/esm/platform/default.js' } },
    },
  }));
  assert.equal(esmEntry(dir), path.join(dir, 'dist/esm/index.js'));
  assert.equal(esmEntry(dir, 'devices/dimmable-light'), path.join(dir, 'dist/esm/devices/dimmable-light.js'));
  assert.equal(esmEntry(dir, 'platform'), path.join(dir, 'dist/esm/platform/node.js'));
  assert.throws(() => esmEntry(dir, 'nope'), /does not export/);
  assert.equal(pickImport({ require: './c.js' }), null);
});

test('loader: finds the homebridge package from the running script', () => {
  const hb = packageDir(path.join(__dirname, '..'), 'homebridge');
  assert.ok(hb);
  assert.equal(findHomebridgeDir({ argv: ['node', path.join(hb, 'bin', 'homebridge.js')] }), hb);
  assert.equal(findHomebridgeDir({ argv: [] }), hb); // dev fallback
});

function fakePlatform() {
  const seen = [];
  const handler = { serial: 'A1B2C3D4E5F6', onEvent: (ev) => seen.push(ev) };
  const p = Object.create(TapoHubPlatform.prototype);
  Object.assign(p, {
    log: { debug: () => {}, info: () => {}, warn: () => {} },
    handlers: new Map([['child1', handler]]),
    childBySerial: new Map([['A1B2C3D4E5F6', 'child1']]),
    arbiter: new RotationArbiter({ windowMs: 8000 }),
    fastLane: { isBound: () => true },
  });
  return { p, seen };
}

test('platform: Matter turns go to the button, the trigger log copy is dropped, presses stay on the log', () => {
  const { p, seen } = fakePlatform();
  p.onFastLaneEvent({ serial: 'A1B2C3D4E5F6', type: 'rotate', degrees: 30 });
  p.onFastLaneEvent({ serial: 'A1B2C3D4E5F6', type: 'toggle' }); // ignored: presses come from the log
  p.onFastLaneEvent({ serial: 'FFFFFFFFFFFF', type: 'rotate', degrees: 30 }); // unknown button
  p.onHubEvent({ childId: 'child1', type: 'rotate', degrees: 30 }); // late copy
  p.onHubEvent({ childId: 'child1', type: 'single' });
  assert.deepEqual(seen.map((e) => `${e.type}${e.degrees ? ` ${e.degrees}` : ''}${e.source ? ` ${e.source}` : ''}`), ['rotate 30 matter', 'single']);
});

test('platform: without a fast lane every trigger-log event is used', () => {
  const { p, seen } = fakePlatform();
  p.fastLane = null;
  p.onHubEvent({ childId: 'child1', type: 'rotate', degrees: -60 });
  assert.equal(seen.length, 1);
});

test('fast lane starts on the dev Homebridge matter.js and waits for a pairing code', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapohub-matter-'));
  const msgs = [];
  const lane = new FastLane({
    storageDir: dir, port: 20000 + Math.floor(Math.random() * 20000),
    log: { info: (m) => msgs.push(m), warn: (m) => msgs.push(m), debug: () => {} },
    loader: () => loadMatter({ homebridgeDir: findHomebridgeDir({ argv: [] }) }),
  });
  await lane.start();
  assert.equal(lane.status.state, 'unpaired');
  assert.match(msgs.join('\n'), /not paired/);
  await lane.stop();
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'fastlane.json'), 'utf8')).status.state, 'stopped');
});
