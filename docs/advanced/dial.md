# Dial targets in detail <span class="badge adv">advanced</span>

`targets` is a list: each entry gets every notch, independently and at the same time (a 40 % lamp
and a 70 % lamp both go up one step). The writes for a fast spin are merged per target, so a long
list stays quick. In `press` mode, `right` and `left` can also be lists.

## Tapo and Kasa lights (`"type": "tapo"`)

Talks to the light directly: the fastest option. Dimmable lights change brightness per notch;
plugs switch on (right) and off (left).

```json
"targets": [{ "type": "tapo", "id": "<device id>", "label": "Desk lamp" }]
```

## Any accessory on this Homebridge (`"type": "homekit"`)

Tapo Hub can change accessories of **other plugins** through Homebridge's local HomeKit interface. It
reads your Homebridge config to find every bridge (main and child bridges) and lists what can be
adjusted: On, Brightness, Rotation speed, Volume, Target temperature, Target position, Colour
temperature, Hue, Saturation, Active.

This needs **Homebridge insecure mode** (Homebridge UI → Settings → *Homebridge insecure mode*, or
`-I`), which every bridge then has to run with. Insecure mode lets programs on the same computer
control accessories with your Homebridge PIN; it does not open anything to the internet.

The settings page writes these targets for you (bridge, accessory and characteristic ids). If you
change accessories in another plugin, choose the target again.

## Press mode

`"mode": "press"` with `right` and `left` targets: each notch writes *on* to that switch. Momentary
switches (for example BroadLink IR codes) send their code each time. Up to six notches are queued,
0.35 s apart.
