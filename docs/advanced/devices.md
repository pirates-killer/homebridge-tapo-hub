# Supported devices <span class="badge adv">advanced</span>

What stands behind each device, honestly:

| Label | Meaning |
|---|---|
| **Tested** | Somebody uses it with Tapo Hub on a real device. |
| **Checked** | Tapo Hub was run against recordings of the answers of a real device (made by the python-kasa community). It appears correctly and switches there; nobody has confirmed it at home yet. |
| **Built from the app** | Built from what the Tapo or Kasa app sends, and tested with a simulated device only. |

The garage door, robot vacuums and the switches of cameras are called **experimental** in the settings until an owner has confirmed them.

If you have a device that isn't *Tested*, please [tell us how it goes](https://github.com/pirates-killer/homebridge-tapo-hub/issues), also
when it just works.

## Tapo

| Type | Models | In Apple Home | Status |
|---|---|---|---|
| Plugs | P100, P105, P110, P115, P110M, P125M, TP10, TP15… | Outlet, *In Use* from power; watts and kWh with [Matter](advanced/matter-power.md) (models with a meter) | **Tested**: P110. Checked: the others |
| Power strips | P210M, P300, P304M, P306, P316M, TP25; P400M | One outlet per socket ([more](guide/relays.md)) | Checked; P400M: built from the app |
| Dimmer plug | P135 | Light with brightness | Checked |
| Switch module | S112 | Two switches, or a window covering in roller mode ([more](guide/relays.md)) | **Tested**: switch mode. Roller mode: built from the app |
| Relay module | S110E | Outlet, power with Matter; or a [garage door](guide/home-app.md) | Built from the app |
| Wall switches | S500, S505, TS15; with several buttons | Outlet; with several buttons a switch per button | Checked: S500, S505, TS15. Several buttons: built from the app |
| Wall dimmers | S500D, S505D, S515D; TS25 | Light with brightness | Checked; TS25: built from the app |
| Bulbs | L510, L530, L535, L630, L430… | Light: brightness, colour, white, [Adaptive Lighting](guide/home-app.md) | **Tested**: L510E, L530E. Checked: the others |
| Light strips | L900, L920, L930 | Light, one colour for the whole strip (no effects) | Checked |
| Two-part lamp | L730 | Two lights: the white one and the coloured one | Checked |
| Hub | H100 | Hosts the devices below; its siren as a switch if you want ([option](advanced/config.md)) | **Tested** (siren: built from the app) |
| Hub with infrared | H110 | Like an H100; the keys of its infrared remotes as switches | Built from the app and [tapo](https://github.com/mihai-dinculescu/tapo), which works with a real one |
| Hub with cameras | H200, H500 | The same, **without buttons**: this hub doesn't hand out presses | Checked: H200. H500: built from the app |
| Buttons on an H100 | S200B, S200D | Programmable switch, battery | **Tested** |
| Motion | T100 | Motion sensor, battery | **Tested** |
| Door and window | T110 | Contact sensor, battery | Checked |
| Water leak | T300 | Leak sensor, battery | Checked |
| Temperature and humidity | T310, T315 | Two sensors, battery | Checked |
| Presence | mmWave sensor on a hub | Occupancy sensor, light sensor | Built from the app |
| Battery switches | S210, S220 | Switch, one per button | Checked |
| Radiator valves | KE100, KE110 | Thermostat (heat or off) | Checked |
| Robot vacuums | RV20, RV30 | Switch (on: clean, off: back to the dock) or a vacuum with Matter; battery | Checked: what it reports. Its logins inside HTTPS: simulated |
| Chime | D100C | Switch that rings it once | Built from the app |
| Door locks | DL110… | Lock that **only shows** locked, unlocked or jammed, and its battery | Built from the app |
| Cameras | C100, C110, C200, C210, C220, C310, TC60… | Live view with sound, snapshots, motion, HomeKit Secure Video; [privacy, lamp, siren, positions …](guide/cameras.md) as switches if you want | **Tested**: C200 (1080p), C110 (up to 2304×1296). Larger pictures (C320WS, C520WS, C530WS…): not confirmed. The switches: built from the app |
| Wired doorbells | D130… | Video doorbell; its button rings in Home | Built from the app; the button from Home Assistant's Tapo Control |

## Kasa

Both with older firmware (no login) and newer firmware (your TP-Link account).

| Type | Models | In Apple Home | Status |
|---|---|---|---|
| Plugs | HS100, HS103, HS105, HS110, KP100, KP105, KP115, KP125, KP125M, EP10, EP25, KP401… | Outlet, *In Use* from power; watts and kWh with Matter (models with a meter) | Checked |
| Power strips and double plugs | HS107, HS300, KP200, KP303, KP400, EP40, EP40M | One outlet per socket | Checked |
| Wall switches | HS200, HS210, KS200, KS200M, KS205 | Outlet (as in homebridge-kasa-python) | Checked |
| Dimmers | HS220, KP405, KS220, KS220M, KS225, KS230, ES20M | Light with brightness | Checked |
| Fan switch | KS240 | A light and a fan with four speeds | Checked |
| Bulbs | KL110, KL120, KL125, KL130, KL135, KL50, KL60, LB100–LB130 | Light | **Tested**: KL130. Checked: the others |
| Light strips | KL400, KL420, KL430 | Light, one colour for the whole strip | Checked |
| Hub | KH100 | Hosts the hub devices above | Checked |

## Not supported

| Device | Why |
|---|---|
| Buttons (S200B, S200D) on an H200 or H500 | The hub keeps the presses to itself; no program can read them on the home network. Use an H100. |
| Cameras and battery doorbells on a hub, and battery doorbells such as the TD21 | They have no Camera Account, which is what other programs need for video. |
| DL100 door lock | It asks TP-Link's cloud for every login; Tapo Hub works on your own network only. |
| Unlocking a door | Left out on purpose until owners have confirmed the lock on real doors. |
| Coloured zones of a light strip | Apple Home has one colour per light. |
| Motion and light sensor of the KS200M, KS220M, ES20M | They only give a reading of this very moment: asked every few seconds, most movements would be missed. |
| Talking through a camera | Not built yet. |
| Kasa cameras and doorbells (EC60, KC410S, KD110…) | Another protocol, and no ONVIF. |
| Routers and range extenders | — |

## Which logins work

| Login | Used by | In Tapo Hub |
|---|---|---|
| KLAP | Most devices, while **Me → Third-Party Services → Third-Party Compatibility** is on in the Tapo app | **Tested** |
| None | Kasa with older firmware | **Tested** |
| TPAP, the new one | Newer firmware with that switch off; some robot vacuums | **Tested**: P110 (firmware 1.4.8), L510E (1.4.1), L530E (1.4.4), H100 (1.7.10) |
| Camera login | H200, H500, the switches of a camera | Simulated only |
| TPAP for cameras | The same, with newer firmware | Simulated only. On a real C200 (firmware 1.5.7) the first step works; a complete login is still to be seen |
| Older login (AES) | Old firmware | Simulated only, and **only for devices you allow it for** ([why](developer/protocol.md)) |

If one login doesn't work, change Third-Party Compatibility to the other position: Tapo Hub then uses the other login by itself.

**Dimmers from an older version:** a dimmer that is already in Apple Home as an outlet stays one, so your automations keep working.
To get it as a light: untick *In Home* in the plugin settings, save, restart, then tick it again. Its room and automations have
to be set again.
