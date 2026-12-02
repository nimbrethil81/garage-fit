// Valid version-1 Coach records for tests. Each builder returns a fresh object; overrides
// replace top-level fields.
const merge = (base, overrides) => Object.assign(base, overrides || {});

function programmeState(overrides) {
  return merge({
    schemaVersion: 1,
    programmeInstanceId: 'prog-1',
    programmeDefinitionId: 'general-strength',
    programmeDefinitionVersion: 1,
    status: 'active',
    mode: 'development',
    startedAt: '2026-10-01T07:30:00Z',
    nominalProgress: 2,
    meaningfulSessionsCompleted: 2,
    anchors: [{exerciseId: 'goblet-squat'}],
    currentTargets: {'goblet-squat': {load: 16, loadUnit: 'kg'}},
    recentSessionSummaries: [],
    recentOverrides: [],
    recentSubstitutions: [],
    lastAppliedSessionResultId: null
  }, overrides);
}

function anchor(overrides) {
  return merge({
    requirementId: 'req-1',
    exerciseId: 'goblet-squat',
    importance: 'required',
    targetSets: 3,
    targetExposures: null,
    target: {type: 'reps', minReps: 6, maxReps: 10},
    suggestedLoad: 16,
    loadUnit: 'kg',
    loadInterpretation: 'total',
    allowedProtocols: ['paired_sets','rounds'],
    progressionIntent: 'add-reps'
  }, overrides);
}

function prescription(overrides) {
  return merge({
    schemaVersion: 1,
    prescriptionId: 'rx-1',
    programmeInstanceId: 'prog-1',
    sessionRole: 'strength-a',
    duration: 30,
    workoutStyle: 'strength',
    difficulty: 'normal',
    bodyFocus: 'full-body',
    equipment: ['kettlebell','dumbbells'],
    requiredAnchors: [anchor()],
    preferredAnchors: [],
    movementPriorities: [{requirementId: 'priority-hinge', pattern: 'hinge', priority: 'primary'}],
    bodyRegionPriorities: [],
    avoidConstraints: [],
    protocolConstraints: [],
    programmeContext: {week: 1}
  }, overrides);
}

function sessionResult(overrides) {
  return merge({
    schemaVersion: 1,
    sessionResultId: 'result-1',
    source: 'coach',
    programmeInstanceId: 'prog-1',
    prescriptionId: 'rx-1',
    workoutId: 'workout-1',
    generatedAt: '2026-10-01T07:55:00Z',
    startedAt: '2026-10-01T08:00:00Z',
    endedAt: '2026-10-01T08:31:00Z',
    actualDurationSeconds: 1860,
    finalStatus: 'completed',
    feedback: {effort: 'moderate'},
    overrides: [],
    plannedWork: [{occurrenceId: 'occ-1', exerciseId: 'goblet-squat', section: 'main', blockIndex: 0, requirementId: 'req-1', prescription: {sets: 3, reps: 8}}],
    performedWork: [{occurrenceId: 'occ-1', exerciseId: 'goblet-squat', status: 'completed', sets: [{reps: 8, load: 16, loadUnit: 'kg', loadInterpretation: 'total'}]}],
    substitutions: [],
    anchorResults: [{requirementId: 'req-1', exerciseId: 'goblet-squat', occurrenceId: 'occ-1', status: 'completed', sets: null}],
    derivedExposure: null
  }, overrides);
}

function sessionDraft(overrides) {
  return merge({
    schemaVersion: 1,
    draftId: 'draft-1',
    source: 'coach',
    programmeInstanceId: 'prog-1',
    prescriptionId: 'rx-1',
    workoutId: 'workout-1',
    generatedAt: '2026-10-01T07:55:00Z',
    startedAt: '2026-10-01T08:00:00Z',
    updatedAt: '2026-10-01T08:10:00Z',
    plannedWork: [{occurrenceId: 'occ-1', exerciseId: 'goblet-squat'}],
    occurrenceOutcomes: [{occurrenceId: 'occ-1', exerciseId: 'goblet-squat', status: 'partial'}],
    substitutions: [{occurrenceId: 'occ-2', fromExerciseId: 'push-up', toExerciseId: 'incline-push-up', reason: 'wrist'}],
    anchorResults: [{requirementId: 'req-1', exerciseId: 'goblet-squat', occurrenceId: 'occ-1', status: null, sets: [{reps: 8, load: 16, loadUnit: 'kg'}]}],
    finalisation: {state: 'in-progress', sessionResultId: null}
  }, overrides);
}

