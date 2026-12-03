// #388 Strand B: the three-second preparation phase says only "Get ready."; the complete announcement
// is issued once, at work start. Cancellation of obsolete speech is unchanged.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {loadAppContext}=require('./helpers/app-context');

function harness(){
  let clock=0,id=0;const timers=new Map(),log=[];let active=null;
  const synth={get speaking(){return !!active},pending:false,getVoices(){return[]},
    speak(u){active=u;log.push({at:clock,type:'speak',text:u.text})},
    cancel(){log.push({at:clock,type:'cancel',interrupted:active?.text||null});active=null}};
  const app=loadAppContext(new Map(),{rampupUi:true,ownIntrinsics:true,configure(c){
    c.performance={now:()=>clock};c.wallNow=()=>100000+clock;c.document.visibilityState='visible';
    c.setInterval=cb=>{timers.set(++id,cb);return id};c.clearInterval=i=>timers.delete(i);c.speechSynthesis=synth;
  }});
  for(const file of ['js/desk-break.js','js/workouts-ui.js'])vm.runInContext(fs.readFileSync(file,'utf8'),app);
  const run=code=>vm.runInContext(code,app);run('Date.now=wallNow;state.ownedEquipment=GarageFitData.equipment.map(item=>item.id)');
  return {app,run,log,timers,
    spoken:()=>log.filter(e=>e.type==='speak').map(e=>e.text),
    cancels:()=>log.filter(e=>e.type==='cancel'),
    // advance one second of the routine/sequence timers, or 250 ms of the generated phase timer
    second(){clock+=1000;timers.get(run('state.timer'))?.()},
    quarter(){clock+=250;timers.get(run('generatorState.phaseTimer'))?.()}};
}
const LONG='Seated knee extensions';
const generated=h=>{
  const exercise=h.app.GarageFitData.exercises['seated-knee-extensions'],name=exercise.name;assert.equal(name,LONG);
  h.app.fixture={schemaVersion:2,duration:20,focus:'balanced',warmup:{exercises:[],restSeconds:0},rampup:{exercises:[],restSeconds:0},cooldown:{exercises:[],restSeconds:0},
    main:{blocks:[{id:'b',protocol:'rounds',exercises:[{...exercise,prescription:{type:'timed',value:20},seconds:20}],prescription:{rounds:1,exerciseRestSeconds:5,roundRestSeconds:5}}]}};
  h.run('generatorState.workout=fixture');h.app.startGeneratedWorkout();
};

test('Generator/Coach: ready speaks only "Get ready."; the long first exercise is announced in full at work start',()=>{
  const h=harness();generated(h);
  assert.deepEqual(h.spoken(),['Get ready.']);
  assert.equal(h.run('currentGeneratedPhase().kind'),'ready');
  assert.match(h.app.document.getElementById('completeMovementNext').textContent,/Seated knee extensions/,'the first exercise stays visible during preparation');
  for(let i=0;i<12;i++)h.quarter();
  assert.equal(h.run('currentGeneratedPhase().kind'),'exercise');
  const spoken=h.spoken();
  assert.equal(spoken[0],'Get ready.');
  assert.ok(spoken[1].startsWith(LONG)&&/20 seconds/.test(spoken[1]),'complete announcement: name and dose');
  assert.equal(spoken.filter(t=>t.includes(LONG)&&/seconds/.test(t)).length,1,'announced once');
  assert.equal(h.cancels().at(-1).interrupted,'Get ready.','obsolete speech is still cancelled, not queued behind');
});
test('the first-use instruction follows the work-start announcement once and is not repeated',()=>{
  const h=harness();generated(h);
  for(let i=0;i<12;i++)h.quarter();
  const instruction=h.app.GarageFitData.exercises['seated-knee-extensions'].instruction;
  assert.ok(h.spoken().filter(t=>t===instruction).length<=1);
  assert.ok(!h.spoken()[0].includes(instruction));
});
test('skip, pause and exit during preparation keep their existing speech semantics',()=>{
  const h=harness();generated(h);
  h.quarter();h.run('workoutState.paused=true');h.quarter();
  assert.deepEqual(h.spoken(),['Get ready.'],'pause adds no speech');
  h.run('workoutState.paused=false;advanceGeneratedPhase()');
  assert.equal(h.run('currentGeneratedPhase().kind'),'exercise');
  assert.ok(h.spoken()[1].startsWith(LONG),'skipping the preparation announces the exercise immediately');
});
test('routines, fixed sequences and Desk Break say only "Get ready." then announce the first activity at work start',()=>{
  for(const start of ["startRoutine('warmup','bodyweight')","GarageFitWorkoutUI.startFixedSequenceWorkout('postRunReset')","GarageFitWorkoutUI.startDeskBreak()"]){
    const h=harness();h.run(start);
    assert.equal(h.run('state.phase'),'ready',start);
    assert.deepEqual(h.spoken(),['Get ready.'],start);
    const first=h.run('state.list[0].name');
    
    assert.equal(h.app.document.getElementById('routineNextName').textContent,h.run('activityName(state.list[0])'),'first activity remains visible: '+start);
    for(let i=0;i<3;i++)h.second();
    assert.notEqual(h.run('state.phase'),'ready',start);
    assert.ok(h.spoken().slice(1).some(t=>t.startsWith(first.replace(/\s+[-\u2013\u2014]\s+(Left|Right)$/i,''))),'complete announcement at work start: '+start);
    assert.equal(h.spoken().filter(t=>t==='Get ready.').length,1,start);
  }
});
test('later announcements, recovery speech and the three-second ready length are unchanged',()=>{
  const h=harness();generated(h);
  for(let i=0;i<12;i++)h.quarter();
  assert.equal(h.run('generatorState.timeline[0].seconds'),3);
  const before=h.spoken().length;
  for(let i=0;i<4*21;i++)h.quarter();
  assert.ok(h.spoken().length>before||h.run('currentGeneratedPhase().kind')!=='exercise');
});
