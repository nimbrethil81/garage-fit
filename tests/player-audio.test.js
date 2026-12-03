const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {loadAppContext}=require('./helpers/app-context');
function harness(){
  const events={},sounds=[],contexts=[];let resolve,reject;
  const app=loadAppContext(new Map(),{configure(c){
    c.document.addEventListener=(name,cb)=>{(events[name]??=[]).push(cb)};
    c.AudioContext=class {
      constructor(){this.state='suspended';this.currentTime=0;this.destination={};this.resumes=0;contexts.push(this)}
      resume(){this.resumes++;return new Promise((yes,no)=>{resolve=()=>{this.state='running';yes()};reject=no})}
      createOscillator(){const sound={};sounds.push(sound);return {frequency:{set value(v){sound.frequency=v}},connect(){},start(){sound.started=true},stop(t){sound.duration=t},disconnect(){}}}
      createGain(){const sound=sounds.at(-1);return {connect(){},disconnect(){},gain:{setValueAtTime(v){sound.volume=v},exponentialRampToValueAtTime(){}}}}
    };
  }});
  return {app,sounds,contexts,run:s=>vm.runInContext(s,app),event(name,event={isTrusted:true}){for(const cb of events[name]||[])cb(event)},async resume(){resolve();await new Promise(setImmediate)},async deny(){reject(new Error('NotAllowedError'));await new Promise(setImmediate)}};
}
test('trusted gestures unlock Web Audio before timers; tick and completion retain distinct sounds',async()=>{
  const h=harness();h.event('click',{isTrusted:false});assert.equal(h.contexts.length,0);
  h.event('touchend');assert.equal(h.contexts[0].resumes,1);await h.resume();
  h.run('exerciseCountdownTick(GarageFitTimedCues.createCountdown(),3,true);playCompletionChime()');
  assert.deepEqual(h.sounds.map(s=>[s.frequency,s.duration,s.volume]),[[520,.07,.08],[880,.12,.15]]);
});
test('suspended audio does not schedule stale sounds; failed resume can recover on a later gesture',async()=>{
  const h=harness();h.run('beep()');assert.equal(h.sounds.length,0);await h.deny();
  h.event('keydown');assert.equal(h.contexts[0].resumes,2);await h.resume();assert.equal(h.sounds.length,0);
  h.run('beep()');assert.equal(h.sounds.length,1);
  h.contexts[0].state='interrupted';h.app.document.visibilityState='visible';h.event('visibilitychange');
  h.run('beep()');assert.equal(h.sounds.length,1);await h.resume();assert.equal(h.sounds.length,1);
  h.run('beep()');assert.equal(h.sounds.length,2);
});
test('foreground alone does not create audio; closed contexts are replaced by a gesture',async()=>{
  const h=harness();h.app.document.visibilityState='visible';h.event('visibilitychange');assert.equal(h.contexts.length,0);
  h.event('click');await h.resume();h.contexts[0].state='closed';h.event('click');assert.equal(h.contexts.length,2);await h.resume();
});
test('a gesture retries resume even when an earlier browser-blocked request is still pending',async()=>{
  const h=harness();h.run('beep()');h.event('click');
  assert.equal(h.contexts[0].resumes,2);await h.resume();
  assert.equal(h.sounds.length,0);h.run('beep()');assert.equal(h.sounds.length,1);
});
test('WebKit playback session is selected before context creation; unsupported or denied session is non-fatal',async()=>{
  for(const denied of [false,true]){
    const order=[];
    const app=loadAppContext(new Map(),{configure(c){
      c.navigator.audioSession={get type(){return 'auto'},set type(value){order.push(value);if(denied)throw new TypeError('blocked')}};
      c.AudioContext=class {constructor(){order.push('context');this.state='running';this.currentTime=0;this.destination={}}createOscillator(){return {frequency:{},connect(){},start(){},stop(){}}}createGain(){return {connect(){},gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}}}}};
    }});
    app.beep();assert.deepEqual(order,['playback','context']);
    const evidence=app.playerAudioDiagnostics();
    assert.ok(evidence.some(e=>e.event===(denied?'session-failed':'session-playback')));
    assert.equal(evidence.at(-1).event,'chime-scheduled');
  }
});
test('diagnostics distinguish skipped, failed and scheduled audio without retaining sensitive data',async()=>{
  const h=harness();h.run('beep()');await h.deny();
  assert.ok(h.app.playerAudioDiagnostics().some(e=>e.event==='sound-skipped'));
  assert.ok(h.app.playerAudioDiagnostics().some(e=>e.event==='resume-failed'));
  h.event('click');await h.resume();
  h.contexts[0].createOscillator=()=>{throw new TypeError('private detail')};h.run('beep()');
  assert.equal(h.app.playerAudioDiagnostics().at(-1).event,'sound-failed');
  assert.equal(h.app.playerAudioDiagnostics().at(-1).error,'TypeError');
  for(let i=0;i<50;i++)h.run('beep()');
  assert.equal(h.app.playerAudioDiagnostics().length,40);
  const copy=h.app.playerAudioDiagnostics();copy[0].event='changed';
  assert.notEqual(h.app.playerAudioDiagnostics()[0].event,'changed');
  assert.ok(!JSON.stringify(copy).includes('private detail'));
});

