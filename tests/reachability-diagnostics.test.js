const test=require('node:test');
const assert=require('node:assert/strict');

global.window=global;
require('../js/timed-cues.js');
require('../data/equipment.js');
require('../data/exercises.js');
require('../js/generator.js');
const audit=require('../scripts/audit-exercise-reachability.js');

const G=GarageFitGenerator;
const real=GarageFitData.exercises;
function random(seed){return()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296}}
// Generated workout ids carry a timestamp; everything else must match exactly.
const comparable=workout=>JSON.stringify(workout,(key,value)=>key==='id'&&typeof value==='string'&&value.startsWith('generated-')?'generated':value);
const LABELS=new Set(['phase/metadata mismatch','supporting-role crowding','fixed candidate-window crowding','stronger direct variants',
  'equipment-context limitation','duplicate/family/repetition filtering','later-stage rejection','insufficient evidence']);

// Bodyweight catalogue plus a synthetic supporting-role core exercise with minimal strength and
// cardio: eligible for Main, but outscored in every slot of this small matrix. The Main pool is
// pinned so later bodyweight catalogue additions do not change the synthetic's competitors.
const FIXTURE_MAIN=new Set(['air-squat','reverse-lunge','walking-lunge','push-up','pike-push-up','plank','side-plank','abdominal-crunch',
  'bicycle-crunch','leg-raises','mountain-climbers','jumping-jacks','high-knees','burpees','squat-jumps','skater-jumps','cossack-squat',
  'switch-kicks','glute-bridge','ski-abs','curtsy-lunge','kick-through','bear-crawl']);
function fixtureCatalogue(rename=id=>id){
  // This synthetic scoring-boundary characterisation pins both the peer IDs and
  // their pre-#407 ratings; live-catalogue reachability is audited separately.
  const peers=require('./helpers/coach-fixtures').catalogueBeforeMetadata407(real);
  const catalogue={};
  for(const exercise of Object.values(peers))if(!exercise.equipment.length&&(!exercise.generator||FIXTURE_MAIN.has(exercise.id)))
    catalogue[rename(exercise.id)]=Object.assign({},exercise,{id:rename(exercise.id)});
  const synthetic=Object.assign({},real['abdominal-crunch'],{id:rename('synthetic-weak-core'),name:'Synthetic weak core',strength:1,cardio:1,mainRole:'supporting'});
  catalogue[synthetic.id]=synthetic;
  return catalogue;
}
function auditOptions(catalogue,extra){
  return Object.assign({catalogue,generate:G.generate,isEligible:G.generatedPhaseEligible,durations:[20,30],focuses:['strength','balanced','cardio'],
    configs:[{key:'bodyweight',equipment:[]}],seeds:6,requirementsMet:G.requirementsMet,selectionRanks:G.selectionRanks,shortlistSize:G.SHORTLIST_SIZE},extra);
}

test('tracing does not change generated workouts or later untraced generation',()=>{
  const owned=['dumbbells','kettlebell','bands'];
  for(let seed=1;seed<=12;seed++)for(const focus of ['strength','balanced','cardio']){
    const options={catalogue:real,duration:[10,20,30,45][seed%4],focus,equipment:owned,history:seed%2?[['push-up'],['plank']]:[]};
    const plain=G.generate(Object.assign({random:random(seed)},options));
    let events=0;
    const traced=G.generate(Object.assign({random:random(seed),trace:()=>{events++;}},options));
    assert.ok(events>0);
    assert.equal(comparable(traced),comparable(plain));
    const after=events;
    const again=G.generate(Object.assign({random:random(seed)},options));
    assert.equal(comparable(again),comparable(plain));
    assert.equal(events,after,'the trace is not called after its generate returns');
  }
});

test('the trace is released when traced generation throws',()=>{
  let events=0;
  assert.throws(()=>G.generate({catalogue:real,duration:20,focus:'balanced',equipment:[],random:random(1),trace:()=>{events++;throw new Error('trace failed');}}),/trace failed/);
  assert.equal(events,1);
  const plain=G.generate({catalogue:real,duration:20,focus:'balanced',equipment:[],random:random(1)});
  assert.equal(events,1);
  assert.equal(comparable(plain),comparable(G.generate({catalogue:real,duration:20,focus:'balanced',equipment:[],random:random(1)})));
});

