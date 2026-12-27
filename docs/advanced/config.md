# All options <span class="badge adv">advanced</span>

The settings page writes everything for you. This page is for people who edit `config.json` by
hand.

```json
{
  "platform": "TapoHub",
  "name": "Tapo Hub",
  "accounts": [
    { "name": "Me", "email": "me@example.com", "password": "secret" },
    { "name": "Partner", "email": "partner@example.com", "password": "secret2" }
  ],
  "devices": [
    { "id": "<device id>", "hidden": true },
    { "id": "<plug id>", "matter": false }
  ],
  "matterAllPlugs": true,
  "matterFastLane": { "enabled": true },
  "buttons": [
    {
      "id": "<button id>",
      "turnButtons": true,
      "rotate": { "mode": "level", "step": 10, "offAtMin": true, "smooth": true, "targets": [{ "type": "tapo", "id": "<device id>" }] }
    }
  ],
  "_bridge": { "username": "0E:AA:BB:CC:DD:EE", "port": 51900, "matter": { "enabled": true } }
}
```

## Platform options

| Option | Default | What it does |
|---|---|---|
| `accounts` | — | TP-Link accounts: `email`, `password`, optional `name`. Each device is matched to its owner. |
| `devices` | — | Per device: `id`, `name` (name in Home on first add), `hidden` (keep out of Home), `matter` (plug or relay: power in Apple Home, overrides `matterAllPlugs`), `keepHomeKit` (keep the HomeKit copy of a Matter plug too), `alarm` (hub: its siren as a switch), the optional switches below, `olderLogin` (allow the older login for this device, [read this first](guide/troubleshooting.md)). |
| `matterAllPlugs` | `false` | Every energy plug shows its power in Apple Home through Matter ([details](advanced/matter-power.md)). Needs `_bridge.matter.enabled`. |
| `matterFastLane` | — | `enabled`, `port` (5560): dial turns straight from the hub ([details](advanced/matter-fast-lane.md)). |
| `buttons` | — | Per S200 button: `id`, `turnButtons`, `rotate` (below). |
| `hosts` | — | Extra IP addresses to check, for networks that block discovery. |
| `pollSeconds` | `3` | How often plugs and bulbs are read (1–60). |
| `buttonPollMs` | `400` | How often hubs are asked for button presses and motion (150–5000). |
| `discoverySeconds` | `120` | How often the network is searched for new or moved devices (min. 30). |
| `sweep` | `true` | Also ask every address of the local network directly (mesh Wi-Fi). |
| `powerThreshold` | `2` | Watts above which a plug shows *In Use*. |
| `relayLog` <span class="badge beta">beta 1.0.0</span> | on in beta versions | What devices with several relays report and answer, in the log ([relay log](guide/relays.md)). Holds no names, ids or addresses. |
| `motionClearSeconds` | `30` | Seconds without motion before a motion sensor clears. |
| `homebridgeConfigPath` | Homebridge's own | Where to find the bridges for [dial targets](advanced/dial.md). |

Device and button ids are shown by the settings page (it writes them for you); they are the ids the
devices report themselves.

## `devices[]`: optional switches
<span class="badge beta">beta 1.0.0</span>

| Option | For | |
|---|---|---|
| `led` | plugs, switches, hubs | `true`: its small light belongs to the *Status Lights* switch |
| `effects` | Tapo bulbs and light strips | the ones to show as switches: `["L1"]` is *Party*, `["L2"]` *Relax*, `["effect"]` the last effect of a strip, `["all"]` all |
| `childLock`, `boost` | radiator valves | `true`: a switch for each |
| `emptyBin`, `findMe` | robot vacuums | `true`: a switch for each |
| `matter` | robot vacuums | `true`: a vacuum in Matter instead of a switch (`keepHomeKit`: keep the switch too) |
| `garage` | S110E in pulse mode | the id of the door sensor |
| `keys` | infrared remotes on an H110 | the keys to show, e.g. `["POWER", "MUTE"]` |
| `doorbell` | H200, H500 | `true`: the button of the doorbell on it |

What they do: [Using it in the Home app](guide/home-app.md).

## `buttons[].rotate`

| Option | Default | What it does |
|---|---|---|
| `mode` | `level` | `level`: step a value. `press`: press a switch per notch. |
| `targets` | — | `level` mode: what to change, a list; every entry moves on each notch ([targets](advanced/dial.md)). The older single `target` is still read. |
| `step` | `10` | `level` mode: change per notch, in % of the range. |
| `offAtMin` | `true` | `level` mode: turning left at the minimum switches off. |
| `smooth` | `true` | `level` mode, Tapo lights: fade between steps instead of jumping. |
| `right`, `left` | — | `press` mode: the switch (or list of switches) pressed per notch in each direction. |

## Cameras

```json
"cameraAccounts": [
  { "name": "Nursery", "username": "camuser", "password": "…" }
],
"cameras": [
  { "mac": "A8:6E:84:00:00:42", "name": "Nursery Cam", "motion": true, "audio": true, "stream": "auto" }
]
```

| Option | Default | |
|---|---|---|
| `cameraAccounts[]` | — | Camera Accounts (Tapo app → camera → Settings → Advanced Settings → Camera Account). Each camera is matched to the one it accepts. |
| `cameras[].mac` | — | The camera this entry is for (MAC address, shown in the settings page). |
| `cameras[].name` | `Tapo <model>` | Name in Apple Home. |
| `cameras[].hidden` | `false` | Keep the camera out of Apple Home. |
| `cameras[].privacy`, `light`, `siren`, `tracking` <span class="badge beta">beta 1.0.0</span> | `false` | Privacy Mode, floodlight, Siren and Auto Tracking as switches ([details](guide/cameras.md)). |
| `cameras[].positions` <span class="badge beta">beta 1.0.0</span> | — | The viewpoints to show as buttons, by id, or `["all"]`. |
| `cameras[].homeSettings` <span class="badge beta">beta 1.0.0</span> | — | What to show in the camera's settings in the Home app: `"statusLight"`, `"nightVision"`. |
| `cameras[].motion` | `true` | Motion sensor from the camera's motion detection (ONVIF events). |
| `cameras[].audio` | `true` | Sound in live view. |
| `cameras[].recording` | `true` | Offer HomeKit Secure Video (turned on in the Home app). Needs `motion`. |
| `cameras[].stream` | `auto` | `auto`: HD (1080p) when Home asks for 720p or more, SD (720p) for small tiles; `hd` or `sd` always. |
| `cameraMotionHoldSeconds` | `10` | Motion stays on at least this long. |
| `cameraMotionRefreshMinutes` | `3` | Makes the camera's motion subscription again this often (`0`: never). A C200 can stop sending motion with no sign (its one subscription is shared, and anything else that unsubscribes ends it); a fresh one cures that. |
| `cameraEventLog` | `true` | Motion, recordings and camera stream trouble in the log without Homebridge debug mode. `false`: only in debug mode. |
| `cameraDiscovery` | `true` | `false`: don't look for cameras at all. |
| `ffmpegPath` | found automatically | Path to ffmpeg if it isn't found, e.g. `/usr/local/bin/ffmpeg` (also in the settings page, *Cameras*). If it can't be used, the plugin says why in the log and looks in the usual places. |