test('audio history correlates two anonymous exercise phases with skipped then scheduled countdowns',async()=>{
  const h=harness();
  h.run(`workoutState.mode='generated';workoutState.running=true;
    generatorState.timeline=[{kind:'exercise',timed:true,protocol:'ordinary'},{kind:'exercise',timed:true,protocol:'ordinary'}];generatorState.timelineIndex=0;
    var firstCountdown=GarageFitTimedCues.createCountdown();exerciseCountdownTick(firstCountdown,3,true);exerciseCountdownTick(firstCountdown,2,true);exerciseCountdownTick(firstCountdown,1,true);`);
  assert.deepEqual(Array.from(h.app.playerAudioDiagnostics().filter(e=>e.event==='sound-skipped'),e=>e.position),[3,2,1]);
  await h.resume();
  h.run(`generatorState.timelineIndex=1;var secondCountdown=GarageFitTimedCues.createCountdown();exerciseCountdownTick(secondCountdown,3,true);exerciseCountdownTick(secondCountdown,2,true);exerciseCountdownTick(secondCountdown,1,true);`);
  const events=h.app.playerAudioDiagnostics(),eligible=events.filter(e=>e.event==='tick-eligible'),scheduled=events.filter(e=>e.event==='tick-scheduled');
  assert.deepEqual(Array.from(eligible,e=>e.position),[3,2,1,3,2,1]);
  assert.deepEqual(Array.from(scheduled,e=>e.position),[3,2,1]);
  assert.notEqual(eligible[0].phase,eligible[3].phase);
  h.run(`workoutState={mode:'generated',running:true,paused:false};generatorState.timeline=[{kind:'exercise',timed:true,protocol:'ordinary'}];generatorState.timelineIndex=0;var nextRunCountdown=GarageFitTimedCues.createCountdown();exerciseCountdownTick(nextRunCountdown,3,true);`);
  assert.equal(h.app.playerAudioDiagnostics().filter(e=>e.event==='tick-eligible').at(-1).phase,1);
  assert.ok(events.every(e=>!('exerciseId'in e)&&!('name'in e)));
  assert.match(h.app.playerAudioReport(),/Device audibility: unknown — scheduled does not mean heard/);
  assert.match(h.app.playerAudioReport(),/Audio clock: event-time samples only/);
});

