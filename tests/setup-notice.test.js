// #449 DEC2: the contextual "Before you start" notice in Generator, Coach and standalone previews.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {loadAppContext} = require('./helpers/app-context');
const {pilot} = require('./helpers/coach-pilot');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const random = seed => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const BRACED_WALL = 'Secure a sturdy chair against a wall, with clear space beside it.';

test('the reviewed household mapping names real exercises and covers every published movement-room drill', () => {
  const app = loadAppContext();
  const {HOUSEHOLD_SETUP} = app.GarageFitEquipmentCues, catalogue = app.GarageFitData.exercises;
  assert.equal(HOUSEHOLD_SETUP.version, 1);
  const lists = Object.entries(HOUSEHOLD_SETUP).filter(([key]) => key !== 'version');
  assert.deepEqual(lists.map(([key]) => key), ['bracedChair', 'chair', 'wall', 'wallOrCounter', 'holdSupport', 'movementRoom']);
  const all = lists.flatMap(([, ids]) => [...ids]);
  for (const id of all) assert.ok(catalogue[id], id);
  assert.equal(new Set(all).size, all.length, 'each exercise has one reviewed setup');
  const roomFlags = [...read('data/athletic-membership.js').matchAll(/\['([a-z0-9-]+)',\s*\[[^\]]*\],\s*true/g)].map(match => match[1]);
  assert.ok(roomFlags.length >= 10);
  for (const id of roomFlags) assert.ok(HOUSEHOLD_SETUP.movementRoom.includes(id), id + ' requires movement room');
  // Chair, wall and support entries describe what the instruction itself asks for.
  for (const id of HOUSEHOLD_SETUP.bracedChair) assert.match(catalogue[id].instruction, /chair|bench/i, id);
  for (const id of HOUSEHOLD_SETUP.wall) assert.match(catalogue[id].instruction, /wall/i, id);
  for (const id of HOUSEHOLD_SETUP.holdSupport) assert.match(catalogue[id].instruction, /hold|support|wall|chair/i, id);
});

test('notice sentences: none, one and several, in a fixed order, from exact ids only', () => {
  const {householdSetup} = loadAppContext().GarageFitEquipmentCues;
  const ids = (...list) => plain(householdSetup(list.map(id => ({id}))));
  assert.deepEqual(ids(), []);
  assert.deepEqual(ids('push-up', 'air-squat', 'plank'), []);
  assert.deepEqual(ids('wall-sit'), ['Leave clear space by a wall.']);
  assert.deepEqual(ids('standing-lat-stretch'), ['Find a stable wall or fixed counter.']);
  assert.deepEqual(ids('standing-lat-stretch', 'wall-sit'), ['Leave clear space by a wall.'], 'a wall covers wall-or-counter');
  assert.deepEqual(ids('seated-knee-extensions'), ['Have a stable chair ready.']);
  assert.deepEqual(ids('chair-triceps-dips'), ['Secure a sturdy chair against a wall.']);
  assert.deepEqual(ids('bear-crawl', 'leg-swings-side', 'wall-sit', 'chair-triceps-dips', 'seated-knee-extensions'),
    [BRACED_WALL, 'Have something sturdy to hold for balance.', 'Clear room to move.']);
  assert.deepEqual(plain(householdSetup(['wall-sit'])), ['Leave clear space by a wall.'], 'plain ids work too');
});

