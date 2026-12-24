# Testing <span class="badge dev">developer</span>

```bash
npm test                      # unit + protocol tests (node --test)
node test/e2e/hb-smoke.js     # real Homebridge + simulated devices
node test/e2e/login.js        # real Homebridge + devices with login troubles
node test/e2e/matter-plug.js  # real Homebridge with Matter on + a simulated energy plug
node test/e2e/relays.js        # real Homebridge + simulated S112s and a power strip (--log shows the relay log)
npm run lint
```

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
replacing its `answer()`. Don't copy them into this repository: that project is GPL.

Please add a simulator case for any new device type or protocol detail.
