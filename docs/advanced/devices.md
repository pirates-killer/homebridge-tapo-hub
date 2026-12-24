# Supported devices <span class="badge adv">advanced</span>

Tapo devices must use the local login called KLAP. Newer firmware only offers it while **Me → Third-Party Services → Third-Party Compatibility** is on in the Tapo app.
The settings page tells you when a device uses another method, and what to do.

| Type | Models | In Home | Status |
|---|---|---|---|
| Plugs | P100, P105, P110, P115, P125… | Outlet, *In Use* from power (energy models); energy models can show watts and kWh in Apple Home through [Matter](advanced/matter-power.md) | tested: P110 |
| Wall switches | S500, S505… | Outlet | untested |
| Bulbs | L510, L520, L530, L535… | Light: brightness, colour, white temperature | tested: L510E, L530E |
| Light strips | L900, L920, L930 | Light (no effects) | untested |
| Hubs | H100 | — (hosts buttons and sensors) | tested |
| Hubs with another login | H200, H500 | — | not supported yet |
| Buttons | S200B, S200D | Programmable switch, battery | tested |
| Motion | T100 | Motion sensor, battery | tested |
| Contact, water leak, temperature | T110, T300, T310, T315 | — | planned |
| Kasa plugs (older firmware, no login) | HS100, HS103, HS110, KP105, KP115… | Outlet | untested |
| Kasa bulbs (older firmware, no login) | KL110, KL125, KL130… | Light | tested: KL130 |
| Kasa with newer firmware | any that needs a login | — | planned |
| Kasa power strips and light strips | HS300, KP303, KL400, KL430… | — | planned |
| Kasa cameras and doorbells | EC60, KC410S, KD110… | — | no |
| Cameras | C100, C110, C200, C210, C220, C310, TC60… | ONVIF + RTSP (Camera Account) | live view with sound, snapshots, motion, HomeKit Secure Video |

"Untested" means it should work from what the protocol says, but nobody has confirmed it yet. If you
have one, please [report how it goes](https://github.com/pirates-killer/homebridge-tapo-hub/issues).

**Dimmers** (Tapo S505D, S515D, TS15; Kasa HS220) switch on and off, without brightness for now.
