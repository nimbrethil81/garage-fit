# PickSetGo Cloudflare Pages builds

The public Cloudflare production project, protected Cloudflare preview project,
and existing GitHub Pages site are separate. This tool only prepares files; it
does not deploy them or add a service worker or data migration.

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

## Protected preview project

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

## Public production project (DEV3)

- Use a separate Pages Free project in the existing Cloudflare account,
  connected only to this repository. Its stable `pages.dev` root is public.
  Keep the protected project and GitHub Pages unchanged. If initial project
  creation forces a deployment, use a neutral placeholder only.
- Set the **Production branch** to `psg-mob7-production`. Repository root,
  framework preset None, build command
  `python3 _cloudflare/build_preview.py --production`, build output
  `_cloudflare/output`. Disable all preview branch builds for this project
  and leave build comments and deploy hooks off.
- Set `PICKSETGO_PUBLIC_PRODUCTION=1` in **Production** only. Do not set
  `PICKSETGO_PROTECTED_PREVIEW` in this project. Conversely, never set the
  public production flag in the protected project. Both modes reject the
  other flag, even if empty, and the exact source commit and branch must
  match. Do not override Cloudflare's built-in build variables.
- Enable automatic builds only for the dedicated production release branch.
  A normal main merge, PR, preview push or tag must not trigger production.
  The dedicated branch is an operational release gate: only the authorised
  release coordinator advances it, never normal contributors or CI.

### Release and recovery

1. Verify independent approval and all applicable green CI at the exact PR
   head. After the approved merge to main, verify the merged tree is identical
   to the reviewed tree. Record the full merged commit, and check that the
   current dedicated release branch still points to the expected baseline.
2. Deliberately advance only `psg-mob7-production` to that exact merged SHA
   (compare the old tip first; no unreviewed or forced branch changes).
   Check the provider build log for the correct branch, full SHA and
   allowlisted output inventory, then verify the immutable deployment and
   the stable public address. Record their exact deployment ID and SHA in
   the issue or PR. Confirm About and rendered CSS identify the loaded build,
   Generator/Coach open, Privacy and Support work, and omitted content
   returns real 404s. Use only synthetic data for backup checks.
3. Preserve a known-good **production app** deployment with its immutable
   deployment ID and SHA. An initial placeholder or a Preview deployment
   is not an app rollback target. For the first release, keep existing
   GitHub Pages available; establish and verify an app deployment before
   relying on Cloudflare rollback. A second controlled build lets the
   coordinator rehearse rollback without adding product changes.
4. If verification fails or a material defect emerges, stop new releases.
   In that project's Deployments list, use the action menu on the recorded
   earlier successful **Production** app deployment and choose **Rollback
   to this deployment**. Verify the stable URL shows the earlier build and
   confirm basic availability. Keep the failed deployment/evidence; the
   release-branch tip may still point to it and must not be blindly redeployed.
   Roll forward to a verified compatible production deployment using its
   recorded ID (or publish a separately verified corrective commit). If
   there is no Cloudflare app baseline yet, GitHub Pages is the fallback;
   do not redirect or remove it.

These actions do not transfer browser history, change repository visibility,
change native links or release the native iPhone app.