test('traced picks report the generator\'s own scores, window, ranks and score components',()=>{
  const phases=new Set();
  for(let seed=1;seed<=6;seed++)G.generate({catalogue:real,duration:30,focus:['strength','balanced','cardio'][seed%3],equipment:['dumbbells','trx'],random:random(seed),trace:event=>{
    if(event.type!=='pick')return;
    phases.add(event.phase);
    const scoredIds=new Set((event.scored||event.candidates).map(item=>(item.exercise||item).id));
    for(const stage of event.stages||[])for(const exercise of stage.removed)assert.ok(!scoredIds.has(exercise.id),stage.label+' removed '+exercise.id);
    if(!event.scored){assert.ok(event.candidates.includes(event.picked));return;}
    const {sorted,threshold,pool,band}=event.window;
    assert.equal(band,event.phase==='rampup'?0:G.SHORTLIST_MARGIN);
    assert.ok(pool.some(item=>item.exercise===event.picked),'the pick comes from the window');
    assert.ok(pool.every(item=>item.score>threshold)&&sorted.filter(item=>item.score>threshold).length===pool.length);
    const ranks=G.selectionRanks(sorted);
    sorted.forEach((item,index)=>{
      assert.equal(ranks[index],1+sorted.filter(other=>other.score>item.score+1e-9).length);
      const parts=event.explain(item.exercise);
      const total=Object.values(parts).reduce((sum,value)=>sum+value,0);
      assert.ok(Math.abs(total-item.score)<1e-9,event.phase+' '+item.exercise.id+': '+total+' vs '+item.score);
      if(event.phase==='main'&&item.exercise.mainRole==='supporting')assert.ok(parts['supporting-role']<0);
    });
  }});
  for(const phase of ['main','warmup','rampup','cooldown'])assert.ok(phases.has(phase),phase);
});

test('a synthetic zero-reachability exercise reports its boundary, competitors and classification',()=>{
  const catalogue=fixtureCatalogue();
  const result=audit.runAudit(auditOptions(catalogue));
  const diagnosis=result.diagnostics.find(item=>item.id==='synthetic-weak-core');
  assert.ok(result.failures.some(item=>item.id==='synthetic-weak-core'));
  assert.equal(diagnosis.kind,'failure');
  assert.deepEqual(diagnosis.eligibility,{configs:1,of:1,examples:['bodyweight'],equipmentExcluded:0,phaseExcluded:0});
  assert.equal(diagnosis.selection.appearances,0);
  assert.equal(diagnosis.selection.best,null);
  assert.ok(diagnosis.slots.scored>0);
  assert.deepEqual(diagnosis.rank.window,{size:G.SHORTLIST_SIZE,maxSize:G.SHORTLIST_SIZE,margin:G.SHORTLIST_MARGIN});
  assert.ok(diagnosis.rank.median>G.SHORTLIST_SIZE,'it usually ranks outside the shortlist');
  assert.ok(diagnosis.score.medianDeficit>0,'it usually scores below the window boundary');
  assert.ok(Number.isFinite(diagnosis.score.best.threshold)&&Number.isFinite(diagnosis.score.best.deficit));
  // Automatic protocol routing changes which intents this deliberately weak fixture faces; with
  // AMRAP routing (#221) its supporting role now edges out intent as the largest gap.
  assert.equal(diagnosis.score.gaps[0].label,'supporting-role');
  assert.ok(diagnosis.score.gaps.some(item=>item.label==='intent'));
  assert.ok(diagnosis.score.penalties.some(item=>item.label==='supporting-role'&&item.value<0));
  assert.ok(diagnosis.competitors.length>0&&diagnosis.competitors.length<=3);
  for(const competitor of diagnosis.competitors){
    assert.ok(catalogue[competitor.id]);
    assert.ok(competitor.mainRole&&Array.isArray(competitor.patterns)&&competitor.equipment==='bodyweight'&&competitor.share>0);
  }
  assert.equal(diagnosis.classification.label,'supporting-role crowding');
  // The ladder route changes the sampled mix; this weak timed core now loses at the window.
  assert.equal(diagnosis.classification.stage,'window');
  const report=audit.formatReport(result);
  assert.match(report,/diagnosis: supporting-role crowding/);
  assert.match(report,/rank       best \d+, median \d+ of ~\d+ \(window: top 4 \+ 5 pts\)/);
  assert.match(report,/RESULT: FAIL/);
});

test('diagnostics are deterministic and do not mutate the catalogue',()=>{
  const catalogue=fixtureCatalogue();
  const before=JSON.stringify(catalogue);
  const first=audit.runAudit(auditOptions(catalogue,{seeds:3}));
  const second=audit.runAudit(auditOptions(catalogue,{seeds:3}));
  assert.equal(JSON.stringify(catalogue),before);
  assert.ok(first.diagnostics.length>0);
  assert.deepEqual(first,second);
  assert.equal(audit.formatReport(first),audit.formatReport(second));
});

