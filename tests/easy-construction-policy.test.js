// #449 DEC1: the explicit, versioned Easy construction policy for new standalone Easy plans.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {loadAppContext} = require('./helpers/app-context');
const {pilot} = require('./helpers/coach-pilot');

const app = loadAppContext(new Map(), {rampupUi: true});
const G = app.GarageFitGenerator, catalogue = app.GarageFitData.exercises;
const random = seed => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const POLICY = 'standalone-easy', STAMP = {id: 'standalone-easy', version: 1};
// The reviewed 32-seed Mixed slice (bodyweight, 20 minutes, Mixed, full body).
const MIXED = [362, 7, 28, 91, 105, 512, 906, 2026, ...Array.from({length: 24}, (_, i) => 1000 + i)];
const MIXED_REQUEST = {duration: 20, focus: 'balanced', bodyFocus: 'full-body', difficulty: 'easy', equipment: []};
const plain = value => JSON.parse(JSON.stringify(value));
const withoutId = workout => ({...plain(workout), id: null});
const build = (seed, extra = {}) => G.generate({catalogue, ...MIXED_REQUEST, constructionPolicy: POLICY, random: random(seed), ...extra});
const memo = new Map();
const mixed = seed => memo.get(seed) || memo.set(seed, build(seed)).get(seed);
const source = exercise => catalogue[exercise.id];
const onFloor = exercise => source(exercise).bodyPosition === 'floor';

// Guaranteed changeover read from the played timeline itself: the rest/transition phases between two
// consecutive pieces of work. Consecutive EMOM minutes have none; setup allowances are excluded.
function shortLevelChanges(workout, {through = 'main'} = {}) {
  const timeline = app.buildGeneratedTimeline(workout), issues = [];
  let index = timeline.map(phase => phase.kind === 'exercise' && phase.section === 'warmup').lastIndexOf(true);
  if (index < 0) index = 0;
  let previous = null, gap = 0;
  for (; index < timeline.length; index++) {
    const phase = timeline[index];
    if (phase.kind !== 'exercise') { if (previous && phase.kind !== 'setup-transition') gap += phase.seconds || 0; continue; }
    if (phase.section === 'cooldown') break;
    if (previous && onFloor(previous.exercise) !== onFloor(phase.exercise) && gap < 10)
      issues.push(`${previous.exercise.id}>${phase.exercise.id}:${gap}s`);
    if (through === 'first-main' && phase.section === 'main') break;
    previous = phase; gap = 0;
  }
  return issues;
}
const policyIssues = (workout, options) => plain(G.validateConstructionPolicy(workout, options));
const mainOccurrences = workout => G.mainBlocks(workout).flatMap(block =>
  G.resolveBlockSteps(block).filter(step => step.kind === 'exercise').map(step => block.exercises[step.exerciseIndex]));

test('a standalone Easy request is stamped with the explicit policy; Normal, Hard, unmarked and whole-session families are not', () => {
  assert.deepEqual(plain(mixed(7).constructionPolicy), STAMP);
  assert.equal(G.STANDALONE_EASY_POLICY.id, POLICY);
  assert.ok(Object.isFrozen(G.CONSTRUCTION_POLICIES[POLICY][1]));
  for (const [difficulty, equipment] of [['normal', []], ['hard', ['dumbbells']]]) {
    const request = {catalogue, ...MIXED_REQUEST, difficulty, equipment};
    const asked = G.generate({...request, constructionPolicy: POLICY, random: random(105)}), plainRequest = G.generate({...request, random: random(105)});
    assert.equal('constructionPolicy' in asked, false, difficulty);
    assert.deepEqual(withoutId(asked), withoutId(plainRequest), difficulty + ' ignores the request byte for byte');
  }
  assert.equal('constructionPolicy' in G.generate({catalogue, ...MIXED_REQUEST, random: random(7)}), false, 'an unmarked Easy request keeps its released rules');
  for (const workoutFamilyId of ['athletic-movement', 'mobility-movement-quality']) {
    const request = {catalogue, ...MIXED_REQUEST, workoutFamilyId, workoutFamilyVersion: app.GarageFitWorkoutFamilies.currentVersion(workoutFamilyId)};
    const asked = G.generate({...request, constructionPolicy: POLICY, random: random(28)});
    assert.equal('constructionPolicy' in asked, false, workoutFamilyId);
    assert.deepEqual(withoutId(asked), withoutId(G.generate({...request, random: random(28)})), workoutFamilyId + ' owns its whole session');
  }
  assert.throws(() => build(7, {constructionPolicy: {id: POLICY, version: 2}}), error => error.code === 'invalid-construction-policy');
  assert.throws(() => build(7, {constructionPolicy: 'gentle'}), error => error.code === 'invalid-construction-policy');
});

