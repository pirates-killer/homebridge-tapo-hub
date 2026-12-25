'use strict';
const { BaseAccessory } = require('./base');
const { CameraLogin } = require('../lib/transport/camera-login');

const POLL_MS = 15_000, RETRY_MS = 10 * 60_000;

/**
 * The privacy mode of a camera (its lens covered) → a switch, opt-in per camera. The Camera Account can't
 * do this: it needs the TP-Link account and the login of the Tapo app.
 */
class PrivacyAccessory extends BaseAccessory {
  constructor(platform, accessory, cam, { port = 443 } = {}) {
    super(platform, accessory, null);
    const { Service, Characteristic } = this.hap;
    this.cam = cam;
    this.login = new CameraLogin({ host: cam.ip, port, accounts: platform.accounts });
    this.svc = this.service(Service.Switch, accessory.displayName);
    this.svc.getCharacteristic(Characteristic.On)
      .onGet(() => this.value(Boolean(this.state.on)))
      .onSet(async (v) => {
        try {
          await this.ask('setLensMaskConfig', { lens_mask: { lens_mask_info: { enabled: v ? 'on' : 'off' } } });
          this.state.on = Boolean(v);
        } catch (err) {
          this.log.warn(`[${this.name}] could not switch: ${err.message}`);
          throw this.commFailure();
        }
      });
    this.setReachable(false); // until it has answered once
    this.poll();
  }

  async ask(method, params) {
    this.login.setHost(this.cam.ip);
    const r = await this.login.send({ method: 'multipleRequest', params: { requests: [{ method, params }] } });
    const a = r.result?.responses?.[0];
    if (r.error_code || !a || a.error_code) {throw Object.assign(new Error(`${method}: device error ${r.error_code || a?.error_code}`), { code: a?.error_code || r.error_code });}
    return a.result || {};
  }

  async poll() {
    let wait = POLL_MS;
    try {
      const r = await this.ask('getLensMaskConfig', { lens_mask: { name: ['lens_mask_info'] } });
      this.state.on = r.lens_mask?.lens_mask_info?.enabled === 'on';
      if (this.told) {this.log.info(`${this.name} is reachable again.`);}
      this.told = false;
      this.setReachable(true);
      this.svc.updateCharacteristic(this.hap.Characteristic.On, this.state.on);
    } catch (err) {
      this.setReachable(false);
      const refused = ['NO_ACCOUNT', 'WRONG_LOGIN', 'REFUSED'].includes(err.code);
      if (refused) {wait = RETRY_MS;}
      if (!this.told) {this.log.warn(`${this.name}: ${err.message}.${refused ? ' The privacy switch needs the TP-Link account that owns the camera (step 1 of the settings), and Third-Party Compatibility on.' : ''}`);}
      this.told = true;
    }
    if (!this.stopped) {
      this.timer = setTimeout(() => this.poll(), wait);
      this.timer.unref();
    }
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
  }
}

module.exports = { PrivacyAccessory };
