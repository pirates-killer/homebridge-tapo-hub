# Changelog

## 0.1.0 (unreleased)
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
