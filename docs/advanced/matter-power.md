# Power in Apple Home (Matter) <span class="badge adv">advanced</span>

Apple Home shows a plug's **live watts on its tile** (iOS 27 and newer) and lists it in the
**Energy view** (iOS 27.3 and newer), but only for plugs that come in through **Matter**. Through
HomeKit (HAP) there is no way to show power. Tapo Hub can put chosen plugs on its bridge's Matter
side, as outlets with power and energy readings.

**The plug itself doesn't need Matter.** A P110, for example, has none (the P110M does): Tapo Hub reads it on your network and speaks
Matter with Apple Home for it.

## What you need

- Homebridge 2.x with Matter switched on for the bridge Tapo Hub runs on (a child bridge is easiest).
- A plug with an energy meter (P110, P115, P110M…), or a relay or socket with one <span class="badge beta">beta 1.0.0</span>: S110E, S112 in switch mode,
  P304M, P316M ([more](guide/relays.md)).
- iOS 27+ for watts on the tile, 27.3+ for the Energy view.

## Turning it on

The settings page walks you through it (step 3, *Power in Apple Home*):

1. Tick **All energy plugs** (new plugs join by themselves later) or single plugs.
2. Press **Turn on Matter for the Tapo Hub bridge** (only needed once), then **Save** and restart the bridge.
3. The page now shows the bridge's **QR code and pairing code**: Home app → + → Add Accessory → scan it.
   The page notices when Apple Home has added it. The plugs appear as new accessories: set their rooms.

Plugs you tick later appear after Save + restart, without pairing again.

![Power in Apple Home](../images/settings-power.png)

A ticked plug's old HomeKit copy is removed, so the plug isn't in Apple Home twice. Automations that
used the old copy need the new one. Set `"keepHomeKit": true` on the device to keep both.

If Matter is off or the plug can't be added, the plug simply stays in HomeKit (the log says why).

## One Matter bridge, many plugs

Homebridge runs one Matter bridge per Homebridge bridge, next to its HomeKit side. All of Tapo Hub's
Matter plugs live on that one bridge, so you add it to Apple Home **once**; plugs ticked later appear
by themselves after a restart. The plugin's [fast lane](advanced/matter-fast-lane.md) is a separate,
hidden Matter controller and never shows in Apple Home.

## How the numbers are made

- **Power:** read from the plug every 10 seconds and sent when it changes (in mW).
- **Energy:** Matter wants a lifetime total. Tapo plugs only report "today" and "this month", so the
  plugin keeps its own total in `tapo-hub/energy.json`: it starts at this month's use and adds what
  "today" grows by. It is sent at most once a minute.

## Options

```json
"matterAllPlugs": true,
"devices": [{ "id": "<device id>", "matter": false }, { "id": "<other id>", "matter": true, "keepHomeKit": false }],
"_bridge": { "...": "...", "matter": { "enabled": true } }
```
