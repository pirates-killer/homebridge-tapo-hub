# Tapo local protocol <span class="badge dev">developer</span>

## Discovery

UDP to port 20002 with a fixed 16-byte probe. Answers carry a 16-byte header and then JSON:
`device_id`, `device_type`, `device_model`, `ip`, `mac`, `mgt_encrypt_schm` (`encrypt_type`,
`http_port`, `is_support_https`, `lv`) and `owner` (MD5 of the owner's e-mail, upper-case hex).
Legacy Kasa devices answer an XOR-encrypted `get_sysinfo` on UDP 9999.

## KLAP

1. `POST /app/handshake1` with 16 random bytes (local seed). Answer: remote seed (16) + server hash (32).
2. The client checks `server hash = SHA256(local seed + remote seed + auth hash)` for each account it
   knows. This identifies the owning account without a failed login.
   Auth hash v2 = `SHA256(SHA1(email) + SHA1(password))`; v1 = `MD5(MD5(email) + MD5(password))`.
3. `POST /app/handshake2` with `SHA256(remote seed + local seed + auth hash)`; keep the session cookie.
4. Session keys from `local seed + remote seed + auth hash`: key = `SHA256("lsk"+…)[0:16]`,
   iv = `SHA256("iv"+…)` (first 12 bytes + 4-byte sequence), signature key = `SHA256("ldk"+…)[0:28]`.
5. Requests: `POST /app/request?seq=N`, body = `SHA256(sig key + seq + ciphertext) + AES-128-CBC(json)`.
   The sequence number goes up by one per request.

Sessions last about 24 hours; Tapo Hub renews after 20 hours and on any session error.

## Devices with several relays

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
