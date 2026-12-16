"""Run native adapter tests and focused shared tests against disposable staged assets."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent
APP = ROOT / 'ios/App/App/public'
SOURCE = ROOT / 'upstream' if (ROOT / 'upstream/.git').exists() else ROOT.parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--source', type=Path, default=SOURCE)
args = parser.parse_args()
revision = json.loads((APP / 'native-build.json').read_text())['upstreamRevision']
tests = ['session-tracker', 'player-audio', 'coach-pilot', 'coach-resilience',
         'coach-store', 'coach-backup', 'workout-navigation', 'amrap-workouts',
         'emom-player', 'amrap-blocks']
with tempfile.TemporaryDirectory() as tmp:
    web = Path(tmp) / 'web'
    shutil.copytree(APP, web)
    with tempfile.TemporaryFile() as archive:
        subprocess.run(['git', '-C', str(args.source), 'archive', revision, 'tests'],
                       stdout=archive, check=True)
        archive.seek(0)
        subprocess.run(['tar', '-xf', '-', '-C', str(web)], stdin=archive, check=True)
    for test in ('check-beta', 'check-native-audio', 'check-starts', 'check-background'):
        subprocess.run(['node', str(ROOT / 'Verification' / (test + '.cjs')), str(web)], check=True)
    subprocess.run(['node', '--test', *['tests/' + test + '.test.js' for test in tests]],
                   cwd=web, check=True)
