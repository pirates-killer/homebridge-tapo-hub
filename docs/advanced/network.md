# Networks that block discovery <span class="badge adv">advanced</span>

Tapo Hub finds devices in two ways:

1. a **broadcast** that every Tapo and Kasa device answers (UDP ports 20002 and 9999), and
2. a **sweep**: the same question sent to every address of Homebridge's network (up to a /22),
   because many mesh Wi-Fi systems don't pass broadcasts between access points.

Both repeat every two minutes, so devices that get a new address are found again by themselves.

When devices are on **another network** (an IoT VLAN, for example), neither reaches them. Allow
Homebridge to reach the devices on TCP 80 and UDP 20002/9999, and list their addresses:

```json
"hosts": ["192.168.20.11", "192.168.20.12"]
```

?> Prefer fixed addresses (DHCP reservations) for devices you list here.
