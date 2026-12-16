"""Stage committed PickSetGo web assets and apply the native-only adapter."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent
LOCK = json.loads((ROOT / "native-dependencies.json").read_text())
DEFAULT_SOURCE = ROOT / "upstream" if (ROOT / "upstream/.git").exists() else ROOT.parent
APP = ROOT / "ios/App/App"
OVERLAY = ROOT / "native-overlay"
WEB_PATHS = (
    "index.html", "manifest.webmanifest", "favicon.svg", "apple-touch-icon.png",
    "privacy", "assets", "css", "data", "icons", "js",
)
FRONT_MATTER = "---\nlayout: null\n---\n"

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("revision", nargs="?", default="HEAD")
parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE, help="Shared app Git checkout")
args = parser.parse_args()
UPSTREAM = args.source.resolve()
if not (UPSTREAM / "index.html").is_file() or not (UPSTREAM / ".git").exists():
    parser.error("Provide the shared repository root using --source.")

revision = subprocess.check_output(
    ["git", "-C", str(UPSTREAM), "rev-parse", "--verify", args.revision + "^{commit}"],
    text=True,
).strip()
with tempfile.TemporaryDirectory(dir=APP, prefix=".assemble-") as temp:
    stage = Path(temp) / "public"
    stage.mkdir()
    with tempfile.TemporaryFile() as archive:
        subprocess.run(["git", "-C", str(UPSTREAM), "archive", revision, *WEB_PATHS],
                       stdout=archive, check=True)
        archive.seek(0)
        subprocess.run(["tar", "-xf", "-", "-C", str(stage)], stdin=archive, check=True)

    # A conflicting future main fails before the current bundle is replaced.
    # Stop Git discovering an enclosing checkout and silently skipping patch paths.
    env = dict(os.environ, GIT_CEILING_DIRECTORIES=str(stage.parent))
    for key in ("GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"):
        env.pop(key, None)
    for flags in (["--check"], []):
        subprocess.run(["git", "apply", "--no-index", *flags, str(OVERLAY / "index.patch")],
                       cwd=stage, env=env, check=True)
    for name, hook in [("index.html", "js/workout-audio.js"), ("js/workouts-ui.js", "workoutAudio?.routineTimer")]:
        if hook not in (stage / name).read_text():
            raise SystemExit(f"Missing native integration in {name}")
    for filename in ["index.html", "css/player-layout.css"]:
        file = stage / filename
        body = file.read_text().removeprefix(FRONT_MATTER)
        body = body.replace("{{ site.github.build_revision | slice: 0, 7 }}", revision[:7])
        file.write_text(body.replace("{{ site.github.build_revision }}", revision))

    for script in ["picksetgo-native-safety.js", "workout-audio.js"]:
        shutil.copy2(OVERLAY / "js" / script, stage / "js")
    (stage / "cordova.js").touch()
    (stage / "cordova_plugins.js").touch()
    (stage / "native-build.json").write_text(json.dumps({"upstreamRevision": revision}) + "\n")

    public = APP / "public"
    previous = Path(temp) / "previous"
    if public.exists():
        public.rename(previous)
    try:
        stage.rename(public)
    except OSError:
        if previous.exists():
            previous.rename(public)
        raise
print(f"Staged PickSetGo {revision} in {APP / 'public'}")
