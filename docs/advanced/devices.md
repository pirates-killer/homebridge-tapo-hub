# Supported devices <span class="badge adv">advanced</span>

Tapo devices must use the current local login (called KLAP; every Tapo device with recent firmware).
The settings page tells you when a device uses another method.

| Type | Models | In Home | Status |
|---|---|---|---|
| Plugs | P100, P105, P110, P115, P125… | Outlet, *In Use* from power (energy models); energy models can show watts and kWh in Apple Home through [Matter](advanced/matter-power.md) | tested: P110 |
| Wall switches | S500, S505… | Outlet | untested |
| Switch module | S112 | Two switches, or a window covering in roller mode ([more](guide/relays.md)) | switch mode confirmed by an owner; roller mode untested |
| Power strips | P300, P304M, P306, P316M, P210M, P400M, TP25… | One outlet per socket ([more](guide/relays.md)) | untested |
| Bulbs | L510, L520, L530, L535… | Light: brightness, colour, white temperature | tested: L510E, L530E |
| Light strips | L900, L920, L930 | Light (no effects) | untested |
| Hubs | H100, H200 | — (hosts buttons and sensors) | tested: H100 |
| Buttons | S200B, S200D | Programmable switch, battery | tested |
| Motion | T100 | Motion sensor, battery | tested |
| Contact, water leak, temperature | T110, T300, T310, T315 | — | planned |
| Kasa plugs | HS100, HS103, HS110, KP105, KP115… | Outlet | untested |
| Kasa bulbs | KL110, KL125, KL130… | Light | tested: KL130 |
| Cameras | C100, C110, C200, C210, C220, C310, TC60… | ONVIF + RTSP (Camera Account) | live view with sound, snapshots, motion, HomeKit Secure Video |

"Untested" means it should work from what the Tapo app and the protocol say, but nobody has confirmed it on a real device yet. If you
have one, please [report how it goes](https://github.com/pirates-killer/homebridge-tapo-hub/issues).
