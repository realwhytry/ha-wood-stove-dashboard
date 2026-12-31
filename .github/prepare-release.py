"""Check the newest changelog entry and build the dashboard download."""
import re
import sys
from pathlib import Path
from zipfile import ZipFile, ZipInfo

tag, destination = sys.argv[1:]
if not re.fullmatch(r"v[1-9][0-9]*", tag):
    sys.exit("Expected a dashboard version such as v13")

sections = re.split(r"^## ", Path("CHANGELOG.md").read_text(), flags=re.M)
if len(sections) < 2 or not sections[1].startswith(f"{tag} · "):
    sys.exit(f"Start the newest changelog entry with '## {tag} · ' and a short title")
title, _, notes = sections[1].strip().partition("\n")
if not title.removeprefix(f"{tag} · ").strip():
    sys.exit("Missing release title")
changes, divider, upgrade = notes.partition("### Updating from ")
if not divider or not changes.strip() or not upgrade.partition("\n")[2].strip():
    sys.exit("Describe the changes and include steps under '### Updating from v…'")

resource = f"/local/stove-trace.js?v={tag[1:]}"
for path in ("README.md", "dashboard/wood-stove-view.yaml"):
    versions = re.findall(r"/local/stove-trace\.js\?v=\d+", Path(path).read_text())
    if set(versions) != {resource}:
        sys.exit(f"Check the resource URL in {path} against {resource}")

archive_name = f"wood-stove-dashboard-{tag}.zip"
if archive_name not in upgrade or resource not in upgrade:
    sys.exit(f"Include {archive_name} and {resource} in the upgrade steps")

out = Path(destination)
out.mkdir(parents=True, exist_ok=True)
(out / "title.txt").write_text(title)
(out / "notes.md").write_text(notes.strip() + "\n")
modules = sorted(Path("dashboard").glob("stove-*.js"))
if Path("dashboard/stove-trace.js") not in modules:
    sys.exit("Missing dashboard entry point")
with ZipFile(out / archive_name, "w") as archive:
    for path in [*modules, Path("LICENSE")]:
        if path.is_symlink() or not path.is_file() or not path.stat().st_size:
            sys.exit(f"Expected a regular, nonempty file at {path}")
        entry = ZipInfo(path.name)
        entry.external_attr = 0o100644 << 16
        archive.writestr(entry, path.read_bytes())
with ZipFile(out / archive_name) as archive:
    if archive.testzip() is not None:
        sys.exit("Invalid release ZIP")
print(f"Prepared {archive_name} with {len(modules)} dashboard modules")