test('diagnostics leave the audit counts, failures and warnings unchanged',()=>{
  const catalogue=fixtureCatalogue();
  const diagnosed=audit.runAudit(auditOptions(catalogue,{seeds:3}));
  const plain=audit.runAudit(auditOptions(catalogue,{seeds:3,diagnose:false}));
  assert.equal(plain.diagnostics,undefined);
  const {diagnostics,...rest}=diagnosed;
  assert.deepEqual(rest,plain);
});

test('classifications do not depend on exercise ids',()=>{
  const labels=rename=>{
    const result=audit.runAudit(auditOptions(fixtureCatalogue(rename),{seeds:3}));
    return result.diagnostics.map(item=>[item.phase,item.classification.label,item.classification.stage]);
  };
  assert.deepEqual(labels(id=>'renamed-'+id),labels(id=>id));
});

test('only failures and rare warnings carry diagnostics in the report',()=>{
  const result=audit.runAudit(auditOptions(fixtureCatalogue(),{seeds:3}));
  const report=audit.formatReport(result);
  const diagnosed=result.failures.length+result.rare.length;
  assert.equal(result.diagnostics.length,diagnosed);
  assert.equal((report.match(/^      diagnosis: /gm)||[]).length,diagnosed);
  const dominant=report.slice(report.indexOf('Warnings: dominant'));
  assert.doesNotMatch(dominant,/diagnosis:/);
  for(const diagnosis of result.diagnostics)assert.ok(LABELS.has(diagnosis.classification.label),diagnosis.classification.label);
});

test('context sampling is bounded, generic and preserves the complete neutral evidence',()=>{
  const catalogue=Object.fromEntries(['neutral','focused','never','discarded'].map(id=>[id,{id,generator:true,main:true}]));
  const options={catalogue,seeds:2,durations:[20],focuses:['balanced'],configs:[{key:'bodyweight',equipment:[]}],
    selectionRanks:G.selectionRanks,detail:false,isEligible:(ex,phase)=>phase==='main',generate:request=>{
      if(request.trace){
        request.trace({type:'pick',phase:'main',scored:null,candidates:[catalogue.discarded],picked:catalogue.discarded});
        request.trace({type:'main-attempt',attempt:0,issues:[]});
        request.trace({type:'main-result',attempt:0});
      }
      return {main:{blocks:[{exercises:[catalogue[request.bodyFocus?'focused':'neutral']]}]}};
    }};
  const neutral=audit.runAudit(options),result=audit.runContextAudit(options);
  assert.deepEqual(result.neutral,neutral,'neutral counts, warnings and diagnostic explanations stay unchanged');
  assert.deepEqual(audit.runContextAudit(options),result,'supplemental sampling and witnesses are deterministic');
  assert.equal(result.supplemental.workouts,6);
  assert.deepEqual(result.combined.failures.map(e=>e.id),['discarded','never'],'picked/discarded is not final selection');
  assert.deepEqual(result.combined.contextDependent.map(e=>e.id),['focused']);
  assert.ok(result.neutral.failures.some(e=>e.id==='focused'),'original neutral absence remains visible');
  const report=audit.formatContextReport(result);
  for(const label of ['NEUTRAL BASELINE','SUPPLEMENTAL','COMBINED REACHABILITY','reproduce'])assert.ok(report.includes(label));
  assert.match(report,/RESULT: FAIL \(2 unreachable across both samples\)/);
  const configs=audit.auditConfigs(real,GarageFitData.equipment.map(e=>e.id)),focused=audit.focusedConfigs(configs,['strength','balanced','cardio']);
  assert.equal(focused.length,configs.length*3);
  assert.deepEqual([...new Set(focused.map(c=>c.bodyFocus))],['upper','lower','core']);
  for(const config of focused){
    assert.ok(G.WORKOUT_BODY_FOCUSES.includes(config.bodyFocus));
    assert.deepEqual(config.equipment,configs[config.seedConfigIndex].equipment);
    assert.equal(config.seedFocusIndex,1);
  }
  assert.equal(focused.length*48/(configs.length*3*5*48),.2,'default supplemental budget is 20% of neutral');
});

