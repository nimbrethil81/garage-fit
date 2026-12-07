const test = require('node:test');
const assert = require('node:assert/strict');
const {loadAppContext} = require('./helpers/app-context');
const {pilot} = require('./helpers/coach-pilot');
const tennis = 'tennis-conditioning';
const kit = ['kettlebell','dumbbells'];
const copy = value => JSON.parse(JSON.stringify(value));
function random(seed) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
}
const app = loadAppContext(new Map(),{ownIntrinsics:true}), G=app.GarageFitGenerator, F=app.GarageFitWorkoutFamilies;
const catalogue=app.GarageFitData.exercises;
const base={catalogue,workoutFamilyId:'athletic-movement',workoutFamilyVersion:7,emphasis:'directional-power',
  duration:30,difficulty:'normal',equipment:[],excludedImpact:['high'],excludedExerciseIds:['jumping-jacks','star-jumps']};
const generate=(options={},seed=7)=>G.generate({...base,...options,random:random(seed)});
const protectedIds = w => [...w.warmup.exercises,...w.rampup.exercises,...w.cooldown.exercises,...w.main.blocks.flatMap(b=>b.exercises)].map(e=>e.id);
const planned = w => copy(app.GarageFitSessionTracker.plannedWorkFromTimeline(app.buildGeneratedTimeline(w)));

test('only explicit v7 accepts directional power, with bounded canonical exclusions and published v6 defaults', () => {
  assert.deepEqual(Object.keys(app.GarageFitData.workoutFamilies['athletic-movement']),['1','2','3','4','5','6','7']);
  assert.equal(F.currentVersion('athletic-movement'),6);
  assert.deepEqual(copy(F.getDefinition('athletic-movement',7).styles.map(item=>item.id)),['directional-foundations','loaded-power']);
  const errors = [
    [{emphasis:undefined},'family-emphasis-required'],[{emphasis:'tennis'},'unsupported-family-emphasis'],
    [{workoutFamilyVersion:6},'unsupported-family-emphasis'],[{excludedExerciseIds:['missing-id']},'invalid-family-exclusions'],
    [{excludedExerciseIds:['bad id']},'invalid-family-exclusions'],[{excludedExerciseIds:['jumping-jacks','jumping-jacks']},'invalid-family-exclusions'],
    [{excludedExerciseIds:Object.keys(catalogue).slice(0,33)},'invalid-family-exclusions'],
    [{technicalPowerConfirmed:'true'},'invalid-family-context']
  ];
  for(const [configuration,code] of errors)assert.throws(()=>generate(configuration),error=>error.code===code);
  assert.throws(()=>G.generateFamilyReplan({...base,random:random(7)},[
    {workoutFamilyId:'athletic-movement',workoutFamilyVersion:7,emphasis:base.emphasis,rationale:'Purpose'},
    {workoutFamilyId:'cardio-conditioning',workoutFamilyVersion:2,emphasis:base.emphasis,rationale:'Unsupported'}
  ]),error=>error.code==='unsupported-family-emphasis');
  const fallback=G.generateFamilyReplan({...base,random:random(7),excludedExerciseIds:undefined,
    technicalPowerConfirmed:true,bodyPositions:['floor']},[
    {workoutFamilyId:'athletic-movement',workoutFamilyVersion:7,emphasis:base.emphasis,rationale:'Purpose'},
    {workoutFamilyId:'core-stability',workoutFamilyVersion:1,rationale:'Separate fallback'}
  ]);
  assert.equal(fallback.emphasis,undefined);
  assert.equal(fallback.familyReplan.replanned,true);
});

