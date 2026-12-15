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
- **Motion sensors (T100)**, plug power use ("In Use"), colour bulbs (hue, saturation, white temperature).

## Supported

| Device | |
|---|---|
| Plugs P100/P105/P110/P115/P125… | on/off, In Use from power (energy models) |
| Bulbs and strips L510/L530/L535/L900/L920… | on/off, brightness, colour, white temperature |
| Hubs H100/H200 | S200B/S200D buttons (press, double press, dial), T100 motion |
| Kasa (older, no login) HS1xx/KP1xx/KL1xx… | on/off, brightness, colour |
| Cameras C1xx/C2xx | planned |

Devices must use local "KLAP" login (all current firmware). Keep **Tapo app → Me → Third-Party
Services → Third-Party Compatibility** switched on.

## Switching from homebridge-kasa-python

Accessories get the same HomeKit identity as in homebridge-kasa-python, so rooms, scenes and
automations survive. Replace the `KasaPython` block with a `TapoHub` block that keeps its `_bridge`
(same username and port), change `"plugin"`/`"platform"` of that bridge's entries in
`accessories/cachedAccessories.<bridge id>` to `homebridge-tapo-hub`/`TapoHub`, and restart.

## Setup

1. Install **Tapo Hub** in the Homebridge UI.
2. Open its settings, add your Tapo account (and anyone else's who shares devices with you).
3. Press **Find devices on my network**, untick anything you don't want in Home, press **Save**, restart.

### Using the dial in automations

HomeKit automations can't change brightness "a bit more", so the plugin does it for you:
choose a target under *Buttons → Turning the dial*. For targets from other plugins, Homebridge must run
in insecure mode (*Homebridge settings → Homebridge insecure mode*, or `-I`).

**Matter fast lane (beta):** with Homebridge 2.x and a hub that is in Apple Home through Matter, the hub can send
dial turns straight to the plugin as they happen instead of 1–3 s late. See the docs (Configuration → Matter fast lane).

## Documentation

https://pirates-killer.github.io/homebridge-tapo-hub/: setup, buttons and dial, shared accounts,
every option, and how it works inside.

## Credits

Protocol knowledge from the open-source Tapo community: see [NOTICE](NOTICE). Not affiliated with TP-Link.

## Licence

Apache-2.0