test('Coach plans never acquire the policy, including Easy today', async () => {
  const p = pilot(new Map(), 'general-fitness', 3, {rampupUi: true});
  await p.start();
  for (const input of [{duration: 30, equipment: ['dumbbells']}, {duration: 30, equipment: ['dumbbells'], easyToday: true}]) {
    const preview = p.run(`pilot.prepare(${JSON.stringify(input)})`);
    assert.ok(preview.workout);
    assert.equal(preview.workout.constructionPolicy, undefined);
  }
  const coach = fs.readFileSync(path.join(__dirname, '../js/coach-ui.js'), 'utf8');
  assert.doesNotMatch(coach, /constructionPolicy/);
});

test('policy plans keep every required phase, meet the policy and keep high-rated impact out of Main and Ramp-up', () => {
  for (const seed of MIXED) {
    const workout = mixed(seed);
    for (const section of ['warmup', 'rampup', 'cooldown']) assert.ok(workout[section].exercises.length, `${seed} ${section}`);
    assert.ok(workout.main.blocks.length && workout.main.blocks.every(block => block.exercises.length), `${seed} main`);
    assert.deepEqual(policyIssues(workout, {catalogue}), [], String(seed));
    for (const exercise of [...workout.rampup.exercises, ...mainOccurrences(workout)]) assert.notEqual(source(exercise).impact, 'high', `${seed} ${exercise.id}`);
  }
  // Short and long requests, with kit, build complete policy plans too.
  for (const extra of [{duration: 10}, {duration: 45, focus: 'strength', equipment: ['dumbbells', 'kettlebell', 'bench']}, {focus: 'cardio'}, {bodyFocus: 'upper'}]) {
    const workout = build(362, extra);
    assert.deepEqual(policyIssues(workout, {catalogue}), [], JSON.stringify(extra));
    assert.ok(workout.rampup.exercises.length && workout.warmup.exercises.length && workout.cooldown.exercises.length);
  }
});

test('floor and standing changes get at least 10 s of guaranteed changeover in the played plan (reviewed seeds 7 and 105)', () => {
  for (const seed of MIXED) assert.deepEqual(shortLevelChanges(mixed(seed)), [], String(seed));
  // The reviewed counterexamples: the unmarked request still plays 3 s floor/standing changes here.
  const legacy = [7, 105].flatMap(seed => shortLevelChanges(G.generate({catalogue, ...MIXED_REQUEST, random: random(seed)})));
  assert.ok(legacy.some(issue => issue.endsWith(':3s')), 'unmarked requests keep their released timing');
  // A Ramp-up that itself changes level gets the longer change; otherwise its usual 5 s.
  for (const seed of MIXED) {
    const {rampup} = mixed(seed), changes = rampup.exercises.some((exercise, index) => index && onFloor(exercise) !== onFloor(rampup.exercises[index - 1]));
    assert.equal(rampup.restSeconds, changes ? 10 : 5, String(seed));
  }
});

test('preparation does not pre-fatigue the first Main block (reviewed seed 1013) and Main avoids stacking demanding work on one region', () => {
  let legacyStacks = 0;
  const stacks = workout => mainOccurrences(workout).map(source).filter((exercise, index, all) => index && exercise.id !== all[index - 1].id
    && G.easyDemanding(exercise) && G.easyDemanding(all[index - 1]) && [...G.loadedRegions(exercise)].some(region => G.loadedRegions(all[index - 1]).has(region))).length;
  for (const seed of MIXED) {
    const workout = mixed(seed), first = workout.main.blocks[0].exercises.map(source);
    for (const exercise of workout.rampup.exercises.map(source)) {
      assert.equal(first.some(item => item.id === exercise.id), false, `${seed}: ${exercise.id} repeats the first Main block`);
      assert.equal(exercise.prepFatigue >= 3 && [...G.loadedRegions(exercise)].some(region => first.some(item => G.loadedRegions(item).has(region))), false, `${seed}: ${exercise.id} fatigues a first-block region`);
    }
    assert.equal(stacks(workout), 0, String(seed));
    legacyStacks += stacks(G.generate({catalogue, ...MIXED_REQUEST, random: random(seed)}));
  }
  assert.ok(legacyStacks > 0, 'the comparison is meaningful: unmarked Easy does stack demanding work');
});

