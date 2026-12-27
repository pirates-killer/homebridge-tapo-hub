# Troubleshooting & FAQ <span class="badge user">everyone</span>

**Find devices shows nothing.**
Homebridge must be on the same network as the devices. Some mesh Wi-Fi systems drop the broadcast
used for discovery; keep *Probe every address* on (Advanced, on by default). Still nothing: add the
devices' addresses by hand ([network](advanced/network.md)).

**A device says "owner's account missing".**
It belongs to another account, usually someone who shared it with you. Add their account
([why](guide/accounts.md)).

**"Local access is switched off for this device", or a device stopped working after a firmware update.**
TP-Link changes the local login with firmware updates. The <span class="badge beta">beta 1.0.0</span> knows the new login (TPAP) and works with
Third-Party Compatibility **on or off**; it changes over by itself. The normal version needs it on:

1. In the Tapo app, switch **Me → Third-Party Services → Third-Party Compatibility** on. If it is on
   already, switch it **off and on again**. The device must be online while you do this.
2. Wait a few minutes. Tapo Hub notices by itself, no restart needed.
3. Still nothing? Unplug the device for a moment, and look for a firmware update in the Tapo app.

Some firmware only works with one of the two logins. An **HS200 with firmware 1.4.0**, for example, refuses every login while the switch is on,
and offers the new one while it is off: use the <span class="badge beta">beta 1.0.0</span> and switch it off. Robot vacuums offer only the new one. H200 and
H500 hubs and the privacy switch of cameras only work while it is on.

**"login refused": the device is mine and the password is right.**
Try these in order:

1. Check the password in the settings, including capital letters. Capitals in the e-mail don't matter.
2. Switch Third-Party Compatibility off and on again, as above.
3. Changed your TP-Link password lately? Some devices keep the old one. Remove the device in the Tapo app
   and add it again.

