# Coming from homebridge-kasa-python <span class="badge user">everyone</span>

Tapo Hub gives each device **the same HomeKit identity** as homebridge-kasa-python. When it takes over
kasa-python's child bridge, the Home app sees the same accessories: **rooms, scenes and automations
stay**, and nothing needs to be paired again.

## Steps

1. Install Tapo Hub ([install](guide/install.md)). Leave kasa-python installed for now.
2. Open Tapo Hub's settings. A card **Moving from homebridge-kasa-python** appears at the top.
   ![Move from kasa-python](../images/settings-kasa.png)
3. Press **Move my devices to Tapo Hub**. This
   - saves a backup of your Homebridge config (the path is shown),
   - replaces kasa-python's settings with Tapo Hub's on **the same child bridge**,
   - copies your Tapo login.
4. Press **Save**, then **restart Homebridge**.
5. Check the Home app. When everything works, uninstall homebridge-kasa-python.

On the first start Tapo Hub takes over kasa-python's saved accessories; the log says
`Took over N accessory(ies) from homebridge-kasa-python`.

## Power strips <span class="badge beta">beta 1.0.0</span>

kasa-python shows a power strip as one accessory with several outlets. Tapo Hub makes one accessory per
socket, so each can have its own room. The sockets therefore come in as new accessories.

## kasa-python on the main bridge

If kasa-python was **not** on a child bridge, the devices come back as new accessories in the Home
app (rooms and automations must be set again). To avoid that, first put kasa-python on a child bridge
(Homebridge UI → kasa-python → **Bridge Settings**), restart, add that bridge in the Home app if
asked, and then move.

## Going back

Restore the backup file over your `config.json`, restart Homebridge and reinstall kasa-python if you
removed it.
