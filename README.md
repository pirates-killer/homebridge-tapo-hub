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

Tapo and Kasa in Apple Home, all in one plugin: **local, fast and simple**. Sign in once, and your devices are found by themselves.

## What makes it special

🎛️ **A dial for your whole home.** Turn an S200 button to dim the lights smoothly, or to adjust fans, speakers, thermostats and blinds, also those of your *other* Homebridge plugins. The hub reports turns 1–3 seconds late; our [Matter fast lane](https://pirates-killer.github.io/homebridge-tapo-hub/#/advanced/matter-fast-lane) gets them while you turn.

✨ **The parts of the Tapo app that Apple Home doesn't have.** [Tick what you want](https://pirates-killer.github.io/homebridge-tapo-hub/#/guide/home-app?id=more-switches-per-device), one by one: the *Party* and *Relax* modes of a bulb, the last effect of a light strip, one *Status Lights* switch that makes all those small lights go dark at night, child lock and boost of a radiator valve, the keys of an infrared remote, the siren, tracking and viewpoints of a camera.

👨‍👩‍👧 **One home, several accounts.** Your partner's lamps, your parents' plugs, your own hub: add everyone's TP-Link account, and each device finds [the account it belongs to](https://pirates-killer.github.io/homebridge-tapo-hub/#/guide/accounts) by itself. No sharing back and forth.

⚡ **Live watts in Apple Home, even for plugs without Matter.** A P110 doesn't speak Matter; Tapo Hub does it for the plug. Plugs that measure power show their watts on the tile and in the Energy view, [no new hardware needed](https://pirates-killer.github.io/homebridge-tapo-hub/#/advanced/matter-power). Tick them, restart, scan the code: done. Needs Homebridge 2 and iOS 27 or newer.

📹 **Cameras with HomeKit Secure Video, light on your computer.** Live view with sound, motion alerts and recordings. The video is passed on as it is: with a C200 on a Raspberry Pi 5, being ready to record all day takes under 5 % of one processor core.

🔐 **Ready for TP-Link's new login.** It works with Third-Party Compatibility on *or* off, and follows within seconds when you change it. No restart.

🧭 **A settings page that tells you what to do.** A checklist to start with, a box for every device with only its own options, and plain words when something is wrong. No config files.

🏠 **Private.** Everything stays on your own network. Your password is never sent to TP-Link, and the camera's password is kept out of the process list.

🔁 **Migrate from homebridge-kasa-python with one button.** Rooms, scenes and automations can stay as they are, and there is a way back.

<p align="center">
  <img src="https://raw.githubusercontent.com/pirates-killer/homebridge-tapo-hub/main/docs/images/settings-options.png" width="440" alt="The settings page: every device has its own box, and each option says what it adds to Apple Home">
</p>

**And also:** Adaptive Lighting · devices that lose Wi-Fi or change their address come back by themselves · an [open list](https://pirates-killer.github.io/homebridge-tapo-hub/#/advanced/devices) of what is tested and what is not.

**For example, with your Tapo and Kasa devices:**

- *"Turn the dial to dim the living room lights."*
- *"Switch on the hallway light when somebody walks by."*
- *"Tell me when the camera sees something, and let me watch the recording."*
- *"How much power is the washing machine using right now?"*
- *"Make the lights warmer in the evening."*
- *"Good night: all status lights off."*
- *"Movie time: put the lamp on Relax."*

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
| On an H200 or H500 hub | the same, without buttons |
| On an H110 hub | the same as an H100, plus the keys of its infrared remotes |
| Robot vacuums, chime, door locks | start, pause and dock, ring, locked or not (read only) |
| S110E | a switch, or a garage door together with a door sensor |
| Cameras C1xx/C2xx/C3xx, TC, wired doorbells | live view with sound, snapshots, motion, HomeKit Secure Video (Camera Account) |

**Not everything was tested on a real device.** The [device table](https://pirates-killer.github.io/homebridge-tapo-hub/#/advanced/devices)
says for each one whether it is *tested*, *checked* against recordings of a real one, or *built from the app*. The garage door, robot vacuums and the
switches of cameras are **experimental** until somebody confirms them on a real device. Do you have one?
[Tell us how it goes](https://github.com/pirates-killer/homebridge-tapo-hub/issues/new/choose), also when it just works.

**TP-Link's new login (TPAP) works.** Newer firmware uses it while *Tapo app → Me → Third-Party Services → Third-Party Compatibility* is
off. Tapo Hub signs in either way and follows by itself when you change the switch. It is tested on a P110, L510E, L530E and H100. The
switches of cameras (privacy, lamp …) need Third-Party Compatibility on.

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

## Your passwords and your network

- Everything happens on your own network. Your TP-Link login is only used to sign in to your own devices, never sent to us, and not written to the log.
- Some devices (robot vacuums, H200 and H500 hubs, cameras) are reached over HTTPS with a certificate they made themselves. There is nothing to check
  such a certificate against, so Tapo Hub doesn't. Instead the login proves that it is your device: both sides have to show that they know the password.
- The *older login* (AES) can't prove that. It is off, unless you allow it for a device.
- For the dial to control accessories of other plugins, Tapo Hub reads the bridges and their PIN from Homebridge's own `config.json`. They stay on this computer.
- The button of a doorbell is a message that any device on your network could send, so don't let it open a door.

Found a security problem? Please [report it in private](https://github.com/pirates-killer/homebridge-tapo-hub/security/advisories/new).

## Say hello

Something doesn't work, a device is missing, or you have an idea? [Open an issue](https://github.com/pirates-killer/homebridge-tapo-hub/issues), no question is too small. It also helps
a lot to hear that something *does* work: that's how a device gets marked as tested.

## Thank you

Tapo Hub stands on the work of many others in the open-source Tapo and Kasa community, and on the people who test and report. That includes
[homebridge-kasa-python](https://github.com/ZeliardM/homebridge-kasa-python), the plugin many of us started with. Everyone is named in the
[credits](https://pirates-killer.github.io/homebridge-tapo-hub/#/credits) and in [NOTICE](NOTICE). Not affiliated with TP-Link.

## Licence

Apache-2.0