After a refused login, Tapo Hub tries again every 10 minutes; restart it to try right away. Some firmware refuses
every local login, whatever you do (reported for a P115 with 1.4.8). Only a newer firmware helps there; please
[tell us](https://github.com/pirates-killer/homebridge-tapo-hub/issues) the model and firmware version.

**"This device uses an older login method".**
Update its firmware in the Tapo app (device → Settings → Firmware Update), and check that Third-Party
Compatibility is on. In the <span class="badge beta">beta 1.0.0</span>, try it off as well: newer firmware then offers the new login.

**"This Kasa device has newer firmware that needs a login".**
Kasa plugs, bulbs and power strips with newer firmware (seen on the HS300, KP115, KL125 and EP10) speak a mix of the old and
the new protocol. The normal version finds them but can't control them. The <span class="badge beta">beta 1.0.0</span> can, with
your TP-Link account ([supported devices](advanced/devices.md)).

**My H200 hub is not supported.**
It uses another login than the H100. The <span class="badge beta">beta 1.0.0</span> shows the sensors on it. Button presses
(S200) stay inside this hub, so nobody can read them locally: use an H100 for buttons.

**A button reacts late.**
Lower *Buttons: check every* in Advanced (minimum 150 ms). Each check is one short request to the hub.
**Dial turns** are 1–3 s late because the hub reports them in bursts; faster checking can't fix that,
the [faster dial](advanced/matter-fast-lane.md) (Matter) can.

**The dial can't find accessories from other plugins.**
Turn on Homebridge insecure mode (Homebridge UI → Settings) and restart Homebridge.

**Plug power: the plug is still a normal HomeKit outlet without watts.**
The log says why. *Matter is off for this bridge*: turn it on in the settings page (step 3), Save,
restart. Then add the bridge to Apple Home with the QR code the page shows. Watts on the tile need
iOS 27, the Energy view iOS 27.3.

**Plug power: the plug is in Apple Home twice / disappeared.**
A plug moved to Matter is a new accessory; its HomeKit copy is removed on the next start (unless
`keepHomeKit`). If the bridge isn't added to Apple Home through Matter yet, the plug only shows after
you scan the code.

**Faster dial: "not paired with a hub yet" or the pairing fails.**
Pairing codes expire after a few minutes: put the hub in pairing mode again and press **Pair now**
right away. The hub must already be in Apple Home (or another Matter app) through Matter.

**Tiles show No Response.**
The device doesn't answer. Tapo Hub retries for ever, and looks for a new address when a device
moved. Check the log for `is not answering` and `is reachable again`.

**A power strip or S112 is one tile that jumps back when I switch it.**
The normal version doesn't know devices with several relays yet, <span class="badge beta">beta 1.0.0</span> does. See
[Relays, shutters and power strips](guide/relays.md).

**My ES20M reacts late to its own button or motion sensor.** <span class="badge beta">beta 1.0.0</span>
This switch can hang when it is asked for its state every few seconds
([reported in Home Assistant](https://github.com/home-assistant/core/issues/150044)), so Tapo Hub asks only once a minute. Switching it from
Apple Home is as quick as always.

**Tapo Hub found my door lock, but I can't lock or unlock it.** <span class="badge beta">beta 1.0.0</span>
On purpose: it only shows the state. See [Supported devices](advanced/devices.md).

**My DL100 lock is "not supported".** <span class="badge beta">beta 1.0.0</span>
This lock asks TP-Link's cloud for every login, and Tapo Hub works on your own network only.

**"No room for …: HomeKit allows 149 accessories on one bridge."** <span class="badge beta">beta 1.0.0</span>
Untick what you don't need (*Devices* → *In Home*), or run a second Tapo Hub on another child bridge.

**Cameras: "No usable ffmpeg" or "ffmpeg was not found".**
Open the plugin settings: the **Cameras** section says what is wrong and, on a 64-bit Raspberry Pi, gives the
command that fixes it. Run it, press **Check again**, then restart the bridge.

![The Cameras section with an ffmpeg problem: the cause, the command and Check again](../images/settings-ffmpeg.png)

If ffmpeg is somewhere else, put its path there too (*Cameras* → *ffmpeg path*). In Docker, update the
image instead of installing ffmpeg in the container. More camera problems: [Cameras → Troubleshooting](guide/cameras.md).

**Cameras on a Raspberry Pi 5: ffmpeg "crashes when started (SIGSEGV)".**
Older Homebridge images (seen with 1.2.0) came with a 32-bit ffmpeg, also in the 64-bit image, and that
one can't run on a Pi 5. From 0.3.2 the settings page shows this and has the command to copy. By hand: install the current 64-bit one over it, in the Homebridge UI terminal:

```bash
sudo curl -Lf# https://github.com/homebridge/ffmpeg-for-homebridge/releases/latest/download/ffmpeg-alpine-aarch64.tar.gz | sudo tar xzf - -C / --no-same-owner
```

Check it with the next command: it must print a version. Then restart Homebridge.

```bash
/usr/local/bin/ffmpeg -version | head -1
```

This is for a Pi with a 64-bit system (`uname -m` says `aarch64`). Leave *ffmpeg path* empty in the settings.

**A switch I ticked isn't in Home.** <span class="badge beta">beta 1.0.0</span>
Press **Save** and restart the Tapo Hub bridge. The switches of a light, radiator valve or vacuum are inside its tile: open it to see them.
If the log says that a switch *is not something the … can do*, this model or its firmware doesn't have it: untick it. The switches of a camera
say *No Response* until they can use the [account that owns it](guide/cameras.md#more-switches).

**The switch of a light strip's effect does nothing.** <span class="badge beta">beta 1.0.0</span>
The log says *no effect to start*: the strip repeats its last effect, and has none yet. Start one in the Tapo app once.

**Status Lights is on again by itself, or one light didn't follow.** <span class="badge beta">beta 1.0.0</span>
A device that was unplugged comes back with its light as it was, and the tile is on when any of them is on. Switch it again. When a device
didn't answer, the log names it.

**The vacuum is gone after ticking "Show as a vacuum".** <span class="badge beta">beta 1.0.0</span>
Its switch makes room for the vacuum, which has to be added to Home once: **+** → *Add Accessory*, with the code from the Homebridge log.
Matter has to be on for this bridge.

**Is my password sent to TP-Link?**
No. Tapo Hub logs in to each device directly on your network. It never contacts TP-Link's servers.

**Debug log.**
Turn on Homebridge debug mode (Homebridge UI → Settings → *Homebridge Debug Mode*) and restart. Remove
e-mail addresses before posting a log in an issue.
