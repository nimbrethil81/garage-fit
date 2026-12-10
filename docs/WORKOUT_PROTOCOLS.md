# Main block protocol contracts

Playable and automatically selected protocols: `rounds`, `paired_sets`, `timed_intervals`, `emom`, `ladder`, `pyramid`, `complex`, `density`, `amrap`.
See `tests/protocol-contracts.test.js`, `tests/main-blocks.test.js` and the shared step-trace
fixtures in `tests/helpers/protocol-fixtures.js`.

## 1. One vocabulary, three copies

| Where | What | Role |
| --- | --- | --- |
| `GarageFitGenerator.PROTOCOL_SHAPES` | `repeatKey`, `stepKey`, `conditionFields` | accepted domain protocols (`MAIN_PROTOCOLS` is its keys) |
| `GarageFitCoachModel.MAIN_PROTOCOLS` | names | valid in Session Prescriptions (anchors, protocol constraints) |
| `GarageFitTrainingHistory.PROTOCOL_CONDITION_FIELDS` | condition fields | which conditions must match for comparable evidence |

The modules stay independent, and the contract test fails if the copies drift.
`GarageFitGenerator.GENERATED_PROTOCOLS` is separate generator policy: the protocols generation
may choose by itself, in weighted-pick order. A protocol can be accepted and playable before
it is auto-selected. Adding it to `GENERATED_PROTOCOLS` changes selection: update the #53
characterisation fixture only with before/after evidence, and run the reachability audit.

## 2. Block prescription describes structure

`block.prescription` holds one repeat structure (`repeatKey`: `rounds` / `sets` / `cycles` / `minutes` / `repSteps` / `steps` / `sequences` / `repeats` / `capSeconds`) plus the
protocol's condition fields, and nothing else. `blockRepeatCount(block)` reads the repeat key
(the array length for a ladder or pyramid; one planned pass for an AMRAP, whose repeat structure is its cap).
`protocolConditions(block)` is the prescription without the repeat count. It is shared by every
occurrence of the block and is frozen on player phases.

## 3. One resolved plan

`resolveBlockSteps(block)` is the only executable plan of a block:

- Exercise steps carry `exerciseIndex` and their position in `stepKey` (`round` / `set` / `cycle` / `minute`).
  Ladders use `ladderStep`, pyramids `pyramidStep`, complexes `complexSequence`, density `densityRound`, AMRAP `amrapSequence`. Timed interval steps also carry `timed: true` and `seconds`.
- Rest steps have positive `seconds` and sit only between exercise steps, with
  `nextExerciseIndex` naming the next step's exercise. There is no leading, trailing or
  zero-second rest.
- `estimateBlockDuration(block)` equals the steps' time. For sequential protocols, an exercise
  step lasts its `seconds` when timed, otherwise the exercise's `estimatedSeconds`; rest steps
  add their `seconds`. EMOM reserves entire minute windows; density and AMRAP reserve their complete time cap.

The player (`appendBlockTimeline` in `index.html`) builds every Main phase from these steps, with
one phase per side for per-side exercises. The Session Tracker reads planned occurrences only
from those phases (`plannedWorkFromTimeline`). Presentation and evidence therefore share one plan.
Occurrence ids come from section, block, step position, exercise index and side
(`occurrenceIdFor`). A new protocol's steps must use one of the encoded positions, or extend
`occurrenceIdFor` without changing existing ids.

