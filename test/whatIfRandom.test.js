'use strict';
// Random stories: taps, scenes, somebody else with the Tapo app, devices that lose their session, their answer or their
// power, and restarts of Homebridge. Whatever happened: "ok" means it was done, and in the end Home shows what the device is.
// WHAT_IF_SEED=5000 WHAT_IF_RUNS=300 tries others. A failure names its seed and tells the story.
const test = require('node:test');
const assert = require('node:assert');
const { Home, ME, NO_RESPONSE, sent, wait } = require('./sim/home');
const { TapoSim } = require('./sim/tapo-sim');

const SEED = Number(process.env.WHAT_IF_SEED) || 1;
const RUNS = Number(process.env.WHAT_IF_RUNS) || 40;

/** Same seed, same story (mulberry32). */
function dice(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  return { chance: (p) => next() < p, pick: (list) => list[Math.floor(next() * list.length)] };
}

const plain = (service, state) => ({ service, state, values: (d) => ({ On: d.chance(0.5) }) });
const first = (s) => s.relays[0];
const kid = (s) => s.children[0];
/** What each device is, in Home's words: { characteristic: value }. */
const DEVICES = {
  plug: { sim: { model: 'P100', nickname: 'It', meter: false }, ...plain('Outlet', (s) => ({ On: s.state.device_on })), turn: (s, d) => {s.state.device_on = d.chance(0.5);} },
  lamp: {
    sim: { kind: 'bulb', nickname: 'It' }, service: 'Lightbulb',
    values: (d) => d.pick([{ On: true }, { On: false }, { On: true, Brightness: d.pick([1, 30, 100]) }, { On: false, Brightness: 20 }, { Brightness: 0 }, { On: true, ColorTemperature: d.pick([200, 300]) }]),
    state: (s) => ({ On: s.state.device_on, Brightness: s.state.brightness }),
    turn: (s, d) => {Object.assign(s.state, { device_on: d.chance(0.5), brightness: d.pick([10, 50, 90]) });},
  },
  relay: { sim: { model: 'S112', type: 'SMART.TAPOSWITCH', nickname: 'Box', relays: [{ category: 'switch.sub-switch', nickname: 'It' }, { category: 'switch.sub-switch', nickname: 'Other' }] }, ...plain('Switch', (s) => ({ On: first(s).device_on })), turn: (s, d) => {first(s).device_on = d.chance(0.5);} },
  'battery switch': { sim: { kind: 'hub', nickname: 'Hub', children: [{ model: 'S210', category: 'subg.plugswitch.switch', nickname: 'It', device_on: false }] }, ...plain('Switch', (s) => ({ On: kid(s).device_on })), turn: (s, d) => {kid(s).device_on = d.chance(0.5);} },
  valve: {
    sim: { kind: 'hub', nickname: 'Hub', children: [{ model: 'KE100', category: 'subg.trv', nickname: 'It', current_temp: 19, target_temp: 21, min_control_temp: 5, max_control_temp: 30, frost_protection_on: false, trv_states: [] }] }, service: 'Thermostat',
    values: (d) => d.pick([{ TargetHeatingCoolingState: 0 }, { TargetHeatingCoolingState: 1 }, { TargetTemperature: d.pick([18, 22.5]) }, { TargetHeatingCoolingState: 1, TargetTemperature: 20 }, { TargetHeatingCoolingState: 0, TargetTemperature: 17 }]),
    // while it is off, its temperature is the frost one: Home keeps showing the chosen one
    state: (s) => ({ TargetHeatingCoolingState: kid(s).frost_protection_on ? 0 : 1, ...(kid(s).frost_protection_on ? {} : { TargetTemperature: kid(s).target_temp }) }),
    turn: (s, d) => {Object.assign(kid(s), { frost_protection_on: d.chance(0.5), target_temp: d.pick([16, 24]) });},
  },
  vacuum: { sim: { model: 'RV30', type: 'SMART.TAPOROBOVAC', nickname: 'It', vac: { status: 6, battery: 80 } }, ...plain('Switch', (s) => ({ On: s.vac.status === 1 })), turn: (s, d) => {s.vac.status = d.pick([1, 4, 6, 7]);} },
  siren: { sim: { kind: 'hub', nickname: 'It' }, name: 'It Alarm', settings: { alarm: true }, ...plain('Switch', (s) => ({ On: s.state.in_alarm })), turn: (s, d) => {s.state.in_alarm = d.chance(0.5);} },
  garage: { garage: true, service: 'GarageDoorOpener', name: 'It', values: (d) => ({ TargetDoorState: d.pick([0, 1]) }), state: (s) => ({ CurrentDoorState: s.door.children[0].open ? 0 : 1 }), turn: (s, d) => {s.door.children[0].open = d.chance(0.5);} },
};

