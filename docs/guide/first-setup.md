# First setup, step by step <span class="badge user">everyone</span>

Open **Plugins → Tapo Hub → ⋮ → Plugin Config**. The settings page has three steps.

## 1. TP-Link accounts

Type the **e-mail and password** you use in the Tapo app and press **Add account**. If someone
shares devices with you, add their account too ([why](guide/accounts.md)).

![Accounts](../images/settings-accounts.png)

## 2. Find devices

Press **Find devices on my network**. After about five seconds you see every Tapo and Kasa device,
the account it belongs to, and its status:

| Status | Meaning |
|---|---|
| **ready** | Works. It will appear in the Home app. |
| **owner's account missing** | The device belongs to an account that isn't in step 1. Add that account. |
| **not supported yet** | The line below says why (for example older firmware) and what to do. |

Untick **In Home** for anything you don't want in the Home app.

![Settings page](../images/settings.png)

## 3. Buttons

Each S200 button shows up with a **Test** button: press it, then press or turn the real button and
watch the events arrive. Choose what turning the dial does here: see
[S200 buttons and the dial](guide/buttons.md).

## Save and restart

Press **Save** at the bottom of the window, then restart Homebridge (or just the Tapo Hub child
bridge). Your devices appear in the Home app under the Tapo Hub bridge, usually in the default room.