const METCON_405_IDS=['walkout','pop-squat','lateral-lunge-high-jump','heisman','plyometric-lunge'];

// Keep exact historical counterexamples reproducible as the live exercise pool grows.
function catalogueBeforeMetcon405(catalogue) {
  return Object.fromEntries(Object.entries(catalogue).filter(([id])=>!METCON_405_IDS.includes(id)));
}

// Fixed input for player/protocol characterisation; live AB2 selection is tested separately.
function catalogueBeforeAB2(catalogue) {
  const added=new Set(['bodyweight-russian-twist','heel-touches','supine-arm-pulses','v-ups','superman']);
  return JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(catalogueBeforeMetcon405(catalogue)).filter(([id])=>!added.has(id)))));
}

// Restore the approved pre-P1 catalogue for historical policy snapshots only.
// Live-catalogue reachability and coverage tests continue to use production metadata.
function catalogueBeforePrepP1(catalogue) {
  // Later AB2 additions are absent from every historical catalogue projection.
  const added=new Set(['bodyweight-russian-twist','heel-touches','supine-arm-pulses','v-ups','superman','seated-knee-extensions','wall-ankle-dorsiflexion-rocks','ankle-alphabet',
    'standing-lateral-weight-shifts','standing-scapular-protraction-retraction','wall-push-up-plus',
    'wrist-circles','standing-forearm-rotations','standing-thoracic-rotation-with-reach',
    'standing-cross-body-reaches','alternating-overhead-reach-side-shift',
    'seated-spinal-rotation-stretch','supine-knees-to-chest-stretch']);
  const copy=JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(catalogueBeforeMetcon405(catalogue)).filter(([id])=>!added.has(id)))));
  for(const id of ['ankle-circles','kneeling-ankle-rocks','trx-lateral-weight-shift'])copy[id].family=null;
  for(const id of ['quadruped-thoracic-rotation','controlled-shoulder-rotations','side-lying-open-books',
    'seated-thoracic-extension','quadruped-wrist-rocks','four-square-steps']) {
    Object.assign(copy[id],{warmup:false,warmupPhase:null,warmupAreas:[],warmupPrescription:null,warmupEstimatedSeconds:null,
      rampup:false,rampupPrescription:null,rampupEstimatedSeconds:null,prepIntensity:null,prepFatigue:null,prepComplexity:null,difficulty:null});
  }
  for(const id of ['wall-push-up','ring-scapular-row'])Object.assign(copy[id],{rampup:false,rampupPrescription:null,
    rampupEstimatedSeconds:null,prepIntensity:null,prepFatigue:null,prepComplexity:null});
  Object.assign(copy['standing-hinge-and-reach'],{difficulty:null,rampup:false,rampupPrescription:null,rampupEstimatedSeconds:null});
  for(const id of ['butterfly-stretch','standing-lat-stretch','low-cobra-pose','extended-puppy-pose'])
    Object.assign(copy[id],{cooldown:false,stretchTargets:[]});
  Object.assign(copy['supine-heel-slides'],{kneeMobility:false,warmupAreas:['hips','trunk']});
  Object.assign(copy['star-jumps'],{rampup:true,rampupPrescription:{type:'timed',value:35,minValue:25,maxValue:45},rampupEstimatedSeconds:35});
  return copy;
}

