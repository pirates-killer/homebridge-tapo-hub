# Special thanks & credits

Tapo Hub is written from scratch. These projects documented how Tapo devices talk, and made it
possible:

- [mihai-dinculescu/tapo](https://github.com/mihai-dinculescu/tapo) (MIT): the KLAP protocol.
- [JurajNyiri/pytapo](https://github.com/JurajNyiri/pytapo) (MIT): hub and camera requests, the TPAP login.
- [petretiandrea/plugp100](https://github.com/petretiandrea/plugp100) and
  [python-kasa](https://github.com/python-kasa/python-kasa): device behaviour (read only; no code
  copied, both are GPL). python-kasa's recordings of real devices let us check most models; they are not part of this project.
- [homebridge-kasa](https://www.npmjs.com/package/homebridge-kasa) (MIT): an independent implementation of the TPAP login to compare ours with.
- [noble-curves](https://github.com/paulmillr/noble-curves) (MIT): the elliptic curve arithmetic, used as a dependency.
- [homebridge-kasa-python](https://github.com/ZeliardM/homebridge-kasa-python): the plugin many of us
  came from.
- Everyone who reported problems in detail to python-kasa and homebridge-kasa-python. Their reports showed us
  which logins and answers real devices use, and led to most of version 0.3.3.
- The [Homebridge](https://homebridge.io) team.

People who made the plugin better with their reports:

- [@mishakim](https://github.com/mishakim): the first bug report
  ([#6](https://github.com/pirates-killer/homebridge-tapo-hub/issues/6)). Tested the camera fixes on a C110
  and led us to the 32-bit ffmpeg on the Raspberry Pi 5, now explained in the settings page.
- [@vitva](https://github.com/vitva): asked for the S112
  ([#10](https://github.com/pirates-killer/homebridge-tapo-hub/issues/10)) and tested the beta on a real one, so we
  know the two switches and the energy readings work there.

TP-Link, Tapo and Kasa are trademarks of TP-Link Systems Inc. This project is not affiliated with,
endorsed by or supported by TP-Link.
