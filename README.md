# homebridge-tapo-hub

Tapo and Kasa plugs, bulbs, hub buttons and sensors in Apple Home: **local, fast and simple**.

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
- **Plug power in Apple Home (Matter, beta).** Energy plugs can show live watts on their tile (iOS 27+)
  and appear in Apple Home's Energy view (iOS 27.3+). One tick in the settings page.
- **Faster, smoother dial (Matter, beta).** The hub can send dial turns straight to the plugin as they
  happen, and dimming fades smoothly between steps.
- **Motion sensors (T100)**, plug power use ("In Use"), colour bulbs (hue, saturation, white temperature).

## Supported

| Device | |
|---|---|
| Plugs P100/P105/P110/P115/P125… | on/off, In Use from power (energy models); watts and kWh in Apple Home through Matter |
| Bulbs and strips L510/L530/L535/L900/L920… | on/off, brightness, colour, white temperature |
| Hubs H100/H200 | S200B/S200D buttons (press, double press, dial), T100 motion |
| Kasa (older, no login) HS1xx/KP1xx/KL1xx… | on/off, brightness, colour |
| Cameras C1xx/C2xx | planned |

Devices must use local "KLAP" login (all current firmware). Keep **Tapo app → Me → Third-Party
Services → Third-Party Compatibility** switched on.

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

**Faster dial (Matter fast lane, beta):** with Homebridge 2.x and a hub that is in Apple Home through Matter, the hub
can send dial turns straight to the plugin as they happen instead of 1–3 s late. See the docs (Configuration → Matter fast lane).

### Power in Apple Home (Matter, beta)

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
