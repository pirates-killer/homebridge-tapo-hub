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

## Why Tapo Hub?

- **One plugin for all of it.** Tapo plugs, bulbs, light strips, buttons, motion sensors and cameras, plus Kasa plugs, switches and bulbs.
- **Ready in minutes.** Sign in once with your TP-Link account and your devices are found automatically. No config files to edit.
- **Settings that make sense.** Every device has its own box with only its own options. When something doesn't work, it says why and what to do.
- **Local and private.** Your devices are controlled on your own network. Your password isn't sent to TP-Link.
- **Dependable.** Devices that lose Wi-Fi or get a new address come back by themselves, without a restart.
- **Buttons that do more.** Press and double press start any Home automation. The dial dims lights smoothly, and can also adjust fans, speakers,
  thermostats, blinds and more, including accessories from your other Homebridge plugins.
- **Cameras in Apple Home.** Live view with sound, motion alerts and HomeKit Secure Video, light enough for a Raspberry Pi.
- **See your energy use.** Live power and consumption in Apple Home, for plugs that measure it (Matter, iOS 27 or newer).
- **Adaptive Lighting.** Cooler light by day, warmer in the evening, for lamps with adjustable white.
- **Made for the whole household.** Devices that belong to somebody else's account work too, once that account is added.
- **Easy to switch.** Coming from homebridge-kasa-python? One button moves your devices, and rooms, scenes and automations can stay as they are.
- **Open about testing.** The [device list](https://pirates-killer.github.io/homebridge-tapo-hub/#/advanced/devices) shows which models are tested, in which version.

**For example, with your Tapo and Kasa devices:**

- *"Turn the dial to dim the living room lights."*
- *"Switch on the hallway light when somebody walks by."*
- *"Tell me when the camera sees something, and let me watch the recording."*
- *"How much power is the washing machine using right now?"*
- *"Make the lights warmer in the evening."*

**And with your other Homebridge plugins:**

- *"Turn the dial to dim my Hue or Govee lights."*
- *"Turn the dial to set the Nest thermostat."*
- *"Use a dial for the fan speed or the blinds."*
- *"Press the button at the door and the car starts cooling."*
- *"Double press and the robot vacuum starts."*

The brands are only examples, and not all of them have been tried. The dial can adjust whatever your plugins show as adjustable: choose it from a list
in the settings. For that, Homebridge has to run in *insecure mode* ([what that means](https://pirates-killer.github.io/homebridge-tapo-hub/#/advanced/dial)). A press can start anything that a Home automation can.

## Supported

**Works now** (the normal version, 0.3)

| Device | In Apple Home |
|---|---|
| Plugs P100/P105/P110/P115/P125M…, wall switches S500/S505 | on/off, In Use from power; watts and kWh through Matter (models with a meter) |
| Bulbs and light strips L510/L530/L535/L630/L900/L920… | on/off, brightness, colour, white temperature; Adaptive Lighting where the white can be adjusted |
| Hub H100 (not the H200) | S200B/S200D buttons (press, double press, dial), T100 motion |
| Cameras C1xx/C2xx/C3xx, TC | live view with sound, snapshots, motion, HomeKit Secure Video (Camera Account) |
| Kasa plugs, switches and bulbs HS1xx/HS2xx/KP1xx/KL1xx… (older firmware, no login) | on/off, brightness, colour |

**In the beta** (1.0.0, choose the newest version with *beta* under *Manage Version* in the Homebridge UI). **We are looking for testers!**

| Device | In Apple Home |
|---|---|
| **TP-Link's new login (TPAP)** | works with Third-Party Compatibility on or off; tested on a P110, L510E, L530E and H100 |
| S112 module, S110E | two switches or a roller shutter (S112), one outlet (S110E); watts and kWh through Matter |
| Power strips, Tapo and Kasa | an outlet per socket; watts and kWh through Matter (models with a meter) |
| On an H100 hub | also doors, water leaks, temperature and humidity (T310, T315), presence, battery switches, radiator valves |
| Hubs H200 and H500 | the same, without buttons |
| Dimmers, fan switch, L730, Kasa light strips | brightness, speed, both lamps, colour |
| Kasa with newer firmware | as with the older one, with your TP-Link account |
| Robot vacuums, chime, door locks | start and dock, ring, locked or not (read only) |

Not every model was tested on a real one. The [device list](https://pirates-killer.github.io/homebridge-tapo-hub/#/advanced/devices) says for each model and version
whether it is *tested*, *checked* against recordings of a real one, or *built from the app*. Something missing, or do you want to help test?
[Tell us](https://github.com/pirates-killer/homebridge-tapo-hub/issues).

With the normal version, keep **Tapo app → Me → Third-Party Services → Third-Party Compatibility** switched on: newer firmware refuses it
otherwise. The beta works either way (only H200 and H500 hubs and the privacy switch of cameras need it on).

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
