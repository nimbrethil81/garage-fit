"""Run native adapter tests and focused shared tests against disposable staged assets."""
import argparse
import json
import re
import shlex
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent
APP = ROOT / 'ios/App/App/public'
DEFAULT_SOURCE = ROOT.parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('revision', nargs='?', default='HEAD',
                    help='Independently expected shared Git revision (default: HEAD)')
parser.add_argument('--source', type=Path, default=DEFAULT_SOURCE,
                    help='Shared app Git checkout (default: enclosing checkout)')
parser.add_argument('--check-only', action='store_true',
                    help='Check staged revision without running the Node tests')
args = parser.parse_args()
source = args.source.resolve()
git = ['git', '-C', str(source)]
try:
    root = subprocess.check_output([*git, 'rev-parse', '--show-toplevel'],
                                   text=True, stderr=subprocess.DEVNULL).strip()
    if Path(root).resolve() != source:
        parser.error('Provide the shared repository root using --source.')
    expected = subprocess.check_output(
        [*git, 'rev-parse', '--verify', '--end-of-options', args.revision + '^{commit}'],
        text=True, stderr=subprocess.DEVNULL,
    ).strip()
except (OSError, subprocess.CalledProcessError):
    parser.error(f'Cannot resolve shared revision {args.revision!r} in {source}.')

metadata = APP / 'native-build.json'
restage = ['python3', '_native/assemble-native.py']
if source != DEFAULT_SOURCE:
    restage += ['--source', str(source)]
if args.revision != 'HEAD':
    restage.append(args.revision)


def restaging_error(message):
    raise SystemExit(
        f"{message}\nFrom the native project's repository root, restage with:\n"
        f"  {shlex.join(restage)}"
    )


try:
    fields = json.loads(metadata.read_text(encoding='utf-8'), object_pairs_hook=list)
except FileNotFoundError:
    restaging_error(f'Missing staged metadata: {metadata}')
except (OSError, ValueError):
    restaging_error(f'Invalid staged metadata: {metadata}')

# Require exactly one revision field; don't accept duplicate JSON keys or
# use an untrusted metadata value to select the shared checkout or test tree.
if (not isinstance(fields, list) or len(fields) != 1 or
        not isinstance(fields[0], tuple) or fields[0][0] != 'upstreamRevision' or
        not isinstance(fields[0][1], str) or
        not re.fullmatch(r'[0-9a-f]{40}|[0-9a-f]{64}', fields[0][1])):
    restaging_error(f'Invalid staged metadata: {metadata}')
revision = fields[0][1]
if revision != expected:
    restaging_error(f'Stale staged web assets: staged {revision}; expected {expected}.')
print(f'Verified staged PickSetGo revision {expected}')
if args.check_only:
    raise SystemExit(0)

tests = ['session-tracker', 'player-audio', 'coach-pilot', 'coach-resilience',
         'coach-store', 'coach-backup', 'workout-navigation', 'amrap-workouts',
         'emom-player', 'amrap-blocks']
with tempfile.TemporaryDirectory() as tmp:
    web = Path(tmp) / 'web'
    shutil.copytree(APP, web)
    with tempfile.TemporaryFile() as archive:
        subprocess.run([*git, 'archive', expected, 'tests'],
                       stdout=archive, check=True)
        archive.seek(0)
        subprocess.run(['tar', '-xf', '-', '-C', str(web)], stdin=archive, check=True)
    for test in ('check-beta', 'check-native-audio', 'check-starts', 'check-background'):
        subprocess.run(['node', str(ROOT / 'Verification' / (test + '.cjs')), str(web)], check=True)
    subprocess.run(['node', '--test', *['tests/' + test + '.test.js' for test in tests]],
                   cwd=web, check=True)
