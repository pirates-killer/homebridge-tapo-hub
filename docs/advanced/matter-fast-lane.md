# Matter fast lane <span class="badge adv">advanced</span>

The hub only reports dial turns in its trigger log, and it adds them in bursts **1–3 seconds late**,
often all at once after you stop turning. No amount of faster polling fixes that.

The hub *also* shares S200B buttons over **Matter**, as a dimmer switch. Over Matter the hub sends each
turn the moment it happens, every 0.2–0.5 s while the dial moves. With the fast lane on, the plugin
joins the hub as an extra Matter controller and receives these turns directly.

| | Trigger log (default) | Matter fast lane |
|---|---|---|
| Turn → plugin | 1–3 s, in bursts | as you turn (0.2–0.5 s between steps) |
| Press / double press | yes | from the trigger log (unchanged) |
| Needs | nothing | Homebridge 2.0+, the hub already in a Matter app |

## What you need

- **Homebridge 2.0 or newer** (it ships the Matter library the plugin uses; nothing extra to install).
  Homebridge's own Matter bridge does **not** need to be switched on (that one is for
  [plug power](advanced/matter-power.md); the two work side by side).
- The hub added to **Apple Home (or another Matter app) through Matter**. Tapo hubs need this before
  they can be shared with a second Matter controller.
- Only buttons the hub shares over Matter. Tested: **S200B**. Other buttons keep the normal way.

## Turning it on

1. Plugin settings → step 5 **Faster dial** → tick *Use the Matter fast lane*, press **Save** and
   restart the bridge once.
2. Put the hub in pairing mode and copy its 11-digit code:
   - **Apple Home:** the hub → settings (gear) → *Turn On Pairing Mode*, or
   - **Tapo app:** the hub → Matter → share with another app.
3. Paste the code into *Hub pairing code* and press **Pair now**. No restart: the running bridge
   pairs within a minute and the status line follows along. The code is used once and not saved.
   (Headless setups can still put `"pairingCode"` in the config and restart.)
4. The log shows `Matter fast lane: paired with the hub.` and `<button> now sends its turns directly.`
   The settings page shows **✓ paired** next to *Faster dial*, with the hub and the buttons that use it.

   | Next to *Faster dial* | Meaning |
   |---|---|
   | ✓ paired | Done: the buttons named there send their turns directly |
   | not paired yet | It runs, and waits for the code of the hub |
   | not running yet | Ticked, but the bridge has to be saved and restarted |
   | paired, not working | The hub is paired but doesn't answer. The dial works the usual way meanwhile |
   | off | Not used |

![Faster dial](../images/settings-fastlane.png)

The code is used once. Afterwards the pairing is kept in `tapo-hub/matter/` in the Homebridge storage
folder, and the plugin re-checks the hub's link on every start.

## How it works

1. A small Matter node inside the plugin joins the hub as an extra administrator (next to Apple
   Home; the hub then lists "Homebridge Tapo Hub" under its Matter connections).
2. For each dimmer-switch button it creates an invisible receiver (a dimmable light that only the hub
   can control) and writes the button's **Binding** to that receiver.
3. The hub sends *Level Control → Step* for every turn (step size = degrees, 30 per notch) and
   *On/Off → Toggle* for a press. Steps become dial events, exactly like turns from the trigger log.
4. The trigger log keeps running. A turn from the log is skipped if Matter delivered a turn for that
   button in the last 8 seconds. Otherwise it is used, so the dial never stops working if the fast
   lane is down.

The plugin's node is never in pairing mode itself and is not visible in Apple Home.

## Options

```json
"matterFastLane": {
  "enabled": true,
  "port": 5560
}
```

| Option | Default | |
|---|---|---|
| `enabled` | `false` | turn the fast lane on |
| `pairingCode` | – | headless setups only: hub pairing code, used once at start (the settings page removes it, **Pair now** needs none) |
| `port` | `5560` | UDP port of the plugin's Matter node (pick another if something else uses it) |

## Removing it

Untick the option and restart. To also remove the plugin from the hub's Matter connections, use the
Tapo app (hub → Matter → connected apps) or delete `tapo-hub/matter/` and pair again later.

## Known limits

- Uses the matter.js inside Homebridge; a Homebridge update with a very different matter.js may
  need a plugin update.
- One pairing code pairs one hub. For a second hub, enter its code later (each new code is used once).
