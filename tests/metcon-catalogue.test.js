const test = require('node:test');
const assert = require('node:assert/strict');
const {pilot} = require('./helpers/coach-pilot');

global.window = global;
require('../data/equipment.js');
require('../data/exercises.js');
require('../js/generator.js');
require('../js/routine-generator.js');

const G = GarageFitGenerator;
const catalogue = GarageFitData.exercises;
const mainExercises = workout => workout.main.blocks.flatMap(block => block.exercises);
const random = initial => {
  let seed = initial;
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
};

test('#405 preserves the approved movement definitions and phase boundaries', () => {
  const definitions = [
    ['walkout','Walkout',2,2,'moderate','low','full-body','mixed','bilateral',['core'],false,
      ['warmup','rampup'],[2,1,2],25,[30,25,35],
      'From standing, bend forwards and walk your hands out into a high plank, then walk them back towards your feet and return to standing.'],
    ['pop-squat','Pop squat',2,4,'moderate','high','lower','standing','bilateral',['squat'],true,
      ['rampup','main'],[4,2,2],30,[25,20,30],
      'From standing with feet together, jump your feet apart into a wide squat and touch the floor with one hand, then jump back to standing, alternating hands each repetition.'],
    ['lateral-lunge-high-jump','Lateral lunge to high jump',3,4,'hard','high','lower','standing','alternating',['lunge'],true,
      ['rampup','main'],[4,2,3],30,[25,20,25],
      'Step sideways into a lateral lunge, return to standing in the centre, then jump vertically, landing softly before repeating on the opposite side.'],
    ['heisman','Heisman',2,4,'moderate','medium','lower','standing','alternating',[],true,
      ['rampup','main'],[4,2,2],40,[30,25,35],
      'Take three quick steps sideways, pause on your outside foot with your inside knee raised, then repeat in the opposite direction.'],
    ['plyometric-lunge','Plyometric lunge',3,5,'hard','high','lower','standing','alternating',['lunge'],true,
      ['main'],[null,null,null],25,null,
      'Start in a lunge position, jump explosively upwards and switch legs in mid-air, landing softly in the opposite lunge before repeating.']
  ];
  for (const [id,name,strength,cardio,difficulty,impact,bodyFocus,bodyPosition,sidedness,patterns,conditioning,
    phases,prep,seconds,ramp,instruction] of definitions) {
    const ex = catalogue[id];
    assert.deepEqual({id:ex.id,name:ex.name,strength:ex.strength,cardio:ex.cardio,difficulty:ex.difficulty,
      impact:ex.impact,bodyFocus:ex.bodyFocus,bodyPosition:ex.bodyPosition,sidedness:ex.sidedness,
      patterns:ex.patterns,conditioning:ex.conditioning,equipment:ex.equipment,instruction:ex.instruction},
    {id,name,strength,cardio,difficulty,impact,bodyFocus,bodyPosition,sidedness,patterns,conditioning,equipment:[],instruction});
    assert.deepEqual(ex.prescription,{type:'timed',value:seconds},id);
    assert.deepEqual([ex.prepIntensity,ex.prepFatigue,ex.prepComplexity],prep,id);
    assert.deepEqual(ex.rampupPrescription,
      ramp ? {type:'timed',value:ramp[0],minValue:ramp[1],maxValue:ramp[2]} : null,id);
    for (const phase of ['warmup','rampup','main','cooldown']) {
      assert.equal(ex[phase],phases.includes(phase),id+' '+phase);
      assert.equal(G.generatedPhaseEligible(ex,phase,[],'normal'),phases.includes(phase),id+' '+phase);
      if (difficulty==='hard') assert.equal(G.generatedPhaseEligible(ex,phase,[],'easy'),false,id+' '+phase+' Easy');
    }
    assert.equal(ex.generator,phases.includes('main'),id);
    assert.equal(ex.family,null,id);
  }
  assert.deepEqual(catalogue.walkout.warmupAreas,['shoulders','trunk','hips']);
  assert.deepEqual(catalogue.walkout.warmupPrescription,{type:'timed',value:25,minValue:20,maxValue:30});
  assert.equal(catalogue.walkout.warmupPhase,'dynamic');
  assert.equal(catalogue.walkout.kneeMobility,false);
  assert.ok(catalogue.heisman.movementPlanes.includes('frontal'));
  assert.ok(catalogue['lateral-lunge-high-jump'].movementPlanes.includes('frontal'));
  assert.ok(G.sameRepetitionClass(catalogue.walkout,catalogue['walk-plank-push-up']));
  assert.ok(G.sameRepetitionClass(catalogue.heisman,catalogue['side-step-knee-lift']));
  assert.ok(G.sameRepetitionClass(catalogue['pop-squat'],catalogue['star-jumps']));
});

test('#405 reaches each approved phase in ordinary bodyweight Generator workouts', () => {
  // Witnesses from a bounded 32-seed sample per duration, focus and difficulty.
  // Every fixture uses the full catalogue and leaves movement space unspecified.
  const fixtures = [
    ['strength','normal',20,31279,{rampup:['walkout']}],
    ['balanced','normal',30,16144,{warmup:['walkout']}],
    ['balanced','normal',30,2018,{main:['lateral-lunge-high-jump']}],
    ['balanced','normal',20,7063,{main:['pop-squat'],rampup:['heisman']}],
    ['cardio','normal',20,1009,{main:['heisman','plyometric-lunge'],rampup:['lateral-lunge-high-jump']}],
    ['cardio','hard',30,15135,{main:['pop-squat'],rampup:['pop-squat']}]
  ];
  for (const [focus,difficulty,duration,seed,expected] of fixtures) {
    const workout = G.generate({catalogue,equipment:[],duration,focus,difficulty,random:random(seed)});
    const main = mainExercises(workout);
    const phases = {main,warmup:workout.warmup.exercises,rampup:workout.rampup.exercises};
    for (const [phase,ids] of Object.entries(expected)) {
      for (const id of ids) assert.ok(phases[phase].some(ex => ex.id===id),focus+' '+phase+' '+id);
    }
    assert.ok(main.every(ex => ex.id!=='walkout'));
    assert.ok([...phases.warmup,...phases.rampup].every(ex => ex.id!=='plyometric-lunge'));
    assert.deepEqual(G.validateMain(workout.main,catalogue,[]),[]);
    assert.deepEqual(G.validatePreparation(workout.warmup,workout.rampup,main),[]);
    if (focus==='cardio' && difficulty==='hard')
      assert.equal(G.cardioChallenge(workout.main.blocks).highImpactAdjacency,0);
  }
});

