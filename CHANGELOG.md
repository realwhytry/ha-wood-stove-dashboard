# Release notes

## December 22, 2026 · °C support and numbers you can trust

- **°F or °C, one setting.** Set `"unit"` in `config.json` to `"°F"` or `"°C"` and rebuild. Bands, target, alerts, room colors and the footnote all follow. Ready-made °C files are in `celsius/` for anyone who does not run Node.
- **Hot burns are counted when they should be.** The first hot burn on install day now counts, and so does one that reaches its target while Home Assistant is restarting. Each day still counts once.
- **No more false burn days.** A probe that drops out and comes back over warm coals no longer logs a new burn day, and yesterday's minutes no longer carry over just after midnight.
- **Renamed entities work.** You can rename the sensors this package creates in `config.json` and everything stays linked. `hotBurn.keepDays` above 16 is rejected, because the log would no longer fit.
- **Steadier labels.** The label no longer flickers when the flue sits on the edge of a band, "Cooling down" no longer shows while the temperature is rising, and the red header stays red until the flue is below 875°.
- **More honest charts.** The 7-day peak includes the last hour. Blue no longer covers part of a climb. If the connection drops, the chart you had stays on screen and says it is offline. A browser with the wrong clock no longer makes live readings look old.
- **Updating an existing installation:** Copy `stove-data.js`, `stove-panels.js` and `stove-trace.js` into `/config/www/`, update the resource to `/local/stove-trace.js?v=14`, replace the view and the package, and restart Home Assistant. An existing `config.json` with plain numbers still works as it is.

## December 22, 2026 · Over-fire and lost-probe warnings

- **Too hot is hard to miss.** At 900° and above the header turns red and leads with "Turn the air down". It keeps saying so above 1050°, where the probe itself becomes unreliable.
- **A dead or stuck probe says so.** When the sensor goes offline the header shows the last reading and how old it is. A reading that has not changed for 10 minutes during a fire is flagged as possibly stuck. If the sensor reports °C and the dashboard expects °F, or the reverse, the header says that too.
- **Phone alerts.** The package now sends an alert after 1 minute at or above 900°, and another when the probe stops reporting for 3 minutes or repeats one value for 10 minutes during a fire. Both always appear in Home Assistant. Set `alerts.notify` in `config.json` to get them on your phone as well. See **Step 7** in the README.
- **The local alarm on the expanded ESP32-C3 build keeps working without Home Assistant.** The board no longer restarts every 15 minutes when it cannot reach Home Assistant or Wi-Fi. If the probe stops reporting, the LED blinks and the buzzer chirps.
- **Updating an existing installation:** Copy `stove-data.js`, `stove-panels.js` and `stove-trace.js` into `/config/www/`, update the existing resource to `/local/stove-trace.js?v=13`, replace the view and the package, and restart Home Assistant. Your own `config.json` needs the new `alerts` block, the three new entity IDs, and `action` on the bands above 900°. Reflash the expanded ESP32-C3 board to get the new alarm.

## December 18, 2026 · Accurate cooling trace across slow cooldowns and turns

- **Cooling stays blue all the way down.** The 1-hour, 6-hour and 24-hour traces now segment cooling legs directly from confirmed peaks to troughs using hysteresis (`max(5°F, 4% of extremum)`, scaled for °C) instead of reusing the lagged ten-minute rate threshold. Slow coal-bed cooldowns below 5° per ten minutes no longer turn orange, color changes land right on the peaks and troughs instead of 10–15 minutes late, and cooling stays continuous above the target range and below 100°.
- **Slow cooldowns register in the live label.** The live phase detector now falls back to a 30-minute window when a steady cooldown drifts slower than 5° per ten minutes, while clearing back to the temperature band on a flat plateau.
- **Updating an existing installation:** Copy `stove-data.js`, `stove-panels.js` and `stove-trace.js` into `/config/www/`, update the existing resource to `/local/stove-trace.js?v=12`, and reload the browser.

