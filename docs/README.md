# Tapo Hub for Homebridge

Tapo and Kasa plugs, bulbs, hub buttons, sensors and cameras in Apple Home: **local, fast and simple**.

Sign in once with the account you use in the Tapo app. Every device on your network is found by
itself. Your password is only used on your network to log in to your devices; it is never sent to
TP-Link.

<div class="persona-grid">
<a class="persona" href="#/guide/requirements">
<strong>I just want it working</strong>
<p>Install, sign in, press <em>Find devices</em>. A checklist shows the way. About five minutes.</p>
<p class="go">Getting started →</p>
</a>
<a class="persona" href="#/advanced/config">
<strong>I like to fine-tune</strong>
<p>Every option, supported models, dial targets, special networks.</p>
<p class="go">Configuration →</p>
</a>
<a class="persona" href="#/developer/architecture">
<strong>I write code</strong>
<p>How it works inside, the Tapo local protocol, tests and releases.</p>
<p class="go">Developers →</p>
</a>
</div>

## Why Tapo Hub?

- **Ready in minutes**: sign in once, and your devices are found automatically. No config files to edit.
- **Settings that make sense**: every device has its own box, which says what to do when something is wrong.
- **One home, several accounts**: add everyone's TP-Link account, and each device finds [the one it belongs to](guide/accounts.md).
- **Local and private**: your devices are controlled on your own network.
- **Buttons that do more**: the [dial](guide/buttons.md) dims lights, and can also adjust fans, speakers, thermostats and blinds, including those of your other plugins.
- **More of the Tapo app** <span class="badge beta">beta 1.0.0</span>: [bulb modes, status lights, child lock, infrared keys and camera switches](guide/home-app.md#more-switches-per-device), each with its own tick.
- **Cameras** with [HomeKit Secure Video](guide/cameras.md), and [live watts and energy use](advanced/matter-power.md) in Apple Home, even for plugs that don't support Matter themselves.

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
in the settings. For that, Homebridge has to run in *insecure mode* ([what that means](advanced/dial.md)). A press can start anything that a Home automation can.

## What it does

- **Plugs** (P100, P110, P115…): on/off, and *In Use* from the power the plug measures.
- **Plug power in Apple Home** *(Matter)*: live watts on the tile (iOS 27+) and the Energy view
  (iOS 27.3+), one tick per plug or for all of them.
- **TP-Link's new login (TPAP)** <span class="badge beta">beta 1.0.0</span>: works with Third-Party Compatibility on or off
  ([which logins work](advanced/devices.md?id=which-logins-work)).
- **S112 relays, roller shutters and power strips** <span class="badge beta">beta 1.0.0</span> (P304M, P316M…): every relay or socket on its own
  ([more, and what is tested](guide/relays.md)).
- **Bulbs and light strips** (L510, L530, L900…): on/off, brightness, colour, white temperature and Adaptive Lighting.
- **Hub H100**: **S200 buttons** (press, double press, and the dial) and **T100 motion sensors**.
  The dial dims smoothly, and with the *faster dial* (Matter) turns arrive as you turn.
- **Cameras** (C100, C200, C210, C310, TC60…): live view with sound, snapshots, motion and
  **HomeKit Secure Video**, all local through the camera's Camera Account. Video is passed through
  untouched, so even a Raspberry Pi barely notices.
- **Older Kasa devices** (HS, KP, KL… with firmware that needs no login): on/off, brightness, colour.
- **Several accounts**: devices someone shares with you (a partner, family) work too.
- **Never gives up**: a device that drops off Wi-Fi is retried until it is back, and found again if
  its address changes.
- **Coming from homebridge-kasa-python?** One button moves your devices, and the Home app keeps
  their rooms, scenes and automations.

What works with your model, in which version, and how well it was tested: [supported devices](advanced/devices.md).

**In the** <span class="badge beta">beta 1.0.0</span>: nearly every other Tapo and Kasa device. Door, leak, temperature and presence sensors, radiator valves, the H200
hub, dimmers with brightness, newer Kasa firmware, power strips, robot vacuums, and door locks (state only).
**We are looking for testers**: [how to try it](guide/relays.md?id=trying-a-beta-version), and [tell us how it goes](https://github.com/pirates-killer/homebridge-tapo-hub/issues).

## Not affiliated with TP-Link

Tapo Hub is an independent project. TP-Link, Tapo and Kasa are trademarks of TP-Link Systems Inc.