test('the notice fills its own status element in place, hides when nothing applies and replaces stale content', () => {
  const app = loadAppContext(), preview = app.GarageFitWorkoutPreview;
  const element = app.document.createElement('p');
  const text = () => element.children.map(child => child.textContent);
  assert.deepEqual(plain(preview.setupNotice(element, [{id: 'wall-sit'}, {id: 'bear-crawl'}])), ['Leave clear space by a wall.', 'Clear room to move.']);
  assert.equal(element.classList.contains('hidden'), false);
  assert.deepEqual(text(), ['Before you start', 'Leave clear space by a wall. Clear room to move.']);
  assert.deepEqual(element.children.map(child => child.className), ['workout-setup-heading', 'workout-setup-detail']);
  preview.setupNotice(element, [{id: 'leg-swings-side'}]);
  assert.deepEqual(text(), ['Before you start', 'Have something sturdy to hold for balance.']);
  assert.deepEqual(plain(preview.setupNotice(element, [{id: 'push-up'}])), []);
  assert.equal(element.classList.contains('hidden'), true);
  assert.deepEqual(text(), []);
  // Static markup: a polite status region (no focus move), hidden until something applies.
  assert.match(read('index.html'), /<p class="equipment-note workout-setup-preview hidden" id="generatorSetupNotice" role="status"><\/p>/);
  assert.match(read('js/workouts-ui.js'), /<p class="equipment-note workout-setup-preview hidden" id="fixedSetupNotice" role="status"><\/p>/);
  assert.match(read('js/coach-ui.js'), /setup\.setAttribute\('role','status'\)/);
  assert.doesNotMatch(read('js/workout-preview.js').match(/function setupNotice[\s\S]*?\n  }/)[0], /focus/);
});

test('the Generator preview recomputes the notice from the played plan after generation, swaps and regeneration', () => {
  const app = loadAppContext(new Map(), {rampupUi: true}), run = code => vm.runInContext(code, app);
  const shown = () => plain(run(`(()=>{const n=document.getElementById('generatorSetupNotice');return n.classList.contains('hidden')?[]:n.children.map(c=>c.textContent)})()`));
  const expected = () => { const tasks = plain(app.GarageFitEquipmentCues.householdSetup(app.GarageFitWorkoutPreview.timelineExercises(run('buildGeneratedTimeline(generatorState.workout)')))); return tasks.length ? ['Before you start', tasks.join(' ')] : []; };
  run(`Math.random=(${random.toString()})(105);state.ownedEquipment=[];Object.assign(generatorState,{duration:20,focus:'balanced',bodyFocus:'full-body',difficulty:'easy'});generateWorkout();`);
  const seen = new Set();
  for (let step = 0; step < 6; step++) {
    assert.deepEqual(shown(), expected(), 'step ' + step);
    seen.add(JSON.stringify(shown()));
    if (step % 2) run('generateWorkout()'); else run('swapGeneratedExercise(0,0)');
  }
  // A plan that changes to wall work shows it; a plan without reviewed setup hides the notice.
  run(`generatorState.workout.main.blocks[0].exercises[0]={...CATALOGUE['wall-sit'],prescription:generatorState.workout.main.blocks[0].exercises[0].prescription};renderGeneratedPreview();`);
  assert.ok(shown()[1].includes('Leave clear space by a wall.') || shown()[1].includes(BRACED_WALL));
  assert.deepEqual(shown(), expected());
});

