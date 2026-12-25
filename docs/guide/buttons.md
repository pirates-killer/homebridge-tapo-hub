# S200 buttons and the dial <span class="badge user">everyone</span>

The S200B and S200D buttons connect to a Tapo H100 hub (not an H200: [it keeps the presses to itself](advanced/devices.md)). Tapo Hub checks the hub for new
presses every 0.4 seconds by default, so a press reaches HomeKit within about half a second.

## In the Home app

Every button appears as a **programmable switch**:

| Action | In Home |
|---|---|
| Press | *Single Press* |
| Double press | *Double Press* |
| Turn right | *Turn right* button → *Single Press* (optional) |
| Turn left | *Turn left* button → *Single Press* (optional) |

Set what each one does in Home → the button → **Add Automation**. Turning the dial fires the turn
button once for every movement.

## Making the dial dim or step

HomeKit automations can only set fixed values ("brightness 50 %"). They can't do "a bit brighter".
Tapo Hub can do that part itself. In the settings page, under **Buttons → Turning the dial**:

**Dim / adjust something, step by step**
: Choose a Tapo light (direct and fastest) or *any* adjustable accessory on this Homebridge, from any
  plugin: a dimmer, fan speed, volume, a thermostat's target temperature, blinds. Each notch
  (30° of the dial) changes it by the step you set (10 % by default). Turning left at the bottom
  switches it off; turning right from off switches it on.
  Like a Home automation, you can add **several** things to one dial (+ Add another…): every
  light, fan or speaker in the list moves together on each notch, each from its own level.

**Press a switch for every notch**
: Choose a switch for turning right and one for turning left. Each notch "presses" it once. Made for
  lights that only have *brighter* and *dimmer* buttons, such as infrared remotes learned with a
  BroadLink plugin.

Every button has its own box in the settings page. Closed, it says what the dial does; click it to change that.

![Buttons in the settings page](../images/settings-buttons.png)

Dimming **fades smoothly** between steps (turn it off per button with *Smooth* for one jump per
notch). Turns normally arrive 1–3 seconds late, because that is how the hub reports them; the
[faster dial](advanced/matter-fast-lane.md) (Matter) gets them as you turn.

Accessories from other plugins can only be used when Homebridge runs in **insecure mode**
(Homebridge UI → Settings → *Homebridge insecure mode*). Details: [dial targets](advanced/dial.md).