async function story(seed, told) {
  const d = dice(seed);
  const kind = d.pick(Object.keys(DEVICES));
  const t = DEVICES[kind];
  const name = t.name || 'It';
  const sims = [];
  let config, sim;
  if (t.garage) {
    const hub = await new TapoSim({ ...ME, kind: 'hub', nickname: 'Hub', children: [{ model: 'T110', category: 'subg.trigger.contact-sensor', nickname: 'Sensor', open: false }] }).start();
    sim = await new TapoSim({ ...ME, model: 'S110E', type: 'SMART.TAPOSWITCH', nickname: 'It', meter: false }).start();
    sim.state.is_pulse_mode = 1;
    sim.door = hub;
    config = { _testTravelMs: 40, devices: [{ id: sim.state.device_id, garage: hub.children[0].device_id }] };
    sims.push(hub, sim);
  } else {
    sim = await new TapoSim({ ...ME, ...t.sim }).start();
    config = { devices: [{ id: sim.state.device_id, ...t.settings }] };
    sims.push(sim);
  }
  told.push(kind);
  let h = new Home(config);
  const up = () => sims.every((s) => s.server.listening);
  const polls = async (n = 1) => {for (const s of sims) {await h.poll(s, n);}};
  for (const s of sims) {h.find(s);}
  await polls();
  const { answer } = sim;
  try {
    for (let i = 0; i < 12; i++) {
      const what = d.pick(['tap', 'tap', 'tap', 'two taps', 'app', 'app', 'poll', 'session', 'lost', 'refuse', 'unplug', 'plug in', 'restart']);
      const say = (x = '') => told.push(`${what} ${typeof x === 'string' ? x : JSON.stringify(x)}`);
      if (what === 'tap') {
        const v = t.values(d);
        const before = sent(sim, 'set_device_info').length;
        const later = kind === 'valve' && !('TargetHeatingCoolingState' in v); // for a valve that is off: kept, nothing to send
        const r = await h.set(name, t.service, v);
        // Home hears "ok" from a lamp after 0.1 s, also when the lamp takes longer
        for (const lamp = h.p.handlers.get(sim.state.device_id); lamp?.writing;) {await wait(10);}
        say(`${JSON.stringify(v)} → ${r}`);
        if (!up() && !t.garage && !later) {assert.equal(r, NO_RESPONSE, 'unplugged');}
        if (t.garage) {
          assert.ok(sent(sim, 'set_device_info').length - before <= 1, 'one press at most');
          if (r === 'ok' && d.chance(0.7)) {sim.door.children[0].open = v.TargetDoorState === 0;} // the door gets there, or not
        } else if (r === 'ok' && up()) {
          const is = t.state(sim);
          for (const [c, x] of Object.entries(v)) {
            if (c === 'Brightness' && x === 0) {assert.equal(is.On, false, '0 % is off');} else if (c in is && is.On !== false) {assert.equal(Number(is[c]), Number(x), `${c} was asked`);}
          }
        }
      } else if (what === 'two taps') {
        const a = t.values(d), b = t.values(d);
        say(await Promise.all([h.set(name, t.service, a), wait(d.pick([0, 20, 60])).then(() => h.set(name, t.service, b))]));
      } else if (what === 'app') {
        t.turn(sim, d);
        say(t.state(sim));
      } else if (what === 'session') {sim.dropNext = true; say();} else if (what === 'lost') {sim.pages = 1; say();} else if (what === 'refuse') {
        sim.answer = (r) => (/"(set|play|stop)/.test(JSON.stringify(r)) ? { error_code: -1008 } : answer.call(sim, r));
        const was = JSON.stringify(t.state(sim));
        say(await h.set(name, t.service, t.values(d)));
        await wait(150);
        sim.answer = answer;
        assert.equal(JSON.stringify(t.state(sim)), was);
      } else if (what === 'unplug' && sim.server.listening) {await sim.stop(); say();} else if (what === 'plug in' && !sim.server.listening) {await sim.start(sim.port); say();} else if (what === 'restart') {
        h = await h.restart();
        say();
      }
      if (what === 'poll' || d.chance(0.4)) {await polls(d.pick([1, 2, 3]));}
    }
    told.push('in the end');
    sim.dropNext = false;
    sim.pages = 0;
    if (!sim.server.listening) {await sim.start(sim.port);}
    await wait(t.garage ? 60 : 130);
    await polls(3);
    for (const [c, v] of Object.entries(t.state(sim))) {assert.equal(Number(await h.get(name, t.service, c)), Number(v), c);}
    assert.deepEqual(h.removed, []);
    assert.deepEqual(h.lines.filter((l) => /TypeError|undefined|NaN|\[object/.test(l)), []);
  } finally {
    h.p.stop();
    for (const s of sims) {
      s.server.closeAllConnections();
      if (s.server.listening) {await s.stop();}
    }
  }
}

test(`random stories (seeds ${SEED} to ${SEED + RUNS - 1})`, async () => {
  for (let seed = SEED; seed < SEED + RUNS; seed++) {
    const told = [];
    try {
      await story(seed, told);
    } catch (err) {
      throw new Error(`seed ${seed}: ${err.message} (is ${err.actual}, should be ${err.expected})\n  ${told.join('\n  ')}`, { cause: err });
    }
  }
});
