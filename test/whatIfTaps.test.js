'use strict';
// Every accessory type, every tap, at an odd moment: a tap for what Home shows already, two at once, a device that is away,
// that refuses, or whose answer gets lost. Afterwards the device must be what was asked, and Home must show what the device is.
const test = require('node:test');
const assert = require('node:assert');
const { Home, NO_RESPONSE, hap, sent, wait } = require('./sim/home');

const { Characteristic: C } = hap;
const child = (model, category, more) => ({ kind: 'hub', model: 'H100', nickname: 'Hub', children: [{ model, category, nickname: 'It', ...more }] });
const VALVE = { current_temp: 19, target_temp: 21, min_control_temp: 5, max_control_temp: 30, frost_protection_on: false, trv_states: [], child_protection: false, default_boost_time: 1800 };
const at = (sim) => sim.children[0];
const relay = (sim) => sim.relays[0];

/** name → { sim, service, on, off: characteristics, is(sim): on or off?, turn(sim, on): somebody else did it, settings } */
const TYPES = {
  plug: { sim: { model: 'P100', nickname: 'It', meter: false }, service: 'Outlet', is: (s) => s.state.device_on, turn: (s, v) => {s.state.device_on = v;} },
  lamp: { sim: { kind: 'bulb', nickname: 'It' }, service: 'Lightbulb', is: (s) => s.state.device_on, turn: (s, v) => {s.state.device_on = v;} },
  relay: { sim: { model: 'S112', type: 'SMART.TAPOSWITCH', nickname: 'Box', relays: [{ category: 'switch.sub-switch', nickname: 'It' }, { category: 'switch.sub-switch', nickname: 'Other' }] }, service: 'Switch', is: (s) => relay(s).device_on, turn: (s, v) => {relay(s).device_on = v;} },
  socket: { sim: { model: 'P300', nickname: 'Box', relays: [{ category: 'plug.powerstrip.sub-plug', nickname: 'It' }] }, service: 'Outlet', is: (s) => relay(s).device_on, turn: (s, v) => {relay(s).device_on = v;} },
  fan: { sim: { model: 'KS240', type: 'SMART.KASASWITCH', nickname: 'Box', relays: [{ category: 'kasa.switch.outlet.sub-fan', nickname: 'It', fan_speed_level: 2 }] }, service: 'Fanv2', on: { Active: 1 }, off: { Active: 0 }, is: (s) => relay(s).device_on, turn: (s, v) => {relay(s).device_on = v;} },
  'battery switch': { sim: child('S210', 'subg.plugswitch.switch', { device_on: false }), service: 'Switch', is: (s) => at(s).device_on, turn: (s, v) => {at(s).device_on = v;} },
  valve: { sim: child('KE100', 'subg.trv', VALVE), service: 'Thermostat', on: { TargetHeatingCoolingState: 1 }, off: { TargetHeatingCoolingState: 0 }, is: (s) => !at(s).frost_protection_on, turn: (s, v) => {at(s).frost_protection_on = !v;} },
  vacuum: { sim: { model: 'RV30', type: 'SMART.TAPOROBOVAC', nickname: 'It', vac: { status: 6, battery: 80 } }, service: 'Switch', is: (s) => s.vac.status === 1, turn: (s, v) => {s.vac.status = v ? 1 : 6;} },
  siren: { sim: { kind: 'hub', model: 'H100', nickname: 'It' }, name: 'It Alarm', settings: { alarm: true }, service: 'Switch', is: (s) => s.state.in_alarm, turn: (s, v) => {s.state.in_alarm = v;} },
};

async function make(t) {
  const { TapoSim } = require('./sim/tapo-sim');
  const sim = await new TapoSim({ email: 'me@example.com', password: 'pw', ...t.sim }).start();
  const h = new Home({ devices: [{ id: sim.state.device_id, ...t.settings }] });
  h.find(sim);
  await h.poll(sim);
  const name = t.name || 'It';
  const on = t.on || { On: true }, off = t.off || { On: false };
  return {
    h, sim, tap: (v) => h.set(name, t.service, v ? on : off),
    shows: async () => {
      const v = await h.get(name, t.service, Object.keys(on)[0]);
      return v === NO_RESPONSE ? v : Boolean(v);
    },
  };
}

