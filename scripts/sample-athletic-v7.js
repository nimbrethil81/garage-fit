// Resolve the real Coach prescription and player timeline for product review.
const assert = require('node:assert/strict');
const {runInContext} = require('node:vm');
const {loadAppContext} = require('../tests/helpers/app-context');
const app = loadAppContext(new Map(),{ownIntrinsics:true});

runInContext(`
  const sampleGenerator=GarageFitGenerator;
  const sampleEngine=GarageFitCoachEngine.createEngine({catalogue:CATALOGUE,assessSessionPrescription:sampleGenerator.assessSessionPrescription});
  const sampleNow='2026-10-01T08:00:00Z';
  const sampleKit=['kettlebell','dumbbells'];
  const sampleTennis=GarageFitData.programmes['tennis-conditioning'][11];
  const sampleGF=GarageFitData.programmes['general-fitness'][3];
  const sampleTennisState=sampleEngine.startProgramme(sampleTennis,{localDate:'2026-10-01',programmeInstanceId:'tennis-sample',equipment:sampleKit,
    programmeSettings:{sportId:'tennis',focus:'balanced',weeklyCoachFrequency:3}},sampleNow).state;
  const sampleGFState=sampleEngine.startProgramme(sampleGF,{programmeInstanceId:'fitness-sample',equipment:[]},sampleNow).state;
  const sampleHistory=GarageFitTrainingHistory.createHistory([],CATALOGUE);

  function sampleWorkout({consumer='Tennis',duration=30,difficulty='normal',equipment=[],room=false,impact=['low','medium'],suitable,seed=7,history=[]}={}){
    const today={now:sampleNow,localDate:'2026-10-01',prescriptionId:'next-sample',duration,difficulty,equipment,
      smallSpace:!room,allowedImpact:impact,sessionContext:suitable===undefined?{}:{technicalPowerConfirmed:suitable}};
    let rx;
    if(consumer==='Tennis'){
      const policy=GarageFitCoachTennisPolicy;
      const priorities=policy.calculatePriorities({definition:sampleTennis,catalogue:CATALOGUE,state:sampleTennisState,history:sampleHistory,today});
      // Select the reviewed role for each scenario independently of the live scheduler.
      priorities.role=sampleTennis.sessionRoles[3][1];
      rx=policy.buildPrescription({definition:sampleTennis,catalogue:CATALOGUE,state:sampleTennisState,history:sampleHistory,today,
        priorities,assessSessionPrescription:sampleGenerator.assessSessionPrescription});
    } else {
      rx=sampleEngine.planNextSession(sampleGF,sampleGFState,[],today).prescription;
      rx.workoutFamilyPlan.candidates=rx.workoutFamilyPlan.candidates.filter(item=>item.workoutFamilyId==='athletic-movement');
      rx.workoutFamilyPlan.movementRoom=room;
      rx.workoutFamilyPlan.excludedImpact=['low','medium','high'].filter(item=>!impact.includes(item));
    }
    return sampleGenerator.generate({catalogue:CATALOGUE,sessionPrescription:rx,history,
      random:()=>{seed=(seed*1664525+1013904223)>>>0; return seed/4294967296;}});
  }
`,app);

