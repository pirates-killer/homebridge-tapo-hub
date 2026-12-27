# Tapo local protocol <span class="badge dev">developer</span>

## Discovery

UDP to port 20002 with a fixed 16-byte probe. Answers carry a 16-byte header and then JSON:
`device_id`, `device_type`, `device_model`, `ip`, `mac`, `mgt_encrypt_schm` (`encrypt_type`,
`http_port`, `is_support_https`, `lv`) and `owner` (MD5 of the owner's e-mail, upper-case hex).
Legacy Kasa devices answer an XOR-encrypted `get_sysinfo` on UDP 9999 (Kasa cameras one level deeper:
`get_sysinfo.system`, type `IOT.IPCAMERA`).

What the answer says about the login:

| Answer | Login | In Tapo Hub |
|---|---|---|
| `encrypt_type: KLAP`, `SMART.*` | KLAP | yes |
| `encrypt_type: KLAP`, `IOT.*` | KLAP around the old Kasa commands (`get_sysinfo`…) | <span class="badge beta">beta 1.0.0</span> |
| `encrypt_type: AES` | older login, or firmware between two methods | <span class="badge beta">beta 1.0.0</span>, where the user allows it |
| `encrypt_type: TPAP` | the newer one (SPAKE2+); most plugs and bulbs go back to KLAP while Third-Party Compatibility is on | <span class="badge beta">beta 1.0.0</span> |
| hub with only `is_support_https: true` (H200, H500) | HTTPS + AES, like cameras | <span class="badge beta">beta 1.0.0</span> |

The method of a device can change at any time (that switch, a firmware update). Discovery repeats every two
minutes, and a device that turns to KLAP is used from then on.

## KLAP

1. `POST /app/handshake1` with 16 random bytes (local seed). Answer: remote seed (16) + server hash (32).
2. The client checks `server hash = SHA256(local seed + remote seed + auth hash)` for each account it
   knows. This identifies the owning account without a failed login.
   Auth hash v2 = `SHA256(SHA1(email) + SHA1(password))`; v1 = `MD5(MD5(email) + MD5(password))`.
   The e-mail counts letter by letter, as typed when the account was made, so the usual spellings are compared
   too (`me@…`, `Me@…`, `Me@Example.com`). So are the other logins the Tapo app knows: the password `kasaSetup`,
   the "default password" `MD5hex(MD5hex(email) + "_" + MAC)`, and the ones for devices without an account.
   All of this happens in the plugin. Step 3 is only sent after a match, so nothing counts as a failed login.
3. `POST /app/handshake2` with `SHA256(remote seed + local seed + auth hash)`; keep the session cookie.
4. Session keys from `local seed + remote seed + auth hash`: key = `SHA256("lsk"+…)[0:16]`,
   iv = `SHA256("iv"+…)` (first 12 bytes + 4-byte sequence), signature key = `SHA256("ldk"+…)[0:28]`.
5. Requests: `POST /app/request?seq=N`, body = `SHA256(sig key + seq + ciphertext) + AES-128-CBC(json)`.
   The sequence number goes up by one per request.

Sessions last about 24 hours; Tapo Hub renews after 20 hours and on any session error. Some firmware ends them
much earlier (L530 1.4.x: about every 22 seconds) with HTTP 403: a new login follows by itself, without a log line.

Some firmware answers with the page `<html><body><center>200 OK</center></body></html>`, with or without an HTTP
header. Right after a command it means *busy*: the request is sent once more after half a second. As the answer to
handshake1 (which must be exactly 48 bytes; the page has 49) it means the device wants no local login.

## TPAP <span class="badge beta">beta 1.0.0</span>

Used while Third-Party Compatibility is off. Read from the Tapo app (`IoTTpapTransport`) and confirmed on a P110, L510E, L530E and H100. While the
switch is on, the first step answers `tpap_preferred: false` without an offer, and KLAP is the login; while it is off, KLAP answers HTTP 403.

1. `POST /` with `{method: "login", params: {sub_method}}`: `discover` (which password forms it takes: `pake` 2 = account password),
   `pake_register` (random numbers, salt, rounds, the device's share), `pake_share` (our share and proof → its proof, `stok`,
   `start_seq`). The exchange is SPAKE2+ on P-256 (RFC 9383); the password itself never leaves the plugin.
2. What is hashed: `email/password`, or what `extra_crypt` asks for (`password_shadow` 2: SHA1 of the password; 3: SHA1 of
   `MD5(email)_MAC`).
3. Requests: `POST /stok=<stok>/ds`, 4 bytes counter + AES-128-CCM. Key and nonce come from the exchange (HKDF); the last 4 bytes of the
   nonce are the counter. 401, -40401, -40404 or -2203: the session is over.

A wrong password can only be found out by trying, and devices lock their login after a few. So only the account whose
e-mail matches `owner` is used, and a refused login is not tried again for an hour.

## The older login (AES)

`POST /app` with an RSA key → a session key; `login_device` with the account → a token; then `securePassthrough`. The device gets
the account **without proving first that it knows it**. KLAP, TPAP and the camera login all make the device prove it. Anything on the network
that answers discovery as "your plug, older login" would get the password, so it is only used for devices with `olderLogin: true`.
A known device that suddenly asks for it is not followed.

### TPAP of cameras, H200 and H500

The same exchange inside HTTPS on port 443 (`transport/camera-tpap.js`). Differences, from the Tapo app, pytapo, tapo and tapo-v4-protocol:

- What is offered stands in the discovery answer (`tpap: { pake, tls, port, user_hash_type }`). Asked in the login itself, many cameras refuse (`-40209`).
- The user is always `admin`; the credential is a hash of the TP-Link password alone. Seen on real cameras: MD5, lower case (C510W, C120, C220);
  SHA-256, upper case, inside SHA-256-crypt (`passwd_id` 5; C200 1.4.6); the plain password inside SHA-256-crypt (C120 1.9.4 after an update).
  A wrong form counts as a wrong password, so two are tried at most, and the one that worked is kept in `cameras.json`.
- A refused login is `-40401`, also for a moment after a session has ended. With Third-Party Compatibility off, cameras hold a token of TP-Link's
  cloud instead of the password and refuse the password in every form.
- Every request must be a `multipleRequest` (a bare one: `-40209`, and the session is gone). The token goes into the address unencoded (`-40421` otherwise).
- An older login that answers `-40211` means: this firmware wants TPAP. `transport/camera.js` then changes over, in both directions.

### Finding them

Cameras, H200 and H500 don't answer the 16-byte probe. They want one with a public key: header `02 00 0001`, length, flags `11 00`, a random number,
CRC-32 (computed with `5A6B7C8D` in its place), then `{"params":{"rsa_key":"<PEM>"}}`. Part of the answer (`encrypt_info`) is sealed with that key: RSA-OAEP
(SHA-1) gives an AES-128-CBC key and IV; inside is among others `owner`, the MD5 of the account the camera belongs to. Seen on a real C200 (1.5.7).

## Cameras and the H200

HTTPS with the user `admin`. The device sends a nonce and `device_confirm = SHA256(cnonce + hash + nonce) + nonce + cnonce`, with
`hash` = SHA256 or MD5 of the TP-Link password. Every account is compared with it here; a wrong one is never sent. Then
`digest_passwd`, `stok`, and `securePassthrough` with AES-128-CBC and the headers `Seq` and `Tapo_tag`.
Requests go in `multipleRequest`: `getChildDeviceList`, `controlChild` (`childControl.request_data`), `getSirenStatus`,
`setSirenStatus`, `getLensMaskConfig`, `setLensMaskConfig`. `get_trigger_logs` stays empty on an H200
([python-kasa#1699](https://github.com/python-kasa/python-kasa/issues/1699)), so buttons can't work there.

## Vacuums, chime and locks

- **Vacuums**: `getVacStatus.status` (0 standby, 1 cleaning, 2 mapping, 4 going home, 5 charging, 6 charged, 7 paused; 10, 12 and 14 are
  paused forms of 2, 11 and 13), `getBatteryInfo`, `setSwitchClean`, `setRobotPause`, `setSwitchCharge`.
- **Chime**: `get_chime_alarm_configure`, `play_alarm`.
- **Locks**: `getDeviceRunningInfo.lock_status`: **0 is locked, 1 is unlocked**, 3 and 6 stuck while unlocking, 4 and 7 stuck while
  locking, 2 not set up.

## Devices with several relays <span class="badge beta">beta 1.0.0</span>

S112, power strips and wall switches with several buttons: the box has no `device_on`, its relays are children.
`get_child_device_list` has their full state, `control_child` (below) switches one. The Tapo app always uses the
`multipleRequest` form; Tapo Hub does too, and falls back to a single request when a device refuses it.

| `category` | What | Fields |
|---|---|---|
| `plug.powerstrip.sub-plug` | socket of a strip | `device_on`, `position` |
| `plug.relaymodel.sub-plug` | S112 relay | `device_on`, `active_status`, `sub_device_mode` (`wireless_switch`: nothing to switch) |
| `plug.relaymodel.sub-motor` | S112 as roller | below |
| `switch.sub-plug` | button of a wall switch | `device_on` |

An S112 can list relays and motor together: only those with `active_status` = `active` count (`device_mode` is
`switch` or `motor`). Roller: `set_device_info` with `motor_status` (`open`, `close`, `pause`) or
`motor_target_pos` (0 closed … 100 open). It reports `motor_status`, `current_pos`, `target_pos` (the name differs
from the one you write), `full_action_time` (> 0 once calibrated) and `motor_stuck`.
Power per relay: `get_energy_usage`, `get_current_power` (W), `get_emeter_data` (`power_mw`); models answer
different ones. Read from the Tapo app 3.23.114. Confirmed on an S112 (firmware 1.4.1) in switch mode: the child list,
switching and all three energy requests. Roller mode and power strips are not confirmed on a device yet.

## Hub children

`control_child` with `{ device_id, requestData: { method: "multipleRequest", params: { requests: [...] } } }`.
`get_trigger_logs` (`page_size`, `start_id`) returns events newest first with an increasing `id`:
`singleClick`, `doubleClick`, `rotation` (`params.rotate_deg`, positive = clockwise), `motion`.

### Doorbells

When somebody presses the button, the doorbell (or its hub) broadcasts to UDP port 20005, several times. The content isn't read; the sender's address
tells which one it is (`camera/rings.js`).
