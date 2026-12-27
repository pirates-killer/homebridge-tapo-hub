# First setup, step by step <span class="badge user">everyone</span>

Open **Plugins → Tapo Hub → ⋮ → Plugin Config**. A **checklist** at the top of the settings page shows
the steps: done ones get a ✓, the next one is outlined, and clicking a step jumps to it. Steps 3–5 are
optional and only show when you have the devices for them.

![Setup checklist](../images/settings-checklist.png)

| Step | What | Needed? |
|---|---|---|
| 1. Account | your Tapo login | yes |
| 2. Devices | find devices, choose what goes in Home | yes |
| 3. Power in Apple Home | plug watts and energy through Matter | optional, energy plugs |
| 4. Buttons | what the S200 dial does | optional, hub with buttons |
| 5. Faster dial | dial turns without delay, through Matter | optional, hub in a Matter app |

## 1. TP-Link accounts

Type the **e-mail and password** you use in the Tapo app and press **Add account**. If someone
shares devices with you, press **Add another account** and add theirs too ([why](guide/accounts.md)).

![Accounts](../images/settings-accounts.png)

## 2. Find devices

Press **Find devices on my network** (this happens by itself when you open the page and an account is
set). After about five seconds every Tapo and Kasa device has its own box with its status. Click a box to open it: inside
are its address, its account and only its own settings. Links there lead to the settings it has in other steps, such as
*Button settings* or *Camera settings*.

| Status | Meaning |
|---|---|
| **ready** | Works. It will appear in the Home app. |
| **owner's account missing** | The device belongs to an account that isn't in step 1. Add that account. |
| **login refused** | The device is yours, but refuses the login. Its box says what to do. |
| **needs your OK** | Old firmware with a login that is less safe. Its box explains it; allow the older login only in a network you trust. |
| **not supported yet** | Its box says why and what to do. |

Untick **In Home** for anything you don't want in the Home app. A hub's box lists the devices on it.

Many devices can do more than on and off: the modes of a bulb, status lights, child lock, a hub's siren and others. Click the device to see
its options, all off by default: [More switches per device](guide/home-app.md#more-switches-per-device).

![Settings page](../images/settings.png)

When something is wrong, the page says what to do. After changing something in the Tapo app, press **Find
devices** again. The plugin itself notices the change within a few minutes, without a restart.

![Devices that need something: the reason is in its box](../images/settings-login.png)

## 3. Power in Apple Home (optional)

Apple Home can show a plug's live watts and its energy use, but only for plugs that come in through
**Matter**. Tick **All energy plugs** (new plugs join by themselves later) or single plugs, then:

1. Press **Turn on Matter for the Tapo Hub bridge** (once).
2. Press **Save** and restart the Tapo Hub bridge.
3. Open the settings page again: it now shows a **QR code** and a pairing code. In the Home app tap
   **+ → Add Accessory** and scan it (or *More options…* and type the code). The page shows ✓ when
   Apple Home has added the bridge.

The badge next to *Power in Apple Home* says how it stands: **✓ paired**, **not paired yet**, or **restart needed** after a change.

Ticked plugs move from HomeKit to Matter: they appear as **new accessories**, so give them their rooms
again and update automations that used them.

![Power in Apple Home](../images/settings-power.png)

Details: [Power in Apple Home](advanced/matter-power.md).

## 4. Buttons (optional)

Each S200 button has its own box; closed, it says what its dial does. Open it and press **Test**, then press or turn the real button and
watch the events arrive. Choose what turning the dial does here: see
[S200 buttons and the dial](guide/buttons.md).

## 5. Faster dial (optional)

The hub normally reports dial turns 1–3 seconds late. If the hub is in Apple Home through Matter, the
plugin can pair with it and get each turn as it happens: tick *Use the Matter fast lane*, Save and
restart once, then put the hub in pairing mode, paste its code and press **Pair now** (no restart).
When it is done, the badge next to *Faster dial* says **✓ paired**.
Details: [Matter fast lane](advanced/matter-fast-lane.md).

![Faster dial](../images/settings-fastlane.png)

## Save and restart

Press **Save** at the bottom of the window, then restart Homebridge (or just the Tapo Hub child
bridge). Your devices appear in the Home app under the Tapo Hub bridge, usually in the default room.
