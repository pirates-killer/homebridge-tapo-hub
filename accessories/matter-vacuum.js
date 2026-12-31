'use strict';
// A robot vacuum on the Matter side: Apple Home shows it as a vacuum (iOS 18.4+), with start, pause and dock, instead of the
// switch. Homebridge publishes vacuums as a device of their own, with a pairing code of its own (in its log and UI).

const IDLE = 1, CLEANING = 2; // our numbers for the two run modes
const TAG = { idle: 16384, cleaning: 16385 }; // Matter's (RvcRunMode ModeTag)
const OP = { stopped: 0, running: 1, paused: 2, error: 3, seekingDock: 64, charging: 65, docked: 66 }; // RvcOperationalState
const FULL = 6;

/** getVacStatus.status (RobotStatusType, see vacuum.js) → what Matter calls it. */
function operationalState(status) {
  if ([1, 2, 3, 11, 13].includes(status)) {return OP.running;}
  if ([7, 10, 12, 14].includes(status)) {return OP.paused;}
  if (status === 4) {return OP.seekingDock;}
  if (status === 5) {return OP.charging;}
  if (status === FULL || (status >= 15 && status <= 19) || status === 9) {return OP.docked;} // looked after in its base
  return OP.stopped;
}

const runMode = (status) => ([OP.running, OP.paused].includes(operationalState(status)) ? CLEANING : IDLE);
/** HomeKit's percent → Matter's half percents, and its three levels. */
const power = ({ status, battery }) => ({ batPercentRemaining: battery === undefined ? null : Math.round(battery * 2), batChargeLevel: battery <= 5 ? 2 : battery <= 15 ? 1 : 0, batChargeState: status === 5 ? 1 : status === FULL ? 2 : 3 });

class MatterVacuum {
  /** @param {object} vacuum { device, state: { status, battery }, run(on), pause() } (accessories/vacuum.js) */
  constructor(platform, vacuum, { name, hkId, model, serial, firmware }) {
    Object.assign(this, { platform, vacuum, name, info: { model, serial, firmware, hkId } });
    this.matter = platform.api.matter;
    this.uuid = this.matter.uuid.generate(`tapo-hub-matter-vacuum:${hkId}`);
    this.sent = {};
  }

  async register() {
    const { state } = this.vacuum;
    const act = (fn) => async (request) => {
      await fn(request);
      this.update();
    };
    const acc = {
      UUID: this.uuid,
      displayName: this.name,
      deviceType: this.matter.deviceTypes.RoboticVacuumCleaner,
      manufacturer: 'TP-Link',
      model: this.info.model || 'Tapo vacuum',
      serialNumber: String(this.info.serial || this.info.hkId).replace(/[^0-9A-Za-z]/g, '').slice(0, 32),
      firmwareRevision: this.info.firmware ? String(this.info.firmware).split(' ')[0] : undefined,
      context: { deviceId: this.vacuum.device.id, vacuum: true },
      clusters: {
        rvcRunMode: { supportedModes: [{ label: 'Idle', mode: IDLE, modeTags: [{ value: TAG.idle }] }, { label: 'Cleaning', mode: CLEANING, modeTags: [{ value: TAG.cleaning }] }], currentMode: runMode(state.status) },
        rvcOperationalState: { operationalStateList: Object.values(OP).map((operationalStateId) => ({ operationalStateId })), operationalState: operationalState(state.status) },
        powerSource: power(state),
      },
      handlers: {
        rvcRunMode: { changeToMode: act(({ newMode }) => (newMode === CLEANING ? this.vacuum.run(true) : this.vacuum.run(false))) },
        rvcOperationalState: { pause: act(() => this.vacuum.pause()), resume: act(() => this.vacuum.run(true)), goHome: act(() => this.vacuum.run(false)) },
      },
    };
    await this.matter.registerPlatformAccessories(this.platform.PLUGIN, this.platform.PLATFORM, [acc]);
    this.accessory = acc;
  }

  update() {
    if (!this.accessory) {return;}
    const { state } = this.vacuum;
    this.send('rvcRunMode', { currentMode: runMode(state.status) });
    this.send('rvcOperationalState', { operationalState: operationalState(state.status) });
    this.send('powerSource', power(state));
  }

  send(cluster, attrs) {
    const text = JSON.stringify(attrs);
    if (this.sent[cluster] === text) {return;}
    this.sent[cluster] = text;
    Promise.resolve().then(() => this.matter.updateAccessoryState(this.uuid, cluster, attrs))
      .catch((err) => this.platform.log.debug(`[${this.name}] Matter ${cluster} update: ${err.message || err}`));
  }
}

module.exports = { MatterVacuum, operationalState, runMode, IDLE, CLEANING, OP };