test('countdown history marks intentional and stale suppression and bounds report output',()=>{
  const h=harness();
  h.run(`workoutState.mode='generated';workoutState.running=true;generatorState.timelineIndex=0;generatorState.timeline=[{kind:'exercise',timed:true,protocol:'ordinary'}];for(let i=0;i<60;i++)recordPlayerAudio('statechange');
    generatorState.timeline[0]={kind:'rest',protocol:'ordinary'};
    var restCountdown=GarageFitTimedCues.createCountdown();exerciseCountdownTick(restCountdown,3,false);
    generatorState.timeline[0]={kind:'exercise',timed:true,protocol:'ordinary'};var staleCountdown=GarageFitTimedCues.createCountdown();
    staleCountdown.observedAt=Date.now()-2000;exerciseCountdownTick(staleCountdown,3,true);
    generatorState.timeline[0]={kind:'exercise',timed:false,protocol:'density'};var capCountdown=GarageFitTimedCues.createCountdown();exerciseCountdownTick(capCountdown,3,false);
    `);
  const events=h.app.playerAudioDiagnostics(),report=h.app.playerAudioReport();
  assert.ok(events.some(e=>e.event==='tick-suppressed'&&e.category==='rest'&&e.outcome==='ineligible'));
  assert.ok(events.some(e=>e.event==='tick-suppressed'&&e.outcome==='stale-position'));
  assert.ok(events.some(e=>e.event==='tick-suppressed'&&e.category==='protocol-cap'&&e.outcome==='ineligible'));
  assert.equal(events.length,40);
  assert.match(report,/History discarded by 40-event buffer: yes/);
  assert.match(report,/Formatted history truncated to fit 8 KB Audio-section limit: no/);
  assert.ok(Buffer.byteLength(report,'utf8')<=8192);
  assert.doesNotMatch(report,/exerciseId|workoutId|private detail/);
});

test('formatted audio history truncates to 8 KB independently of the event ring',()=>{
  const h=harness();
  h.run(`playerAudioEvents.push({event:'x'.repeat(9000),state:'running',visibility:'visible',elapsedMs:1,phase:1,category:'timed-exercise',error:null});`);
  const report=h.app.playerAudioReport();
  assert.match(report,/History discarded by 40-event buffer: no/);
  assert.match(report,/Formatted history truncated to fit 8 KB Audio-section limit: yes/);
  assert.ok(Buffer.byteLength(report,'utf8')<=8192);
});

