"""Restore the locked Capacitor Swift package without a global CLI or node_modules."""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import tarfile
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parent
LOCK = json.loads((ROOT / 'native-dependencies.json').read_text())['capacitorIOS']
PACKAGE = ROOT / 'ios/App/CapApp-SPM/symlinks/capacitor-ios'


def verify_tree(root):
    digest = hashlib.sha256()
    for path in sorted(root.rglob('*')):
        relative = path.relative_to(root)
        if '.swiftpm' in relative.parts or path.name == '.DS_Store':
            continue
        if path.is_symlink():
            raise SystemExit(f'Unexpected package link: {relative}')
        if path.is_file():
            digest.update(relative.as_posix().encode() + b'\0' + hashlib.sha256(path.read_bytes()).digest())
    if digest.hexdigest() != LOCK['treeSHA256']:
        raise SystemExit(f'Capacitor package differs from lock. Move {root} aside and restore again.')


def restore(archive):
    if PACKAGE.is_symlink():
        raise SystemExit('A machine-local Capacitor symlink cannot be used for this build.')
    if PACKAGE.exists():
        verify_tree(PACKAGE)
        return
    PACKAGE.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=PACKAGE.parent) as temp:
        if archive:
            data = archive.read_bytes()
        else:
            with urllib.request.urlopen(LOCK['url'], timeout=60) as response:
                data = response.read()
        integrity = 'sha512-' + base64.b64encode(hashlib.sha512(data).digest()).decode()
        if integrity != LOCK['integrity']:
            raise SystemExit('Capacitor download failed integrity verification.')
        source = Path(temp) / 'ios.tgz'
        source.write_bytes(data)
        with tarfile.open(source) as bundle:
            for entry in bundle:
                relative = Path(entry.name)
                if relative.parts[:1] != ('package',) or '..' in relative.parts or not entry.isfile():
                    raise SystemExit('Unexpected Capacitor archive entry.')
                target = Path(temp) / relative
                target.parent.mkdir(exist_ok=True, parents=True)
                target.write_bytes(bundle.extractfile(entry).read())
        package = Path(temp) / 'package'
        verify_tree(package)
        package.rename(PACKAGE)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive', type=Path, help='Offline copy of the locked npm tarball')
    restore(parser.parse_args().archive)
    print('Verified @capacitor/ios ' + LOCK['version'])
