"""Renders a generated Home Assistant template with real Jinja and small stand-ins for the HA functions.
Reads {"template", "states", "now", "trigger"} as JSON on stdin and prints the result.
states: {entity_id: {"state": str, "last_updated": iso string or null}}. Times are local, so as_local does nothing."""
import json, math, sys
from datetime import datetime
from types import SimpleNamespace
import jinja2


def is_number(value):
    try:
        return math.isfinite(float(value))
    except (TypeError, ValueError):
        return False


def stamp(value):
    return datetime.fromisoformat(value) if value else None


def state_object(raw):
    if raw is None:
        return None
    return SimpleNamespace(state=raw["state"], last_updated=stamp(raw.get("last_updated")))


class States:
    def __init__(self, table):
        self.table = table

    def __call__(self, entity_id):
        raw = self.table.get(entity_id)
        return raw["state"] if raw else "unknown"

    def __getitem__(self, entity_id):
        return state_object(self.table.get(entity_id))


def trigger_object(raw):
    out = {k: v for k, v in raw.items() if k not in ("from_state", "to_state")}
    for key in ("from_state", "to_state"):
        if key in raw:
            out[key] = state_object(raw[key])
    return out


payload = json.load(sys.stdin)
env = jinja2.Environment()
env.globals["is_number"] = is_number
env.filters["is_number"] = is_number
env.globals["as_local"] = lambda value: value
now = stamp(payload["now"])
env.globals["now"] = lambda: now
print(env.from_string(payload["template"]).render(states=States(payload["states"]), trigger=trigger_object(payload.get("trigger", {}))).strip())
