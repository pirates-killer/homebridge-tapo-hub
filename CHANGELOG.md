# Changelog

## 1.0.0-rc.1 (2027-01-02)
The release candidate of 1.0.0: when nothing new turns up, this becomes 1.0.0 as it is.

Nearly every Tapo and Kasa device that can be used on the home network, TP-Link's new login, camera switches and much more: everything from the 1.0.0
betas below. **Coming from 0.3, your devices keep their rooms, scenes and automations**, and new options are off until you tick them. What looks different:
buttons and motion sensors no longer show a battery percentage that nobody had measured, only *low battery*; and a power strip or S112 that was one tile
without a use becomes a tile per socket or switch.

**Not every device was tested on a real one.** The [device table](https://pirates-killer.github.io/homebridge-tapo-hub/#/advanced/devices) says which.
The garage door, robot vacuums and the switches of cameras are marked *experimental* until an owner confirms them. If you have one,
[please tell us how it goes](https://github.com/pirates-killer/homebridge-tapo-hub/issues/new/choose), also when it just works.

Since 1.0.0-beta.4 every accessory and every setting was tested with "what if": what if it is unplugged, was changed in the Tapo app, is tapped twice,
loses its answer, or Homebridge restarts just then? That found these, all fixed:
- **Garage door**: when the relay's answer got lost, its button was pressed a second time, which can stop or turn the door. A *close* right after an *open*
  did the same. And one incomplete answer at the start could remove the door from Home.
- **Infrared keys, chime, Empty Bin**: also sent twice when an answer got lost. A second "power" switches a TV off again.
- **Radiator valves**: a temperature set while the valve is off switched the heating on. It is now kept for the next time it heats.
- **Robot vacuums**: a tap for what Home showed already did nothing, also when the vacuum was away or had been changed in the Tapo app.
- **Lamps**: 0 % brightness was the lowest light; now it is off.
- **Party, Relax and strip effects**: switching one off that wasn't on could change the lamp.
- **Camera lamps**: two taps at once could cancel each other, and the camera's settings in Home showed old values while it was away.
- **A switch you ticked** could disappear from Home, with its automations, after one odd answer of the device.
- **Switches and radiator valves on a hub, relays**: a tap at the moment the state was read jumped back in Home for a second.
- **Doorbell**: when its port was taken at the start, the button stayed silent until a restart. Now it is tried again.
- **Settings**: a very large number made a timer run non-stop.
- **Log**: with debug logging on, an unreadable answer or a broken `config.json` was quoted in the log, which could show a part of a password.

Also new since 1.0.0-beta.4:
- **Live view that stutters or stays broken for the first seconds**, mostly on an Apple TV. The video could start before the viewer was ready; now it
  waits for it (about a second). Confirmed with a C200.
- **A value the device hasn't told is *No Response*, never a guess**: switches, lamps, fans, vacuums, locks and radiator valves before
  their first reading, and the target of a door lock in a state this plugin doesn't know (it said "should be locked").
- **Batteries**: S200, T100 and others only tell whether the battery is low. Home showed 100 % or 10 %, which nobody had measured; now it
  shows the low-battery warning only. Devices that do measure a percentage keep it.
- **Motion** is *No Response* while the hub's event log can't be read, or while a camera is away. It said "no motion".
- **Several relays** (S112, power strips): accessories that are no longer used are removed after the device has said so for a minute. Two
  answers in a row, seconds apart, were enough before, and removing one costs its room and automations.
- The settings page gets its QR code library as a normal package, not from inside Homebridge.
- [Homebridge's own checks](https://github.com/homebridge/plugins/blob/latest/CHECKS.md) for certified plugins run on every change.

## 1.0.0-beta.4 (2026-12-29)
Fixed:
- **The dial dimmed a lamp but didn't switch it off** when the lamp uses Adaptive Lighting. Every step of dimming also gives the lamp a new white,
  and one that went out right after the "off" switched it on again, at its lowest brightness. More turns to the left then did nothing. The same
  could happen when a lamp was dimmed and switched off in Home at the same moment.

New in the [troubleshooting guide](docs/guide/troubleshooting.md): a plug that shows its watts in Apple Home and doesn't respond there.

## 1.0.0-beta.3 (2026-12-29)
Homebridge's review of our BroadLink plugin found tiles that showed something the device never did. So every accessory here was checked for the same:
Home should only show what a device said, and only hear "done" when it was done.

Fixed:
- **Garage door**: asked twice at the same moment (a scene and a tap), it pressed the opener's button twice, which can stop or turn the door. Now once.
- **Devices on a hub**: when the hub answers but doesn't give the state of its devices, they kept their last state without a word. Now they show
  *No Response*, the log says so, and a garage door doesn't move on old news.
- **Homebridge starts while a device is unplugged**: Home said "done" to a tap although nothing was sent, and showed the state from last time. Now *No Response*.
- **A device whose login changes while it is failing** never became *No Response*.
- **The dial and other plugins**: a refused command counted as done, and a missing value as the lowest one, so a turn could set a heater to its minimum.
- **Robot vacuums**: one in Matter was never set up when it missed one answer at the start. "Back to the dock" did nothing while it was paused.
- **T310, T315, T300, T110, presence**: no reading yet is *No Response*, not 0 °C, dry, closed or nobody there. A **T100** that is away is not "no motion".
- **Plugs in Matter**: an unplugged one shows *No Response* in Apple Home and no longer the watts of its last reading.
- **Plugs**: *In Use* goes off together with the plug, not up to 30 seconds later.
- **Lamps**: a command that fails after Home got its answer is taken back at once.
- A device on a hub that is away itself no longer shows its old state for a moment when the hub comes back.

## 1.0.0-beta.2 (2026-12-27)
Every setting in the Tapo app was compared with what Tapo Hub does; this is what was worth adding. It runs on the author's Homebridge (P110, L510E,
L530E, H100 with S200B and T100, C200), but **nobody has confirmed the new switches on a real device yet**: they follow the Tapo app and other
projects, and were tested with simulated devices.

Fixed:
- **H200 and H500 were never found**: like cameras, they only answer a longer search packet (seen on a real C200, whose answer Tapo Hub now reads).
- **Doors, leaks and presence** (T110, T300 …) on an H100 come from the hub's event log: a door that was open for only a moment is no longer missed.
- **Newer cameras**: pets, vehicles, crossed lines and packages count as motion. A covered camera is shown as tampered with.
- Motion with several detectors ends when the last one is quiet, not the first.

New, all of it off until you tick it:
- **Cameras**: floodlight, Siren, Auto Tracking and Viewpoints as switches; Status LED and Night Vision in the camera's settings in the Home app. They need
  the TP-Link account that owns the camera.
- **TP-Link's new login (TPAP) for cameras, H200 and H500**, with the three password forms that other projects have seen. The account is chosen by the
  owner the camera names, so a wrong one is never tried.
- **Doorbells**: the button of a wired doorbell rings in Home; the one on a hub is a button for automations.
- **H110**: its sensors like on an H100, and the keys of its infrared remotes as switches.
- **Robot vacuums as vacuums** in Apple Home, through Matter; Empty Bin and Locate as buttons.
- **S110E as a garage door**, together with a door sensor. It is never moved without knowing where the door is.
- **Status Lights**: one switch for the small lights on all the plugs, switches and hubs you tick.
- **Party and Relax** of a bulb, the **last effect** of a light strip, and a radiator valve's **Child Lock** and **Boost** as switches, inside the device in Home
  and with the names they have in the Tapo app. Each has its own tick (only *Relax*, for example), and the settings page says for each device what a tick adds.
- **Presence sensors** also show how light it is.
- **Settings page**: the fields for a login only show while you add one. A badge says whether the Matter fast lane and the bridge for *Power in Apple Home* are paired, not paired yet, or need a restart.
- The log says why a plug switched itself off (too hot, too much power, charging finished), and when a radiator valve notices an open window.

## 1.0.0-beta.1 (2026-12-25)
The first public beta of 1.0.0. Nearly every Tapo and Kasa device that can be used on the home network. **Most of it was not tested on a real device at home**: the
[device table](https://pirates-killer.github.io/homebridge-tapo-hub/#/advanced/devices) says for each one whether it is tested, checked
against recordings of a real one, or built from what TP-Link's app does.
- **On the hub**: door and window (T110), water leak (T300), temperature and humidity (T310, T315), presence, battery switches (S210,
  S220) and radiator valves (KE100). A device added to the hub later appears without a restart. The hub's siren can be a switch.
- **Hubs H200 and H500**: the same devices, without buttons (this hub doesn't hand out presses).
- **Lights**: brightness for dimmers and dimmer plugs, both parts of an L730, the fan of a KS240.
- **Kasa**: newer firmware that needs a login, power strips and double plugs one outlet per socket, dimmers, light strips. A device
  that gets the new firmware keeps its place in Apple Home.
- **Robot vacuums** (start, back to the dock, battery), the **D100C chime**, and **door locks**, which only show their state (not the DL100: it needs TP-Link's cloud).
- **Cameras**: the privacy mode as a switch, if you want it; wired doorbells with a Camera Account.
- **TP-Link's new login (TPAP) works**: Third-Party Compatibility in the Tapo app can be on or off, and switching it is followed within
  seconds. Tested on a P110, L510E, L530E and H100. The older one (AES) only for devices you allow it for,
  because it gives them your password before they have proved that they are real.
- HomeKit allows 149 accessories on one bridge; the log says so when they are used up.
- New dependency: `@noble/curves`, for the newer login.

Fixed, most of it found by reading all the code again and by playing reports for python-kasa and Home Assistant with simulated devices:
- **Energy in Apple Home**: the total was only saved at the start and at a clean stop, so a power cut lost everything in between. A plug that
  reports 0 for a moment after a restart is no longer counted twice, and one that is late with its first reading keeps its power readings.
- **Buttons**: a button that was taken off the hub silenced the ones after it. The dial can control dimmers.
- **Cameras**: ffmpeg that could not be started for a recording stopped the whole bridge. A live view that Home prepares and never starts
  gives its ports back.
- **Moving from homebridge-kasa-python** showed an error although it had worked.
- **Logins**: a device that has had too many wrong logins is left alone for an hour. An HS200 with firmware 1.4.0 gets advice that helps.
- **ES20M**: asked once a minute, because it can hang when it is asked every few seconds.
- A connection the device closes at the wrong moment is tried again at once. On a full bridge, one device without room no longer keeps the
  others out. Less writing to the SD card.

Nothing changes for devices that are in Apple Home already: they keep their rooms and automations, and a dimmer that was an outlet stays one.

### From the 0.5.0 betas
There is no normal 0.5.0 (or 0.4.0): their betas grew into this version. Thanks to [@vitva](https://github.com/vitva), who asked for the S112
(#10) and tested it on a real one.
- **Tapo S112**: its two relays are two switches in Apple Home, confirmed on a real S112 (firmware 1.4.1). In roller
  mode it is a window covering with open, close and position, after the calibration in the Tapo app.
- **Power strips** (P300, P304M, P306, P316M, P210M, P400M, TP25…): one outlet per socket. Wall switches with several
  buttons: one switch per button. Until now these were a single tile that did nothing.
- **Power and energy per relay** in Apple Home through Matter, for relays and sockets with a meter (S112 in switch
  mode, P304M, P316M), chosen in *Power in Apple Home* like plugs.
- **Not tested on a real device yet**: roller mode, power strips and wall switches with several buttons. They are built
  from what the Tapo app does and tested with simulated devices. If you have one, please tell us how it goes.
- **Tapo S110E**: a switch, with watts and kWh through Matter (not tested on a real one yet).
- **Cameras that send H.265**: the log and the settings page say why there is no video, and what to do.
- The guide says what to do when *Recording Options* is missing in the Home app (thanks to [@mishakim](https://github.com/mishakim), #6).
- The old single tile of such a device is replaced, so the new ones need their room and automations.
- **Relay log**: `"relayLog": true` writes what these devices report and answer to the log, without names, ids or
  addresses, so you can post it. Off in normal versions, on in betas.

Coming from a 0.5.0 beta: nothing to change.

## 0.5.0-beta.4 (2026-12-25)
0.5.0-beta.3 with 0.3.6 (below): a mistake in a config edited by hand no longer stops Homebridge. Nothing else changes.

## 0.5.0-beta.3 (2026-12-25)
0.5.0-beta.2 with 0.3.5 (below): Adaptive Lighting, lights that answer sooner, and a dial that is turned fast, such as an S200D, no longer
loses turns.

## 0.5.0-beta.2 (2026-12-25)
0.5.0-beta.1 with the clearer settings page of 0.3.4 (below): every device has its own box, and a module or strip lists its relays
or sockets in it. Nothing else changes: devices, settings and Apple Home stay as they are.

## 0.5.0-beta.1 (2026-12-25)
The relays of 0.4.0-beta.1 and the login fixes of 0.3.3 (both below), plus:
- **Tapo S110E**: a switch, with watts and kWh in Apple Home through Matter like a plug. Not tested on a real one yet.
- **Cameras that send H.265** (possible on 2K and 4K models): Apple Home can't show it. The log and the settings page now say
  so and what to do. Until now the plugin restarted the camera stream every 15 seconds without a reason.
- Power sent back by solar panels: *In Use* counts it, and unreadable values some meters send with it no longer
  spoil the whole reading.
- The guide and the settings page say what to do when *Recording Options* is missing in the Home app: restart the iPhone
  (thanks to [@mishakim](https://github.com/mishakim), #6).

## 0.4.0-beta.1 (2026-12-25)
**Beta. Nobody on the project owns these devices: built from what the Tapo app does and tested with simulated
ones. Please tell us how it goes on a real one.** Asked for by [@vitva](https://github.com/vitva) in #10.
- **Tapo S112**: its two relays are two switches in Apple Home. In roller mode it is a window covering with open,
  close and position (after the calibration in the Tapo app). Changing the work mode is noticed by itself.
- **Power strips** (P300, P304M, P306, P316M, P210M, P400M, TP25…): one outlet per socket. Until now a strip was a
  single outlet that did nothing; the same goes for wall switches with several buttons.
- **Power and energy per relay** in Apple Home through Matter, for relays and sockets with a meter (S112 in switch
  mode, P304M, P316M), chosen in *Power in Apple Home* like plugs.
- The old single tile of such a device is replaced, so the new ones need their room and automations.
- **Relay log**: beta versions write what these devices report and answer to the log, without names, ids or addresses,
  so you can post it. `relayLog` turns it on or off.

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
