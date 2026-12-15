# Roadmap

| Version | What | Status |
|---|---|---|
| **0.1.0** | Plugs, bulbs, legacy Kasa; several accounts; H100 hub with S200 buttons (press, double, dial: dim or press per notch) and T100 motion; settings page; same HomeKit identity as homebridge-kasa-python | running on the author's Homebridge (local build); publish after the checklist below |
| 0.1.x | More hub sensors: T110 contact, T300 water leak, T310/T315 temperature + humidity; S210/S220 switches | simulator first, "beta" until confirmed by a user |
| **0.2.0** | Matter fast lane for the dial; smooth dimming; plug power (W) and energy (kWh) in Apple Home through Matter (per plug or all); friendly setup with checklist, one-click Matter and the pairing QR on the page | beta.4 running on the author's Homebridge since 2026-12-15 (4 plugs, iOS 27); PR #1 |
| **0.3.0** | Cameras: live view + HomeKit Secure Video, using the camera's Camera Account (local, no cloud); motion from the camera | needs a Camera Account on the test camera |
| 0.4.0 | Camera switches: privacy mode, night vision, LED, pan/tilt positions (needs the owner's TP-Link account) | |
| later | Older firmware (AES login), light-strip effects, Homebridge "Verified" badge | |

## Before the first public release (0.1.0)

- [x] "Move from homebridge-kasa-python" button: backup, swap config on the same child bridge, hand over cached accessories, rollback file
- [x] Clear message for older-firmware devices (AES) instead of silence
- [x] Docs site (setup, buttons and dial, accounts and shared devices, FAQ); screenshots from a demo setup
- [x] CI on Node 20–26, publish workflow (npm Trusted Publishing), issue template
- [x] GitHub repo + Pages (2026-12-14)
- [ ] npm publish + GitHub Release v0.1.0 (needs the owner's OK)
- [x] Final scan for personal data