for (const [name, t] of Object.entries(TYPES)) {
  test(`${name}: a tap for what Home shows already still does it, when somebody changed the device meanwhile`, async () => {
    const x = await make(t);
    for (const v of [true, false, true]) {
      t.turn(x.sim, v);
      await x.h.poll(x.sim);
      assert.equal(await x.shows(), v);
      t.turn(x.sim, !v); // in the Tapo app; Home doesn't know yet
      assert.equal(await x.tap(v), 'ok');
      assert.equal(t.is(x.sim), v, `${v ? 'on' : 'off'} was asked`);
    }
    await x.h.close();
  });

  test(`${name}: two taps at once, the last one counts; nothing changes by reading`, async () => {
    const x = await make(t);
    for (const order of [[true, false], [false, true], [true, false, true]]) {
      const answers = order.map((v, i) => wait(i * 60).then(() => x.tap(v))); // further apart than what is merged
      assert.deepEqual(await Promise.all(answers), order.map(() => 'ok'));
      assert.equal(t.is(x.sim), order.at(-1), order.join());
      assert.equal(await x.shows(), order.at(-1));
      await x.h.poll(x.sim, 2);
      assert.deepEqual([t.is(x.sim), await x.shows()], [order.at(-1), order.at(-1)]);
    }
    await x.h.close();
  });

  test(`${name}: away: taps are refused, whatever Home shows, and nothing is done later`, async () => {
    const x = await make(t);
    const was = t.is(x.sim);
    await x.sim.stop();
    for (const after of [0, 3]) { // at once, and when it is known to be away
      if (after) {await x.h.poll(x.sim, after);}
      for (const v of [true, false]) {
        assert.equal(await x.tap(v), NO_RESPONSE, `${v}, ${after ? 'known to be away' : 'just gone'}`);
      }
    }
    assert.equal(await x.shows(), NO_RESPONSE);
    await x.sim.start(x.sim.port);
    await x.h.poll(x.sim, 2);
    assert.deepEqual([t.is(x.sim), await x.shows()], [was, was]);
    await x.h.close();
  });

  test(`${name}: refused by the device: Home hears it and shows what the device is`, async () => {
    const x = await make(t);
    const { answer } = x.sim;
    x.sim.answer = (r) => (/"(set|play|stop)/.test(JSON.stringify(r)) ? { error_code: -1008 } : answer.call(x.sim, r));
    const was = t.is(x.sim);
    const r = await x.tap(!was);
    await wait(150);
    await x.h.poll(x.sim);
    assert.equal(r, NO_RESPONSE);
    assert.deepEqual([t.is(x.sim), await x.shows()], [was, was]);
    await x.h.close();
  });

  test(`${name}: restarted, before and after its first answer`, async () => {
    const x = await make(t);
    t.turn(x.sim, true);
    await x.h.poll(x.sim);
    const h = await x.h.restart();
    const name2 = t.name || 'It';
    assert.equal(await h.set(name2, t.service, t.off || { On: false }), NO_RESPONSE, 'nobody has talked to it yet');
    assert.equal(t.is(x.sim), true);
    await h.poll(x.sim);
    assert.equal(Boolean(await h.get(name2, t.service, Object.keys(t.on || { On: 1 })[0])), true);
    assert.equal(await h.set(name2, t.service, t.off || { On: false }), 'ok');
    assert.equal(t.is(x.sim), false);
    assert.deepEqual([h.removed, h.log(/Added/)], [[], []]);
    await h.close();
  });
}

test('lamp: brightness 0 is off, not the lowest light; also from a scene', async () => {
  const x = await make(TYPES.lamp);
  await x.tap(true);
  assert.equal(await x.h.set('It', 'Lightbulb', { Brightness: 0 }), 'ok');
  assert.equal(x.sim.state.device_on, false);
  assert.equal(x.sim.state.brightness, 50, 'and it keeps its brightness for the next time');
  await x.h.set('It', 'Lightbulb', { On: false, Brightness: 30 });
  assert.equal(x.sim.state.device_on, false);
  await x.h.close();
});

test('valve: a temperature for a valve that is off is kept for later; it does not start to heat', async () => {
  const x = await make(TYPES.valve);
  await x.tap(false);
  assert.equal(await x.h.set('It', 'Thermostat', { TargetTemperature: 23 }), 'ok');
  assert.equal(at(x.sim).frost_protection_on, true, 'still off');
  await x.h.poll(x.sim);
  assert.equal(await x.h.get('It', 'Thermostat', 'TargetTemperature'), 23);
  await x.tap(true);
  assert.deepEqual([at(x.sim).frost_protection_on, at(x.sim).target_temp], [false, 23]);
  // a scene "off, 18 °C" and then "heat"
  await x.h.set('It', 'Thermostat', { TargetHeatingCoolingState: 0, TargetTemperature: 18 });
  assert.equal(at(x.sim).frost_protection_on, true);
  await x.tap(true);
  assert.deepEqual([at(x.sim).frost_protection_on, at(x.sim).target_temp], [false, 18]);
  await x.h.close();
});

test('modes of a lamp: switching one off that isn\'t on sends nothing, or the lamp would change', async () => {
  const { TapoSim } = require('./sim/tapo-sim');
  const me = { email: 'me@example.com', password: 'pw' };
  const lamp = await new TapoSim({ ...me, kind: 'bulb', nickname: 'Lamp', settings: { rules: [{ id: 'L1', scene_name: '' }, { id: 'L2', scene_name: '' }] } }).start();
  lamp.state.dynamic_light_effect_enable = false;
  const strip = await new TapoSim({ ...me, kind: 'bulb', model: 'L900', nickname: 'Strip', settings: { strip: { id: 'x', name: 'Sunset', enable: 0 } } }).start();
  strip.state.lighting_effect = { enable: 0 };
  const h = new Home({ devices: [{ id: lamp.state.device_id, effects: ['L1', 'L2'] }, { id: strip.state.device_id, effects: ['effect'] }] });
  for (const s of [lamp, strip]) {
    h.find(s);
    await h.poll(s);
  }
  assert.equal(await h.set('Lamp', 'Switch', { On: false }, 'set:L1'), 'ok');
  assert.equal(await h.set('Strip', 'Switch', { On: false }, 'set:effect'), 'ok');
  assert.equal(sent(lamp, 'set_dynamic_light_effect_rule_enable').length, 0);
  assert.equal(sent(strip, 'set_lighting_effect').length, 0);
  // started in the Tapo app a moment ago: Home still says "off", and "off" is what was asked
  Object.assign(lamp.state, { dynamic_light_effect_enable: true, dynamic_light_effect_id: 'L2' });
  strip.settings.strip.enable = 1;
  assert.equal(await h.set('Lamp', 'Switch', { On: false }, 'set:L2'), 'ok');
  assert.equal(await h.set('Strip', 'Switch', { On: false }, 'set:effect'), 'ok');
  assert.equal(lamp.state.dynamic_light_effect_enable, false);
  assert.equal(strip.settings.strip.enable, 0);
  await h.close();
});

test('one-shot commands (infrared, chime, empty the bin) are never sent twice when an answer gets lost', async () => {
  const { TapoSim } = require('./sim/tapo-sim');
  const me = { email: 'me@example.com', password: 'pw' };
  const hub = await new TapoSim({ ...me, kind: 'hub', model: 'H110', nickname: 'Hub', children: [{ model: 'TV', category: 'ir.remote', type: 'SMART.TAPOREMOTE', nickname: 'TV', key_list: [{ id: 1, name: 'POWER' }] }] }).start();
  const chime = await new TapoSim({ ...me, model: 'D100C', type: 'SMART.TAPOCHIME', nickname: 'Chime', chime: true }).start();
  const vac = await new TapoSim({ ...me, model: 'RV30', type: 'SMART.TAPOROBOVAC', nickname: 'Vac', vac: { status: 6, battery: 80 } }).start();
  const h = new Home({ devices: [{ id: hub.children[0].device_id, keys: ['POWER'] }, { id: vac.state.device_id, emptyBin: true }] });
  for (const s of [hub, chime, vac]) {
    h.find(s);
    await h.poll(s);
  }
  hub.pages = 1;
  await h.set('TV', 'Switch', { On: true });
  assert.deepEqual(hub.keysSent, ['POWER'], 'a second "power" would switch the TV off again');
  const { answer } = chime;
  chime.answer = (r) => {
    if (r.method === 'play_alarm') {chime.pages = 1;}
    return answer.call(chime, r);
  };
  await h.set('Chime', 'Switch', { On: true });
  assert.equal(chime.rings.length, 1);
  vac.pages = 1;
  await h.set('Vac', 'Switch', { On: true }, 'set:bin');
  assert.equal(sent(vac, 'setSwitchDustCollection').length, 1);
  await h.close();
});

test('a hub\'s list that was asked before a tap does not undo it in Home', async () => {
  for (const name of ['battery switch', 'valve', 'relay', 'vacuum']) {
    const t = TYPES[name];
    const x = await make(t);
    const was = t.is(x.sim);
    const dev = x.h.sims.get(x.sim);
    const held = [];
    const method = name === 'vacuum' ? 'getBatteryInfo' : null;
    if (method) { // the second request of a reading: a tap fits in between
      const { request } = dev;
      dev.request = async function r(...a) {
        if (a[0] === method && !held.length) {held.push(await x.tap(!was));}
        return request.apply(this, a);
      };
    } else {
      const { getChildren } = dev;
      dev.getChildren = async function r() {
        const list = await getChildren.call(this);
        if (!held.length) {held.push(await x.tap(!was));}
        return list;
      };
    }
    await x.h.poll(x.sim);
    assert.deepEqual(held, ['ok'], name);
    assert.equal(t.is(x.sim), !was, name);
    assert.equal(await x.shows(), !was, `${name}: no jumping back`);
    await x.h.close();
  }
});

test('S112 as a shutter: taps, stop, and one that Home has never seen move', async () => {
  const motor = { category: 'switch.sub-motor', nickname: 'It', current_pos: 40, target_pos: 40, real: 40 };
  const x = await make({ sim: { model: 'S112', type: 'SMART.TAPOSWITCH', nickname: 'Box', relays: [motor] }, service: 'WindowCovering', on: { TargetPosition: 100 }, off: { TargetPosition: 0 } });
  assert.equal(await x.h.get('It', 'WindowCovering', 'CurrentPosition'), 40);
  assert.equal(await x.h.set('It', 'WindowCovering', { TargetPosition: 40 }), 'ok');
  assert.equal(relay(x.sim).current_pos, 40);
  const all = await Promise.all([x.tap(true), wait(50).then(() => x.tap(false)), wait(100).then(() => x.h.set('It', 'WindowCovering', { HoldPosition: true }))]);
  assert.deepEqual(all, ['ok', 'ok', 'ok']);
  assert.equal(relay(x.sim).motor_status, 'pause', 'stop came last');
  await x.sim.stop();
  await x.h.poll(x.sim, 2);
  assert.equal(await x.tap(true), NO_RESPONSE);
  assert.equal(await x.h.get('It', 'WindowCovering', 'CurrentPosition'), NO_RESPONSE);
  await x.h.close();
  assert.ok(C.TargetPosition);
});
