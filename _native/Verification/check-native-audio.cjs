const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../ios/App/App/public/js/picksetgo-native-safety.js'), 'utf8');

function player() {
  let now = 1000;
  const queue = [];
  const ctx = {
    currentScreen:'workoutPlayer', state:{running:false},
    workoutState:{running:true, paused:false, startedAt:500, elapsedMs:100, timer:1},
    generatorState:{remaining:17, phaseTimer:2},
    document:{visibilityState:'visible', addEventListener(){}, getElementById(){return {};}},
    navigator:{audioSession:{state:'active'}}, Capacitor:{isNativePlatform:()=>true},
    audioCtx:{state:'running', currentTime:1}, workoutNow:()=>now, Date,
    addEventListener(){}, clearInterval(){}, cancelSpeech(){}, discardAudioNodes(){}, updateWorkoutPauseUI(){},
    setTimeout(fn, ms){queue.push({fn, ms});}
  };
  ctx.window = ctx;
  vm.runInNewContext(source, ctx);
  const safety = ctx.pickSetGoNativeSafety;
  assert.equal(safety.check(), true);
  return {ctx, safety, step(render=true, delay=0) {
    const {fn, ms} = queue.shift();
    now += ms + delay;
    if (render) ctx.audioCtx.currentTime += ms/1000;
    fn();
  }};
}
{
  const {ctx, safety, step} = player();
  safety.verifyAudio();
  safety.verifyAudio();
  assert.equal(safety.check(), false);
  let count = 0;
  safety.deferProgress(() => count++);
  assert.equal(count, 0);
  step();
  assert.equal(count, 1);
  assert.equal(safety.check(), true);
  assert.equal(ctx.workoutState.paused, false);
  assert.match(safety.diagnostics().at(-1), /audio-clock-verified/);
}
for (const cause of ['stalled','interrupted','session','scene','hidden','timeout','exit','route']) {
  const {ctx, safety, step} = player();
  safety.verifyAudio();
  if (cause === 'scene') safety.interrupt('scene-inactive');
  if (cause === 'route') safety.interrupt('audio-interruption');
  if (cause === 'exit') safety.beforeExit();
  if (cause === 'hidden') ctx.document.visibilityState = 'hidden';
  if (cause === 'session') ctx.navigator.audioSession.state = 'interrupted';
  if (cause === 'interrupted') ctx.audioCtx.state = 'interrupted';
  for (let i=0; i<4 && !safety.blocked(); i++) {
    safety.verifyAudio();
    step(cause !== 'stalled', cause === 'timeout' ? 2500 : 0);
  }
  assert.equal(safety.blocked(), true, cause);
  assert.equal(ctx.workoutState.elapsedMs, 600);
  assert.equal(ctx.generatorState.remaining, 17);
  assert.equal(ctx.generatorState.phaseTimer, null);
  assert.equal(safety.check(), false);
}
{
  const {ctx, safety, step} = player();
  safety.verifyAudio();
  safety.navigation('workoutPlayer','home');
  safety.navigation('home','workoutPlayer');
  step(false, 3000);
  assert.equal(safety.check(), true);
  assert.equal(ctx.workoutState.paused, false);
}
console.log('Passed competing session, duplicate events, clock, visibility, route, exit and stale callback checks.');
