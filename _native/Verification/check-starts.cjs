// Run with a temporary copy of the staged public folder containing upstream/tests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const web = path.resolve(process.argv[2]);
const {loadAppContext} = require(path.join(web, 'tests/helpers/app-context'));
const safety = fs.readFileSync(path.join(web, 'js/picksetgo-native-safety.js'), 'utf8');
assert.doesNotMatch(fs.readFileSync(path.join(web, 'index.html'), 'utf8'), /mob4|Start background coaching sample/i);

async function exercise(online, mode) {
  let time = 10000, id = 0, contexts = 0;
  const timers = new Map();
  const app = loadAppContext(new Map(), {ownIntrinsics:true, rampupUi:true, configure(c) {
    c.Capacitor = {isNativePlatform: () => true};
    c.navigator.onLine = online;
    c.document.visibilityState = 'visible';
    c.navigator.audioSession = {type:'auto'};
    c.AudioContext = class {
      constructor() {
        assert.equal(c.navigator.audioSession.type, 'playback');
        contexts++;
        this.state = 'running';
      }
      get currentTime() { return time / 1000; }
      createOscillator() { return {frequency:{}, connect(){}, start(){}, stop(){}}; }
      createGain() { return {connect(){}, gain:{setValueAtTime(){}, exponentialRampToValueAtTime(){}}}; }
    };
    c.performance = {now: () => time};
    c.setInterval = (fn, ms) => { timers.set(++id, {fn, ms, next: time + ms}); return id; };
    c.clearInterval = key => timers.delete(key);
  }});
  const run = code => vm.runInContext(code, app);
  run('Date.now = performance.now');
  run(safety);
  async function advance(ms) {
    for (let end = time + ms; time < end;) {
      time += 250;
      for (const timer of timers.values()) if (timer.next <= time) {
        timer.next += timer.ms;
        timer.fn();
        await new Promise(setImmediate);
      }
    }
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    app.unlockAudio({isTrusted:true});
    if (mode === 'routine') app.startSevenMinuteWorkout();
    else if (mode === 'fixed') app.startResolvedFixedWorkout(app.GarageFitData.fixedWorkouts.cindy);
    else if (mode === 'coach') {
      if (!attempt) {
        run(`state.ownedEquipment = ['dumbbells'];
          function clickCoach(id, label) {
            const visit = node => node.textContent === label && node.onclick
              ? node : (node.children || []).map(visit).find(Boolean);
            return visit(document.getElementById(id)).onclick();
          }`);
        await run("coachUI.controller.start(GarageFitData.programmes['general-strength-4w'][1], state.ownedEquipment)");
      }
      await run('coachUI.open()');
      await run("clickCoach('coachContent','View today’s workout')");
      await run("clickCoach('coachPreviewContent','Start workout')");
      assert.equal(app.isCoachPlayer(), true);
    } else {
      run(`generatorState.workout = GarageFitGenerator.generate({
        catalogue:GarageFitData.exercises, duration:20, focus:'balanced', equipment:[],
        random:(seed=>()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;})(1)
      })`);
      app.startStandaloneGeneratedWorkout();
    }
    // Hold the real Coach ready-phase write until the native check begins.
    let releaseSave;
    if (mode === 'coach') {
      const controller = run('coachUI');
      const record = controller.record;
      controller.record = async (...args) => {
        controller.record = record;
        await new Promise(resolve => { releaseSave = resolve; });
        return record(...args);
      };
    }
    await advance(3000);
    if (mode === 'generator') {
      assert.equal(app.currentWorkoutElapsedMs(), 3000);
      assert.equal(app.currentGeneratedPhase().exercise.id, 'seated-knee-extensions');
      assert.equal(run('generatorState.remaining'), 20);
    }
    // A competing native session arrives at the first work cue. Queue the
    // observation after the next player tick, including a duplicate notice.
    const originalTimeout = app.setTimeout;
    const observations = [];
    app.setTimeout = (fn, ms) => ms === 150 ? observations.push(fn) : originalTimeout(fn, ms);
    app.pickSetGoNativeSafety.verifyAudio();
    app.pickSetGoNativeSafety.verifyAudio();
    assert.equal(observations.length, 1);
    if (mode === 'coach') {
      releaseSave();
      await new Promise(setImmediate);
      assert.equal(app.currentGeneratedPhase().kind, 'ready');
    }
    await advance(250);
    observations.shift()();
    app.setTimeout = originalTimeout;
    assert.match(app.pickSetGoNativeSafety.diagnostics().at(-1), /audio-clock-verified/);
    await advance(2750);
    assert.equal(app.pickSetGoNativeSafety.blocked(), false);
    if (mode === 'routine') assert.equal(run('state.phase'), 'work');
    else {
      assert.equal(app.currentWorkoutElapsedMs(), 6000);
      if (mode !== 'fixed') {
        assert.equal(app.currentGeneratedPhase().kind, 'exercise');
        assert.equal(run('generatorState.remaining'), app.currentGeneratedPhase().seconds - (mode === 'coach' ? 2.75 : 3));
      }
    }
    if (mode === 'generator' && attempt !== 1) {
      const occurrence = app.currentGeneratedPhase().occurrenceId;
      await advance(17000);
      const work = run('generatorState.tracker.performedWork()');
      assert.equal(work.length, 1);
      assert.equal(work[0].occurrenceId, occurrence);
      assert.equal(work[0].sets[0].seconds, 20);
      assert.equal(app.currentWorkoutElapsedMs(), 23000);
    }
    if (mode === 'coach') await advance(250); // Three measured seconds after the deferred phase start.
    if (attempt === 1) {
      app.pickSetGoNativeSafety.interrupt('scene-inactive');
      await advance(5000);
      assert.equal(app.pickSetGoNativeSafety.blocked(), true);
      if (mode !== 'routine') assert.equal(app.currentWorkoutElapsedMs(), mode === 'coach' ? 6250 : 6000);
    }
    if (mode === 'coach') {
      run("openExitDialog('workout')");
      await run('confirmExitChoice()');
      await run("coachUI.saveFeedback('hard')");
      const results = run('coachUI.controller.snapshot().results');
      assert.equal(results.length, attempt + 1);
      assert.equal(results.filter(result => result.finalStatus === 'abandoned' && result.actualDurationSeconds === 6 &&
        result.performedWork.length === 1 && result.performedWork[0].sets[0].seconds === 3).length, attempt + 1);
    } else app.goHome();
    assert.equal(app.pickSetGoNativeSafety.blocked(), false);
  }
  assert.equal(contexts, 1);
  console.log(mode, {online}, 'passed three starts');
}
(async () => {
  for (const online of [true, false])
    for (const mode of ['generator','coach','fixed','routine']) await exercise(online, mode);
})().catch(error => {console.error(error); process.exitCode = 1;});
