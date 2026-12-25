# Requirements <span class="badge user">everyone</span>

- **Homebridge 1.8 or newer** (2.x recommended), with the Homebridge UI.
- **Node.js 20.18, 22.12, 24 or 26.**
- Homebridge and your Tapo devices on **the same home network**. Guest networks or a separate IoT
  network only work if your router lets them talk to each other (see
  [networks that block discovery](advanced/network.md)).
- The **e-mail and password of your Tapo account** (the account in the Tapo app). Devices shared with
  you by someone else need *their* account as well: see [shared devices](guide/accounts.md).
- In the Tapo app: **Me → Third-Party Services → Third-Party Compatibility** switched **on**.
  Without it, newer firmware refuses this version. Already on, and a device is still refused? Switch it off and
  on again while the device is online. The <span class="badge beta">beta 1.0.0</span> knows TP-Link's new login and works with the switch **on or off**.
- For buttons and sensors: a **Tapo H100 hub**. On an H200 or H500 the <span class="badge beta">beta 1.0.0</span>
  shows the sensors, but buttons can't work ([why](advanced/devices.md)).
- For cameras: **ffmpeg** (included in the Homebridge Raspberry Pi and Docker images) and a
  **Camera Account** made by the camera's owner in the Tapo app; HomeKit Secure Video also needs a
  home hub (Apple TV or HomePod) and iCloud+. See [Cameras](guide/cameras.md).
- Optional, for the Matter features (plug power in Apple Home, faster dial): **Homebridge 2.0 or newer**.
  Plug power needs **iOS 27** or newer on your iPhone (27.3 for the Energy view); the faster dial needs
  the hub added to Apple Home (or another Matter app) through Matter.

Check the list of [supported devices](advanced/devices.md) if you have something unusual.
