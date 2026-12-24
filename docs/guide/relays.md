# Relays, roller shutters and power strips <span class="badge user">everyone</span>

Some Tapo devices hold more than one switch: the **S112** module, power strips such as the **P304M**,
and wall switches with several buttons. Every relay or socket gets its own tile in Apple Home, with its
own name, room and automations.

> **Beta, and not tested on a real device yet.** Nobody on this project owns an S112 or a Tapo power strip.
> This was built from what the Tapo app sends and tested with simulated devices. If you have one, please
> [tell us how it goes](https://github.com/pirates-killer/homebridge-tapo-hub/issues), also when it just works.

## What you get

| Device | In Apple Home |
|---|---|
| S112 in **switch** mode | Two switches. Lights behind it? In the Home app: the tile → settings → *Show As* → Light. |
| S112 in **roller** mode | One window covering: open, close and position in %. |
| Power strips (P300, P304M, P306, P316M, P210M, P400M, TP25…) | One outlet per socket, *In Use* from its power (models with a meter). |
| Wall switches with several buttons | One switch per button. |

- **Names** come from the Tapo app. Relays without a name of their own are numbered.
- A relay you don't need: untick it in the plugin settings (*Devices*).
- **Power (W) and energy (kWh)** of relays and sockets with a meter can show up in Apple Home, the same way as
  for plugs: [Power in Apple Home](advanced/matter-power.md). The S112 measures only in switch mode.
- Coming from 0.3 or older? The one tile that did nothing is replaced by one per relay, so give the new
  tiles their room.

## Roller shutters

- **Calibrate first**, in the Tapo app: the device → *Settings* → *Position Calibration*. Before that the
  shutter only knows open, close and stop, so Tapo Hub rounds a position to fully open or fully closed.
- 0 % is closed, 100 % is open, like in the Tapo app.
- The Home app has no stop button for shutters. Move the slider to change direction, or use an app that
  supports HomeKit's *Hold Position*.
- When the module reports a stuck motor, HomeKit shows an obstruction.

**Changing the work mode** (switch ↔ roller) in the Tapo app is noticed by itself: the old tiles go and the
new ones appear. Their rooms and automations have to be set again.

## The S112 also speaks Matter

You can add an S112 to Apple Home directly with its own Matter code. Use one way or the other, or it shows up
twice. Tapo Hub adds the power readings of switch mode, and needs no Matter pairing for the relays themselves.

## Trying a beta version

In the Homebridge UI: *Plugins* → **Tapo Hub** → the ⋮ menu → *Manage Version* (*Install Alternate Version*
in older ones) → choose the newest version with **beta** in its name → restart. The same menu brings you back to
the normal version.

## Something doesn't work? The relay log

Beta versions write extra lines to the Homebridge log for these devices, marked `[relay log]`: what the
device reports and how it answers each command. Names, ids, addresses and location are left out, so you can post the
lines as they are.

1. Switch the relay (or move the shutter) once in the Home app and once in the Tapo app.
2. Copy the lines with `[relay log]` from the Homebridge log.
3. [Open an issue](https://github.com/pirates-killer/homebridge-tapo-hub/issues) with those lines and say
   what you saw.

In normal versions the log is off; `"relayLog": true` turns it on ([all options](advanced/config.md)).