// #388 Strand A: bounded recovery of a context that reports running while its render clock is frozen.
function stallHarness({running=true,replacementState='running',replacementHold}={}){
  const events={},contexts=[],calls=[];let now=1000;
  const app=loadAppContext(new Map(),{configure(c){
    c.performance={now:()=>now};
    c.document.addEventListener=(name,cb)=>{(events[name]??=[]).push(cb)};
    c.AudioContext=class {
      constructor(){
        this.index=contexts.length;this.state=this.index===0?(running?'running':'suspended'):replacementState;this.currentTime=0;this.destination={};this.hold=this.index>0&&replacementHold?{resume:replacementHold}:{};this.sounds=[];contexts.push(this);calls.push('new:'+this.index);
      }
      op(name,next){calls.push(name+':'+this.index);return new Promise((yes,no)=>{const settle={yes:()=>{if(next)this.state=next;yes()},no};if(this.hold[name]==='manual'){this.hold[name+'Settle']=settle;(this.hold[name+'All']??=[]).push(settle)}else if(this.hold[name]==='reject')no(new Error('NotAllowedError'));else settle.yes()})}
      suspend(){return this.op('suspend','suspended')}
      resume(){return this.op('resume','running')}
      close(){return this.op('close','closed')}
      createOscillator(){const sound={disconnected:false,stopped:false,started:false};this.sounds.push(sound);return {frequency:{},connect(){},start(){sound.started=true},stop(){sound.stopped=true;calls.push('stop')},disconnect(){sound.disconnected=true;calls.push('disconnect')},set onended(v){sound.onended=v},get onended(){return sound.onended}}}
      createGain(){return {connect(){},disconnect(){},gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}}}}
    };
  }});
  const run=s=>vm.runInContext(s,app);
  const flush=async()=>{for(let i=0;i<8;i++)await new Promise(setImmediate)};
  return {app,contexts,calls,run,flush,
    advance(ms){now+=ms},
    event(name,event={isTrusted:true}){for(const cb of events[name]||[])cb(event)},
    names:()=>app.playerAudioDiagnostics().map(e=>e.event),
    count:name=>app.playerAudioDiagnostics().filter(e=>e.event===name).length,
    inWorkout(){run(`workoutState={mode:'generated',running:true,paused:false};generatorState.timeline=[{kind:'exercise',timed:true,protocol:'ordinary'}];generatorState.timelineIndex=0`)},
    allSounds:()=>contexts.flatMap(c=>c.sounds)};
}
test('healthy advancing clocks and same-instant equal samples never trigger recovery',async()=>{
  const h=stallHarness();
  h.run('beep();beep();beep()');            // equal samples at one instant: unconfirmed, still scheduled
  h.advance(1000);h.contexts[0].currentTime=1;h.run('beep()');
  h.advance(1000);h.contexts[0].currentTime=2;h.run('beep()');
  assert.equal(h.count('chime-scheduled'),5);assert.equal(h.count('stall-detected'),0);
  assert.equal(h.contexts.length,1);assert.deepEqual(h.calls.filter(c=>!/^(stop|disconnect)$/.test(c)),['new:0']);
});
test('a frozen running clock skips the cue, silences old nodes first, then suspends and resumes once',async()=>{
  const h=stallHarness();
  h.run('beep()');h.advance(600);h.run('beep(520,.07,.08,"countdown-tick",3)');
  assert.equal(h.count('chime-scheduled')+h.count('tick-scheduled'),1,'the triggering cue is discarded, not replayed');
  assert.equal(h.count('stall-detected'),1);
  assert.ok(h.allSounds()[0].disconnected&&h.allSounds()[0].stopped);
  assert.ok(h.calls.indexOf('disconnect')<h.calls.indexOf('suspend:0'),'obsolete work is invalidated before the old context is resumed');
  await h.flush();
  assert.deepEqual(h.calls.filter(c=>/suspend|resume/.test(c)),['suspend:0','resume:0']);
  assert.ok(h.names().includes('recovery-resume'));
  // Healthy again after recovery: the allowance resets and the next cue schedules.
  h.advance(600);h.contexts[0].currentTime=5;h.run('beep()');
  h.advance(600);h.contexts[0].currentTime=6;h.run('beep()');
  assert.equal(h.count('chime-scheduled'),3);
  assert.equal(h.contexts.length,1);
});
test('a persistent stall gets one suspend/resume then one recreation per episode, however many cues, phases or gestures follow',async()=>{
  const h=stallHarness();h.inWorkout();
  const cue=async()=>{h.advance(600);h.run('beep()');await h.flush()};
  h.run('beep()');
  await cue();                                       // stall 1: suspend/resume
  await cue();await cue();                           // rebased after resume, then confirmed frozen: recreation
  assert.deepEqual(h.calls.filter(c=>/^(suspend|resume|close|new)/.test(c)),['new:0','suspend:0','resume:0','close:0','new:1']);
  for(let i=0;i<6;i++){h.run(`generatorState.timelineIndex=0;beep();`);await cue();h.advance(600);h.event('click');await h.flush()}
  assert.equal(h.calls.filter(c=>c.startsWith('suspend:')).length,1);assert.equal(h.calls.filter(c=>c.startsWith('close:')).length,1);
  assert.equal(h.contexts.length,2,'no retry storm or per-cue recreation');
  assert.equal(h.contexts.filter(c=>c.state!=='closed').length,1,'never two live contexts');
  assert.equal(h.allSounds().filter(s=>s.started&&!s.disconnected).length,h.allSounds().filter(s=>s.started&&!s.stopped).length);
  // Verified healthy progression on a running context is the only reset: a genuinely new episode may recover again.
  const live=h.contexts[1];live.currentTime=3;h.advance(600);h.run('beep()');live.currentTime=4;h.advance(600);h.run('beep()');
  h.advance(600);h.run('beep()');await h.flush();
  assert.deepEqual(h.calls.filter(c=>c.startsWith('suspend:')),['suspend:0','suspend:1']);
});
test('the replacement context is created only after the old one has closed',async()=>{
  const h=stallHarness();h.run('beep()');h.contexts[0].hold.close='manual';
  const frozen=()=>{h.advance(600);h.run('beep()')};
  frozen();await h.flush();frozen();await h.flush();frozen();await h.flush();   // suspend/resume, rebase, confirm -> close pending
  assert.ok(h.calls.includes('close:0'));assert.equal(h.contexts.length,1,'no overlap while close is pending');
  h.advance(600);h.run('beep()');assert.equal(h.contexts.length,1,'cues are skipped while the replacement is pending');
  h.contexts[0].hold.closeSettle.yes();await h.flush();
  assert.equal(h.contexts.length,2);assert.equal(h.contexts[1].state,'running');
});
test('a failed close fails quietly without a replacement; pending promises are not duplicated',async()=>{
  const h=stallHarness();h.run('beep()');h.contexts[0].hold.close='reject';
  for(let i=0;i<3;i++){h.advance(600);h.run('beep()');await h.flush()}
  assert.ok(h.names().includes('recovery-failed'));assert.equal(h.contexts.length,1);
  const pending=stallHarness();pending.run('beep()');pending.contexts[0].hold.suspend='manual';
  for(let i=0;i<5;i++){pending.advance(600);pending.run('beep()')}
  assert.equal(pending.calls.filter(c=>c==='suspend:0').length,1,'an unresolved suspend is not requested again');
  assert.equal(pending.count('sound-skipped'),5);
  // Lazy expiry (no timers) frees the operation; its late completion must not resume a replaced attempt.
  pending.advance(3000);pending.run('beep()');await pending.flush();
  pending.contexts[0].hold.suspendSettle.yes();await pending.flush();
  assert.ok(!pending.calls.includes('resume:0'),'stale completion does nothing');
});
test('a gesture-blocked resume leaves the context suspended; a later trusted gesture uses the ordinary path',async()=>{
  const h=stallHarness();h.run('beep()');h.contexts[0].hold.resume='reject';
  h.advance(600);h.run('beep()');await h.flush();
  assert.ok(h.names().includes('recovery-failed'));assert.equal(h.contexts[0].state,'suspended');
  h.contexts[0].hold.resume=undefined;h.event('touchend');await h.flush();
  assert.equal(h.contexts[0].state,'running');
  h.advance(600);h.contexts[0].currentTime=2;h.run('beep()');assert.equal(h.count('chime-scheduled'),2);
});
test('ordinary suspension, background return and foreground gestures never read as a stall',async()=>{
  const h=stallHarness({running:false});h.inWorkout();
  h.event('click');await h.flush();assert.equal(h.contexts[0].state,'running');
  h.run('beep()');h.advance(2000);h.app.document.visibilityState='hidden';h.event('visibilitychange');
  h.advance(60000);h.app.document.visibilityState='visible';h.event('visibilitychange');
  h.run('beep()');assert.equal(h.count('stall-detected'),0,'visibility changes discard the old baseline');
  h.contexts[0].state='interrupted';h.contexts[0].onstatechange?.();h.run('beep()');await h.flush();
  h.advance(5000);h.run('beep()');assert.equal(h.count('stall-detected'),0,'a legitimate resume starts a fresh baseline');
  assert.equal(h.contexts.length,1);
});
test('gestures repair a frozen clock only during a workout, and rests/reps/caps never attempt a tone',async()=>{
  const h=stallHarness();h.event('click');h.advance(2000);h.event('click');await h.flush();
  assert.equal(h.count('stall-detected'),0,'outside a workout a gesture does not recover');
  h.inWorkout();h.event('click');h.advance(600);h.event('click');await h.flush();
  assert.equal(h.count('stall-detected'),1);assert.equal(h.count('recovery-suspend'),1);
  const quiet=stallHarness();quiet.run('beep()');
  quiet.run(`workoutState={mode:'generated',running:true,paused:false};generatorState.timeline=[{kind:'rest',protocol:'ordinary'}];generatorState.timelineIndex=0;var c=GarageFitTimedCues.createCountdown();exerciseCountdownTick(c,3,false);exerciseCountdownTick(c,2,false);`);
  quiet.advance(1000);quiet.run(`exerciseCountdownTick(GarageFitTimedCues.createCountdown(),3,false)`);
  assert.equal(quiet.count('stall-detected'),0);assert.equal(quiet.count('tick-scheduled'),0);
});
test('recovery events stay within the diagnostic privacy and size limits',async()=>{
  const h=stallHarness();h.run('beep()');
  for(let i=0;i<30;i++){h.advance(600);h.run('beep()');await h.flush()}
  const events=h.app.playerAudioDiagnostics(),report=h.app.playerAudioReport();
  assert.ok(events.length<=40&&Buffer.byteLength(report,'utf8')<=8192);
  assert.ok(events.every(e=>/^[a-z-]{1,48}$/.test(e.event)&&!('name'in e)));
  assert.match(report,/Device audibility: unknown/);
});

