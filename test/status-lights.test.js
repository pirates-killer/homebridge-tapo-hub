'use strict';
const test = require('node:test');
const assert = require('node:assert');
const hap = require('@homebridge/hap-nodejs');
const { StatusLights } = require('../accessories/status-lights');

const { Service, Characteristic } = hap;

function home(cached = new Map()) {
  const log = [];
  const say = (m) => log.push(m);
  const p = {
    api: { hap }, log: { info: say, warn: say, debug() {} }, cached,
    uuid: (id) => hap.uuid.generate(id), label: (d) => d.id,
    accessoryFor(id, name) {
      const uuid = this.uuid(id);
      if (!cached.has(uuid)) {cached.set(uuid, Object.assign(new hap.Accessory(name, uuid), { context: {} }));}
      return cached.get(uuid);
    },
    unregister: (uuid) => cached.delete(uuid),
  };
  const all = new StatusLights(p);
  const on = () => [...cached.values()][0].getService(Service.Switch).getCharacteristic(Characteristic.On);
  return { p, all, log, cached, read: () => on().handleGetRequest(), write: (v) => on().handleSetRequest(v) };
}

const light = (led) => {
  const l = { led, sets: 0, read: async () => {if (l.dead) {throw new Error('away');} return { led: l.led };}, set: async (_, on) => {if (l.dead) {throw new Error('away');} l.led = on; l.sets++;} };
  return l;
};

test('status lights: one tile, on when any light is on, and only once a device has answered', async () => {
  const h = home();
  const [a, b] = [light(false), light(true)];
  const [ma, mb] = [h.all.add({ id: 'a' }, a), h.all.add({ id: 'b' }, b)];
  assert.equal(h.cached.size, 0);
  await ma.refresh();
  assert.equal(await h.read(), false);
  await mb.refresh();
  assert.equal(h.cached.size, 1);
  assert.equal(await h.read(), true);
  await h.write(false);
  assert.deepEqual([a.led, b.led, await h.read()], [false, false, false]);
  b.led = true; // changed in the Tapo app: seen at the next look, not at every poll
  await mb.refresh();
  assert.equal(await h.read(), false);
  await mb.refresh({}, Date.now() + 31_000);
  assert.equal(await h.read(), true);
});

test('status lights: a device that is away does not hold up the others', async () => {
  const h = home();
  const [a, b] = [light(true), light(true)];
  const [ma, mb] = [h.all.add({ id: 'a' }, a), h.all.add({ id: 'b' }, b)];
  await ma.refresh();
  await mb.refresh();
  b.dead = true; // not noticed yet
  await h.write(false);
  assert.equal(a.led, false);
  assert.match(h.log.join('\n'), /could not switch off: b \(away\)/);
  mb.setReachable(false);
  assert.equal(await h.read(), false, 'only what is there counts');
  await h.write(true);
  assert.deepEqual([a.led, a.sets], [true, 2]);
  ma.setReachable(false);
  await assert.rejects(h.read(), 'nobody there: No Response');
  await assert.rejects(h.write(false));
  b.dead = false;
  b.led = false;
  mb.setReachable(true);
  await mb.refresh();
  assert.equal(await h.read(), false, 'back: looked at right away');
});

test('status lights: the tile stays over a restart, and goes when nothing is ticked', async () => {
  const h = home();
  await h.all.add({ id: 'a' }, light(true)).refresh();
  const again = home(h.cached);
  again.all.start(true);
  assert.equal(again.cached.size, 1);
  await assert.rejects(again.read(), 'no answer yet');
  await again.all.add({ id: 'a' }, light(true)).refresh();
  assert.equal(await again.read(), true);
  assert.equal(again.cached.size, 1);
  const off = home(h.cached);
  off.all.start(false);
  assert.equal(off.cached.size, 0);
  home().all.start(true);
});

test('status lights: switched while it is being read: what was asked for stays', async () => {
  const h = home();
  const a = light(true);
  const m = h.all.add({ id: 'a' }, a);
  await m.refresh();
  let answer;
  a.read = () => new Promise((r) => {answer = r;});
  const reading = m.refresh({}, Date.now() + 31_000);
  await h.write(false);
  answer({ led: true });
  await reading;
  assert.equal(await h.read(), false);
});
