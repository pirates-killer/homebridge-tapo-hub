'use strict';
// A Tapo camera in Apple Home: live view and snapshots (CameraController) plus a motion sensor
// fed by the camera's own motion detection (ONVIF), which also drives Home's camera notifications
// and starts HomeKit Secure Video recordings.

const { BaseAccessory } = require('./base');

class CameraAccessory extends BaseAccessory {
  constructor(platform, accessory, cam, streamer, { motion = true, doorbell = false } = {}) {
    super(platform, accessory, null);
    const { Service, Characteristic } = this.hap;
    this.cam = cam;
    this.streamer = streamer;
    this.motionSvc = null;
    if (motion) {
      this.motionSvc = this.service(Service.MotionSensor, `${accessory.displayName} Motion`);
      this.motionSvc.getCharacteristic(Characteristic.MotionDetected).onGet(() => this.value(this.state.motion));
    } else {
      const old = accessory.getService(Service.MotionSensor);
      if (old) {accessory.removeService(old);}
    }
    // the motion sensor is also what starts a HomeKit Secure Video recording
    streamer.motionService = this.motionSvc;
    this.doorbell = doorbell;
    const controller = new this.hap[doorbell ? 'DoorbellController' : 'CameraController'](streamer.controllerOptions());
    this.controller = controller;
    streamer.controller = controller;
    accessory.configureController(controller);
    // 0.3.0-beta.2 (first build) put a copy of "record audio" on the wrong service; take it off again
    const om = controller.recordingManagement?.operatingModeService;
    const stray = om && om.characteristics.find((c) => c.UUID === Characteristic.RecordingAudioActive.UUID);
    if (stray) {om.removeCharacteristic(stray);}
    this.holdMs = (platform.config.cameraMotionHoldSeconds ?? 10) * 1000;
  }

  /** Motion from the camera: on at once; off no sooner than holdMs after it started. */
  setMotion(on) {
    if (!this.motionSvc) {return;}
    clearTimeout(this.offTimer);
    clearTimeout(this.safetyTimer);
    if (on) {
      this.since = Date.now();
      if (!this.state.motion) {this.streamer.events(`${this.name}: motion`);}
      this.state.motion = true;
      this.motionSvc.updateCharacteristic(this.hap.Characteristic.MotionDetected, true);
      // if the camera never says "motion over", don't stay on forever
      this.safetyTimer = setTimeout(() => this.setMotion(false), 120_000);
      return;
    }
    const wait = Math.max(0, this.holdMs - (Date.now() - (this.since || 0)));
    this.offTimer = setTimeout(() => {
      this.state.motion = false;
      this.motionSvc.updateCharacteristic(this.hap.Characteristic.MotionDetected, false);
    }, wait);
  }

  /** Covered or turned away, by the camera's own detection. */
  setTampered(on) {
    if (this.motionSvc) {this.motionSvc.updateCharacteristic(this.hap.Characteristic.StatusTampered, on ? 1 : 0);}
  }

  ring() {
    this.streamer.events(`${this.name}: somebody is at the door`);
    this.controller.ringDoorbell();
  }

  setReachable(ok) {
    super.setReachable(ok);
    if (this.motionSvc) {
      const { StatusFault, MotionDetected } = this.hap.Characteristic;
      this.motionSvc.updateCharacteristic(StatusFault, ok ? 0 : 1);
      if (!ok || this.state.motion === undefined) {
        this.motionSvc.updateCharacteristic(MotionDetected, this.commFailure()); // away is not "no motion"
      } else {
        this.motionSvc.updateCharacteristic(MotionDetected, this.state.motion);
      }
    }
  }

  /** The camera tells about motion from now on: quiet means no motion. Before that nobody knew. */
  listening() {
    if (!this.motionSvc || this.state.motion !== undefined) {return;}
    this.state.motion = false;
    this.motionSvc.updateCharacteristic(this.hap.Characteristic.MotionDetected, false);
  }

  stop() {
    clearTimeout(this.offTimer);
    clearTimeout(this.safetyTimer);
    this.streamer.stopAll();
  }
}

module.exports = { CameraAccessory };
