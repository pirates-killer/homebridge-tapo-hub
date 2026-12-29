'use strict';
// Accessories Homebridge brings back at the start, before their device has answered. Without a handler HAP says "ok" to
// every tap and sends nothing, and shows the state from last time for as long as the device is away. So until the real
// handlers are there: taps get "No Response", and so do readings after a moment.

const GRACE_MS = 10_000; // a device that is there answers sooner; no reason to let its tile flash "No Response"

/** Services with a state or something to switch. Names, labels, buttons and cameras need nothing. */
const SERVICES = ['Outlet', 'Switch', 'Lightbulb', 'Fanv2', 'WindowCovering', 'GarageDoorOpener', 'LockMechanism', 'Thermostat',
  'ContactSensor', 'LeakSensor', 'TemperatureSensor', 'HumiditySensor', 'OccupancySensor', 'LightSensor', 'MotionSensor'];

const held = new WeakMap(); // accessory → its characteristics that wait

function hold(hap, accessory, { graceMs = GRACE_MS, now = Date.now } = {}) {
  if (held.has(accessory)) {return;}
  const { Service, Characteristic, Perms, HAPStatus, HapStatusError } = hap;
  const types = new Set(SERVICES.map((s) => Service[s].UUID));
  const names = new Set([Characteristic.Name.UUID, Characteristic.ConfiguredName.UUID]);
  const until = now() + graceMs;
  const away = () => new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  const list = [];
  for (const svc of accessory.services) {
    if (!types.has(svc.UUID)) {continue;}
    for (const c of svc.characteristics) {
      if (names.has(c.UUID)) {continue;}
      if (c.props.perms.includes(Perms.PAIRED_READ)) {
        c.onGet(() => {
          if (now() >= until) {throw away();}
          return c.value;
        });
      }
      if (c.props.perms.includes(Perms.PAIRED_WRITE)) {c.onSet(() => {throw away();});}
      list.push(c);
    }
  }
  held.set(accessory, list);
}

/** Its device has answered: the accessory is about to get its real handlers. */
function release(accessory) {
  for (const c of held.get(accessory) || []) {
    c.removeOnGet();
    c.removeOnSet();
    if (c.value !== null && c.value !== undefined) {c.updateValue(c.value);} // HAP remembers a "No Response" until there is a value again
  }
  held.delete(accessory);
}

module.exports = { hold, release };