test('eligibility, variants and player timing hold across supported durations and difficulties', () => {
  for (const duration of [10,15,20,30,45]) for (const difficulty of ['easy','normal','hard']) {
    for (const settings of [
      {equipment:[],movementRoom:false},
      {equipment:kit,technicalPowerConfirmed:true,movementRoom:false},
      {equipment:kit,technicalPowerConfirmed:false,movementRoom:true},
      {equipment:kit,technicalPowerConfirmed:true,movementRoom:false,excludedImpact:['medium','high']}
    ]) {
      const onlyLow=settings.excludedImpact?.includes('medium');
      const w=generate({duration,difficulty,...settings},duration+7);
      const expected=settings.technicalPowerConfirmed&&difficulty!=='easy'&&!onlyLow?'loaded-power':'directional-foundations';
      assert.equal(w.familyStyleId,expected,JSON.stringify({duration,difficulty,settings}));
      assert.ok(w.estimatedSeconds<=duration*60);
      assert.ok(!protectedIds(w).some(id=>['jumping-jacks','star-jumps'].includes(id)));
      assert.ok(protectedIds(w).every(id=>!['high',...(onlyLow?['medium']:[])].includes(catalogue[id].impact)));
      assert.ok(G.validateFamilyWorkout(w).valid);
      const timeline=app.buildGeneratedTimeline(w);
      const seconds=timeline.slice(1).reduce((sum,phase)=>sum+(phase.seconds??
        (phase.estimatedSeconds||phase.exercise.estimatedSeconds/G.sideCount(phase.exercise))),0);
      assert.equal(seconds,w.estimatedSeconds);
      assert.ok(timeline.some(phase=>phase.section==='rampup'&&phase.kind==='exercise'));
      const power=planned(w).filter(item=>item.exerciseId==='kettlebell-swing');
      if(expected==='loaded-power'){
        assert.equal(power[0].section,'rampup');
        assert.equal(power[0].prescription.reps,4);
        assert.ok(power.slice(1).every(item=>item.section==='main'&&item.prescription.reps>=8&&item.prescription.seconds===null));
        assert.ok(w.main.blocks.find(b=>b.id==='directional-power').occurrenceRecoverySeconds.every(gap=>gap===75));
      } else assert.deepEqual(power,[]);
    }
  }
  assert.equal(generate({equipment:['kettlebell'],technicalPowerConfirmed:true}).familyStyleId,'loaded-power');
  assert.equal(generate({equipment:['dumbbells'],technicalPowerConfirmed:true}).familyStyleId,'directional-foundations');
  assert.equal(generate({equipment:kit}).familyStyleId,'directional-foundations');
  assert.throws(()=>generate({bodyPositions:['floor']}),error=>error.code==='family-not-feasible'&&error.reasons.length<=2);
  assert.ok(new Set([7,28,91,105].map(seed=>generate({},seed).main.blocks.map(block=>block.exercises.map(e=>e.id).join(',')).join('/'))).size>=3);
});

test('exclusions and suitability survive Main and preparation swaps and reject altered context/targets', () => {
  const initial=generate({equipment:kit,technicalPowerConfirmed:true});
  const exclusions=[initial.warmup.exercises.find(ex=>!G.kneeMobilityQualified(ex)).id,'kettlebell-swing',
    initial.cooldown.exercises[0].id,initial.main.blocks[1].exercises[0].id];
  const w=generate({equipment:kit,technicalPowerConfirmed:true,excludedExerciseIds:exclusions});
  assert.equal(w.familyStyleId,'directional-foundations');
  for(let i=0;i<w.main.blocks.length;i++)G.swap(w,i,0,{catalogue,equipment:kit,random:random(i+1)});
  G.swapPreparation(w,'warmup',0,{catalogue,equipment:kit,random:random(3)});
  assert.ok(protectedIds(w).every(id=>!exclusions.includes(id)));
  assert.ok(G.validateFamilyWorkout(copy(w)).valid);
  const edits=[
    candidate=>{candidate.familyConstraints.technicalPowerConfirmed=false;},
    candidate=>{candidate.familyConstraints.excludedExerciseIds=['kettlebell-swing'];},
    candidate=>{candidate.main.blocks.find(b=>b.id==='directional-power').occurrenceRecoverySeconds.fill(0);},
    candidate=>{candidate.main.blocks.find(b=>b.id==='directional-power').occurrenceTargets[0].plannedPrescription.value=4;},
    candidate=>{candidate.familyConstraints.excludedExerciseIds=[candidate.warmup.exercises[0].id,candidate.cooldown.exercises[0].id];},
    candidate=>{candidate.main.blocks.find(b=>b.id==='directional-footwork').familyContext.movementRoom=true;}
  ];
  for(const edit of edits){const candidate=copy(initial);edit(candidate); assert.equal(G.validateFamilyWorkout(candidate).valid,false);}
});

