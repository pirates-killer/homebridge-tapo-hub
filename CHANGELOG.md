# Changelog

## Unreleased
- Fix: a button with "turn buttons" off showed in Apple Home as a group of three identical tiles (the button,
  an unneeded button-label list, the battery). It is now one plain button with its battery.
- A one-button device's name in Apple Home now follows its Tapo name (or the name set in the plugin settings).
  Rename it in the Tapo app and Home follows; a name you give it in Home is kept until the Tapo name changes.
- Fix: with "turn buttons" on, the three button tiles all showed the device name. They are now labelled
  "Press", "Turn right" and "Turn left" (HomeKit ConfiguredName, set once; a name you give a tile in Home is kept).

## 0.2.0 (2026-12-16)
First stable release of everything from the 0.2.0 betas:
- **Matter fast lane** for the S200B dial: turns arrive from the hub over Matter as they happen
  (0.2–0.5 s apart instead of 1–3 s bursts); "Pair now" on the settings page, trigger log stays as fallback.
- **Smooth dimming**: each dial change plays out as a short eased fade; turning left at off keeps the light off.
- **Power in Apple Home** (Matter): plugs as outlets with live power (W) and a lifetime energy total (kWh),
  per plug or "All energy plugs"; one-click "Turn on Matter for this bridge", QR and pairing code on the page.
- **Friendlier setup**: checklist at the top, numbered steps, new logo and page header.
- Fix: "button/sensor updates working again" was logged after a single missed poll, without the
  "paused" message before it; now it only follows a real pause.

## 0.2.0-beta.4 (2026-12-15)
- New logo, shown in the README, the docs and a header at the top of the settings page (version, guide, GitHub, report a problem). `supports-hap` / `supports-matter` keywords for the Homebridge UI.
- Power in Apple Home (Matter, beta): chosen plugs go on the bridge's Matter side as outlets with live
  power (W) and a lifetime energy total (kWh), shown on the tile (iOS 27+) and in the Energy view (27.3+).
  The HomeKit copy is replaced; with Matter off a plug stays in HomeKit. Settings card with a one-click
  "Turn on Matter for this bridge".
- Easier settings page: a setup checklist at the top (ticks off as you go, click to jump), numbered
  steps, "All energy plugs" (`matterAllPlugs`, per-plug opt-out), and the bridge's Matter QR code and
  pairing code shown right on the page, which notices when Apple Home has added it.
- Fast lane: "Pair now" pairs the running bridge with the hub (no restart), live status, the code is no
  longer saved in the config.

## 0.2.0-beta.2
- Dial: smooth by default: every change plays out as a short eased fade (small steps about 70 ms apart)
  instead of one jump per notch; new turns retarget a running fade. Option *Smooth* per button.
- Dial fix: turning left on a light that is already off keeps it off (it used to come back on at 1 % and
  flicker on every further notch).

## 0.2.0-beta.1
- Matter fast lane (beta, opt-in): the hub sends S200B dial turns over Matter as they happen
  (0.2–0.5 s between steps instead of 1–3 s bursts from the trigger log). Uses Homebridge 2.x's own matter.js;
  pairs once with a code from Apple Home or the Tapo app; the trigger log stays as fallback.

## 0.1.0 (2026-12-15)
- Local KLAP and legacy Kasa control of plugs and bulbs, discovery with subnet sweep.
- Several TP-Link accounts; each device matched to its owner locally.
- H100 hub: S200 buttons (press, double press, dial) and T100 motion.
- Dial: step dimming of any Tapo light or any Homebridge accessory, or press a switch per notch.
- Same HomeKit identity as homebridge-kasa-python (drop-in switch keeps rooms and automations).
- "Move from homebridge-kasa-python" button: takes over its child bridge, login and accessories (rooms and automations stay).
- Clear messages for devices that can't be used yet (older firmware, cameras).
- Buttons: after a press or turn, that button is followed closely for 4 s (faster double press and dial).
- Dial controls a list of things at once (like a Home automation), in both modes.
- Settings page fits phone screens (stacked rows, no sideways scrolling).
- Settings page: accounts, device finder, hide devices, live button tester, dial editor.
