# Home Assistant Wood Stove Dashboard

A dark-glass Home Assistant dashboard view, companion HA package, and ESPHome thermocouple config for tracking wood stove flue temperatures and daily creosote hot burns. Written so you can go from no smart-home setup at all to checking your stove on your phone at home or away.

[Download the latest version](https://github.com/realwhytry/ha-wood-stove-dashboard/releases/latest) · [Past releases and upgrade instructions](https://github.com/realwhytry/ha-wood-stove-dashboard/releases) · [Changelog](CHANGELOG.md)

- Already running Home Assistant? Jump to [Quick start](#quick-start-existing-home-assistant-users).
- Starting from scratch? Follow the [Zero-to-Dashboard Guide](#zero-to-dashboard-guide-starting-from-scratch).

## Screenshots

![The current flue temperature and trend beside room temperatures](docs/monitor.png)

[See the phone layout](docs/monitor-phone.png). Room sensors are optional—the starter view works with a flue probe alone.

### Live burn details (`1 hr` view)

![The 1 hr flue chart with the Details dropdown open showing per-minute rate and hourly summary](docs/details.png)

Opening **Details** on the **1 hr** tab gives you live burn-management metrics without cluttering the main view:

- **Rate over 2 min (`°/min`)** — Shows how fast the flue is climbing or cooling right after a reload or air-control adjustment. A steep positive rate approaching the top of the sweet spot tells you to throttle air down before overshooting `900°`; a gentle negative rate like `-2.5°/min` at `781°` confirms an air cut took hold and the fire is settling cleanly without stalling.
- **Target range & Peak** — Keeps your target band (`550–750°`) next to the hour's highest reading and exact timestamp (`878° at 8:23 PM`) so you know how hot the burn peaked even if you stepped away.
- **Time observed & Last change** — Confirms continuous sensor coverage (`1h`) and shows the exact timestamp of the latest pushed reading to the second, making stalled probes or Wi-Fi drops obvious immediately.
- **Average & Low · last hour** *(plus **High · last hour** when it differs from the live trace peak)* — Time-weighted hourly stats from the companion HA package, showing how steady the burn has been across the full hour.

### Daily hot-burn tracker

![Hot burn today showing 38 min target met and recent burn days](docs/hot-burn.png)

**Hot burn today** tracks cumulative minutes at or above your threshold (`750°F` by default) to help dry out creosote. Once you pass the 35-minute target it switches to **Target met** while continuing to count total qualifying minutes. Expanding **Recent burn days** compares up to 7 actual burn days on a shared scale with a vertical marker at the 35-minute target, skipping cold days and dying overnight coals.

## What's included

- **Live flue temperature** stays above the chart, alongside the two-minute change and the current temperature band. **1 hr** shows the live trace with inline **Sweet spot** and **Too hot** markers. Tap, drag or use the arrow keys to inspect a reading.
- **Details** shows the rate, target, peak, time observed, last change and the last hour’s high, time-weighted average and low.
- **Room temperatures** sit beside the chart or directly below it on a phone. Open **Humidity** for the humidity readings you’ve configured.
- **6 hr**, **24 hr** and **7 days** load five-minute and hourly statistics on demand on the same vertical scale. **6 hr** and **24 hr** extend up to now with the live probe reading, and the headline keeps updating while you look back.
- **Hot burn today** keeps counting minutes at or above your threshold after you reach the target. For example, **84 min · Target met** means 84 qualifying minutes across the day. Open **Recent burn days** to compare daily totals on a shared scale. The example target is 35 minutes at or above 750°F.
- **What the numbers mean** highlights the current band. **The probe** shows signal strength and uptime.

---

## How fast is it?

The three ESPHome examples now sample the flue every 350 ms, down from 15 seconds. Updating the dashboard alone leaves your probe’s reporting rate unchanged. It sends stock threshold crossings, reported faults and recovery on the first sample. It compares each reading with the last one sent.

| Flue temperature | Change sent immediately | Smaller changes |
| --- | --- | --- |
| At or above 100°F | 0.5°C (0.9°F) | About once a second |
| Below 100°F | 1°C (1.8°F) | About every 15 seconds |

During a burn, unchanged readings are sent about every two seconds. Home Assistant can omit duplicates. After the first reading, a 1.5-second timeout flags missing conversions. A sensor stuck on a plausible number can still pass. Probe response, network and client rendering also affect how quickly you see a change.

**Why the same temperature can have two labels.** At 256° the flue might be heating up from cold or cooling down hours later. The live label compares 30-second averages ten minutes apart (falling back to 30 minutes during a slow steady drift). A change of at least 5°F (about 2.8°C) must hold for two minutes. On the 1-hour, 6-hour and 24-hour traces, blue marks cooling from each confirmed peak down to the trough using hysteresis so slow coal-bed cooldowns stay blue without lag at turns. On a rise below 400°, the default bands distinguish a cold start (previously under 100°) from warming again (previously at least 400° without going cold). When earlier history is missing the chart uses “Warming up” for a confirmed rise. The weekly view omits the colour change because hourly readings are too far apart.

The live graph uses the existing Home Assistant connection after its initial history request. It leaves breaks for unavailable states and gaps longer than 90 seconds. “Steady” means the entire two-minute span stayed within less than 1°C (1.8°F). A brief spike followed by a return to the starting temperature shows as “No net change.”

**Returning to the chart.** A quick return keeps the recent trend and time in range visible. The card requests the missing readings over Home Assistant’s WebSocket connection, including 45 seconds of overlap for delayed Recorder writes. If the previous history is missing, incomplete or at least 15 minutes old, it requests a full window. The 6-hour and 24-hour tabs share five-minute statistics.

The browser remembers the selected tab and stores compact previews of the last hour and the most recent longer chart. A preview less than 15 minutes old can appear as “Saved chart” after a full reload. The temperature comes from the current sensor state and the trend waits for full-resolution readings. Previews are matched to the Home Assistant account, sensor and unit. Clearing site data removes them and the tab preference. The card also works when browser storage is blocked.

Use a recorded numeric temperature entity with `state_class: measurement`. Keep its units consistent with `config.json`. The dashboard reads local Home Assistant data. Files in `/config/www/` are publicly served by Home Assistant, so keep credentials and sensor IDs in your private configuration.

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
- **Use an ESP32 / ESP32-C3 / ESP32-S3:** Extra GPIOs, USB-C, and it can double as a **Home Assistant Bluetooth Proxy** for nearby BLE room temp/humidity sensors (great if you enable the optional room temperatures card).
- **Local buzzer and LED** use the raw ESP32-C3 flue reading before filtering for Home Assistant. The expanded example switches both on at 482°C or higher and off at 470°C or lower. Between those levels or on a missing reading the outputs keep their previous state. These are example settings. The logic has been replayed in software, and the physical outputs still need testing on your hardware.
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

### Step 3: Install HACS and card-mod (~10 min)

1. Install **HACS** (Home Assistant Community Store) using the official [HACS setup guide](https://www.hacs.xyz/docs/use/download/download/).
2. Open **HACS** and download [card-mod](https://github.com/thomasloven/lovelace-card-mod) for the reference and probe cards.
3. Reload the browser and select **Dark** theme mode in your profile.

### Step 4: Install the companion Home Assistant package (~5 min)

1. If you don't already have a file editor in HA, install the **File editor** (or **Studio Code Server**) add-on from **Settings -> Add-ons -> Add-on Store**.
2. Open `configuration.yaml` and add `packages: !include_dir_named packages` under `homeassistant:`:
   ```yaml
   homeassistant:
     packages: !include_dir_named packages
   ```
3. Create a folder named `packages` inside `/config/`, create `packages/wood_stove.yaml`, and paste [`packages/wood_stove.yaml`](packages/wood_stove.yaml).
4. Create `/config/www/` if needed and copy [stove-data.js](dashboard/stove-data.js), [stove-history.js](dashboard/stove-history.js), [stove-cache.js](dashboard/stove-cache.js), [stove-panels.js](dashboard/stove-panels.js) and [stove-trace.js](dashboard/stove-trace.js) into it. Keep all five filenames unchanged.
5. Go to **Developer tools -> YAML -> Check configuration**. If it reports valid, restart Home Assistant.
6. Go to **Settings → Dashboards → ⋮ → Resources** and add `/local/stove-trace.js?v=13` as a **JavaScript module**. Only the trace module needs registration. Reload the browser.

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

1. Install [card-mod](https://github.com/thomasloven/lovelace-card-mod) from HACS and use HA dark mode.
2. Flash [`esphome/wood-stove.yaml`](esphome/wood-stove.yaml) or [`esphome/wood-stove-esp32c3.yaml`](esphome/wood-stove-esp32c3.yaml) (or point `config.json` at your existing flue sensor).
3. Drop [`packages/wood_stove.yaml`](packages/wood_stove.yaml) into `config/packages/wood_stove.yaml` (with `packages: !include_dir_named packages`) and restart HA.
4. Copy [stove-data.js](dashboard/stove-data.js), [stove-history.js](dashboard/stove-history.js), [stove-cache.js](dashboard/stove-cache.js), [stove-panels.js](dashboard/stove-panels.js) and [stove-trace.js](dashboard/stove-trace.js) to `/config/www/`. Register `/local/stove-trace.js?v=13` as a JavaScript module under **Settings → Dashboards → ⋮ → Resources**, then reload the browser.
5. Paste [`dashboard/wood-stove-view.yaml`](dashboard/wood-stove-view.yaml) into a dashboard's `views:` list.

---

**Upgrading from v12** — Copy all five JavaScript files from [dashboard/](dashboard/) into `/config/www/`. Change your existing resource to `/local/stove-trace.js?v=13` and reload the browser. Keep your current view, package and firmware. Only the trace module needs a resource entry.

For older installations, also review the [release notes](CHANGELOG.md) for view and package changes. Keep your board settings, credentials and entity names when updating firmware.

## Customizing thresholds, units, rooms, or entity IDs

Both generated YAML files are built from [`config.json`](config.json) with zero npm dependencies (Node 18+):

1. Edit [`config.json`](config.json) (entity IDs, temperature bands, hot-burn minutes/threshold, unit, optional `rooms` list, or footnote).
2. To turn on the optional **Room temperatures** card, populate `rooms` in `config.json`. Include the wall sensor for the thermostat’s own temperature. For humidity alone you can still use the separate `thermostatHumidity` setting.

```json
"rooms": [
  { "entity": "sensor.living_room_temperature", "name": "Living room" },
  { "entity": "sensor.kitchen_temperature", "name": "Kitchen", "humidity": "sensor.kitchen_humidity" },
  { "entity": "sensor.loft_temperature", "name": "Loft", "humidity": "sensor.loft_humidity" },
  { "entity": "sensor.thermostat_temperature", "name": "Thermostat", "humidity": "sensor.thermostat_humidity" }
]
```

If you customize the bands, update the immediate-crossing list in the ESPHome filter as well. The list uses Fahrenheit even when Home Assistant displays Celsius. The generator leaves device YAML and credentials alone.

3. Rebuild both YAMLs so the dashboard and HA package stay in sync:

```bash
npm run build
```

4. Validate YAML round trips and run the chart tests (requires Python 3 and PyYAML):

```bash
npm run check
```

With a C++17 compiler installed, `python3 tests/check-probe.py` also replays the firmware filters on the host without a device.

## Optional history for modeling

If you only want to monitor the stove, you can skip this section. Home Assistant supplies the history the dashboard needs. The repository doesn’t install an archive or send your readings to the project.

For longer studies, one option is to copy new Home Assistant history into a local SQLite database every hour, before Recorder purges it. Keep the original timestamps and units. An hourly copy can preserve individual state changes even when several occur within a minute. The probe filters readings before Home Assistant receives them, so the archive can’t reconstruct every 350 ms sample.

| What to save | What it helps you study |
| --- | --- |
| Flue temperature changes, timestamps and gaps | How quickly a fire heats up and cools down |
| Temperature and humidity by room | Which rooms warm first and how long they hold heat |
| Outdoor temperature, wind, humidity, pressure, dew point and cloud cover | How weather changes the results |
| Thermostat mode, heating activity, fan state and setpoint | When another heat source or the fan may have affected a room |
| Burn start, end, peak, time in each band and daily totals | How similar fires compare over time |
| Hourly lows, averages and highs | Longer seasonal patterns |

**A first experiment.** For each completed burn, find the highest flue reading. Compare the living room temperature at that time with its temperature one hour later. Skip intervals with missing readings or active central heating. Group the remaining burns by outdoor temperature and report the median change and sample count for each group.

That gives you a baseline for testing a model on later burns. If you want a live forecast, use only information available at prediction time. You can identify the final peak only after the burn ends.

## Repo layout

```text
config.json                      # Single source of truth for entities, bands, hot-burn targets, optional rooms
dashboard/wood-stove-view.yaml   # Generated Home Assistant Sections view
dashboard/stove-trace.js         # Live flue chart and history controls
dashboard/stove-panels.js        # Room temperatures, humidity and hot-burn progress
dashboard/stove-data.js          # Temperature history and time windows
dashboard/stove-history.js       # Recorder queries and merging live readings
dashboard/stove-cache.js         # Local chart previews and time range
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

### Publishing a dashboard update

Use the next whole dashboard version for the resource URL and the Git tag. Start [CHANGELOG.md](CHANGELOG.md) with a section like `## v14 · Short title`. Describe what people will notice in plain language. Under `### Updating from v13`, name the ZIP, list the files to replace, give the exact resource URL and say whether the view, package or firmware needs updating. Use the v13 entry as an example.

Push the tested update to `main` and check the **Dashboard release** run. It validates the notes and prepares a ZIP of the dashboard modules. Once it passes, the repository owner can push an annotated tag for that commit (for example, `git tag -a v14 -m "Dashboard v14" <commit>` and `git push origin v14`). GitHub publishes the notes and ZIP for the new version. Check the public download before announcing it.

## License

[MIT](LICENSE)
