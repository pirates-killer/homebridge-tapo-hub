# Cameras <span class="badge user">beta</span>

Tapo cameras (C100, C110, C200, C210, C220, C310, TC60 …) show up in Apple Home with **live view**,
**snapshots** and a **motion sensor**. Everything stays on your network: the plugin talks to the camera
directly, nothing goes through the TP-Link cloud.

## 1. Make a Camera Account (in the Tapo app)

Cameras don't accept the TP-Link e-mail and password from other apps. They need a **Camera Account**:

1. Tapo app → the camera → ⚙︎ **Settings** → **Advanced Settings** → **Camera Account**.
2. Choose a user name and a password (this login works for this camera only).

Only the camera's **owner** can do this. If the camera is shared with you (for example from your
partner's account), ask them to make the Camera Account and tell you the user name and password.

## 2. Add it in the plugin settings

Homebridge UI → Tapo Hub → **6. Cameras**:

1. Enter the Camera Account user name and password, press **Add Camera Account**.
   Several cameras with different Camera Accounts? Add each one; every camera is matched to the
   account it accepts.
2. Press **Find cameras**. Your camera appears with *ready*. **Show picture** fetches a picture right away
   to prove it works.
3. Optionally give it a name and choose its options:
   - **Motion**: a motion sensor from the camera's own motion detection. Apple Home uses it for camera
     notifications ("Nursery Cam detected motion") and automations.
   - **Sound**: the camera's microphone in live view.
   - **Picture**: *automatic* uses the camera's HD stream (1080p) for full-screen views (720p and up) and the
     SD stream (720p) only for small tiles (the SD stream of a C200 runs at about 17 frames a second); *always SD* saves data on slow Wi-Fi.
4. Restart the bridge. The camera appears in Apple Home as a new accessory in the default room.

![Cameras card in the settings page](../images/settings-cameras.png)

## How it works

- The plugin finds cameras with ONVIF (on by default on Tapo cameras) and follows them by MAC address,
  so a new IP address from the router is no problem.
- **Live view copies the camera's video as it is** (H.264), no re-encoding. That keeps the CPU load tiny,
  even on a Raspberry Pi (which has no H.264 encoder). Only the sound is converted, which costs very little.
- Needs **ffmpeg**. The official Homebridge Raspberry Pi image and the Docker image include one that
  can do everything (sound needs `libfdk_aac` or `libopus`). Elsewhere install ffmpeg, or set its path
  in the settings (`ffmpegPath`).
- Motion comes from the camera over ONVIF events, usually within a second.
- Tapo cameras stamp their frames irregularly; the plugin re-times them on arrival (still no re-encoding),
  otherwise the iPhone freezes the picture after a few seconds.

## Not yet (later betas)

- **HomeKit Secure Video** (recording to iCloud through a home hub): next beta.
- Talking through the camera's speaker, privacy mode, night vision and pan/tilt switches.

## Troubleshooting

| You see | What to do |
|---|---|
| *Camera Account not accepted* | Check the user name and password in the Tapo app (Camera Account). The plugin tries a refused account only once an hour, so the camera doesn't lock it. |
| *add its Camera Account above* | No Camera Account in the settings yet. |
| No camera found | The camera must be on the same network as Homebridge. Networks that block multicast: the plugin also asks cameras it saw before directly. |
| Live view stays black / "No Response" | Look at the Homebridge log for "live view ended". Check that ffmpeg works (`ffmpeg -version`). |
| Live view stutters or freezes for a moment | Usually Wi-Fi between the router and the **phone**. Put the phone on 5 GHz: if it is on a 2.4 GHz (IoT) network, the video crosses the same crowded 2.4 GHz channel twice (camera → router → phone). With debug logging on, the log shows what the phone reports every 10 s: packets lost, jitter and "picture-lost requests". |
| No motion in Apple Home | Motion detection must be on for the camera in the Tapo app (camera → *Detection & Alerts* → *Motion Detection*); the camera only reports motion when it is. |