test('swaps keep the policy, an unmarked plan never acquires it and an unknown marker is left untouched', () => {
  const workout = plain(build(105));
  workout.main.blocks.forEach((block, blockIndex) => block.exercises.forEach((_, exerciseIndex) => {
    G.swap(workout, blockIndex, exerciseIndex, {catalogue, equipment: []});
    assert.deepEqual(workout.constructionPolicy, STAMP);
    assert.deepEqual(policyIssues(workout, {catalogue}), [], `main ${blockIndex}/${exerciseIndex}`);
  }));
  for (const section of ['warmup', 'rampup']) workout[section].exercises.forEach((_, index) => {
    G.swapPreparation(workout, section, index, {catalogue, equipment: []});
    assert.deepEqual(policyIssues(workout, {catalogue}), [], `${section} ${index}`);
  });
  const unmarked = plain(G.generate({catalogue, ...MIXED_REQUEST, random: random(105)}));
  G.swap(unmarked, 0, 0, {catalogue, equipment: []}); G.swapPreparation(unmarked, 'rampup', 0, {catalogue, equipment: []});
  assert.equal('constructionPolicy' in unmarked, false);
  assert.deepEqual(policyIssues(unmarked, {catalogue}), []);
  for (const marker of [{id: POLICY, version: 9}, {id: 'other', version: 1}, {id: POLICY, version: 1, extra: true}]) {
    const unknown = {...plain(build(7)), constructionPolicy: marker}, before = plain(unknown);
    G.swap(unknown, 0, 0, {catalogue, equipment: []}); G.swapPreparation(unknown, 'rampup', 0, {catalogue, equipment: []});
    assert.deepEqual(plain(unknown), before, JSON.stringify(marker));
    assert.deepEqual(policyIssues(unknown, {catalogue}), ['policy:unknown']);
  }
});

test('a required phase with no eligible movement is reported with verified alternatives, never dropped or hardened', () => {
  // A genuine limited pool: every Ramp-up movement left is rated high impact.
  const limited = Object.fromEntries(Object.entries(catalogue).filter(([, exercise]) => !(exercise.rampup && exercise.impact !== 'high')));
  assert.ok(Object.values(limited).some(exercise => exercise.rampup));
  const request = {catalogue: limited, ...MIXED_REQUEST, random: random(7)};
  let failure;
  assert.throws(() => G.generate({...request, constructionPolicy: POLICY}), error => (failure = error).code === 'easy-construction-not-feasible');
  assert.equal(failure.reason, 'catalogue-infeasible');
  assert.deepEqual(plain(failure.constructionPolicy), STAMP);
  assert.deepEqual(plain(failure.issues), ['policy:rampup-missing']);
  assert.ok(failure.adjustments.length);
  for (const offer of failure.adjustments) assertCompleteOffer(offer, limited);
  // Released behaviour is untouched for unmarked requests.
  assert.ok(G.generate({...request, random: random(7)}).rampup.exercises.length);
});

// An offer is the exact workout it names: complete (Ramp-up included), within the equipment and
// difficulty it states, passing generation's Main checks and, when Easy, the policy itself.
function assertCompleteOffer(offer, pool, equipment = []) {
  const workout = offer.workout;
  assert.ok(workout, offer.code + ' carries its workout');
  for (const section of ['warmup', 'rampup', 'cooldown']) assert.ok(workout[section].exercises.length, offer.code + ' ' + section);
  assert.ok(workout.main.blocks.length && workout.main.blocks.every(block => block.exercises.length), offer.code + ' main');
  assert.equal(workout[offer.field], offer.value, offer.code);
  for (const exercise of [...workout.warmup.exercises, ...workout.rampup.exercises, ...workout.cooldown.exercises, ...workout.main.blocks.flatMap(block => block.exercises)])
    assert.ok((pool[exercise.id].equipment || []).every(group => group.some(item => equipment.includes(item))), exercise.id);
  if (workout.difficulty === 'easy') {
    assert.deepEqual(plain(workout.constructionPolicy), STAMP);
    assert.deepEqual(policyIssues(workout, {catalogue: pool}), []);
  } else assert.equal('constructionPolicy' in workout, false, 'Normal stays unmarked');
}
const noStandingRampup = () => Object.fromEntries(Object.entries(catalogue).filter(([, exercise]) => !(exercise.rampup && exercise.bodyPosition !== 'floor')));

