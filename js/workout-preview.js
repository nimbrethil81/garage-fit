(function (root) {
  // Presentation only. Headings/rows return detached DOM nodes; indexes are zero-based.
  // Row copy (name, prescription, instruction, cue, optional targetLabel) is plain text.
  // Callers resolve canonical instructions, opt into guidance with stable exercise IDs,
  // and supply controls as already-wired DOM nodes
  // (e.g. Swap, Edit, Substitute, or none). No workout/state/storage access or mutations.
  function text(tag, className, value) {
    const node=root.document.createElement(tag);
    node.className=className; node.textContent=value;
    return node;
  }

  function alternateFormatMessage(workout) {
    return workout.workoutFamilyId && !workout.familyReplan?.replanned && workout.familyDiagnostics?.length
      ? 'We chose a different workout format to fit your settings.' : '';
  }

  function sectionHeading(title) {
    return text('h2','preview-section-title',title);
  }

  // `section` names a specialist family's Warm-up/Cool-down block (#242): its parts are numbered
  // within that section, and Main blocks keep their own Block numbering.
  function blockHeading({index, total, prescription, section}) {
    const row=root.document.createElement('li'); row.className='preview-block-heading';
    const own=section==='warmup'||section==='cooldown';
    const heading=text('h3','preview-exercise',own?(total>1?'Part '+(index+1)+' of '+total:'Guided sequence'):'Block '+(index+1)+' of '+total);
    heading.appendChild(text('span','preview-prescription',prescription));
    row.append(text('span','preview-index',(own?section==='warmup'?'W':'C':'B')+(index+1)),heading);
    return row;
  }
  // A section's whole-minute estimate; a non-empty section never reads as 0 min.
  function sectionDurationLabel(seconds) {
    return (seconds>0?Math.max(1,Math.round(seconds/60)):0)+' min';
  }

  function setupTransitionRow(change,phaseLabel) {
    const row=text('li','preview-setup-transition','');
    row.append(text('span','preview-index','↔'),text('div','preview-exercise',(phaseLabel?phaseLabel+' · ':'')+change.instruction));
    row.children[1].append(text('span','preview-prescription',change.seconds+' sec for setup · Pause if you need longer'));
    return row;
  }
  function appendSetupTransitions(list,workout,location) {
    (workout.setupTransitions||[]).filter(change=>change.section===location.section
      &&change.exerciseIndex===location.exerciseIndex&&(location.section!=='main'||change.blockIndex===location.blockIndex))
      .forEach(change=>list.appendChild(setupTransitionRow(change)));
  }

  function guidanceSections(exerciseId) {
    const guidance=root.GarageFitData?.exerciseGuidance?.(exerciseId);
    if (!guidance) return null;
    const section=text('div','exercise-guidance','');
    for (const [key,label] of [['setup','Setup'],['movement','Movement'],['technique','Technique'],['beforeYouTry','Before you try']]) {
      if (guidance[key]) section.append(text('h3','',label),text('p','',guidance[key]));
    }
    return section;
  }

  function appendIllustration(details, exerciseId) {
    const source=root.GarageFitData?.exerciseIllustration(exerciseId);
    if (!source) return;
    const region=text('div','preview-illustration',''), image=root.document.createElement('img');
    region.setAttribute('style','--illustration-ratio:'+root.GarageFitData.exerciseIllustrationRatio(exerciseId));
    image.setAttribute('alt',''); image.setAttribute('aria-hidden','true');
    image.style.visibility='hidden';
    // Per-occurrence ownership: a failed/removed image cannot revive its region.
    let current=image;
    image.onload=()=>{if(current===image && region.children[0]===image)image.style.visibility='visible';};
    image.onerror=()=>{if(current!==image)return;current=null;region.classList.add('hidden');region.replaceChildren();};
    region.appendChild(image);
    details.appendChild(region);
    details.ontoggle=()=>{
      if (!details.open) return;
      details.ontoggle=null;
      image.setAttribute('src',source);
    };
  }

  function instructionDisclosure(instruction, exerciseId) {
    if (!instruction) return null;
    const details=root.document.createElement('details'); details.className='exercise-instruction';
    details.append(text('summary','','How to do it'),text('p','',instruction));
    // Only opted-in callers gain visual/deeper guidance; other consumers keep their output.
    if (exerciseId) {
      appendIllustration(details,exerciseId);
      const guidance=guidanceSections(exerciseId);
      if (guidance) {
        const more=text('details','exercise-more-guidance','');
        more.append(text('summary','','More guidance'),guidance); details.appendChild(more);
      }
    }
    return details;
  }

  // `marker` replaces the numbered index, e.g. A/B for the two exercises of a superset.
  function exerciseRow({index, marker, name, prescription, instruction, exerciseId, cue, targetLabel, controls=[]}) {
    const row=root.document.createElement('li'), copy=text('div','preview-exercise',name);
    copy.appendChild(text('span','preview-prescription',prescription));
    if (targetLabel) copy.appendChild(text('span','preview-prescription preview-target-label',targetLabel));
    if (cue) copy.appendChild(text('span','review-note',cue));
    const disclosure=instructionDisclosure(instruction,exerciseId);
    if (disclosure) copy.appendChild(disclosure);
    row.append(text('span','preview-index',marker||String(index+1).padStart(2,'0')),copy);
    if (controls.length) {
      const actions=root.document.createElement('div'); actions.className='preview-controls';
      actions.append(...controls); row.appendChild(actions);
    }
    return row;
  }

  // Pure formatting of the existing exercise/block contracts. Callers can instead
  // supply their own row prescription text (e.g. a Coach sets/rep-range target).
  function formatPrescription(exercise) {
    const p=exercise.prescription, unit=p.type.includes('timed')?' sec':' reps';
    const each=(exercise.sidedness==='per-side'||p.type.includes('unilateral'))?' each side':'';
    return p.value+unit+each+(exercise.load?' · '+exercise.load:'');
  }

  // `paired_sets` is presented as a superset: A then B, a short changeover, and the recovery
  // after each completed pair (never after the last pair, matching resolveBlockSteps).
  function supersetMarker(block, exerciseIndex) {
    return block.protocol==='paired_sets' ? 'AB'.charAt(exerciseIndex) || null : null;
  }

  function protocolLabel(block,workout) {
    if(workout?.workoutFamilyId==='full-body-challenges'&&workout.workoutFamilyVersion===2) {
      const p=block.prescription;
      if(block.protocol==='rounds')return 'Rounds challenge · '+p.rounds+' rounds · Complete each exercise in order · '+p.exerciseRestSeconds+' sec between exercises · '+p.roundRestSeconds+' sec between rounds';
      if(block.protocol==='ladder')return 'Ladder · '+p.repSteps.join(' → ')+' reps of each exercise · '+p.exerciseRestSeconds+' sec between exercises · '+p.stepRestSeconds+' sec between steps';
      if(block.protocol==='amrap')return 'AMRAP · '+p.capSeconds/60+' min cap · Repeat quality rounds in order; recover as needed · Rounds and reps are not scored';
    }
    if(block.occurrenceRecoverySeconds){
      const steps=root.GarageFitGenerator.resolveBlockSteps(block),work=steps.filter(step=>step.kind==='exercise');
      const recovery=steps.filter(step=>step.kind!=='exercise').map(step=>step.seconds);
      if(recovery.length<work.length-1)recovery.push(0);
      const min=Math.min(...recovery),max=Math.max(...recovery),p=block.prescription;
      const title=block.protocol==='timed_intervals'?'Timed intervals · '+p.cycles+' cycles':block.protocol==='paired_sets'
        ?'Superset · '+p.sets+' sets · A then B':(block.familyContext?.workoutFamilyId==='athletic-movement'?'Movement drill · ':block.exercises?.length===1?'Exercise sets · ':'Mini-circuit · ')+p.rounds+(p.rounds===1?' round':' rounds');
      return title+(recovery.length?' · Recovery '+min+(min===max?'':'–'+max)+' sec between movements/rounds':' · No recovery between movements');
    }
    if(block.protocol==='amrap'){
      const minutes=block.prescription.capSeconds/60;
      return 'AMRAP · '+minutes+' min cap · '+block.exercises.length+' exercises in order, repeated · Steady, comfortable pace; recover as needed';
    }
    if(block.protocol==='density'){
      const p=block.prescription;
      return 'Density · '+p.repeats+' fixed rounds · '+p.timeCapSeconds+' sec cap · '+p.exerciseRestSeconds+' sec between exercises · '+p.roundRestSeconds+' sec between rounds · Finish the target, then stop; no racing';
    }
    if(block.protocol==='complex'){
      const p=block.prescription;
      return ['Complex · '+p.sequences+' sequences · '+block.exercises.length+' movements in order on one setup',
        p.changeoverSeconds ? p.changeoverSeconds+' sec changeover' : 'no changeover',p.sequenceRestSeconds+' sec rest between sequences'].join(' · ');
    }
    if(block.protocol==='pyramid')return (root.GarageFitGenerator.pyramidKind(block.prescription.steps)==='reverse'?'Reverse pyramid':'Pyramid')+' · '+block.prescription.steps.map(step=>step.reps).join(' → ')+' reps · '+block.prescription.stepRestSeconds+' sec rest between steps'+(block.prescription.steps.some(step=>step.relativeLoad)?' · Planned resistance; adjust stance only if comfortable':' · Keep one comfortable load');
    if(block.protocol==='ladder')return 'Ladder · '+block.prescription.repSteps.join(' → ')+' reps · '+block.prescription.stepRestSeconds+' sec rest between steps';
    if(block.protocol==='emom')return 'EMOM · '+block.prescription.minutes+(block.prescription.minutes===1?' minute':' minutes')+' · One exercise each minute · Rest after the target';
    if (block.protocol==='paired_sets') {
      const p=block.prescription, sets=p.sets;
      return ['Superset · '+sets+(sets===1?' set':' sets')+' · A then B'+(p.betweenExercisesSeconds ? '' : ', no changeover'),
        p.betweenExercisesSeconds ? p.betweenExercisesSeconds+' sec changeover' : null,
        sets>1 && p.betweenSetsSeconds ? p.betweenSetsSeconds+' sec rest after each pair' : null].filter(Boolean).join(' · ');
    }
    if (block.protocol==='timed_intervals') return 'Timed intervals · '+block.prescription.workSeconds+' sec work / '+block.prescription.transitionSeconds+' sec change · '+block.prescription.cycles+' cycles';
    const rounds=block.prescription.rounds;
    return (block.exercises?.length===1?'Exercise sets · ':'Mini-circuit · ')+rounds+(rounds===1?' round':' rounds');
  }

  function emomTargetLabel(block,exerciseIndex){
    const target=block.prescription.targets[exerciseIndex];
    return target.value+(target.type==='timed'?' sec':' reps');
  }

  function occurrenceTargetLabel(block,exerciseIndex){
    if(!block.occurrenceTargets&&!['ladder','pyramid','complex','density','amrap'].includes(block.protocol))return null;
    const exercise=block.exercises[exerciseIndex];
    // A complex repeats one target per movement in every sequence; show it once.
    const steps=root.GarageFitGenerator.resolveBlockSteps(block).filter(step=>step.kind==='exercise'&&step.exerciseIndex===exerciseIndex);
    return (['complex','density'].includes(block.protocol)?steps.slice(0,1):steps).map(step=>{
      const p=step.plannedPrescription||(step.timed?{type:'timed',value:step.seconds}:exercise.prescription),load=step.plannedLoad;
      return formatPrescription({...exercise,prescription:p,load:null})+(load&&load.relativeLoad?' · Planned '+load.relativeLoad+' resistance':load?' · '+load.suggestedLoad+' '+load.loadUnit+(load.loadInterpretation==='per-item'?' each':' total'):exercise.load?' · '+exercise.load:'');
    }).join(' → ');
  }

  // #449 DEC2: the contextual Before you start notice for a preview's resolved exercises. Fills the
  // caller's own (role="status") element in place and hides it when no reviewed setup applies;
  // focus never moves. Returns the sentences shown.
  function setupNotice(element, exercises) {
    const tasks=root.GarageFitEquipmentCues?.householdSetup ? root.GarageFitEquipmentCues.householdSetup(exercises) : [];
    const nodes=tasks.length?[text('strong','workout-setup-heading','Before you start'),text('span','workout-setup-detail',tasks.join(' '))]:[];
    // Replace, never accumulate, the previous plan's setup (textContent clears it where replaceChildren is unavailable).
    if(typeof element.replaceChildren==='function')element.replaceChildren(...nodes);
    else{element.textContent='';if(nodes.length)element.append(...nodes);}
    element.classList.toggle('hidden',!tasks.length);
    return tasks;
  }
  // The exercises a played timeline actually resolves to, in order.
  const timelineExercises=timeline=>(timeline||[]).filter(phase=>phase.kind==='exercise'&&phase.exercise).map(phase=>phase.exercise);

  root.GarageFitWorkoutPreview={setupNotice,timelineExercises,guidanceSections,sectionHeading,blockHeading,sectionDurationLabel,alternateFormatMessage,setupTransitionRow,appendSetupTransitions,exerciseRow,instructionDisclosure,formatPrescription,protocolLabel,supersetMarker,emomTargetLabel,occurrenceTargetLabel};
})(typeof window==='undefined' ? globalThis : window);