const cases=[
  ['A — home foundations',{}],
  ['B — confirmed equipment-based power',{equipment:['kettlebell','dumbbells'],suitable:true}],
  ['C — confirmed movement room',{room:true}],
  ['Kit without confirmation',{equipment:['kettlebell','dumbbells']}],
  ['Swing declined',{equipment:['kettlebell','dumbbells'],suitable:false,seed:38}],
  ['Kettlebell only',{equipment:['kettlebell'],suitable:true,seed:19}],
  ['Dumbbells only',{equipment:['dumbbells'],suitable:true,seed:23}],
  ['Low only, limited room',{equipment:['kettlebell','dumbbells'],suitable:true,impact:['low']}],
  ['10-minute Easy foundations',{duration:10,difficulty:'easy',seed:17}],
  ['15-minute confirmed power',{duration:15,equipment:['kettlebell'],suitable:true,seed:22}],
  ['20-minute Hard, room confirmed',{duration:20,difficulty:'hard',room:true,seed:77}],
  ['45-minute Hard, kit and room confirmed',{duration:45,difficulty:'hard',equipment:['kettlebell','dumbbells'],suitable:true,room:true,seed:52}]
];
const time=seconds=>Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
const attempt=options=>runInContext(`sampleWorkout(${JSON.stringify(options)})`,app);
const guidance={
  A:'Footwork, balance and controlled power foundations.',
  B:'Kettlebell deadlift and rehearsal before measured-rep swing work. The wood chop adds controlled rotation.',
  C:'Travelling directional changes use explicitly confirmed room. This session uses foundations.'
};
function describe(name, options, workout=attempt(options)) {
  const timeline=app.buildGeneratedTimeline(workout);
  const seconds=phase=>phase.seconds??(phase.estimatedSeconds||phase.exercise.estimatedSeconds)/app.GarageFitGenerator.sideCount(phase.exercise);
  const total=timeline.slice(1).reduce((sum,phase)=>sum+seconds(phase),0);
  // Published v6 uses specialist blocks for its warm-up/finish and already has exact timing.
  assert.equal(total,workout.estimatedSeconds,name);
  assert.ok(total<=workout.duration*60,name);
  const sections=app.GarageFitGenerator.trainingSectionPlan(workout).seconds;
  const style=app.GarageFitWorkoutFamilies.getStyle(workout.workoutFamilyId,workout.familyStyleId,workout.workoutFamilyVersion).name;
  console.log(`### ${name}\n\n${workout.duration} min ${workout.difficulty}, seed ${options.seed??7}, ${style} (v${workout.workoutFamilyVersion}). Resolved ${time(total)}. Warm-up ${time(sections.warmup)}, ramp-up ${time(sections.rampup)}, Main ${time(sections.main)}, cool-down ${time(sections.cooldown)}.\n`);
  const note=guidance[name.charAt(0)];
  if(note&&name.charAt(1)===' ')console.log(note+'\n');
  let group, line=[];
  const close=()=>{if(line.length)console.log(`- **${group}** ${line.join(' → ')}`);};
  for(const phase of timeline.slice(1)){
    const block=workout.main.blocks[phase.blockIndex];
    const section=phase.trainingSection||phase.section;
    const round=phase.kind==='block-transition' ? block.prescription.rounds : phase.round??1;
    const title=block ? `${section}, ${block.id}, round ${round}` : section;
    if(title!==group){close();group=title;line=[];}
    if(phase.kind==='exercise'){
      const target=phase.plannedPrescription||phase.exercise.prescription;
      const quantity=phase.timed?`${phase.seconds}s`:`${target.value} reps [${seconds(phase)}s planned]`;
      const equipment=phase.exercise.equipment.flat();
      line.push(`${phase.exercise.name}${phase.side?' ('+phase.side+')':''} ${quantity}${equipment.length?' ('+equipment.join('/')+')':''}`);
    } else line.push(`${phase.kind} ${seconds(phase)}s`);
  }
  close();
  if(!workout.setupTransitions?.length)console.log('- Equipment cues are shown for the listed kit. This sample has no configured equipment change requiring an additional setup allowance.');
  console.log();
  return workout;
}

console.log('# Resolved Athletic v7 samples\n');
console.log('These are deterministic production timelines. Rep seconds are planning estimates. The three-second Ready countdown is separate. The Tennis cases select Movement & Power explicitly for comparison. General Fitness selects its existing Athletic candidate without changing the default family version.\n');
for(const [name,options] of cases)describe(name,options);
for(const [name,options] of cases.slice(0,3))describe('General Fitness comparison — '+name,{...options,consumer:'General Fitness'});
const first=attempt({seed:7});
const completed=first.main.blocks.flatMap(block=>block.exercises.map(exercise=>exercise.id));
describe('Home foundations after the same-seed workout was completed',{seed:7,history:[completed]});
try {
  app.GarageFitGenerator.generate({workoutFamilyId:'athletic-movement',workoutFamilyVersion:7,emphasis:'directional-power',duration:30,
    catalogue:app.GarageFitData.exercises,bodyPositions:['floor']});
  assert.fail('floor-only request unexpectedly succeeded');
} catch(error){
  assert.equal(error.code,'family-not-feasible');
  console.log('### Restricted request\n\nFloor-only is infeasible. '+error.reasons.map(reason=>reason.detail).join(' ')+'\n');
}