// #388 controller findings on PR #444: safe disposal before replacement; no permanently busy recovery.
const frozenCue=async(h,n=1)=>{for(let i=0;i<n;i++){h.advance(600);h.run('beep()');await h.flush()}};
const liveContexts=h=>h.contexts.filter(c=>c.state!=='closed');
test('an unresolved close never permits a second live context, even after the operation bound; a late close completes the replacement once',async()=>{
  const h=stallHarness();h.run('beep()');h.contexts[0].hold.close='manual';
  await frozenCue(h,3);assert.ok(h.calls.includes('close:0'));
  h.advance(5000);h.run('beep()');h.event('click');await h.flush();
  assert.equal(h.contexts.length,1,'no replacement while closure is unconfirmed');
  assert.equal(h.contexts[0].sounds.filter(s=>s.started&&!s.disconnected).length,0);
  h.contexts[0].hold.closeSettle.yes();await h.flush();
  assert.equal(h.contexts.length,2);assert.equal(liveContexts(h).length,1);
});
test('a rejected close leaves recovery blocked rather than creating overlapping contexts',async()=>{
  const h=stallHarness();h.run('beep()');h.contexts[0].hold.close='reject';
  await frozenCue(h);                                  // suspend/resume succeeds
  h.contexts[0].hold.suspend='reject';
  await frozenCue(h,2);                                // recreation: close rejects, fallback suspend rejects
  h.advance(5000);h.run('beep()');h.event('click');await h.flush();
  assert.equal(h.contexts.length,1,'old context could not be disposed, so none is created');
  assert.ok(h.names().includes('recovery-failed'));
  assert.equal(h.allSounds().filter(s=>s.started&&!s.disconnected).length,0,'cues are skipped, nothing is left audible');
});
test('a successful suspension with an unresolved resume does not stack cue-triggered resumes; a trusted gesture takes it over',async()=>{
  const h=stallHarness();h.run('beep()');h.contexts[0].hold.resume='manual';
  await frozenCue(h);assert.equal(h.contexts[0].state,'suspended');
  assert.equal(h.calls.filter(c=>c==='resume:0').length,1);
  h.run('beep()');assert.equal(h.calls.filter(c=>c==='resume:0').length,1,'a cue neither stacks a request nor schedules sound');
  h.event('touchend');await h.flush();
  assert.equal(h.calls.filter(c=>c==='resume:0').length,2,'a trusted gesture issues its own resume');
  h.contexts[0].hold.resumeSettle.yes();await h.flush();assert.equal(h.contexts[0].state,'running');
});
test('no obsolete tone is scheduled or left connected while recovery or an ordinary resume is pending',async()=>{
  const h=stallHarness();h.run('beep();beep(520,.07,.08,"countdown-tick",3)');
  h.contexts[0].hold.suspend='manual';
  await frozenCue(h,4);
  assert.equal(h.contexts[0].sounds.filter(s=>s.started).length,2,'nothing new scheduled while the stall is pending');
  assert.ok(h.contexts[0].sounds.every(s=>s.disconnected),'earlier work was silenced before any resume');
  const i=stallHarness();i.run('beep()');i.contexts[0].hold.resume='manual';i.contexts[0].state='interrupted';i.run('beep()');
  assert.ok(i.calls.indexOf('disconnect')>=0&&i.calls.indexOf('disconnect')<i.calls.indexOf('resume:0'),'pending oscillators are invalidated before an ordinary resume');
  await i.flush();assert.equal(i.contexts[0].sounds.filter(s=>s.started).length,1);
});

