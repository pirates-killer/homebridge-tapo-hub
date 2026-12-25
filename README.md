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

- **Sign in once.** Add the e-mail and password you use in the Tapo app. Every device on your network is
  found automatically. Your password is only used on your network; nothing is sent to TP-Link.
- **Shared devices work.** If someone shares devices with you (a partner, family), add their account too.
  Each device is matched to the account that owns it, without failed logins.
- **No stalls.** Devices that drop off Wi-Fi are retried until they return, and devices that move
  to a new address are found again. Nothing ever "stops polling".
- **S200 buttons in HomeKit.** Single and double press appear as a programmable switch. Turning the dial
  can show up as two more buttons (*Turn right* / *Turn left*). It can also directly
  - dim a Tapo light, or adjust any adjustable accessory on your Homebridge (other plugins too), or
  - press a switch on every notch, e.g. an IR "Brighter" / "Dimmer" button from a BroadLink plugin.
- **Plug power in Apple Home (Matter).** Energy plugs can show live watts on their tile (iOS 27+)
  and appear in Apple Home's Energy view (iOS 27.3+). One tick in the settings page.
- **Faster, smoother dial (Matter).** The hub can send dial turns straight to the plugin as they
  happen, and dimming fades smoothly between steps.
- **Cameras.** Tapo cameras with live view, snapshots, motion and HomeKit Secure Video in Apple Home,
  all local, through the camera's Camera Account. Video is passed through untouched, so even a Raspberry Pi barely notices,
  and the camera password never shows up in a process list (ffmpeg reads the camera through a one-time local relay).
- **Relays, roller shutters and power strips** *(beta 0.5.0)*. An S112 module becomes two switches or one shutter, a power
  strip one outlet per socket, each with its own name and room; watts and kWh in Apple Home where the device measures them.
- **Motion sensors (T100)**, plug power use ("In Use"), colour bulbs (hue, saturation, white temperature).

## Supported

**Works now** (the normal version, 0.3)

| Device | In Apple Home |
|---|---|
| Plugs P100/P105/P110/P115/P125M…, wall switches S500/S505 | on/off, In Use from power; watts and kWh through Matter (models with a meter) |
| Bulbs and light strips L510/L530/L535/L630/L900/L920… | on/off, brightness, colour, white temperature |
| Hub H100 (not the H200) | S200B/S200D buttons (press, double press, dial), T100 motion |
| Cameras C1xx/C2xx/C3xx, TC | live view with sound, snapshots, motion, HomeKit Secure Video (Camera Account) |
| Kasa plugs, switches and bulbs HS1xx/HS2xx/KP1xx/KL1xx… (older firmware, no login) | on/off, brightness, colour |

**In the beta** (0.5.0, choose it under *Manage Version* in the Homebridge UI)

| Device | In Apple Home |
|---|---|
| S112 module, S110E | two switches or a roller shutter (S112), one outlet (S110E); watts and kWh through Matter |
| Power strips P210M/P300/P304M/P306/P316M/TP25… | an outlet per socket; watts and kWh through Matter (models with a meter) |

**Coming in 1.0.0: not available yet.** It is built, and we are still testing it: door, leak, temperature and presence sensors, battery
switches and radiator valves, the H200 hub (without buttons), dimmers with brightness, Adaptive Lighting, Kasa with newer firmware, Kasa power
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
