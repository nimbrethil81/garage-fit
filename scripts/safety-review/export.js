#!/usr/bin/env node
'use strict';
// Manual developer tooling. Uses synthetic VM storage, never browser/user storage.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const {pilot} = require('../../tests/helpers/coach-pilot');
const ROOT = path.resolve(__dirname, '../..');
const plain = x => JSON.parse(JSON.stringify(x));
const hash = x => crypto.createHash('sha256').update(x).digest('hex');
function rng(seed) { return () => { seed=(seed*1664525+1013904223)>>>0; return seed/4294967296; }; }
function context(programme='general-fitness', version=2, seed=362) {
  const p=pilot(new Map(),programme,version,{rampupUi:true});
  p.run(`Math.random=(${rng.toString()})(${seed}); Date.now=()=>1790841600000;`);
  vm.runInContext(fs.readFileSync(path.join(ROOT,'data/exercise-guidance.js'),'utf8'),p.app);
  return p;
}
function manifest() {
  const p=context(), cases=[];
  for(const family of p.app.GarageFitWorkoutFamilies.FAMILY_IDS) {
    for(const [label, config] of Object.entries({baseline:{duration:20,difficulty:'normal',equipment:[]},demanding:{duration:45,difficulty:'hard',equipment:['dumbbells','trx','rings'],movementRoom:true},restricted:{duration:10,difficulty:'easy',equipment:[],excludedImpact:['medium','high'],movementRoom:false,bodyPositions:['standing']}})) {
      cases.push({id:`family-${family}-${label}`,route:'generator',seed:362,configuration:{workoutFamilyId:family,workoutFamilyVersion:p.app.GarageFitWorkoutFamilies.currentVersion(family),...config},purpose:label});
    }
  }
  for(const difficulty of ['easy','normal','hard']) cases.push({id:`legacy-${difficulty}`,route:'generator',seed:363,configuration:{duration:30,difficulty,equipment:difficulty==='hard'?['dumbbells']:[]},purpose:'legacy baseline/dose comparison'});
  for(const id of ['workout300','cindy']) cases.push({id:`fixed-${id}`,route:'fixed',seed:364,configuration:{id},purpose:'authored high-volume/time-capped workout'});
  for(const [programme,version] of [['general-fitness',2],['general-strength-4w',1],['build-arms',1]]) cases.push({id:`coach-${programme}`,route:'coach',seed:365,configuration:{programme,version,duration:30,equipment:programme==='build-arms'?['dumbbells','bench']:['dumbbells'],outcomes:['completed','partial','missed','completed']},purpose:'longitudinal synthetic progression/recovery'});
  return {schemaVersion:1,clock:'2026-10-01T08:00:00.000Z',cases};
}
function resolved(p,workout,fixed=false) {
  const timeline=fixed?null:p.app.buildGeneratedTimeline(workout);
  const exercises=fixed?p.run(`fixedWorkoutExercises(FIXED_WORKOUTS[${JSON.stringify(workout.id)}])`):timeline.filter(x=>x.kind==='exercise').map(x=>x.exercise);
  return plain({workout,timeline,plannedWork:timeline?p.app.GarageFitSessionTracker.plannedWorkFromTimeline(timeline):null,
    fixedOccurrences:fixed?exercises.map((exercise,index)=>({occurrenceId:`fixed:${index}`,exercise,termination:workout.termination})):null,
    catalogue:Object.fromEntries(exercises.map(ex=>[ex.id,{authored:p.app.GarageFitData.exercises[ex.id],approvedGuidance:p.app.GarageFitData.exerciseGuidance(ex.id),guidanceStatus:p.app.GarageFitData.exerciseGuidance(ex.id)?'available-approved':'unavailable'}])),
    evidenceMeaning:'All targets and loads are planned. Synthetic results are simulations, never human performed measurements. Fixed repetitions/termination are authored; no invented timeline or recovery.'});
}
async function sample(input=manifest()) {
  if(input&&input.schemaVersion===2)return sampleCurrent(input);
  if(input.schemaVersion!==1||!Array.isArray(input.cases)||input.cases.length>64) throw Error('Invalid/beyond bounded manifest');
  if(!Number.isFinite(Date.parse(input.clock))||input.cases.some(c=>!c.id||!Number.isInteger(c.seed)||!c.configuration||c.route==='coach'&&(!Array.isArray(c.configuration.outcomes)||c.configuration.outcomes.length>8||c.configuration.outcomes.some(x=>!['completed','partial','missed'].includes(x)))))throw Error('Invalid replay inputs');
  if(new Set(input.cases.map(x=>x.id)).size!==input.cases.length) throw Error('Duplicate case ID');
  const cases=[];
  for(const spec of input.cases) {
    const c={...plain(spec),sessions:[]};cases.push(c);
    try {
      const cfg=spec.configuration,p=context(cfg.programme,cfg.version,spec.seed);
      p.run(`Date.now=()=>${Date.parse(input.clock)};pilotNow=${JSON.stringify(input.clock)}`);
      if(spec.route==='coach') {
        await p.start();
        for(let i=0;i<cfg.outcomes.length;i++) {
          const clock=new Date(Date.parse(input.clock)+i*3*86400000).toISOString();
          p.run(`pilotNow=${JSON.stringify(clock)};Date.now=()=>${Date.parse(clock)}`);
          const before=p.json('pilot.snapshot()'),preview=p.run(`pilot.prepare(${JSON.stringify({duration:cfg.duration,equipment:cfg.equipment,difficulty:'normal'})})`);
          const session={id:`${spec.id}/${i+1}`,clock,syntheticOutcome:cfg.outcomes[i],stateBefore:before,preview:plain(preview.plan),...resolved(p,preview.workout)};
          c.sessions.push(session);
          if(cfg.outcomes[i]!=='missed') {
            await p.run('pilot.begin().then(value=>{pilotTracker=value})');
            await p.run(`(async()=>{const work=pilotTracker.plannedWork().filter(x=>x.section==='main');for(const item of (${cfg.outcomes[i]==='partial'}?work.slice(0,1):work))await pilotTracker.recordDone(item.occurrenceId);})()`);
            session.syntheticResult=plain(await p.finish(cfg.outcomes[i]==='partial'?'exit':'complete'));
          }
          session.stateAfter=p.json('pilot.snapshot()');
        }
      } else if(spec.route==='generator') {
        const workout=p.app.GarageFitGenerator.generate({...cfg,catalogue:p.app.GarageFitData.exercises,random:rng(spec.seed)});
        c.sessions.push({id:spec.id,clock:input.clock,...resolved(p,workout)});
      } else if(spec.route==='fixed') {
        const workout=p.app.GarageFitData.fixedWorkouts[cfg.id];if(!workout)throw Error('Unknown fixed workout');
        c.sessions.push({id:spec.id,clock:input.clock,...resolved(p,workout,true)});
      } else throw Error('Unknown route');
      c.outcome='generated';
    } catch(error) {c.outcome=['family-not-feasible','session-prescription-infeasible'].includes(error.code)?'infeasible':'failed';c.error=plain({message:error.message,code:error.code,reasons:error.reasons,assessment:error.assessment});}
  }
  return {schemaVersion:1,manifest:input,cases};
}
// ---- Schema 2: current manifest (#449 DEC6). Schema 1 above stays the historical control. ----
const CURRENT_PROGRAMMES=Object.freeze({'general-fitness':3,'general-strength-4w':2,'build-arms':1,'tennis-conditioning':11});
const STANDALONE_STARTS=Object.freeze(['sevenMinute','abBlast','workout300','lowImpact','postRunReset','deskBreak']);
const EXECUTIONS=Object.freeze(['planned-only','missed','status-only','timed-actual','confirmed-load','unknown-load','partial','skipped']);
const ROUTES_V2=Object.freeze(['generator','generator-screen','standalone','coach-steps']);
const INFEASIBLE_CODES=Object.freeze(['family-not-feasible','session-prescription-infeasible','easy-construction-not-feasible','cardio-intensity-not-feasible']);
const MIXED_SEEDS=Object.freeze([362,7,28,91,105,512,906,2026,...Array.from({length:24},(_,i)=>1000+i)]);
const CLOCK_MODEL='plan-derived (R3): each step starts at the manifest clock plus its whole-day offset. Planned time comes from the resolved timeline (plannedSchedule): timed work uses its seconds; rep work uses the estimate the generator resolved for it (a step estimate, or the exercise estimate scaled to the planned reps), shared between the sides of a two-sided occurrence; every scheduled rest and changeover counts; an EMOM minute occupies its whole window, the remainder after the work being scheduled recovery; an AMRAP or density block occupies its cap. A synthetic record is stamped at the planned end of its work (a skip at its planned start); a timed actual moves later records by its elapsed difference, and a skip by its planned work, except inside an EMOM minute or an AMRAP block, which keep their fixed window unless work runs past it; the finish is stamped at the resulting duration.';
// Outcomes a manifest case may expect. search-limit is a bounded search that found no plan: never proven infeasibility.
const OUTCOMES=Object.freeze(['generated','infeasible','search-limit','failed']);
// Named restricted catalogues for limited-pool evidence: exercises matching the rule are removed from the
// catalogue the app uses for that case only (the canonical catalogue is never changed).
const RESTRICTED_POOLS=Object.freeze({'no-standing-rampup':"exercise.rampup&&exercise.bodyPosition!=='floor'",'no-rampup':'exercise.rampup'});
const day=(clock,offset)=>new Date(Date.parse(clock)+offset*86400000).toISOString();
function currentManifest() {
  const clock='2026-10-01T08:00:00.000Z',cases=[];
  const screen=(id,seed,configuration,purpose,expectedOutcome)=>cases.push({id,route:'generator-screen',seed,configuration,purpose,...(expectedOutcome?{expectedOutcome}:{})});
  const bodyweight={duration:20,focus:'balanced',bodyFocus:'full-body',equipment:[]};
  screen('generator-first-use-defaults',362,{...bodyweight,difficulty:'normal'},'first use: empty history, default Generator choices','generated');
  for(const seed of [7,105])for(const difficulty of ['easy','normal','hard'])screen(`generator-mixed-${difficulty}-seed-${seed}`,seed,{...bodyweight,difficulty},'matched Easy/Normal/Hard; reviewed changeover problem seed','generated');
  for(const difficulty of ['easy','normal','hard'])screen(`generator-strength-kit-${difficulty}-seed-1013`,1013,{duration:30,focus:'strength',bodyFocus:'full-body',difficulty,equipment:['dumbbells','bench']},'matched Easy/Normal/Hard: reviewed 30-minute Strength pair with dumbbells and bench','generated');
  screen('generator-easy-short',362,{...bodyweight,duration:10,difficulty:'easy'},'restricted: shortest standalone Easy','generated');
  screen('generator-easy-long-kit',362,{duration:45,focus:'strength',bodyFocus:'full-body',difficulty:'easy',equipment:['dumbbells','kettlebell','bench']},'long Easy with load-capable kit','generated');
  screen('generator-easy-cardio',362,{...bodyweight,focus:'cardio',difficulty:'easy'},'current Cardio under the Easy policy','generated');
  screen('generator-easy-upper',362,{...bodyweight,bodyFocus:'upper',difficulty:'easy'},'body focus with local-fatigue steering','generated');
  screen('generator-easy-history',362,{...bodyweight,difficulty:'easy',history:[['jumping-jacks','air-squat','push-up','plank'],['reverse-lunge','glute-bridge','dead-bug']]},'explicit synthetic recent-exercise history','generated');
  screen('generator-easy-swaps',105,{...bodyweight,difficulty:'easy',swaps:[[0,0],[0,1],[1,0]]},'swaps keep the policy; notice recomputed after each swap','generated');
  screen('generator-family-easy',362,{...bodyweight,workoutFamilyId:'strength-control',difficulty:'easy'},'policy-listed family under Easy','generated');
  screen('generator-family-normal',362,{...bodyweight,workoutFamilyId:'strength-control',difficulty:'normal'},'same family at Normal: unchanged','generated');
  screen('generator-easy-search-limit',1,{...bodyweight,difficulty:'easy',restrictedPool:'no-standing-rampup',chooseAlternative:0},'limited pool (R2): a bounded-search failure, its checked alternatives and the chosen one applied exactly','search-limit');
  screen('generator-easy-no-rampup',1,{...bodyweight,difficulty:'easy',restrictedPool:'no-rampup'},'limited pool (R2): no Ramp-up movement exists, so nothing incomplete is offered','infeasible');
  cases.push({id:'generator-family-restricted',route:'generator',seed:362,configuration:{workoutFamilyId:'core-stability',workoutFamilyVersion:null,duration:10,difficulty:'easy',equipment:[],excludedImpact:['medium','high'],movementRoom:false,bodyPositions:['standing']},purpose:'restricted inputs: true infeasibility with verified alternatives',expectedOutcome:'infeasible'});
  cases.push({id:'generator-unknown-policy-version',route:'generator',seed:362,configuration:{duration:20,difficulty:'easy',equipment:[],constructionPolicy:{id:'standalone-easy',version:99}},purpose:'negative control: an unknown policy version is an unexpected failure, never silently ignored',expectedOutcome:'failed'});
  for(const id of STANDALONE_STARTS)cases.push({id:`standalone-${id}`,route:'standalone',seed:364,configuration:{id},purpose:'public standalone start: actual detail, notice and played sequence',expectedOutcome:'generated'});
  cases.push({id:'standalone-lowImpact-10',route:'standalone',seed:364,configuration:{id:'lowImpact',duration:10},purpose:'Low Impact sides and transitions at the shortest duration',expectedOutcome:'generated'});
  const step=(offset,label,execution,input={},extra={})=>({day:offset,label,execution,input:{duration:30,difficulty:'normal',...input},...extra});
  const kit={'general-fitness':['dumbbells','kettlebell'],'general-strength-4w':['dumbbells','bench'],'build-arms':['dumbbells','bench'],'tennis-conditioning':['dumbbells','kettlebell']};
  const anchorSet={reps:10,load:12,loadUnit:'kg'};
  const coach=(programme,steps,settings)=>cases.push({id:`coach-${programme}-v${CURRENT_PROGRAMMES[programme]}`,route:'coach-steps',seed:365,configuration:{programme,version:CURRENT_PROGRAMMES[programme],equipment:kit[programme],...(settings?{settings}:{}),steps:steps.map(s=>({...s,input:{equipment:kit[programme],...s.input}}))},purpose:'current Coach programme: first use, history, load/readiness and distinct synthetic outcomes',expectedOutcome:'generated'});
  coach('general-fitness',[step(0,'first-session','status-only'),step(2,'timed-actual','timed-actual',{},{timedElapsedSeconds:20,feedback:'hard'}),step(3,'after-hard-feedback','planned-only'),step(3,'easy-today','status-only',{easyToday:true}),step(6,'partial','partial',{},{performed:1,note:'Stopped after the first round (synthetic).'}),step(9,'missed','missed'),step(18,'after-gap','status-only'),step(18,'no-kit-short','planned-only',{duration:10,equipment:[]})]);
  coach('general-strength-4w',[step(0,'confirmed-load-1','confirmed-load',{},{anchorSet}),step(3,'confirmed-load-2','confirmed-load',{},{anchorSet}),step(6,'unknown-load','unknown-load',{},{anchorSet:{reps:10}}),step(9,'easy-today','status-only',{easyToday:true}),step(12,'partial','partial',{},{performed:1,note:'Left after the first anchor set (synthetic).'}),step(15,'missed','missed'),step(24,'after-gap','planned-only'),step(24,'no-kit-short','planned-only',{duration:10,equipment:[]})]);
  coach('build-arms',[step(0,'confirmed-load-1','confirmed-load',{},{anchorSet}),step(3,'unknown-load','unknown-load',{},{anchorSet:{reps:10}}),step(6,'partial','partial',{},{performed:1,note:'One set only (synthetic).'}),step(9,'after-partial','planned-only'),step(9,'no-kit-short','planned-only',{duration:10,equipment:[]}),step(12,'explicit-skips','skipped',{},{skip:[0,2]})]);
  const tennisDay=offset=>day(clock,offset).slice(0,10);
  coach('tennis-conditioning',[step(0,'first-session','status-only'),step(2,'second-session','timed-actual',{},{timedElapsedSeconds:25}),step(4,'third-session','status-only'),step(7,'next-week','planned-only'),step(7,'tired','planned-only',{sessionContext:{readiness:{value:'tired',localDate:tennisDay(7)}}}),step(7,'tired-match-day','planned-only',{sessionContext:{readiness:{value:'tired',localDate:tennisDay(7)},plannedMatchDate:tennisDay(7)}})],{sportId:'tennis',focus:'movement',weeklyCoachFrequency:3});
  return {schemaVersion:2,name:'current',clock,clockModel:CLOCK_MODEL,cases};
}
// The 32 reviewed Mixed seeds, current standalone Easy and the unmarked legacy request side by side.
function mixedEasySlice() {
  const cases=[];
  for(const seed of MIXED_SEEDS)for(const variant of ['policy','legacy'])cases.push({id:`mixed-easy-${variant}-${seed}`,route:'generator',seed,configuration:{duration:20,focus:'balanced',bodyFocus:'full-body',difficulty:'easy',equipment:[],...(variant==='policy'?{constructionPolicy:'standalone-easy'}:{})},purpose:variant==='policy'?'standalone Easy as the Generator now requests it':'unmarked request: legacy Easy construction',expectedOutcome:'generated'});
  return {schemaVersion:2,name:'mixed-easy-slice',clock:'2026-10-01T08:00:00.000Z',clockModel:CLOCK_MODEL,cases};
}
const MANIFESTS=Object.freeze({historical:manifest,current:currentManifest,'mixed-easy-slice':mixedEasySlice});
function validateCurrent(input) {
  const bad=c=>!c||typeof c.id!=='string'||!c.id||!ROUTES_V2.includes(c.route)||!Number.isInteger(c.seed)||!c.configuration||typeof c.configuration!=='object'
    ||c.expectedOutcome!==undefined&&!OUTCOMES.includes(c.expectedOutcome)
    ||c.configuration.restrictedPool!==undefined&&(c.route!=='generator-screen'||!RESTRICTED_POOLS[c.configuration.restrictedPool])
    ||c.configuration.chooseAlternative!==undefined&&(c.route!=='generator-screen'||!Number.isInteger(c.configuration.chooseAlternative)||c.configuration.chooseAlternative<0)
    ||c.route==='standalone'&&!STANDALONE_STARTS.includes(c.configuration.id)
    ||c.route==='coach-steps'&&(!CURRENT_PROGRAMMES[c.configuration.programme]||!Array.isArray(c.configuration.steps)||!c.configuration.steps.length||c.configuration.steps.length>8
      ||c.configuration.steps.some(s=>!EXECUTIONS.includes(s.execution)||!Number.isInteger(s.day)||s.day<0||!s.input
        ||s.execution==='timed-actual'&&!Number.isInteger(s.timedElapsedSeconds)
        ||['confirmed-load','unknown-load'].includes(s.execution)&&!Number.isInteger(s.anchorSet?.reps)
        ||s.execution==='confirmed-load'&&!Number.isFinite(s.anchorSet?.load)
        ||s.execution==='partial'&&(!s.note||!Number.isInteger(s.performed))
        ||s.execution==='skipped'&&(!Array.isArray(s.skip)||!s.skip.length||s.skip.some(i=>!Number.isInteger(i)||i<0))));
  if(!Array.isArray(input.cases)||input.cases.length>64)throw Error('Invalid/beyond bounded manifest');
  if(!Number.isFinite(Date.parse(input.clock))||typeof input.clockModel!=='string'||input.cases.some(bad))throw Error('Invalid replay inputs');
  if(new Set(input.cases.map(x=>x.id)).size!==input.cases.length)throw Error('Duplicate case ID');
}
function setClock(p,clock){p.run(`pilotNow=${JSON.stringify(clock)};Date.now=()=>${Date.parse(clock)}`);}
function failure(error){return plain({message:error.message,code:error.code,reason:error.reason,reasons:error.reasons,assessment:error.assessment,issues:error.issues,constructionPolicy:error.constructionPolicy,adjustments:error.adjustments});}
// A bounded search that found no plan (reason 'search-limit') is not proven infeasibility.
const outcomeOf=error=>!INFEASIBLE_CODES.includes(error?.code)?'failed':error.reason==='search-limit'?'search-limit':'infeasible';
// The notice exactly as a preview shows it: rendered into the element by the shipped helper.
function noticeOf(p,elementId,exercises) {
  if(elementId)return p.json(`(()=>{const n=document.getElementById(${JSON.stringify(elementId)});return {shown:!n.classList.contains('hidden'),text:n.children.map(c=>c.textContent)}})()`);
  const tasks=p.app.GarageFitWorkoutPreview.setupNotice(p.app.document.createElement('p'),exercises);
  return {shown:tasks.length>0,text:tasks.length?['Before you start',tasks.join(' ')]:[]};
}
function resolvedCurrent(p,workout) {
  const record=resolved(p,workout);
  record.setupNotice=noticeOf(p,null,p.app.GarageFitWorkoutPreview.timelineExercises(record.timeline));
  record.constructionPolicy=plain(workout.constructionPolicy||null);
  record.plannedSchedule=plannedSchedule(record.timeline,record.workout);
  record.evidenceMeaning='All targets and loads are planned. plannedSchedule is planned time, never performed time. The notice lists only reviewed household setup for the exercises this plan plays.';
  return record;
}
// Drives the inline Generator screen (generateWorkout/swapGeneratedExercise) and records its own request.
function generatorScreen(p,spec,input,c) {
  const cfg=spec.configuration;
  if(cfg.history)p.app.localStorage.setItem('gf_generator_history',JSON.stringify(cfg.history));
  if(cfg.restrictedPool)p.run(`for(const [id,exercise] of Object.entries(CATALOGUE))if(${RESTRICTED_POOLS[cfg.restrictedPool]})delete CATALOGUE[id];`);
  p.run(`var exportRequest=null,exportGenerateCalls=0;(()=>{const original=GarageFitGenerator.generate;GarageFitGenerator.generate=function(options){exportGenerateCalls++;exportRequest={options:{...options,catalogue:'CATALOGUE'}};try{return original.apply(this,arguments)}catch(error){exportRequest.error=error;throw error}}})();
    state.ownedEquipment=${JSON.stringify(cfg.equipment||[])};
    Object.assign(generatorState,${JSON.stringify({workoutFamilyId:cfg.workoutFamilyId||null,duration:cfg.duration,focus:cfg.focus||'balanced',bodyFocus:cfg.bodyFocus||'full-body',difficulty:cfg.difficulty})});
    generateWorkout();`);
  const request=p.json('exportRequest.options'),error=p.run('exportRequest.error');
  const message=p.json(`(()=>{const n=document.getElementById('generatorFamilyError');return n.classList.contains('hidden')?null:n.textContent})()`);
  if(error) {
    const offers=p.json(`(()=>{const w=document.getElementById('generatorAlternatives');return {shown:!w.classList.contains('hidden'),choices:w.children.map(b=>({label:b.children[0].textContent,detail:b.children[0].children[0].textContent}))}})()`);
    c.sessions.push({id:spec.id,clock:input.clock,request,...(cfg.restrictedPool?{restrictedPool:{name:cfg.restrictedPool,removed:RESTRICTED_POOLS[cfg.restrictedPool]}}:{}),screen:{errorCopy:message,alternatives:offers},error:failure(error)});
    const outcome=outcomeOf(error);
    if(cfg.chooseAlternative!==undefined) {
      // The person's explicit choice of a checked alternative: the same workout must be shown, with no new draw.
      const offered=p.json(`generatorAlternatives.offers[${cfg.chooseAlternative}]?.workout??null`),calls=p.run('exportGenerateCalls');
      p.run(`document.getElementById('generatorAlternatives').children[${cfg.chooseAlternative}]?.onclick()`);
      const shown=p.json('generatorState.workout');
      c.sessions.push({id:`${spec.id}/chosen-alternative`,clock:input.clock,choice:{index:cfg.chooseAlternative,offerShownExactly:!!offered&&JSON.stringify(offered)===JSON.stringify(shown),
        additionalGenerateCalls:p.run('exportGenerateCalls')-calls,settings:p.json('({duration:generatorState.duration,difficulty:generatorState.difficulty})')},
        ...(offered?{...resolvedCurrent(p,p.run('generatorState.workout')),screenNotice:noticeOf(p,'generatorSetupNotice')}:{})});
    }
    return outcome;
  }
  c.sessions.push({id:spec.id,clock:input.clock,request,...resolvedCurrent(p,p.run('generatorState.workout')),screenNotice:noticeOf(p,'generatorSetupNotice')});
  for(const [i,[blockIndex,exerciseIndex]] of (cfg.swaps||[]).entries()) {
    const before=p.run(`generatorState.workout.main.blocks[${blockIndex}]?.exercises[${exerciseIndex}]?.id`);
    p.run(`swapGeneratedExercise(${blockIndex},${exerciseIndex})`);
    const after=p.run(`generatorState.workout.main.blocks[${blockIndex}]?.exercises[${exerciseIndex}]?.id`);
    c.sessions.push({id:`${spec.id}/swap-${i+1}`,clock:input.clock,swap:{blockIndex,exerciseIndex,from:before??null,to:after??null},...resolvedCurrent(p,p.run('generatorState.workout')),screenNotice:noticeOf(p,'generatorSetupNotice')});
  }
  return 'generated';
}
// Opens the public detail exactly as the Workouts screen does, then starts it and records what plays.
function standalone(p,spec,input,c) {
  const cfg=spec.configuration;
  for(const file of ['js/desk-break.js','js/workouts-ui.js'])vm.runInContext(fs.readFileSync(path.join(ROOT,file),'utf8'),p.app,{filename:file});
  // The detail screen is installed into the stand-in DOM without the static catalogue list.
  p.run(`document.querySelector=()=>null;document.getElementById('bottomNav').parentNode={insertBefore(){}};GarageFitWorkoutUI.install();`);
  const session={id:spec.id,clock:input.clock};
  if(cfg.id==='deskBreak') {session.detail=null;session.setupNotice={shown:false,text:[],reason:'Desk Break starts from its card; it has no preview screen.'};p.run('GarageFitWorkoutUI.startDeskBreak()');}
  else {
    p.run(`GarageFitWorkoutUI.openWorkoutDetail(${JSON.stringify(cfg.id)})`);
    if(cfg.duration)p.run(`GarageFitWorkoutUI.selectLowImpactDuration(${cfg.duration})`);
    session.detail=p.json(`GarageFitWorkoutUI.detailDefinition(${JSON.stringify(cfg.id)})`);
    session.setupNotice=noticeOf(p,'fixedSetupNotice');
    p.run('GarageFitWorkoutUI.startSelectedWorkout()');
  }
  session.played=p.json(`({key:state.key,running:state.running||workoutState.running,list:state.list.map(x=>({...x,timedCues:undefined})),workout:workoutState.running?workoutState.workout:null,challenge:workoutState.running?workoutState.challenge||null:null})`);
  if(!session.played.running)throw Error('Standalone start did not begin playback');
  session.evidenceMeaning='Planned only: the detail and the sequence the player was handed (sides, work, rest/transition, user-led targets). Nothing was performed.';
  c.sessions.push(session);return 'generated';
}
// Planned time from the resolved timeline (R2). Timed work uses its seconds; rep work its catalogue
// estimate, shared between the side phases of one two-sided occurrence (the estimate covers both sides).
// Rests and changeovers count as scheduled. An EMOM minute occupies its window: the remainder after the
// work is scheduled recovery. AMRAP and density blocks occupy their cap; the remainder is variable work.
// Scheduled recovery versus changeover, as the player labels them: interval, set and complex changes
// show "Change over"; the ready countdown, section, block and setup transitions move between parts.
const RECOVERY_KINDS=new Set(['rest','round-rest','set-rest','complex-rest','pyramid-rest','ladder-rest','density-rest']);
const CHANGEOVER_KINDS=new Set(['ready','transition','block-transition','setup-transition','interval-rest','set-change','complex-change']);
// The rep-work estimate of one occurrence, as the generator resolved it: a step's own estimate
// (ladder, pyramid, complex, density, occurrence targets), else the block exercise's estimate
// scaled to the planned reps when they differ from its prescription (EMOM minute targets).
// Like the generator's, the estimate covers both sides of two-sided work.
function repEstimate(phase) {
  if(Number.isFinite(phase.estimatedSeconds))return phase.estimatedSeconds;
  const exercise=phase.exercise||{},estimate=Number(exercise.estimatedSeconds)||0,planned=phase.plannedPrescription,canonical=exercise.prescription;
  if(planned&&canonical&&planned.type===canonical.type&&!planned.type.includes('timed')&&canonical.value>0&&planned.value!==canonical.value)
    return Math.ceil(estimate*planned.value/canonical.value);
  return estimate;
}
function plannedSchedule(timeline,workout) {
  const sides=new Map(),base=phase=>phase.side?phase.occurrenceId.slice(0,-(phase.side.length+1)):phase.occurrenceId;
  for(const phase of timeline)if(phase.kind==='exercise')sides.set(base(phase),(sides.get(base(phase))||0)+1);
  const capped={},lastOfBlock={};
  timeline.forEach((phase,index)=>{if(phase.kind==='exercise'&&phase.section==='main'&&['amrap','density'].includes(phase.protocol))lastOfBlock[phase.blockIndex]=index;});
  const occurrences=[],totals={workSeconds:0,scheduledRecoverySeconds:0,changeoverSeconds:0,capRemainderSeconds:0};
  let elapsed=0,emomStart={},previous=null;
  timeline.forEach((phase,index)=>{
    if(phase.kind!=='exercise') {
      if(!RECOVERY_KINDS.has(phase.kind)&&!CHANGEOVER_KINDS.has(phase.kind))throw new Error(`Unclassified timeline phase: ${phase.kind}`);
      const seconds=Number.isFinite(phase.seconds)?phase.seconds:0;elapsed+=seconds;
      const kind=RECOVERY_KINDS.has(phase.kind)?'scheduledRecoverySeconds':'changeoverSeconds';totals[kind]+=seconds;
      if(previous)previous[kind==='scheduledRecoverySeconds'?'recoveryAfterSeconds':'changeoverAfterSeconds']+=seconds;
      return;
    }
    const count=sides.get(base(phase))||1,estimate=repEstimate(phase);
    const workSeconds=Number.isFinite(phase.seconds)?phase.seconds:estimate/count;
    const entry={occurrenceId:phase.occurrenceId,exerciseId:phase.exercise?.id??null,section:phase.section,side:phase.side||null,
      basis:Number.isFinite(phase.seconds)?'timed':count>1?'rep-estimate-per-side':'rep-estimate',startSeconds:elapsed,workSeconds,endSeconds:0,recoveryAfterSeconds:0,changeoverAfterSeconds:0};
    if(phase.protocol==='emom') {
      const key=phase.blockIndex;if(emomStart[key]===undefined||phase.slotIndex===0)emomStart[key]=elapsed-(phase.startsAtSeconds||0);
      const slotStart=emomStart[key]+phase.startsAtSeconds,slotEnd=emomStart[key]+phase.endsAtSeconds;
      entry.basis+='-in-emom-minute';entry.startSeconds=Math.max(elapsed,slotStart);entry.endSeconds=entry.startSeconds+workSeconds;
      entry.slotEndSeconds=slotEnd;entry.recoveryAfterSeconds=Math.max(0,slotEnd-entry.endSeconds);
      totals.scheduledRecoverySeconds+=entry.recoveryAfterSeconds;elapsed=Math.max(slotEnd,entry.endSeconds);
    } else {
      if(['amrap','density'].includes(phase.protocol)&&capped[phase.blockIndex]===undefined)capped[phase.blockIndex]=elapsed;
      entry.endSeconds=elapsed+workSeconds;elapsed=entry.endSeconds;
    }
    totals.workSeconds+=workSeconds;occurrences.push(entry);previous=entry;
    if(lastOfBlock[phase.blockIndex]===index&&phase.section==='main') {
      const block=workout?.main?.blocks?.[phase.blockIndex],cap=block?.prescription?.capSeconds??block?.prescription?.timeCapSeconds;
      if(Number.isFinite(cap)&&elapsed<capped[phase.blockIndex]+cap){entry.capRemainderSeconds=capped[phase.blockIndex]+cap-elapsed;totals.capRemainderSeconds+=entry.capRemainderSeconds;elapsed=capped[phase.blockIndex]+cap;}
    }
  });
  // The displayed estimate leaves out the player's ready countdown and, outside Athletic plans, the
  // section transitions; the difference is reported rather than hidden.
  const estimate=workout?.estimatedSeconds;
  return {model:'plan-derived (R2)',totalSeconds:elapsed,...totals,
    ...(Number.isFinite(estimate)?{workoutEstimateSeconds:estimate,timelineMinusEstimateSeconds:elapsed-estimate}:{}),occurrences};
}
async function coachSteps(p,spec,input,c) {
  const cfg=spec.configuration;
  setClock(p,input.clock);
  await p.run(`pilot.start(pilotDef,${JSON.stringify(cfg.equipment)}${cfg.settings?','+JSON.stringify(cfg.settings):''})`);
  for(const [i,step] of cfg.steps.entries()) {
    const start=day(input.clock,step.day);setClock(p,start);
    const session={id:`${spec.id}/${i+1}`,label:step.label,clock:start,input:step.input,execution:step.execution,stateBefore:p.json('pilot.snapshot()')};
    c.sessions.push(session);
    const prepared=p.run(`pilot.prepare(${JSON.stringify(step.input)})`);
    session.preview=plain(prepared.plan);
    if(!prepared.workout) {
      session.evidenceKind=(session.preview.conflicts||[]).some(x=>x.code==='tennis-rest-recommended')?'rest-no-plan':'infeasible';
      session.stateAfter=p.json('pilot.snapshot()');continue;
    }
    Object.assign(session,resolvedCurrent(p,prepared.workout));
    if(['planned-only','missed'].includes(step.execution)) {session.evidenceKind=step.execution==='missed'?'missed':'planned';session.stateAfter=p.json('pilot.snapshot()');continue;}
    const schedule=session.plannedSchedule,planned=new Map(schedule.occurrences.map(x=>[x.occurrenceId,x])),records=[];let drift=0,last=0;
    await p.run('pilot.begin().then(value=>{pilotTracker=value})');
    const work=p.json(`pilotTracker.plannedWork().filter(x=>x.section==='main')`),anchors=new Set(p.json('pilot.snapshot().state.anchors.map(a=>a.requirementId)'));
    const chosen=step.execution==='partial'?work.slice(0,step.performed+1):work,skip=new Set(step.execution==='skipped'?step.skip:[]);
    // The player holds an AMRAP block to its deadline: work skipped or shortened inside it changes
    // the time left in the cap, never when the block ends. (A density block is not held: the player
    // ends it once its fixed work is settled, so a skip there still moves later records.)
    const amrapPhases=new Map(session.timeline.filter(x=>x.kind==='exercise'&&x.protocol==='amrap').map(x=>[x.occurrenceId,x]));
    const amrapLast=new Map([...amrapPhases.values()].map(x=>[x.blockIndex,x.occurrenceId])),amrapStartDrift=new Map();
    for(const [index,item] of chosen.entries()) {
      const amrap=amrapPhases.get(item.occurrenceId);
      if(amrap&&!amrapStartDrift.has(amrap.blockIndex))amrapStartDrift.set(amrap.blockIndex,drift);
      const rx=item.prescription||{},timed=rx.seconds!=null&&(!['emom','density'].includes(rx.protocol)&&!rx.variableTarget||rx.timed);
      const plan=planned.get(item.occurrenceId),inMinute=plan.basis.endsWith('-in-emom-minute');
      let record,at=plan.endSeconds+drift;
      if(skip.has(index)) {
        // An explicit skip: nothing performed, recorded as the occurrence would start; untimed work it saves moves later records.
        record={kind:'skipped',call:`recordSkip(${JSON.stringify(item.occurrenceId)})`};at=plan.startSeconds+drift;if(!inMinute)drift-=plan.workSeconds;
      }
      else if(step.execution==='partial'&&index===step.performed)record={kind:'partial',call:`recordPartial(${JSON.stringify(item.occurrenceId)},${JSON.stringify({note:step.note})})`};
      else if(step.execution==='timed-actual'&&timed) {
        record={kind:'synthetic-timed',plannedSeconds:rx.seconds,elapsedSeconds:step.timedElapsedSeconds,call:`recordTimed(${JSON.stringify(item.occurrenceId)},${JSON.stringify({plannedSeconds:rx.seconds,elapsedSeconds:step.timedElapsedSeconds})})`};
        // An EMOM minute keeps its window: a shorter or longer effort changes its recovery, not later minutes.
        if(inMinute)at=plan.startSeconds+drift+step.timedElapsedSeconds;else{drift+=step.timedElapsedSeconds-rx.seconds;at=plan.endSeconds+drift;}
      }
      else if(['confirmed-load','unknown-load'].includes(step.execution)&&item.requirementId&&anchors.has(item.requirementId)) {
        const set=step.execution==='confirmed-load'?{reps:step.anchorSet.reps,load:step.anchorSet.load,loadUnit:step.anchorSet.loadUnit||'kg',loadInterpretation:'total'}:{reps:step.anchorSet.reps,load:null};
        record={kind:step.execution==='confirmed-load'?'confirmed-load':'unknown-load',sets:[set],call:`recordAnchor(${JSON.stringify(item.occurrenceId)},${JSON.stringify({status:'completed',sets:[set]})})`};
      } else record={kind:'status-only',call:`recordDone(${JSON.stringify(item.occurrenceId)})`};
      last=at;
      // Leaving an AMRAP block: its cap absorbs earlier finishes; only work running past the cap moves on.
      if(amrap&&amrapLast.get(amrap.blockIndex)===item.occurrenceId)drift=Math.max(amrapStartDrift.get(amrap.blockIndex),drift-(plan.capRemainderSeconds||0));
      const recordedAt=new Date(Date.parse(start)+at*1000).toISOString();setClock(p,recordedAt);
      await p.run(`pilotTracker.${record.call}`);
      delete record.call;records.push({occurrenceId:item.occurrenceId,exerciseId:item.exerciseId,recordedAt,plannedStartSeconds:plan.startSeconds,plannedWorkSeconds:plan.workSeconds,...record});
    }
    // Every planned Main occurrence as the tracker holds it: performed, partial, skipped or never recorded (unknown).
    session.occurrenceOutcomes=p.json(`pilotTracker.plannedWork().filter(x=>x.section==='main').map(x=>{const o=pilotTracker.outcome(x.occurrenceId);return {occurrenceId:x.occurrenceId,exerciseId:x.exerciseId,outcome:o?o.status:'unrecorded'}})`);
    const duration=step.execution==='partial'?last:schedule.totalSeconds+drift;
    setClock(p,new Date(Date.parse(start)+duration*1000).toISOString());
    session.syntheticRecords=records;
    session.syntheticResult=plain(await p.run(`pilot.finish(${JSON.stringify(step.execution==='partial'?'exit':'complete')},${JSON.stringify({difficulty:step.feedback||'about-right'})},${duration})`));
    const kind={'status-only':'status-only','timed-actual':'synthetic-timed','confirmed-load':'confirmed-load','unknown-load':'unknown-load',partial:'partial',skipped:'skipped'}[step.execution];
    // A requested actual the plan cannot carry (no timed work, no anchor) is reported as status-only, never invented.
    session.evidenceKind=kind==='status-only'||records.some(r=>r.kind===kind)?(kind==='skipped'?'explicit-skips':kind):'status-only';
    if(session.evidenceKind==='status-only'&&kind!=='status-only')session.executionNote=`No ${kind} work in this plan; its Main occurrences were recorded status-only.`;
    session.stateAfter=p.json('pilot.snapshot()');
  }
  return 'generated';
}
async function sampleCurrent(input) {
  validateCurrent(input);
  const cases=[];
  for(const spec of input.cases) {
    const c={...plain(spec),sessions:[]};cases.push(c);
    try {
      const cfg=spec.configuration,p=context(cfg.programme||'general-fitness',cfg.version||3,spec.seed);
      setClock(p,input.clock);
      if(spec.route==='generator') {
        const options={...cfg};if(options.workoutFamilyId&&options.workoutFamilyVersion==null)options.workoutFamilyVersion=p.app.GarageFitWorkoutFamilies.currentVersion(options.workoutFamilyId);
        try {c.sessions.push({id:spec.id,clock:input.clock,request:options,...resolvedCurrent(p,p.app.GarageFitGenerator.generate({...options,catalogue:p.app.GarageFitData.exercises,random:rng(spec.seed)}))});c.outcome='generated';}
        catch(error){c.sessions.push({id:spec.id,clock:input.clock,request:options,error:failure(error)});c.outcome=outcomeOf(error);}
      } else if(spec.route==='generator-screen')c.outcome=generatorScreen(p,spec,input,c);
      else if(spec.route==='standalone')c.outcome=standalone(p,spec,input,c);
      else c.outcome=await coachSteps(p,spec,input,c);
    } catch(error) {c.outcome='failed';c.error=failure(error);}
    if(c.expectedOutcome)c.matchesExpected=c.outcome===c.expectedOutcome;
  }
  return {schemaVersion:2,manifest:input,cases};
}
function markdownCurrent(packet) {
  const lines=['# Synthetic editorial evidence — NOT a safety assessment',
    `Source: ${packet.provenance.sourceSha}; schema 2 (${packet.manifest.name||'custom'} manifest). No findings accepted, no launch clearance.`,
    `Clock model: ${packet.manifest.clockModel}`,
    'Full resolved records and synthetic state/results are in packet.json. Evidence kinds are kept apart: planned targets, status-only completion, explicit synthetic timed actuals, confirmed or unknown loads, partial work, explicit skips, unrecorded (unknown) work, missed sessions, rest/no-plan, true infeasibility, a bounded search that found no plan (search-limit, not proven infeasible) and unexpected failure. No performed quantity is inferred from a plan.'];
  const taught=new Set();
  for(const c of packet.cases) {
    lines.push(`## ${c.id}: ${c.outcome}${c.expectedOutcome?` (expected ${c.expectedOutcome}${c.matchesExpected?'':'; MISMATCH'})`:''}`,`Route: ${c.route}; purpose: ${c.purpose}; seed ${c.seed}`,`Configuration: ${JSON.stringify(c.configuration)}`);
    if(c.error)lines.push(`Unexpected failure: ${JSON.stringify(c.error)}`);
    for(const s of c.sessions) {
      lines.push(`### ${s.id} (${s.clock})${s.label?' — '+s.label:''}`);
      if(s.evidenceKind)lines.push(`Evidence: ${s.evidenceKind}; execution input: ${s.execution}; Coach input: ${JSON.stringify(s.input)}`);
      if(s.request)lines.push(`Request as sent: ${JSON.stringify(s.request)}`);
      if(s.swap)lines.push(`Swap: ${JSON.stringify(s.swap)}`);
      if(s.restrictedPool)lines.push(`Restricted pool: ${s.restrictedPool.name} (removed where ${s.restrictedPool.removed})`);
      if(s.error) {
        lines.push(`${s.screen&&s.screen.errorCopy?`Screen message: “${s.screen.errorCopy}”. `:''}Outcome: ${outcomeOf(s.error)}${s.error.reason?` (${s.error.reason})`:''}`);
        if(s.screen&&s.screen.alternatives)lines.push(`Checked alternatives shown: ${s.screen.alternatives.shown?s.screen.alternatives.choices.map(x=>`“${x.label}” (${x.detail})`).join('; '):'none'}`);
        const {adjustments,...rest}=s.error;
        lines.push(`Error: ${JSON.stringify(rest)}`);
        for(const offer of adjustments||[])lines.push(`- Offer ${offer.code}: ${offer.value}; exact workout ${offer.workout?`${offer.workout.duration} min ${offer.workout.difficulty}, phases ${['warmup','rampup','cooldown'].map(x=>x+' '+offer.workout[x].exercises.length).join(', ')}, main blocks ${offer.workout.main.blocks.length}`:'missing'}`);
      }
      if(s.choice)lines.push(`Chosen alternative ${s.choice.index}: shown exactly ${s.choice.offerShownExactly}; additional generate calls ${s.choice.additionalGenerateCalls}; settings ${JSON.stringify(s.choice.settings)}`);
      if(s.preview)lines.push(`Coach rationale: ${JSON.stringify(s.preview.rationale)}${(s.preview.conflicts||[]).length?`; conflicts: ${JSON.stringify(s.preview.conflicts)}`:''}`);
      const notice=s.screenNotice||s.setupNotice;
      if(notice)lines.push(`Before you start: ${notice.shown?notice.text.join(' — '):'not shown'}${notice.reason?' ('+notice.reason+')':''}`);
      if(s.workout) {
        lines.push(`Workout: ${s.workout.name||s.workout.workoutFamilyId||'ordinary'}; difficulty ${s.workout.difficulty}; construction policy ${JSON.stringify(s.workout.constructionPolicy||null)}; estimated seconds: ${s.workout.estimatedSeconds??'not specified'}`);
        for(const [i,block] of (s.workout.main?.blocks||[]).entries())lines.push(`Block ${i}: ${block.protocol}; ${JSON.stringify(block.prescription)}`);
        if(s.plannedSchedule)lines.push(`Planned schedule: ${s.plannedSchedule.totalSeconds} s total${Number.isFinite(s.plannedSchedule.workoutEstimateSeconds)?` (shown estimate ${s.plannedSchedule.workoutEstimateSeconds} s; ready countdown and transitions ${s.plannedSchedule.timelineMinusEstimateSeconds} s)`:''}; work ${s.plannedSchedule.workSeconds} s; scheduled recovery ${s.plannedSchedule.scheduledRecoverySeconds} s; changeovers ${s.plannedSchedule.changeoverSeconds} s${s.plannedSchedule.capRemainderSeconds?`; capped-block remainder ${s.plannedSchedule.capRemainderSeconds} s`:''}`);
        const timing=new Map((s.plannedSchedule?.occurrences||[]).map(x=>[x.occurrenceId,x]));
        for(const step of s.timeline||[]) {
          if(step.kind!=='exercise') {lines.push(`- ${step.section||'session'}: ${step.kind}, ${step.seconds??'unspecified'} seconds${step.label?' — '+step.label:''}`);continue;}
          const work=s.plannedWork.find(w=>w.occurrenceId===step.occurrenceId),t=timing.get(step.occurrenceId);
          lines.push(`- ${step.occurrenceId}: ${step.section} / ${step.exercise.id} / ${step.exercise.bodyPosition||'position unspecified'} / ${step.side||'bilateral'}; planned ${JSON.stringify(work?.prescription||{})}${t?`; planned time ${t.startSeconds}–${t.endSeconds} s (${t.basis}${t.recoveryAfterSeconds?`; then ${t.recoveryAfterSeconds} s scheduled recovery`:''})`:''}`);
        }
      }
      if(s.detail)lines.push(`Detail: ${s.detail.name}; ${s.detail.format}; ${s.detail.description}`,...s.detail.exercises.map((x,i)=>`- ${i+1}. ${x.id} — ${x.target}${x.note?' — '+x.note:''}`));
      if(s.played) {
        lines.push(`Played (${s.played.key||s.played.workout?.id}):`);
        for(const x of s.played.list||[])lines.push(`- ${x.id} / ${x.side||'bilateral'}; work ${x.work??'—'} s; reps ${x.reps??'—'}; rest/transition after ${x.rest??x.transition??0} s`);
        for(const x of s.played.workout?.exercises||[])lines.push(`- ${x.id}: ${x.reps} reps${x.note?' ('+x.note+')':''}; no timed rest (user-led)`);
      }
      for(const r of s.syntheticRecords||[])lines.push(`- synthetic ${r.kind} @ ${r.recordedAt}: ${r.occurrenceId} (${r.exerciseId})${r.sets?' sets '+JSON.stringify(r.sets):''}${r.elapsedSeconds!=null?` elapsed ${r.elapsedSeconds}/${r.plannedSeconds} s`:''}`);
      if(s.occurrenceOutcomes) {
        const count=s.occurrenceOutcomes.reduce((m,x)=>(m[x.outcome]=(m[x.outcome]||0)+1,m),{});
        lines.push(`Main occurrence outcomes as tracked: ${Object.entries(count).map(([k,v])=>`${k} ${v}`).join(', ')} (unrecorded = unknown, never assumed done or skipped)`);
      }
      if(s.syntheticResult)lines.push(`Synthetic result: ${s.syntheticResult.finalStatus}; ${s.syntheticResult.startedAt} → ${s.syntheticResult.endedAt}; actual duration ${s.syntheticResult.actualDurationSeconds} s; performed occurrences ${s.syntheticResult.performedWork.length}/${s.syntheticResult.plannedWork.length}`);
      const fresh=Object.entries(s.catalogue||{}).filter(([id])=>!taught.has(id));
      if(fresh.length)lines.push('Canonical teaching, first appearance (approved guidance unavailable is an evidence gap):');
      for(const [id,ex] of fresh){taught.add(id);lines.push(`- **${id}**: ${ex.authored.instruction} Equipment: ${JSON.stringify(ex.authored.equipment)}; difficulty: ${ex.authored.difficulty}; impact: ${ex.authored.impact}; position: ${ex.authored.bodyPosition}. Guidance: ${ex.approvedGuidance?JSON.stringify(ex.approvedGuidance):'unavailable'}`);}
    }
  }
  return lines.join('\n\n')+'\n';
}
// Replays an archive's own inputs through the maintained path into a fresh directory and compares
// everything except provenance (source SHA, dirty flag, Node and file hashes).
async function replay(original,next) {
  verify(original);
  const input=JSON.parse(fs.readFileSync(path.join(original,'inputs.json'))),before=JSON.parse(fs.readFileSync(path.join(original,'packet.json')));
  const after=plain(await write(next,input)),strip=x=>{const copy={...x};delete copy.provenance;return JSON.stringify(copy);};
  const byId=packet=>new Map(packet.cases.map(c=>[c.id,JSON.stringify(c)]));
  const a=byId(before),b=byId(after);
  const differing=[...new Set([...a.keys(),...b.keys()])].filter(id=>a.get(id)!==b.get(id));
  return {identicalExceptProvenance:strip(before)===strip(after),schemaVersion:after.schemaVersion,cases:after.cases.length,differingCases:differing,
    original:{sourceSha:before.provenance?.sourceSha,dirty:before.provenance?.dirty},replay:{sourceSha:after.provenance.sourceSha,dirty:after.provenance.dirty}};
}
function markdown(packet) {
  if(packet.schemaVersion===2)return markdownCurrent(packet);
  const lines=['# Synthetic editorial evidence — NOT a safety assessment',
    `Source: ${packet.provenance.sourceSha}; schema 1. No findings accepted, no launch clearance.`,
    'Full resolved records and synthetic state/results are in packet.json. All doses/loads below are planned.'];
  for(const c of packet.cases) {
    lines.push(`## ${c.id}: ${c.outcome}`,`Purpose: ${c.purpose}; seed ${c.seed}`,`Configuration: ${JSON.stringify(c.configuration)}`);
    if(c.error)lines.push(JSON.stringify(c.error));
    for(const s of c.sessions) {
      lines.push(`### ${s.id} (${s.clock})`,s.syntheticOutcome?`Synthetic outcome: ${s.syntheticOutcome}`:'Unperformed proposed workout');
      if(s.preview)lines.push(`Coach rationale: ${JSON.stringify(s.preview.rationale)}`);
      lines.push(`Workout: ${s.workout.name||s.workout.workoutFamilyId||'legacy'}; estimated seconds: ${s.workout.estimatedSeconds??'not specified'}; termination: ${JSON.stringify(s.workout.termination||null)}`);
      for(const [i,block] of (s.workout.main?.blocks||[]).entries())lines.push(`Block ${i}: ${block.protocol}; ${JSON.stringify(block.prescription)}`);
      for(const step of s.timeline||[]) {
        if(step.kind!=='exercise') {lines.push(`- ${step.section}: ${step.kind}, ${step.seconds??'unspecified'} seconds${step.label?' — '+step.label:''}`);continue;}
        const work=s.plannedWork.find(w=>w.occurrenceId===step.occurrenceId);
        lines.push(`- ${step.occurrenceId}: ${step.section} / ${step.exercise.id} / ${step.side||'bilateral'}; target ${JSON.stringify(work?.prescription||{})}`);
      }
      for(const item of s.fixedOccurrences||[])lines.push(`- ${item.occurrenceId}: ${item.exercise.id}; authored dose ${JSON.stringify(item.exercise)}; repeat/stop ${JSON.stringify(item.termination)}`);
      lines.push('Canonical teaching (approved guidance unavailable is an evidence gap):');
      for(const [id,ex] of Object.entries(s.catalogue))lines.push(`- **${id}**: ${ex.authored.instruction} Equipment: ${JSON.stringify(ex.authored.equipment)}; difficulty: ${ex.authored.difficulty}; impact: ${ex.authored.impact}. Guidance: ${ex.approvedGuidance?JSON.stringify(ex.approvedGuidance):'unavailable'}`);
    }
  }
  return lines.join('\n\n')+'\n';
}
function verify(directory) {
  const list=JSON.parse(fs.readFileSync(path.join(directory,'checksums.json')));
  if(list.schemaVersion!==1||!list.files||Object.keys(list.files).length!==4)throw Error('Invalid checksum manifest');
  for(const name of ['inputs.json','packet.json','review.md','findings.json'])if(hash(fs.readFileSync(path.join(directory,name)))!==list.files[name])throw Error('Checksum mismatch: '+name);
  // Schema 1 archives and schema 2 packets both read back; the packet must carry its own inputs.
  const inputs=JSON.parse(fs.readFileSync(path.join(directory,'inputs.json'))),packet=JSON.parse(fs.readFileSync(path.join(directory,'packet.json')));
  if(![1,2].includes(packet.schemaVersion)||packet.schemaVersion!==inputs.schemaVersion)throw Error('Unsupported packet schema');
  if(JSON.stringify(packet.manifest)!==JSON.stringify(inputs))throw Error('Packet does not match its inputs');
  return true;
}
async function write(directory,input=manifest()) {
  directory=path.resolve(directory);
  if(directory===ROOT||directory.startsWith(ROOT+path.sep))throw Error('Evidence must be outside the repository/shipped assets');
  if(fs.existsSync(directory))throw Error('Use a fresh output directory');
  const packet=await sample(input);
  const sourceSha=execFileSync('git',['rev-parse','HEAD'],{cwd:ROOT,encoding:'utf8'}).trim();
  packet.provenance={sourceSha,dirty:!!execFileSync('git',['status','--porcelain'],{cwd:ROOT,encoding:'utf8'}).trim(),node:process.version,
    sourceHashes:Object.fromEntries(['index.html',...fs.readdirSync(path.join(ROOT,'js')).filter(x=>x.endsWith('.js')).map(x=>'js/'+x),...fs.readdirSync(path.join(ROOT,'data')).filter(x=>x.endsWith('.js')).map(x=>'data/'+x),'scripts/safety-review/export.js','tests/helpers/app-context.js','tests/helpers/coach-pilot.js'].map(f=>[f,hash(fs.readFileSync(path.join(ROOT,f)))])),identity:'Case/session IDs are stable; production workout IDs use the pinned clock. Source SHA plus hashes identify implementation, family and policy versions are also retained in resolved records.'};
  fs.mkdirSync(directory,{recursive:true});
  const files={'inputs.json':JSON.stringify(input,null,2)+'\n','packet.json':JSON.stringify(packet,null,2)+'\n','review.md':markdown(packet),'findings.json':JSON.stringify({schemaVersion:1,status:'not-reviewed',findings:[],findingTemplate:{caseId:null,occurrenceId:null,evidence:null,plausibleHarm:null,severity:null,confidence:null,uncertainty:null,mitigation:null,references:[],challenge:{reviewer:null,independentFraming:null,outcome:null},humanDisposition:{decision:'deferred',rationale:'Awaiting human review'}}},null,2)+'\n'};
  for(const [name,body] of Object.entries(files))fs.writeFileSync(path.join(directory,name),body);
  fs.writeFileSync(path.join(directory,'checksums.json'),JSON.stringify({schemaVersion:1,files:Object.fromEntries(Object.entries(files).map(([name,body])=>[name,hash(body)]))},null,2)+'\n');
  verify(directory);return packet;
}
if(require.main===module)(async()=>{
  const args=process.argv.slice(2),flag=args.indexOf('--manifest'),name=flag>=0?args.splice(flag,2)[1]:null;
  const [command,directory,extra]=args;
  if(name&&!MANIFESTS[name])throw Error('Unknown manifest: '+name+' (choose '+Object.keys(MANIFESTS).join(', ')+')');
  if(command==='verify'&&directory) {verify(directory);console.log('Local readback checksums verified.');}
  else if(command==='export'&&directory) {
    if(name&&extra)throw Error('Give either --manifest or an inputs file, not both');
    const p=await write(directory,extra?JSON.parse(fs.readFileSync(extra)):MANIFESTS[name||'historical']());
    console.log(JSON.stringify({schemaVersion:p.schemaVersion,cases:p.cases.length,sessions:p.cases.reduce((n,c)=>n+c.sessions.length,0),outcomes:p.cases.map(c=>[c.id,c.outcome]),archive:'local-verified; not uploaded; not reviewed'}));
    if(p.cases.some(c=>c.expectedOutcome?!c.matchesExpected:c.outcome==='failed'))process.exitCode=1;
  }
  else if(command==='replay'&&directory&&extra) {const report=await replay(directory,extra);console.log(JSON.stringify(report,null,2));if(!report.identicalExceptProvenance)process.exitCode=1;}
  else throw Error('Usage: node scripts/safety-review/export.js export OUTSIDE_REPO [inputs.json | --manifest historical|current|mixed-easy-slice] | verify DIRECTORY | replay ORIGINAL_DIRECTORY NEW_OUTSIDE_REPO');
})().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={manifest,currentManifest,mixedEasySlice,MANIFESTS,OUTCOMES,RESTRICTED_POOLS,RECOVERY_KINDS,CHANGEOVER_KINDS,outcomeOf,plannedSchedule,sample,write,verify,replay,markdown};
