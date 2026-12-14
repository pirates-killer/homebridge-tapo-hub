# Architecture <span class="badge dev">developer</span>

```
index.js              registers the platform; adopts kasa-python's cache (lib/migrate.js)
platform.js           discovery loop, per-device polling, accessories, hubs
lib/discovery.js      UDP broadcast + subnet sweep (Tapo 20002, Kasa 9999)
lib/transport/klap.js KLAP v1/v2 session, account matching, request queue, re-handshake
lib/transport/xor.js  legacy Kasa (TCP 9999)
lib/device.js         TapoDevice / KasaDevice: getInfo, setInfo, energy, hub children
lib/hubwatch.js       polls hub trigger logs, turns them into button/motion events
lib/rotation.js       dial bindings: level (step a value) and press (switch per notch)
lib/homekit-remote.js reads other bridges' accessories over Homebridge's insecure HAP API
lib/migrate.js        moving from homebridge-kasa-python
accessories/          HomeKit services per device type
homebridge-ui/        settings page (server.js runs inside the Homebridge UI)
```

## Principles

- **Local only.** No cloud calls. Passwords are only used for the local login.
- **Never give up on a device.** Failures back off to 30 s and trigger a rediscovery; a device that
  answers again is marked reachable.
- **Accounts are matched, not guessed.** The device's first handshake message proves which account
  it expects; Tapo Hub checks that offline before logging in, so no wrong password is ever sent.
- **One request at a time per device.** The transport queues requests (KLAP sequence numbers must
  stay in order), and HomeKit writes that arrive together (On + Brightness + Hue) are merged into
  one request.
- **Stable HomeKit identity.** Accessory UUID = `uuid.generate(device_id)`.

## Hub events

Tapo hubs have no local push. The official app itself polls `get_trigger_logs` of each child through
the hub; Tapo Hub does the same (about 20 ms per request) and keeps a cursor per child, so nothing is
reported twice or lost.
