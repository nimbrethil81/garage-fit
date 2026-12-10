const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

class ClassList {
  constructor() { this.values = new Set(); }
  add(...values) { values.forEach(value=>this.values.add(value)); }
  remove(...values) { values.forEach(value=>this.values.delete(value)); }
  contains(value) { return this.values.has(value); }
  toggle(value, force) {
    if (force===undefined) force=!this.values.has(value);
    force ? this.values.add(value) : this.values.delete(value);
    return force;
  }
}
let elementRegistry=null;
class Element {
  constructor(id='') {
    this._id='';this.classList=new ClassList();this.style={};this.children=[];this.attributes={};this.disabled=false;this.textContent='';this._innerHTML='';this.parentNode=null;this.className='';
    Object.defineProperty(this,'id',{enumerable:true,get:()=>this._id,set:value=>{this._id=value;if(elementRegistry&&value)elementRegistry[value]=this;}});
    Object.defineProperty(this,'innerHTML',{enumerable:true,get:()=>this._innerHTML,set:value=>{this._innerHTML=String(value);if(value==='')this.children=[];for(const match of this._innerHTML.matchAll(/\bid="([^"]+)"/g))new Element(match[1]);}});
    this.id=id;
  }
  setAttribute(key,value) { this.attributes[key]=String(value); }
  getAttribute(key) { return this.attributes[key] ?? null; }
  removeAttribute(key) { delete this.attributes[key]; }
  append(...children) { children.forEach(child=>{child.parentNode=this;this.children.push(child);}); }
  appendChild(child) { child.parentNode=this;this.children.push(child);return child; }
  insertBefore(child,before) { child.parentNode=this;const index=this.children.indexOf(before);if(index<0)this.children.push(child);else this.children.splice(index,0,child);return child; }
  querySelector() { return new Element(); }
  querySelectorAll() { return []; }
  addEventListener() {}
  focus() {}
}

test('Generator preview/player and both fixed players initialise without runtime errors', () => {
  const root=path.join(__dirname,'..'),html=fs.readFileSync(path.join(root,'index.html'),'utf8');
  assert.doesNotMatch(html,/id="workoutPauseBtn"/);
  assert.match(html,/<div class="workout-secondary-controls">\s*<button class="previous-btn" id="previousWorkoutBtn"[\s\S]*?<button class="ctrl-btn ctrl-primary complete-btn" id="completeMovementBtn"[\s\S]*?<\/div>/);
  const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(match=>match[1]);
  elementRegistry={};
  ids.forEach(id=>new Element(id));
  const elements=elementRegistry, previewParent=new Element(), previewTiming=new Element(), playerActions=new Element();
  previewParent.append(elements.previewList,previewTiming);
  playerActions.append(elements.completeMovementBtn);
  const storage=new Map();
  const spoken=[];
  const intervals=new Map();let nextInterval=1;
  let timerNow=Date.now();class TimerDate extends Date { static now(){return timerNow;} }
  const context={
    console,
    SpeechSynthesisUtterance:function(text){this.text=text;},
    speechSynthesis:{cancel(){},speak(utterance){spoken.push(utterance.text);}},
    Date:TimerDate,
    // Seeded so the unseeded generator calls in the app produce the same workouts on every run.
    Math:Object.assign(Object.create(Math),{random:(seed=>()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;})(7)}),
    JSON,
    Set,
    document:{getElementById:id=>elements[id]||null,createElement:()=>new Element(),head:new Element(),addEventListener(){},querySelectorAll:()=>[],querySelector(selector){return selector==='.preview-timing'?previewTiming:new Element()}},
    localStorage:{getItem:key=>storage.has(key)?storage.get(key):null,setItem:(key,value)=>storage.set(key,String(value))},
    navigator:{},
    getComputedStyle:()=>({getPropertyValue:()=>'#000'}),
    setInterval:callback=>{const id=nextInterval++;intervals.set(id,()=>{timerNow+=1000;callback();});return id;},
    clearInterval:id=>intervals.delete(id),
    setTimeout:callback=>callback()
  };
  context.window=context;context.globalThis=context;
  vm.createContext(context);
  for (const file of ['data/equipment.js','data/exercises.js','data/workouts.js','data/workout-families.js','js/workout-families.js','js/generator.js','js/equipment-cues.js','js/routine-generator.js','js/timed-cues.js','js/speech-voices.js','js/completion-signal.js','js/coach-model.js','js/coach-store.js','js/session-tracker.js','js/workout-preview.js','js/masthead.js','js/back-navigation.js','js/progress-ui.js']) vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),context,{filename:file});
  const inline=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];
  vm.runInContext(inline,context,{filename:'index-inline.js'});
  vm.runInContext(fs.readFileSync(path.join(root,'js/rampup-ui.js'),'utf8'),context,{filename:'js/rampup-ui.js'});

