'use strict';
// End-to-end: everything that can sit on a hub (door, leak, temperature, presence, battery switches,
// radiator valves) and the hub's alarm, in a real Homebridge.
const assert = require('node:assert');
const { TapoSim } = require('../sim/tapo-sim');
const { startHomebridge, record, until, run } = require('./_homebridge');

const ME = { email: 'me@example.com', password: 'pw' };
const S220 = { model: 'S220', category: 'subg.plugswitch.switch', nickname: 'Stairs', slot_number: 2, device_on: false, is_low: false, battery_percentage: 80 };

run('HUB DEVICES E2E', async (t) => {
  const hub = await new TapoSim({ ...ME, kind: 'hub', nickname: 'Hub', children: [
    { model: 'T110', category: 'subg.trigger.contact-sensor', nickname: 'Front Door', open: false },
    { model: 'T300', category: 'subg.trigger.water-leak-sensor', nickname: 'Washer', in_alarm: false, water_leak_status: 'water_dry', battery_percentage: 60 },
    { model: 'T315', category: 'subg.trigger.temp-hmdt-sensor', nickname: 'Bedroom', current_temp: 21.4, current_humidity: 61, temp_unit: 'celsius' },
    { model: 'T310', category: 'subg.trigger.temp-hmdt-sensor', nickname: 'Attic', current_temp: 70.7, current_humidity: 40, temp_unit: 'fahrenheit' },
    { model: 'T150', category: 'subg.trigger.presence-sensor', nickname: 'Office', human_presence: true, illuminance: 120, max_illuminance: 1000 },
    { model: 'S210', category: 'subg.plugswitch.switch', nickname: 'Porch', slot_number: 1, position: 1, device_on: true, is_low: true },
    { ...S220, position: 1 }, { ...S220, position: 2 },
    { model: 'KE100', category: 'subg.trv', type: 'SMART.KASAENERGY', nickname: 'Radiator', current_temp: 19.2, target_temp: 21, min_control_temp: 5, max_control_temp: 30, temp_unit: 'celsius', trv_states: ['heating'], frost_protection_on: false, battery_percentage: 90 },
    { model: 'KE110', category: 'subg.trv', type: 'SMART.KASAENERGY', nickname: 'Bath Radiator', current_temp: 68, target_temp: 77, current_humidity: 43, min_control_temp: 41, max_control_temp: 86, temp_unit: 'fahrenheit', trv_states: [], frost_protection_on: false },
    { model: 'X999', category: 'subg.something.new', nickname: 'Future' },
    { model: 'S200B', nickname: 'Button' },
  ] }).start();
  const child = (n) => hub.children.find((c) => Buffer.from(c.nickname, 'base64').toString() === n);
  const hb = t.hb = await startHomebridge({ accounts: [ME], _testDevices: [record(hub)], devices: [{ id: hub.state.device_id, alarm: true }] });
  await until('all hub devices', async () => (await hb.accessories()).size >= 13);
  const names = [...(await hb.accessories()).keys()].slice(1).sort();
  assert.deepEqual(names, ['Attic', 'Bath Radiator', 'Bedroom', 'Button', 'Front Door', 'Hub Alarm', 'Office', 'Porch', 'Radiator', 'Stairs 1', 'Stairs 2', 'Washer']);
  assert.match(hb.log, /Future \(X999\) on the hub is not supported yet/);

  // door
  assert.equal(await hb.get('Front Door', 'ContactSensor', 'ContactSensorState'), 0);
  child('Front Door').open = true;
  await until('door open', async () => await hb.get('Front Door', 'ContactSensor', 'ContactSensorState') === 1, 4000);
  // opened and closed between two looks: only the hub's log knows, and Home sees both
  child('Front Door').open = false;
  await until('door closed', async () => await hb.get('Front Door', 'ContactSensor', 'ContactSensorState') === 0, 4000);
  hub.addEvent(hub.children.indexOf(child('Front Door')), 'open');
  hub.addEvent(hub.children.indexOf(child('Front Door')), 'close');
  await until('a short opening', async () => await hb.get('Front Door', 'ContactSensor', 'ContactSensorState') === 1, 3000);
  await until('and closed again', async () => await hb.get('Front Door', 'ContactSensor', 'ContactSensorState') === 0, 3000);
  // leak: counts even when the alarm is muted
  assert.equal(await hb.get('Washer', 'LeakSensor', 'LeakDetected'), 0);
  assert.equal(await hb.get('Washer', 'Battery', 'BatteryLevel'), 60);
  child('Washer').water_leak_status = 'water_leak';
  await until('leak', async () => await hb.get('Washer', 'LeakSensor', 'LeakDetected') === 1, 4000);
  // temperature, also from a sensor set to Fahrenheit
  assert.equal(await hb.get('Bedroom', 'TemperatureSensor', 'CurrentTemperature'), 21.4);
  assert.equal(await hb.get('Bedroom', 'HumiditySensor', 'CurrentRelativeHumidity'), 61);
  assert.equal(await hb.get('Attic', 'TemperatureSensor', 'CurrentTemperature'), 21.5);
  child('Bedroom').current_temp = -7.5;
  await until('frost', async () => await hb.get('Bedroom', 'TemperatureSensor', 'CurrentTemperature') === -7.5, 4000);
  assert.equal(await hb.get('Office', 'OccupancySensor', 'OccupancyDetected'), 1);

  assert.equal(await hb.get('Office', 'LightSensor', 'CurrentAmbientLightLevel'), 120);
  hub.addEvent(hub.children.indexOf(child('Office')), 'humanAbsence');
  await until('nobody there', async () => await hb.get('Office', 'OccupancySensor', 'OccupancyDetected') === 0, 3000);

  // battery switches
  assert.equal(await hb.get('Porch', 'Switch', 'On'), 1);
  assert.equal(await hb.get('Porch', 'Battery', 'StatusLowBattery'), 1);
  assert.equal(await hb.set('Stairs 2', 'Switch', { On: true }), 'ok');
  assert.deepEqual(hub.children.filter((c) => c.model === 'S220').map((c) => c.device_on), [false, true], 'only the second half');
  child('Porch').refuse = true;
  assert.equal(await hb.set('Porch', 'Switch', { On: false }), 'failed');

  // radiator valves
  assert.equal(await hb.get('Radiator', 'Thermostat', 'CurrentHeatingCoolingState'), 1);
  assert.equal(await hb.get('Radiator', 'Thermostat', 'TargetTemperature'), 21);
  assert.equal(await hb.set('Radiator', 'Thermostat', { TargetTemperature: 22.5 }), 'ok');
  assert.equal(child('Radiator').target_temp, 22.5);
  assert.equal(await hb.set('Radiator', 'Thermostat', { TargetHeatingCoolingState: 0 }), 'ok');
  assert.equal(child('Radiator').frost_protection_on, true);
  child('Radiator').target_temp = 5; // what the valve itself aims for while protected
  await until('valve off', async () => await hb.get('Radiator', 'Thermostat', 'TargetHeatingCoolingState') === 0, 4000);
  assert.equal(await hb.get('Radiator', 'Thermostat', 'TargetTemperature'), 22.5, 'keeps the chosen temperature');
  assert.equal(await hb.set('Radiator', 'Thermostat', { TargetHeatingCoolingState: 1 }), 'ok');
  assert.deepEqual([child('Radiator').frost_protection_on, child('Radiator').target_temp], [false, 22.5]);
  const range = await hb.meta('Bath Radiator', 'Thermostat', 'TargetTemperature');
  assert.deepEqual([range.minValue, range.maxValue, range.value], [5, 30, 25]);
  assert.equal(await hb.get('Bath Radiator', 'Thermostat', 'CurrentTemperature'), 20);
  assert.equal(await hb.get('Bath Radiator', 'Thermostat', 'CurrentRelativeHumidity'), 43);
  assert.equal(await hb.set('Bath Radiator', 'Thermostat', { TargetTemperature: 20 }), 'ok');
  assert.equal(child('Bath Radiator').target_temp, 68, 'sent in Fahrenheit');

  // the hub's siren
  assert.equal(await hb.get('Hub Alarm', 'Switch', 'On'), 0);
  assert.equal(await hb.set('Hub Alarm', 'Switch', { On: true }), 'ok');
  assert.equal(hub.state.in_alarm, true);
  hub.state.in_alarm = false; // stopped in the Tapo app
  await until('alarm over', async () => await hb.get('Hub Alarm', 'Switch', 'On') === 0, 5000);

  // a sensor without contact, one that is taken off the hub, and a new one
  child('Front Door').status = 'offline';
  hub.children = hub.children.filter((c) => c !== child('Office'));
  const more = await new TapoSim({ ...ME, kind: 'hub', children: [{ model: 'T110', category: 'subg.trigger.contact-sensor', nickname: 'Garage', open: true }] }).start();
  hub.children.push({ ...more.children[0], device_id: 'NEWCHILD0001' });
  await until('no contact', async () => await hb.get('Front Door', 'ContactSensor', 'ContactSensorState') === 'No Response', 5000);
  await until('taken off', async () => await hb.get('Office', 'OccupancySensor', 'OccupancyDetected') === 'No Response', 5000);
  await until('new sensor without a restart', async () => await hb.get('Garage', 'ContactSensor', 'ContactSensorState') === 1, 5000);

  assert.ok(hub.requests.filter((r) => r.method === 'get_child_device_list').length < 60, 'one request for all of them');
  assert.deepEqual(hb.complaints(), []);
  await hb.stop();
});