// #388 independent review (cycle 2): confirmed closure only; failed resumes stay in the episode; recovery ownership blocks cues.
test('review 1: replacement requires confirmed closure; rejected or unresolved close never creates a context or suspends as a substitute',async()=>{
  for(const mode of ['reject','manual']){
    const h=stallHarness();h.run('beep()');h.contexts[0].hold.close=mode;
    await frozenCue(h,3);h.advance(5000);h.run('beep()');h.event('click');await h.flush();
    assert.equal(h.contexts.length,1,mode);
    assert.equal(h.calls.filter(c=>c==='suspend:0').length,1,'no suspension-only fallback: '+mode);
    assert.equal(h.allSounds().filter(s=>s.started&&!s.disconnected).length,0);
    await frozenCue(h,3);assert.equal(h.calls.filter(c=>c.startsWith('close:')).length,1,'closure is attempted once: '+mode);
  }
});
test('review 2: a rejected or expired recovery resume is not retried by cues; the single recreation follows at the next cue; gestures stay bounded',async()=>{
  for(const mode of ['reject','manual']){
    const h=stallHarness();h.run('beep()');h.contexts[0].hold.resume=mode;
    await frozenCue(h);                                  // suspend ok; resume rejected or never settles
    assert.equal(h.contexts[0].state,'suspended',mode);
    if(mode==='manual'){h.advance(3000)}                 // the operation bound passes
    assert.equal(h.calls.filter(c=>c.startsWith('close:')).length,0);
    h.run('beep()');await h.flush();                     // next safe opportunity: one recreation
    assert.equal(h.calls.filter(c=>c==='resume:0').length,1,'no cue-triggered resume attempts: '+mode);
    assert.equal(h.calls.filter(c=>c==='close:0').length,1,mode);
    await frozenCue(h,5);
    assert.equal(h.calls.filter(c=>c==='resume:0').length,1,mode);
    assert.equal(h.calls.filter(c=>c==='close:0').length,1,'one recreation per episode: '+mode);
    assert.equal(h.contexts.length,2);assert.equal(liveContexts(h).length,1);
  }
  const g=stallHarness();g.run('beep()');g.contexts[0].hold.resume='reject';await frozenCue(g);
  g.contexts[0].hold.resume=undefined;g.event('touchend');await g.flush();
  assert.equal(g.calls.filter(c=>c==='resume:0').length,2,'a trusted gesture may still retry once per gesture');
  assert.equal(g.contexts[0].state,'running');assert.equal(g.contexts.length,1);
});
test('review 3: while recovery owns a context no cue is scheduled, whatever baseline resets or lifecycle events occur; obsolete nodes stay silent when rendering resumes',async()=>{
  const h=stallHarness();h.run('beep();beep(520,.07,.08,"countdown-tick",2)');
  h.contexts[0].hold.suspend='manual';
  await frozenCue(h);                                    // stall confirmed; recovery now owns the context
  const started=()=>h.contexts[0].sounds.filter(s=>s.started).length,before=started();
  for(const event of ['visibilitychange','visibilitychange'])h.event(event);   // baseline reset
  h.contexts[0].onstatechange?.();
  h.advance(100);h.run('beep()');h.run('beep()');h.advance(700);h.run('beep()');await h.flush();
  assert.equal(started(),before,'nothing scheduled while recovery owns the context');
  h.contexts[0].hold.suspendSettle.yes();await h.flush();   // suspend completes, resume follows
  assert.equal(h.contexts[0].state,'running');
  assert.ok(h.contexts[0].sounds.every(s=>s.disconnected&&s.stopped),'no obsolete node can sound when rendering resumes');
});

