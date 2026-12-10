const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {manifest,sample,write,verify}=require('../scripts/safety-review/export');
test('editorial sampler replays real resolved plans, infeasibility and synthetic Coach context',async()=>{
  const all=manifest();
  const input={...all,cases:all.cases.filter(c=>['family-strength-control-demanding','family-core-stability-restricted','fixed-cindy','coach-general-fitness'].includes(c.id))};
  const a=await sample(input),b=await sample(input);
  assert.deepEqual(a,b);
  assert.equal(a.cases.find(c=>c.id.includes('restricted')).outcome,'infeasible');
  const generated=a.cases[0].sessions[0];
  assert.ok(generated.plannedWork.length);
  assert.ok(generated.timeline.some(x=>x.kind==='rest'&&x.seconds>0));
  for(const work of generated.plannedWork)assert.ok(work.occurrenceId&&work.prescription);
  for(const ex of Object.values(generated.catalogue)){assert.ok(ex.authored.instruction);assert.equal(ex.approvedGuidance,null);}
  assert.equal(a.cases.find(c=>c.route==='fixed').sessions[0].workout.termination.type,'amrap');
  const coach=a.cases.find(c=>c.route==='coach');
  assert.equal(coach.outcome,'generated');
  assert.equal(coach.sessions[0].syntheticResult.finalStatus,'completed');
  for(const session of coach.sessions.filter(s=>s.syntheticResult))assert.deepEqual(session.syntheticResult.plannedWork,session.plannedWork,'synthetic results execute the exported preview, never a second draw');
  assert.equal(coach.sessions[1].syntheticResult.finalStatus,'partial');
  assert.equal(coach.sessions[2].syntheticResult,undefined);
  assert.deepEqual(coach.sessions[2].stateBefore.state,coach.sessions[2].stateAfter.state);
  assert.ok(coach.sessions[3].stateBefore.results.length>=2);
});
test('local packet readback detects tampering; developer outputs cannot enter shipped assets',async()=>{
  const parent=fs.mkdtempSync(path.join(os.tmpdir(),'gf-review-test-'));
  try{
    const input=manifest();input.cases=input.cases.filter(c=>c.id==='fixed-cindy');
    const dir=path.join(parent,'packet');await write(dir,input);assert.equal(verify(dir),true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'findings.json'))).status,'not-reviewed');
    fs.appendFileSync(path.join(dir,'review.md'),'tampered');assert.throws(()=>verify(dir),/Checksum/);
    await assert.rejects(write(path.resolve(__dirname,'../data/evidence'),input),/outside/);
    await assert.rejects(sample({...input,cases:[{...input.cases[0],route:'coach',configuration:{outcomes:new Array(9).fill('completed')}}]}),/Invalid replay/);
  }finally{fs.rmSync(parent,{recursive:true,force:true});}
});