test('swing preparation rejects a one-second deadlift even when every estimate agrees', () => {
  const w=generate({equipment:kit,technicalPowerConfirmed:true});
  const deadlift=w.rampup.exercises.find(ex=>ex.id==='kettlebell-deadlift');
  assert.ok(G.validateFamilyWorkout(w).valid);
  const difference=deadlift.estimatedSeconds-1;
  deadlift.prescription.value=deadlift.estimatedSeconds=1;
  w.rampup.estimatedSeconds-=difference;
  w.estimatedSeconds-=difference;
  const invalid=G.validateFamilyWorkout(w);
  assert.ok(invalid.qualityIssues.includes('quality:phase-dose:rampup:kettlebell-deadlift'),JSON.stringify(invalid));
});

test('a dumbbell-only wood chop needs bounded unloaded rotational rehearsal', () => {
  const equipment=['dumbbells'], w=generate({equipment});
  const rotational=['standing-cross-body-reaches','standing-thoracic-rotation-with-reach'];
  assert.ok(w.main.blocks.some(block=>block.exercises.some(ex=>ex.id==='dumbbell-wood-chop')));
  const index=w.warmup.exercises.findIndex(ex=>rotational.includes(ex.id));
  assert.notEqual(index,-1,'the planned wood chop needs specific rotational preparation');
  const rehearsal=w.warmup.exercises[index], bounds=catalogue[rehearsal.id].warmupPrescription;
  assert.ok(rehearsal.prescription.value>=bounds.minValue&&rehearsal.prescription.value<=bounds.maxValue);
  const edited=copy(w), without=edited.warmup.exercises.splice(index,1)[0];
  edited.warmup.estimatedSeconds-=without.estimatedSeconds+edited.warmup.restSeconds;
  edited.estimatedSeconds-=without.estimatedSeconds+edited.warmup.restSeconds;
  assert.equal(G.validateFamilyWorkout(edited).valid,false);
  G.swapPreparation(w,'warmup',index,{catalogue,equipment,random:random(1)});
  assert.ok(rotational.includes(w.warmup.exercises[index].id),'swap keeps the required rehearsal');
  const restricted=generate({equipment,excludedExerciseIds:rotational});
  assert.ok(!restricted.main.blocks.some(block=>block.exercises.some(ex=>ex.id==='dumbbell-wood-chop')));
  assert.ok(G.validateFamilyWorkout(restricted).valid);
});

test('Coach starts the actual authorised future-adapter fallback and rejects an altered delivery', async () => {
  const p=pilot(new Map(),'general-fitness',3);
  await p.start();
  await p.run(`const futureEngine={...pilotEngine,planNextSession(...args){
    const plan=pilotEngine.planNextSession(...args);
    return {...plan,prescription:{...plan.prescription,workoutFamilyPlan:{bodyPositions:['floor'],technicalPowerConfirmed:true,candidates:[
      {workoutFamilyId:'athletic-movement',workoutFamilyVersion:7,emphasis:'directional-power',rationale:'Directional purpose'},
      {workoutFamilyId:'core-stability',workoutFamilyVersion:1,rationale:'Core work on the floor'}
    ]}}};
  }};
  const future=GarageFitCoachUI.createController({store:pilotStore,engine:futureEngine,catalogue:CATALOGUE,buildTimeline:buildGeneratedTimeline,
    clock:()=>pilotNow,id:prefix=>prefix+':future'+(++pilotId)});
  future.load();`);
  const preview=p.json('future.previewToday(pilotOptions)');
  assert.equal(preview.workout.workoutFamilyId,'core-stability');
  assert.equal(preview.workout.familyReplan.replanned,true);
  assert.equal(preview.workout.emphasis,undefined);
  p.run("future.snapshot().preview.workout.emphasis='directional-power'");
  await assert.rejects(p.run('future.begin()'),/no longer fits/);
  assert.equal(await p.run('pilotStore.loadSessionDraft()'),null);
  p.run("future.previewToday(pilotOptions).workout.familyConstraints.bodyPositions=['standing']");
  await assert.rejects(p.run('future.begin()'),/no longer fits/);
  assert.equal(await p.run('pilotStore.loadSessionDraft()'),null);
  p.run('future.previewToday(pilotOptions)');
  await p.run('future.begin()');
  const draft=await p.run('pilotStore.loadSessionDraft()');
  assert.equal(draft.workoutFamilyId,'core-stability');
  assert.equal(draft.workoutFamilyVersion,1);
});

