'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {webcrypto:crypto} = require('node:crypto');
const root = path.resolve(process.argv[2]);
const {loadAppContext} = require(path.join(root,'tests/helpers/app-context'));
const idle = () => new Promise(setImmediate);

function harness(online = false) {
  const timers = new Map(), listeners = {}, requests = [];
  let id = 0, now = 10000, media = null, rejectStart = false;
  const bridge = {
    attach: async () => ({}),
    async command({action,run,track}) {
      requests.push(action);
      if (action === 'start') {
        if (rejectStart) throw Error('No voice');
        const score = JSON.parse(track);
        assert.ok(score.clips.every(c=>c.at < c.until && c.until <= score.duration));
        media = {run, score, status:'playing', position:0};
      }
      if (action === 'end') return {};
      assert.equal(media.run,run);
      if (action === 'pause' && media.status === 'playing') media.status='paused';
      if (action === 'resume') media.status='playing';
      return {...media};
    }
  };
  const app=loadAppContext(new Map(),{ownIntrinsics:true, rampupUi:true, configure(c){
    c.crypto=crypto;
    c.Capacitor={isNativePlatform:()=>true,Plugins:{WorkoutAudio:bridge}};
    c.navigator.onLine=online;
    c.navigator.audioSession={type:'auto'};
    c.document.visibilityState='visible';
    c.document.addEventListener=(event,fn)=>{(listeners[event]??=[]).push(fn)};
    c.performance={now:()=>now};
    c.setInterval=(fn,ms)=>{timers.set(++id,{fn,ms});return id};
    c.clearInterval=key=>timers.delete(key);
    c.clearTimeout=c.clearInterval;
    c.setTimeout=(fn,ms)=>{const key=c.setInterval(()=>{timers.delete(key);fn()},ms);return key};

  }});
  const run=code=>vm.runInContext(code,app);
  run('Date.now=performance.now');
  for (const script of ['picksetgo-native-safety','workout-audio','workouts-ui']) {
    run(fs.readFileSync(path.join(root,'js',script+'.js'),'utf8'));
  }
  function visible(value) {
    app.document.visibilityState=value?'visible':'hidden';
    for (const fn of listeners.visibilitychange) fn();
  }
  async function sample(position, status='playing') {
    now+=5000;
    Object.assign(media,{position,status});
    for (const {fn,ms} of [...timers.values()]) if(ms===200) fn();
    await idle();
  }
  function generate() {
    run(`generatorState.workout=GarageFitGenerator.generate({catalogue:GarageFitData.exercises,
      duration:20,focus:'balanced',equipment:[],random:(seed=>()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;})(1)});
      startStandaloneGeneratedWorkout();`);
  }
  return {run,app,requests,visible,sample,generate,hideReady(){for(const t of [...timers.values()])if(t.ms===3000)t.fn()},advance(ms){now+=ms},get media(){return media},unavailable(){rejectStart=true}};
}

async function generated(online) {
  const h=harness(online);
  h.generate(); await idle();
  assert.ok(h.media);
  const banner=h.app.document.getElementById('workoutAudioStatus');
  assert.equal(banner.hidden,false);
  h.hideReady();
  assert.equal(banner.hidden,true);
  assert.match(h.media.score.clips[1].text,/Seated knee extensions/);
  assert.ok(h.media.score.ticks.includes(22));
  h.visible(false);
  h.app.pickSetGoNativeSafety.interrupt('scene-inactive');
  await h.sample(30);
  assert.equal(h.run('generatorState.timelineIndex'),0);
  h.visible(true); await idle();
  assert.equal(h.run('generatorState.timelineIndex'),3);
  assert.equal(h.run('generatorState.tracker.performedWork().length'),1);
  assert.equal(h.run('currentWorkoutElapsedMs()'),30000);
  await h.sample(30,'paused');
  assert.equal(h.run('workoutState.paused'),true);
  h.app.toggleWorkoutPause(); await idle();
  assert.equal(h.run('workoutState.paused'),false);
  await h.sample(30);
  assert.equal(h.run('generatorState.tracker.performedWork().length'),1);
  h.app.openExitDialog('workout');await idle();
  assert.equal(h.run('exitState.type'),'workout');
  h.app.cancelExit();
  assert.equal(h.run('workoutState.paused'),true);
  h.app.toggleWorkoutPause();await idle();
  h.app.openExitDialog('workout');await idle();
  h.app.confirmExitChoice();await idle();
  assert.equal(h.app.workoutAudio.owns(),false);
  assert.equal(h.requests.at(-1),'end');
  assert.equal(h.run('generatorState.tracker'),null);
}

async function skipWithMusic() {
  const h=harness(true);
  h.generate(); await idle();
  await h.sample(8);
  h.advance(500);
  const index=h.run('generatorState.timelineIndex');
  h.run('unlockAudio({isTrusted:true}); completeWorkoutMovement()');
  await idle();
  assert.equal(h.run('generatorState.timelineIndex'),index+1);
  assert.equal(h.app.navigator.audioSession.type,'auto','Next must not activate WebKit playback');
  assert.equal(h.requests.filter(x=>x==='start').length,2);
}