## December 13, 2026 · Faster flue readings and a simpler dashboard

A short temperature swing could come and go between the old 15-second readings. The updated ESPHome examples check the flue every **350 milliseconds**. When a reading crosses a temperature band, the probe sends it on that sample, even if the next reading crosses right back.

### What reaches Home Assistant

All three probe examples now send important changes without waiting for a batch. The filter compares each sample with the last value it sent.

| What the probe sees | When it sends a reading |
| --- | --- |
| A crossing of a built-in threshold in either direction, a reported fault, or recovery | On the first sample that shows it |
| At or above 100°F, a change of at least 0.9°F (0.5°C) | On that sample |
| At or above 100°F, a smaller change | About once a second |
| At or above 100°F, no change | About every two seconds |
| Below 100°F, a change of at least 1.8°F (1°C) | On that sample |
| Below 100°F, smaller changes or no change | About every 15 seconds |

For example, a change from 549.95°F to 550.4°F is smaller than the usual reporting threshold. It still goes out immediately because it crosses the default 550°F band. Small fluctuations around a cold stove generate far fewer updates.

The 350 ms interval describes sampling. Probe response, Wi-Fi and screen updates still affect when you see a change. Home Assistant can also omit duplicate readings. We replayed the filter from each example in software, including crossings in both directions, faults and recovery.

### What changed on screen

- **Scrolling stays steady during live flue updates on iOS.** The custom stove cards no longer use `container-type: inline-size` (sizing via `ResizeObserver` instead), disable scroll anchoring, update text and SVG layers in place without emptying elements, and pause off-screen chart repaints while keeping every reading in memory.
- **Daily minutes stay visible after the goal.** “84 min · Target met” means the flue spent 84 minutes at or above your configured threshold across the day. The bars in Recent burn days now share a scale, with a mark at the target. This makes longer days easier to compare.
- **A low reading alone can’t tell you whether a fire is starting or winding down.** The chart uses a sustained ten-minute trend and earlier flue readings to distinguish startup, renewed warming and cooling. Blue marks cooling below the target. The two-minute change still responds quickly, and warnings use the current reading. The new guides mark the configured burn-day threshold and the top of the low band.
- **Temperature labels are shorter.** Fahrenheit readings use the degree symbol. The guidance now sits below the probe details. The [room configuration example](README.md#customizing-thresholds-units-rooms-or-entity-ids) shows how to include thermostat temperature and humidity together.
- **The current temperature stays visible** while you look back over 1 hour, 6 hours, 24 hours or 7 days. The scale stays the same, so switching periods won’t make a small change look larger.
- **Faster updates no longer shorten the hourly statistics.** The old 1,000-sample limit could cut the window short. At one recorded change per second, it covered only about 17 minutes. The high, average and low now use a time limit alone.
- **We removed the Burns comparison card.** Two fires can be 40 minutes old and still have very different fuel loads and starting conditions. A “cooler than usual” headline gave those differences more weight than they deserved. The live trend, room readings, daily progress and recent burn days remain available.

### Optional history for modeling

How much warmer is a room one hour after the flue peaks? That takes a series of burns, room readings and some way to account for other heating. We keep that analysis outside the daily dashboard.

The [optional archive guide](README.md#optional-history-for-modeling) describes what you could save locally and how to compare burns. The dashboard uses Home Assistant history. You can skip the archive entirely.

### Updating an existing installation

1. Keep your own entity IDs, thresholds and room settings. If you use the generator, rebuild the view and companion package from your configuration.
2. Update the companion package and restart Home Assistant so the last-hour helpers use the new time window. Copy all three dashboard JavaScript files, update the existing resource to `/local/stove-trace.js?v=11`, replace the view and reload the browser. [Installation steps](README.md#quick-start-existing-home-assistant-users)
3. **The firmware update is optional.** The chart still works with an existing sensor. To get faster reporting, apply the matching ESPHome example to your board, preserving your pins, credentials and entity names. If you customized the bands, match the filter’s Fahrenheit thresholds to them.
