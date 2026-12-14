# Testing <span class="badge dev">developer</span>

```bash
npm test                      # unit + protocol tests (node --test)
node test/e2e/hb-smoke.js     # real Homebridge + simulated devices
npm run lint
```

- `test/sim/tapo-sim.js` is a **device simulator**: a real KLAP server on 127.0.0.1 that behaves like a
  plug, a bulb or a hub with children, including button and motion logs. Tests use it with several
  accounts, dropped sessions (403) and concurrent requests.
- `test/e2e/hb-smoke.js` starts Homebridge 2.5 in insecure mode with the plugin and three simulated
  devices, then checks through HomeKit: accessories appear, an outlet switches, On + Brightness become
  one device request, the dial dims a bulb, motion is reported, and no warnings are logged.

Please add a simulator case for any new device type or protocol detail.
