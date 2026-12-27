# Cameras <span class="badge user">everyone</span>

Tapo cameras (C100, C110, C200, C210, C220, C310, TC60 …) show up in Apple Home with **live view**,
**snapshots**, a **motion sensor** and **HomeKit Secure Video** recordings. Everything stays on your network: the plugin talks to the camera
directly, nothing goes through the TP-Link cloud.

## 1. Make a Camera Account (in the Tapo app)

Cameras don't accept the TP-Link e-mail and password from other apps. They need a **Camera Account**:

1. Tapo app → the camera → ⚙︎ **Settings** → **Advanced Settings** → **Camera Account**.
2. Choose a user name and a password (this login works for this camera only).

Only the camera's **owner** can do this. If the camera is shared with you (for example from your
partner's account), ask them to make the Camera Account and tell you the user name and password.

## 2. Add it in the plugin settings

Homebridge UI → Tapo Hub → **6. Cameras**:

1. Enter the Camera Account user name and password, press **Add Camera Account** (in the <span class="badge beta">beta 1.0.0</span>, **Add a Camera Account** shows the fields).
   Several cameras with different Camera Accounts? Add each one; every camera is matched to the
   account it accepts.
2. Press **Find cameras**. Every camera gets its own box; yours says *ready*. Click it to see its settings.
   **Show picture** fetches a picture right away to prove it works.