test('real contextual Ramp-up routes retain final selection, reproducible seeds, eligibility and dose',()=>{
  const base={catalogue:real,duration:45,focus:'balanced',bodyFocus:'core',difficulty:'normal',equipment:['rings']};
  const known=G.generate({...base,random:random(3816444392)});
  assert.equal(known.rampup.exercises.find(e=>e.id==='tabletop-toe-taps').prescription.value,25);
  audit.validateAuditWorkout(known,base,G);
  const configs=audit.auditConfigs(real,GarageFitData.equipment.map(e=>e.id));
  const config=audit.focusedConfigs(configs,['strength','balanced','cardio']).find(c=>c.key==='rings'&&c.bodyFocus==='core');
  const result=audit.runAudit({catalogue:real,generate:G.generate,isEligible:G.generatedPhaseEligible,
    configs:[config],durations:[45],focuses:['balanced'],seeds:audit.DEFAULT_SEEDS,recordRoutes:true,
    validateWorkout:(workout,request)=>audit.validateAuditWorkout(workout,request,G)});
  const entry=result.phases.rampup.find(e=>e.id==='tabletop-toe-taps');
  assert.ok(entry.appearances>0,'generic supplemental seed stream finds an actual final-workout route');
  const {seed,prescription,estimatedSeconds,...route}=entry.example;
  const reproduced=G.generate({catalogue:real,...route,random:random(seed)});
  const selected=reproduced.rampup.exercises.find(e=>e.id===entry.id);
  assert.deepEqual(selected.prescription,prescription);
  assert.equal(selected.estimatedSeconds,estimatedSeconds);
  assert.equal(prescription.value,25);
  audit.validateAuditWorkout(reproduced,{catalogue:real,...route},G);
  const badDose=JSON.parse(JSON.stringify(known));
  badDose.rampup.exercises.find(e=>e.id==='tabletop-toe-taps').prescription.value=1000;
  assert.throws(()=>audit.validateAuditWorkout(badDose,base,G),/Invalid audit dose/);
  const wrongPhase=JSON.parse(JSON.stringify(known));
  wrongPhase.cooldown.exercises.push(real['tabletop-toe-taps']);
  assert.throws(()=>audit.validateAuditWorkout(wrongPhase,base,G),/Invalid audit selection: cooldown/);
});

test('generation and validation exceptions retain their cause and exact neutral reproduction context',()=>{
  const failure=new Error('synthetic failure');
  const base={catalogue:real,isEligible:G.generatedPhaseEligible,durations:[20],focuses:['balanced'],
    configs:[{key:'bench+box',equipment:['bench','box'],seedConfigIndex:17,seedFocusIndex:2}],seeds:1};
  for(const [operation,options] of [
    ['generation',{generate:()=>{throw failure;}}],
    ['validation',{generate:()=>({}),validateWorkout:()=>{throw failure;}}]
  ]){
    assert.throws(()=>audit.runAudit({...base,...options}),error=>{
      assert.equal(error.name,'ReachabilityAuditError');
      assert.equal(error.cause,failure);
      assert.match(error.message,/synthetic failure/);
      assert.equal(error.auditFailure.stage,'neutral');
      assert.equal(error.auditFailure.operation,operation);
      assert.equal(error.auditFailure.configIndex,0);
      assert.equal(error.auditFailure.sampleIndex,0);
      assert.equal(error.auditFailure.seed,audit.workoutSeed(17,2,20,0));
      assert.deepEqual(error.auditFailure.seedContext,{mode:'derived',seedBank:'derived',configIndex:0,focusIndex:0,seedConfigIndex:17,seedFocusIndex:2});
      assert.deepEqual(error.auditFailure.reproduction,{catalogue:'canonical (data/exercises.js)',seed:audit.workoutSeed(17,2,20,0),random:'lcg(seed)',
        request:{duration:20,focus:'balanced',equipment:['bench','box'],difficulty:'normal',bodyFocus:'full-body'}});
      const json=JSON.parse(audit.formatAuditFailure(error,true));
      assert.equal(json.error.message,'synthetic failure');
      assert.equal(json.error.operation,operation);
      assert.match(audit.formatAuditFailure(error),/reproduce:/);
      return true;
    });
  }
});

