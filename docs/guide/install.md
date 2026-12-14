# Install <span class="badge user">everyone</span>

1. Open the Homebridge UI and go to **Plugins**.
2. Search for **Tapo Hub** (`homebridge-tapo-hub`) and press **Install**.
3. When asked, **run it as a child bridge**. This is recommended: it keeps Tapo Hub separate from
   your other plugins, and it is needed for the move from homebridge-kasa-python.
4. Continue with the [first setup](guide/first-setup.md).

From the command line instead:

```bash
npm install -g homebridge-tapo-hub
```

?> If you used **homebridge-kasa-python**, don't remove it yet: the settings page moves your devices
over for you. See [coming from homebridge-kasa-python](guide/migrating.md).
