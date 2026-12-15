# Power in Apple Home (Matter, beta) <span class="badge adv">advanced</span>

Apple Home shows a plug's **live watts on its tile** (iOS 27 and newer) and lists it in the
**Energy view** (iOS 27.3 and newer), but only for plugs that come in through **Matter**. Through
HomeKit (HAP) there is no way to show power. Tapo Hub can put chosen plugs on its bridge's Matter
side, as outlets with power and energy readings.

## What you need

- Homebridge 2.x with Matter switched on for the bridge Tapo Hub runs on (a child bridge is easiest).
- A plug with an energy meter (P110, P115, P110M…).
- iOS 27+ for watts on the tile, 27.3+ for the Energy view.

## Turning it on

1. Plugin settings → **Power in Apple Home** → *Turn on Matter for this bridge* (or switch Matter on
   in the bridge's settings in Homebridge).
2. Tick the plugs that should show their power. Press **Save** and restart.
3. Add the bridge to Apple Home **once** with its Matter pairing code (Homebridge shows it for the
   bridge). The ticked plugs appear as new accessories: set their rooms.

A ticked plug's old HomeKit copy is removed, so the plug isn't in Apple Home twice. Automations that
used the old copy need the new one. Set `"keepHomeKit": true` on the device to keep both.

If Matter is off or the plug can't be added, the plug simply stays in HomeKit (the log says why).

## How the numbers are made

- **Power:** read from the plug every 10 seconds and sent when it changes (in mW).
- **Energy:** Matter wants a lifetime total. Tapo plugs only report "today" and "this month", so the
  plugin keeps its own total in `tapo-hub/energy.json`: it starts at this month's use and adds what
  "today" grows by. It is sent at most once a minute.

## Options

```json
"devices": [{ "id": "<device id>", "matter": true, "keepHomeKit": false }],
"_bridge": { "...": "...", "matter": { "enabled": true } }
```