  context.setRoutineVariant('bodyweight');
  context.startPreferredRoutine('cooldown');
  assert.equal(elements.player.classList.contains('hidden'),false);
  // Prep & Recover plays a fresh five-minute plan: bodyweight needs no equipment.
  const bodyweightCooldown=vm.runInContext('state.list',context);
  assert.equal(bodyweightCooldown.reduce((sum,item)=>sum+item.work+item.rest,0),300);
  assert.equal(bodyweightCooldown.some(item=>vm.runInContext('CATALOGUE',context)[item.id].equipment.length),false);
  context.goHome();
  vm.runInContext("state.ownedEquipment=['trx']",context);
  context.setRoutineVariant('equipment');
  context.startPreferredRoutine('cooldown');
  const cooldownRoutine=vm.runInContext('state.list',context);
  assert.equal(cooldownRoutine.reduce((sum,item)=>sum+item.work+item.rest,0),300);
  assert.ok(cooldownRoutine.every(item=>vm.runInContext('CATALOGUE',context)[item.id].equipment.every(group=>group.includes('trx'))));
  context.goHome();
  context.startPreferredRoutine('warmup');
  assert.equal(elements.routineName.textContent,'Warm Up');
  assert.ok(vm.runInContext('state.list.some(item=>GarageFitGenerator.kneeMobilityQualified(CATALOGUE[item.id]))',context));
  context.goHome();
  vm.runInContext("state.ownedEquipment=[]",context);
  // Routine plans draw from the shared seeded random source; restart it so the Generator checks below see the same workouts.
  // C1: pin a generic rounds/interval session; AMRAP announcements have dedicated tests.
  context.Math.random=(seed=>()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;})(2);
  context.showLanding('generator');
  // Workout style is labelled Strength / Mixed / Cardio; Body focus and Difficulty sit collapsed under
  // Additional options, defaulting to Full Body and Normal.
  assert.match(html,/<h2>Workout style<\/h2>\s*<div class="choice-row focus-row" id="focusChoices">/);
  assert.deepEqual(elements.focusChoices.children.map(button=>button.textContent),['Strength','Mixed','Cardio']);
  assert.match(html,/<details class="generator-options" id="generatorOptions">\s*<summary>Additional options<span class="generator-options-value" id="generatorOptionsValue"><\/span><\/summary>[\s\S]*?<h2>Body focus<\/h2>\s*<div class="choice-row body-focus-row" id="bodyFocusChoices"><\/div>[\s\S]*?id="difficultyChoices"[\s\S]*?<\/details>\s*<p[^>]*id="generatorFamilyError"[^>]*><\/p>\s*<div class="generator-alternatives hidden" id="generatorAlternatives" role="group" aria-label="Checked alternative workouts"><\/div>\s*<button class="generator-primary"/);
  assert.deepEqual(elements.bodyFocusChoices.children.map(button=>button.textContent),['Upper','Full Body','Lower','Core']);
  assert.deepEqual(elements.bodyFocusChoices.children.map(button=>button.attributes['aria-pressed']),['false','true','false','false']);
  assert.deepEqual(elements.difficultyChoices.children.map(button=>button.textContent),['Easy','Normal','Hard']);
  assert.deepEqual(elements.difficultyChoices.children.map(button=>button.attributes['aria-pressed']),['false','true','false']);
  assert.equal(elements.generatorOptionsValue.textContent,'');
  context.toggleEquipmentItem('dumbbells');
  context.toggleEquipmentItem('bench');
  context.selectGeneratorDuration(30);
  context.generateWorkout();
  assert.ok(vm.runInContext('generatorState.workout',context));
  const previewBlockCount=vm.runInContext('generatorState.workout.main.blocks.length',context);
  const previewExerciseCount=vm.runInContext('generatorState.workout.main.blocks.reduce((sum,block)=>sum+block.exercises.length,0)',context);
  assert.equal(elements.previewRounds.textContent,previewBlockCount+' main blocks');
  assert.equal(elements.previewMainTitle.textContent,'Main workout · '+previewBlockCount+' blocks');
  assert.equal(elements.previewList.children.length,previewBlockCount+previewExerciseCount);
  assert.equal(elements.previewList.children.filter(child=>child.className==='preview-block-heading').length,previewBlockCount);
  let previewRow=0;
  for(const [blockIndex,block] of vm.runInContext('generatorState.workout.main.blocks',context).entries()){
    assert.equal(elements.previewList.children[previewRow++].children[0].textContent,'B'+(blockIndex+1));
    // Superset (paired_sets) rows are marked A/B; other blocks are numbered.
    block.exercises.forEach((_,index)=>assert.equal(elements.previewList.children[previewRow++].children[0].textContent,block.protocol==='paired_sets'?'AB'[index]:String(index+1).padStart(2,'0')));
  }

  context.startGeneratedWorkout();
  assert.equal(vm.runInContext('workoutState.mode',context),'generated');
  assert.ok(vm.runInContext('generatorState.timeline.length',context)>0);
  const blockCount=vm.runInContext('generatorState.workout.main.blocks.length',context);
  assert.ok(blockCount>=2);
  assert.equal(vm.runInContext("generatorState.timeline.filter(phase=>phase.kind==='block-transition').length",context),blockCount-1);
  assert.equal(vm.runInContext("generatorState.timeline.filter(phase=>phase.kind==='transition'&&phase.section==='main').length",context),1);
  assert.ok(vm.runInContext("generatorState.timeline.some(phase=>phase.kind==='exercise'&&phase.section==='rampup')",context));
  const firstRampup=vm.runInContext("generatorState.timeline.findIndex(phase=>phase.kind==='exercise'&&phase.section==='rampup')",context);
  context.enterGeneratedPhase(firstRampup);
  assert.equal(elements.rampupSkipBtn,undefined,'no skip-ramp-up control is injected');
  if(vm.runInContext('currentGeneratedPhase().timed',context))assert.equal(elements.workoutRingWrap.classList.contains('hidden'),false);
  const firstSecondBlock=vm.runInContext("generatorState.timeline.findIndex(phase=>phase.kind==='exercise'&&phase.section==='main'&&phase.blockIndex===1)",context);
  context.enterGeneratedPhase(firstSecondBlock);
  context.previousGeneratedPhase();
  assert.equal(vm.runInContext('currentGeneratedPhase().blockIndex',context),0);
  context.toggleWorkoutPause();
  assert.equal(vm.runInContext('workoutState.paused',context),true);
  context.toggleWorkoutPause();
  assert.equal(vm.runInContext('workoutState.paused',context),false);
  const sides=vm.runInContext("generatorState.timeline.filter(phase=>phase.kind==='exercise'&&phase.side).map(phase=>phase.side)",context);
  for (let index=0;index<sides.length;index+=2) assert.equal(sides.slice(index,index+2).join(','),'right,left');

  const timeline=vm.runInContext('generatorState.timeline',context);
  for (const phase of timeline.filter(p=>p.kind==='exercise')) {
    if (phase.exercise.sidedness==='per-side') assert.ok(phase.side,phase.exercise.id);
    else assert.equal(phase.side,null,phase.exercise.id+' ('+phase.exercise.sidedness+')');
  }
  for(let index=1;index<timeline.length;index++) {
    const phase=timeline[index],before=spoken.length;
    context.enterGeneratedPhase(index);
    if(phase.kind==='exercise') {
      // A sided cue speaks "name, side" and the quantity as separate utterances; an optional
      // spoken instruction follows.
      const cue=spoken.slice(before),parts=phase.side?2:1,quantity=phase.timed?'seconds':'reps';
      assert.ok(cue.length>=parts && cue.length<=parts+1,phase.exercise.id+' '+phase.protocol+' '+JSON.stringify(cue));
      assert.ok(cue[0].includes(phase.exercise.name));
      assert.ok(cue[parts-1].includes(quantity));
      if(phase.side) assert.ok(cue[0].includes(phase.side+' side') && !cue[0].includes(quantity));
    }
  }
  const beforePrevious=spoken.length;
  context.previousGeneratedPhase();
  assert.ok(spoken[beforePrevious].includes(vm.runInContext('currentGeneratedPhase().exercise.name',context)));

  const timedIndex=vm.runInContext("generatorState.timeline.findIndex(phase=>phase.kind==='exercise'&&phase.timed)",context);
  vm.runInContext("generatorState.timeline["+timedIndex+"].exercise.timedCues=[{text:'Test cue',at:{type:'fraction',value:0.5}}]",context);
  context.enterGeneratedPhase(timedIndex);
  let phaseTimer=vm.runInContext('generatorState.phaseTimer',context);
  const phaseSeconds=vm.runInContext('currentGeneratedPhase().seconds',context);
  for(let second=0;second<Math.ceil(phaseSeconds/2);second++) intervals.get(phaseTimer)();
  assert.equal(elements.workoutTimedCue.textContent,'Test cue');
  assert.equal(spoken.at(-1),'Test cue');
  const cueSpeechCount=spoken.filter(text=>text==='Test cue').length;
  context.toggleWorkoutPause();
  intervals.get(phaseTimer)();
  context.toggleWorkoutPause();
  intervals.get(phaseTimer)();
  assert.equal(spoken.filter(text=>text==='Test cue').length,cueSpeechCount);
  context.enterGeneratedPhase(timedIndex+1);
  assert.equal(elements.workoutTimedCue.textContent,'');
  context.enterGeneratedPhase(timedIndex);
  assert.equal(elements.workoutTimedCue.textContent,'');
  phaseTimer=vm.runInContext('generatorState.phaseTimer',context);
  for(let second=0;second<Math.ceil(phaseSeconds/2);second++) intervals.get(phaseTimer)();
  assert.equal(spoken.filter(text=>text==='Test cue').length,cueSpeechCount+1);

  assert.equal(vm.runInContext('generatorState.workout.difficulty',context),'normal');
  assert.equal(vm.runInContext('generatorState.workout.bodyFocus',context),'full-body');
  assert.equal(elements.previewKicker.textContent,'30 min · Mixed');
  context.goGenerator();
  context.selectGeneratorDifficulty('hard');
  assert.equal(storage.get('gf_generator_difficulty'),'hard');
  assert.deepEqual(elements.difficultyChoices.children.map(button=>button.attributes['aria-pressed']),['false','false','true']);
  assert.equal(elements.generatorOptionsValue.textContent,'· Hard');
  context.selectGeneratorBodyFocus('upper');
  assert.equal(storage.get('gf_generator_body_focus'),'upper');
  assert.deepEqual(elements.bodyFocusChoices.children.map(button=>button.attributes['aria-pressed']),['true','false','false','false']);
  assert.equal(elements.generatorOptionsValue.textContent,'· Upper · Hard');
  context.selectGeneratorFocus('strength');
  context.generateWorkout();
  assert.equal(vm.runInContext('generatorState.workout.difficulty',context),'hard');
  assert.equal(vm.runInContext('generatorState.workout.bodyFocus',context),'upper');
  assert.equal(elements.previewKicker.textContent,'30 min · Strength · Upper · Hard');
  context.startGeneratedWorkout();
  assert.equal(elements.workoutPlayerTitle.textContent,'Strength · 30 min');

  context.startResolvedFixedWorkout(context.GarageFitData.fixedWorkouts.workout300);
  assert.equal(vm.runInContext('workoutState.mode',context),'fixed');
  context.startSevenMinuteWorkout();
  assert.equal(vm.runInContext('state.key',context),'sevenMinute');
});

test('Coach preview reuses the shared Generator preview styles without overriding them', () => {
  const root=path.join(__dirname,'..'),html=fs.readFileSync(path.join(root,'index.html'),'utf8');
  const shared=fs.readFileSync(path.join(root,'css/workout-preview.css'),'utf8');
  assert.match(html,/<link rel="stylesheet" href="css\/workout-preview.css">/);
  for (const name of ['preview-section-title','preview-list','preview-exercise','preview-prescription','preview-target-label','swap-btn']) assert.match(shared,new RegExp('\\.'+name+'\\b'));
  // Broad descendant rules on the Coach preview would restyle shared row copy and headings.
  assert.doesNotMatch(html,/#coachPreviewContent (p|h2)\b/);
  assert.doesNotMatch(html,/coach-preview-row/,'the prose-only Coach preview rows are retired');
  assert.match(html,/#coachPreviewContent \.swap-btn\{min-width:44px;min-height:44px\}/,'edit controls keep touch-sized targets');
  assert.match(html,/\.preview-actions\{display:grid;grid-template-columns:1fr 1\.7fr/,'Coach shares the Generator action row');
});
