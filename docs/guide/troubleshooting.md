# Troubleshooting & FAQ <span class="badge user">everyone</span>

**Find devices shows nothing.**
Homebridge must be on the same network as the devices. Some mesh Wi-Fi systems drop the broadcast
used for discovery; keep *Probe every address* on (Advanced, on by default). Still nothing: add the
devices' addresses by hand ([network](advanced/network.md)).

**A device says "owner's account missing".**
It belongs to another account, usually someone who shared it with you. Add their account
([why](guide/accounts.md)).

**A device logs in but stops working after a Tapo app update.**
In the Tapo app check **Me → Third-Party Services → Third-Party Compatibility** is on.

**"not supported yet: older login method".**
The device runs older firmware. Update it in the Tapo app (device → Settings → Firmware Update).

**A button reacts late.**
Lower *Buttons: check every* in Advanced (minimum 150 ms). Each check is one short request to the hub.

**The dial can't find accessories from other plugins.**
Turn on Homebridge insecure mode (Homebridge UI → Settings) and restart Homebridge.

**Tiles show No Response.**
The device doesn't answer. Tapo Hub retries for ever, and looks for a new address when a device
moved. Check the log for `is not answering` and `is reachable again`.

**Is my password sent to TP-Link?**
No. Tapo Hub logs in to each device directly on your network. It never contacts TP-Link's servers.

**Debug log.**
Turn on Homebridge debug mode (Homebridge UI → Settings → *Homebridge Debug Mode*) and restart. Remove
e-mail addresses before posting a log in an issue.
