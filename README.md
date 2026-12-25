<p align="center">
  <img src="https://raw.githubusercontent.com/pirates-killer/homebridge-tapo-hub/main/assets/icon-512.png" width="128" height="128" alt="Tapo Hub logo">
</p>

<h1 align="center">Tapo Hub for Homebridge</h1>

<p align="center">Tapo and Kasa plugs, bulbs, hub buttons, sensors and cameras in Apple Home. Local, fast and simple.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/homebridge-tapo-hub"><img src="https://img.shields.io/npm/v/homebridge-tapo-hub?label=npm&color=0e7490" alt="npm version"></a>
  <a href="https://www.npmjs.com/package/homebridge-tapo-hub"><img src="https://img.shields.io/npm/dt/homebridge-tapo-hub?color=0e7490" alt="downloads"></a>
  <a href="https://github.com/pirates-killer/homebridge-tapo-hub/actions/workflows/build.yml"><img src="https://github.com/pirates-killer/homebridge-tapo-hub/actions/workflows/build.yml/badge.svg" alt="build"></a>
  <img src="https://img.shields.io/badge/homebridge-1.8%20%7C%202.x-491F59" alt="Homebridge 1.8 and 2.x">
  <a href="https://github.com/pirates-killer/homebridge-tapo-hub/blob/main/LICENSE"><img src="https://img.shields.io/github/license/pirates-killer/homebridge-tapo-hub" alt="license"></a>
</p>

<p align="center"><b><a href="https://pirates-killer.github.io/homebridge-tapo-hub/">Guide</a></b> · <a href="https://github.com/pirates-killer/homebridge-tapo-hub/blob/main/CHANGELOG.md">Changelog</a> · <a href="https://github.com/pirates-killer/homebridge-tapo-hub/issues">Report a problem</a></p>

Tapo and Kasa plugs, bulbs, hub buttons, sensors and cameras in Apple Home: **local, fast and simple**.

## Highlights

What we think Tapo Hub does better:

