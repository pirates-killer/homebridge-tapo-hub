# Changelog

## 0.3.9 (unreleased)
Checked against [Homebridge's requirements](https://github.com/homebridge/plugins/blob/latest/CHECKS.md) for certified plugins and its list of
[common mistakes](https://developers.homebridge.io/#/certification/common-mistakes). Home should only show what a device said, and only hear
"done" when it was done. Most of this was already in 1.0.0-beta.3. Homebridge's own checks now run on every change.

- **Homebridge starts while a device is unplugged**: Home said "done" to a tap although nothing was sent, and showed the state from last time.
  Now *No Response*.
- **Lamps**: a command that fails after Home got its answer is taken back at once.
- **The dial and other plugins**: a refused command counted as done, and a missing value as the lowest one, so a turn could set a heater to its minimum.
- **Hub**: when its list of devices could not be read at the start, its buttons and sensors only worked after a restart of Homebridge.
- **Motion** (T100 and cameras) is *No Response* while the hub or the camera can't tell. It said "no motion".
- **Batteries**: S200 and T100 only tell whether the battery is low. Home showed 100 % or 10 %, which nobody had measured; now it shows
  the low-battery warning only.
- **Plugs**: *In Use* goes off together with the plug, not up to 30 seconds later. In Matter, an unplugged one shows *No Response* and no
  longer the watts of its last reading.
- **Cameras**: a network error at the wrong moment of a live view could stop the bridge.
- The settings page gets its QR code library as a normal package, not from inside Homebridge.

## 0.3.8 (2026-12-29)
- **The dial dimmed a lamp but didn't switch it off** when the lamp uses Adaptive Lighting. Every step of dimming also gives the lamp a new white,
  and one that went out right after the "off" switched it on again, at its lowest brightness. More turns to the left then did nothing. The same
  could happen when a lamp was dimmed and switched off in Home at the same moment.

Nothing changes in your settings or in Apple Home.

## 0.3.7 (2026-12-25)
Four fixes, found while testing 1.0.0:
- **Energy in Apple Home**: the total was only saved at the start and at a clean stop, so a power cut lost everything in between. It is now saved
  every few minutes.
- **Buttons**: a button that was taken off the hub silenced the ones after it.
- **Cameras**: ffmpeg that could not be started for a recording stopped the whole bridge. Now only that recording fails.
- **Moving from homebridge-kasa-python** showed an error although it had worked.

Nothing changes in your settings or in Apple Home.

## 0.3.6 (2026-12-25)
Checked against [Homebridge's rules for plugins](https://github.com/homebridge/plugins/wiki/Verified-Plugins).
- **A mistake in a config edited by hand no longer stops Homebridge.** Settings that can't be used are left out and named in the log, and the
  rest works.
- The required fields in the config schema are marked the way Homebridge asks for.

## 0.3.5 (2026-12-25)
- **Adaptive Lighting** for lamps with adjustable white (L530, L535, KL130…): Home makes the light cooler by day and warmer in the evening. Turn it
  on in the Home app: press and hold the lamp → colour. It needs a home hub. It never switches a lamp on, and stops when you
  choose a colour yourself. Tested on an L530E and a KL130.
- Lights answer the Home app sooner: some lamps switch at once but confirm late, and the tile showed *loading* until then.
- Lamps with one fixed white, such as the L510, no longer show a white slider that did nothing. Kasa lamps offer the white they can really do.
- **A dial that is turned fast no longer loses turns.** The hub hands them over in bursts, and only the newest ten events were read each
  time: the oldest turns of a burst were dropped, and a press among them could be too. It mattered most without the
  *Faster dial* (Matter), for example for an S200D.
- The README and the guide start with what Tapo Hub does best, such as one dial for almost anything in your Homebridge.
- The *Faster dial* answered every turn with an error ("CurrentLevel is null") in the Matter log. It had no effect, and is gone.

## 0.3.4 (2026-12-25)
A clearer settings page, so you can see which setting belongs to which device.
- **Every device has its own box** that opens and closes, under *Devices*, *Buttons* and *Cameras*. Closed, it shows the status and
  the settings in one line; open, only the settings of that device.
- **Links** lead from a device to its settings in other sections (*Button settings*, *Camera settings*, *Power in Apple Home*).
- **Cameras** is split into logins, your cameras and settings for all cameras. *Show picture* opens in that camera's box, and each option
  says what it does.
- **The [device list](https://pirates-killer.github.io/homebridge-tapo-hub/#/advanced/devices)** now says which version supports what, and how each model was
  tested. It also shows what is coming in 1.0.0, which is not available yet.

Nothing changes in your settings or in Apple Home.

## 0.3.3 (2026-12-25)
Logins that failed for no clear reason, and advice that helps. Found by reading the reports people made to python-kasa and
homebridge-kasa-python, and checked against what the Tapo app does.
- **Switching on Third-Party Compatibility works without a restart.** A device that was found while local
  access was switched off stayed *not supported*, even after the switch was on, until Homebridge was restarted,
  sometimes twice. It is now picked up within a few minutes.
- **The reason and what to do**, in the settings page and the log: local access switched off in the Tapo app, a password the
  device refuses, a Kasa device with newer firmware. Until now these said "newer login method", "owner's account missing" or
  "device error undefined".
- **Capital letters in the e-mail don't matter any more.** Devices compare the address letter by letter, as it was
  typed when the account was made. The usual spellings are now tried too, and so are the other logins TP-Link's own app uses. No
  wrong password is ever sent to a device.
- **Commands that failed now and then**: some firmware answers with a web page right after a command. The
  request is now sent once more.
- A device whose login is refused shows *No Response* in the Home app instead of its last state.
- **The H200 hub is not supported**, although the documentation said so: it uses another login. Buttons and sensors work with an
  H100. Sorry for the mix-up.
- Kasa cameras and doorbells are listed as not supported, and can't show up as an outlet.

## 0.3.2 (2026-12-25)
Thanks to [@mishakim](https://github.com/mishakim), who reported #6 and tested the fixes on a C110 and a
Raspberry Pi 5.
- **ffmpeg problems show up in the settings page, with the fix** (#6): when no ffmpeg works, the *Cameras*
  section says so as soon as the page opens, and on a 64-bit Raspberry Pi gives the command that installs a
  working one, with *Copy command* and *Check again*. It also tells when only a restart is left to do.
- The message names the cause when the file is made for another system, for example a 32-bit ffmpeg on a
  64-bit Raspberry Pi 5 (older Homebridge images came with one).
- A camera no longer shows *ready* in the settings page while ffmpeg doesn't work.

## 0.3.1 (2026-12-23)
Camera fixes:
- **Cameras that hang up when nothing moves** (reported for a C110, #6): some cameras close the connection
  instead of sending an empty answer when there is no motion to report. The plugin took that for a failure
  and showed the camera as not answering ("socket hang up"). It now counts as "no motion".
- A camera that closed the connection in the middle of an answer could stop motion until a restart.
- **ffmpeg problems are explained** (#6): when ffmpeg is there but can't be used, the log and the settings
  page say why (it crashes, no permission, damaged, too slow) instead of "not found". A slow start gets 30 s
  instead of 10 s.
- **ffmpeg path in the settings page** (*Cameras*); a folder works too, and when the path is wrong the plugin
  says so and looks in the usual places.
- **Motion that stops without a sign**: a Tapo C200 has one motion subscription shared by everyone; once
  anything else ends it, the camera keeps answering as if all were well but sends no more motion, so Home
  stops getting motion and HomeKit Secure Video stops recording until Homebridge restarts. The plugin now
  makes the subscription again every 3 minutes (not while motion is on). Setting:
  `cameraMotionRefreshMinutes` (`0` = never).
- **A camera stream that hangs**: when no video comes for 15 s but the connection stays open, the plugin
  now restarts the stream (live view and recordings came back only after a restart before).
- **Camera lines in the log without debug mode**: motion, recordings (started, sent, received by the home
  hub), the first motion-subscription error and camera stream trouble. `cameraEventLog: false` puts them
  back to debug mode only.

## 0.3.0 (2026-12-20)
First stable release of the cameras from the 0.3.0 betas, plus the button fixes:
- **Cameras**: Tapo cameras (C1xx/C2xx/C3xx, TC) in Apple Home with live view (with sound), snapshots and a
  motion sensor for Home's camera notifications. All local, through the camera's Camera Account (made by the
  camera's owner in the Tapo app); found with ONVIF and followed by MAC address. Video is copied as it comes
  (no re-encoding, ~1–2 % of a Raspberry Pi 5 core); sound to AAC-ELD or Opus. Needs ffmpeg.
- **HomeKit Secure Video**: motion recordings in the Home app through a home hub, starting 4 s before the
  motion. Turn it on in the Home app (camera → Recording Options); per-camera *Recording* option in the settings.
- **One camera stream, shared**: Tapo cameras serve each stream to one viewer only; the plugin opens it once
  and shares it, so several phones, snapshots (~0.1 s) and recording work at the same time.
- **The Camera Account password never appears in a process list**: ffmpeg reads the camera through a
  one-time local relay inside the plugin.
- Settings page: *Cameras* card (Camera Accounts, *Find cameras*, *Show picture*, options per camera).
- **Buttons**: a button with "turn buttons" off is one plain button with its battery in Apple Home (no more
  three identical tiles), and its name follows the Tapo name. With turn buttons on, the tiles are labelled
  *Press*, *Turn right* and *Turn left*.

Coming from a 0.3.0 beta: nothing to change. Details of each beta below.

## 0.3.0-beta.6 (2026-12-19)
- **Security: the Camera Account password is no longer on ffmpeg's command line.** Before, ffmpeg got
  `rtsp://user:password@camera/…`, and any account on the computer could read that with `ps`. Now ffmpeg
  reads the camera through a one-time relay inside the plugin (`rtsp://127.0.0.1:<port>/<token>/…`, local
  only, one connection, then it closes) and the relay does the camera's Digest login. Nothing to change in
  your settings. Live view, snapshots and recordings work as before (the video still goes through untouched).
  If you used an earlier camera beta on a computer others can log in to, consider a new Camera Account
  password (Tapo app → camera → Advanced Settings → Camera Account).

## 0.3.0-beta.5 (2026-12-18)
- A one-button device's name in Apple Home now follows its Tapo name (or the name set in the plugin settings).
  Rename it in the Tapo app and Home follows; a name you give it in Home is kept until the Tapo name changes.
  This also puts back the right names on buttons that beta.3 renamed to "Press".

## 0.3.0-beta.4 (2026-12-18)
- Fix: a button with "turn buttons" off showed in Apple Home as a group of three identical tiles (the button,
  an unneeded button-label list, the battery). It is now one plain button with its battery.

## 0.3.0-beta.3 (2026-12-18)
- Fix: the S200B button's three tiles in Apple Home all showed the device name. They are now labelled
  "Press", "Turn right" and "Turn left" (HomeKit ConfiguredName, set once; a name you give a tile in Home is kept).

## 0.3.0-beta.2 (2026-12-17)
- **HomeKit Secure Video (beta)**: motion recordings in the Home app through a home hub, starting 4 s
  before the motion. Turn it on in the Home app (camera → Recording Options). Video copied as it comes
  (fragmented MP4, one fragment per key frame), sound to AAC; keeping the recording buffer costs ~1–2 %
  of one core on a Raspberry Pi 5.
- **One camera stream, shared**: Tapo cameras serve each stream to one viewer only. The plugin now opens
  each stream once and shares it, so two phones can watch at once, and snapshots, live view and recording
  no longer take the stream from each other. Snapshots come from an open stream at once (~0.1 s).
- A camera that's busy (something else reading its stream) now says so instead of "Operation not permitted".
- Settings page: *Recording* option per camera and whether recording is on in Home.

## 0.3.0-beta.1 (2026-12-17)
- **Cameras (beta)**: Tapo cameras in Apple Home with live view (with sound), snapshots and a motion sensor
  that drives Home's camera notifications. Local only, through the camera's Camera Account (made by the
  camera's owner in the Tapo app). Found with ONVIF and followed by MAC address. Video is copied as it
  comes from the camera (no re-encoding, tiny CPU load); sound is converted to AAC-ELD or Opus.
- Settings page: new *Cameras* card: Camera Accounts, *Find cameras*, name, motion / sound / picture
  options per camera, and *Show picture* to check it right away.
- Needs ffmpeg (included in the Homebridge Raspberry Pi and Docker images).
- Live view re-times the camera's frames on arrival (Tapo timestamps repeat or go backwards; the iPhone froze
  after a few seconds) and uses the HD stream from 720p up (the C200's SD stream runs at ~17 fps).
- Debug log: the phone's own reception reports during live view (packets lost, jitter, picture-lost requests).

## 0.2.0 (2026-12-16)
First stable release of everything from the 0.2.0 betas:
- **Matter fast lane** for the S200B dial: turns arrive from the hub over Matter as they happen
  (0.2–0.5 s apart instead of 1–3 s bursts); "Pair now" on the settings page, trigger log stays as fallback.
- **Smooth dimming**: each dial change plays out as a short eased fade; turning left at off keeps the light off.
- **Power in Apple Home** (Matter): plugs as outlets with live power (W) and a lifetime energy total (kWh),
  per plug or "All energy plugs"; one-click "Turn on Matter for this bridge", QR and pairing code on the page.
- **Friendlier setup**: checklist at the top, numbered steps, new logo and page header.
- Fix: "button/sensor updates working again" was logged after a single missed poll, without the
  "paused" message before it; now it only follows a real pause.

## 0.2.0-beta.4 (2026-12-15)
- New logo, shown in the README, the docs and a header at the top of the settings page (version, guide, GitHub, report a problem). `supports-hap` / `supports-matter` keywords for the Homebridge UI.
- Power in Apple Home (Matter, beta): chosen plugs go on the bridge's Matter side as outlets with live
  power (W) and a lifetime energy total (kWh), shown on the tile (iOS 27+) and in the Energy view (27.3+).
  The HomeKit copy is replaced; with Matter off a plug stays in HomeKit. Settings card with a one-click
  "Turn on Matter for this bridge".
- Easier settings page: a setup checklist at the top (ticks off as you go, click to jump), numbered
  steps, "All energy plugs" (`matterAllPlugs`, per-plug opt-out), and the bridge's Matter QR code and
  pairing code shown right on the page, which notices when Apple Home has added it.
- Fast lane: "Pair now" pairs the running bridge with the hub (no restart), live status, the code is no
  longer saved in the config.

## 0.2.0-beta.2
- Dial: smooth by default: every change plays out as a short eased fade (small steps about 70 ms apart)
  instead of one jump per notch; new turns retarget a running fade. Option *Smooth* per button.
- Dial fix: turning left on a light that is already off keeps it off (it used to come back on at 1 % and
  flicker on every further notch).

## 0.2.0-beta.1
- Matter fast lane (beta, opt-in): the hub sends S200B dial turns over Matter as they happen
  (0.2–0.5 s between steps instead of 1–3 s bursts from the trigger log). Uses Homebridge 2.x's own matter.js;
  pairs once with a code from Apple Home or the Tapo app; the trigger log stays as fallback.

## 0.1.0 (2026-12-15)
- Local KLAP and legacy Kasa control of plugs and bulbs, discovery with subnet sweep.
- Several TP-Link accounts; each device matched to its owner locally.
- H100 hub: S200 buttons (press, double press, dial) and T100 motion.
- Dial: step dimming of any Tapo light or any Homebridge accessory, or press a switch per notch.
- Same HomeKit identity as homebridge-kasa-python (drop-in switch keeps rooms and automations).
- "Move from homebridge-kasa-python" button: takes over its child bridge, login and accessories (rooms and automations stay).
- Clear messages for devices that can't be used yet (older firmware, cameras).
- Buttons: after a press or turn, that button is followed closely for 4 s (faster double press and dial).
- Dial controls a list of things at once (like a Home automation), in both modes.
- Settings page fits phone screens (stacked rows, no sideways scrolling).
- Settings page: accounts, device finder, hide devices, live button tester, dial editor.
