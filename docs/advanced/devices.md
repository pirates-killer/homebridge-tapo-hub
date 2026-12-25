# Supported devices <span class="badge adv">advanced</span>

What works depends on the version of Tapo Hub:

| Version | | How to get it |
|---|---|---|
| **0.3** | [Works now](advanced/devices.md?id=works-now) | The normal version |
| **0.5.0** <span class="badge beta">beta</span> | Everything above, plus [relays and power strips](advanced/devices.md?id=in-the-beta-050) | [Trying a beta version](guide/relays.md?id=trying-a-beta-version) |
| **1.0.0** <span class="badge soon">not available yet</span> | Everything above, plus [nearly every other Tapo and Kasa device](advanced/devices.md?id=coming-in-100) | Not yet: it is built, and we are still testing it |

And how sure we are of each device:

| Label | Meaning |
|---|---|
| **Tested** | Somebody uses it with Tapo Hub on a real device. |
| **Checked** | That version was run against recordings of a real device's answers (made by the python-kasa community): it appears and switches. Nobody has confirmed it at home yet. |
| **Built from the app** | Built from what the Tapo or Kasa app does, and tested with a simulated device only. |

Do you have a device that isn't *Tested*? Please [tell us how it goes](https://github.com/pirates-killer/homebridge-tapo-hub/issues), also when it
just works.

## Works now

The normal version, 0.3.

| Type | Models | In Apple Home | Status |
|---|---|---|---|
| Plugs | P100, P105, P110, P110M, P115, P116M, P125M, TP10, TP15 | Outlet, *In Use* from power; watts and kWh through [Matter](advanced/matter-power.md) (models with a meter) | **Tested**: P110. Checked: the others |
| Wall switches | S500, S505, TS15 | Outlet | Checked |
| Dimmers | P135, S500D, S505D, S515D | Outlet: on and off, no brightness yet | Checked |
| Bulbs | L510, L530, L535, L630, L430 | Light: brightness, colour, white (when the bulb has them), [Adaptive Lighting](guide/home-app.md) from 0.3.5 (only simulated so far) | **Tested**: L510E, L530E. Checked: the others |
| Light strips | L900, L920, L930 | Light, one colour for the whole strip (no effects) | Checked |
| Hub | H100 | Hosts the buttons and motion sensors | **Tested** |
| Buttons on an H100 | S200B, S200D | Programmable switch, battery; the dial can [dim lights](guide/buttons.md) | **Tested** |
| Motion sensor on an H100 | T100 | Motion sensor, battery | **Tested** |
| Cameras | C100, C110, C200, C210, C220, C310, TC60… | Live view with sound, snapshots, motion, [HomeKit Secure Video](guide/cameras.md) (Camera Account) | **Tested**: C200 (1080p), C110 (up to 2304×1296). Larger pictures (C320WS, C520WS, C530WS…): not confirmed |
| Kasa plugs and switches | HS100, HS103, HS105, HS110, HS200, HS210, KP100, KP105, KP115, KP125, KP401, KS200, EP10, EP25 | Outlet | Checked |
| Kasa bulbs | KL110, KL120, KL125, KL130, KL135, KL50, KL60, LB100, LB110, LB130 | Light: brightness, colour, white (when the bulb has them) | **Tested**: KL130. Checked: the others |
| Kasa dimmers | HS220, KP405, KS220, KS225, KS230, ES20M | Outlet: on and off, no brightness yet | Checked |
| Kasa models with the Tapo protocol | KP125M, KS205, and newer versions of the EP25 and HS200 | Outlet | Checked |

**Which login a device uses matters too.** Tapo devices must offer the local login called KLAP. Newer firmware only does while
**Me → Third-Party Services → Third-Party Compatibility** is on in the Tapo app. The Kasa devices above work with older firmware that needs no login. The settings
page tells you when a device uses another method, and what to do.

## In the beta (0.5.0)

<span class="badge beta">beta 0.5.0</span> Everything above, plus:

| Type | Models | In Apple Home | Status |
|---|---|---|---|
| Switch module | S112 | Two switches, or a window covering in roller mode ([more](guide/relays.md)) | **Tested**: switch mode. Roller mode: built from the app |
| Relay module | S110E | Outlet; watts and kWh through [Matter](advanced/matter-power.md) | Built from the app |
| Power strips | P210M, P300, P304M, P306, P316M, TP25, EP40M; P400M | One outlet per socket ([more](guide/relays.md)) | Checked; P400M: built from the app |
| Wall switches with several buttons | | One switch per button | Built from the app |

In 0.3 these show up as one tile that does nothing.

## Coming in 1.0.0

<span class="badge soon">not available yet</span> **You can't install 1.0.0 yet.** It is built and passes our own tests, but none of the devices below has been
tried on a real one at home. There is no date: it comes when we trust it. If you have one of these and want to help test, please
[tell us which](https://github.com/pirates-killer/homebridge-tapo-hub/issues).

| Type | Models | In Apple Home | Status |
|---|---|---|---|
| Door and window | T110 | Contact sensor, battery | Checked |
| Water leak | T300 | Leak sensor, battery | Checked |
| Temperature and humidity | T310, T315 | Two sensors, battery | Checked |
| Presence | mmWave sensor on a hub | Occupancy sensor | Built from the app |
| Battery switches | S210, S220 | Switch, one per button | Checked |
| Radiator valves | KE100, KE110 | Thermostat (heat or off) | Checked |
| Siren of the H100 | | Switch, if you want it | Built from the app |
| Hubs with cameras | H200, H500 | Hosts the same sensors and valves, **without buttons** | Checked: H200. H500: built from the app |
| Dimmers | P135, S500D, S505D, S515D, TS25; Kasa HS220, KP405, KS220, KS225, KS230, ES20M | Light with brightness | Checked; TS25: built from the app |
| Two-part lamp | L730 | Two lights: the white one and the coloured one | Checked |
| Fan switch | KS240 | A light and a fan with four speeds | Checked |
| Kasa power strips and double plugs | HS107, HS300, KP200, KP303, KP400, EP40 | One outlet per socket | Checked |
| Kasa light strips | KL400, KL420, KL430 | Light, one colour for the whole strip | Checked |
| Kasa with newer firmware | any that needs a login | As above | Checked |
| Robot vacuums | RV20, RV30 | Switch (on: clean, off: back to the dock), battery | What it reports: checked. Commands: simulated |
| Chime | D100C | Switch that rings it once | Built from the app |
| Door locks | DL100, DL110… | Lock that **only shows** locked, unlocked or jammed, and its battery | Built from the app |
| Wired doorbells | D130… | Like a camera, without the bell button | Built from the app |
| Privacy mode of cameras | | Switch, if you want it | Built from the app |

It also brings the newer login (TPAP), for devices with Third-Party Compatibility switched off. That one is **tested** on real
devices: P110, L510E, L530E and an H100.

## Not supported

Not in 1.0.0 either:

| Device | Why |
|---|---|
| Buttons (S200B, S200D) on an H200 or H500 | The hub keeps the presses to itself; no program can read them on the home network. Use an H100. |
| Cameras and battery doorbells on a hub, and battery doorbells such as the TD21 | They have no Camera Account, which is what other programs need for video. |
| Unlocking a door | Left out on purpose until owners have confirmed the lock on real doors. |
| Light effects and coloured zones | Apple Home has nothing to show them with. |
| Kasa cameras and doorbells (EC60, KC410S, KD110…) | Another protocol, and no ONVIF. |