test('#405 Walkout reaches a standalone bodyweight Warm-up with valid coverage and timing', () => {
  const routines = GarageFitRoutineGenerator;
  const routine = routines.generateRoutine({
    kind:'warmup',variant:'bodyweight',catalogue,equipment:[],random:random(9)
  });
  const walkout = routine.phases.find(phase => phase.id==='walkout');
  assert.ok(walkout);
  assert.ok(walkout.work>=20 && walkout.work<=30);
  assert.deepEqual(routines.validateRoutine(routine,catalogue),[]);
});

test('#405 General Fitness uses shared Cardio and Full-Body Challenges Main suitability', () => {
  const p = pilot(new Map(),'general-fitness',3,{rampupUi:true});
  p.run(`
    const metconNow = '2026-12-02T11:00:00.000Z';
    const metconState = pilotEngine.startProgramme(pilotDef,{programmeInstanceId:'gf-405',equipment:[]},metconNow).state;
    function composeMetconCoach(family,duration,difficulty,seed) {
      const {prescription} = pilotEngine.planNextSession(pilotDef,metconState,[],{
        now:metconNow,prescriptionId:'rx-405',equipment:[],duration,difficulty
      });
      // Exercise each ordinary family already offered by the Coach plan, without
      // depending on the effect balance's ranking for an empty history.
      prescription.workoutFamilyPlan.candidates = prescription.workoutFamilyPlan.candidates.filter(
        item => item.workoutFamilyId===family
      );
      const random = ${random.toString()};
      const workout = GarageFitGenerator.generate({catalogue:CATALOGUE,sessionPrescription:prescription,random:random(seed)});
      return {
        workout,
        valid:GarageFitGenerator.validateFamilyWorkout(workout,{catalogue:CATALOGUE,equipment:[]}).valid
      };
    }
  `);
  const fixtures = [
    ['full-body-challenges',20,'hard',8,['pop-squat','plyometric-lunge']],
    ['full-body-challenges',30,'hard',10,['lateral-lunge-high-jump','heisman']],
    ['cardio-conditioning',20,'normal',1,['heisman','pop-squat']]
  ];
  for (const [family,duration,difficulty,seed,expected] of fixtures) {
    const {workout,valid} = p.json(`composeMetconCoach(${JSON.stringify(family)},${duration},${JSON.stringify(difficulty)},${seed})`);
    assert.equal(workout.workoutFamilyId,family);
    assert.equal(valid,true);
    const main = mainExercises(workout);
    for (const id of expected) assert.ok(main.some(ex => ex.id===id),family+' '+id);
    for (const block of workout.main.blocks) {
      if (family==='full-body-challenges')
        assert.ok(block.exercises.filter(ex => ex.impact==='high').length<=1,block.id);
      assert.equal(new Set(block.exercises.map(ex => ex.id)).size,block.exercises.length,block.id);
    }
    if (family==='cardio-conditioning')
      assert.equal(p.app.GarageFitGenerator.cardioChallenge(workout.main.blocks).highImpactAdjacency,0);
  }
});

test('#405 General Fitness scheduling reaches Heisman in a normally ranked Cardio session', () => {
  const p = pilot(new Map(),'general-fitness',2,{rampupUi:true});
  const result = p.json(`(() => {
    const now = '2026-12-02T11:00:00.000Z';
    const state = pilotEngine.startProgramme(pilotDef,{programmeInstanceId:'gf-405',equipment:[]},now).state;
    const otherFamilies = ['strength-control','full-body-challenges','athletic-movement','core-stability','mobility-movement-quality'];
    const history = otherFamilies.map((workoutFamilyId,index) => {
      const id = 'prior-'+index;
      return GarageFitCoachModel.createSessionResult({
        sessionResultId:id,source:'generator',workoutFamilyId,workoutFamilyVersion:1,familyStyleId:'prior',
        startedAt:now,endedAt:now,finalStatus:'completed',
        plannedWork:[{occurrenceId:id,exerciseId:'air-squat',section:'main'}],
        performedWork:[{occurrenceId:id,exerciseId:'air-squat',status:'completed'}]
      });
    });
    const {prescription} = pilotEngine.planNextSession(pilotDef,state,history,{
      now,prescriptionId:'rx-405',equipment:[],duration:20
    });
    const random = ${random.toString()};
    const workout = GarageFitGenerator.generate({catalogue:CATALOGUE,sessionPrescription:prescription,random:random(1)});
    return {
      intended:prescription.workoutFamilyPlan.candidates[0].workoutFamilyId,
      valid:GarageFitGenerator.validateFamilyWorkout(workout,{catalogue:CATALOGUE,equipment:[]}).valid,
      workout
    };
  })()`);
  assert.equal(result.intended,'cardio-conditioning');
  assert.equal(result.workout.workoutFamilyId,'cardio-conditioning');
  assert.equal(result.valid,true);
  assert.ok(mainExercises(result.workout).some(ex => ex.id==='heisman'));
});
