# Release notes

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

- **The current temperature stays visible** while you look back over 1 hour, 6 hours, 24 hours or 7 days. The scale stays the same, so switching periods won’t make a small change look larger.
- **Faster updates no longer shorten the hourly statistics.** The old 1,000-sample limit could cut the window short. At one recorded change per second, it covered only about 17 minutes. The high, average and low now use a time limit alone.
- **We removed the Burns comparison card.** Two fires can be 40 minutes old and still have very different fuel loads and starting conditions. A “cooler than usual” headline gave those differences more weight than they deserved. The live trend, room readings, daily progress and recent burn days remain available.

### Optional history for modeling

How much warmer is a room one hour after the flue peaks? That takes a series of burns, room readings and some way to account for other heating. We keep that analysis outside the daily dashboard.

The [optional archive guide](README.md#optional-history-for-modeling) describes what you could save locally and how to compare burns. The dashboard uses Home Assistant history. You can skip the archive entirely.

### Updating an existing installation

1. Keep your own entity IDs, thresholds and room settings. If you use the generator, rebuild the view and companion package from your configuration.
2. Update the companion package and restart Home Assistant so the last-hour helpers use the new time window. Copy all three dashboard JavaScript files, update the existing resource to `/local/stove-trace.js?v=6`, replace the view and reload the browser. [Installation steps](README.md#quick-start-existing-home-assistant-users)
3. **The firmware update is optional.** The chart still works with an existing sensor. To get faster reporting, apply the matching ESPHome example to your board, preserving your pins, credentials and entity names. If you customized the bands, match the filter’s Fahrenheit thresholds to them.