// ---- #449 DEC6: schema 2 current manifest, Mixed slice, evidence kinds and replay ----
const {currentManifest,mixedEasySlice,MANIFESTS,replay}=require('../scripts/safety-review/export');
const pick=(...ids)=>{const all=currentManifest();return {...all,cases:all.cases.filter(c=>ids.includes(c.id))};};
test('the current manifest covers every public standalone start, all four current Coach programmes and matched difficulties',()=>{
  const current=currentManifest(),ids=current.cases.map(c=>c.id);
  assert.equal(current.schemaVersion,2);assert.ok(current.cases.length<=64);assert.match(current.clockModel,/^plan-derived/);
  assert.deepEqual(Object.keys(MANIFESTS),['historical','current','mixed-easy-slice']);
  assert.deepEqual(MANIFESTS.historical(),manifest(),'the #362 manifest stays the historical control');
  assert.deepEqual(current.cases.filter(c=>c.route==='standalone').map(c=>c.configuration.id).filter((id,i,all)=>all.indexOf(id)===i),['sevenMinute','abBlast','workout300','lowImpact','postRunReset','deskBreak']);
  const programmes=current.cases.filter(c=>c.route==='coach-steps').map(c=>[c.configuration.programme,c.configuration.version]);
  const definitions=require('./helpers/app-context').loadAppContext().GarageFitData.programmes;
  for(const [id,version] of programmes)assert.equal(version,Math.max(...Object.keys(definitions[id]).map(Number)),id+' is current');
  assert.equal(programmes.length,4);
  for(const seed of [7,105])assert.deepEqual(['easy','normal','hard'].map(d=>ids.includes(`generator-mixed-${d}-seed-${seed}`)),[true,true,true]);
  const executions=new Set(current.cases.flatMap(c=>c.configuration.steps||[]).map(s=>s.execution));
  assert.deepEqual([...executions].sort(),['confirmed-load','missed','partial','planned-only','skipped','status-only','timed-actual','unknown-load']);
  const slice=mixedEasySlice();
  assert.equal(slice.cases.length,64);assert.equal(new Set(slice.cases.map(c=>c.seed)).size,32);
  assert.ok(slice.cases.every(c=>c.id.includes('-policy-')===(c.configuration.constructionPolicy==='standalone-easy')));
});
test('schema 2 keeps planned, status-only, timed, load, partial, missed, rest, infeasible and failed evidence apart',async()=>{
  const input=pick('generator-easy-swaps','generator-family-restricted','generator-unknown-policy-version','standalone-workout300','standalone-lowImpact-10','coach-general-strength-4w-v2','coach-tennis-conditioning-v11');
  const a=await sample(input),b=await sample(input);
  assert.deepEqual(a,b,'deterministic');
  const byId=Object.fromEntries(a.cases.map(c=>[c.id,c]));
  assert.ok(a.cases.every(c=>c.matchesExpected),'every case meets its declared outcome');
  assert.equal(byId['generator-family-restricted'].outcome,'infeasible');
  assert.ok(byId['generator-family-restricted'].sessions[0].error.code);
  assert.equal(byId['generator-unknown-policy-version'].outcome,'failed');
  assert.equal(byId['generator-unknown-policy-version'].sessions[0].error.code,'invalid-construction-policy');
  const swaps=byId['generator-easy-swaps'].sessions;
  assert.equal(swaps.length,4);
  for(const s of swaps){assert.deepEqual(s.workout.constructionPolicy,{id:'standalone-easy',version:1});assert.deepEqual(s.screenNotice,s.setupNotice,'the screen shows the notice for the plan it holds');}
  assert.equal(swaps[0].request.constructionPolicy,'standalone-easy');
  const challenge=byId['standalone-workout300'].sessions[0];
  assert.equal(challenge.played.workout.exercises.reduce((n,x)=>n+x.reps,0),300);
  assert.match(challenge.detail.description,/rest as needed/);
  const low=byId['standalone-lowImpact-10'].sessions[0];
  assert.ok(low.played.list.some(x=>x.side)&&low.played.list.some(x=>x.transition>0||x.rest>0));
  const strength=byId['coach-general-strength-4w-v2'].sessions;
  assert.deepEqual(strength.map(s=>s.evidenceKind),['confirmed-load','confirmed-load','unknown-load','status-only','partial','missed','planned','infeasible']);
  for(const s of strength.filter(s=>s.syntheticResult)) {
    const times=s.syntheticRecords.map(r=>Date.parse(r.recordedAt));
    assert.ok(times.every((t,i)=>!i||t>=times[i-1])&&times[0]>Date.parse(s.clock),'meaningful, ordered synthetic timestamps');
    assert.equal(Date.parse(s.syntheticResult.endedAt)-Date.parse(s.syntheticResult.startedAt),s.syntheticResult.actualDurationSeconds*1000);
    assert.deepEqual(s.syntheticResult.plannedWork,s.plannedWork,'the exported preview is what ran');
    for(const r of s.syntheticRecords) {
      const performed=s.syntheticResult.performedWork.find(w=>w.occurrenceId===r.occurrenceId);
      if(r.kind==='status-only')assert.equal(performed.sets,undefined,'status-only never carries quantities');
      if(r.kind==='confirmed-load')assert.deepEqual(performed.sets,[{reps:10,load:12,loadUnit:'kg',loadInterpretation:'total'}]);
      if(r.kind==='unknown-load')assert.deepEqual(performed.sets,[{reps:10,load:null}]);
    }
  }
  assert.equal(strength[4].syntheticResult.finalStatus,'partial');
  assert.equal(strength[5].syntheticResult,undefined);
  assert.deepEqual(strength[5].stateBefore.state,strength[5].stateAfter.state,'a missed session changes nothing');
  const tennis=byId['coach-tennis-conditioning-v11'].sessions;
  assert.equal(tennis.at(-1).evidenceKind,'rest-no-plan');
  const timed=tennis.find(s=>s.evidenceKind==='synthetic-timed');
  for(const r of timed.syntheticRecords.filter(r=>r.kind==='synthetic-timed')) {
    assert.equal(r.elapsedSeconds,25);
    assert.deepEqual(timed.syntheticResult.performedWork.find(w=>w.occurrenceId===r.occurrenceId).sets,[{seconds:Math.min(25,r.plannedSeconds)}]);
  }
});
test('schema 2 packets export, verify and replay exactly; inputs and packet must agree; invalid inputs are refused',async()=>{
  const parent=fs.mkdtempSync(path.join(os.tmpdir(),'gf-review-v2-'));
  try{
    const input=pick('generator-easy-short','standalone-sevenMinute');
    const dir=path.join(parent,'packet');await write(dir,input);assert.equal(verify(dir),true);
    const review=fs.readFileSync(path.join(dir,'review.md'),'utf8');
    assert.match(review,/schema 2 \(current manifest\)/);assert.match(review,/Before you start: Before you start — Secure a sturdy chair against a wall/);
    const report=await replay(dir,path.join(parent,'replay'));
    assert.equal(report.identicalExceptProvenance,true);assert.deepEqual(report.differingCases,[]);
    const packet=JSON.parse(fs.readFileSync(path.join(dir,'packet.json')));packet.manifest.cases.pop();
    const body=JSON.stringify(packet,null,2)+'\n',checks=JSON.parse(fs.readFileSync(path.join(dir,'checksums.json')));
    checks.files['packet.json']=require('node:crypto').createHash('sha256').update(body).digest('hex');
    fs.writeFileSync(path.join(dir,'packet.json'),body);fs.writeFileSync(path.join(dir,'checksums.json'),JSON.stringify(checks));
    assert.throws(()=>verify(dir),/does not match its inputs/);
    const coach=pick('coach-build-arms-v1');
    const broken=(change)=>{const copy=JSON.parse(JSON.stringify(coach));change(copy.cases[0].configuration);return sample(copy);};
    await assert.rejects(broken(c=>{c.steps=new Array(9).fill(c.steps[0]);}),/Invalid replay/);
    await assert.rejects(broken(c=>{c.steps[0]={...c.steps[0],execution:'timed-actual'};}),/Invalid replay/,'a timed actual must be explicit');
    await assert.rejects(broken(c=>{delete c.steps[0].anchorSet.load;}),/Invalid replay/,'a confirmed load must be explicit');
    await assert.rejects(sample({...input,cases:[{...input.cases[1],configuration:{id:'cindy'}}]}),/Invalid replay/);
  }finally{fs.rmSync(parent,{recursive:true,force:true});}
});

