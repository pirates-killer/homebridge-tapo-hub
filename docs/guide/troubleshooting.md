# Troubleshooting & FAQ <span class="badge user">everyone</span>

**Find devices shows nothing.**
Homebridge must be on the same network as the devices. Some mesh Wi-Fi systems drop the broadcast
used for discovery; keep *Probe every address* on (Advanced, on by default). Still nothing: add the
devices' addresses by hand ([network](advanced/network.md)).

**A device says "owner's account missing".**
It belongs to another account, usually someone who shared it with you. Add their account
([why](guide/accounts.md)).

**A device logs in but stops working after a Tapo app update.**
In the Tapo app check **Me → Third-Party Services → Third-Party Compatibility** is on.

**"not supported yet: older login method".**
The device runs older firmware. Update it in the Tapo app (device → Settings → Firmware Update).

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
Versions before 0.4 don't know devices with several relays. See
[Relays, shutters and power strips](guide/relays.md).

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

**Is my password sent to TP-Link?**
No. Tapo Hub logs in to each device directly on your network. It never contacts TP-Link's servers.

**Debug log.**
Turn on Homebridge debug mode (Homebridge UI → Settings → *Homebridge Debug Mode*) and restart. Remove
e-mail addresses before posting a log in an issue.
