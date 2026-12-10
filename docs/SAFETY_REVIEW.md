# Manual editorial safety evidence

Developer-only, synthetic evidence preparation; no app/UI or first-use impact.
This workflow does not certify safety, individual medical suitability, eliminate
negligence or grant public-launch clearance. No AI calls, uploads, review jobs,
notifications, content edits or issue creation occur automatically.

## Generate and replay

Use Node 22+ from the repository root, preferably a clean committed checkout:

```sh
node scripts/safety-review/export.js export /tmp/garagefit-review-baseline
node scripts/safety-review/export.js verify /tmp/garagefit-review-baseline
node scripts/safety-review/export.js export /tmp/garagefit-review-current --manifest current
node scripts/safety-review/export.js replay /tmp/garagefit-review-current /tmp/garagefit-review-current-replay
```

`--manifest` chooses `historical` (the default schema 1 baseline below), `current` or
`mixed-easy-slice` (both schema 2, below). `replay ORIGINAL NEW` verifies an archive, exports its
own inputs.json through the maintained path into a fresh directory and reports whether every case
is identical except provenance; any differing case IDs give a nonzero exit status.

Use a fresh directory outside the repository. Keep the entire directory private.
It contains inputs.json, packet.json, review.md, findings.json and checksums.json.
The manifest pins seed, configuration, stable case identity and synthetic clock.
Packet provenance records source SHA, dirty status, Node version and hashes of
loaded source/tooling; require identical hashes for replay (a dirty SHA alone is
insufficient). Preserve the corresponding commit and use the recorded Node version.

```sh
git checkout SOURCE_SHA
node scripts/safety-review/export.js export /tmp/garagefit-review-replay /tmp/garagefit-review-baseline/inputs.json
```

Compare packet.json and inputs.json byte for byte (or use `replay`). A dirty development packet must
be regenerated from its final clean commit before serving as a durable baseline.
Production workout IDs are clock-pinned; use case/session/occurrence IDs in findings,
not those workout IDs. Versions are preserved in resolved workout/policy records;
source hashes identify unversioned generator implementation. Inputs and packets use
schema 1 (historical) or 2 (current); findings and checksum documents stay schema 1.
`verify` accepts both, rejects other versions and requires the packet to carry exactly its
inputs. At most 64 cases and eight sessions per Coach sequence are allowed. Failed cases
produce nonzero export exit status, as does a schema 2 case whose `expectedOutcome`
differs; infeasible cases retain reasons and verified alternatives. Schema 2 outcomes are `generated`,
`infeasible` (the catalogue cannot meet the request), `search-limit` (the bounded search found no
plan; a different draw or a checked alternative may) and `failed` (an error that is not a
reviewed infeasibility). Inspect all of them: infeasibility is not a successful safety review.

The baseline has 18 family cases (six current families, baseline, demanding and
restricted standing/low-impact/small-space configurations), three legacy Generator
cases, two authored fixed workouts and three four-session Coach sequences. This
provides approximately 31 delivered plans with the current catalogue. Four expected
restricted-family infeasibilities are retained. Keep baseline cases when extending
coverage; rotate additional seeds/equipment/durations/constraints as explicitly
labelled additional manifests. Coverage is representative, not exhaustive: Tennis,
all fixed workouts, every protocol/load configuration and long-term progression are
not fully covered. Sampling frequency/reachability never establishes safety.

The schema 1 baseline is the stable historical control (fixed 300/Cindy and the earlier
Coach pins included); archives made with it replay unchanged.

### Current manifest (schema 2, #449)

`current` covers today's public entry points through their production seams:

