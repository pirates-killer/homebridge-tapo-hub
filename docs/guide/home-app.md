# Using it in the Home app <span class="badge user">everyone</span>

| Device | Appears as | Notes |
|---|---|---|
| Plug | Outlet | *In Use* is on when the plug draws more than 2 W ([change](advanced/config.md)). Plugs without power measuring show *In Use* while on. |
| Plug with *Power in Apple Home* | Outlet (Matter) | Live watts on the tile (iOS 27+), energy in the Energy view (iOS 27.3+). Comes in through the bridge's Matter side, not HomeKit. |
| S112 relay, wall switch with several buttons <span class="badge beta">beta 1.0.0</span> | Switch | One per relay ([more](guide/relays.md)). |
| S112 in roller mode <span class="badge beta">beta 1.0.0</span> | Window covering | Position in % after calibrating in the Tapo app. |
| Power strip <span class="badge beta">beta 1.0.0</span> | One outlet per socket | *In Use* as for plugs. |
| Bulb / light strip | Light | Brightness; colour and white temperature when the bulb has them. Lamps with adjustable white offer *Adaptive Lighting* from 0.3.5 (press and hold the tile → colour); needs a home hub. |
| Dimmer <span class="badge beta">beta 1.0.0</span> | Light | Brightness. A dimmer that was an outlet before stays one ([how to change it](advanced/devices.md)). |
| Fan switch (KS240) <span class="badge beta">beta 1.0.0</span> | Light + fan | Four speeds. |
| Door sensor T110 <span class="badge beta">beta 1.0.0</span> | Contact sensor | Open or closed, battery. |
| Water leak sensor T300 <span class="badge beta">beta 1.0.0</span> | Leak sensor | Also when its own alarm is muted. |
| Temperature sensor T310, T315 <span class="badge beta">beta 1.0.0</span> | Temperature + humidity | |
| Presence sensor <span class="badge beta">beta 1.0.0</span> | Occupancy sensor | Also a light sensor when it measures the light. |
| Battery switch S210, S220 <span class="badge beta">beta 1.0.0</span> | Switch | One per button. |
| Radiator valve KE100 <span class="badge beta">beta 1.0.0</span> | Thermostat | *Heat* or *Off* (off: frost protection). In summer mode it shows *Off*; end that mode in the Tapo or Kasa app. |
| Hub siren *(optional)* <span class="badge beta">beta 1.0.0</span> | Switch | With the sound, volume and duration from the Tapo app. |
| Robot vacuum <span class="badge beta">beta 1.0.0</span> | Switch | On: clean (or go on). Off: back to the dock. Battery level. Or a real vacuum, [through Matter](#more-switches-per-device). |
| Chime D100C <span class="badge beta">beta 1.0.0</span> | Switch | Rings once, then goes back to off. |
| Door lock <span class="badge beta">beta 1.0.0</span> | Lock | Shows its state only. Read once a minute, to save its battery. |
| Camera switches *(optional)* <span class="badge beta">beta 1.0.0</span> | Switches, a light | [Privacy, lamp, siren, tracking, saved positions](guide/cameras.md). |
| Wired doorbell <span class="badge beta">beta 1.0.0</span> | Video doorbell | Its button rings in Home. |
| S200 button | Programmable switch | Single and double press; optional *Turn right* / *Turn left* buttons. Battery level and low-battery warning. |
| T100 motion | Motion sensor | Clears after 30 seconds without motion. Battery level. |

**No Response** means Tapo Hub can't reach the device right now (unplugged, out of Wi-Fi range).
It keeps trying, and the tile works again as soon as the device answers.

## More switches per device
<span class="badge beta">beta 1.0.0</span>

In the plugin settings, *Devices* → click the device. All of these are off until you tick them; a device only offers what it has.

The switches of a light, radiator valve or vacuum are **inside the device**: open it in the Home app to see them. To have them as tiles,
open its settings there and choose *Show as Separate Tiles*. The switches of a camera are tiles of their own.

| Option | For | In Apple Home |
|---|---|---|
| Status LED | Plugs, switches, hubs | **One** tile, *Status Lights*, for the small lights on all devices you ticked, for a *Good Night* scene for example. On when any of them is on. A night mode set in the Tapo app comes back when you switch them on. |
| Party and Relax | L530, L535, L630 … | A switch for each mode you tick, with the name it has in the Tapo app |
| Effect: *Sunset* … | L900, L920, L930 | One switch with the name of the effect last chosen in the Tapo app. Choose another one there and it follows. |
| Child Lock, Boost | KE100, KE110 (Boost) | Switches |
| Empty Bin, Locate | Robot vacuums | Buttons (switches that go back to off) |
| Show as a vacuum | Robot vacuums | A vacuum with start, pause and dock. Needs Matter on this bridge (Homebridge 2.0 or newer) and iOS 18.4. It is added to Home once, with its own code from the Homebridge log. |
| Garage door | S110E in pulse mode + a door sensor (T110) | A garage door. It moves only when the sensor says where the door is, never twice at once, and says so when it didn't arrive within 30 seconds. |
| Keys | Infrared remotes on an H110 | A switch per key. The hub sends the code and can't know what the TV did with it. |
| Doorbell button | H200, H500 with a doorbell | A button for automations |

### Turning one on

1. Plugin settings → *Devices* → **Find devices**, then click the device. Under its name is what it can have, with the names from the Tapo app;
   the text below each tick says what it adds to Home.
2. Tick what you want. Modes are ticked one by one: only *Relax*, for example.
3. Press **Save** and restart the Tapo Hub bridge.

![The options of a lamp, a plug, a radiator valve, an infrared remote and a vacuum](../images/settings-options.png)

- **Status LED**: the first tick adds the tile *Status Lights*, the others join it.
- **Remote on an H110**: in the box of the hub, open **Keys in Home** under the remote and tick the keys.
- **Garage door**: set the S110E to pulse mode in the Tapo app first, and put a door sensor (T110) on the door. Then choose that sensor under
  **Garage door with the sensor** in the box of the S110E.
- **Vacuum**: after the restart, the Homebridge log shows a code for it. Home app → **+** → *Add Accessory* → *More options…*, and type it.
- **Cameras** have theirs in the *Cameras* step: [More switches](guide/cameras.md#more-switches).

Untick it, save and restart, and it is gone from Home again.

A garage door can hurt somebody. Keep the opener's own safety (light barrier, obstacle stop) working, and try it while you can see the door.

## Automation ideas

- *In Use* turns off on the washing machine plug → notify "laundry done".
- Motion in the hallway at night → hallway light at 10 %.
- Double press on the bedside button → all lights off.