// R2: evidence semantics stand on their own, independently of checksums and replay.
const {plannedSchedule,outcomeOf,OUTCOMES,RESTRICTED_POOLS}=require('../scripts/safety-review/export');
test('R2: planned time follows the resolved plan: one estimate per two-sided rep occurrence, EMOM and rest recovery, step estimates, caps',()=>{
  const ex=(id,estimatedSeconds,prescription)=>({id,estimatedSeconds,prescription});
  const squat=ex('split-squat',40,{type:'unilateral-reps',value:8}),climb=ex('step-up',30,{type:'reps',value:10});
  const main=(blockIndex,protocol,extra)=>({kind:'exercise',section:'main',blockIndex,protocol,seconds:null,...extra});
  const timeline=[
    {kind:'ready',seconds:3},
    {kind:'exercise',section:'warmup',occurrenceId:'warmup:e0',seconds:20,exercise:ex('march',20,{type:'timed',value:20})},
    {kind:'transition',section:'main',seconds:3},
    main(0,'rounds',{occurrenceId:'main:b0:r1:e0:right',side:'right',exercise:squat}),
    main(0,'rounds',{occurrenceId:'main:b0:r1:e0:left',side:'left',exercise:squat}),
    {kind:'round-rest',section:'main',blockIndex:0,seconds:30},
    main(0,'rounds',{occurrenceId:'main:b0:r2:e0:right',side:'right',exercise:squat}),
    main(0,'rounds',{occurrenceId:'main:b0:r2:e0:left',side:'left',exercise:squat}),
    {kind:'block-transition',section:'main',blockIndex:0,seconds:3},
    main(1,'pyramid',{occurrenceId:'main:b1:p1:e0',exercise:ex('push-up',40,{type:'reps',value:10}),plannedPrescription:{type:'reps',value:4},estimatedSeconds:16}),
    {kind:'pyramid-rest',section:'main',blockIndex:1,seconds:60},
    main(1,'pyramid',{occurrenceId:'main:b1:p2:e0',exercise:ex('push-up',40,{type:'reps',value:10}),plannedPrescription:{type:'reps',value:6},estimatedSeconds:24}),
    {kind:'block-transition',section:'main',blockIndex:1,seconds:3},
    main(2,'emom',{occurrenceId:'main:b2:m1:slot0:e0',seconds:30,exercise:ex('plank',30,{type:'timed',value:30}),minute:1,slotIndex:0,startsAtSeconds:0,endsAtSeconds:60}),
    main(2,'emom',{occurrenceId:'main:b2:m2:slot1:e1',exercise:climb,plannedPrescription:{type:'reps',value:5},minute:2,slotIndex:1,startsAtSeconds:60,endsAtSeconds:120}),
    {kind:'block-transition',section:'main',blockIndex:2,seconds:3},
    main(3,'timed_intervals',{occurrenceId:'main:b3:c1:e0',seconds:30,exercise:ex('jog',30,{type:'timed',value:30})}),
    {kind:'interval-rest',section:'main',blockIndex:3,seconds:15},
    main(3,'timed_intervals',{occurrenceId:'main:b3:c1:e1',seconds:30,exercise:ex('skater',30,{type:'timed',value:30})}),
    {kind:'block-transition',section:'main',blockIndex:3,seconds:3},
    main(4,'amrap',{occurrenceId:'main:b4:a1:e0',exercise:ex('squat',20,{type:'reps',value:10})}),
    main(4,'amrap',{occurrenceId:'main:b4:a1:e1',exercise:climb}),
    {kind:'transition',section:'cooldown',seconds:3},
    {kind:'exercise',section:'cooldown',occurrenceId:'cooldown:e0:right',side:'right',seconds:20,exercise:ex('quad-stretch',40,{type:'unilateral-timed',value:20})},
    {kind:'exercise',section:'cooldown',occurrenceId:'cooldown:e0:left',side:'left',seconds:20,exercise:ex('quad-stretch',40,{type:'unilateral-timed',value:20})}];
  const workout={estimatedSeconds:600,main:{blocks:[{},{},{},{},{protocol:'amrap',prescription:{capSeconds:120,targets:[]}}]}};
  const plan=plannedSchedule(timeline,workout),at=Object.fromEntries(plan.occurrences.map(x=>[x.occurrenceId,x]));
  // Two-sided rep work: the generator's one estimate covers both sides, never one estimate per side.
  for(const round of ['r1','r2']) {
    const right=at[`main:b0:${round}:e0:right`],left=at[`main:b0:${round}:e0:left`];
    assert.deepEqual([right.workSeconds,left.workSeconds,right.basis],[20,20,'rep-estimate-per-side']);
    assert.equal(right.workSeconds+left.workSeconds,squat.estimatedSeconds);assert.equal(left.startSeconds,right.endSeconds);
  }
  assert.equal(at['main:b0:r1:e0:left'].recoveryAfterSeconds,30,'round rest is scheduled recovery after the occurrence it follows');
  assert.deepEqual([at['main:b1:p1:e0'].workSeconds,at['main:b1:p2:e0'].workSeconds],[16,24],'a step estimate wins over the exercise estimate');
  assert.equal(at['main:b1:p1:e0'].recoveryAfterSeconds,60);
  // EMOM: each minute keeps its whole window; the time left after the work is scheduled recovery.
  const m1=at['main:b2:m1:slot0:e0'],m2=at['main:b2:m2:slot1:e1'];
  assert.equal(m1.basis,'timed-in-emom-minute');assert.equal(m2.workSeconds,15,'reps scaled from the exercise estimate to the minute target');
  assert.equal(m1.endSeconds+m1.recoveryAfterSeconds,m1.slotEndSeconds);assert.equal(m2.startSeconds,m1.slotEndSeconds);
  assert.deepEqual([m1.recoveryAfterSeconds,m2.recoveryAfterSeconds,m2.slotEndSeconds-m1.startSeconds],[30,45,120]);
  assert.deepEqual([at['main:b3:c1:e0'].changeoverAfterSeconds,at['main:b3:c1:e0'].recoveryAfterSeconds],[15,0],'an interval change over is a changeover, as the player labels it');
  const lastAmrap=at['main:b4:a1:e1'];
  assert.equal(lastAmrap.capRemainderSeconds,120-(20+30),'an AMRAP block occupies its cap');
  assert.equal(at['cooldown:e0:left'].workSeconds,20,'timed sides keep their own seconds');
  assert.deepEqual({total:plan.totalSeconds,work:plan.workSeconds,recovery:plan.scheduledRecoverySeconds,changeover:plan.changeoverSeconds,cap:plan.capRemainderSeconds},
    {total:606,work:335,recovery:165,changeover:36,cap:70});
  assert.equal(plan.workSeconds+plan.scheduledRecoverySeconds+plan.changeoverSeconds+plan.capRemainderSeconds,plan.totalSeconds);
  assert.deepEqual([plan.workoutEstimateSeconds,plan.timelineMinusEstimateSeconds],[600,6]);
  assert.throws(()=>plannedSchedule([{kind:'mystery-pause',seconds:5}],null),/Unclassified timeline phase: mystery-pause/);
});
test('R2: search limits, catalogue infeasibility and failures are distinct outcomes; offered alternatives are the exact plan used',async()=>{
  assert.deepEqual(OUTCOMES,['generated','infeasible','search-limit','failed']);
  assert.equal(outcomeOf({code:'easy-construction-not-feasible',reason:'search-limit'}),'search-limit');
  assert.equal(outcomeOf({code:'easy-construction-not-feasible',reason:'catalogue-infeasible'}),'infeasible');
  assert.equal(outcomeOf({code:'family-not-feasible'}),'infeasible');
  assert.equal(outcomeOf({code:'invalid-construction-policy'}),'failed');assert.equal(outcomeOf(undefined),'failed');
  assert.deepEqual(Object.keys(RESTRICTED_POOLS),['no-standing-rampup','no-rampup']);
  const packet=await sample(pick('generator-easy-search-limit','generator-easy-no-rampup'));
  const [limit,none]=packet.cases;
  assert.equal(limit.outcome,'search-limit');assert.equal(limit.sessions[0].error.reason,'search-limit');
  const shown=limit.sessions[0].screen.alternatives,offers=limit.sessions[0].error.adjustments;
  assert.equal(shown.shown,true);assert.equal(shown.choices.length,offers.length);assert.ok(offers.length>=1);
  for(const offer of offers)for(const part of ['warmup','rampup','cooldown'])assert.ok(offer.workout[part].exercises.length,`${offer.code} offer has a ${part}`);
  const chosen=limit.sessions[1];
  assert.equal(chosen.id,'generator-easy-search-limit/chosen-alternative');
  assert.deepEqual(chosen.choice,{index:0,offerShownExactly:true,additionalGenerateCalls:0,settings:{duration:offers[0].value,difficulty:'easy'}});
  assert.deepEqual(chosen.workout,offers[0].workout,'the chosen workout is the offered one, not a new draw');
  assert.equal(chosen.workout.duration,offers[0].value);assert.deepEqual(chosen.workout.constructionPolicy,{id:'standalone-easy',version:1});
  assert.equal(none.outcome,'infeasible');assert.equal(none.sessions[0].error.reason,'catalogue-infeasible');
  assert.deepEqual(none.sessions[0].error.adjustments,[]);assert.deepEqual(none.sessions[0].screen.alternatives,{shown:false,choices:[]});
  assert.match(none.sessions[0].screen.errorCopy,/No complete alternative workout could be built/);
  const copy=JSON.parse(JSON.stringify(pick('generator-easy-search-limit')));copy.cases[0].route='coach-steps';
  await assert.rejects(sample(copy),/Invalid replay/,'a restricted pool exists only on the Generator screen route');
});
test('R2: real plans reconcile with their estimate; skips, partial and unrecorded work stay distinct from performed work',async()=>{
  const packet=await sample(pick('generator-easy-short','coach-general-fitness-v3','coach-general-strength-4w-v2','coach-build-arms-v1'));
  const sessions=packet.cases.flatMap(c=>c.sessions).filter(s=>s.plannedSchedule);
  for(const s of sessions) {
    const plan=s.plannedSchedule,overhead=s.timeline.filter(x=>['ready','transition'].includes(x.kind)).reduce((n,x)=>n+x.seconds,0);
    assert.equal(plan.timelineMinusEstimateSeconds,overhead,`${s.id}: only the ready countdown and section transitions lie outside the estimate`);
    assert.equal(plan.workSeconds+plan.scheduledRecoverySeconds+plan.changeoverSeconds+plan.capRemainderSeconds,plan.totalSeconds,s.id);
    const sided=Map.groupBy(plan.occurrences.filter(x=>x.basis==='rep-estimate-per-side'),x=>x.occurrenceId.replace(/:(right|left)$/,''));
    for(const [id,sides] of sided) {
      const phase=s.timeline.find(x=>x.occurrenceId===sides[0].occurrenceId);
      assert.equal(sides.length,2);assert.equal(sides[0].workSeconds+sides[1].workSeconds,phase.estimatedSeconds??phase.exercise.estimatedSeconds,id);
    }
  }
  assert.ok(sessions.some(s=>s.plannedSchedule.occurrences.some(x=>x.basis==='rep-estimate-per-side')),'a two-sided rep occurrence is covered');
  const emom=sessions.find(s=>s.id==='generator-easy-short');
  const minutes=emom.plannedSchedule.occurrences.filter(x=>x.basis.endsWith('-in-emom-minute'));
  assert.equal(minutes.length,7);
  for(const m of minutes)assert.equal(m.endSeconds+m.recoveryAfterSeconds,m.slotEndSeconds);
  assert.equal(minutes.at(-1).slotEndSeconds-minutes[0].startSeconds,420,'seven whole minutes');
  assert.ok(minutes.reduce((n,m)=>n+m.recoveryAfterSeconds,0)>0,'minute remainders are counted as scheduled recovery');
  // R1's counterexamples: General Fitness v3 session 1 (two-sided rep work counted once) and
  // General Strength v2 session 1 (each EMOM minute record stamped inside its own minute).
  const fitness=sessions.find(s=>s.id==='coach-general-fitness-v3/1');
  assert.equal(fitness.syntheticResult.actualDurationSeconds,fitness.workout.estimatedSeconds+fitness.plannedSchedule.timelineMinusEstimateSeconds);
  const strength=sessions.find(s=>s.id==='coach-general-strength-4w-v2/1'),slots=new Map(strength.plannedSchedule.occurrences.map(x=>[x.occurrenceId,x]));
  const minuteRecords=strength.syntheticRecords.filter(r=>slots.get(r.occurrenceId).basis.endsWith('-in-emom-minute'));
  assert.ok(minuteRecords.length>=2);
  for(const [i,r] of minuteRecords.entries()) {
    const slot=slots.get(r.occurrenceId),at=(Date.parse(r.recordedAt)-Date.parse(strength.clock))/1000;
    assert.ok(at>slot.startSeconds&&at<=slot.slotEndSeconds,`${r.occurrenceId} is recorded inside its minute`);
    if(i)assert.equal(slot.startSeconds-slots.get(minuteRecords[i-1].occurrenceId).startSeconds,60,'successive minutes start 60 s apart');
  }
  const skips=sessions.find(s=>s.evidenceKind==='explicit-skips');
  assert.equal(skips.id,'coach-build-arms-v1/6');
  const skipped=skips.syntheticRecords.filter(r=>r.kind==='skipped');
  assert.equal(skipped.length,2);
  const performed=new Set(skips.syntheticResult.performedWork.map(w=>w.occurrenceId));
  for(const r of skipped) {
    assert.equal(performed.has(r.occurrenceId),false,'a skip is never performed work');
    assert.equal(skips.occurrenceOutcomes.find(o=>o.occurrenceId===r.occurrenceId).outcome,'skipped');
    assert.equal(Date.parse(r.recordedAt)-Date.parse(skips.clock),(r.plannedStartSeconds-skipped.filter(x=>x.plannedStartSeconds<r.plannedStartSeconds).reduce((n,x)=>n+x.plannedWorkSeconds,0))*1000,'stamped at its planned start');
  }
  assert.equal(skips.syntheticResult.actualDurationSeconds,skips.plannedSchedule.totalSeconds-skipped.reduce((n,r)=>n+r.plannedWorkSeconds,0));
  assert.equal(skips.syntheticResult.anchorResults.find(a=>a.exerciseId===skipped[0].exerciseId).status,'partial','the tracker, not the exporter, derives the anchor outcome');
  const partial=sessions.find(s=>s.id==='coach-general-fitness-v3/5'),counts={};
  for(const o of partial.occurrenceOutcomes)counts[o.outcome]=(counts[o.outcome]||0)+1;
  assert.equal(counts.partial,1);assert.ok(counts.unrecorded>0);assert.equal(counts.skipped,undefined,'unrecorded work is unknown, never assumed skipped');
  assert.equal(partial.syntheticResult.performedWork.length,counts.completed+counts.partial);
  for(const s of sessions.filter(s=>['planned','missed'].includes(s.evidenceKind)))assert.equal(s.occurrenceOutcomes,undefined,`${s.id}: no outcomes without execution`);
  const broken=JSON.parse(JSON.stringify(pick('coach-build-arms-v1')));delete broken.cases[0].configuration.steps.find(x=>x.execution==='skipped').skip;
  await assert.rejects(sample(broken),/Invalid replay/,'a skipped execution must name its skips');
});
// R3: the R2 review's counterexample. General Fitness v1 with 48 synthetic saved Generator results
// plans Full-Body Challenges with two 240 s AMRAP blocks at seed 387276917 (15 min, Easy today).
// Skipping the opening 15 s TRX row must not move the next block or shorten the session, because
// the player holds an AMRAP block to its deadline; the skip itself stays explicit.
test('R3: a skip inside a fixed-cap AMRAP block moves neither the next block nor the finish',async()=>{
  const vm=require('node:vm'),{loadAppContext}=require('./helpers/app-context');
  const app=loadAppContext(new Map(),{ownIntrinsics:true,rampupUi:true});vm.runInContext('Date.now=()=>1790841600000',app);
  const lcg=seed=>()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
  const families=[['strength-control',3,13],['cardio-conditioning',2,13],['athletic-movement',6,9],['core-stability',1,7],['mobility-movement-quality',3,6]];
  const history=[];
  for(const [i,[family,version,count]] of families.entries()) {
    const workout=app.GarageFitGenerator.generate({duration:20,workoutFamilyId:family,workoutFamilyVersion:version,difficulty:'normal',equipment:[],focus:'balanced',bodyFocus:'full-body',
      catalogue:app.GarageFitData.exercises,random:lcg(362)});
    const planned=JSON.parse(JSON.stringify(app.GarageFitSessionTracker.plannedWorkFromTimeline(app.buildGeneratedTimeline(workout)))).filter(w=>w.section==='main');
    for(let j=0;j<count;j++) {
      const start=new Date(Date.parse('2026-10-01T08:00:00Z')-86_400_000*(2+j*2+i%2)+3_600_000*(j%2?2:5));
      history.push({source:'generator',sessionResultId:`synthetic-history-${i}-${j}`,workoutId:workout.id,workoutFamilyId:family,workoutFamilyVersion:workout.workoutFamilyVersion,familyStyleId:workout.familyStyleId,
        startedAt:start.toISOString(),endedAt:new Date(+start+1_800_000).toISOString(),actualDurationSeconds:1800,finalStatus:'completed',plannedWork:planned,
        performedWork:planned.map(w=>({occurrenceId:w.occurrenceId,exerciseId:w.exerciseId,status:'completed',...(w.prescription?.timed&&w.prescription?.seconds?{sets:[{seconds:w.prescription.seconds}]}:w.prescription?.reps?{sets:[{reps:w.prescription.reps}]}:{})}))});
    }
  }
  assert.equal(history.length,48);
  // Load a private copy of the exporter whose Coach pilot saves that history before the programme starts.
  const helper=require('./helpers/coach-pilot'),original=helper.pilot,exporterPath=require.resolve('../scripts/safety-review/export'),cached=require.cache[exporterPath];
  let E;
  try{
    helper.pilot=(...args)=>{const p=original(...args),run=p.run;
      p.run=code=>code.startsWith('pilot.start(')?run(`(async()=>{for(const row of ${JSON.stringify(history)})await pilotStore.saveSessionResult(GarageFitCoachModel.createSessionResult(row));})()`)
        .then(async()=>{const result=await run(code);await run('pilot.load()');return result;}):run(code);
      return p;};
    delete require.cache[exporterPath];E=require(exporterPath);
  }finally{helper.pilot=original;require.cache[exporterPath]=cached;}
  const base=E.currentManifest(),root=base.cases.find(c=>c.id==='coach-general-fitness-v3');
  const input={duration:15,difficulty:'easy',easyToday:true,equipment:['dumbbells','kettlebell','trx','rings','barbell','bands']};
  const probe=(id,step)=>({...root,id,seed:387276917,configuration:{...root.configuration,version:1,equipment:input.equipment,steps:[{day:0,label:'cap probe',input,...step}]}});
  const packet=await E.sample({...base,cases:[probe('cap-status',{execution:'status-only'}),probe('cap-skip',{execution:'skipped',skip:[0]})]});
  const [control,skipped]=packet.cases.map(c=>c.sessions[0]);
  assert.deepEqual(skipped.workout,control.workout);
  assert.equal(control.workout.workoutFamilyId,'full-body-challenges');
  assert.deepEqual(control.workout.main.blocks.map(b=>[b.protocol,b.prescription.capSeconds]).slice(0,1),[['amrap',240]]);
  const at=(s,id)=>(Date.parse(s.syntheticRecords.find(r=>r.occurrenceId===id).recordedAt)-Date.parse(s.clock))/1000;
  const skip=skipped.syntheticRecords[0],next=skipped.plannedSchedule.occurrences.find(o=>o.occurrenceId==='main:b1:a1:e0');
  // Truthful skip evidence: explicit, at its planned start, never performed work.
  assert.deepEqual([skip.occurrenceId,skip.exerciseId,skip.kind,skip.plannedStartSeconds,skip.plannedWorkSeconds],['main:b0:a1:e0','trx-row','skipped',189,15]);
  assert.equal(at(skipped,skip.occurrenceId),189);
  assert.equal(skipped.occurrenceOutcomes.find(o=>o.occurrenceId===skip.occurrenceId).outcome,'skipped');
  assert.equal(skipped.syntheticResult.performedWork.some(w=>w.occurrenceId===skip.occurrenceId),false);
  // Inside the cap the person moves on sooner; the cap itself does not move.
  assert.equal(at(skipped,'main:b0:a1:e1'),at(control,'main:b0:a1:e1')-15);
  assert.equal(next.startSeconds,189+240+3,'the next block follows the full cap and its changeover');
  assert.equal(at(skipped,'main:b1:a1:e0'),at(control,'main:b1:a1:e0'),'the following phase keeps its time');
  assert.equal(at(control,'main:b1:a1:e0'),next.endSeconds);
  assert.equal(skipped.syntheticResult.actualDurationSeconds,850,'the session finish keeps its time');
  assert.equal(control.syntheticResult.actualDurationSeconds,skipped.plannedSchedule.totalSeconds);
  assert.equal(skipped.syntheticResult.endedAt,control.syntheticResult.endedAt);
});
