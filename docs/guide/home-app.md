# Using it in the Home app <span class="badge user">everyone</span>

| Device | Appears as | Notes |
|---|---|---|
| Plug | Outlet | *In Use* is on when the plug draws more than 2 W ([change](advanced/config.md)). Plugs without power measuring show *In Use* while on. |
| Plug with *Power in Apple Home* | Outlet (Matter) | Live watts on the tile (iOS 27+), energy in the Energy view (iOS 27.3+). Comes in through the bridge's Matter side, not HomeKit. |
| S112 relay, wall switch with several buttons | Switch | One per relay ([more](guide/relays.md)). |
| S112 in roller mode | Window covering | Position in % after calibrating in the Tapo app. |
| Power strip | One outlet per socket | *In Use* as for plugs. |
| Bulb / light strip | Light | Brightness; colour and white when the bulb has them. White bulbs offer *Adaptive Lighting* (press and hold the tile → colour); needs a home hub. |
| Dimmer | Light | Brightness. A dimmer that was an outlet before stays one ([how to change it](advanced/devices.md)). |
| Fan switch (KS240) | Light + fan | Four speeds. |
| Door sensor T110 | Contact sensor | Open or closed, battery. |
| Water leak sensor T300 | Leak sensor | Also when its own alarm is muted. |
| Temperature sensor T310, T315 | Temperature + humidity | |
| Presence sensor | Occupancy sensor | Also a light sensor when it measures the light. |
| Battery switch S210, S220 | Switch | One per button. |
| Radiator valve KE100 | Thermostat | *Heat* or *Off* (off: frost protection). In summer mode it shows *Off*; end that mode in the Tapo or Kasa app. |
| Hub siren *(optional)* | Switch | With the sound, volume and duration from the Tapo app. |
| Robot vacuum | Switch | On: clean (or go on). Off: back to the dock. Battery level. Or a real vacuum, [through Matter](#more-switches-per-device). |
| Chime D100C | Switch | Rings once, then goes back to off. |
| Door lock | Lock | Shows its state only. Read once a minute, to save its battery. |
| Camera switches *(optional)* | Switches, a light | [Privacy, lamp, siren, tracking, saved positions](guide/cameras.md). |
| Wired doorbell | Video doorbell | Its button rings in Home. |
| S200 button | Programmable switch | Single and double press; optional *Turn right* / *Turn left* buttons. Battery level and low-battery warning. |
| T100 motion | Motion sensor | Clears after 30 seconds without motion. Battery level. |

**No Response** means Tapo Hub can't reach the device right now (unplugged, out of Wi-Fi range).
It keeps trying, and the tile works again as soon as the device answers.

## More switches per device

In the plugin settings, *Devices* → click the device. All of these are off until you tick them; a device only offers what it has.

The switches are **inside the device**, not tiles of their own: open the device in the Home app to see them. To have them as tiles,
open its settings there and choose *Show as Separate Tiles*. Hubs and power strips have no tile themselves, so theirs is one of its
own; so are the switches of a camera.

?> **A plug that is in Home through Matter** (power in Apple Home): Home shows its status light with the name of the plug, because it
doesn't show the names inside a Matter device. Rename it once in the Home app, in the settings of the plug.

| Option | For | In Apple Home |
|---|---|---|
| Status light | Plugs, switches, hubs | A switch for the small light on the device |
| Light effects | L530, L535, L630 … | A switch for each of the bulb's two effects |
| | L900, L920, L930 | One switch: the effect last chosen in the Tapo app |
| Child lock, boost | KE100, KE110 (boost) | Switches |
| Empty the bin, *Where are you* | Robot vacuums | Switches that go back to off |
| As a vacuum | Robot vacuums | A vacuum with start, pause and dock. Needs Matter on this bridge (Homebridge 2.0 or newer) and iOS 18.4. It is added to Home once, with its own code from the Homebridge log. |
| Garage door | S110E in pulse mode + a door sensor (T110) | A garage door. It moves only when the sensor says where the door is, never twice at once, and says so when it didn't arrive within 30 seconds. |
| Keys | Infrared remotes on an H110 | A switch per key. The hub sends the code and can't know what the TV did with it. |
| Doorbell button | H200, H500 with a doorbell | A button for automations |

A garage door can hurt somebody. Keep the opener's own safety (light barrier, obstacle stop) working, and try it while you can see the door.

## Automation ideas

- *In Use* turns off on the washing machine plug → notify "laundry done".
- Motion in the hallway at night → hallway light at 10 %.
- Double press on the bedside button → all lights off.
