"""Replay the actual ESPHome filter on the host. No device or network access."""
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess
import sys
import textwrap
import yaml

class Loader(yaml.SafeLoader):
    pass

Loader.add_constructor('!secret', lambda loader, node: loader.construct_scalar(node))
Loader.add_constructor('!lambda', lambda loader, node: loader.construct_scalar(node))

def compile_and_run(program, name):
    with TemporaryDirectory() as folder:
        target = Path(folder) / name
        subprocess.run(['c++', '-std=c++17', '-O1', '-x', 'c++', '-', '-o', target],
                       input=textwrap.dedent(program), text=True, check=True)
        subprocess.run([target], cwd=folder, check=True)

def lambda_body(action):
    return action.removeprefix('!lambda ')

def check_expanded_wiring(config, sensor):
    """No reboot loops while offline; sample and 50 ms interval both feed the one decision script."""
    assert config['api']['reboot_timeout'] == '0s' and config['wifi']['reboot_timeout'] == '0s'
    assert len(sensor['on_value']['then']) == 1
    assert sensor['on_value']['then'][0]['script.execute']['id'] == 'alarm_step'
    assert len(config['interval']) == 1 and config['interval'][0]['interval'] == '50ms'
    assert config['interval'][0]['then'][0]['script.execute']['id'] == 'alarm_step'

def alarm_declarations(config):
    """C++ built from the YAML itself: the globals, the script lambda and both call sites."""
    script = next(s for s in config['script'] if s['id'] == 'alarm_step')
    assert script['parameters'] == {'x': 'float'} and len(script['then']) == 1
    flue = next(s for s in config['sensor'] if s.get('id') == 'flue_temp')
    on_value_arg = flue['on_value']['then'][0]['script.execute']['x']
    interval_arg = config['interval'][0]['then'][0]['script.execute']['x']
    declared = ''.join(f"{g['type']} {g['id']} = {g['initial_value']};\n" for g in config['globals'])
    initial = ''.join(f"{g['id']} = {g['initial_value']};\n" for g in config['globals'])
    return declared + '''
        void alarm_step(float x) {
        ''' + script['then'][0]['lambda'] + '''
        }
        float on_value_arg(float x) { ''' + lambda_body(on_value_arg) + ''' }
        float interval_arg() { ''' + lambda_body(interval_arg) + ''' }
        // What ESPHome does: a sample reaches the script; the 50 ms interval passes NaN.
        void on_value(float x) { alarm_step(on_value_arg(x)); }
        void interval_tick() { alarm_step(interval_arg()); }
        void reset_globals() { ''' + initial + ''' }
    '''

ALARM_PROGRAM_HEAD = r"""
    #include <cmath>
    #include <cstdint>
    #include <cstdio>
    #include <cstdlib>
    #include <random>
    using namespace std;
    uint32_t clock_ms;
    uint32_t millis() { return clock_ms; }
    struct Output {
      bool on = false;
      void set_state(bool s) { on = s; }
    } overfire_led, overfire_buzzer;
    #define id(value) value
    #define CHECK(cond) do { if (!(cond)) { printf("FAILED line %d: %s\n", __LINE__, #cond); exit(1); } } while (0)
"""

