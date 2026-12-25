# Using it in the Home app <span class="badge user">everyone</span>

| Device | Appears as | Notes |
|---|---|---|
| Plug | Outlet | *In Use* is on when the plug draws more than 2 W ([change](advanced/config.md)). Plugs without power measuring show *In Use* while on. |
| Plug with *Power in Apple Home* | Outlet (Matter) | Live watts on the tile (iOS 27+), energy in the Energy view (iOS 27.3+). Comes in through the bridge's Matter side, not HomeKit. |
| S112 relay, wall switch with several buttons <span class="badge beta">beta 0.5.0</span> | Switch | One per relay ([more](guide/relays.md)). |
| S112 in roller mode <span class="badge beta">beta 0.5.0</span> | Window covering | Position in % after calibrating in the Tapo app. |
| Power strip <span class="badge beta">beta 0.5.0</span> | One outlet per socket | *In Use* as for plugs. |
| Bulb / light strip | Light | Brightness; colour and white temperature when the bulb has them. Lamps with adjustable white offer *Adaptive Lighting* from 0.3.5 (press and hold the tile → colour); needs a home hub. |
| S200 button | Programmable switch | Single and double press; optional *Turn right* / *Turn left* buttons. Battery level and low-battery warning. |
| T100 motion | Motion sensor | Clears after 30 seconds without motion. Battery level. |

**No Response** means Tapo Hub can't reach the device right now (unplugged, out of Wi-Fi range).
It keeps trying, and the tile works again as soon as the device answers.

## Automation ideas

- *In Use* turns off on the washing machine plug → notify "laundry done".
- Motion in the hallway at night → hallway light at 10 %.
- Double press on the bedside button → all lights off.
