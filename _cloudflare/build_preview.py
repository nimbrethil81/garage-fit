"""Stage only approved PickSetGo public files for an isolated Pages preview."""
import argparse
import hashlib
import io
import os
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[1]
TOOL_DIR = ROOT / "_cloudflare"
OUTPUT = TOOL_DIR / "output"
PREVIEW_BRANCH = "psg-mob7-dev2-preview"
MANIFEST = "_cloudflare/public-files.txt"
TEMPLATES = {"index.html", "css/player-layout.css"}
PAGE_MARKERS = {"CF_PAGES", "CF_PAGES_BRANCH", "CF_PAGES_COMMIT_SHA", "CF_PAGES_URL",
                "PICKSETGO_PROTECTED_PREVIEW"}
FRONT_MATTER = b"---\nlayout: null\n---\n"
FULL_REVISION = b"{{ site.github.build_revision }}"
SHORT_REVISION = b"{{ site.github.build_revision | slice: 0, 7 }}"
# A top-level 404 disables Cloudflare Pages' default SPA fallback for missing files.
NOT_FOUND = (b'<!doctype html>\n<html lang="en"><meta charset="utf-8">\n'
             b'<title>Page not found</title><h1>Page not found</h1></html>\n')


def git(*args):
    return subprocess.check_output(["git", "-C", str(ROOT), *args])


def expected_files(revision):
    files = git("show", f"{revision}:{MANIFEST}").decode("ascii").splitlines()
    files = [line for line in files if line and not line.startswith("#")]
    roots = {"apple-touch-icon.png", "favicon.svg", "index.html",
             "manifest.webmanifest", "privacy/index.html"}
    asset = re.compile(
        r"(?:assets/(?:exercises|programmes)/[a-z0-9-]+\.webp"
        r"|icons/[a-z0-9-]+\.png|css/[a-z0-9-]+\.css"
        r"|(?:data|js)/[a-z0-9-]+\.js)"
    )
    if files != sorted(set(files)) or not (roots | TEMPLATES).issubset(files):
        raise ValueError("Public file list must be unique, sorted and include the app entry files")
    if any(name not in roots and not asset.fullmatch(name) for name in files):
        raise ValueError("Public file list contains a path outside the preview's runtime boundary")
    return files


def render(name, body, revision):
    if name not in TEMPLATES:
        return body
    if not body.startswith(FRONT_MATTER) or FULL_REVISION not in body:
        raise ValueError(f"Unexpected build-id template in {name}")
    value = revision.encode("ascii")
    rendered = (body[len(FRONT_MATTER):].replace(SHORT_REVISION, value[:7])
                .replace(FULL_REVISION, value))
    if b"{{" in rendered or b"{%" in rendered:
        raise ValueError(f"Unrendered Liquid in {name}")
    return rendered


def read_public_tree(revision, files):
    approved = set(files)
    result = {}
    data = git("archive", "--format=tar", revision, "--", *files)
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:") as archive:
        for member in archive:
            if member.isdir():
                continue
            if member.name not in approved or not member.isfile() or member.name in result:
                raise ValueError(f"Unexpected archive member: {member.name}")
            result[member.name] = render(member.name, archive.extractfile(member).read(), revision)
    if result.keys() != approved:
        raise ValueError(f"Missing published file(s): {', '.join(sorted(approved - result.keys()))}")
    result["404.html"] = NOT_FOUND
    return result


def check_build_context(pages, revision):
    if not pages:
        if PAGE_MARKERS.intersection(os.environ):
            raise ValueError("Local build refused inside a Cloudflare Pages build context")
        return
    if (os.environ.get("CF_PAGES") != "1"
            or os.environ.get("PICKSETGO_PROTECTED_PREVIEW") != "1"
            or os.environ.get("CF_PAGES_BRANCH") != PREVIEW_BRANCH
            or os.environ.get("CF_PAGES_COMMIT_SHA") != revision):
        raise ValueError("Cloudflare build refused: provider marker, protected preview flag, branch or exact commit missing")


def stage_public_tree(files):
    if OUTPUT.exists() or OUTPUT.is_symlink():
        # A matching clean repeat is idempotent. Never replace an unknown output tree.
        if OUTPUT.is_symlink() or not OUTPUT.is_dir():
            raise ValueError(f"Refusing to overwrite {OUTPUT}")
        existing = {}
        for path in OUTPUT.rglob("*"):
            if path.is_symlink() or not (path.is_file() or path.is_dir()):
                raise ValueError(f"Unexpected output member: {path.relative_to(OUTPUT)}")
            if path.is_file():
                existing[path.relative_to(OUTPUT).as_posix()] = path.read_bytes()
        if existing != files:
            raise ValueError(f"Output differs. Use a clean checkout or remove the previous generated {OUTPUT}")
        return
    with tempfile.TemporaryDirectory(dir=TOOL_DIR, prefix=".preview-") as temp:
        candidate = Path(temp) / "output"
        candidate.mkdir()
        for name, content in files.items():
            target = candidate / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(content)
        candidate.rename(OUTPUT)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--pages", action="store_true", help="Require protected Cloudflare Preview environment")
    mode.add_argument("--local", action="store_true", help="Stage locally outside Cloudflare Pages")
    args = parser.parse_args()
    revision = git("rev-parse", "--verify", "HEAD^{commit}").decode("ascii").strip()
    check_build_context(args.pages, revision)
    files = read_public_tree(revision, expected_files(revision))
    stage_public_tree(files)
    inventory = "".join(
        f"{hashlib.sha256(content).hexdigest()}  {name}\n" for name, content in sorted(files.items())
    )
    print(f"PickSetGo {revision}: {len(files)} files, {sum(map(len, files.values()))} bytes")
    print(f"Output: {OUTPUT.relative_to(ROOT)}; SHA-256 of sorted file checksum manifest: "
          f"{hashlib.sha256(inventory.encode('ascii')).hexdigest()}")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError, tarfile.TarError) as error:
        raise SystemExit(str(error))
