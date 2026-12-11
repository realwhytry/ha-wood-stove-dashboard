# Home Assistant Wood Stove Dashboard

A dark-glass Home Assistant dashboard view, companion HA package, and ESPHome thermocouple config for tracking wood stove flue temperatures and daily creosote hot burns. Written so you can go from no smart-home setup at all to checking your stove on your phone at home or away.

- Already running Home Assistant? Jump to [Quick start](#quick-start-existing-home-assistant-users).
- Starting from scratch? Follow the [Zero-to-Dashboard Guide](#zero-to-dashboard-guide-starting-from-scratch).

## Screenshots

![Wood stove dashboard desktop and phone views](docs/preview.png)

*Desktop (left) and Home Assistant phone app (right). Full resolution: [desktop](docs/desktop.png) | [full phone scroll](docs/phone.png).*

> **Note on "Where the heat went":** The screenshots above include an optional room-temperature and humidity card fed by existing sensors around the house (thermostat remote sensors, smart speakers, Zigbee/BLE sensors, etc.). It is off by default in [`dashboard/wood-stove-view.yaml`](dashboard/wood-stove-view.yaml) so the starter config works out of the box with just your flue probe. To turn it on, add your room sensors to `rooms` in [`config.json`](config.json) and run `npm run build`.

## What's included

- **Flue temperature hero card:** Live reading, plain-English burn status, linear scale track (sweet spot, hot-burn zone, too-hot zone) with a live marker dot, and last-hour High / Average / Low (time-weighted).
- **1-hour, 24-hour, and 7-day charts:** ApexCharts with shaded target bands, a too-hot ceiling line, and responsive phone/desktop ordering (on phones, the live 1h and 24h charts sit right under the reading).
- **Hot-burn tracker and recent burn days:** Tracks daily minutes at or above your hot-burn threshold (default: 35 min at 750°F or above) and lists only actual burn days, skipping cold days and dying overnight embers.
- **Temperature band ladder:** Shows every burn zone with the active band lit up.
- **Probe health readout:** Live Wi-Fi signal (dBm) and uptime (`Xd Xh Xm`, handling both numeric duration and timestamp ESPHome modes).
- **No custom HA theme required:** The dark backdrop and glass styling are applied directly through `card-mod` (respecting `prefers-reduced-transparency`, `prefers-contrast`, and `prefers-reduced-motion`).

---

## Hardware and wiring

### Parts list (~$20-40 per build, less via AliExpress)

| Part | What to buy | Approx. cost |
| --- | --- | --- |
| Microcontroller | **ESP8266 Wemos D1 mini** *or* **ESP32-C3** (SuperMini / DevKitM-1) | $4-10 |
| Thermocouple amplifier | **MAX6675** SPI breakout (or **MAX31855** / **MAX31856** upgrade; genuine Adafruit boards run ~$15-18) | $4-9 |
| Flue probe | **100 mm K-type thermocouple probe** (M6 or 1/8" NPT stainless probe, typically rated 0-600°C / 32-1112°F) | $10-15 |
| Wiring and power | 5 female-to-female Dupont jumper wires + a spare 5V USB brick and cable | $0-6 |

*(Buying single builds on Amazon can run slightly higher since boards and jumper packs are often sold in 2-3 packs; AliExpress can bring the total under $20 if you reuse a USB charger.)*

Install the probe in the exhaust gas stream about 18-24 inches above the stove collar per [Condar's flue probe guidance](https://www.condar.com/Probe-Instructions-EN.html), and keep the ESP and MAX6675 mounted away from radiant heat (for example, on the wall behind the hearth or in a small project box near an outlet; standard K-type probes come with a 1-2 m braided lead).

> **Safety note:** Check your stove and chimney manufacturer's manual before drilling stovepipe, and verify your probe's continuous temperature rating. Readings near a probe's upper rating are unreliable, and flue temperature alone is not a substitute for manufacturer operating instructions.

### Option A: Wemos D1 mini (ESP8266) wiring

Uses [`esphome/wood-stove.yaml`](esphome/wood-stove.yaml):

![Wemos D1 mini to MAX6675 wiring schematic](docs/wiring-d1-mini.svg)

| MAX6675 | Wemos D1 mini |
| --- | --- |
| `GND` | `GND` |
| `VCC` | `3V3` |
| `SCK` | `D5` (GPIO14) |
| `CS` | `D8` (GPIO15) |
| `SO` | `D6` (GPIO12) |

### Option B: ESP32-C3 (SuperMini / DevKitM-1) wiring

Uses [`esphome/wood-stove-esp32c3.yaml`](esphome/wood-stove-esp32c3.yaml) on standard non-strapping FSPI pins (`GPIO4`/`GPIO5`/`GPIO7`):

![ESP32-C3 to MAX6675 wiring schematic](docs/wiring-esp32-c3.svg)

| MAX6675 | ESP32-C3 |
| --- | --- |
| `GND` | `GND` |
| `VCC` | `3V3` |
| `SCK` | `GPIO4` |
| `CS` | `GPIO7` |
| `SO` | `GPIO5` |

### Option C: Expanded ESP32-C3 build (dual probes, local alarm, OLED, BLE proxy)

Because the probe runs **ESPHome**, one ESP32-C3 can grow into a full stove telemetry and local-safety node without touching the dashboard or HA package. Uses [`esphome/wood-stove-esp32c3-expanded.yaml`](esphome/wood-stove-esp32c3-expanded.yaml):

![Expanded ESP32-C3 wiring schematic with dual probes, OLED, and offline over-fire alarm](docs/wiring-esp32-expanded.svg)

What you can add on the same board:

- **Upgrade to `MAX31855` or `MAX31856`:** Finer resolution, thermocouple fault detection (open or shorted probe), and higher temperature ceilings when paired with a high-temp/Inconel K-type probe. Since SPI devices share `SCK` (`GPIO4`) and `MISO` (`GPIO5`) and only need separate `CS` pins, one ESP can read multiple probes at once (flue gas on `GPIO7`, stove-top surface or catalytic combustor on `GPIO10`).
- **Use an ESP32 / ESP32-C3 / ESP32-S3:** Extra GPIOs, USB-C, and it can double as a **Home Assistant Bluetooth Proxy** for nearby BLE room temp/humidity sensors (great if you enable the optional "Where the heat went" card).
- **Offline-safe local over-fire alerts:** Wire a 3.3V piezo buzzer (`GPIO1`) and red status LED (`GPIO0` with a 220 ohm resistor) and trigger them with ESPHome `on_value_range` rules so over-fire warnings still go off right next to the stove even if Wi-Fi or Home Assistant is down.
- **Local display and ambient sensor:** Add a 0.96" SSD1306 OLED (and optionally an SHT41 or BME280 away from stove heat) on the shared I2C bus (`SDA` `GPIO6`, `SCL` `GPIO3`).
- **Automatic blower or fan control:** Use the flue temperature sensor in a simple HA automation to switch a stove blower smart plug or ceiling fan on once the flue crosses ~350°F, and shut it off when the coals die down.
- **Non-ESPHome probes:** The dashboard and HA package only need a numeric temperature `sensor.*` entity (plus optional Wi-Fi and uptime sensors), so MQTT probes, Zigbee bridges, or commercial Wi-Fi thermocouple monitors work too.

*(High-res PNG versions of all three wiring schematics are also saved in [`docs/`](docs/) for easy sharing.)*

---

## Zero-to-dashboard guide (starting from scratch)

If you have never used Home Assistant before, here is the full path from nothing to checking your stove on your phone from anywhere.

### Step 1: Set up Home Assistant (~20 min)

Home Assistant is free, open-source software that runs locally on a small always-on box in your house with no cloud subscription:

- **Plug and play:** [Home Assistant Green](https://www.home-assistant.io/green/) (~$99, plug into power and your router, done).
- **Use a computer you already have:** You can run Home Assistant on an always-on desktop you use daily (in a VM or Docker), a Raspberry Pi 4/5, or any spare or cheap PC. Putting it on a dedicated Linux box you tuck away and manage remotely over Tailscale is even better since it stays up 24/7 on its own. Follow the official [Home Assistant installation guide](https://www.home-assistant.io/installation/) for your hardware.

Once it boots, open `http://homeassistant.local:8123` in a browser, create your local account, and confirm your **Unit system** (`US Customary` for °F, or `Metric` for °C; see [Customizing](#customizing-thresholds-units-rooms-or-entity-ids) for metric bands).

### Step 2: Flash the thermocouple probe with ESPHome (~15 min)

1. Wire your D1 mini or ESP32-C3 to the MAX6675 and K-type probe using the schematic above.
2. In Home Assistant, go to **Settings -> Add-ons -> Add-on Store**, search for **ESPHome Device Builder**, install it, and start it.
3. Open the ESPHome web UI, click **Secrets** (top right), and add:
   ```yaml
   wifi_ssid: "YourWiFiName"
   wifi_password: "YourWiFiPassword"
   fallback_ap_password: "choose-a-fallback-password"
   ```
   *(If you keep the optional `api.encryption.key` and `ota.password` lines, add those to Secrets too, or remove those optional lines for a simpler starter config.)*
4. Click **+ New Device -> Continue -> Skip this step** (or create a config named `wood-stove`), then paste [`esphome/wood-stove.yaml`](esphome/wood-stove.yaml) (D1 mini) or [`esphome/wood-stove-esp32c3.yaml`](esphome/wood-stove-esp32c3.yaml) (ESP32-C3).
5. Plug the ESP into your computer via USB and click **Install -> Plug into this computer** (in Chrome or Edge) to flash it once over USB. Every future edit flashes wirelessly over Wi-Fi.
6. Back in Home Assistant, go to **Settings -> Devices & services** and click **Configure** on the auto-discovered **Wood Stove** ESPHome device. You should now see `sensor.wood_stove_flue_temperature`, `sensor.wood_stove_wifi_signal`, and `sensor.wood_stove_uptime`.

### Step 3: Install HACS and the 3 dashboard cards (~10 min)

1. Install **HACS** (Home Assistant Community Store) using the official [HACS setup guide](https://www.hacs.xyz/docs/use/download/download/).
2. Open **HACS** in the sidebar and download these three frontend plugins:
   - [`card-mod`](https://github.com/thomasloven/lovelace-card-mod)
   - [`apexcharts-card`](https://github.com/RomRider/apexcharts-card)
   - [`stack-in-card`](https://github.com/custom-cards/stack-in-card)
3. Reload your browser (hard refresh) so Home Assistant loads the new cards.
4. Click your user initials in the bottom-left sidebar and set Theme mode to **Dark**.

### Step 4: Install the companion Home Assistant package (~5 min)

1. If you don't already have a file editor in HA, install the **File editor** (or **Studio Code Server**) add-on from **Settings -> Add-ons -> Add-on Store**.
2. Open `configuration.yaml` and add `packages: !include_dir_named packages` under `homeassistant:`:
   ```yaml
   homeassistant:
     packages: !include_dir_named packages
   ```
3. Create a folder named `packages` inside `/config/`, create `packages/wood_stove.yaml`, and paste [`packages/wood_stove.yaml`](packages/wood_stove.yaml).
4. Go to **Developer tools -> YAML -> Check configuration**. If it reports valid, restart Home Assistant.

This creates the last-hour statistics sensors, daily hot-burn tracker, burn-day log helper, and both automations. *(Requires Home Assistant 2024.10+ for the `triggers`/`conditions`/`actions` automation keys.)*

### Step 5: Add the dashboard view (~2 min)

1. Go to **Settings -> Dashboards -> Add dashboard** (for example, *Wood Stove*), open it, click the **pencil icon** (Edit) in the top right -> **three dots -> Raw configuration editor**.
2. Paste [`dashboard/wood-stove-view.yaml`](dashboard/wood-stove-view.yaml) inside `views:` (indented by 2 spaces under `- `), click **Save**, and exit edit mode:
   ```yaml
   views:
     - title: Wood stove
       path: stove
       ...
   ```

### Step 6: Access it on your phone (at home and away)

1. Install the free **Home Assistant Companion App** on [iOS](https://apps.apple.com/app/home-assistant/id1099568401) or [Android](https://play.google.com/store/apps/details?id=io.homeassistant.companion.android) and sign in on your home Wi-Fi (`http://homeassistant.local:8123`).
2. **Accessing your stove dashboard outside the house (without opening router ports):**
   - **Tailscale (easiest, free for personal use):**
     1. Install the **Tailscale** add-on in Home Assistant (**Settings -> Add-ons -> Add-on Store**) and sign in to link your Home Assistant box to your private tailnet.
     2. Install the **Tailscale** app on your phone and sign in to the same account.
     3. In the HA Companion App (**Settings -> Companion app -> Your server**), set the **Home Assistant URL** (external URL) to your HA box's Tailscale address (`http://<ha-tailscale-ip>:8123`, or an HTTPS `*.ts.net` URL if you enable Tailscale Serve).
     4. Whenever Tailscale is connected on your phone, you can check flue temps, charts, and hot-burn progress securely from anywhere over encrypted WireGuard with no router port forwarding.
   - **WireGuard (self-hosted alternative):** Run the **WireGuard** add-on in Home Assistant (or your router's built-in WireGuard server on UniFi, OPNsense, GL.iNet, etc.) and connect from the WireGuard app on your phone.
   - **Home Assistant Cloud / Nabu Casa (paid, zero-config):** If you don't want to run a VPN app on your phone, [Nabu Casa](https://www.nabucasa.com/) gives you an encrypted remote URL with no extra setup and supports Home Assistant development.
3. **Optional: phone push alerts and home-screen widgets:**
   - Add a quick HA automation to send a mobile push notification if `sensor.wood_stove_flue_temperature` stays above `900`°F for 1 minute (over-fire warning), or when `counter.wood_stove_hot_burns` increments (daily hot burn done).
   - Since last-hour high/average/low are standard HA sensors, you can also display them directly in a native iOS or Android Home Assistant home-screen widget.

---

## Quick start (existing Home Assistant users)

1. Install HACS frontend cards: [`card-mod`](https://github.com/thomasloven/lovelace-card-mod), [`apexcharts-card`](https://github.com/RomRider/apexcharts-card), [`stack-in-card`](https://github.com/custom-cards/stack-in-card), and use HA dark mode.
2. Flash [`esphome/wood-stove.yaml`](esphome/wood-stove.yaml) or [`esphome/wood-stove-esp32c3.yaml`](esphome/wood-stove-esp32c3.yaml) (or point `config.json` at your existing flue sensor).
3. Drop [`packages/wood_stove.yaml`](packages/wood_stove.yaml) into `config/packages/wood_stove.yaml` (with `packages: !include_dir_named packages`) and restart HA.
4. Paste [`dashboard/wood-stove-view.yaml`](dashboard/wood-stove-view.yaml) into a dashboard's `views:` list.

---

## Customizing thresholds, units, rooms, or entity IDs

Both generated YAML files are built from [`config.json`](config.json) with zero npm dependencies (Node 18+):

1. Edit [`config.json`](config.json) (entity IDs, temperature bands, hot-burn minutes/threshold, unit, optional `rooms` list, or footnote).
2. To turn on the optional **"Where the heat went"** room-temperature card shown in the screenshots, populate `rooms` (and optionally `thermostatHumidity`) in `config.json`:

```json
"rooms": [
  { "entity": "sensor.living_room_temperature", "name": "Living room" },
  { "entity": "sensor.kitchen_temperature", "name": "Kitchen", "humidity": "sensor.kitchen_humidity" },
  { "entity": "sensor.loft_temperature", "name": "Loft", "humidity": "sensor.loft_humidity" }
],
"thermostatHumidity": "sensor.thermostat_humidity"
```

3. Rebuild both YAMLs so the dashboard and HA package stay in sync:

```bash
npm run build
```

4. Validate YAML round-trip integrity (requires Python 3 + PyYAML):

```bash
npm run check
```

## Repo layout

```text
config.json                      # Single source of truth for entities, bands, hot-burn targets, optional rooms
dashboard/wood-stove-view.yaml   # Generated Home Assistant Sections view
packages/wood_stove.yaml         # Generated HA package (helpers, statistics, automations)
esphome/wood-stove.yaml                 # Wemos D1 mini (ESP8266) + MAX6675 ESPHome probe config
esphome/wood-stove-esp32c3.yaml         # ESP32-C3 + MAX6675 ESPHome probe config
esphome/wood-stove-esp32c3-expanded.yaml # Expanded ESP32-C3 (dual MAX31855, local alarm, BLE proxy)
docs/                                   # Desktop/phone screenshots and wiring schematics (SVG + PNG)
src/                             # Zero-dependency Node generator and verification scripts
```

## Contributing

PRs and issues are very welcome. Especially helpful contributions:

- **Metric (°C) preset / generator support**
- **Stove and probe presets** (catalytic vs non-catalytic, internal flue probe vs surface magnet probe)
- **ESPHome hardware variants** (MAX31855 / MAX31856 multi-probe, ESP32-S3, local OLED / buzzer alert examples)
- **Home Assistant Blueprints** for the hot-burn counter, burn-day logger, and over-fire phone alert

When editing files under `src/` or `config.json`, run `npm run build && npm run check` before opening a PR so the committed YAMLs stay in sync.

## License

[MIT](LICENSE)