function roleWorkout(version,role,context={},seed=7) {
  const p=pilot(new Map(),tennis,version);
  p.run(`const danContext=${JSON.stringify(context)}, danRole=${JSON.stringify(role)};
    const danState=pilotEngine.startProgramme(pilotDef,{programmeInstanceId:'tennis-adapt-test',equipment:['dumbbells','kettlebell'],
      programmeSettings:{sportId:'tennis',focus:'balanced',weeklyCoachFrequency:3}},pilotNow).state;
    const danToday={now:pilotNow,localDate:'2026-10-01',equipment:['dumbbells','kettlebell'],duration:30,prescriptionId:'next',...danContext};
    const danHistory=GarageFitTrainingHistory.createHistory([],CATALOGUE),danPolicy=GarageFitCoachTennisPolicy;
    const danPriorities=danPolicy.calculatePriorities({definition:pilotDef,catalogue:CATALOGUE,state:danState,history:danHistory,today:danToday});
    danPriorities.role=Object.values(pilotDef.sessionRoles).flat().find(item=>item.id===danRole);
    const danRx=danPolicy.buildPrescription({definition:pilotDef,catalogue:CATALOGUE,state:danState,history:danHistory,today:danToday,
      priorities:danPriorities,assessSessionPrescription:GarageFitGenerator.assessSessionPrescription});
    let danSeed=${seed}; const danWorkout=GarageFitGenerator.generate({catalogue:CATALOGUE,sessionPrescription:danRx,
      random:()=>{danSeed=(danSeed*1664525+1013904223)>>>0;return danSeed/4294967296;}});
    delete danWorkout.id;`);
  return p.json('({workout:danWorkout,rx:danRx})');
}

test('Tennis v11 changes only its usual Movement & Power role and preserves protective paths', () => {
  const [v10,v11] = [10,11].map(version=>app.GarageFitData.programmes[tennis][version]);
  assert.deepEqual(copy({...v11,version:10,movementFamilyPolicy:v10.movementFamilyPolicy}),copy(v10));
  for (const role of ['strength','movement-conditioning','conditioning-resilience']) {
    assert.deepEqual(roleWorkout(11,role),roleWorkout(10,role));
  }
  for(const context of [{easyToday:true},{sessionContext:{readiness:{value:'tired',localDate:'2026-10-01'}}},
    {avoidConstraints:[{requirementId:'test-avoid',exerciseId:'jumping-jacks',importance:'hard'}]}]){
    const prior=roleWorkout(10,'movement-power',context), next=roleWorkout(11,'movement-power',context);
    assert.equal(next.rx.workoutFamilyPlan,undefined);
    assert.deepEqual(next,prior);
  }
  const load=roleWorkout(11,'movement-power',{sessionContext:{technicalPowerConfirmed:true}});
  assert.equal(load.workout.familyStyleId,'loaded-power');
  assert.deepEqual(load.rx.workoutFamilyPlan.excludedExerciseIds.slice(0,2),['jumping-jacks','star-jumps']);
  assert.equal(roleWorkout(10,'movement-power').workout.workoutFamilyVersion,6);
});