test('R2: an offered shorter Easy workout is the exact checked plan, so choosing it cannot fail again', () => {
  // R1's counterexample: with only floor Ramp-up movements, 20 minutes at seed 7 is a search-limit
  // failure and 15 minutes is offered, yet fresh 15-minute draws fail at seeds 1 and 1013.
  const pool = noStandingRampup(), request = {catalogue: pool, ...MIXED_REQUEST, constructionPolicy: POLICY};
  for (const seed of [1, 1013])
    assert.throws(() => G.generate({...request, duration: 15, random: random(seed)}), error => error.code === 'easy-construction-not-feasible' && error.reason === 'search-limit');
  let failure;
  assert.throws(() => G.generate({...request, random: random(7)}), error => (failure = error).code === 'easy-construction-not-feasible');
  assert.equal(failure.reason, 'search-limit');
  assert.deepEqual(plain(failure.issues), ['policy:changeover:warmup-rampup:leg-swings-forward-back>superman', 'policy:changeover:rampup-main:bodyweight-russian-twist>low-impact-speed-skaters']);
  assert.deepEqual(plain(failure.adjustments.map(offer => offer.code + ':' + offer.value)), ['change-duration:15', 'change-difficulty:normal']);
  for (const offer of failure.adjustments) assertCompleteOffer(offer, pool);

  // The Generator screen shows the offers as choices and applies the chosen one without generating again.
  const screen = loadAppContext(new Map(), {rampupUi: true}), run = code => vm.runInContext(code, screen);
  run(`for(const [id,exercise] of Object.entries(CATALOGUE))if(exercise.rampup&&exercise.bodyPosition!=='floor')delete CATALOGUE[id];
    Math.random=(${random.toString()})(7);state.ownedEquipment=[];
    Object.assign(generatorState,{workoutFamilyId:null,duration:20,focus:'balanced',bodyFocus:'full-body',difficulty:'easy'});
    var generateCalls=0;(()=>{const original=GarageFitGenerator.generate;GarageFitGenerator.generate=function(){generateCalls++;return original.apply(this,arguments)}})();
    generateWorkout();`);
  assert.equal(run(`document.getElementById('generatorFamilyError').classList.contains('hidden')`), false);
  assert.equal(run(`document.getElementById('generatorFamilyError').textContent`), "We couldn't put together an Easy workout with these settings. Choose a checked workout below, or change your settings.");
  const wrap = run(`document.getElementById('generatorAlternatives')`);
  assert.equal(wrap.classList.contains('hidden'), false);
  assert.deepEqual(wrap.children.map(button => button.children[0].textContent), ['Use a 15-minute Easy workout', 'Use a Normal workout instead']);
  assert.deepEqual(wrap.children.map(button => button.children[0].children[0].textContent),
    ['Checked and ready: Warm-up, Ramp-up, Main and Cool-down', '20 min · checked and ready · not an Easy workout']);
  const offered = plain(run('generatorAlternatives.offers[0].workout'));
  wrap.children[0].onclick();
  assert.equal(run('generateCalls'), 1, 'choosing an offer never generates again');
  assert.deepEqual(plain(run('generatorState.workout')), offered);
  assert.equal(run('generatorState.duration'), 15, 'the named change is applied to the settings');
  assert.equal(run('generatorState.difficulty'), 'easy');
  assert.equal(run('currentScreen'), 'generatedPreview');
  assert.equal(run(`document.getElementById('generatorAlternatives').classList.contains('hidden')`), true, 'offers do not outlive the choice');
});

test('R2: with no eligible Ramp-up movement at all, nothing incomplete is offered and the failure says so', () => {
  // Reviewed counterexample: the Normal plan builds here but with an empty Ramp-up (released Normal
  // behaviour, unchanged), so it must not be offered as an alternative to Easy.
  for (const [label, pool, equipment] of [
    ['no Ramp-up movement', Object.fromEntries(Object.entries(catalogue).filter(([, exercise]) => !exercise.rampup)), []],
    ['Ramp-up only with missing kit', Object.fromEntries(Object.entries(catalogue).filter(([, exercise]) => !(exercise.rampup && !(exercise.equipment || []).length))), []]
  ]) {
    const request = {catalogue: pool, ...MIXED_REQUEST, equipment};
    for (const seed of [1, 7, 105, 362, 1013])
      assert.equal(G.generate({...request, difficulty: 'normal', random: random(seed)}).rampup.exercises.length, 0, `${label}: R1's retained counterexample (seed ${seed})`);
    let failure;
    assert.throws(() => G.generate({...request, constructionPolicy: POLICY, random: random(7)}), error => (failure = error).code === 'easy-construction-not-feasible');
    assert.equal(failure.reason, 'catalogue-infeasible', label);
    assert.deepEqual(plain(failure.adjustments), [], label);
  }
  const screen = loadAppContext(new Map(), {rampupUi: true});
  assert.equal(screen.easyFailureMessage({reason: 'catalogue-infeasible', adjustments: []}),
    "The exercises available with your equipment can't build every part of an Easy workout. No complete alternative workout could be built with these settings either.");
});

