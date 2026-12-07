(function (root) {
  const G=root.GarageFitGenerator,F=root.GarageFitWorkoutFamilies,FAMILY='athletic-movement';
  const PROFILES={10:[2,3,3,2],15:[3,4,5,3],20:[3,6,6,5],30:[4,9,10,7],45:[5,14,15,11]};
  // Composition preferences only: the reviewed central membership remains authoritative.
  const ORDER={
    footwork:['forward-back-line-steps','lateral-step-and-stick','quarter-turn-pivot-steps','grapevine-cross-steps','lateral-shuffle'],
    control:['single-leg-balance-reach','quarter-turn-pivot-steps','lateral-step-and-stick','knee-to-opposite-elbow','forward-back-line-steps'],
    integrated:['grapevine-cross-steps','lateral-shuffle','reverse-lunge-knee-drive','bear-crawl','alternating-lateral-lunge','skater-jumps']
  };
  // Composition v4 (#255) preferences: the same lists plus membership v2's additions. Order is a seeded
  // tie-break only; eligibility still comes from the reviewed membership and the request's constraints.
  const ORDER_V4={
    footwork:[...ORDER.footwork,'in-in-out-out-steps','lateral-line-steps','split-stance-step-switches','180-degree-step-turns',
      'lateral-shuffle-and-stop','forward-back-acceleration-and-stop','fast-feet'],
    control:[...ORDER.control,'clock-step-balance','single-leg-hip-hinge-reach','lateral-lunge-to-balance','split-stance-step-switches','side-step-touches'],
    integrated:[...ORDER.integrated,'lateral-lunge-to-balance','cossack-squat','lateral-shuffle-and-stop','forward-back-acceleration-and-stop',
      'forward-hop-and-stick','lateral-bound-and-stick']
  };
  const ORDER_V5={
    footwork:[...ORDER_V4.footwork,'four-square-steps','drop-step-and-recover','crossover-step-and-recover','step-out-and-brake'],
    control:[...ORDER_V4.control,'reverse-lunge-with-rotation','transverse-lunge-to-balance','tandem-step-and-hold'],
    integrated:[...ORDER_V4.integrated,'stationary-bear-crawl','reverse-lunge-with-rotation','crab-position-alternating-steps',
      'step-out-and-brake','split-step-preparation','transverse-lunge-to-balance','lateral-ape-weight-transfer']
  };
  const STYLES=['footwork-coordination','dynamic-balance','integrated-movement'];
  const PREPARATION=['knee-to-opposite-elbow','forward-back-line-steps','quarter-turn-pivot-steps'];
  const RESET=['knee-to-opposite-elbow','quarter-turn-pivot-steps'];

  // Shared by both published compositions: contexts, eligible pools, essential practice, the seeded
  // internal style and its 8% emphasis transfer. Random draws happen exactly as in v1.
  function prepare(options,request,attempt,preferred=ORDER) {
    const {duration,difficulty,catalogue}=options,owned=options.equipment||[],random=options.random||Math.random;
    const excluded=attempt&&attempt.excludedStyleIds||[];
    // Diagnostic reason codes (and a style, when only that style failed) travel with the error.
    const fail=(message,reason,details)=>{const error=new F.FamilyContractError('family-not-feasible',message);
      Object.assign(error,{reason},details);throw error;};
    const contexts={};
    for(const role of Object.keys(preferred)) {
      const context={workoutFamilyId:FAMILY,workoutFamilyVersion:request.workoutFamilyVersion,role,difficulty};
      for(const field of ['excludedImpact','bodyPositions','movementRoom'])if(options[field]!==undefined)context[field]=options[field];
      F.getMembership(context,preferred[role][0]); // Validate raw constraints before filtering.
      // High impact is an optional Hard route, never an automatic difficulty requirement.
      if(difficulty!=='hard')context.excludedImpact=[...new Set([...(context.excludedImpact||['high']),'high'])];
      contexts[role]=context;
    }
    const pools=Object.fromEntries(Object.keys(preferred).map(role=>[role,preferred[role].map(id=>catalogue[id]).filter(ex=>ex
      &&G.generatedPhaseEligible(ex,'main',owned,difficulty,contexts[role])&&G.protocolCompatible(ex,'rounds',contexts[role]))]));
    for(const role of Object.keys(preferred))if(pools[role].length<2)
      fail('Athletic Movement needs at least two eligible '+role+' drills; low-impact-only integrated practice needs confirmed movement room.','insufficient-eligible-movements',{role});
    if(request.workoutFamilyVersion>=5&&!pools.integrated.some(ex=>ex.bodyPosition==='standing'&&ex.impact!=='high'))
      fail('Athletic Movement needs standing non-jumping integrated practice; low-impact-only practice needs confirmed movement room.','insufficient-eligible-movements',{role:'integrated'});
    const has=(role,id)=>pools[role].some(ex=>ex.id===id);
    if(!['forward-back-line-steps','lateral-step-and-stick','quarter-turn-pivot-steps'].every(id=>has('footwork',id))
      ||!has('control','single-leg-balance-reach')||!has('control','knee-to-opposite-elbow'))
      fail('Athletic Movement needs standing forward/back, lateral, rotation and balance practice.','missing-essential-practice');
    // Same-family fallback keeps the seeded draw and takes the next remaining style.
    const drawn=Math.min(2,Math.floor(random()*3));
    const style=[0,1,2].map(offset=>STYLES[(drawn+offset)%3]).find(id=>!excluded.includes(id)),targets=PROFILES[duration].map(n=>n*60);
    if(!style)fail('Athletic Movement has no remaining internal style.','no-buildable-style');
    const emphasized=STYLES.indexOf(style)+1,donor=emphasized===1?2:1;
    const shift=Math.round(targets[donor]*.08);targets[emphasized]+=shift;targets[donor]-=shift;
    return {duration,difficulty,catalogue,random,fail,contexts,pools,style,targets,light:ids=>ids.map(id=>catalogue[id])};
  }

  // Bounded technical drills with exercise-sensitive recovery, fitted exactly to a phase budget.
  function builder({difficulty,style,contexts,fail,v6=false}) {
    const blocks=[];
    const copy=ex=>JSON.parse(JSON.stringify(ex));
    const recovery=(a,b,stage)=>{
      // Every gap follows both sides; floor changes, landing practice and demanding
      // combinations receive deliberate resets. Hard never shortens these rests.
      if(a.impact==='high'||b.impact==='high')return 40;
      if(a.bodyPosition!==b.bodyPosition)return 25;
      if(a.bodyPosition==='floor'||b.bodyPosition==='floor')return 25;
      if(a.impact==='medium'||b.impact==='medium')return 20;
      if(G.sideCount(a)===2||G.sideCount(b)===2)return 16;
      if(v6&&stage==='conditioning')return 20;
      return stage==='preparation'||stage==='finish'?8:style==='footwork-coordination'?12:15;
    };
    // The smallest phase budget (including the shared block transition) one round of a drill needs.
    const minimum=(stage,list)=>G.BLOCK_TRANSITION_SECONDS+list.reduce((sum,ex)=>sum+10*G.sideCount(ex),0)
      +list.slice(1).reduce((sum,ex,i)=>sum+recovery(list[i],ex,stage),0);
    function fit(stage,role,list,budget) {
      // The three-second shared transition is part of this phase's allocation.
      budget-=G.BLOCK_TRANSITION_SECONDS;
      const cap=ex=>{
        const usual=v6&&role==='conditioning'?(difficulty==='easy'?30:40):ex.impact==='high'?15:ex.bodyPosition==='floor'?20:G.sideCount(ex)===2?22:difficulty==='easy'?25:30;
        if(contexts[role].workoutFamilyVersion<5)return usual;
        const timed=F.getMembership(contexts[role],ex.id).prescriptions.find(p=>p.type.includes('timed'));
        return Math.min(usual,timed.maxValue);
      };
      const preferred=ex=>v6&&role==='conditioning'?(difficulty==='easy'?25:style==='athletic-conditioning'?35:30):stage==='preparation'||stage==='finish'?18:ex.impact==='high'?12:
        G.sideCount(ex)===2?(style==='dynamic-balance'?18:14):style==='footwork-coordination'&&role==='footwork'?22:20;
      let best;
      for(let rounds=1;rounds<=6;rounds++) {
        const sequence=Array.from({length:rounds},()=>list).flat();
        const gaps=sequence.slice(1).map((ex,i)=>recovery(sequence[i],ex,stage));
        const rest=gaps.reduce((sum,n)=>sum+n,0),minimum=sequence.reduce((sum,ex)=>sum+10*G.sideCount(ex),rest);
        const maximum=sequence.reduce((sum,ex)=>sum+cap(ex)*G.sideCount(ex),rest+gaps.length*25);
        if(budget<minimum||budget>maximum)continue;
        const nominal=sequence.reduce((sum,ex)=>sum+preferred(ex)*G.sideCount(ex),rest);
        const score=Math.abs(budget-nominal);
        if(!best||score<best.score)best={rounds,sequence,gaps,score};
      }
      return best&&{...best,budget,cap,preferred};
    }
    function drill(stage,role,list,phaseBudget) {
      const best=fit(stage,role,list,phaseBudget),budget=phaseBudget-G.BLOCK_TRANSITION_SECONDS;
      if(!best)fail('Athletic Movement cannot fit bounded technical efforts and recovery into '+stage+' ('+budget+' s; '+list.map(ex=>ex.id).join(', ')+').',
        'phase-cannot-fit',{familyStyleId:style});
      const {rounds,sequence,gaps,cap,preferred}=best,values=sequence.map(()=>10);
      let remaining=budget-gaps.reduce((sum,n)=>sum+n,0)-sequence.reduce((sum,ex)=>sum+10*G.sideCount(ex),0);
      while(remaining>0) {
        // Vary exposure modestly, without increasing fatigue from round to round.
        const ranked=sequence.map((ex,index)=>({ex,index,ratio:values[index]/(preferred(ex)+(Math.floor(index/list.length)%2))}))
          .sort((a,b)=>a.ratio-b.ratio||a.index-b.index);
        const next=ranked.find(({ex,index})=>values[index]<cap(ex)&&G.sideCount(ex)<=remaining);
        if(!next)break;
        values[next.index]++;remaining-=G.sideCount(next.ex);
      }
      // Odd unilateral budgets and small fitting differences extend recovery only.
      for(let i=0;remaining>0;i=(i+1)%gaps.length){gaps[i]++;remaining--;}
      blocks.push({id:'athletic-'+stage+'-'+(blocks.length+1),protocol:'rounds',intent:'accessory',familyContext:contexts[role],
        exercises:list.map(copy),prescription:{rounds,exerciseRestSeconds:0,roundRestSeconds:0},
        occurrenceTargets:sequence.map((ex,i)=>({plannedPrescription:{type:G.sideCount(ex)===2?'unilateral-timed':'timed',value:values[i]}})),
        occurrenceRecoverySeconds:gaps});
    }
    return {blocks,drill,minimum,fits:(stage,role,list,budget)=>!!fit(stage,role,list,budget)};
  }
  // Whole-second split of a phase budget across its blocks.
  const share=(total,count,index)=>Math.floor(total/count)+(index<total%count?1:0);

  // ---- Published composition v1: unchanged, still composable for explicit v1 requests ----
  function composeV1(options,request,attempt) {
    const setup=prepare(options,request,attempt),{duration,catalogue,random,pools,style,targets,light}=setup;
    const {blocks,drill}=builder(setup);
    // Small related rotations introduce new combinations before adding exposure. The
    // standing last movement leads into active recovery, never a jump or floor exit.
    function selection(role,index,available) {
      const pool=pools[role],ranked=pool.map(ex=>({ex,rank:random()})).sort((a,b)=>a.rank-b.rank).map(x=>x.ex);
      if(role==='footwork') {
        const core=light(['forward-back-line-steps','lateral-step-and-stick','quarter-turn-pivot-steps']);
        const extra=ranked.filter(ex=>!core.some(e=>e.id===ex.id));
        if(extra.length&&duration>=15)core.splice(1,0,extra[index%extra.length]);
        if(!extra.length&&index%3===1)return [core[1],core[2]];
        if(!extra.length&&index%3===2)return [core[0],core[1]];
        if(index%2)[core[0],core[1]]=[core[1],core[0]];
        return core;
      }
      if(role==='control') {
        const anchor=catalogue['single-leg-balance-reach'],others=pool.filter(ex=>ex.id!==anchor.id);
        return [others[index%others.length],anchor,others[(index+1)%others.length]];
      }
      // Opt-in means permitted, not compulsory. Other styles and some integrated
      // sessions stay entirely low/medium impact even with the exclusion lifted.
      const candidates=ranked.filter(ex=>ex.impact!=='high'||style==='integrated-movement'&&random()<.4);
      const standing=pools.integrated.filter(ex=>ex.bodyPosition==='standing'&&ex.impact!=='high');
      // Keep floor changes and optional jumps inside a standing-to-standing drill.
      // With one standing identity, revisit it around the travelling floor drill.
      const end=standing[index%standing.length],first=standing[(index+1)%standing.length];
      const middle=candidates.filter(ex=>ex.id!==first.id&&ex.id!==end.id);
      if(standing.length>1&&(duration<20||!middle.length))return [first,end];
      let center=middle[index%middle.length];
      if(center.impact==='high'&&available-G.BLOCK_TRANSITION_SECONDS<10*(G.sideCount(first)+1+G.sideCount(end))+80)
        center=middle.find(ex=>ex.impact!=='high');
      return [first,center,end];
    }
    drill('preparation','control',light(PREPARATION),targets[0]);
    for(const [phase,role] of [[1,'footwork'],[2,'control']]) {
      const count=Math.ceil(targets[phase]/240);
      for(let i=0;i<count;i++)drill(role,role,selection(role,i),share(targets[phase],count,i));
    }
    const finish=Math.max(30,Math.round(targets[3]*.18)),practice=targets[3]-finish;
    const count=Math.ceil(practice/240),connector=count>1?60:0;
    const integrated=practice-connector*(count-1);
    for(let i=0;i<count;i++) {
      const budget=share(integrated,count,i);
      drill('integrated','integrated',selection('integrated',i,budget),budget);
      if(i<count-1)drill('reset','control',light(RESET),connector);
    }
    // Finish with gentle coordinated stepping, without adding a generic cooldown.
    drill('finish','control',light(['quarter-turn-pivot-steps','knee-to-opposite-elbow']),finish+G.BLOCK_TRANSITION_SECONDS);
    return {familyStyleId:style,blocks};
  }

  // ---- Published composition v2 (#244): purposeful blocks, honest variety, longer finish ----
  // A stage gains another block only for each further four minutes of its budget AND when that block
  // brings practice the stage has not had yet (at least one drill absent from all its earlier blocks).
  // Otherwise the stage is consolidated into fewer, longer drills with deliberate within-block
  // repetition, so a limited eligible pool never becomes a series of near-identical circuits.
  // ---- Published composition v3 (#244 follow-up): the same staged script, judged session-wide ----
  // v2 only compared a block with earlier blocks of its own stage, so control could recycle footwork's
  // drills and still read as new. v3 asks each Main block (footwork, control, integrated) for at least
  // two drills that no earlier Main block practised, so a stage whose approved pool is spent is
  // consolidated into one longer circuit instead of a relabelled copy. Warm-up, resets and the finish
  // are gentle bookends that may reuse familiar drills; they never count towards (or against) Main novelty.
  const BLOCK_SECONDS=240,CONNECTOR_SECONDS=60,FINISH_MINIMUM=30,FRESH_DRILLS=2;
  const finishTarget=duration=>duration>=30?120:60;
  const composeV2=(options,request,attempt)=>composeStaged(options,request,attempt,false);
  const composeV3=(options,request,attempt)=>composeStaged(options,request,attempt,true);
  const composeV4=(options,request,attempt)=>composeStaged(options,request,attempt,true,true);
  const composeV5=(options,request,attempt)=>composeStaged(options,request,attempt,true,true,true);
  function composeStaged(options,request,attempt,sessionWide,rich,expanded=false) {
    const setup=prepare(options,request,attempt,expanded?ORDER_V5:rich?ORDER_V4:ORDER),{duration,catalogue,random,pools,style,targets,light,fail}=setup;
    const {blocks,drill,minimum,fits}=builder(setup);
    const wanted=budget=>Math.max(1,Math.floor(budget/BLOCK_SECONDS));
    const rank=pool=>pool.map(ex=>({ex,rank:random()})).sort((a,b)=>a.rank-b.rank).map(x=>x.ex);
    const practised=new Set(); // drills already used by an earlier Main stage
    // v4 swaps the finish's pivot steps for the reviewed light side-step touches when eligible, so the
    // gentle finish does not repeat the warm-up's drills.
    const gentle=rich&&pools.control.some(ex=>ex.id==='side-step-touches')?['side-step-touches','knee-to-opposite-elbow']:RESET.slice().reverse();
    const finishIds=duration>=30?['forward-back-line-steps',...gentle]:gentle;
    // Fresh drills first (new to this stage, then new to the session), then the seeded order.
    const order=(pool,used)=>[...pool.filter(ex=>!used.has(ex.id)&&!practised.has(ex.id)),
      ...pool.filter(ex=>!used.has(ex.id)&&practised.has(ex.id)),...pool.filter(ex=>used.has(ex.id))];
    const brings=sessionWide?(list,used)=>list.filter(ex=>!used.has(ex.id)&&!practised.has(ex.id)).length>=Math.min(FRESH_DRILLS,list.length)
      :(list,used)=>list.some(ex=>!used.has(ex.id));
    // Chosen drills play in their seeded order, so equal choices still vary between sessions.
    const seeded=(list,pool)=>list.slice().sort((a,b)=>pool.indexOf(a)-pool.indexOf(b));
    function plan(count,next) {
      const used=new Set(),lists=[];
      for(let index=0;index<count;index++) {
        const list=next(index,used);
        if(!list||index&&!brings(list,used))break;
        lists.push(list);list.forEach(ex=>used.add(ex.id));
      }
      lists.flat().forEach(ex=>practised.add(ex.id));
      return lists;
    }
    // v3: when the approved integrated pool has fewer than two drills of its own (low-impact practice
    // with room is only grapevine steps and the crawl), footwork leaves the shared ones for integrated
    // work rather than spending them first. Footwork still uses one only to cover a movement plane.
    const own=pools.integrated.filter(ex=>!pools.footwork.includes(ex)&&!pools.control.includes(ex));
    const reserved=new Set(sessionWide?pools.integrated.filter(ex=>!own.includes(ex)).slice(0,Math.max(0,FRESH_DRILLS-own.length)).map(ex=>ex.id):[]);
    // v5's larger floor pool cannot compensate for a sole standing bookend: leave that
    // identity fresh for integrated practice (notably low-impact-only grapevine steps).
    const standingIntegrated=pools.integrated.filter(ex=>ex.bodyPosition==='standing'&&ex.impact!=='high');
    if(expanded&&standingIntegrated.length<2)standingIntegrated.forEach(ex=>reserved.add(ex.id));
    const rankedFeet=rank(pools.footwork),feet=[...rankedFeet.filter(ex=>!reserved.has(ex.id)),...rankedFeet.filter(ex=>reserved.has(ex.id))];
    // Footwork opens with forward/back, lateral and rotational practice; later blocks add new drills.
    const footwork=plan(wanted(targets[1]),(index,used)=>{
      const options=order(index?feet.filter(ex=>!reserved.has(ex.id)):feet,used),list=[];
      if(!index)for(const plane of ['sagittal','frontal','transverse'])
        if(!list.some(ex=>ex.movementPlanes.includes(plane)))list.push(options.find(ex=>!list.includes(ex)&&ex.movementPlanes.includes(plane)));
      for(const ex of options)if(list.length<3&&!list.includes(ex))list.push(ex);
      return list.every(Boolean)?seeded(list,feet):null;
    });
    // Every control block centres on a standing single-leg drill, combined with different stepping,
    // sticking or cross-body partners in each block. v1-v3 always use single-leg balance and reach; v4
    // gives each further block the next unused standing single-leg drill (starting with single-leg balance
    // and reach), so a larger approved pool yields a new balance challenge rather than a copy.
    // v3+ offers partners the session has used least (warm-up, footwork and finish included), so the
    // gentle bookends do not decide which drills the Main control block repeats; ties stay seeded.
    const anchor=catalogue['single-leg-balance-reach'];
    const anchors=rich?[anchor,...rank(pools.control.filter(ex=>ex!==anchor&&ex.sidedness==='per-side'&&ex.bodyPosition==='standing'
      &&(!expanded||ex.id!=='reverse-lunge-with-rotation')))]:[anchor];
    const partners=rank(pools.control.filter(ex=>rich||!anchors.includes(ex)));
    const load=ex=>[...PREPARATION,...finishIds,...footwork.flat().map(e=>e.id)].filter(id=>id===ex.id).length;
    if(sessionWide)partners.sort((a,b)=>load(a)-load(b));
    const control=plan(wanted(targets[2]),(index,used)=>{
      const here=rich?anchors.find(ex=>!used.has(ex.id)):anchor;
      if(!here)return null;
      const [before,after]=seeded(order(partners.filter(ex=>ex!==here),used).slice(0,2),partners);
      return [before,here,after].filter(Boolean);
    });
    // Integrated drills begin and end with standing non-jumping movement; floor changes and optional
    // jumps stay inside. Opt-in high impact is permitted, never compulsory.
    const integratedPool=rank(pools.integrated);
    const candidates=integratedPool.filter(ex=>ex.impact!=='high'||style==='integrated-movement'&&random()<.4);
    const standing=integratedPool.filter(ex=>ex.bodyPosition==='standing'&&ex.impact!=='high');
    const target=finishTarget(duration);
    const integrated=plan(wanted(targets[3]-target),(index,used)=>{
      const edges=order(standing,used),first=edges[0],end=edges[1]||edges[0];
      // v5 groups all ground locomotion, including the existing travelling crawl: short sessions
      // may practise one identity, while longer sessions can add fresh floor work when useful.
      const groundUsed=expanded&&duration<=20?[...used].find(id=>catalogue[id].bodyPosition==='floor'):null;
      const middle=order(candidates.filter(ex=>ex!==first&&ex!==end
        &&(!groundUsed||ex.bodyPosition!=='floor'||ex.id===groundUsed)),used);
      if(!first||first===end&&!middle.length)return null;
      return first!==end&&(duration<20||!middle.length)?[first,end]:[first,middle[0],end];
    });
    if(!integrated.length)fail('Athletic Movement cannot build a standing integrated drill.','phase-cannot-fit',{familyStyleId:style});
    // A one-minute gentle reset separates integrated blocks; the rest of the stage is practice and finish.
    const practiceFor=seconds=>targets[3]-seconds-CONNECTOR_SECONDS*(integrated.length-1);
    integrated.forEach((list,index)=>{
      // Optional jumping needs spare time around its forty-second landing recoveries; otherwise the
      // drill keeps a non-jumping centre (or just its standing edges).
      if(list.length===3&&list[1].impact==='high'&&share(practiceFor(target),integrated.length,index)<minimum('integrated',list)+40) {
        const replacement=order(candidates,new Set(integrated.slice(0,index).flat().map(ex=>ex.id)))
          .find(ex=>ex.impact!=='high'&&!list.includes(ex));
        if(replacement)list[1]=replacement;else if(list[0]!==list[2])list.splice(1,1);
      }
    });
    // Bounded efforts and recoveries cannot fill every whole-second budget, so the finish moves by the
    // fewest seconds from its target (never below thirty, at most twenty above) until every drill fits.
    const finishList=light(finishIds);
    const fitsWith=seconds=>fits('finish','control',finishList,seconds+G.BLOCK_TRANSITION_SECONDS)
      &&integrated.every((list,index)=>fits('integrated','integrated',list,share(practiceFor(seconds),integrated.length,index)));
    let finish=target;
    for(let offset=0;offset<=target-FINISH_MINIMUM;offset++) {
      const found=[target-offset,target+offset].find(seconds=>(seconds>=FINISH_MINIMUM&&seconds<=target+20)&&fitsWith(seconds));
      if(found!==undefined){finish=found;break;}
    }
    const practice=practiceFor(finish);
    drill('preparation','control',light(PREPARATION),targets[0]);
    footwork.forEach((list,index)=>drill('footwork','footwork',list,share(targets[1],footwork.length,index)));
    control.forEach((list,index)=>drill('control','control',list,share(targets[2],control.length,index)));
    integrated.forEach((list,index)=>{
      drill('integrated','integrated',list,share(practice,integrated.length,index));
      if(index<integrated.length-1)drill('reset','control',light(RESET),CONNECTOR_SECONDS);
    });
    // A longer gentle stepping finish (about one minute, two from 30 minutes), within the same total.
    drill('finish','control',finishList,finish+G.BLOCK_TRANSITION_SECONDS);
    return {familyStyleId:style,blocks};
  }

  // Family quality for the shared gate (#186): approved drills only, standing preparation and
  // finish, three-plane footwork plus single-leg control, bounded technical efforts with
  // exercise-sensitive recovery, and high impact only as the integrated style's optional route.
  const minimumRecovery=(a,b)=>a.impact==='high'||b.impact==='high'?40:a.bodyPosition!==b.bodyPosition||a.bodyPosition==='floor'||b.bodyPosition==='floor'?25
    :a.impact==='medium'||b.impact==='medium'?20:G.sideCount(a)===2||G.sideCount(b)===2?16:8;
  function quality(workout) {
    const blocks=workout.main.blocks,issues=[],difficulty=workout.difficulty;
    if(!blocks.length||blocks.some(block=>!block.familyContext||block.familyContext.workoutFamilyId!==FAMILY))return ['phase-structure'];
    const roles=blocks.map(block=>block.familyContext.role);
    if(roles[0]!=='control'||roles[roles.length-1]!=='control'||!['footwork','control','integrated'].every(role=>roles.includes(role)))issues.push('phase-structure');
    // Integrated practice always leads into gentle active recovery, never another demanding block.
    const plans=[];
    roles.forEach((role,index)=>{if(role==='integrated'&&roles[index+1]!=='control')issues.push('integrated-without-recovery:'+index);});
    const planes=new Set(blocks.filter(block=>block.familyContext.role==='footwork').flatMap(block=>block.exercises.flatMap(ex=>ex.movementPlanes||[])));
    ['sagittal','frontal','transverse'].filter(plane=>!planes.has(plane)).forEach(plane=>issues.push('missing-footwork-plane:'+plane));
    if(!blocks.some(block=>block.familyContext.role==='control'&&block.exercises.some(ex=>ex.sidedness==='per-side'&&ex.bodyPosition==='standing')))
      issues.push('missing-single-leg-control');
    const played=[];
    for(const block of blocks) {
      const occurrences=G.resolvedOccurrences(block);
      if(block.protocol!=='rounds'||!(block.exercises.length>=2&&block.exercises.length<=4)||new Set(block.exercises.map(ex=>ex.id)).size<2)issues.push('drill-structure:'+block.id);
      if(block.exercises[0].impact==='high'||block.exercises[block.exercises.length-1].impact==='high')issues.push('high-impact-block-edge:'+block.id);
      for(const [index,item] of occurrences.entries()) {
        const ex=item.exercise,cap=ex.impact==='high'?15:ex.bodyPosition==='floor'?20:G.sideCount(ex)===2?22:difficulty==='easy'?25:30;
        if(!item.timed||!(item.seconds>=10&&item.seconds<=cap))issues.push('dose-out-of-range:'+ex.id);
        if(ex.impact==='high'&&workout.familyStyleId!=='integrated-movement')issues.push('high-impact-outside-integrated-style:'+ex.id);
        const next=occurrences[index+1];
        if(next&&item.restAfter<minimumRecovery(ex,next.exercise))issues.push('recovery-too-short:'+block.id+':'+index);
      }
      played.push(...occurrences.map(item=>item.exercise));
    }
    if(played.some((ex,index)=>index&&ex.impact==='high'&&played[index-1].impact==='high'))issues.push('consecutive-high-impact');
    return [...new Set(issues)];
  }
  // v2 keeps every v1 rule and adds session-wide construction quality: explicit stage identity in
  // the coached order, single-leg balance in every control drill, a finish of at least thirty
  // seconds, and no block that only repeats drills its stage already practised (a subset, reorder
  // or copy of earlier blocks). Repetition within a block, and recovery resets, remain allowed.
  const STAGE_ROLES={preparation:'control',footwork:'footwork',control:'control',integrated:'integrated',reset:'control',finish:'control'};
  const stageOf=block=>{
    const match=/^athletic-([a-z]+)-\d+$/.exec(block.id||'');
    return match&&STAGE_ROLES[match[1]]===block.familyContext.role?match[1]:null;
  };
  const qualityV2=workout=>stagedQuality(workout,false);
  // v3 (#244 follow-up): a Main block is redundant unless at least two of its drills (all of them, for a
  // two-drill block) are new to the whole Main session so far, whichever stage practised them before.
  const qualityV3=workout=>stagedQuality(workout,true);
  // v4 applies the v3 rules unchanged to the larger reviewed membership; its dose, recovery, impact and
  // eligibility checks come from the shared family gate and membership policy v2.
  const qualityV4=qualityV3;
  function qualityV5(workout) {
    const issues=qualityV3(workout),blocks=workout.main.blocks;
    const ground=new Set(blocks.flatMap(b=>b.exercises).filter(ex=>ex.bodyPosition==='floor').map(ex=>ex.id));
    if(workout.duration<=20&&ground.size>1)issues.push('short-session-ground-exposure');
    for(const block of blocks) {
      if(stageOf(block)==='control'&&!block.exercises.some(ex=>ex.sidedness==='per-side'&&ex.bodyPosition==='standing'&&ex.id!=='reverse-lunge-with-rotation'))
        issues.push('control-without-single-leg:'+block.id);
      if(stageOf(block)==='integrated'&&[block.exercises[0],block.exercises.at(-1)].some(ex=>ex.bodyPosition!=='standing'||ex.impact==='high'))
        issues.push('integrated-standing-bookends:'+block.id);
    }
    return [...new Set(issues)];
  }
  function stagedQuality(workout,sessionWide) {
    const issues=quality(workout),blocks=workout.main.blocks;
    if(!blocks.length||blocks.some(block=>!block.familyContext||block.familyContext.workoutFamilyId!==FAMILY))return issues;
    if(blocks.some(block=>block.familyContext.workoutFamilyVersion!==workout.workoutFamilyVersion))issues.push('context-version');
    const stages=blocks.map(stageOf);
    stages.forEach((stage,index)=>{if(!stage)issues.push('stage-identity:'+blocks[index].id);});
    const letters=stages.map(stage=>({preparation:'P',footwork:'F',control:'C',integrated:'I',reset:'R',finish:'X'})[stage]||'?').join('');
    if(!/^PF+C+I(RI)*X$/.test(letters))issues.push('stage-order');
    const used={},seen=new Set();
    blocks.forEach((block,index)=>{
      const stage=stages[index],ids=block.exercises.map(ex=>ex.id);
      if(stage==='control'&&!block.exercises.some(ex=>ex.sidedness==='per-side'&&ex.bodyPosition==='standing'))issues.push('control-without-single-leg:'+block.id);
      if(!['footwork','control','integrated'].includes(stage))return;
      const redundant=sessionWide?[...new Set(ids)].filter(id=>!seen.has(id)).length<Math.min(FRESH_DRILLS,new Set(ids).size)
        :used[stage]&&ids.every(id=>used[stage].has(id));
      if(redundant)issues.push('redundant-block:'+block.id);
      used[stage]=new Set([...(used[stage]||[]),...ids]);ids.forEach(id=>seen.add(id));
    });
    const last=blocks[blocks.length-1];
    if(stages[stages.length-1]==='finish'&&last.estimatedSeconds<FINISH_MINIMUM)issues.push('finish-too-short');
    return [...new Set(issues)];
  }
  // Training-purpose sections (#242) follow explicit stage identity, never the reused `control`
  // role: the gentle preparation reads as Warm-up and the stepping finish as Cool-down; footwork,
  // control, integrated practice and its active-recovery resets stay Main. No generic Ramp-up is
  // added: the progression itself ramps from preparation into technical practice.
  const stageSection=block=>block.familyContext&&block.familyContext.role==='control'
    ?/^athletic-preparation-\d+$/.test(block.id)?'warmup':/^athletic-finish-\d+$/.test(block.id)?'cooldown':'main':'main';
  // #403: v6 mixes purposes through one shared composer. All prescriptions still
  // resolve through the existing rounds/player contract and membership gate.
  const STYLES_V6=['movement-circuit','agility-balance','athletic-conditioning'];
  const balanceAnchorV6=ex=>ex.sidedness==='per-side'&&ex.bodyPosition==='standing'&&!['reverse-lunge-knee-drive','reverse-lunge-with-rotation'].includes(ex.id);
  function composeV6(options,request,attempt) {
    const {catalogue,duration,difficulty}=options,random=options.random||Math.random;
    let selectedStyle;
    const fail=(message,reason,details={})=>{const error=new F.FamilyContractError('family-not-feasible',message);Object.assign(error,{reason,...details,...(selectedStyle?{familyStyleId:selectedStyle}:{})});throw error;};
    const contexts={},pools={};
    for(const role of ['footwork','control','integrated','conditioning']) {
      const context={...request,role,difficulty};
      delete context.bodyFocus;delete context.familyStyleId;
      for(const field of ['excludedImpact','bodyPositions','movementRoom'])if(options[field]!==undefined)context[field]=options[field];
      // Landing work remains optional; v6 defaults to technically controlled standing practice.
      if(difficulty!=='hard')context.excludedImpact=[...new Set([...(context.excludedImpact||['high']),'high'])];
      contexts[role]=context;
      pools[role]=Object.values(catalogue).filter(ex=>G.generatedPhaseEligible(ex,'main',options.equipment||[],difficulty,context)
        &&G.protocolCompatible(ex,'rounds',context)&&ex.bodyPosition==='standing'&&ex.impact!=='high');
      if(pools[role].length<2)fail('Athletic Movement needs standing '+role+' options.','insufficient-eligible-movements',{role});
    }
    const previous=options.recentFamilySessions?.[FAMILY];
    const recent=previous&&previous.plannedOccurrences>0&&Array.isArray(previous.completedOccurrences)?previous:null;
    const previousStyle=recent&&recent.completedOccurrences.length===recent.plannedOccurrences?recent.familyStyleId:null;
    const excluded=attempt?.excludedStyleIds||[],styles=STYLES_V6.filter(id=>!excluded.includes(id));
    if(!styles.length)fail('No Athletic v6 style remains.','no-buildable-style');
    const weights=styles.map(id=>(id==='movement-circuit'?4:id==='agility-balance'?(options.athleticProgrammeContext==='tennis'?3:2):(options.athleticProgrammeContext==='tennis'?2:3))*(id===previousStyle?.5:1));
    let draw=random()*weights.reduce((a,b)=>a+b,0),style=styles.at(-1);
    for(let i=0;i<styles.length;i++){draw-=weights[i];if(draw<0){style=styles[i];break;}}
    selectedStyle=style;
    const used=new Map(),past=new Map();
    for(const item of recent?.completedOccurrences||[])past.set(item.exerciseId,(past.get(item.exerciseId)||0)+1);
    const rank=pool=>pool.map(ex=>({ex,score:random()+Math.min(3,past.get(ex.id)||0)*.18+(used.get(ex.id)||0)*1.5
      -(options.athleticProgrammeContext==='tennis'&&(ex.movementPlanes?.includes('frontal')||ex.sidedness==='per-side')?.25:0)}))
      .sort((a,b)=>a.score-b.score).map(x=>x.ex);
    const pick=(pool,list)=>rank(pool).find(ex=>!list.includes(ex)&&(!ex.repetitionClass||!list.some(other=>other.repetitionClass===ex.repetitionClass)))
      ||rank(pool).find(ex=>!list.includes(ex));
    const light=ids=>ids.map(id=>pools.control.find(ex=>ex.id===id)).filter(Boolean);
    const prep=light(PREPARATION),finish=light(['side-step-touches','knee-to-opposite-elbow','quarter-turn-pivot-steps']);
    if(prep.length<2||finish.length<2)fail('Athletic Movement needs gentle standing preparation and finish.','missing-essential-practice');
    let roles=style==='agility-balance'?['footwork','control','footwork','integrated','conditioning']
      :style==='athletic-conditioning'?['footwork','control','conditioning','integrated','conditioning']
      :['footwork','control','conditioning','integrated'];
    if(duration===10)roles=['footwork','control','integrated','conditioning'];
    if(duration>=30)roles.splice(roles.length-1,0,...(style==='agility-balance'?['control','footwork']:['footwork','integrated']));
    if(duration===45)roles.splice(roles.length-1,0,style==='agility-balance'?'integrated':'conditioning');
    const preparation=duration===10?60:duration<=20?90:120,ending=duration>=30?120:60;
    const available=duration*60+G.BLOCK_TRANSITION_SECONDS-preparation-ending;
    const purposeWeight=role=>role==='conditioning'?(style==='athletic-conditioning'?1.7:style==='agility-balance'?.65:1.2):role==='control'&&style==='agility-balance'?1.4:1;
    const totalWeight=roles.reduce((sum,role)=>sum+purposeWeight(role),0);
    const budgets=roles.map(role=>Math.floor(available*purposeWeight(role)/totalWeight));
    budgets[budgets.length-1]+=available-budgets.reduce((a,b)=>a+b,0);
    const build=builder({difficulty,style,contexts,fail,v6:true});
    build.drill('preparation','control',prep,preparation);
    const plans=[];
    roles.forEach((role,index)=>{
      const pool=pools[role],list=[];
      if(role==='footwork') {
        for(const plane of ['sagittal','frontal','transverse'])if(!list.some(ex=>ex.movementPlanes.includes(plane))) {
          const ex=pick(pool.filter(ex=>ex.movementPlanes.includes(plane)),list);if(ex)list.push(ex);
        }
      } else if(role==='control') {
        const anchor=pick(pool.filter(balanceAnchorV6),list);
        if(!anchor)fail('Athletic Movement needs standing single-leg balance.','missing-essential-practice');
        list.push(anchor);
      } else if(role==='conditioning') {
        // Light stepping supports recovery; it can never establish the Main anchor.
        const substantial=pool.filter(ex=>ex.cardio>=3),anchor=pick(substantial,list);
        if(!anchor)fail('Athletic Movement needs meaningful conditioning.','missing-conditioning');
        list.push(anchor);
        const partner=pick(substantial,list);if(partner)list.push(partner);
        const gentle=pick(pool.filter(ex=>ex.cardio<=2),list);
        if(gentle)list.push(gentle);
      }
      while(list.length<3) {const ex=pick(pool,list);if(!ex)break;list.push(ex);}
      // Ending conditioning with light rhythm provides recovery before later technique.
      // Standing, non-jumping integrated work avoids fatigue-heavy landing/floor changes.
      const valid=items=>items.length>=2
        &&(role!=='footwork'||['sagittal','frontal','transverse'].every(plane=>items.some(ex=>ex.movementPlanes.includes(plane))))
        &&(role!=='control'||items.some(balanceAnchorV6))
        &&(role!=='conditioning'||items.some(ex=>ex.cardio>=3)&&items.at(-1).cardio<=2);
      let chosen=list;
      if(!build.fits(role,role,chosen,budgets[index])) {
        // Try other valid combinations rather than weakening recovery or doses.
        const alternatives=rank(pool);let found;
        for(const a of alternatives)for(const b of alternatives) {
          if(found||a===b)continue;
          const candidates=[[a,b],...alternatives.filter(c=>c!==a&&c!==b).map(c=>[a,b,c])];
          found=candidates.find(items=>valid(items)&&build.fits(role,role,items,budgets[index]));
        }
        if(found)chosen=found;
      }
      const signature=role+':'+chosen.map(ex=>ex.id).sort().join(',');
      const duplicate=plans.find(plan=>plan.signature===signature);
      // A constrained pool gets one longer intentional practice block, not copies
      // with different titles/order. The combined budget includes its transition.
      if(duplicate)duplicate.budget+=budgets[index];
      else plans.push({role,list:chosen,budget:budgets[index],signature});
      chosen.forEach(ex=>used.set(ex.id,(used.get(ex.id)||0)+1));
    });
    plans.forEach(plan=>build.drill(plan.role,plan.role,plan.list,plan.budget));
    build.drill('finish','control',finish,ending);
    return {familyStyleId:style,blocks:build.blocks};
  }
  function qualityV6(workout) {
    const blocks=workout.main.blocks,issues=[];
    // Malformed edits must return a meaningful family rejection before role access.
    if(!blocks.length||blocks.some(block=>!block.familyContext||block.familyContext.workoutFamilyId!==FAMILY))return ['phase-structure'];
    const main=blocks.filter(b=>stageSection(b)==='main');
    if(blocks[0]?.id.split('-')[1]!=='preparation'||blocks.at(-1)?.id.split('-')[1]!=='finish')issues.push('preparation-finish');
    if(!STYLES_V6.includes(workout.familyStyleId))issues.push('style');
    const planes=new Set(main.filter(b=>b.familyContext.role==='footwork').flatMap(b=>b.exercises.flatMap(ex=>ex.movementPlanes)));
    if(!['sagittal','frontal','transverse'].every(p=>planes.has(p)))issues.push('footwork-planes');
    if(!main.some(b=>b.familyContext.role==='control'&&b.exercises.some(ex=>balanceAnchorV6(ex))))issues.push('single-leg-control');
    if(!main.some(b=>b.familyContext.role==='integrated'))issues.push('integrated-practice');
    // V6 owns the entire session in these inline blocks. Edits retain its exact
    // resolved clock and actual energetic Main practice, not just a family label.
    if(G.mainSeconds(blocks,workout.setupEquipment||[])!==workout.duration*60)issues.push('resolved-duration');
    if(!main.some(block=>block.familyContext.role==='conditioning'&&G.resolvedOccurrences(block)
      .some(item=>item.timed&&item.seconds>0&&item.exercise.cardio>=3)))issues.push('missing-conditioning-exposure');
    const signatures=new Set();
    for(const block of blocks) {
      const role=block.familyContext?.role,occurrences=G.resolvedOccurrences(block);
      if(block.familyContext?.workoutFamilyVersion!==6||block.protocol!=='rounds'||new Set(block.exercises.map(ex=>ex.id)).size<2)issues.push('block-contract:'+block.id);
      if(role==='conditioning'&&!block.exercises.some(ex=>ex.cardio>=3))issues.push('light-only-conditioning');
      if(role==='conditioning'&&block.exercises.at(-1).cardio>2)issues.push('conditioning-without-active-recovery');
      if(role==='control'&&stageSection(block)==='main'&&!block.exercises.some(balanceAnchorV6))issues.push('control-anchor');
      const signature=role+':'+block.exercises.map(ex=>ex.id).sort().join(',');
      if(stageSection(block)==='main'&&signatures.has(signature))issues.push('duplicated-combination');
      signatures.add(signature);
      for(const [index,item] of occurrences.entries()) {
        const ex=item.exercise,cap=role==='conditioning'?(workout.difficulty==='easy'?30:40):G.sideCount(ex)===2?22:workout.difficulty==='easy'?25:30;
        if(!item.timed||item.seconds<10||item.seconds>cap)issues.push('dose:'+ex.id);
        if(ex.bodyPosition!=='standing'||ex.impact==='high')issues.push('technical-fatigue:'+ex.id);
        const next=occurrences[index+1];
        if(next&&item.restAfter<Math.max(minimumRecovery(ex,next.exercise),role==='conditioning'?20:0))issues.push('recovery:'+block.id);
      }
    }
    return [...new Set(issues)];
  }
  // #445: directional practice, power or its foundations, then conditioning. This
  // version uses the shared rounds resolver, phase selectors and setup accounting.
  const SWING='kettlebell-swing', WOOD_CHOP='dumbbell-wood-chop';
  const WOOD_CHOP_PREPARATION=['standing-cross-body-reaches','standing-thoracic-rotation-with-reach'];
  const POWER_REST=75;
  const DIRECTIONAL_TRAVEL=['lateral-shuffle-and-stop','forward-back-acceleration-and-stop','step-out-and-brake',
    'crossover-step-and-recover','drop-step-and-recover','grapevine-cross-steps','lateral-shuffle'];
  const DIRECTIONAL_FEET=['lateral-line-steps','lateral-step-and-stick','forward-back-line-steps','quarter-turn-pivot-steps',
    'split-stance-step-switches','four-square-steps','in-in-out-out-steps','180-degree-step-turns'];
  const SINGLE_LEG=['single-leg-hip-hinge-reach','clock-step-balance','single-leg-balance-reach','lateral-lunge-to-balance',
    'transverse-lunge-to-balance','lateral-step-and-stick','tandem-step-and-hold'];
  const ROTATION=['reverse-lunge-with-rotation','quarter-turn-pivot-steps','transverse-lunge-to-balance','knee-to-opposite-elbow'];
  const FOUNDATIONS=['squat-to-alternating-knee-drive','reverse-lunge-knee-drive','lateral-lunge-to-balance','alternating-lateral-lunge',
    'low-impact-speed-skaters','cossack-squat','transverse-lunge-to-balance','reverse-lunge-with-rotation'];
  const RHYTHM=['low-impact-speed-skaters','boxer-step-and-punches','forward-back-aerobic-steps','fast-feet','side-step-knee-lift',
    'power-march','step-jacks','high-knee-power-steps','in-in-out-out-steps'];
  const RAMP=['four-square-steps','alternating-overhead-reach-side-shift','kettlebell-deadlift'];

  function directionalContext(constraints, difficulty, role) {
    const {excludedImpact, bodyPositions, movementRoom, excludedExerciseIds, technicalPowerConfirmed}=constraints;
    return {workoutFamilyId:FAMILY,workoutFamilyVersion:7,role,difficulty,
      excludedImpact:[...new Set([...(excludedImpact||[]),'high'])],movementRoom:movementRoom===true,technicalPowerConfirmed:technicalPowerConfirmed===true,
      ...(bodyPositions===undefined?{}:{bodyPositions}),...(excludedExerciseIds===undefined?{}:{excludedExerciseIds})};
  }
  const directionalStage=block=>block.id==='directional-swing-rehearsal'?'rampup':'main';
  function directionalRest(a,b,role) {
    if(role==='power')return POWER_REST;
    if(role==='conditioning')return 20;
    if(G.sideCount(a)===2||G.sideCount(b)===2||a.impact==='medium'||b.impact==='medium')return 18;
    return 12;
  }
  function directionalBlock(id, role, list, rounds, context, valueFor) {
    const sequence=Array.from({length:rounds},()=>list).flat();
    return {id:'directional-'+id,protocol:'rounds',intent:role==='conditioning'?'conditioning':'accessory',familyContext:context,
      exercises:JSON.parse(JSON.stringify(list)),prescription:{rounds,exerciseRestSeconds:0,roundRestSeconds:0},
      occurrenceTargets:sequence.map(ex=>({plannedPrescription:{type:role==='power'?'reps':G.sideCount(ex)===2?'unilateral-timed':'timed',value:valueFor(ex)}})),
      occurrenceRecoverySeconds:sequence.slice(1).map((ex,i)=>directionalRest(sequence[i],ex,role))};
  }

  function directionalPhases({catalogue, equipment:owned=[], random, duration, difficulty}, main, loaded, rotation) {
    const eligible=Object.fromEntries(Object.entries(catalogue).filter(([,ex])=>ex.bodyPosition==='standing'
      && !ex.equipment.length && !ex.setupProfile && ex.impact==='low'));
    const warmupTarget=duration<=10?65:duration<=20?100:duration===30?145:170;
    const warmupPool=rotation?Object.fromEntries(Object.entries(eligible).filter(([id])=>!WOOD_CHOP_PREPARATION.includes(id))):eligible;
    const warmup=G.selectWarmup(warmupPool,warmupTarget-(rotation?.warmupEstimatedSeconds||0),owned,main,random,
      {focus:'balanced',mainDemandExercises:main});
    if(rotation) {
      // Reserve an unloaded rehearsal in the warm-up, then fit all its work
      // together so both the rehearsal and the dynamic preparation keep their bounds.
      const movements=warmup.exercises.map(ex=>eligible[ex.id]).concat(rotation).sort((a,b)=>a.prepIntensity-b.prepIntensity);
      Object.assign(warmup,G.fitTimedDurations(movements,warmupTarget,warmup.restSeconds,'warmup'));
    }
    const rampup=G.selectRampup(Object.fromEntries(RAMP.slice(0,2).filter(id=>eligible[id]).map(id=>[id,eligible[id]])),
      duration<=15?30:50,owned,main,warmup.exercises,'balanced',random,difficulty);
    const deadlift=catalogue['kettlebell-deadlift'];
    if(loaded) {
      const rehearsal=G.phaseExercise(deadlift,'rampup');
      rampup.estimatedSeconds+=rehearsal.estimatedSeconds+(rampup.exercises.length?rampup.restSeconds:0);
      rampup.exercises.push(rehearsal);
    }
    const cooldownPool=Object.fromEntries(Object.entries(eligible).filter(([,ex])=>
      ex.stretchTargets?.some(target=>['calves','hamstrings','adductors','hip-flexors','glutes','quadriceps','trunk'].includes(target))));
    const cooldown=G.buildCooldown(cooldownPool,duration<=10?65:duration<=20?100:duration===30?165:185,owned,random);
    for(const part of [warmup,rampup,cooldown])if(part.exercises.length)part.estimatedSeconds+=G.BLOCK_TRANSITION_SECONDS;
    return {warmup,rampup,cooldown};
  }

  function composeV7(options, request, attempt) {
    const {catalogue,difficulty,duration,equipment:owned=[],random=Math.random,history=[]}=options;
    const fail=(message,reason,familyStyleId)=>{
      const error=new F.FamilyContractError('family-not-feasible',message);
      Object.assign(error,{reason,familyStyleId});throw error;
    };
    const context=role=>directionalContext(options,difficulty,role);
    const eligible=(role,ex)=>ex?.bodyPosition==='standing'&&G.generatedPhaseEligible(ex,'main',owned,difficulty,context(role))
      &&G.protocolCompatible(ex,'rounds',context(role));
    const picks=(role,ids)=>ids.map(id=>catalogue[id]).filter(ex=>eligible(role,ex))
      .map(ex=>({ex,rank:random(),recent:G.recentUsePenalty(ex,history,catalogue)}))
      .sort((a,b)=>a.recent-b.recent||a.rank-b.rank).map(item=>item.ex);
    const swing=catalogue[SWING],deadlift=catalogue['kettlebell-deadlift'];
    const loaded=eligible('power',swing)&&G.generatedPhaseEligible(deadlift,'rampup',owned,difficulty)
      &&!context('power').excludedImpact.includes(deadlift.impact)&&!attempt.excludedStyleIds.includes('loaded-power');
    const style=loaded?'loaded-power':'directional-foundations';
    if(attempt.excludedStyleIds.includes(style))fail('Directional power has no remaining suitable variant.','no-buildable-style');
    const used=new Set(), plans=[];
    const grab=(pool,list,amount)=>{for(const ex of pool)if(list.length<amount&&!list.includes(ex))list.push(ex);};
    const fresh=pool=>[...pool.filter(ex=>!used.has(ex.id)),...pool.filter(ex=>used.has(ex.id))];
    function add(id,role,exercises,min=1,max=5) {
      plans.push({id,role,exercises,min,max});exercises.forEach(ex=>used.add(ex.id));
    }
    const travel=picks('footwork',DIRECTIONAL_TRAVEL), feet=picks('footwork',DIRECTIONAL_FEET);
    const footwork=[];
    grab(travel.filter(ex=>DIRECTIONAL_TRAVEL.slice(0,3).includes(ex.id)),footwork,1);
    grab(travel,footwork,duration>=20?2:1);
    for(const plane of ['frontal','sagittal'])if(!footwork.some(ex=>ex.movementPlanes.includes(plane)))
      grab(feet.filter(ex=>ex.movementPlanes.includes(plane)),footwork,footwork.length+1);
    grab(feet,footwork,duration<=15?2:3);
    if(footwork.length<2)fail('Directional practice needs eligible forward/back and lateral footwork.','missing-directional-footwork');
    if(loaded)add('swing-rehearsal','power',[swing],1,1);
    add('footwork','footwork',footwork,duration>=20?2:1);
    if(loaded)add('power','power',[swing],duration>=20?3:2,duration>=20?3:2);

    const integrated=fresh(picks('integrated',FOUNDATIONS)), wood=catalogue[WOOD_CHOP];
    const rotation=fresh(picks('control',ROTATION)), balance=fresh(picks('control',SINGLE_LEG));
    if(!integrated.length||!balance.length)fail('These settings leave insufficient integrated movement and single-leg control.','missing-integrated-practice');
    const foundational=[];
    const woodRehearsal=eligible('integrated',wood) ? WOOD_CHOP_PREPARATION.map(id=>catalogue[id])
      .find(ex=>G.generatedPhaseEligible(ex,'warmup',owned,difficulty)) : null;
    if(woodRehearsal)foundational.push(wood);
    grab(integrated,foundational,duration<=15?2:3);
    add('integrated','integrated',foundational,duration>=20?2:1);
    const control=[];
    grab(fresh(balance),control,1);
    grab(fresh(rotation),control,2);
    grab(fresh(balance),control,duration>=30?3:2);
    add('control','control',control);

    // Longer sessions add distinct directional or integrated practice when the eligible pool can support it.
    if(duration>=30) {
      const follow=fresh([...travel,...feet]).filter(ex=>!used.has(ex.id));
      const count=duration>=45?3:2;
      if(follow.length>=count)add('recovery-steps','footwork',follow.slice(0,count));
      const extension=fresh(integrated).filter(ex=>!used.has(ex.id));
      if(duration>=45&&extension.length>=2)add('integrated-practice','integrated',extension.slice(0,3));
    }
    const rhythm=fresh(picks('conditioning',RHYTHM)), energetic=rhythm.find(ex=>ex.cardio>=3);
    if(energetic&&rhythm.length>=2&&duration>=15) {
      const repeated=[energetic];
      grab(rhythm,repeated,duration>=30?3:2);
      add('repeated-effort','conditioning',repeated,1,4);
    }

    const sections=directionalPhases({...options,equipment:owned,random},plans.flatMap(plan=>plan.exercises),loaded,woodRehearsal);
    if(Object.values(sections).some(part=>!part.exercises.length))fail('Directional power needs enough eligible movements for preparation and a gentle finish.','preparation-not-feasible',style);
    if(sections.warmup.diagnostics?.includes('warmup:knee-mobility-unavailable'))
      fail('Today’s exclusions leave no eligible knee-mobility exercise for the warm-up.','preparation-not-feasible');
    const limit=duration*60-Object.values(sections).reduce((total,part)=>total+part.estimatedSeconds,0);
    const configurations=plans.map(plan=>{
      const bounds=plan.exercises.map(ex=>{
        const membership=F.getMembership(context(plan.role),ex.id);
        if(plan.role==='power') {
          const value=plan.id==='swing-rehearsal'?4:difficulty==='hard'?10:8;
          return {target:value,max:value,step:0};
        }
        const {minValue,maxValue}=membership.prescriptions.find(target=>target.type.includes('timed'));
        const sided=G.sideCount(ex)===2;
        const preferred=ex.id===WOOD_CHOP?30:plan.role==='conditioning'?(difficulty==='easy'?25:35):sided?15:difficulty==='easy'?18:22;
        const cap=ex.id===WOOD_CHOP?40:plan.role==='conditioning'?(difficulty==='easy'?30:40):sided?25:30;
        return {target:Math.max(minValue,Math.min(preferred,maxValue)),max:Math.min(maxValue,cap),step:G.sideCount(ex)};
      });
      return {...plan,bounds,rounds:plan.min};
    });
    const make=plan=>directionalBlock(plan.id,plan.role,plan.exercises,plan.rounds,context(plan.role),
      ex=>plan.bounds[plan.exercises.indexOf(ex)].target);
    const seconds=plan=>G.estimateBlockDuration(make(plan),owned);
    let total=configurations.reduce((sum,plan)=>sum+seconds(plan),G.BLOCK_TRANSITION_SECONDS*(plans.length-1));
    if(total>limit)fail('These directional exercises and their recovery do not fit the time available.','directional-time-not-feasible',style);
    // Build exposure evenly before lengthening individual efforts; leave unused seconds
    // when the next appropriate increment would exceed the session budget.
    for(let round=2;round<=5;round++) {
      for(const plan of configurations.filter(item=>item.rounds<round&&item.max>=round)) {
        const increment=seconds({...plan,rounds:plan.rounds+1})-seconds(plan);
        if(total+increment<=limit){plan.rounds++;total+=increment;}
      }
    }
    let grew=true;
    while(grew&&total<limit) {
      grew=false;
      for(const plan of configurations)for(const bound of plan.bounds) {
        const increment=bound.step*plan.rounds;
        if(increment&&bound.target<bound.max&&total+increment<=limit){bound.target++;total+=increment;grew=true;}
      }
    }
    return {familyStyleId:style,sections,blocks:configurations.map(make)};
  }

  function qualityV7(workout,{catalogue}) {
    const issues=[],blocks=workout.main.blocks,constraints=workout.familyConstraints||{};
    const main=blocks.filter(block=>directionalStage(block)==='main');
    const rehearsal=blocks.filter(block=>directionalStage(block)==='rampup');
    const loaded=workout.familyStyleId==='loaded-power';
    const all=(role)=>main.filter(block=>block.familyContext?.role===role).flatMap(G.resolvedOccurrences);
    const power=all('power'),feet=all('footwork'),control=all('control'),integrated=all('integrated');
    const direction=new Set(feet.flatMap(item=>item.exercise.movementPlanes));
    if(new Set(feet.map(item=>item.exercise.id)).size<2||!direction.has('sagittal')||!direction.has('frontal'))issues.push('directional-footwork');
    if(!control.some(item=>SINGLE_LEG.includes(item.exercise.id)))issues.push('single-leg-control');
    if(!integrated.some(item=>FOUNDATIONS.includes(item.exercise.id)))issues.push('integrated-foundations');
    if(![...control,...integrated,...feet].some(item=>item.exercise.movementPlanes.includes('transverse')))issues.push('rotational-practice');
    const conditioning=all('conditioning');
    if(conditioning.length&&!conditioning.some(item=>item.exercise.cardio>=3))issues.push('repeated-effort');
    const powerIndex=main.findIndex(block=>block.familyContext?.role==='power');
    if(loaded) {
      const reps=power.map(item=>item.plannedPrescription?.value);
      if(constraints.technicalPowerConfirmed!==true||main.filter(block=>block.familyContext?.role==='power').length!==1
        ||power.length!==(workout.duration>=20?3:2)
        ||power.some((item,index)=>item.exercise.id!==SWING||item.timed||reps[index]<8)
        ||main.slice(0,powerIndex).some(block=>block.familyContext?.role!=='footwork'))issues.push('loaded-power-dose');
      const practice=rehearsal.length===1&&rehearsal[0]===blocks[0]?G.resolvedOccurrences(rehearsal[0]):[];
      const ready=practice.length===1&&practice[0].exercise.id===SWING&&!practice[0].timed&&practice[0].plannedPrescription?.value===4;
      if(!ready||workout.rampup.exercises.at(-1)?.id!=='kettlebell-deadlift')issues.push('swing-preparation');
    } else if(power.length||rehearsal.length)issues.push('foundations-has-ballistic-work');
    if(integrated.some(item=>item.exercise.id===WOOD_CHOP)
      &&!workout.warmup.exercises.some(ex=>WOOD_CHOP_PREPARATION.includes(ex.id)))issues.push('wood-chop-preparation');
    const used=new Set();
    for(const block of blocks) {
      const role=block.familyContext?.role,expected=directionalContext(constraints,workout.difficulty,role);
      if(Object.keys(expected).some(key=>JSON.stringify(block.familyContext?.[key])!==JSON.stringify(expected[key]))
        ||Object.keys(block.familyContext||{}).some(key=>!(key in expected))||block.protocol!=='rounds'
        ||!['power','footwork','control','integrated','conditioning'].includes(role)
        ||!block.occurrenceRecoverySeconds||!block.occurrenceTargets)issues.push('block-context:'+block.id);
      const signature=role+':'+block.exercises.map(ex=>ex.id).sort().join(',');
      if(directionalStage(block)==='main'&&used.has(signature))issues.push('duplicated-combination');
      if(directionalStage(block)==='main')used.add(signature);
      const occurrences=G.resolvedOccurrences(block);
      for(const [index,item] of occurrences.entries()){
        const ex=item.exercise,next=occurrences[index+1];
        if(ex.bodyPosition!=='standing'||ex.impact==='high'||role!=='power'&&!item.timed)issues.push('technical-work:'+ex.id);
        if(next&&item.restAfter<directionalRest(ex,next.exercise,role))issues.push('recovery:'+block.id);
      }
    }
    for(const key of ['warmup','rampup','cooldown']) {
      const part=workout[key],exercises=part.exercises;
      if(!exercises.length||exercises.some(ex=>catalogue[ex.id]?.impact!=='low'||ex.bodyPosition!=='standing'
        ||ex.setupProfile||key==='rampup'&&!RAMP.includes(ex.id)||key==='cooldown'&&!catalogue[ex.id]?.stretchTargets?.length))
        issues.push('phase:'+key);
      if(key!=='cooldown')for(const exercise of exercises) {
        if(!G.validTimedPreparationDose(exercise,catalogue[exercise.id],key))issues.push('phase-dose:'+key+':'+exercise.id);
      }
      const seconds=exercises.reduce((sum,ex)=>sum+(ex.prescription.type.includes('timed')
        ?ex.prescription.value*G.sideCount(ex):G.phaseExercise(catalogue[ex.id],key).estimatedSeconds),0);
      if(part.estimatedSeconds!==seconds+part.restSeconds*Math.max(0,exercises.length-1)+G.BLOCK_TRANSITION_SECONDS)
        issues.push('phase-timing:'+key);
    }
    issues.push(...G.validatePreparation(workout.warmup,workout.rampup,main.flatMap(block=>block.exercises)));
    return [...new Set(issues)];
  }

  G.registerFamilyComposer(FAMILY,1,composeV1,quality,stageSection);
  G.registerFamilyComposer(FAMILY,2,composeV2,qualityV2,stageSection);
  G.registerFamilyComposer(FAMILY,3,composeV3,qualityV3,stageSection);
  G.registerFamilyComposer(FAMILY,4,composeV4,qualityV4,stageSection);
  G.registerFamilyComposer(FAMILY,5,composeV5,qualityV5,stageSection);
  G.registerFamilyComposer(FAMILY,6,composeV6,qualityV6,stageSection);
  G.registerFamilyComposer(FAMILY,7,composeV7,qualityV7,directionalStage);
})(typeof window==='undefined'?globalThis:window);