test('cross-source mixed-dose evidence uses actual occurrences, preserves Athletic identity and records no rep seconds', () => {
  const p=pilot(new Map(),'general-fitness',3);
  const w=generate({equipment:kit,technicalPowerConfirmed:true});
  const main=planned(w).filter(item=>item.section==='main');
  const assess=(mode)=>{
    const work=main.flatMap(item=>{
      const rx=item.prescription;
      if(rx.timed)return mode==='reps-only'?[]:[{occurrenceId:item.occurrenceId,exerciseId:item.exerciseId,status:'completed',sets:[{seconds:rx.seconds}]}];
      if(mode==='skipped')return [];
      if(mode==='unknown')return [{occurrenceId:item.occurrenceId,exerciseId:item.exerciseId,status:'completed'}];
      const exerciseId=mode==='substitution'?'single-leg-balance-reach':item.exerciseId;
      return [{occurrenceId:item.occurrenceId,exerciseId,status:['partial','partial-at-target'].includes(mode)?'partial':'completed',
        sets:[{reps:mode==='partial'?4:rx.reps}]}];
    });
    return p.json(`(()=>{const state=pilotEngine.startProgramme(pilotDef,{programmeInstanceId:'gf-adapt',equipment:[]},pilotNow).state;
      const result=GarageFitCoachModel.createSessionResult({sessionResultId:'loaded-power',source:'generator',workoutFamilyId:'athletic-movement',
        workoutFamilyVersion:7,familyStyleId:'loaded-power',startedAt:pilotNow,endedAt:'2026-10-01T08:30:00Z',finalStatus:'completed',
        plannedWork:${JSON.stringify(main)},performedWork:${JSON.stringify(work)}});
      const priority=pilotEngine.planNextSession(pilotDef,state,[result],{now:'2026-10-01T10:00:00Z',prescriptionId:'next',equipment:[]}).rationale.priorities;
      return {summary:priority.history.sessions[0],effects:priority.effects,recovery:priority.recovery};
    })()`);
  };
  assert.equal(assess('full').summary.weight,1);
  assert.equal(assess('full').summary.basis,'athletic-v7-performed-main');
  for(const mode of ['skipped','unknown','partial','partial-at-target','substitution','reps-only']){
    const outcome=assess(mode);
    assert.ok(outcome.summary.weight<1,mode);
    assert.equal(outcome.recovery.preferLowerDemand,mode==='reps-only',mode);
    assert.equal(outcome.effects.find(effect=>effect.effect==='conditioning').performedSessions,0,mode);
  }
  assert.ok(assess('partial').summary.weight>assess('skipped').summary.weight);
  assert.equal(assess('partial-at-target').summary.weight,assess('skipped').summary.weight);
  assert.ok(assess('reps-only').summary.weight>0);
});

const fullKit=['dumbbells','kettlebell','bench','bands','trx','pullup-bar'];
async function tennisPilot() {
  const p=pilot(new Map(),tennis,11);
  p.run(`pilotOptions.equipment=${JSON.stringify(fullKit)};pilotOptions.duration=45;
    const playAll=async (tracker, mode='full')=>{
      for(const work of tracker.plannedWork()){
        const rx=work.prescription;
        if(rx.timed){await tracker.recordTimed(work.occurrenceId,{plannedSeconds:rx.seconds,elapsedSeconds:rx.seconds});continue;}
        if(work.section==='main'&&work.exerciseId==='kettlebell-swing'&&mode!=='full'){
          if(mode==='skip')await tracker.recordSkip(work.occurrenceId);
          else await tracker.recordPartial(work.occurrenceId,mode==='partial'?{sets:[{reps:4}]}:{note:'Unknown rep count'});
          continue;
        }
        const sets=[{reps:rx.reps}];
        if (work.requirementId) await tracker.recordAnchor(work.occurrenceId,{status:'completed',sets});
        else await tracker.recordDone(work.occurrenceId,{sets});
      }
    };
    function trainingDay(offset){pilotNow=new Date(Date.UTC(2026,9,1+offset,8)).toISOString();}`);
  const started=await p.run("pilot.start(pilotDef,pilotOptions.equipment,{sportId:'tennis',focus:'balanced',weeklyCoachFrequency:3})");
  assert.ok(started.state);
  return p;
}
test('actual generated workouts retain Tennis role rotation, protect skips and apply each saved result once', async () => {
  const p=await tennisPilot(), earned=new Set();
  p.run(`const writes=[]; for(const key of ['saveSessionResult','saveProgrammeState','clearSessionDraft']){
    const original=pilotStore[key];pilotStore[key]=async function(...args){writes.push(key);return original.apply(this,args);};
  }`);
  for(let day=0;day<=18;day+=2){
    p.run(`trainingDay(${day});let todaySeed=${day+17};Math.random=()=>{todaySeed=(todaySeed*1664525+1013904223)>>>0;return todaySeed/4294967296;}`.replace('let todaySeed','var todaySeed'));
    const preview=p.json("pilot.prepare({...pilotOptions,sessionContext:{technicalPowerConfirmed:true}})");
    assert.ok(preview.workout);
    const role=preview.plan.prescription.sessionRole;
    const mode=day===2?'skip':day===4?'partial':day===6?'unknown':'full';
    if(day===0)assert.equal(role,'strength');
    if([2,4,6,8].includes(day)){
      assert.equal(role,'movement-power');
      assert.equal(preview.workout.familyStyleId,'loaded-power');
    }
    await p.run('pilot.begin().then(t=>{pilotTracker=t})');
    await p.run(`playAll(pilotTracker,${JSON.stringify(mode)})`);
    const before=p.json('pilot.snapshot().state.meaningfulSessionsCompleted');
    p.run('writes.length=0');
    const result=await p.finish('complete');
    const after=p.json('pilot.snapshot().state.meaningfulSessionsCompleted');
    assert.equal(after,before+(mode==='full'?1:0),`${day} ${role} ${mode}`);
    if(mode==='full')earned.add(role);
    const writes=p.json('writes');
    assert.equal(writes[0],'saveSessionResult');
    assert.equal(writes.at(-1),'clearSessionDraft');
    const saved=p.json('pilot.snapshot().state');
    assert.deepEqual(p.json('pilotEngine.applySessionResult(pilotDef,pilot.snapshot().state,pilot.snapshot().results.at(-1),pilot.snapshot().results)'),saved);
    assert.equal(result.sessionRole,role);
  }
  assert.deepEqual([...earned].sort(),['conditioning-resilience','movement-power','strength']);
});