- **One dial for almost anything in your Homebridge.** Turn an S200 button to dim a lamp, change a fan's speed, a volume, a thermostat
  or a blind, **also from other plugins**. Choose them from a list in the settings, several on one dial if you like. Home automations can't do
  "a bit brighter"; Tapo Hub does it itself, with smooth fades. ([how](https://pirates-killer.github.io/homebridge-tapo-hub/#/guide/buttons))
- **A dial for infrared remotes too.** Every notch can press a switch, such as *Brighter* and *Dimmer* learned with a BroadLink plugin.
- **Turns arrive as you turn** *(Matter, S200B)*. The hub can send them straight to the plugin, instead of 1–3 seconds late.
- **Cameras with HomeKit Secure Video.** Live view with sound, snapshots, motion and recording. The video is passed on as it is, so even a
  Raspberry Pi barely notices, and the camera password never shows up in a process list.
- **Live watts and kWh in Apple Home** *(Matter)*, on the tile (iOS 27+) and in the Energy view (iOS 27.3+).
- **Easy to set up.** Sign in once and everything is found. Every device has its own box with only its own settings, and when one doesn't
  work, the page says why and what to do.
- **Shared devices work.** Add your partner's account too: each device is matched to its owner, without trying wrong passwords on it.
- **It doesn't give up.** Devices that drop off Wi-Fi or get another address are found again, without a restart.
- **Everything stays at home.** Devices are controlled on your own network, and your password isn't sent to TP-Link.
- **Honest about what is tested.** The [device list](https://pirates-killer.github.io/homebridge-tapo-hub/#/advanced/devices) says it for every model.

The dial needs Homebridge's *insecure mode* for accessories of other plugins ([what that means](https://pirates-killer.github.io/homebridge-tapo-hub/#/advanced/dial)).

## Supported

**Works now** (the normal version, 0.3)

| Device | In Apple Home |
|---|---|
| Plugs P100/P105/P110/P115/P125M…, wall switches S500/S505 | on/off, In Use from power; watts and kWh through Matter (models with a meter) |
| Bulbs and light strips L510/L530/L535/L630/L900/L920… | on/off, brightness, colour, white temperature; Adaptive Lighting where the white can be adjusted |
| Hub H100 (not the H200) | S200B/S200D buttons (press, double press, dial), T100 motion |
| Cameras C1xx/C2xx/C3xx, TC | live view with sound, snapshots, motion, HomeKit Secure Video (Camera Account) |
| Kasa plugs, switches and bulbs HS1xx/HS2xx/KP1xx/KL1xx… (older firmware, no login) | on/off, brightness, colour |

**In the beta** (0.5.0, choose it under *Manage Version* in the Homebridge UI)

| Device | In Apple Home |
|---|---|
| S112 module, S110E | two switches or a roller shutter (S112), one outlet (S110E); watts and kWh through Matter |
| Power strips P210M/P300/P304M/P306/P316M/TP25… | an outlet per socket; watts and kWh through Matter (models with a meter) |

**Coming in 1.0.0: not available yet.** It is built, and we are still testing it: door, leak, temperature and presence sensors, battery
switches and radiator valves, the H200 hub (without buttons), dimmers with brightness, Kasa with newer firmware, Kasa power
strips and light strips, robot vacuums, the D100C chime, and door locks (they only show their state).

Not every model was tested on a real one. The [device list](https://pirates-killer.github.io/homebridge-tapo-hub/#/advanced/devices) says for each model and version
whether it is *tested*, *checked* against recordings of a real one, or *built from the app*. Something missing, or do you want to help test?
[Tell us](https://github.com/pirates-killer/homebridge-tapo-hub/issues).

Keep **Tapo app → Me → Third-Party Services → Third-Party Compatibility** switched on: newer firmware refuses
local logins without it. The settings page says so when a device needs it.

## Switching from homebridge-kasa-python

Accessories get the same HomeKit identity as in homebridge-kasa-python, so rooms, scenes and
automations survive. Open Tapo Hub's settings and press **Move my devices to Tapo Hub**: it backs up
your config, takes over kasa-python's child bridge and its accessories, and leaves a rollback file.
See the docs (Getting started → Coming from homebridge-kasa-python).

## Setup

1. Install **Tapo Hub** in the Homebridge UI.
2. Open its settings. A checklist at the top shows what's done and what's next:
   1. **Account:** add your Tapo account (and anyone else's who shares devices with you).
   2. **Devices:** press **Find devices on my network**, untick anything you don't want in Home.
   3. **Power in Apple Home** *(optional)*: tick the plugs, turn on Matter for the bridge, then scan
      the QR code the page shows in the Home app.
   4. **Buttons** *(optional)*: choose what turning the dial does.
   5. **Faster dial** *(optional)*: pair the plugin with the hub over Matter.
3. Press **Save** and restart.

### Using the dial in automations

HomeKit automations can't change brightness "a bit more", so the plugin does it for you:
choose a target under *Buttons → Turning the dial*. For targets from other plugins, Homebridge must run
in insecure mode (*Homebridge settings → Homebridge insecure mode*, or `-I`).

**Faster dial (Matter fast lane):** with Homebridge 2.x and a hub that is in Apple Home through Matter, the hub
can send dial turns straight to the plugin as they happen instead of 1–3 s late. See the docs (Configuration → Matter fast lane).

### Power in Apple Home (Matter)

Through HomeKit, Apple Home can't show a plug's power. Through Matter it can: ticked plugs move to the
bridge's Matter side as outlets with live watts and an energy total. Needs Homebridge 2.x with Matter
on for the bridge (one button in the settings page) and iOS 27+. The plugs appear in Apple Home as
new accessories. See the docs (Configuration → Power in Apple Home).

## Documentation

https://pirates-killer.github.io/homebridge-tapo-hub/: setup, buttons and dial, shared accounts,
every option, and how it works inside.

## Credits

Protocol knowledge from the open-source Tapo community: see [NOTICE](NOTICE). Not affiliated with TP-Link.

## Licence

Apache-2.0
