# Protected PickSetGo Cloudflare Pages preview

GitHub Pages remains production. This tool only prepares files, does not enable
deployments, and adds no service worker or data migration.

From a clean checkout at the intended commit:

```sh
python3 _cloudflare/build_preview.py --local
python3 _cloudflare/test_preview.py
```

The build reads the exact committed `public-files.txt` tree, stages it into
`_cloudflare/output`, and prints the commit, count, size and file-inventory
checksum. The only generated public file is a generic `404.html`; it disables
Cloudflare Pages' single-page app fallback. GitHub Pages does not publish this
underscore-prefixed tooling directory. If a runtime dependency changes, update
the explicit list. Use a fresh checkout or remove only the old generated
`_cloudflare/output` before building a different commit.

## Pages project settings

- Free Pages, no custom domain. Use the GitHub integration with access limited to
  this repository; do not replace existing integrations. Leave the repo public.
- Repository root, no framework preset. Build command: `python3 _cloudflare/build_preview.py --pages`.
  Build output directory: `_cloudflare/output`. No added dependencies.
- Keep automatic production deploys off; only the non-production
  `psg-mob7-dev2-preview` branch may build. Keep ad-hoc production deploys and
  deploy hooks out of this workflow.
- Use an initial harmless placeholder or a failed build if creation forces a
  deployment. Before building real app assets, verify that the exact project
  root and wildcard preview hostnames require Cloudflare Access for the owner
  (and any expressly approved reviewer). The Pages preview toggle does not
  protect the exact project root.
- Only after that gate is verified, set `PICKSETGO_PROTECTED_PREVIEW=1` in the
  **Preview** environment; never in Production. The build also checks the
  official Pages provider marker, branch and commit values. The dashboard command
  must use `--pages`, which refuses to build even if those markers are all missing.
  The explicit `--local` mode refuses a recognised Cloudflare Pages environment.
  These build checks are not access control and do not make an unprotected project safe.
- Verify again on the new immutable deployment URL and branch alias, including
  signed-out direct asset requests, signed-in build ID and actual 404 for
  excluded paths. The root will not serve the app in this phase.

A Pages preview is a separate origin: use a clean browser profile and synthetic
data only. Do not import a personal backup to a preview. Preview deployment,
native build/release and GitHub Pages production are independent.
