# Shared devices and several accounts <span class="badge user">everyone</span>

A Tapo device only accepts the login of **the account that owns it**. When someone shares a device
with you in the Tapo app, it still belongs to their account.

So if your partner set up the bedroom lamp and shared it with you, add **both accounts** in step 1 of
the settings. Tapo Hub works out which device belongs to which account by itself, **without trying
wrong passwords** on your devices (a device can lock you out after several failed logins).

- The settings page shows the owning account of every device in the **Account** column.
- **owner's account missing** means a device belongs to an account that isn't in the list.
- **login refused** <span class="badge beta">beta 0.5.0</span> means the device is yours, but doesn't take your password
  ([what to do](guide/troubleshooting.md)).
- Capital letters count, in the **password** and in the **e-mail**: a device compares the address as it was typed when the
  account was made (often with a capital first letter, from a phone). <span class="badge beta">beta 0.5.0</span> tries the usual spellings of the e-mail by itself.
- Passwords are stored in Homebridge's config, like every other plugin's settings, and are only used
  to log in to your devices on your own network.

?> Cameras are the exception: they use a separate local **Camera Account** that the owner creates in the
Tapo app. See [Cameras](guide/cameras.md).
