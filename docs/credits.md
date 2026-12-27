# Special thanks & credits

Many people worked out how Tapo and Kasa devices talk, and shared it. Thank you! Tapo Hub builds on what these projects taught us:

- [mihai-dinculescu/tapo](https://github.com/mihai-dinculescu/tapo): the KLAP protocol, infrared remotes on the H110, and what cameras want as a password.
- [JurajNyiri/pytapo](https://github.com/JurajNyiri/pytapo) and [Tapo Control](https://github.com/JurajNyiri/HomeAssistant-Tapo-Control): hub and
  camera requests, the TPAP login, and the call of a doorbell.
- [freeKC/tapo-v4-protocol](https://github.com/freeKC/tapo-v4-protocol) and the people who tested there: the TPAP login of cameras, in every detail.
- [ioBroker.tapo](https://github.com/TA2k/ioBroker.tapo): the call of a doorbell. [onvif-parsers](https://github.com/openvideolibs/onvif-parsers): the
  events of newer cameras.
- [petretiandrea/plugp100](https://github.com/petretiandrea/plugp100) and
  [home-assistant-tapo-p100](https://github.com/petretiandrea/home-assistant-tapo-p100): hubs and what is on them.
- [python-kasa](https://github.com/python-kasa/python-kasa): how the devices behave, and the recordings of real ones that let us check most
  models.
- [homebridge-kasa](https://www.npmjs.com/package/homebridge-kasa) and
  [homebridge-tapo-dl100](https://github.com/tedholtz/homebridge-tapo-dl100): the newest logins.
- [noble-curves](https://github.com/paulmillr/noble-curves): the elliptic curve arithmetic of the new login.
- [homebridge-kasa-python](https://github.com/ZeliardM/homebridge-kasa-python): the plugin many of us
  came from.
- Everyone who reported problems in detail to python-kasa and homebridge-kasa-python. Their reports showed us
  which logins and answers real devices use, and led to most of version 0.3.3 and to many fixes in 1.0.0. The same goes for the people who
  report problems with these devices to Home Assistant.
- The [Homebridge](https://homebridge.io) team.

People who made the plugin better with their reports:

- [@mishakim](https://github.com/mishakim): the first bug report
  ([#6](https://github.com/pirates-killer/homebridge-tapo-hub/issues/6)). Tested the camera fixes on a C110
  and led us to the 32-bit ffmpeg on the Raspberry Pi 5, now explained in the settings page.
- [@vitva](https://github.com/vitva): asked for the S112
  ([#10](https://github.com/pirates-killer/homebridge-tapo-hub/issues/10)) and tested the beta on a real one, so we
  know the two switches and the energy readings work there. Also asked for the T310 and T315
  ([#21](https://github.com/pirates-killer/homebridge-tapo-hub/issues/21)).

TP-Link, Tapo and Kasa are trademarks of TP-Link Systems Inc. This project is not affiliated with,
endorsed by or supported by TP-Link.
