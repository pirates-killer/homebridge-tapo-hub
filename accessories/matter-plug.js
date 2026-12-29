'use strict';
// A Tapo plug on the bridge's Matter side, as an outlet with power (W) and energy (kWh), so
// Apple Home (iOS 27+) shows live watts on the tile and the plug in the Energy view (27.3+).
// Homebridge adds the measurement clusters itself when they are declared in `clusters`.

class MatterPlug {
  constructor(platform, device, { name, hkId, model, serial, firmware, counter }) {
    this.platform = platform;
    this.device = device;
    this.matter = platform.api.matter;
    this.log = platform.log;
    this.name = name;
    this.hkId = hkId;
    this.uuid = this.matter.uuid.generate(`tapo-hub-matter:${hkId}`);
    this.info = { model, serial, firmware };
    this.counter = counter;
    this.state = { on: undefined, mw: undefined, energySentAt: 0, mwh: undefined };
    this.registered = false;
  }

  async register(info) {
    const on = Boolean(info.device_on);
    this.state.on = on;
    const mwh = Math.round(this.counter.totalWh * 1000);
    const acc = {
      UUID: this.uuid,
      displayName: this.name,
      deviceType: this.matter.deviceTypes.OnOffOutlet,
      manufacturer: 'TP-Link',
      model: this.info.model || 'Tapo plug',
      serialNumber: String(this.info.serial || this.hkId).replace(/[^0-9A-Za-z]/g, '').slice(0, 32),
      firmwareRevision: this.info.firmware ? String(this.info.firmware).split(' ')[0] : undefined,
      context: { deviceId: this.device.id, hkId: this.hkId, parentId: this.device.parent?.id },
      clusters: {
        onOff: { onOff: on },
        electricalPowerMeasurement: { activePower: null },
        electricalEnergyMeasurement: { cumulativeEnergyImported: { energy: mwh } },
      },
      handlers: {
        onOff: {
          on: async () => this.switch(true),
          off: async () => this.switch(false),
        },
      },
    };
    await this.matter.registerPlatformAccessories(this.platform.PLUGIN, this.platform.PLATFORM, [acc]);
    this.registered = true;
    this.accessory = acc; // Homebridge wants all of it to take the plug out again
    this.state.mwh = mwh;
  }

  async switch(on) {
    try {
      await this.device.setInfo({ device_on: on });
      this.state.on = on;
      if (this.device.info) {this.device.info.device_on = on;}
      this.platform.deviceChanged(this.device, { device_on: on });
      this.platform.devicePolled(this.device, 'soon');
    } catch (err) {
      this.log.warn(`[${this.name}] could not switch ${on ? 'on' : 'off'} (Matter): ${err.message}`);
      throw err;
    }
  }

  /** On/off from a poll (or a change made through HomeKit / the dial). */
  update(info) {
    if (!this.registered || info.device_on === undefined) {return;}
    const on = Boolean(info.device_on);
    if (on === this.state.on) {return;}
    this.state.on = on;
    this.send('onOff', { onOff: on });
  }

  /** Unplugged: Apple Home shows No Response, and not the watts of the last reading. */
  setReachable(ok) {
    if (!this.registered || ok === (this.reachable ?? true)) {return;}
    this.reachable = ok;
    this.send('bridgedDeviceBasicInformation', { reachable: ok });
    if (ok) {return;}
    this.state.mw = undefined; // sent again with the first reading
    this.device.lastEnergy = 0;
    this.send('electricalPowerMeasurement', { activePower: null });
  }

  /** Power every reading (when it changed); the energy total at most once a minute. */
  updateEnergy(e) {
    if (!this.registered) {return;}
    if (e.watts !== null && e.watts !== undefined) {
      const mw = Math.round(e.watts * 1000);
      if (mw !== this.state.mw) {
        this.state.mw = mw;
        this.send('electricalPowerMeasurement', { activePower: mw });
      }
    }
    const totalWh = this.counter.update(e);
    const mwh = Math.round(totalWh * 1000);
    if (mwh !== this.state.mwh && Date.now() - this.state.energySentAt >= 60_000) {
      this.state.mwh = mwh;
      this.state.energySentAt = Date.now();
      this.send('electricalEnergyMeasurement', { cumulativeEnergyImported: { energy: mwh } });
    }
  }

  send(cluster, attrs) {
    Promise.resolve()
      .then(() => this.matter.updateAccessoryState(this.uuid, cluster, attrs))
      .catch((err) => this.log.debug(`[${this.name}] Matter ${cluster} update: ${err.message || err}`));
  }
}

module.exports = { MatterPlug };