ALARM_TESTS = r"""
    bool led() { return overfire_led.on; }
    bool buz() { return overfire_buzzer.on; }
    // Reference model of the over-fire latch, advanced only by finite samples.
    bool model_latched = false;
    void boot(uint32_t at = 0) {
      reset_globals(); overfire_led.on = overfire_buzzer.on = false; clock_ms = at; model_latched = false;
    }
    void model_sample(float x) {
      if (!isfinite(x)) return;
      if (x >= 482.0f) model_latched = true; else if (x <= 470.0f) model_latched = false;
    }
    void check_latch_invariant() { if (model_latched) CHECK(led() && buz()); }
    void sample(float x) {
      on_value(x); model_sample(x);
      if (isfinite(x) && x >= 482.0f) CHECK(led() && buz());           // reacts on the crossing sample
      if (isfinite(x) && x <= 470.0f) CHECK(!led() && !buz());
      if (isfinite(x)) CHECK(led() == model_latched && buz() == model_latched);  // fault ends at once
      check_latch_invariant();
    }
    void advance(uint32_t ms) {          // 50 ms interval ticks; wraps naturally
      for (uint32_t t = 0; t < ms; t += 50) { clock_ms += 50; interval_tick(); check_latch_invariant(); }
    }
    struct Obs { int led_steps = 0, buz_steps = 0, both_steps = 0, buz_pulses = 0, led_edges = 0, steps = 0,
                 max_buz_run = 0, max_led_run = 0; };
    Obs observe(uint32_t ms) {
      Obs o; bool pl = false, pb = false; int rl = 0, rb = 0;
      for (uint32_t t = 0; t < ms; t += 50) {
        clock_ms += 50; interval_tick(); check_latch_invariant();
        o.steps++; o.led_steps += led(); o.buz_steps += buz(); o.both_steps += led() && buz();
        if (buz() && !pb) o.buz_pulses++;
        if (led() != pl) o.led_edges++;
        rl = led() ? rl + 1 : 0; rb = buz() ? rb + 1 : 0;
        if (rl > o.max_led_run) o.max_led_run = rl; if (rb > o.max_buz_run) o.max_buz_run = rb;
        pl = led(); pb = buz();
      }
      return o;
    }
    void expect_fault_signal(Obs o, bool chirp) {   // clearly not the solid over-fire signal
      CHECK(o.led_edges >= 2 && o.max_led_run <= 12 && o.led_steps < o.steps);
      if (chirp) CHECK(o.buz_pulses >= 1 && o.max_buz_run <= 3 && o.buz_steps * 10 < o.steps);
      else CHECK(o.buz_steps == 0);
    }
    void expect_silent(uint32_t ms) { Obs o = observe(ms); CHECK(o.led_steps == 0 && o.buz_steps == 0); }

    int main() {
      // --- over-fire thresholds, unchanged: on >= 482, off <= 470, held between, first sample after boot.
      boot(); sample(482); CHECK(led() && buz());
      sample(475); CHECK(led() && buz());
      sample(470.25f); CHECK(led() && buz());
      sample(470); CHECK(!led() && !buz());
      sample(481.75f); CHECK(!led() && !buz());
      sample(481.99f); CHECK(!led() && !buz());
      sample(482); CHECK(led() && buz());
      boot(); clock_ms = 700; sample(600); CHECK(led() && buz());     // first sample after boot
      boot(); sample(475); CHECK(!led() && !buz());                   // band with no latch stays off
      boot(); sample(INFINITY); CHECK(!led() && !buz());              // not a reading

      // --- boot with no probe: silent for 10 s, then LED blink + chirp (never seen => chirp).
      boot(); expect_silent(9950);
      expect_fault_signal(observe(21000), true);
      boot(); advance(9950); CHECK(!led() && !buz());
      { Obs o = observe(1100); CHECK(o.led_steps > 0); }
      boot(); for (uint32_t t = 0; t < 12000; t += 350) { clock_ms = t; on_value(NAN); interval_tick(); }
      expect_fault_signal(observe(21000), true);                      // NaN never counts as a reading
      boot(); for (uint32_t t = 0; t < 12000; t += 350) { clock_ms = t; on_value(-INFINITY); }
      expect_fault_signal(observe(21000), true);

      // --- probe goes missing (MAX6675: nothing published) or NaN (MAX31855) after a hot reading.
      boot(); clock_ms = 1000; sample(300); advance(8950); CHECK(!led() && !buz());
      advance(50); expect_fault_signal(observe(21000), true);
      boot(); clock_ms = 1000; sample(300);
      for (uint32_t t = 0; t < 60000; t += 350) { clock_ms += 350; on_value(NAN); interval_tick(); }
      expect_fault_signal(observe(21000), true);
      boot(); clock_ms = 1000; sample(475); expect_fault_signal(observe(31000), true);  // band, not latched

      // --- cold stove: LED only. Threshold is "below 200 C".
      boot(); clock_ms = 1000; sample(199.75f); advance(9000); expect_fault_signal(observe(30000), false);
      boot(); clock_ms = 1000; sample(25); advance(9000); expect_fault_signal(observe(30000), false);
      boot(); clock_ms = 1000; sample(200); advance(9000); expect_fault_signal(observe(30000), true);
      boot(); clock_ms = 1000; sample(-5); advance(9000); expect_fault_signal(observe(30000), false);
      boot(); clock_ms = 1000; sample(199.75f); sample(NAN); advance(9000);
      expect_fault_signal(observe(30000), false);                     // last FINITE value decides

      // --- fault while latched: stays solid, indefinitely, through brief and long outages.
      boot(); clock_ms = 1000; sample(500);
      { Obs o = observe(120000); CHECK(o.led_steps == o.steps && o.buz_steps == o.steps); }
      boot(); clock_ms = 1000; sample(500); sample(475); advance(1000);   // latched in the band
      { Obs o = observe(120000); CHECK(o.led_steps == o.steps && o.buz_steps == o.steps); }
      boot(); clock_ms = 1000; sample(500); sample(NAN); sample(NAN);
      CHECK(led() && buz());

      // --- recovery: the first finite reading ends the fault signal and normal rules apply at once.
      for (float r : {20.0f, 199.75f, 300.0f, 470.0f, 475.0f, 481.75f}) {
        for (uint32_t into : {0u, 100u, 350u, 700u, 1100u, 4000u}) {
          boot(); clock_ms = 1000; sample(300); advance(10000 + into);
          sample(r); CHECK(!led() && !buz());
          expect_silent(9900);   // timer restarted by the recovery sample
        }
      }
      for (uint32_t into : {0u, 100u, 700u, 4000u}) {
        boot(); clock_ms = 1000; sample(300); advance(10000 + into);
        sample(482); CHECK(led() && buz());
        Obs o = observe(5000); CHECK(o.led_steps == o.steps && o.buz_steps == o.steps);
        sample(470); CHECK(!led() && !buz());
      }
      boot(); advance(30000); sample(300); CHECK(!led() && !buz());  // recovery from never having a reading
      boot(); advance(30000); sample(500); CHECK(led() && buz());

      // --- 32-bit millis() wrap: the 10 s timeout and the blink phase stay correct across it.
      for (uint32_t start : {UINT32_MAX - 15000u, UINT32_MAX - 10000u, UINT32_MAX - 5000u, UINT32_MAX - 49u, UINT32_MAX}) {
        boot(); clock_ms = start; sample(300);
        advance(9950); CHECK(!led() && !buz());
        advance(50); expect_fault_signal(observe(21000), true);
        sample(300); CHECK(!led() && !buz());
        boot(); clock_ms = start; sample(500); { Obs o = observe(30000); CHECK(o.led_steps == o.steps && o.buz_steps == o.steps); }
        boot(); clock_ms = start; sample(150); advance(9950); CHECK(!led());
        expect_fault_signal(observe(21000), false);
      }
      // Blink period divides 2^32, so the pattern has no glitch across the wrap.
      boot(); clock_ms = UINT32_MAX - 20000u; sample(300); advance(10000);
      { Obs o = observe(20000); CHECK(o.led_edges >= 30 && o.max_led_run <= 11); }
      // A fault lasting longer than 49.7 days must not wrap back to "fresh": poll daily, then
      // sit in the window where an uncapped age would read as 0..10 s again.
      boot(); clock_ms = 1000; sample(300);
      for (int day = 0; day < 49; day++) { clock_ms += 86400000u; interval_tick(); }
      while ((uint32_t)(1000u - 20000u - clock_ms) > 3600000u) { clock_ms += 3600000u; interval_tick(); }
      advance((uint32_t)(1000u - 20000u - clock_ms));   // now 20 s before seen + 2^32
      for (int i = 0; i < 50; i++) { Obs o = observe(1200); CHECK(o.led_steps > 0); }
      // Chirp spacing stays ~4.1 s across the wrap too (period divides 2^32).
      boot(); clock_ms = UINT32_MAX - 30000u; sample(300);
      { uint32_t last = 0; int pulses = 0; bool pb = false;
        for (int i = 0; i < 1200; i++) {
          clock_ms += 50; interval_tick();
          if (buz() && !pb) { if (pulses++) CHECK(clock_ms - last >= 4050 && clock_ms - last <= 4150); last = clock_ms; }
          pb = buz();
        }
        CHECK(pulses >= 10); }
      boot(); clock_ms = 1000; sample(500);
      for (int day = 0; day < 120; day++) { clock_ms += 86400000u; interval_tick(); CHECK(led() && buz()); }
      sample(300); CHECK(!led() && !buz());

      // --- exhaustive: every sequence of 4 events (value, then a gap) from two clock origins.
      const float values[] = {NAN, 199.75f, 470.0f, 470.25f, 481.75f, 482.0f, 500.0f};
      const uint32_t gaps[] = {50, 9950, 10000};
      const int NV = 7, NG = 3, DEPTH = 4;
      long sequences = 0;
      for (uint32_t origin : {0u, UINT32_MAX - 12000u}) {
        long total = 1; for (int i = 0; i < DEPTH; i++) total *= NV * NG;
        for (long code = 0; code < total; code++) {
          boot(origin); long c = code;
          for (int i = 0; i < DEPTH; i++) {
            float v = values[c % NV]; c /= NV; uint32_t g = gaps[c % NG]; c /= NG;
            sample(v); advance(g);
          }
          sequences++;
        }
      }
      // --- randomized: arbitrary values (incl. NaN/inf) and gaps, random clock origin near the wrap.
      mt19937 rng(12345);
      for (int run = 0; run < 20000; run++) {
        boot(rng());
        if (run % 2) clock_ms = UINT32_MAX - rng() % 100000u;
        for (int i = 0; i < 40; i++) {
          uint32_t kind = rng() % 8; float v;
          if (kind == 0) v = NAN; else if (kind == 1) v = (rng() % 2) ? INFINITY : -INFINITY;
          else if (kind < 4) { const float e[] = {470, 470.25f, 481.75f, 482, 482.25f, 199.75f, 200}; v = e[rng() % 7]; }
          else v = (float)(rng() % 70000) / 100.0f - 20.0f;
          sample(v);
          advance(50 * (1 + rng() % ((rng() % 4 == 0) ? 600 : 8)));
        }
      }
      printf("alarm replay passed (%ld exhaustive sequences)\n", sequences);
    }
"""