async function gate() {
  const h=harness();
  h.run(`generatorState.workout={id:'manual-test',focus:'balanced',duration:1,
    warmup:{exercises:[],restSeconds:0,estimatedSeconds:0},
    rampup:{exercises:[],restSeconds:0,estimatedSeconds:0},
    cooldown:{exercises:[],restSeconds:0,estimatedSeconds:0},
    main:{blocks:[{protocol:'rounds',prescription:{rounds:1,exerciseRestSeconds:8,roundRestSeconds:0},
      exercises:[CATALOGUE['wall-sit'],CATALOGUE['air-squat'],CATALOGUE['wall-sit']]}]}};
    startStandaloneGeneratedWorkout()`);
  await idle();
  assert.equal(h.media.score.duration,45);
  await h.sample(41);
  assert.equal(h.run('currentGeneratedPhase().kind'),'rest');
  await h.sample(45,'finished');
  assert.equal(h.run('currentGeneratedPhase().exercise.id'),'air-squat');
  assert.equal(h.run('generatorState.tracker.performedWork().length'),1);
  assert.equal(h.run('currentWorkoutElapsedMs()'),41000);
  assert.equal(h.app.workoutAudio.owns(),false);
  h.visible(false);
  h.advance(25000);
  h.visible(true);
  assert.equal(h.run('workoutState.paused'), true);
  assert.equal(h.run('currentWorkoutElapsedMs()'),41000);
  h.app.toggleWorkoutPause();
  for (let second=0;second<5;second++) {
    h.advance(1000);
    h.app.renderWorkoutElapsed();
  }
  h.run('unlockAudio({isTrusted:true}); completeWorkoutMovement()');
  assert.equal(h.app.navigator.audioSession.type,'auto','Rep confirmation must leave other audio alone');
  await idle();
  assert.equal(h.requests.filter(x=>x==='start').length,2);
  assert.equal(h.run('generatorState.tracker.performedWork().length'),2);
  await h.sample(h.media.score.duration,'finished');
  assert.equal(h.run('currentScreen'),'done');
  assert.equal(h.run('workoutState.elapsedMs'),84000);
  const results=await h.run('GarageFitCoachStore.createStore(localStorage).listSessionResults()');
  assert.equal(results.results.length,1);
  assert.equal(results.results[0].performedWork.length,3);
}

async function routines() {
  for (const start of ['startSevenMinuteWorkout()', "startPreferredRoutine('warmup')", "startPreferredRoutine('cooldown')"]) {
    const h=harness();
    h.run(start);await idle();
    assert.ok(h.media,start);
    await h.sample(4);
    assert.equal(h.run('state.phase'),'work');
    h.app.togglePause();await idle();
    assert.equal(h.run('state.paused'),true);
    h.app.togglePause();await idle();
    h.visible(false);await h.sample(h.media.score.duration,'finished');
    h.visible(true);await idle();
    assert.equal(h.run('currentScreen'),'done');
    assert.equal(h.app.workoutAudio.owns(),false);
  }
}

async function standalone() {
  const h=harness();
  h.run("GarageFitWorkoutUI.startFixedSequenceWorkout('postRunReset')");
  await idle();
  assert.equal(h.media.score.duration,367);
  await h.sample(20);
  h.visible(false);await h.sample(367,'finished');h.visible(true);await idle();
  assert.equal(h.run('currentScreen'),'done');
  const results=await h.run('GarageFitCoachStore.createStore(localStorage).listSessionResults()');
  assert.equal(results.results.length,1);
  assert.equal(results.results[0].performedWork.length,10);
  assert.equal(results.results[0].actualDurationSeconds,363);
}

async function coach() {
  const h=harness();
  h.run(`state.ownedEquipment=['dumbbells'];
    function clickCoach(id,label) {
      const visit=node=>node.textContent===label&&node.onclick?node:(node.children||[]).map(visit).find(Boolean);
      return visit(document.getElementById(id)).onclick();
    }`);
  await h.run("coachUI.controller.start(GarageFitData.programmes['general-strength-4w'][1], state.ownedEquipment)");
  await h.run('coachUI.open()');
  await h.run("clickCoach('coachContent','View today’s workout')");
  await h.run("clickCoach('coachPreviewContent','Start workout')");
  await idle();
  assert.ok(h.media);
  await h.sample(6);
  h.app.openExitDialog('workout');await idle();
  await h.run('confirmExitChoice()');
  await h.run("coachUI.saveFeedback('hard')");
  const results=h.run('coachUI.controller.snapshot().results');
  assert.equal(results.length,1);
  assert.equal(results[0].actualDurationSeconds,6);
  assert.equal(results[0].performedWork[0].sets[0].seconds,3);
  assert.equal(h.run('coachUI.controller.snapshot().state.meaningfulSessionsCompleted'),0);
}

(async()=>{
  await generated(true); await generated(false);
  await gate(); await skipWithMusic(); await routines(); await standalone(); await coach();
  const h=harness(); h.generate(); await idle();
  await h.sample(8); await h.sample(7);
  assert.equal(h.run('workoutState.paused'),true);
  assert.equal(h.run('currentWorkoutElapsedMs()'),8000);
  const f=harness(); f.unavailable(); f.generate(); await idle();
  assert.equal(f.app.workoutAudio.owns(),false);
  assert.ok(f.run('generatorState.phaseTimer'));
  console.log('Passed background simulation, manual gate, completion, interrupted replay position, exit, routines, Coach, failure and fallback.');
})().catch(error=>{console.error(error);process.exitCode=1});
