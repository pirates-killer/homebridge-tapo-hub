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

## Hub children

`control_child` with `{ device_id, requestData: { method: "multipleRequest", params: { requests: [...] } } }`.
`get_trigger_logs` (`page_size`, `start_id`) returns events newest first with an increasing `id`:
`singleClick`, `doubleClick`, `rotation` (`params.rotate_deg`, positive = clockwise), `motion`.