3. Optionally give it a name and choose its options:
   - **Motion**: a motion sensor from the camera's own motion detection. Apple Home uses it for camera
     notifications ("Nursery Cam detected motion") and automations.
   - **Sound**: the camera's microphone in live view.
   - **Privacy Mode, floodlight, Siren, Auto Tracking, Viewpoints, Status LED, Night Vision** *(off by default)*: [see below](#more-switches).
   - **Recording**: HomeKit Secure Video, once it is on in the Home app too.
   - **Picture quality**: *automatic* uses the camera's HD stream (1080p) for full-screen views (720p and up) and the
     SD stream (720p) only for small tiles (the SD stream of a C200 runs at about 17 frames a second); *always SD* saves data on slow Wi-Fi.
4. **ffmpeg path** (under *For all cameras*): leave it empty. Only fill it in when the log says ffmpeg was not found or can't be used:
   the full path (`/usr/local/bin/ffmpeg`) or the folder it is in. If that one doesn't work, the log says why
   and the plugin looks in the usual places.
5. Restart the bridge. The camera appears in Apple Home as a new accessory in the default room.

![Cameras card in the settings page](../images/settings-cameras.png)

## How it works

- The plugin finds cameras with ONVIF (on by default on Tapo cameras) and follows them by MAC address,
  so a new IP address from the router is no problem.
- **Live view copies the camera's video as it is** (H.264, also in 2K; H.265 is not possible in Apple Home), no re-encoding. That keeps the CPU load tiny,
  even on a Raspberry Pi (which has no H.264 encoder). Only the sound is converted, which costs very little.
- Needs **ffmpeg**. The official Homebridge Raspberry Pi image and the Docker image include one that
  can do everything (sound needs `libfdk_aac` or `libopus`). Elsewhere install ffmpeg, or set its path
  in the settings (*Cameras* → *ffmpeg path*).
- Motion comes from the camera over ONVIF events, usually within a second.
- Tapo cameras stamp their frames irregularly; the plugin re-times them on arrival (still no re-encoding),
  otherwise the iPhone freezes the picture after a few seconds.
- **A Tapo camera serves each stream to one viewer only** (a second one is refused). The plugin opens each
  stream once and shares it: several phones watching, snapshots and recording all work at the same time.
  Other programs that read the camera's RTSP stream directly (NVRs, VLC) take it away from Homebridge
  while they run.
- **Your Camera Account password stays private.** The usual way to give ffmpeg a camera,
  `rtsp://user:password@camera/stream1`, puts the password in ffmpeg's command line, which every account on
  the computer can read (`ps`). This plugin never does that: ffmpeg reads the camera through a small relay
  inside the plugin (`rtsp://127.0.0.1:<port>/<one-time token>/stream1`), and the relay does the camera's
  login itself. The relay listens on this computer only, takes one connection, then closes; the video goes
  through untouched.

## HomeKit Secure Video

Recordings of motion events in the Home app, stored in iCloud (encrypted, they don't count against
your storage). Needs a **home hub** (Apple TV or HomePod) and an **iCloud+** plan.

1. In the Home app: camera → settings → *Recording Options* → **Stream & Allow Recording**
   (for *when anyone is home* and/or *when nobody is home*).
   **No *Recording Options* there? Restart your iPhone.** The Home app can keep an old picture of a camera,
   for example when it was added before ffmpeg worked. Still missing: check that you have a home hub and iCloud+.
2. That's it: when the camera reports motion, the home hub gets the recording, starting **4 seconds before**
   the motion.

- The plugin keeps the camera's HD stream open while recording is on and holds the last few seconds in
  memory (about 1–2 % of one core on a Raspberry Pi 5, a few MB of memory). Video is still copied as it
  is; the sound is converted to AAC.
- Snapshots then come from the open stream at once.
- Motion detection must be on in the Tapo app (it is what starts a recording). The home hub also
  analyses the video itself (people, animals, vehicles, packages) for its notifications.
- Recording can be switched off per camera in the plugin settings (*Recording*); then the camera has
  live view and motion only.

## More switches
<span class="badge beta">beta 1.0.0</span>

Tick them per camera in the settings. A camera only gets what it has; the log says what it lacks.

| Option | In Apple Home |
|---|---|
| Privacy Mode | A switch that covers the lens |
| Floodlight or spotlight | The floodlight or spotlight as a light. The camera switches it off by itself after a while. |
| Siren | A switch that sounds the alarm. It is loud. |
| Auto Tracking | A switch: the camera turns to follow what moves |
| Viewpoints | A button for each viewpoint you tick. The settings page lists them by name once the camera has answered: tick *Viewpoints*, save and restart the bridge |
| Status LED, Night Vision | Each in the camera's own settings in the Home app; needs *Recording* |

**These need the TP-Link account that owns the camera** in step 1 of the settings: the Camera Account can't do any of this. In the Tapo app of
that account, *Me → Third-Party Services → Third-Party Compatibility* has to be **on**. With it off, cameras refuse the account's
password; video and motion go on.

Built from the Tapo app and other projects, tested with simulated cameras. If you try one, please
[tell us how it goes](https://github.com/pirates-killer/homebridge-tapo-hub/issues).

## Doorbells
<span class="badge beta">beta 1.0.0</span>

A wired doorbell with a Camera Account (D130 …) is a video doorbell in Apple Home: pressing its button rings on your devices and HomePods. The
button is heard on the home network (UDP port 20005), so Homebridge has to be in the same network as the doorbell. A battery doorbell
on an H200 or H500 has no video for other programs; its button can be used for automations (*Devices* → the hub).

## Not included

- Talking through the camera's speaker, privacy mode, night vision and pan/tilt. Apple Home has no
  controls for pan/tilt; use the Tapo app for these.
  The <span class="badge beta">beta 1.0.0</span> can show privacy, night vision and saved positions: [More switches](#more-switches).

## Troubleshooting

| You see | What to do |
|---|---|
| *Camera Account not accepted* | Check the user name and password in the Tapo app (Camera Account). The plugin tries a refused account only once an hour, so the camera doesn't lock it. |
| *add its Camera Account above* | No Camera Account in the settings yet. |
| No camera found | The camera must be on the same network as Homebridge. Networks that block multicast: the plugin also asks cameras it saw before directly. |
| Live view stays black / "No Response" | Look at the Homebridge log for "live view ended". Check that ffmpeg works (`ffmpeg -version`). |
| *No usable ffmpeg* in the log, or *no video: ffmpeg problem* in the settings | The settings page (*Cameras*) says what is wrong and shows how to fix it. *Crashes when started*: an old or damaged ffmpeg, or one for another computer; install a current one ([Raspberry Pi 5: the command](guide/troubleshooting.md)). Test it in the Homebridge terminal: `ffmpeg -version`. |
| *not answering (socket hang up)* again and again, but the camera works in the Tapo app | Update to 0.3.1 or newer: some cameras (reported for a C110) close the connection when there is no motion to report, and older versions took that for a failure. |
| Live view stutters or freezes for a moment | Usually Wi-Fi between the router and the **phone**. Put the phone on 5 GHz: if it is on a 2.4 GHz (IoT) network, the video crosses the same crowded 2.4 GHz channel twice (camera → router → phone). With debug logging on, the log shows what the phone reports every 10 s: packets lost, jitter and "picture-lost requests". |
| *Recording Options* is missing in the Home app, or recordings don't show on one phone | Restart that iPhone. It solved both cases we know of. |
| <span class="badge beta">beta 1.0.0</span> *the camera sends H.265 video* in the log, or *no video: H.265* in the settings. In the normal version: *no video from the camera*, again and again | Apple Home needs H.264. Choose a lower video quality for the camera in the Tapo app (for example 1080p instead of 2K or 4K). The plugin tries again every 10 minutes, or restart it. |
| A 2K or 3K camera shows no picture in the Home app, although the log has no error | Choose 1080p for it in the Tapo app and [tell us](https://github.com/pirates-killer/homebridge-tapo-hub/issues) the model: these haven't been confirmed yet. |
| Nothing works on a camera with new firmware, although the Camera Account is right | In the Tapo app, switch **Me → Third-Party Services → Third-Party Compatibility** on. Some firmware closes the camera's video port; look for an update of the camera too. |
| *it refuses the password of the TP-Link account that owns it* | Only the switches above are affected. Check that account's password in step 1, then Third-Party Compatibility in the owner's Tapo app: on, or off and on again. Open the live view once at home and restart the camera. Tapo Hub tries again after an hour, so the camera doesn't lock its login. |
| No motion in Apple Home | Motion detection must be on for the camera in the Tapo app (camera → *Detection & Alerts* → *Motion Detection*); the camera only reports motion when it is. |
