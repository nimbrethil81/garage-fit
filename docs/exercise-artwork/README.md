# Exercise artwork

Use `GarageFitData.exerciseIllustration(id)` to resolve an opted-in canonical ID to
`assets/exercises/<canonical-id>.webp`. Unknown and unillustrated IDs return null.
Keep the whole composition with contain sizing. A failed image keeps instructions,
speech and playback usable. Generator and Coach previews request artwork on the
first opening of each How to do it disclosure. Reopening the same row reuses its
image. Both players load only the current exercise's image without waiting for it,
and Exercise Library loads only the selected detail image. Requests use ordinary
browser caching. Source PNGs and the roster JPEG here are authoring
references. Keep their paths and the runtime WebPs stable.

[`manifest.json`](manifest.json) records source archives, the exact file hashes and
associations. The four unchanged pairs are dumbbell lateral raise, dumbbell Romanian
deadlift, side plank and suspension strap reverse lunge from the approved handover.
The suspension strap row and skater jumps pairs are the corrected 27 October 2026
transparent RGBA delivery from `garagefit-corrected-trx-row-skater-jumps.zip`.
Those pairs remain 1448×1086 with exact alpha, without cropping, resizing or background
removal. The earlier JPEG-derived files are superseded. Retain every manifest-referenced
source and shipped asset.

The 18 warm-up pairs in #440 use the owner-approved final PNGs and lossless WebPs
at 1122 × 1402. The owner confirmed that they were generated in ChatGPT using the
owner's ChatGPT-generated roster and approved their integration. The approved
artwork manifest supplied the per-file hashes. Both files for `heel-toe-rocks`
use the canonical ID in the repository and retain their original bytes.

The five Metcon pairs in #405 use the ChatGPT-prepared transparent masters and
lossless WebPs from the 2 December 2026 revision of
`picksetgo-metcon-five-production-handoff.zip`. Four pairs are 1122 × 1402 and
retain their 12 November owner-approved bytes. The owner approved the replacement
Female B Plyometric lunge pair on 2 December (PSG-ILL3). Its three jump-switch
poses use a 1536 × 1024 landscape composition. The approved Drive manifest
supplies the exact file hashes. Commercial rights for the illustrations and
their roster remain unverified.

The ten cool-down pairs in #447 use the exact owner-approved PNG masters and
lossless WebPs generated in ChatGPT from the supplied canonical roster and approved
style reference. Nine pairs are 1122 × 1402. Full body stretch retains its
2172 × 724 landscape composition. The production manifest supplies the exact
file hashes. Public distribution permission and commercial rights remain unverified.

Keep runtime WebPs at or below 1,000,000 bytes and PNG masters at or below
2,000,000 bytes. New lossless WebPs preserve the master alpha and RGB wherever
alpha is nonzero. Display each image at its native aspect ratio on the dark
artwork background in both themes. Scale to the available width and height,
keeping the full composition. Players keep the timer and controls visible and
show text when there is insufficient room for artwork.

Run `node --test tests/exercise-illustrations.test.js` for paths, associations, headers
and size bounds. Run `python3 scripts/verify-exercise-artwork.py` with Pillow for
decode, dimensions, PNG/WebP alpha and visible RGB for the lossless pairs. Review approved artwork at real display size
in both appearance modes and update the manifest and existing fixture for an
authorised asset change.

## Naming and provenance

The supplied pairs and six-character roster have no documented original creators,
source permissions or commercial licence in the repository (#364). Keep the roster
as an authoring reference and obtain permission before deriving or publishing further
artwork. Integration approval and file integrity are separate from commercial rights.
Reviewed public exercise and equipment labels use “Suspension strap(s)”. Keep the
internal `trx` IDs, artwork paths and stored workout identities. Established descriptive
movement names and the historical fixed benchmark remain supported. Canonical exercise
instructions belong to the catalogue, with no external authorship claim.

### Checklist for future catalogue and programme changes

- Use clear descriptive names and avoid implied endorsement. Keep stable IDs and
  saved results while updating display, speech and accessibility wording together.
- Write instructions from the movement in PickSetGo's own words. Record consulted
  sources and review distinctive phrasing. Compose new workouts independently of
  named benchmarks, keeping reviewed generation and counting rules.
- For each added or replaced image, record the creator, original source, supplied
  file, permission/licence and evidence location. Record unknowns and distinguish
  visual approval from rights to publish, adapt or use commercially.
- Preserve source files and hashes, check visible branding and source restrictions,
  and resolve evidenced concerns with targeted replacements. Uncertain provenance
  stays unverified.