Occurrence-specific targets (for example a ladder's reps per step) belong on the resolved step,
copied immutably onto its phase and its planned occurrence. EMOM defines that contract below;
the player retains these fields rather than substituting catalogue targets.

### Shared occurrence targets

Explicit blocks may add `block.occurrenceTargets`: a dense array in resolved **exercise-step**
order, before splitting per-side work. It has exactly one entry per step, at most 256 entries.
`null` retains that step's default. An override is
`{plannedPrescription: {type, value}, plannedLoad?: {suggestedLoad, loadUnit, loadInterpretation}}`.
This closed contract supplies planned guidance only. Family composers use it for
reviewed doses.

`resolveOccurrenceTarget` and `validateOccurrenceTargets` validate this plain JSON contract.
Types match the exercise, including `unilateral-` for per-side work. Interval overrides use
`timed` and cannot exceed the block work interval. Values are positive (whole reps): at most
100 reps or 300 seconds per side, with at most 600 estimated work seconds per step.
Rep estimates scale the published estimate by target/default reps, rounding up separately
for each side. Timed estimates count every side. Optional numeric guidance is positive and
at most 1000, with `kg`/`lb` and `per-item`/`total`; it is never copied to actual load.
An alternative `plannedLoad: {relativeLoad: 'lighter' | 'medium' | 'heavier'}` contains
no numerical fields and is permitted only for suitable standing TRX strength work.
EMOM additionally retains its eligibility, 40-second estimate and original target ceilings.

Resolved steps carry frozen `plannedPrescription`, optional frozen `plannedLoad`, and
`estimatedSeconds`. Every step in an overridden block carries `variableTarget: true`, including
default entries. EMOM's existing `target` remains an alias for its resolved prescription.
The player, preview, voice, next hints and Tracker read the resolved target. Rests and minute
boundaries retain their existing semantics; occurrence IDs do not depend on targets.
Invalid overrides resolve to no steps, estimate zero, and fail normalisation. Normalisation
owns a copy of the input overrides and recomputes their estimates rather than trusting caches.

Explicit workout-family blocks may authorise reviewed contextual modes and doses through
the [shared family membership contract](WORKOUT_FAMILIES.md#family-scoped-exercise-membership-and-prescriptions).
The same occurrence targets and protocol validators apply; canonical exercise metadata
and ordinary no-family target resolution are unchanged.

Coach anchor blocks reject occurrence overrides. Variable-target phases cannot link to an
anchor or open the anchor actuals UI. Their timed evidence is capped to the planned occurrence,
and rep Done records completion without inventing measurements. Training History retains their
targets as context and treats variable-target evidence as incomparable, even when two individual
targets match: the surrounding variable dose does not establish comparable fatigue/recovery.
Legacy rounds anchor comparisons are unchanged. Draft/Result schema version 1 stores the optional
fields inside the existing JSON prescription; no migration is needed.

### Shared occurrence recovery and whole-session allocation

Explicit `rounds`, `paired_sets` and `timed_intervals` blocks may set
`occurrenceRecoverySeconds`: a dense array with **one entry per gap between resolved exercise
steps**, before per-side expansion (exercise-step count minus one; at most 256 exercise steps).
Each entry is `null` to retain the existing rest/changeover or a finite 0–300 seconds of recovery.
Zero removes that gap; positive recovery replaces the existing gap rather than adding another.
There is no leading/trailing recovery, and recovery follows both sides of unilateral work.
Overrides use the existing rest/round-rest/set-rest phases, spoken cues, Pause, Previous and
skip-rest controls. They never create work occurrences. Malformed plans fail validation,
resolution, estimates and normalisation. Other protocols and Coach anchors reject the field;
EMOM's minute recovery remains owned by its existing contract (#167).

Normalisation copies the array and recomputes block/Main/session estimates. Setup planning
reads the resolved gap: a rings change replaces that recovery with the greater of recovery
and the existing setup allowance, once. Both timeline builders consume this same setup plan.
Preview summarises the recovery range instead of advertising a uniform default. Frozen
`protocolConditions.occurrenceRecoverySeconds` stores the plan inside the existing Draft/Result
JSON prescription. Old records remain valid; differing or malformed recovery conditions cannot
establish comparable evidence. Preserve occurrence IDs and record versions.

Whole-session family plans can own preparation and finish within blocks, leaving
generic sections empty. Empty sections have no completion transition. Ready's
three seconds stay outside the estimate, as do the existing transitions between
nonempty generic sections. Count work, gap recovery, block transitions and setup
increments once. Structural `main` stays in occurrence IDs even when the family
supplies a [derived training section](WORKOUT_FAMILIES.md#training-purpose-sections-of-specialist-families-242).

### Repetition ladders

A `ladder` block has one or two distinct rep-based exercises in execution order and
`prescription: {repSteps: [2,4,6,8], exerciseRestSeconds: 15, stepRestSeconds: 45}`.
Steps are strictly ascending or descending, two to five entries, at most 12 reps per
step and 36 total reps per exercise. Each target stays within the catalogue dose;
scaled total work is at most 120 seconds per exercise. Exercise rest is 0–60 seconds,
step recovery 15–90 seconds, with no final rest. There are no load changes or generic
occurrence overrides on ladders: those could contradict the monotonic plan.

`validateLadderBlock(block, catalogue?)` enforces these bounds in validation,
normalisation, resolution and swaps. Eligibility reuses rounds compatibility,
easy/moderate technique, low/medium impact and bilateral/alternating/no-side reps.
Per-side work, anchors, barbells, kettlebells, Heavy loads and dumbbell movements
with strength 4–5 are excluded in this initial policy. No catalogue fields change.

Each exercise at each step resolves a frozen `plannedPrescription`, scaled
`estimatedSeconds`, `variableTarget: true` and one-based `ladderStep`. Existing
occurrence IDs stay unchanged; ladder IDs add `lN`. The shared preview shows the
rep sequence; the player shows “Ladder · Step X of Y”, exact reps, next reps and
normal recovery, pause, Previous and completion controls. Done confirms completion
without inventing actual reps/load. Previous/redo replaces the same keyed outcome.
Training History keeps ladder evidence incomparable, including saved records without
the variable-target flag. Required and preferred anchor targets cannot become ladders.

Automatic routing gives ladders a small Strength/Balanced/Cardio weight, selects two
eligible exercises, fits a bounded ascending/descending plan within its share, and
allows at most one per Main. Existing variety, equipment and dominance scoring still
apply. Coach may use them only as optional work within protocol/avoid/time constraints;
production required anchors retain their released rounds-only definitions.

### Rep and intensity pyramids

`pyramid` uses one stable rep-based strength exercise and
`prescription: {steps: [{reps:4},{reps:8},{reps:4}], stepRestSeconds:60}`.
Three or five steps rise then fall around one rep peak. Optional `relativeLoad`
on **every** step instead permits an inverse rep valley/resistance peak (8/4/8,
lighter/heavier/lighter), or a three-step reverse pyramid (4/6/8,
heavier/medium/lighter). Monotonic reps alone remain ladders. No numerical loads,
mixed/missing cues, occurrence overrides or anchor metadata are accepted.

`validatePyramidBlock` checks the copied exercise and, when supplied, its canonical
metadata. Existing rounds compatibility, easy/moderate technique, low/medium impact,
strength ≥3, cardio ≤3 and unambiguous bilateral/alternating/no-side reps are required.
Heavy loads, barbells, kettlebells, hanging and per-side work are excluded. Steps have
2–12 reps, never exceed the catalogue dose, and total at most 40 reps / 180 work seconds.
Recovery is 60–120 seconds for fixed-load rep pyramids and 90–120 for intensity work;
fitting chooses sufficient recovery within these bounds and never compresses it.
There is no final rest. Invalid plans resolve to no steps and cannot be normalised.

There is no weight inventory. Fixed-load rep pyramids work with one comfortable load.
Relative cues are restricted to standing TRX strength work (strength ≥4, cardio ≤2),
where stance can adjust resistance without assuming extra weights or bands. Preview
and player mark these cues **Planned** and say to adjust stance only if comfortable.
Automatic selection otherwise uses rep pyramids or another protocol; free-weight
intensity changes are deferred until availability can be established.

Resolved steps share frozen occurrence targets, scaled estimates and optional
qualitative `plannedLoad`, with `variableTarget:true` and `pyramidStep`. New occurrence
IDs add `pN`; old IDs and saved records remain unchanged. Preview, speech, next hints,
normal rest/pause/Previous/Skip and Tracker use that same plan. Done records completion;
actual reps, numerical loads and resistance setups remain unknown unless confirmed.
Redo replaces the same outcome and duplicate immutable Session Results add no credit.
Pyramid history remains incomparable, including records missing the variable-target
flag; it cannot become straight-set progression evidence.

Automatic Strength/Balanced supporting work has a small weight, a 150–720-second
share and at most one pyramid per Main. Explicit rep-volume bounds replace the
generic five-full-set loop penalty; ordinary variety, fatigue, equipment and duration
rules still apply. Coach protocol/avoid/time constraints apply to optional work only.
Required and preferred target blocks cannot become pyramids, and production anchors
and progression policies are unchanged. No new controls, catalogue flags or schema
versions are introduced. `tests/pyramid.test.js` covers the domain and shared player.

### Exercise complexes

A `complex` block has two or three distinct movements in execution order and
`prescription: {sequences: 3, targets: [{type:'reps',value:8}, …], changeoverSeconds: 10, sequenceRestSeconds: 75}`.
One sequence plays every movement in order; recovery follows each sequence except the last.
There is no composite catalogue entry and no generic occurrence override: each movement keeps
its own target, aligned with `exercises`, matching the catalogue mode and never above its dose.

`validateComplexBlock(block, catalogue?)` is shared by validation, normalisation, resolution,
estimation and swaps. Bounds: 2–4 sequences; reps 3–8, timed 15–30 seconds; changeover
0–15 seconds; recovery 60–120 seconds; at most 90 work seconds per sequence and 240 in total.
Movements need existing rounds compatibility, easy/moderate technique, low/medium impact,
bilateral/alternating/no-side work and a standing, floor or supported position. Per-side,
hanging, barbell, Heavy-load and anchor work is excluded. Continuity uses only existing
descriptors (`complexSequenceIssues`): identical equipment requirements (one setup), body
position and `load`; no shared pattern or capped family; at most one medium-impact or
cardio ≥4 movement, two moderate-technique movements and two of one `bodyFocus`.

Each movement in each sequence resolves a frozen occurrence with `complexSequence`,
`plannedPrescription`, scaled `estimatedSeconds` and `variableTarget: true`. Rep movements
need Done (`completion: 'explicit'`); timed movements keep the measured timer and `seconds`.
`complex-change` steps sit between movements, `complex-rest` between sequences; neither ends
the block. New occurrence IDs add `qN`; existing IDs and saved records are unchanged.
Preview shows each movement's target once; the player labels
“Complex · Sequence N of M · Movement X of Y”, the changeover and “Sequence N complete”.
Done records completion without reps or load; Skip, Previous/redo, early exit and duplicate
results follow the shared tracker rules. Training History keeps complex evidence incomparable,
including records without the variable-target flag.

Automatic routing gives complexes a small weight in every style, only after an established
first block (so mostly in longer, multi-block sessions), for a 240–720-second share, once per
Main, and only when a compatible pair exists. Selection adds movements that keep continuity,
never reuses a Main exercise and never starts with the major pattern the previous block ended
on; empty/incompatible pools fall back to traditional blocks. Fitting picks the fullest bounded
plan within the share without compressing recovery. Swaps accept only a replacement that keeps
the whole complex valid; it takes its own default target and the structure is unchanged.
Coach may use complexes only as optional work within protocol/avoid/time constraints; required
and preferred anchors cannot become complexes and production programmes are unchanged.
`tests/complex.test.js` covers the domain, player, tracker, Coach and routing.

### EMOM domain contract

An explicit block uses `protocol: 'emom'`, an ordered `exercises` rotation (one to three
distinct eligible exercises), and `prescription: {minutes, slotSeconds: 60, targets}`.
`minutes` is an integer from 1 to 12, at least the rotation length. `targets` aligns with
the rotation; each entry is `{type: 'reps' | 'timed', value}`. No other prescription fields
are accepted. Targets must match the canonical mode, be positive (whole reps), not exceed
the catalogue dose, and estimate at most 40 seconds, leaving at least 20 seconds of room.
Eligibility requires existing `timed_intervals` compatibility, easy/moderate difficulty,
low/medium impact, and unambiguous bilateral/alternating/no-side work. Heavy free-weight
work, barbells, per-side work and Coach anchors are excluded. No catalogue flags are added.

`validateEmomBlock(block, catalogue?)` is shared by Main validation, normalisation, estimation
and resolution. Main validation checks the canonical catalogue as well as the copied block.
Invalid blocks resolve to no steps, estimate zero, and cannot be normalised. Valid estimates
are exactly `minutes * 60`; Main adds the usual external transition between blocks.

Each frozen resolved exercise step has a one-based `minute`, zero-based `slotIndex`,
`startsAtSeconds`, `endsAtSeconds`, frozen `target`, and `completion: 'explicit'`.
Minute N uses rotation index `(N - 1) % exercises.length`. Timed steps also expose `timed`
and target `seconds`; these are work targets within the window. Recovery lasts from the
actual finish to the boundary: no fixed rest step, carry-over work or completed outcome is
invented. The tracker encodes both minute and slot in new occurrence IDs, reads the resolved
target rather than the catalogue dose, and caps timed recording at that planned target.
Passing a boundary alone earns no performed work. Existing occurrence IDs are unchanged.

`buildEmomBlock({catalogue, equipment, availableSeconds, blocks?, sessionPrescription?, random?})`
constructs one bounded candidate using the existing exercise selector. `availableSeconds`
is the total Main budget; preceding `blocks` and their external transition are subtracted.
Without an injected random source it is deterministic. Empty/ineligible pools or insufficient
time return `null`; a single exercise may rotate. With a Session Prescription, current Coach
preflight must be feasible, required blocks are reserved first, hard protocol/avoid/time
constraints apply, and anchors cannot become EMOM work. A supplied prefix must preserve the
reserved required blocks. Automatic composition uses the same exercise selector, eligibility
and target contract through `buildMainBlock` and `chooseClosestPrescription`.

The existing player uses one schedule origin on monotonic active workout time (`performance.now`,
with a Date fallback). Pause excludes time; **Next / Rest** confirms rep completion or settles measured timed work and shows
recovery. EMOM hides the separate Skip work control. Settled recovery offers **Next**, with the immediate next item's name (or **Finish workout** at genuine completion). An early
rest skip starts the next prescribed minute immediately with a fresh 60-second window, rebasing
the schedule origin for subsequent minutes only. It does not record another outcome, change
elapsed time, alter targets/order/minute count, or invent a minute after the last one: the final
rest skip enters the actual next timeline phase/block or finishes. Without a rest skip, automatic
boundaries retain their established 60-second beat; late actions use normal catch-up.
Reps require explicit Next confirmation, otherwise they remain skipped/unknown; no partial-rep or load values are
invented. Timed targets record only measured work before target/window end, then show recovery.
Delayed callbacks skip unentered windows and join the live minute without backfilling timed
credit. A hidden page never starts new exercise work; returning observes the live window.

Previous is disabled during EMOM; expired EMOM occurrences cannot be replayed by Previous.
Direct revisits rejoin the current schedule and preserve settled outcomes. Navigation away
stops timers; a back-forward-cache restoration stays paused for an explicit Resume. Coach
reload recovery consults only durable outcomes. Standalone early exits retain the existing
ephemeral policy. Pending saves capture evidence at the action, cannot rebase the schedule,
and cannot advance a different workout after navigation; failures offer Retry save before rest
can be skipped. Advancement is blocked while paused/saving. A 350 ms input guard at work/rest
and minute/phase handoffs prevents rapid duplicate taps from acting on the button's new meaning;
timer and visibility catch-up still run during that guard.

The same ring shows seconds remaining in the minute; targets remain visible beside work/rest
status. Minute starts and actual work completion have distinct cues, with no backlog of stale
completion cues. Previews show EMOM targets. Swaps preserve the exact target type/value, rotation
position and minute windows; the replacement must pass canonical eligibility and target validation.
Without a safe alternative the plan stays intact.

EMOM history remains explicitly incomparable: actual rep pacing/recovery conditions are not
recorded. `tests/emom.test.js` covers the domain; `tests/emom-player.test.js` adds fake-clock,
tracker, recovery and UI coverage. `blockFixtures(catalogue, {emom:true})` includes the EMOM
playback fixture; the saved-v2 characterisation retains its original three blocks.

### Automatic routing

The existing duration-dependent block count and quality rules apply. EMOM has a modest focus-based
weight, needs at least two eligible exercises and a 3–12 minute share, rotates at most three
exercises, and caps exposure at four minutes per exercise. Consecutive EMOM blocks are excluded;
there is no novelty quota or new control. Rounds, supersets and intervals remain common. Quality
and equipment scores count each exercise's actual rotation exposures, not every minute as a round.
Required/preferred Coach target blocks are reserved unchanged first, including recovery; EMOM
supplies optional work only within protocol, avoid and time constraints. Production programme
anchors remain rounds. Hard EMOM-only optional prescriptions still need a practical pool/budget.

The existing within-session protocol-variety credit also ranks Coach attempts. A small 0.5 weight
penalty for recently performed protocols uses at most four existing Session Results, joining
performed Main occurrences to their planned protocols. Skipped/planned-only work is excluded.
Standalone reads use the store's metadata-filtered `{source: 'generator', limit: 4}` query on load
and after successful completion, cached only in memory; while unavailable/loading recency is neutral.
Coach reuses its loaded results. `gf_generator_history` remains exercise IDs only; there is no
additional persistent pattern history. Neither recency nor variety revives an ineligible protocol.
`tests/automatic-patterns.test.js` covers the seeded routing matrix.

### Presentation names

`paired_sets` is shown to users as a **Superset**: exercises A then B each set, a changeover
(`betweenExercisesSeconds`) between them, and rest (`betweenSetsSeconds`) only after each
completed pair. `GarageFitWorkoutPreview.protocolLabel` and `supersetMarker` supply the preview
copy; the player labels each step `Superset · Set N of M · A/B`. Naming never changes the stored
protocol id, prescription or occurrence ids.

### Fixed-work density

A `density` block prescribes exactly two rep-based exercises for two or three fixed rounds:
`{repeats:3, targets:[{type:'reps',value:8},{type:'reps',value:8}], timeCapSeconds:300,
exerciseRestSeconds:15, roundRestSeconds:45}`. Every target resolves to an immutable explicit
occurrence (`densityRound`, ID `main:bN:dN:eN`), with `variableTarget:true`. No per-side, timed,
hard-technique, high-impact, hanging, Heavy or loaded free-weight strength work is eligible.
Eligibility reuses existing rep and clock properties; the pair keeps one setup, position and
comfortable load with distinct patterns. No new catalogue fields or occurrence overrides apply.
Targets are 4–8 reps within the catalogue dose, at most 180 estimated work seconds total.
Caps are 180–420 seconds and must fit every recovery plus 150% of estimated work time.
The duration estimate reserves the cap, including that pacing allowance, rather than summing work.

Automatic routing occasionally offers one density block in sessions of 15 minutes or longer, after an established block in Balanced
or Cardio, for non-Easy supporting/conditioning work with a suitable pool and 3–7 minute share.
Unsuitable plans retain established formats. Coach reserves anchors first and permits density
only as optional work; production anchors and their progression policies remain rounds-only.
Swaps preserve fixed targets, recovery and cap and revalidate the entire pair and budget.

The shared player shows cap time and remaining fixed work. Done explicitly confirms one target;
it never invents measured reps or load. Recovery cannot be fast-forwarded. One monotonic active
clock includes work, rest and navigation, excludes pause, and never rewinds through Previous.
Revisiting confirmed work preserves its one outcome. The block stops when all targets are
confirmed or at the cap; skipped targets cannot turn a visited final exercise into completion.
The summary distinguishes target completion, expiry and an incomplete block, with Continue
requiring no data entry. At expiry only the entered unfinished target may optionally receive
explicit partial reps (1 to target minus one); blank/unseen work earns nothing. Cap expiry and
late Done never auto-complete rep work. Failed checkpoints retain the action for Retry save,
without extending the cap, and navigation cannot advance a different run. Coach early exit and
reload retain only durable outcomes. Standalone early exits remain ephemeral; completed runs
retain the fixed plan and actual completed/partial work. Density remains incomparable in
Training History even when individual reps are confirmed, including against rounds anchors.
Fixed Cindy/AMRAP and timed intervals keep their separate termination and evidence rules.

### Generated AMRAP

An `amrap` block repeats two or three distinct rep-based movements in order until a whole-minute
cap: `{capSeconds:300, targets:[{type:'reps',value:8}, …]}`. Caps are 180–480 seconds in 60-second
steps; targets align with `exercises`, are 4–8 reps and never exceed the catalogue dose. One round is
at most 90 estimated work seconds, so the sequence genuinely repeats within the cap. There are no
rest steps: the user recovers as needed. Eligibility reuses density's rep/clock rules plus the complex
continuity rules (one setup, body position and load, distinct patterns, bounded fatigue); per-side,
timed, hard, high-impact, hanging, barbell, Heavy, anchor and occurrence-override work is excluded.
No catalogue fields are added. `validateAmrapBlock` is shared by validation, normalisation,
resolution, estimation and swaps; invalid blocks resolve to no steps, estimate zero and fail
normalisation. The estimate is exactly `capSeconds`, never a hypothetical round count.

Resolution plans **one prescribed pass**: one frozen explicit occurrence per movement with
`amrapSequence: 1`, its `plannedPrescription`, scaled `estimatedSeconds` and `variableTarget: true`
(ID `main:bN:a1:eN`). Repeating the sequence is playback only, so timelines and
`plannedWorkFromTimeline` stay finite: there are no planned rounds, phantom occurrences or duplicate
IDs. The shared player keeps one monotonic block deadline on active workout time (pause excluded) for
every round and shows the cap ring (`AMRAP`, then `TIME UP`), the current exercise, target and
round. **Next** confirms the current movement and moves to the next one, looping to the first after
the last; **Skip work** records a skip. A movement's outcome is written once: a later round may turn
a skip into a confirmed completion, but never downgrades or duplicates confirmed work, and no reps or
load are inferred. At zero the player announces time up, starts no further exercise or round, and
lets the active exercise be finished or skipped; the block then ends with exactly one transition.
Unstarted movements stay unrecorded. Previous is limited to the current round before expiry and
records nothing; ended blocks cannot be reopened. Saves freeze the action and offer **Retry save**
after a failed Coach checkpoint; a shared 350 ms guard stops double taps acting on the next movement;
pagehide pauses for an explicit Resume. Coach early exit and reload keep only durable outcomes;
standalone exits stay ephemeral. No score, round count or rep result is captured or stored.

Automatic routing gives AMRAP a small weight (1, plus the shared variety credit) only for Balanced
or Cardio conditioning/finisher shares of 180–480 seconds, once per Main, and only when a compatible
pair exists; fitting floors the share to whole minutes, otherwise established formats are used.
Coach reserves required/preferred anchors first and may use AMRAP only as optional conditioning
within protocol/avoid/time constraints; anchors never become AMRAP and Strength prescriptions never
fall back to it. Swaps keep the cap and give the replacement its own default target. Training History
keeps AMRAP evidence incomparable. `tests/amrap-blocks.test.js` covers the domain, routing, Coach,
player and tracker.

## 4. Unknown protocols

An unknown protocol has no steps and an estimate of 0. `validateMain` reports
`invalid-protocol`. `normaliseWorkout` throws instead of playing an empty block. Training History
never treats it as comparable. A block with no protocol is still a legacy `rounds` block.

## 5. Coach

Required anchors in production programmes allow only `rounds`. Do not broaden those
definitions. Anchors never use EMOM, ladder, pyramid, complex, density or AMRAP blocks. Coach anchor and
minimum blocks (`anchorBlock`, `minimumOptionalBlock`) build prescriptions for the current
protocols only. Extend them when a protocol becomes Coach-eligible.

## 6. Persistence

Generated workouts (schema version 2) are not stored.
Coach stores planned occurrences in Session Drafts and Results (schema version 1). Their
`prescription` is free-form JSON, so additive occurrence fields load without a migration.
EMOM adds minute/window/target fields only inside that JSON prescription. Its new occurrence
IDs apply only to new EMOM work; existing IDs and both schema versions stay unchanged.
Complexes likewise add only `complexSequence` and their planned target there.
Density adds `densityRound`, fixed targets and cap/recovery conditions inside that JSON;
completion/expiry context uses existing outcome notes and explicitly confirmed partial sets.
AMRAP adds only `amrapSequence` and its planned targets there; one planned occurrence per movement
keeps the existing finite plan, so no schema version or migration changes.
Changing the meaning of an existing field or an existing occurrence ID needs an explicit
schema/migration decision in `js/coach-model.js`.

## Adding a protocol

1. Add its shape to `PROTOCOL_SHAPES`. Add steps to `resolveBlockSteps` and timing to
   `estimateBlockDuration`.
2. Add its conditions to Training History. Add it to the Coach model only if prescriptions may name it.
3. Add domain fixtures/tests. Extend `tests/helpers/protocol-fixtures.js` when the protocol
   becomes playable so the shared playback contract tests cover it too.
4. Add player labels and preview text in its playback ticket.
5. Define conservative eligibility from existing metadata where possible, and add it to
   `GENERATED_PROTOCOLS` only in the ticket that authorises selecting it.


## Planned equipment setup changes

`normaliseWorkout` owns the derived `workout.setupTransitions` plan (omitted when
there are no changes). Each entry identifies the upcoming `section`, optional
`blockIndex`, and `exerciseIndex`, its `fromProfile` / `toProfile`, the plain-text
`instruction`, and three timing values: `seconds`, `replacesSeconds`, and
`additionalSeconds`. `setupEquipment` retains the selected equipment for profile
resolution across normalisation and swaps. Currently the supported `rings-*`
profiles describe the resolved rings resource; an accompanying bench and unused
equipment alternatives do not acquire a ring-height configuration.

The pure `planSetupTransitions` helper remembers configuration through bodyweight
and other-equipment exercises. Matching profiles need no change. The first use
has no known previous height and adds no adjustment. Ramp-up plays as its own
preparation flow between Warm-up and Main.
Phase-boundary and within-phase changes use this same plan. Incompatible repeated
blocks fail the existing setup compatibility rule; Coach reserves compatible
blocks separately, or reports its existing partner/time conflicts.

An adjustment reserves **at least 45 seconds**, replacing the ordinary boundary
rest/changeover rather than adding another rest. A longer existing recovery stays
intact. Forty-five seconds is a conservative planning allowance for releasing and
adjusting both straps, levelling the rings, and checking both buckles; it is not a
universal setup time or a safety deadline. The player and preview say to use the
existing Pause control if more time is needed. There is no new setting or control.

Main timing sums the protocol work/rest budgets, normal inter-block transitions,
and all planned Main setup increments exactly once. It must use the global plan:
a remembered high setup can change at the second exercise of a later block even
though that block has no isolated internal adjustment. Overall estimates also add
Warm-up/Cool-down setup increments. Ready (3 s) and generic phase boundaries (3 s
each) remain outside `estimatedSeconds`; Ramp-up work remains inside that estimate.
The shipped Ramp-up player has three boundaries when Warm-up, Ramp-up and Cool-down
are all present, for **12 seconds** total overhead; without Ramp-up the legacy
Warm-up/Main/Cool-down schedule has nine. Whole-session Mobility/Athletic plans
have only Ready's three seconds. Replacing a generic phase transition with 45 seconds
adds **42 seconds** to both the estimate and the played schedule. No-ring estimates, random draws, and seeded output
remain unchanged. Rep-work durations are still estimates, and fixed EMOM/density
clocks retain their existing envelopes.

Coach required-work preflight, composition, final duration reconciliation and
prospective swaps share these timing helpers. Profile-bearing generated plans
respect the nominal duration and any prescribed Main limit; standalone Main targets
retain their established fitting tolerance. Only optional repeat counts or
density caps may shrink to pay for setup, and required Coach doses never shrink.
Preparation swaps include the rounded replacement dose and all resulting setup
increments before accepting a candidate. Current catalogue rings are Main-only;
actual phase allowances are reconciled from the selected preparation, and hard
limits fail explicitly if required work cannot fit.

Preview and player consume the normalized plan directly. A `setup-transition`
replaces the corresponding timeline rest/boundary (or is inserted when no rest
exists), displays/speaks the planned instruction and allowance, and uses the
existing countdown/Pause/Next machinery. It has no occurrence id or exercise
outcome. Session Tracker and Coach continue to derive evidence exclusively from
exercise phases, so adjusting equipment cannot earn performed-work credit.

[First-use equipment preparation](PLAYER_VIEWPORT.md#equipment-preparation) is
presentation over the resolved play order. It does not add setup transitions
or alter protocol budgets.

## Standalone Easy construction policy (#449)

`GarageFitGenerator.CONSTRUCTION_POLICIES['standalone-easy'][1]` is an explicit, versioned
rule set for **new standalone Easy Generator plans**. The Generator screen requests it by id
(`options.constructionPolicy`) only when Easy is selected. Generation applies it to an Easy plan
from the ordinary route or from a family listed in `policy.families` at that exact version
(the families that use the generic preparation and shared picker), and stamps the plan
`constructionPolicy: {id, version}`. Normal/Hard, Coach Session Prescriptions (including Easy
today), Athletic Movement, Mobility and every unmarked plan ignore the request and keep their
released rules byte for byte. Validation, swaps and preparation swaps follow the stamp alone:
an unmarked plan never acquires the policy through an edit, and a plan with an unknown or
retired stamp is never edited (`validateConstructionPolicy` reports `policy:unknown`). An unknown
requested id or version throws `invalid-construction-policy`; it is never silently ignored.

The executable rules (`validateConstructionPolicy`):

- Warm-up, Ramp-up, Main and Cool-down are all present. Warm-up eligibility and specialist
  phases are unchanged.
- No `high` rated impact in Main or the generic Ramp-up.
- Moving between the floor and an off-floor position needs **10 seconds** of guaranteed
  changeover. Rests, interval/complex/paired changes and the player's fixed section
  (`SECTION_TRANSITION_SECONDS`, 3 s) and block transitions count; an EMOM minute's remainder
  depends on the person's pace and setup allowances are equipment time, so neither counts. The
  ordinary route is checked from the last Warm-up movement through every Main block. For a
  family, the rule covers its generic preparation and the handoff into Main. Main-internal
  ordering stays family-owned and is only softly steered (a disclosed limitation).

Soft-mandatory preferences (applied whenever a compliant choice exists, never by exercise or seed
exceptions): ordinary Main uses Easy rest floors (20 s between exercises, 45 s between rounds),
15 s paired changes and the 30/30 or 30/20 interval patterns; selection avoids putting two
demanding movements that load the same region back to back (`easyDemanding`, `loadedRegions`
from intrinsic patterns/body focus); the Ramp-up does not repeat a first-block movement or use
fatiguing preparation (`prepFatigue` 3+) for a region that block loads, uses a 10 s change when its
own sequence changes level, and adds a bridging movement when one would otherwise leave a
floor/standing jump into Main. Values are trial calibration for supervised novice validation,
not physiological claims.

A required phase is never dropped or replaced by harder work. When no eligible movement exists
(for example every remaining Ramp-up movement is high impact) generation throws
`easy-construction-not-feasible` with `reason: 'catalogue-infeasible'`; when the bounded search
finds no compliant plan it uses `reason: 'search-limit'` (not proven infeasible). Both carry the
policy, the remaining issues and `adjustments`: each offer (a neighbouring Easy duration under the
same policy, or Normal difficulty) carries the exact `workout` it names, built through the ordinary
route with at most four reproducible draws from the caller's random source and kept only when every
phase, the Ramp-up included, has exercises, every exercise is eligible for the stated equipment and
difficulty, generation's Main checks pass and an Easy offer still meets the policy. The Generator
lists the offers as explicit choices; choosing one applies the named setting and shows that same
workout without generating again. An empty list means no complete alternative exists, and the
message says so. Hard Cardio keeps its own text-only adjustments (#402).

## Before you start (#449)

`GarageFitEquipmentCues.HOUSEHOLD_SETUP` (version 1) is a reviewed, explicit mapping from exact
exercise ids to household setup: a braced chair, a chair, wall space, a wall or fixed counter, a
support to hold, and room to move (every Athletic membership `requiresMovementRoom` drill is
included). It is never inferred from inventory tags, body position or names, and it makes no
suitability claim; optional supports ("using a support if needed") are not listed.
`householdSetup(exercises)` returns its sentences in a fixed order, and
`GarageFitWorkoutPreview.setupNotice(element, exercises)` fills a caller-owned `role="status"`
element, hiding it when nothing applies, without moving focus. Generator, Coach and standalone
detail previews pass the exercises the plan actually plays and render it again after every swap,
regeneration, duration change or Coach adjustment. Owned equipment and spoken equipment
preparation keep their own contracts. Desk Break starts from its card and has no preview.