- **Generator screen** (`generator-screen`): the shipped `generateWorkout` with first-use
  defaults; matched Easy/Normal/Hard at reviewed seeds 7 and 105 (bodyweight Mixed) and 1013
  (30-minute Strength with dumbbells and bench); short, long, Cardio, upper-body, explicit synthetic history and swap cases; Easy and
  Normal for a policy family. It records the request the screen actually sent, the Before you
  start notice it rendered (after each swap too) and any error copy shown.
  Two R2 cases use a named, reviewed restricted pool (`restrictedPool`, removed from the
  screen's catalogue for that case only): `no-standing-rampup` reaches the Easy `search-limit`
  path and chooses its first checked alternative (`chooseAlternative`), recording the offers
  shown, that the chosen plan is exactly the offered one and that no further generation ran;
  `no-rampup` shows that nothing incomplete is offered when no Ramp-up movement exists.
- **Direct generator** (`generator`): a restricted family request (true infeasibility, with its
  verified alternatives) and an unknown policy version (a negative control that must fail).
- **Standalone** (`standalone`): all six public starts (7-minute Bodyweight Circuit, Ab Blast,
  300-Rep Challenge, Low Impact at 20 and 10 minutes, Post Run Stretch, Desk Break) opened and
  started through the Workouts UI. It records the detail and notice shown and the sequence the
  player received: 300's generated targets with user-led rests, and Low Impact and Post Run
  sides and transitions. Nothing is performed.
- **Coach** (`coach-steps`): the current General Fitness v3, General Strength v2, Build Arms v1
  and Tennis Conditioning v11 from first use, with history, Easy today, Tennis readiness,
  rest/no-plan and no-kit infeasibility. Each step names its execution explicitly:
  `planned-only`, `missed`, `status-only` (completion with no quantities), `timed-actual` (an
  explicit elapsed time for timed Main work), `confirmed-load` and `unknown-load` (explicit reps,
  with or without load, for anchors only), `partial` (explicit count of completed occurrences
  plus a note, then exit) and `skipped` (explicit Main occurrence indexes recorded through the
  tracker's skip, the rest completed). A step records `evidenceKind` and, once executed,
  `occurrenceOutcomes`: each planned Main occurrence as the tracker holds it (completed, partial,
  skipped, or `unrecorded`, which means unknown and is never read as done or skipped); where the plan cannot carry the
  requested actual (no timed work, no anchor) it is reported as status-only with a note, never
  invented. Planned quantities are never copied into actuals.

Every resolved plan carries `plannedSchedule`, derived from its resolved timeline: each
occurrence's planned start, work, scheduled recovery and changeover after it. Timed work uses
its seconds; rep work uses the estimate the generator resolved (a step's own estimate, or the
exercise estimate scaled to the planned reps), and one estimate covers both sides of two-sided
rep work. Rests are scheduled recovery; ready, section, block and setup transitions and the
player's "Change over" phases are changeovers; an unknown phase kind stops the export. An EMOM
minute occupies its whole window, the remainder after the work being scheduled recovery, and an
AMRAP or density block occupies its cap. The schedule reports its difference from the shown
estimate (the 3 s ready countdown, plus the 3 s section transitions outside Athletic plans).

Synthetic timestamps follow `clockModel` (plan-derived, R3): each step starts at the manifest
clock plus its day offset; each record is stamped at the planned end of its work (a skip at its
planned start); a timed actual moves later records by its elapsed difference, and a skip by its
planned work, except inside an EMOM minute or an AMRAP block. Both keep their fixed window, as the
player does: an AMRAP block ends at its deadline however its work went, unless work runs past the
cap. A density block is not held to its cap (the player ends it once its fixed work is settled),
so a skip there still moves later records. The finish is stamped at the resulting duration. Schema 2 archives exported at
844f07e used the earlier clock model and will not replay identically; re-export them. Schema 1
is unaffected.
`mixed-easy-slice` keeps the 32 reviewed Mixed Easy seeds available whenever calibration changes:
each seed as the Generator now requests it (policy) and as an unmarked legacy request.

### Coach in the historical manifest

Coach uses the real controller, store, engine and tracker in fresh in-memory storage.
Each sequence starts a fresh programme and advances three days between sessions,
with completed, partial, missed and completed outcomes. Partial confirms one Main
occurrence; missed previews save no result. No measured load is invented. State
before/after, actual synthetic results and policy rationale accompany every session.
These are simulation assumptions, not real participant evidence. Generator/Coach
plans include the shipped Ramp-up timeline and tracker prescriptions. Fixed workouts
retain authored order, rep targets and termination semantics; AMRAP rounds remain
open-ended and no invented rest/timing is added. Null fixed timeline/plannedWork
means that player does not expose a generated tracker plan. Catalogue instructions
and available approved layered guidance are separate from proposed targets. Missing
guidance is explicit; teaching drafts are not approved guidance.

## Primary review and independent challenge

A human chooses when and which AI receives a private packet; no review has been run
by exporting it. Supply these instructions with the packet:

> Assess the actual resolved occurrences, canonical instructions and available
> approved guidance. Review exercise suitability for the stated constraints,
> technique/setup clarity, load/dose, sidedness, ordering and fatigue, rest/recovery,
> equipment and space assumptions, and multi-session Coach progression after
> completed, partial and missed sessions. Distinguish planned work from synthetic
> performed evidence. Cite case/session/occurrence IDs and exact fields. Do not
> infer missing guidance, medical suitability or population-wide safety. Identify
> missing evidence and contradictions. Group repeated findings with all affected
> occurrences. Propose mitigations without editing any code or app content.

Use findings.json as the report template. Every finding needs concrete evidence,
plausible harm, severity (critical/major/minor/materially-uncertain), confidence
(high/medium/low) separately, uncertainty, suggested mitigation and authoritative
references with title, URL, access date and applicable quotation/limits where
appropriate. Unsupported assertions stay uncertain. Record reviewer/model/version,
review date, prompt and packet hash in the report alongside findings.

For every critical, major or materially uncertain finding, a human commissions an
independently framed challenge, preferably from another model. First provide the
same case and rubric without the primary conclusion and request independent
analysis; then ask it to test the proposed finding, alternatives, counter-evidence
and reference applicability. Record both stages, reviewer identity, disagreements
and outcome (supported/refuted/unresolved). Same-model challenge is a disclosed
limitation, not evidence of independent consensus. Do not discard disputed findings
or downgrade uncertainty merely because models agree.

A human explicitly accepts/rejects/defers each finding with rationale and date;
blank/deferred entries remain unresolved. Seek qualified professional judgement
where evidence or individual suitability requires it. Escalate critical/major and
materially uncertain findings to the human release owner. They remain unresolved
release considerations until that owner records disposition; this tool neither
blocks nor approves deployment. Acceptance of findings, remediation, issue creation,
content publication and launch decisions need separate authorisation. AI must never
auto-edit, auto-open issues or independently certify safety.

## Manual cadence and archives

A human may initiate a baseline review before launch, a change-triggered review
following material catalogue/guidance/generator/protocol/Coach changes, and a
quarterly review of baseline plus rotated risks. This is a procedure only: no
scheduler or notification is installed. Retain prior packets and compare findings
by stable case identity, with changed SHAs/inputs clearly distinguished.

Validate locally first. After editing findings, regenerate checksums for all four
expected files with standard SHA-256 tooling and validate again; preserve original
unreviewed packets separately. Package the complete directory in ZIP or tar and
record an external SHA-256 for the archive itself. Preferred manually selected
archive destination: Dropbox `/Apps/GarageFit/Safety Reviews/`, with date/SHA folder.
Do not include real users, identifiable health details or browser storage exports.
No upload is part of this script or required to use it.

After manual upload, download to a NEW directory, compare the archive SHA-256,
extract, then run `verify` against the downloaded directory. Record provider/path,
archive hash, upload/retrieval times and verification result in a local archive log.
A successful upload response alone is **uploaded-unverified**, never verified.
Use statuses local-verified, upload-failed, uploaded-unverified, retrieved-verified.
Retain local files on any failure. With explicit owner authority for a Drive archive,
use the same upload and readback checks at the approved location. Record the actual
location. Routine mirroring and synchronisation are unnecessary. Hashes detect accidental
corruption, not authenticity against a malicious replacement of files and manifest.
