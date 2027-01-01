'use strict';
// A garage door can hurt somebody, and its relay only "presses the button": a press too many stops or turns the door.
const test = require('node:test');
const assert = require('node:assert');
const { Home, NO_RESPONSE, hap, sent, wait } = require('./sim/home');

const { CurrentDoorState: Now, TargetDoorState: Goal } = hap.Characteristic;
const DOOR = { model: 'T110', category: 'subg.trigger.contact-sensor', nickname: 'Sensor', open: false };

async function garage(extra = {}) {
  const { TapoSim } = require('./sim/tapo-sim');
  const hub = await new TapoSim({ email: 'me@example.com', password: 'pw', kind: 'hub', model: 'H100', nickname: 'Hub', children: [DOOR] }).start();
  const relay = await new TapoSim({ email: 'me@example.com', password: 'pw', model: 'S110E', type: 'SMART.TAPOSWITCH', nickname: 'Garage', meter: false }).start();
  relay.state.is_pulse_mode = 1;
  const h = new Home({ _testTravelMs: 400, devices: [{ id: relay.state.device_id, garage: hub.children[0].device_id }], ...extra });
  for (const s of [hub, relay]) {
    h.find(s);
    await h.poll(s);
  }
  const presses = () => sent(relay, 'set_device_info').length;
  const door = async (open) => {
    hub.children[0].open = open;
    await h.poll(hub);
  };
  const tap = (open) => h.set('Garage', 'GarageDoorOpener', { TargetDoorState: open ? Goal.OPEN : Goal.CLOSED });
  return { h, hub, relay, presses, door, tap, now: () => h.get('Garage', 'GarageDoorOpener', 'CurrentDoorState') };
}

test('garage: the answer to a press gets lost: it is not pressed again, and not by the next tap either', async () => {
  const g = await garage();
  for (const headers of [true, false]) {
    g.relay.requests.length = 0;
    g.relay.pageHeaders = headers;
    g.relay.pages = 1; // it pressed, and answered with a web page
    assert.equal(await g.tap(true), NO_RESPONSE, 'nobody knows whether it pressed');
    assert.equal(g.presses(), 1);
    assert.equal(await g.tap(true), NO_RESPONSE, 'the door may be moving');
    assert.equal(await g.tap(false), 'ok', 'closed it is, as far as the sensor knows');
    assert.equal(g.presses(), 1);
    await wait(450);
  }
  assert.equal(await g.tap(true), 'ok', 'later it can be tried again');
  await g.h.close();
});

test('garage: a session the relay has dropped is opened again, and that is still one press', async () => {
  const g = await garage();
  g.relay.dropNext = true;
  assert.equal(await g.tap(true), 'ok');
  assert.equal(g.presses(), 1);
  await g.h.close();
});

test('garage: the sensor says "open" as soon as the door starts: a "close" right after it would stop it half way', async () => {
  const g = await garage();
  assert.equal(await g.tap(true), 'ok');
  await g.door(true);
  assert.equal(await g.tap(false), NO_RESPONSE, 'still on its way up');
  assert.equal(g.presses(), 1);
  await wait(450);
  assert.equal(await g.now(), Now.OPEN);
  assert.equal(await g.tap(false), 'ok');
  assert.equal(g.presses(), 2);
  assert.equal(await g.now(), Now.CLOSING);
  await g.door(false);
  assert.equal(await g.now(), Now.CLOSED);
  await g.h.close();
});

test('garage: every tap in every state', async () => {
  const g = await garage();
  for (const open of [true, false]) {
    await g.door(open);
    const before = g.presses();
    assert.equal(await g.tap(open), 'ok');
    assert.equal(g.presses(), before, 'there already');
  }
  g.hub.children[0].status = 'offline';
  await g.h.poll(g.hub);
  for (const open of [true, false]) {assert.equal(await g.tap(open), NO_RESPONSE);}
  assert.equal(await g.now(), NO_RESPONSE);
  g.hub.children[0].status = 'online';
  await g.h.poll(g.hub);
  await g.relay.stop();
  await g.h.poll(g.relay, 2);
  assert.equal(await g.now(), NO_RESPONSE);
  assert.equal(await g.tap(true), NO_RESPONSE);
  assert.equal(g.presses(), 0);
  await g.h.close();
});

test('garage: a restart while it moves, and a relay that forgets to say "pulse mode" once, keep the door in Home', async () => {
  const g = await garage();
  await g.tap(true);
  await g.door(true);
  let h = await g.h.restart();
  await h.poll(g.hub);
  await h.poll(g.relay);
  assert.equal(await h.get('Garage', 'GarageDoorOpener', 'CurrentDoorState'), Now.OPEN);
  delete g.relay.state.is_pulse_mode;
  h = await h.restart();
  await h.poll(g.hub);
  await h.poll(g.relay, 2);
  assert.deepEqual(h.removed, [], 'one odd answer must not cost the room and automations');
  assert.ok(h.accessory('Garage').getService(hap.Service.GarageDoorOpener));
  assert.equal(h.log(/Added/).length, 0, 'and no switch that would press the button without looking');
  await h.close();
});
