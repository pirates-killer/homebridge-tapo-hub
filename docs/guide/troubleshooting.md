# Troubleshooting & FAQ <span class="badge user">everyone</span>

**Find devices shows nothing.**
Homebridge must be on the same network as the devices. Some mesh Wi-Fi systems drop the broadcast
used for discovery; keep *Probe every address* on (Advanced, on by default). Still nothing: add the
devices' addresses by hand ([network](advanced/network.md)).

**A device says "owner's account missing".**
It belongs to another account, usually someone who shared it with you. Add their account
([why](guide/accounts.md)).

**A device stopped working after a firmware update, or its box says "it refuses the local login".**
TP-Link changes the local login with firmware updates. Tapo Hub knows the usual one and the new one (TPAP), and changes over by itself
within a few minutes, without a restart. If a device stays refused:

1. In the Tapo app, go to **Me → Third-Party Services** and change **Third-Party Compatibility** to the other position. The device must be
   online while you do this. Off means the new login, on means the usual one; some firmware only works with one of them. An **HS200 with
   firmware 1.4.0**, for example, refuses every login while it is on, and offers the new one while it is off.
2. Give it a few minutes.
3. Still nothing? Unplug the device for a moment, and look for a firmware update in the Tapo app.

The switches of cameras (privacy, lamp …) only work while it is **on** in the app of the camera's owner: with it off, cameras refuse the account's password. The switch counts for your whole account, and other
programs that use your devices may need it on too.

**"login refused", or "owner's account missing" although the device is mine and the password is right.**
Try these in order:

1. Check the password in the settings, including capital letters. The e-mail counts letter by
   letter too, but Tapo Hub tries the usual spellings by itself.
2. Switch Third-Party Compatibility off and on again, as above.
3. Changed your TP-Link password lately? Some devices keep the old one. Remove the device in the Tapo app
   and add it again.

After a refused login, Tapo Hub tries again after 10 minutes, or after an hour with the new login, because devices lock themselves after a few
wrong ones. Restart it to try right away. If no login works, please
[tell us](https://github.com/pirates-killer/homebridge-tapo-hub/issues) the model and firmware version.

**A Kasa device with newer firmware.**
Kasa plugs, bulbs and power strips with newer firmware need your TP-Link account: add it in the settings. A device that gets this firmware
later keeps its place in Apple Home.

**My ES20M reacts late to its own button or motion sensor.**
This switch can hang when it is asked for its state every few seconds
([reported in Home Assistant](https://github.com/home-assistant/core/issues/150044)), so Tapo Hub asks only once a minute. Switching it from
Apple Home is as quick as always.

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
moved. Check the log for `is not answering` and `is reachable again`. If only the devices on a hub do this, look for
`doesn't give the state of its devices`: the hub is there but busy or stuck. It is asked again all the time; unplugging it for a moment helps when it stays that way.

**A plug that shows its watts in Apple Home doesn't respond there, but works in the Tapo app.**
These plugs reach Apple Home through Matter, by way of your home hub (Apple TV or HomePod). Restart the home hub, wait a few
minutes, then close the Home app and open it again. It was seen once, after an Apple TV update, and that brought the plug back. If it doesn't
help, restart the Tapo Hub bridge. Does it come back often? Please [open an issue](https://github.com/pirates-killer/homebridge-tapo-hub/issues)
and say what you restarted.

**The dial does nothing, and the log says `the accessory does not respond` or `refused it`.**
The accessory it controls belongs to another plugin, and that one could not do it. Try the accessory itself in the Home app.

**"Its firmware uses an older login".**
First switch **Third-Party Compatibility off** in the Tapo app (Me → Third-Party Services): newer firmware then offers the new login, which is
safer. Or look for a firmware update. If neither helps, tick *Allow the older login* in the device's box in the settings page. It is off because this login gives your TP-Link password to the device before the device has proved that it is
real: something else on your network could pretend to be it. Use it only in a network you trust.

**My button is on an H200 and nothing happens.**
The H200 doesn't tell other programs about button presses. The Tapo app knows them through the cloud. An H100 does tell.

**Tapo Hub found my door lock, but I can't lock or unlock it.**
On purpose: it only shows the state. See [Supported devices](advanced/devices.md).

**My DL100 lock is "not supported".**
This lock asks TP-Link's cloud for every login, and Tapo Hub works on your own network only.

**"No room for …: HomeKit allows 149 accessories on one bridge."**
Untick what you don't need (*Devices* → *In Home*), or run a second Tapo Hub on another child bridge.

**Cameras: "No usable ffmpeg" or "ffmpeg was not found".**
Open the plugin settings: the **Cameras** section says what is wrong and, on a 64-bit Raspberry Pi, gives the
command that fixes it. Run it, press **Check again**, then restart the bridge.

![The Cameras section with an ffmpeg problem: the cause, the command and Check again](../images/settings-ffmpeg.png)

If ffmpeg is somewhere else, put its path there too (*Cameras* → *ffmpeg path*). In Docker, update the
image instead of installing ffmpeg in the container. More camera problems: [Cameras → Troubleshooting](guide/cameras.md).

**Cameras on a Raspberry Pi 5: ffmpeg "crashes when started (SIGSEGV)".**
Older Homebridge images (seen with 1.2.0) came with a 32-bit ffmpeg, also in the 64-bit image, and that
one can't run on a Pi 5. The settings page shows this and has the command to copy. By hand: install the current 64-bit one over it, in the Homebridge UI terminal:

```bash
sudo curl -Lf# https://github.com/homebridge/ffmpeg-for-homebridge/releases/latest/download/ffmpeg-alpine-aarch64.tar.gz | sudo tar xzf - -C / --no-same-owner
```

Check it with the next command: it must print a version. Then restart Homebridge.

```bash
/usr/local/bin/ffmpeg -version | head -1
```

This is for a Pi with a 64-bit system (`uname -m` says `aarch64`). Leave *ffmpeg path* empty in the settings.

**A switch I ticked isn't in Home.**
Press **Save** and restart the Tapo Hub bridge. The switches of a light, radiator valve or vacuum are inside its tile: open it to see them.
If the log says that a switch *is not something the … can do*, this model or its firmware doesn't have it: untick it. The switches of a camera
say *No Response* until they can use the [account that owns it](guide/cameras.md#more-switches).

**The switch of a light strip's effect does nothing.**
The log says *no effect to start*: the strip repeats its last effect, and has none yet. Start one in the Tapo app once.

**Status Lights is on again by itself, or one light didn't follow.**
A device that was unplugged comes back with its light as it was, and the tile is on when any of them is on. Switch it again. When a device
didn't answer, the log names it.

**The vacuum is gone after ticking "Show as a vacuum".**
Its switch makes room for the vacuum, which has to be added to Home once: **+** → *Add Accessory*, with the code from the Homebridge log.
Matter has to be on for this bridge.

**Is my password sent to TP-Link?**
No. Tapo Hub logs in to each device directly on your network. It never contacts TP-Link's servers.

**Debug log.**
Turn on Homebridge debug mode (Homebridge UI → Settings → *Homebridge Debug Mode*) and restart. Remove
e-mail addresses before posting a log in an issue.