test('the Coach preview shows the notice for the prepared plan and recomputes it after Easy today', async () => {
  const p = pilot(new Map(), 'general-fitness', 3, {rampupUi: true});
  p.run(`state.ownedEquipment=['dumbbells','kettlebell'];
    function nodes(id){const visit=node=>[node,...(node.children||[]).flatMap(visit)];return visit(document.getElementById(id));}
    function action(label,id='coachContent'){return nodes(id).find(node=>(node.attributes?.['aria-label']===label||node.textContent===label)&&node.onclick);}
    function field(label){return nodes('coachContent').find(node=>node.attributes?.['aria-label']===label);}`);
  await p.run('coachUI.open()');
  const click = label => p.run(`action(${JSON.stringify(label)}).onclick()`);
  await click('General Fitness'); await click('Start programme');
  const notice = () => plain(p.run(`(()=>{const n=nodes('coachPreviewContent').find(node=>String(node.className).includes('workout-setup-preview'));return n&&!n.classList.contains('hidden')?{role:n.attributes.role,text:n.children.map(c=>c.textContent)}:null})()`));
  const expected = () => { const workout = p.run('coachUI.controller.snapshot().preview.workout'); const tasks = plain(p.app.GarageFitEquipmentCues.householdSetup(p.app.GarageFitWorkoutPreview.timelineExercises(p.app.buildGeneratedTimeline(workout)))); return tasks.length ? {role: 'status', text: ['Before you start', tasks.join(' ')]} : null; };
  await click('View today’s workout');
  assert.ok(p.run('coachUI.controller.snapshot().preview.workout'));
  assert.deepEqual(notice(), expected());
  const first = p.run('coachUI.controller.snapshot().preview.workout.id');
  // Back on Coach home, Adjust today → Easy today prepares a new plan; its preview has its own notice.
  await p.run('coachUI.open()');
  p.run("const adjust=nodes('coachContent').find(node=>node.id==='coachAdjustToday');adjust.open=true;adjust.ontoggle();");
  p.run("field('Easy today').checked=true"); await p.run("field('Easy today').onchange()");
  await click('View today’s workout');
  assert.equal(p.run('coachUI.controller.snapshot().preview.today.easyToday'), true);
  assert.notEqual(p.run('coachUI.controller.snapshot().preview.workout.id'), undefined);
  assert.deepEqual(notice(), expected(), 'notice follows the Easy today plan');
  // A preview swap re-renders from the edited plan.
  await p.run(`action('Edit Workout','coachPreviewContent').onclick()`);
  const swaps = p.run("nodes('coachPreviewContent').filter(node=>node.className==='swap-btn').length");
  assert.ok(swaps > 0);
  for (let index = 0; index < Math.min(swaps, 4); index++) {
    await p.run(`nodes('coachPreviewContent').filter(node=>node.className==='swap-btn')[${index}].onclick()`);
    assert.deepEqual(notice(), expected(), 'after swap ' + index);
  }
  assert.ok(first);
});

test('standalone details disclose setup for the exact listed plan; the Bodyweight Circuit itself is unchanged', () => {
  const app = loadAppContext(new Map()), run = code => vm.runInContext(code, app);
  for (const file of ['js/desk-break.js', 'js/workouts-ui.js']) vm.runInContext(read(file), app, {filename: file});
  run(`document.querySelector=()=>null;document.getElementById('bottomNav').parentNode={insertBefore(){}};GarageFitWorkoutUI.install();`);
  const shown = () => plain(run(`(()=>{const n=document.getElementById('fixedSetupNotice');return n.classList.contains('hidden')?[]:n.children.map(c=>c.textContent)})()`));
  const listed = id => { const tasks = plain(app.GarageFitEquipmentCues.householdSetup(app.GarageFitWorkoutUI.detailDefinition(id).exercises)); return tasks.length ? ['Before you start', tasks.join(' ')] : []; };
  app.GarageFitWorkoutUI.openWorkoutDetail('sevenMinute');
  assert.deepEqual(shown(), ['Before you start', BRACED_WALL]);
  const circuit = plain(app.GarageFitWorkoutUI.detailDefinition('sevenMinute'));
  assert.equal(circuit.format, '7 min timed circuit');
  assert.equal(circuit.description, '12 movements · 30s work · 10s rest');
  assert.deepEqual(circuit.exercises.map(exercise => exercise.id), plain(app.GarageFitData.fixedWorkouts.sevenMinute));
  assert.ok(circuit.exercises.every(exercise => exercise.target === '30 sec'));
  for (const id of ['abBlast', 'workout300', 'lowImpact', 'postRunReset']) {
    app.GarageFitWorkoutUI.openWorkoutDetail(id);
    assert.deepEqual(shown(), listed(id), id);
  }
  app.GarageFitWorkoutUI.openWorkoutDetail('lowImpact');
  for (const minutes of [10, 15, 30]) { app.GarageFitWorkoutUI.selectLowImpactDuration(minutes); assert.deepEqual(shown(), listed('lowImpact'), 'Low Impact ' + minutes); }
  app.GarageFitWorkoutUI.openWorkoutDetail('sevenMinute');
  app.GarageFitWorkoutUI.openWorkoutDetail('abBlast');
  assert.deepEqual(shown(), listed('abBlast'), 'no stale setup from the previous detail');
});