// #388 owner-approved cycle 3: one resume tracker per context and operation identity.
const resumes=(h,i)=>h.calls.filter(c=>c==='resume:'+i).length;
test('trace 1: after a gesture takeover, cues neither stack resumes nor prevent the single recreation',async()=>{
  const h=stallHarness();h.run('beep()');h.contexts[0].hold.resume='manual';
  await frozenCue(h);h.event('touchend');await h.flush();
  await frozenCue(h,8);
  assert.equal(resumes(h,0),2,'recovery resume plus one gesture request only');
  assert.equal(h.calls.filter(c=>c==='close:0').length,1,'the single recreation proceeds');
  assert.equal(h.contexts.length,2);assert.equal(liveContexts(h).length,1);
});
test('trace 2: a suspended replacement gets one startup resume, not one per cue',async()=>{
  const h=stallHarness({replacementState:'suspended',replacementHold:'manual'});h.run('beep()');
  await frozenCue(h,3);assert.equal(h.contexts.length,2);
  await frozenCue(h,8);
  assert.equal(resumes(h,1),1);
  h.event('touchend');await h.flush();assert.equal(resumes(h,1),2,'a gesture keeps its bounded unlock request');
  assert.equal(h.calls.filter(c=>c.startsWith('close:')).length,1);
});
test('trace 3: the replacement has its own startup resume even though the old context failed',async()=>{
  const h=stallHarness({replacementState:'suspended'});h.run('beep()');h.contexts[0].hold.resume='reject';
  await frozenCue(h,2);                                  // recovery resume rejected; recreation at the next cue
  assert.equal(h.contexts.length,2);
  assert.equal(resumes(h,1),1,'first foreground resume is not suppressed by the old failure');
  assert.equal(h.contexts[1].state,'running');
  assert.equal(h.calls.filter(c=>c==='close:0').length,1);
});
test('stale or late settlements by superseded operations change nothing about the current context',async()=>{
  const h=stallHarness();h.run('beep()');h.contexts[0].hold.resume='manual';
  await frozenCue(h);h.event('touchend');await h.flush();            // recovery resume, then a gesture supersedes it
  const [recovery,gesture]=h.contexts[0].hold.resumeAll;
  recovery.no(new Error('late rejection'));await h.flush();
  assert.ok(!h.names().includes('resume-failed'),'a superseded rejection is ignored');
  await frozenCue(h,1);assert.equal(h.calls.filter(c=>c==='close:0').length,0,'it did not mark the current operation failed');
  gesture.yes();await h.flush();assert.equal(h.contexts[0].state,'running');
  recovery.yes();await h.flush();assert.equal(h.contexts[0].state,'running');
  assert.equal(resumes(h,0),2);assert.equal(h.contexts.length,1);
  // An expired request's late success is ignored too: the failure stays in the episode and recreation follows.
  const e=stallHarness();e.run('beep()');e.contexts[0].hold.resume='manual';
  await frozenCue(e);e.advance(3000);e.run('beep()');await e.flush();
  e.contexts[0].hold.resumeAll[0].yes();await e.flush();
  assert.equal(e.calls.filter(c=>c==='close:0').length,1);assert.equal(resumes(e,0),1);
});
test('ordinary interrupted contexts keep main behaviour: one pending request at a time, retried after a settled rejection',async()=>{
  const h=stallHarness();h.run('beep()');h.contexts[0].state='interrupted';h.contexts[0].hold.resume='manual';
  h.run('beep()');h.run('beep()');h.event('visibilitychange');assert.equal(resumes(h,0),1,'no stacking on a pending request');
  h.contexts[0].hold.resumeSettle.no(new Error('NotAllowedError'));await h.flush();
  h.run('beep()');assert.equal(resumes(h,0),2,'retried after the rejection settled');
});
