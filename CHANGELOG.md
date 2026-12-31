# Release notes

## v13 · Faster chart loading on phones

December 31, 2026

The wood stove chart opens faster on your phone. When you switch away and come back, you can keep reading the graph while it catches up.

### What changed

- On a quick return, the graph, two-minute trend and time in range stay visible. The dashboard asks Home Assistant for just the recent readings it needs.
- The 6-hour and 24-hour views share the same readings, so switching between them takes fewer requests.
- The dashboard remembers your last tab. After a restart, it can show a graph saved less than 15 minutes ago while fresh readings load. The current temperature always comes from the sensor.

### Updating from v12

1. Download [**wood-stove-dashboard-v13.zip**](https://github.com/realwhytry/ha-wood-stove-dashboard/releases/download/v13/wood-stove-dashboard-v13.zip) and unzip it.
2. Copy all five JavaScript files into `/config/www/`, replacing the previous copies. The two new files are `stove-history.js` and `stove-cache.js`.
3. In Home Assistant, open **Settings → Dashboards → ⋮ → Resources**. Edit the existing wood stove resource and set its URL to `/local/stove-trace.js?v=13`. Keep **JavaScript module** selected.
4. Reload the dashboard. If you use the phone app, close it completely and reopen it.

Your existing dashboard view, Home Assistant package and probe firmware can stay as they are.

[First-time setup and installation guide](https://github.com/realwhytry/ha-wood-stove-dashboard/blob/v13/README.md)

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
