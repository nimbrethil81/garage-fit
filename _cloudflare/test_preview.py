"""Test local preview staging and static serving without a hosting account."""
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from html.parser import HTMLParser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import subprocess
import sys
from threading import Thread
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import urlopen

sys.dont_write_bytecode = True

from build_preview import MANIFEST, OUTPUT, PAGE_MARKERS, PREVIEW_BRANCH, ROOT, TEMPLATES, git

# Independently compare the production-equivalent local renderer.
sys.path.insert(0, str(ROOT / "scripts"))
from preview_server import render_revision


class RuntimeLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.paths = set()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag in {"script", "img"}:
            url = attrs.get("src", "")
        elif tag == "link":
            url = attrs.get("href", "")
        elif tag == "a" and attrs.get("href") == "privacy/":
            url = "privacy/index.html"
        else:
            return
        parts = urlsplit(url)
        if not parts.scheme and not parts.netloc and parts.path:
            assert not parts.path.startswith("/"), f"Expected relative runtime path: {url}"
            self.paths.add(parts.path)


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def run_build(env, *args):
    return subprocess.run([sys.executable, "_cloudflare/build_preview.py", *args],
                          cwd=ROOT, env=env, capture_output=True, text=True)


def assert_same_path(url, target):
    with urlopen(url, timeout=3) as served:
        assert served.status == 200 and served.read() == (OUTPUT / target).read_bytes(), url


def assert_404(url):
    try:
        with urlopen(url, timeout=3) as response:
            raise AssertionError(f"Expected 404, got {response.status}: {url}")
    except HTTPError as error:
        assert error.code == 404, url
        assert b"aboutBuild" not in error.read(), url


def main():
    rev = git("rev-parse", "HEAD").decode().strip()
    local_env = {name: value for name, value in os.environ.items() if name not in PAGE_MARKERS}
    host = local_env | {"CF_PAGES": "1", "CF_PAGES_BRANCH": PREVIEW_BRANCH,
                        "CF_PAGES_COMMIT_SHA": rev, "PICKSETGO_PROTECTED_PREVIEW": "1"}
    no_mode = run_build(local_env)
    assert no_mode.returncode != 0 and "required" in no_mode.stderr, no_mode
    local_in_pages = run_build({"CF_PAGES_URL": "setup.pages.dev"} | local_env, "--local")
    assert local_in_pages.returncode != 0 and "Local build refused" in local_in_pages.stderr, local_in_pages
    missing_marker = {name: value for name, value in host.items() if name != "CF_PAGES"}
    for invalid in (local_env, missing_marker, host | {"CF_PAGES": "0"},
                    host | {"PICKSETGO_PROTECTED_PREVIEW": ""},
                    host | {"CF_PAGES_BRANCH": "main"}, host | {"CF_PAGES_COMMIT_SHA": "0" * 40}):
        result = run_build(invalid, "--pages")
        assert result.returncode != 0 and "Cloudflare build refused" in result.stderr, result
    first = run_build(local_env, "--local")
    assert first.returncode == 0, first.stderr
    repeat = run_build(host, "--pages")
    assert repeat.returncode == 0, repeat.stderr
    assert repeat.stdout == first.stdout
    print(first.stdout, end="")

    inventory = {line for line in git("show", f"{rev}:{MANIFEST}").decode().splitlines()
                 if line and not line.startswith("#")}
    staged = {path.relative_to(OUTPUT).as_posix() for path in OUTPUT.rglob("*") if path.is_file()}
    assert staged == inventory | {"404.html"}
    assert not (OUTPUT / "404.html").read_text().count("aboutBuild")
    for name in inventory:
        expected = git("show", f"{rev}:{name}")
        if name in TEMPLATES:
            expected = render_revision(expected.decode(), rev).encode()
        assert (OUTPUT / name).read_bytes() == expected, name

    dependencies = RuntimeLinks()
    dependencies.feed((OUTPUT / "index.html").read_text())
    manifest = json.loads((OUTPUT / "manifest.webmanifest").read_text())
    assert manifest["id"] == manifest["start_url"] == manifest["scope"] == "./"
    assert manifest["display"] == "standalone"
    dependencies.paths.update(icon["src"] for icon in manifest["icons"])
    artwork = json.loads(git("show", f"{rev}:docs/exercise-artwork/manifest.json"))
    dependencies.paths.update(entry["webp"]["path"] for entry in artwork.values())
    assert dependencies.paths <= inventory, dependencies.paths - inventory

    with ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(OUTPUT))) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        origin = f"http://127.0.0.1:{server.server_port}"
        try:
            assert_same_path(f"{origin}/", "index.html")
            assert_same_path(f"{origin}/privacy/", "privacy/index.html")
            forbidden = ("AGENTS.md", "docs/COACH_ENGINE.md", "data/EXERCISE_METADATA.md",
                         "_cloudflare/build_preview.py", "_native/assemble-native.py",
                         "tests/generator.test.js", "scripts/preview_server.py",
                         ".git/config", "service-worker.js", "some-missing-page")
            with ThreadPoolExecutor(max_workers=4) as pool:
                list(pool.map(lambda target: assert_404(f"{origin}/{target}"), forbidden))
                list(pool.map(lambda target: assert_same_path(f"{origin}/{target}", target),
                              sorted(dependencies.paths)))
        finally:
            server.shutdown()
            thread.join()
    print("Pass: exact-file parity, runtime dependencies, reproducibility, negative build gate and static 404s")


if __name__ == "__main__":
    main()
