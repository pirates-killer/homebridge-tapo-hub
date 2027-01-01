# Testing <span class="badge dev">developer</span>

```bash
npm test                      # unit + protocol tests (node --test)
node test/e2e/hb-smoke.js     # real Homebridge + simulated devices
node test/e2e/login.js        # real Homebridge + devices with login troubles
node test/e2e/away.js         # Homebridge starts while a device is unplugged
node test/e2e/matter-plug.js  # real Homebridge with Matter on + a simulated energy plug
node test/e2e/relays.js        # real Homebridge + simulated S112s and a power strip (--log shows the relay log)
node test/e2e/hub-devices.js   # everything that can sit on a hub
node test/e2e/lights.js        # dimmers, two-part lamps, fan, Adaptive Lighting
node test/e2e/kasa.js          # Kasa with old and new firmware, and one that gets its update meanwhile
node test/e2e/more-devices.js  # vacuums, chime, locks, H200, the older login
npm run lint
OLD_PLUGIN=<folder of an installed 0.3.8> node test/e2e/upgrade.js   # to this version and back: everything keeps its place in Home
WHAT_IF_SEED=5000 WHAT_IF_RUNS=300 node --test test/whatIfRandom.test.js   # other random stories

node --expose-gc test/soak.js 600         # does it leak or get slower? 10 minutes = most of a day of normal use
node --expose-gc test/soak.js 600 camera  # the same for live view, snapshots and recordings
```

On GitHub every push also goes through [Homebridge's own checks](https://github.com/homebridge/plugins/blob/latest/CHECKS.md)
(`.github/workflows/homebridge-checks.yml`). Don't release a version unless they all pass, also the "points to review".

The e2e tests use addresses such as 127.0.0.11 and the real discovery ports. If a Homebridge runs on the same computer,
keep them apart: `unshare -rn sh -c "ip link set lo up; node test/e2e/kasa.js"` (Linux).

- `test/sim/tapo-sim.js` is a **device simulator**: a real KLAP server on 127.0.0.1 that behaves like a
  plug, a bulb or a hub with children, including button and motion logs. Tests use it with several
  accounts, dropped sessions (403) and concurrent requests.
- `test/e2e/hb-smoke.js` starts Homebridge 2.5 in insecure mode with the plugin and three simulated
  devices, then checks through HomeKit: accessories appear, an outlet switches, On + Brightness become
  one device request, the dial dims a bulb, motion is reported, and no warnings are logged.

- `test/login.test.js` and `test/e2e/login.js` cover logins: other spellings of the e-mail, the passwords
  TP-Link's app uses, a refused password, the "200 OK" page, a device whose login method changes while
  Homebridge runs, an H200's real discovery answer and Kasa cameras. The simulator plays these with `login`,
  `encrypt`, `pages` and `refuse`.
- `test/e2e/matter-plug.js` starts Homebridge with Matter on for the bridge and a simulated P110 set to
  *Power in Apple Home*: the plug is registered on the Matter bridge, power and energy updates run and
  the energy counter is saved.
- `test/sim/kasa-sim.js`, `test/sim/logins.js` (TPAP and AES) and `test/sim/camera-hub-sim.js` (H200) play the device's side of the other
  protocols. They don't use the plugin's own code, so one mistake can't hide in both.
- `test/regressions.test.js` plays problems again that were reported here, or for the same devices in python-kasa and Home Assistant. Each test
  names its report. Reading their new issues now and then is the cheapest way to find our next bug.
- `test/shown-states.test.js`: Home only shows what a device said, and only hears "done" when it was done. New accessories belong in here.
- `test/whatIf*.test.js` ask "what if" for everything: each accessory type tapped while it is away, refuses, was changed in the Tapo app, is tapped
  twice, or restarts (`whatIfTaps`); the garage door (`whatIfGarage`); each setting with odd values, and no password in any log line (`whatIfOptions`, which
  also fails when a setting is in no test); camera switches (`whatIfCameras`); and random stories, where "ok" has to mean done and Home has to show what the
  device is in the end (`whatIfRandom`). A new accessory goes into the tables of `whatIfTaps` and `whatIfRandom`.
- **Commands that can't be repeated** (a garage door's button, an infrared key, a chime) are sent with `{ once: true }`: when their answer gets lost they
  are not sent again.
- `test/tpap.test.js` also compares SPAKE2+ with the test numbers in RFC 9383.
- `test/matter.test.js` covers the fast lane (against the dev copy of matter.js), the arbiter, the
  energy counter and the Matter plug with a fake `api.matter`.

- `test/e2e/relays.js` starts the same Homebridge three times: with the boxes as older versions saw them, with
  their relays (switching, a moving shutter, a changed work mode, offline and back), and once more to check
  that every accessory kept its identity.

## Screenshots

`node scripts/ui-preview.js --shots` renders the settings page with demo data (no Homebridge, no
devices) and redraws the screenshots in `docs/images/` with headless Chrome (ImageMagick trims them).
Without `--shots` it only writes the preview pages, to open in a browser.

Recordings of real devices (python-kasa has many in `tests/fixtures`) can be played back through the simulator by
replacing its `answer()`. Keep the recordings outside this repository.

Please add a simulator case for any new device type or protocol detail.