// Fixed 286-entry input for the precise pre-CD1 setup-fitting regression.
// Live catalogue reachability and broad quality matrices continue to use production.
function catalogueBeforeCD1(catalogue) {
  const added=new Set(['standing-calf-stretch','bent-knee-calf-stretch','seated-ninety-ninety-hip-lift-offs','supine-hamstring-stretch','butterfly-stretch','standing-hinge-and-reach','side-lying-open-books','seated-thoracic-extension','standing-wall-slides','standing-lat-stretch','quadruped-wrist-rocks','downward-facing-dog','upward-facing-dog','low-cobra-pose','extended-puppy-pose','power-march','step-jacks','standing-knee-drive-march','alternating-hamstring-curl-steps','side-step-knee-lift','forward-back-aerobic-steps','low-impact-speed-skaters','alternating-straight-punches','boxer-step-and-punches','alternating-hooks','boxing-slip-and-punch','step-back-burpee','squat-to-alternating-knee-drive','high-knee-power-steps','low-pogo-hops','dumbbell-alternating-punch-out','dumbbell-squat-to-calf-raise','kettlebell-deadlift-to-calf-raise']);
  const copy=JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(catalogueBeforePrepP1(catalogue)).filter(([id])=>!added.has(id)))));
  copy['kneeling-hamstring'].family=null;
  Object.assign(copy['walk-plank-push-up'],{warmup:true,warmupPhase:'late',warmupPrescription:{type:'timed',value:20},warmupAreas:['hips','shoulders'],warmupEstimatedSeconds:20});
  return copy;
}

// Historical metadata input for pre-#407 decision-flow characterisations. Current
// catalogue behavior is exercised by the live Generator, family and metadata suites.
function catalogueBeforeMetadata407(catalogue) {
  const copy=JSON.parse(JSON.stringify(catalogueBeforeMetcon405(catalogue)));
  for(const {id,field,from} of require('./metadata-407-deltas.json'))copy[id][field]=from;
  return copy;
}

// Fixed input for pre-C1 behavioural snapshots: catalogue expansion is allowed to
// change fresh draws, while these pins continue to detect policy changes on the
// original catalogue. This projection is test-only; all other tests use production.
function catalogueBeforeC1(catalogue) {
  const added=new Set(['side-plank-knees','bent-knee-fallout','tabletop-toe-taps','dumbbell-suitcase-carry',
    'side-plank-hip-lifts','supine-heel-slides','plank-arm-reaches','bridge-march','bent-knee-windshield-wipers',
    'dead-bug-isometric-press','bear-plank-hold','seated-knee-tucks','kettlebell-suitcase-march',
    'half-kneeling-band-pallof-press','dumbbell-dead-bug-hold',
    'single-leg-glute-bridge','hand-release-push-up','wall-push-up','reverse-nordic','side-lying-hip-adduction',
    'prone-swimmer-raise','dumbbell-suitcase-march','dumbbell-half-kneeling-press','dumbbell-lateral-lunge',
    'ring-scapular-row','dumbbell-staggered-stance-row',
    'four-square-steps','drop-step-and-recover','stationary-bear-crawl','reverse-lunge-with-rotation','crab-position-alternating-steps',
    'crossover-step-and-recover','step-out-and-brake','split-step-preparation','transverse-lunge-to-balance','lateral-ape-weight-transfer','tandem-step-and-hold']);
  const copy=JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(catalogueBeforeCD1(catalogue)).filter(([id])=>!added.has(id)))));
  for(const id of ['side-plank','dead-bug','band-pallof-press'])copy[id].repetitionClass=null;
  Object.assign(copy['plank-shoulder-taps'],{strength:2,difficulty:null,bodyFocus:null,
    generator:false,main:false,mainRole:'primary',mainProtocols:null});
  copy['single-arm-dumbbell-row'].repetitionClass=null;
  copy['trx-chest-press'].instruction='Face away from the anchor holding the handles, lean forward, bend your elbows to lower your chest and press back, keeping your body straight.';
  Object.assign(copy['split-stance-step-switches'],{warmup:false,warmupPhase:null,warmupPrescription:null,warmupAreas:[],
    prepIntensity:null,prepFatigue:null,prepComplexity:null,warmupEstimatedSeconds:null});
  return copy;
}

module.exports = { programmeState, anchor, prescription, sessionResult, sessionDraft, METCON_405_IDS, catalogueBeforeMetcon405, catalogueBeforeMetadata407, catalogueBeforeAB2, catalogueBeforeCD1, catalogueBeforeC1, catalogueBeforePrepP1 };