def check(path):
    config = yaml.load(path.read_text(), Loader=Loader)
    sensor = next(s for s in config['sensor'] if s['platform'] in ('max6675', 'max31855'))
    assert sensor['update_interval'] == '350ms', f"{path}: expected a 350 ms poll, got {sensor['update_interval']}"
    assert config['api']['batch_delay'] == '0ms'
    published = next(s for s in config['sensor'] if 'Flue Temperature' in s.get('name', ''))
    timeout, code = published['filters']
    assert timeout == {'timeout': '1500ms'}
    program = """
        #include <cmath>
        #include <cstdint>
        #include <optional>
        #include <cassert>
        using namespace std;
        uint32_t clock_ms;
        uint32_t millis() { return clock_ms; }
        optional<float> sample(float x) {
        """ + code['lambda'] + """
        }
        int main() {
          // A stable reading, noise, a rapid climb, a small drift and a heartbeat.
          assert(sample(25) == 25);
          clock_ms = 350; assert(!sample(25.25f));
          clock_ms = 700; assert(sample(30) == 30);
          clock_ms = 1400; assert(!sample(30.25f));
          clock_ms = 15750; assert(sample(30.25f) == 30.25f);
          clock_ms = 16100; assert(sample(180) == 180);
          clock_ms = 16450; assert(!sample(180.25f));
          clock_ms = 16800; assert(!sample(180.25f));
          clock_ms = 17150; assert(sample(180.25f) == 180.25f);
          clock_ms = 17500; assert(sample(180.75f) == 180.75f);
          clock_ms = 17850; assert(sample(180.25f) == 180.25f);
          clock_ms = 18900; assert(!sample(180.25f));
          clock_ms = 19950; assert(sample(180.25f) == 180.25f);
          clock_ms = 20300; assert(sample(20) == 20);
          clock_ms = 20650; assert(!sample(20.5f));
          // Every stock boundary, in both directions, one MAX6675 step apart.
          for (float f : {100,120,350,400,550,750,900,1050,1112}) {
            const float c = (f - 32) / 1.8f;
            const float below = ceilf(c * 4) / 4 - .25f;
            clock_ms += 16000; assert(sample(below) == below);
            clock_ms += 350; assert(sample(below+.25f) == below+.25f);
            clock_ms += 350; assert(sample(below) == below);
          }
          // Open input, first reading after recovery and 32-bit uptime wrap.
          assert(isnan(sample(NAN).value()));
          assert(sample(200) == 200);
          clock_ms = UINT32_MAX - 400; assert(sample(210) == 210);
          clock_ms = 50; assert(!sample(210.25f));
          clock_ms = 2000; assert(sample(210.25f) == 210.25f);
        }
    """
    if sensor.get('id') == 'flue_temp':
        assert published['source_id'] == sensor['id'] and 'filters' not in sensor
        check_expanded_wiring(config, sensor)
        compile_and_run(ALARM_PROGRAM_HEAD + alarm_declarations(config) + ALARM_TESTS, 'alarm')
    compile_and_run(program, 'probe')
    print(f"{path}: replay passed")

if len(sys.argv) > 1:  # e.g. a mutated or max6675 copy of the expanded file
    paths = [Path(a) for a in sys.argv[1:]]
else:
    directory = Path(__file__).resolve().parents[1] / 'esphome'
    paths = [directory / f for f in ('wood-stove.yaml', 'wood-stove-esp32c3.yaml', 'wood-stove-esp32c3-expanded.yaml')]
for path in paths:
    check(path)
