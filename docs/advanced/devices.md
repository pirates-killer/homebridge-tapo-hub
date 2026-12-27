# Supported devices <span class="badge adv">advanced</span>

What works depends on the version of Tapo Hub:

| Version | | How to get it |
|---|---|---|
| **0.3** | [Works now](advanced/devices.md?id=works-now) | The normal version |
| **1.0.0** <span class="badge beta">beta</span> | [Nearly every Tapo and Kasa device](advanced/devices.md?id=in-the-beta-100), and TP-Link's new login | [Trying a beta version](guide/relays.md?id=trying-a-beta-version) |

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
| Bulbs | L510, L530, L535, L630, L430 | Light: brightness, colour, white (when the bulb has them), [Adaptive Lighting](guide/home-app.md) from 0.3.5 (tested: L530E, KL130) | **Tested**: L510E, L530E. Checked: the others |
| Light strips | L900, L920, L930 | Light, one colour for the whole strip (no effects) | Checked |
| Hub | H100 | Hosts the buttons and motion sensors | **Tested** |
| Buttons on an H100 | S200B, S200D | Programmable switch, battery; the dial can [dim lights](guide/buttons.md) | **Tested** |
| Motion sensor on an H100 | T100 | Motion sensor, battery | **Tested** |
| Cameras | C100, C110, C200, C210, C220, C310, TC60… | Live view with sound, snapshots, motion, [HomeKit Secure Video](guide/cameras.md) (Camera Account) | **Tested**: C200 (1080p), C110 (up to 2304×1296). Larger pictures (C320WS, C520WS, C530WS…): not confirmed |
| Kasa plugs and switches | HS100, HS103, HS105, HS110, HS200, HS210, KP100, KP105, KP115, KP125, KP401, KS200, EP10, EP25 | Outlet | Checked |
| Kasa bulbs | KL110, KL120, KL125, KL130, KL135, KL50, KL60, LB100, LB110, LB130 | Light: brightness, colour, white (when the bulb has them) | **Tested**: KL130. Checked: the others |
| Kasa dimmers | HS220, KP405, KS220, KS225, KS230, ES20M | Outlet: on and off, no brightness yet | Checked |
| Kasa models with the Tapo protocol | KP125M, KS205, and newer versions of the EP25 and HS200 | Outlet | Checked |

**Logins:** this version needs **Me → Third-Party Services → Third-Party Compatibility** switched **on** in the Tapo app; newer firmware refuses it
otherwise. The [beta](advanced/devices.md?id=which-logins-work) also works with it off. The Kasa devices above work with older firmware that needs no login.
The settings page tells you when a device uses another method, and what to do.

## In the beta (1.0.0)

<span class="badge beta">beta 1.0.0</span> Everything above, plus the devices below. **Most of them have not been tried on a real one at home yet, so we are looking for testers.** Do you
have one? Please [tell us how it goes](https://github.com/pirates-killer/homebridge-tapo-hub/issues), also when it just works. You can go back to the normal version at any
time, and the devices you have now keep their place in Apple Home.

| Type | Models | In Apple Home | Status |
|---|---|---|---|
| Switch module | S112 | Two switches, or a window covering in roller mode ([more](guide/relays.md)) | **Tested**: switch mode. Roller mode: built from the app |
| Relay module | S110E | Outlet; watts and kWh through [Matter](advanced/matter-power.md); or a [garage door](guide/home-app.md) | Built from the app |
| Power strips | P210M, P300, P304M, P306, P316M, TP25, EP40M; P400M | One outlet per socket ([more](guide/relays.md)) | Checked; P400M: built from the app |
| Wall switches with several buttons | | One switch per button | Built from the app |
| Door and window | T110 | Contact sensor, battery | Checked |
| Water leak | T300 | Leak sensor, battery | Checked |
| Temperature and humidity | T310, T315 | Two sensors, battery | Checked |
| Presence | mmWave sensor on a hub | Occupancy sensor, light sensor | Built from the app |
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
| Robot vacuums | RV20, RV30 | Switch (on: clean, off: back to the dock) or a vacuum with Matter; battery | What it reports: checked. Commands: simulated |
| Chime | D100C | Switch that rings it once | Built from the app |
| Door locks | DL110… | Lock that **only shows** locked, unlocked or jammed, and its battery | Built from the app |
| Wired doorbells | D130… | Video doorbell; its button rings in Home | Built from the app; the button from Home Assistant's Tapo Control |
| Switches of cameras | | Privacy, lamp, siren, tracking, saved positions, [if you want them](guide/cameras.md) | Built from the app |
| Hub with infrared | H110 | Like an H100; the keys of its infrared remotes as switches | Built from the app and [tapo](https://github.com/mihai-dinculescu/tapo), which works with a real one |
| Light effects | L530, L535, L630; L900, L920, L930 | [Switches in the light](guide/home-app.md) | Checked |
| Status lights | plugs, switches, hubs | [One switch for all of them](guide/home-app.md) | Checked |

## Which logins work

TP-Link has been changing the local login of its devices with firmware updates. The beta knows the new one, and changes over by itself.

| Login | Used by | Normal version (0.3) | <span class="badge beta">beta 1.0.0</span> |
|---|---|---|---|
| None | Kasa with older firmware | **Tested** | **Tested** |
| KLAP, the usual one | Most devices, while Third-Party Compatibility is on | **Tested** | **Tested** |
| TPAP, the new one | Newer firmware, while Third-Party Compatibility is off; some robot vacuums | No | **Tested**: P110 (firmware 1.4.8), L510E (1.4.1), L530E (1.4.4), H100 (1.7.10) |
| KLAP around the Kasa commands | Kasa with newer firmware | No | Checked |
| Camera login | H200, H500, the privacy switch of cameras; needs Third-Party Compatibility on | No | Simulated only |
| Older login (AES) | Old firmware | No | Simulated only, and only for devices you allow it for |

## Not supported

Not in the beta either:

| Device | Why |
|---|---|
| Buttons (S200B, S200D) on an H200 or H500 | The hub keeps the presses to itself; no program can read them on the home network. Use an H100. |
| Cameras and battery doorbells on a hub, and battery doorbells such as the TD21 | They have no Camera Account, which is what other programs need for video. |
| DL100 door lock | It asks TP-Link's cloud for every login; Tapo Hub works on your own network only. |
| Unlocking a door | Left out on purpose until owners have confirmed the lock on real doors. |
| Coloured zones of a light strip | Apple Home has one colour per light. |
| Kasa cameras and doorbells (EC60, KC410S, KD110…) | Another protocol, and no ONVIF. |
