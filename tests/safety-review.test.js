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
  assert.deepEqual([...executions].sort(),['confirmed-load','missed','partial','planned-only','status-only','timed-actual','unknown-load']);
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
