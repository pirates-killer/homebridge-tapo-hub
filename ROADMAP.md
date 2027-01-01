# Roadmap

| Version | What | Status |
|---|---|---|
| **0.1.0** | Plugs, bulbs, legacy Kasa; several accounts; H100 hub with S200 buttons (press, double, dial: dim or press per notch) and T100 motion; settings page; same HomeKit identity as homebridge-kasa-python | released 2026-12-15 |
| 0.1.x | More hub sensors: T110 contact, T300 water leak, T310/T315 temperature + humidity; S210/S220 switches | simulator first, "beta" until confirmed by a user |
| **0.2.0** | Matter fast lane for the dial; smooth dimming; plug power (W) and energy (kWh) in Apple Home through Matter (per plug or all); friendly setup with checklist, one-click Matter and the pairing QR on the page | released 2026-12-16 (betas on the author's Homebridge since 2026-12-15: 4 plugs, iOS 27) |
| **0.3.0** | Cameras: live view, snapshots, motion and HomeKit Secure Video, using the camera's Camera Account (local, no cloud); one shared camera stream; password kept out of the process list | released 2026-12-20 (betas on the author's Homebridge since 2026-12-17: C200, iOS 27, Apple TV home hub) |
| **0.3.3** | Logins: other spellings of the e-mail, clear reasons and advice when a device can't be used, devices picked up when Third-Party Compatibility is switched on | released 2026-12-25 (tested with simulated devices, and on the author's Homebridge) |
| **0.3.4** | Settings page: one box per device that opens and closes, with only its own settings | released 2026-12-25 |
| **0.3.5** | Adaptive Lighting; a dial that is turned fast no longer loses turns | released 2026-12-25 |
| **0.3.6** | Follows Homebridge's rules for plugins: a mistake in the config never stops Homebridge | released 2026-12-25 |
| **0.3.7** | Energy totals survive a power cut; a removed button no longer silences the others; a recording problem no longer stops the bridge; error at the end of the kasa-python move | released 2026-12-25 |
| **0.3.8** | A dial (or Home) that switches a lamp with Adaptive Lighting off: it stays off | released 2026-12-29 |
| **0.5.0** | Devices with several relays: S112 (two switches or a roller shutter), power strips, wall switches with several buttons; S110E; power per relay through Matter; relay log in betas; clear message for H.265 cameras | only as a beta (2026-12-25), became part of 1.0.0; S112 switch mode confirmed by an owner (#10), power strips checked against recordings of real ones, the rest from the Tapo app and simulated devices |
| **1.0.0** | All Tapo and Kasa devices that can be used on the home network: everything on a hub, H200, dimmers and two-part lamps, Adaptive Lighting, Kasa with newer firmware, strips and light strips, robot vacuums, chime, door locks (state only), camera privacy; TP-Link's new login (TPAP) and (opt-in) the older one (AES) | public beta since 2026-12-25, released as 1.0.0 in January 2027; most models checked against recordings of real ones, see [Supported devices](docs/advanced/devices.md) |
| **1.0.0-beta.2** | Everything worth having from the settings of the Tapo app: camera switches, doorbell button, H110 with infrared, vacuums over Matter, garage door, status lights, effects; TPAP for cameras and camera hubs | released 2026-12-27 as a beta; tested with simulated devices, waiting for owners |
| **1.0.0-beta.3** | Home only shows what a device said, and only hears "done" when it was done: every accessory checked for that | released 2026-12-29 as a beta; tested with simulated devices |
| **1.0.0-beta.4** | The dial fix of 0.3.8; help for a Matter plug that doesn't respond in Home | released 2026-12-29 as a beta; the dial fix is confirmed on real lamps (L530E) |
| later, maybe | Locking and unlocking doors, once owners have confirmed what the lock shows; talking through a camera | |
| later, maybe | Cameras: re-encode to the bitrate Home asks for (weak Wi-Fi, viewing away from home; Pi 5 ~25–55 % of a core). Free pan/tilt is not planned: Apple Home has no controls for it | |

## Before the first public release (0.1.0)

- [x] "Move from homebridge-kasa-python" button: backup, swap config on the same child bridge, hand over cached accessories, rollback file
- [x] Clear message for older-firmware devices (AES) instead of silence
- [x] Docs site (setup, buttons and dial, accounts and shared devices, FAQ); screenshots from a demo setup
- [x] CI on Node 20–26, publish workflow (npm Trusted Publishing), issue template
- [x] GitHub repo + Pages (2026-12-14)
- [x] npm publish + GitHub Release v0.1.0 (2026-12-15)
- [x] Final scan for personal data