test('policy-listed families are stamped and gated on their generic preparation; their Main stays family-owned', () => {
  for (const workoutFamilyId of Object.keys(G.STANDALONE_EASY_POLICY.families)) {
    const workoutFamilyVersion = app.GarageFitWorkoutFamilies.currentVersion(workoutFamilyId);
    assert.equal(G.STANDALONE_EASY_POLICY.families[workoutFamilyId], workoutFamilyVersion, workoutFamilyId + ' is pinned to its current version');
    const workout = build(362, {workoutFamilyId, workoutFamilyVersion});
    assert.deepEqual(plain(workout.constructionPolicy), STAMP, workoutFamilyId);
    assert.equal(G.validateFamilyWorkout(workout, {catalogue, equipment: []}).valid, true, workoutFamilyId);
    assert.deepEqual(shortLevelChanges(workout, {through: 'first-main'}), [], workoutFamilyId);
    for (const exercise of [...workout.rampup.exercises, ...mainOccurrences(workout)]) assert.notEqual(source(exercise).impact, 'high', workoutFamilyId);
    // The family gate enforces the stamp.
    const tampered = plain(workout);
    tampered.main.blocks[0].exercises[0] = {...plain(catalogue['burpees']), prescription: tampered.main.blocks[0].exercises[0].prescription};
    const gate = G.validateFamilyWorkout(tampered, {catalogue, equipment: []});
    assert.ok([...gate.technicalIssues, ...gate.qualityIssues].some(issue => String(issue).includes('policy:main-impact:burpees')), workoutFamilyId);
  }
  const normal = G.generate({catalogue, ...MIXED_REQUEST, difficulty: 'normal', workoutFamilyId: 'strength-control', workoutFamilyVersion: 3, constructionPolicy: POLICY, random: random(362)});
  assert.equal('constructionPolicy' in normal, false);
});

test('the changeover model uses the player’s own section and block transitions', () => {
  const timeline = app.buildGeneratedTimeline(mixed(362));
  const sections = timeline.filter(phase => phase.kind === 'transition' && ['rampup', 'main'].includes(phase.section));
  assert.ok(sections.length >= 2);
  for (const phase of sections) assert.equal(phase.seconds, G.SECTION_TRANSITION_SECONDS);
  for (const phase of timeline.filter(phase => phase.kind === 'block-transition')) assert.equal(phase.seconds, G.BLOCK_TRANSITION_SECONDS);
  assert.match(fs.readFileSync(path.join(__dirname, '../js/rampup-ui.js'), 'utf8'), /section:'main',seconds:3,label:rampup\.length\?'Ramp-up complete'/);
});

test('the Generator screen asks for the policy only for Easy and explains an infeasible Easy plan honestly', () => {
  const screen = loadAppContext(new Map(), {rampupUi: true}), run = code => vm.runInContext(code, screen);
  run(`Math.random=(${random.toString()})(105);state.ownedEquipment=[];Object.assign(generatorState,{duration:20,focus:'balanced',bodyFocus:'full-body',difficulty:'easy'});generateWorkout();`);
  assert.deepEqual(plain(run('generatorState.workout.constructionPolicy')), STAMP);
  run(`generatorState.difficulty='normal';generateWorkout();`);
  assert.equal(run('generatorState.workout.constructionPolicy'), undefined);
  // Only offers that carry their checked workout count; a bare suggestion is never shown as a choice.
  const offer = {code: 'change-duration', field: 'duration', value: 30, workout: {duration: 30}};
  assert.equal(screen.easyFailureMessage({reason: 'catalogue-infeasible', adjustments: [offer]}), "The exercises available with your equipment can't build every part of an Easy workout. Choose a checked workout below, or change your settings.");
  assert.equal(screen.easyFailureMessage({reason: 'search-limit', adjustments: [{code: 'change-duration', field: 'duration', value: 30}]}), "We couldn't put together an Easy workout with these settings. No complete alternative workout could be built with these settings either.");
});
