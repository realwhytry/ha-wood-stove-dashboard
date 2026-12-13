"""Replay the actual ESPHome filter on the host. No device or network access."""
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess
import textwrap
import yaml

class Loader(yaml.SafeLoader):
    pass

Loader.add_constructor('!secret', lambda loader, node: loader.construct_scalar(node))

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
        # Exercise the actual expanded board's local outputs with host fakes.
        assert published['source_id'] == sensor['id'] and 'filters' not in sensor
        assert len(sensor['on_value']['then']) == 1
        program = program.replace('int main() {', '''
            struct Output {
              bool enabled = false;
              void turn_on() { enabled = true; }
              void turn_off() { enabled = false; }
            } overfire_led, overfire_buzzer;
            #define id(value) value
            void alarm_sample(float x) {
        ''' + sensor['on_value']['then'][0]['lambda'] + '''
            }
            void expect_outputs(float x, bool expected) {
              alarm_sample(x);
              assert(overfire_led.enabled == expected && overfire_buzzer.enabled == expected);
            }
            int main() {
              expect_outputs(482, true);
              expect_outputs(475, true);
              expect_outputs(NAN, true);
              expect_outputs(470, false);
              expect_outputs(481.75, false);
              expect_outputs(493, true);
        ''')
    with TemporaryDirectory() as folder:
        target = Path(folder) / 'probe'
        subprocess.run(['c++', '-std=c++17', '-x', 'c++', '-', '-o', target],
                       input=textwrap.dedent(program), text=True, check=True)
        subprocess.run([target], cwd=folder, check=True)
    print(f"{path}: replay passed")

directory = Path(__file__).resolve().parents[1] / 'esphome'
for filename in ('wood-stove.yaml', 'wood-stove-esp32c3.yaml', 'wood-stove-esp32c3-expanded.yaml'):
    check(directory / filename)