test('an edited v7 preview and durable rep evidence recover without regeneration or duplicate credit', async () => {
  const p=await tennisPilot();
  await p.begin('pilotOptions');
  await p.run('playAll(pilotTracker)');
  await p.finish('complete');
  p.run(`trainingDay(2);
    const todayPower={...pilotOptions,sessionContext:{technicalPowerConfirmed:true}};
    const edited=pilot.prepare(todayPower);
    GarageFitGenerator.swap(edited.workout,1,0,{catalogue:CATALOGUE,equipment:todayPower.equipment,random:()=>0.5});
    const samePreview=pilot.previewToday(todayPower)===edited;`);
  assert.equal(p.run('samePreview'),true);
  assert.equal(p.run('edited.workout.familyStyleId'),'loaded-power');
  await p.run(`(async()=>{pilotTracker=await pilot.begin();
    const swing=pilotTracker.plannedWork().find(item=>item.exerciseId==='kettlebell-swing'&&item.section==='main');
    await pilotTracker.recordDone(swing.occurrenceId,{sets:[{reps:swing.prescription.reps}]});
    const next=pilotTracker.plannedWork().find(item=>item.section==='main'&&item.exerciseId!=='kettlebell-swing');
    await pilotTracker.recordTimed(next.occurrenceId,{plannedSeconds:next.prescription.seconds,elapsedSeconds:7});
  })()`);
  const draft=copy(await p.run('pilotStore.loadSessionDraft()'));
  const restored=pilot(p.storage,tennis,11);
  restored.run("GarageFitGenerator.generate=()=>{throw Error('Recovery must keep the resolved plan');}");
  await restored.run('pilot.load()');
  const result=restored.json('pilot.snapshot().results.at(-1)');
  assert.equal(result.finalStatus,'partial');
  assert.equal(result.workoutFamilyVersion,7);
  assert.deepEqual(result.plannedWork,draft.plannedWork);
  assert.ok(result.performedWork.some(item=>item.exerciseId==='kettlebell-swing'&&item.sets[0].reps>=8&&!item.sets[0].seconds));
  assert.equal(restored.run('pilot.snapshot().state.meaningfulSessionsCompleted'),1);
  assert.equal(await restored.run('pilotStore.loadSessionDraft()'),null);
  await restored.run('pilot.load(true)');
  assert.deepEqual(restored.json('pilot.snapshot().results.at(-1)'),result);
});
