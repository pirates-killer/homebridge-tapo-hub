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
- **Ready for new firmware.** TP-Link's new local login (TPAP) works, with Third-Party Compatibility on or off.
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

| Device | In Apple Home |
|---|---|
| Plugs, power strips, wall switches (Tapo and Kasa) | an outlet or switch for every socket or button; watts and kWh through Matter where measured |
| Bulbs, light strips, dimmers, fan switch | brightness, colour, white, Adaptive Lighting |
| S112 module | two switches, or a roller shutter with position |
| On an H100 hub | buttons (press, double press, dial), motion, doors, water leaks, temperature, presence, battery switches, radiator valves |
| On an H200 hub | the same, without buttons |
| Robot vacuums, chime, door locks | start and dock, ring, locked or not (read only) |
| Cameras C1xx/C2xx/C3xx, TC, wired doorbells | live view with sound, snapshots, motion, HomeKit Secure Video (Camera Account) |

**Not everything was tested on a real device.** The [device table](https://pirates-killer.github.io/homebridge-tapo-hub/#/advanced/devices)
says for each one whether it is *tested*, *checked* against recordings of a real one, or *built from the app*.

**TP-Link's new login (TPAP) works.** Newer firmware uses it while *Tapo app → Me → Third-Party Services → Third-Party Compatibility* is
off. Tapo Hub signs in either way and follows by itself when you change the switch. It is tested on a P110, L510E, L530E and H100. Only the
H200 and H500 hubs and the privacy switch of cameras still need Third-Party Compatibility on.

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