test('direct-seed failures identify supplemental stage, defaults and direct seed mode',()=>{
  const cause=new Error('direct stream failure');
  assert.throws(()=>audit.runAudit({catalogue:real,generate:()=>{throw cause;},isEligible:G.generatedPhaseEligible,
    durations:[45],focuses:['balanced'],configs:[{key:'easy-direct',equipment:[],difficulty:'easy',seedBank:'direct',seedConfigIndex:8,seedFocusIndex:4}],
    seeds:2,stage:'supplemental'}),error=>{
      const detail=error.auditFailure;
      assert.equal(error.cause,cause);
      assert.equal(detail.stage,'supplemental');
      assert.equal(detail.operation,'generation');
      assert.equal(detail.seed,1);
      assert.deepEqual(detail.seedContext,{mode:'direct',seedBank:'direct',configIndex:0,focusIndex:0,seedConfigIndex:8,seedFocusIndex:4});
      assert.equal(detail.reproduction.request.difficulty,'easy');
      assert.equal(detail.reproduction.request.bodyFocus,'full-body');
      return true;
    });
});

// Classification rules on hand-built evidence.
function evidence(fields){
  const stage=(part,whole)=>({part,whole,rate:whole?part/whole:null});
  return Object.assign({
    slots:{total:1000,filteredBy:[],discarded:[]},
    funnel:{filters:stage(1000,1000),window:stage(300,1000),draw:stage(30,300),kept:stage(10,30)},
    peers:{filters:1,window:.3,draw:.1,kept:.33},
    score:{gaps:[]},competitors:[]
  },fields);
}
const classify=(fields,exercise={})=>audit.classify(evidence(fields),exercise);

test('classification names the funnel stage furthest below the phase median and its main cause',()=>{
  const stage=(part,whole)=>({part,whole,rate:part/whole});
  const lowWindow={filters:stage(1000,1000),window:stage(20,1000),draw:stage(2,20),kept:stage(1,2)};
  assert.equal(classify({slots:{total:5,filteredBy:[],discarded:[]}}).label,'insufficient evidence');
  assert.equal(classify({slots:null}).label,'insufficient evidence');
  assert.deepEqual(classify({funnel:lowWindow,score:{gaps:[{label:'supporting-role',value:3}]}}).label,'supporting-role crowding');
  assert.equal(classify({funnel:lowWindow,score:{gaps:[{label:'intent',value:3}]}}).label,'phase/metadata mismatch');
  assert.equal(classify({funnel:lowWindow,score:{gaps:[{label:'same-setup',value:2.5}]}}).label,'equipment-context limitation');
  assert.equal(classify({funnel:lowWindow,score:{gaps:[{label:'repetition-class',value:4}]}}).label,'duplicate/family/repetition filtering');
  assert.equal(classify({funnel:lowWindow,score:{gaps:[{label:'intent',value:1.5}]}}).label,'fixed candidate-window crowding');
  const variant={id:'other',family:'press',share:.4};
  assert.equal(classify({funnel:lowWindow,competitors:[variant],score:{gaps:[{label:'intent',value:3}]}},{family:'press'}).label,'stronger direct variants');
  assert.equal(classify({funnel:lowWindow,competitors:[variant],score:{gaps:[{label:'intent',value:3}]}},{family:'pull'}).label,'phase/metadata mismatch');
  const filtered={filters:stage(100,1000),window:stage(30,100),draw:stage(3,30),kept:stage(1,3)};
  assert.equal(classify({funnel:filtered,slots:{total:1000,filteredBy:[{label:'protocol',count:900}],discarded:[]}}).label,'phase/metadata mismatch');
  assert.equal(classify({funnel:filtered,slots:{total:1000,filteredBy:[{label:'family-cap',count:900}],discarded:[]}}).label,'duplicate/family/repetition filtering');
  const dropped={filters:stage(1000,1000),window:stage(300,1000),draw:stage(30,300),kept:stage(0,30)};
  const later=classify({funnel:dropped,slots:{total:1000,filteredBy:[],discarded:[{label:'fitter-attempt-chosen',count:30}]}});
  assert.equal(later.label,'later-stage rejection');
  assert.equal(later.stage,'kept');
  assert.equal(classify({funnel:dropped,slots:{total:1000,filteredBy:[],discarded:[{label:'rejected-attempt:family-cap',count:30}]}}).label,'duplicate/family/repetition filtering');
});

test('a stage seen only a few times does not outweigh well-observed stages',()=>{
  const stage=(part,whole)=>({part,whole,rate:part/whole});
  // Never kept in the single workout that drew it, but far below the phase in the window.
  const result=classify({funnel:{filters:stage(1000,1000),window:stage(20,1000),draw:stage(1,20),kept:stage(0,1)},score:{gaps:[{label:'supporting-role',value:3}]}});
  assert.equal(result.stage,'window');
  assert.equal(result.label,'supporting-role crowding');
});
