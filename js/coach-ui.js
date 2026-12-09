(function (root) {
  const clone = value => JSON.parse(JSON.stringify(value));
  const Model = () => root.GarageFitCoachModel;
  const localDay = now => {
    const date = new Date(now);
    return [String(date.getFullYear()).padStart(4,'0'), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
  };
  // Monday 00:00 through the next Monday in the browser's local calendar.
  // Calendar setters (not 7*24 hours) keep the boundaries correct across DST.
  const displayObjective = definition => definition.type==='general-fitness' ? 'Build balanced everyday fitness' : definition.objective;
  function localWeek(now) {
    const start=new Date(now); start.setHours(0,0,0,0);
    start.setDate(start.getDate()-(start.getDay()+6)%7);
    const end=new Date(start); end.setDate(end.getDate()+7);
    return {start,end};
  }
  // Saved Coach results credited to this programme that ended in the current local
  // week. The applied ledger excludes saved-but-uncredited evidence; retained
  // summaries preserve a previous non-meaningful credit decision.
  function creditedThisWeek({state,results,catalogue,now,week}) {
    const {start,end}=week || localWeek(now), summaries=new Map((state.recentSessionSummaries || []).map(item=>[item.sessionResultId,item]));
    const applied=new Set([...(state.currentTargets.reconciliation?.appliedSessionResultIds || []),state.lastAppliedSessionResultId,...summaries.keys()]);
    const candidates=[...new Map(results.filter(result=>result.source==='coach' && result.programmeInstanceId===state.programmeInstanceId
      && applied.has(result.sessionResultId) && ['completed','partial'].includes(result.finalStatus)
      // Credit belongs to the local week in which the performed session ended.
      && Date.parse(result.endedAt)>=start.getTime() && Date.parse(result.endedAt)<end.getTime()
      && Date.parse(result.endedAt)<=Date.parse(now)).map(result=>[result.sessionResultId,result])).values()]
      .filter(result=>summaries.get(result.sessionResultId)?.meaningful!==false);
    return {candidates,history:root.GarageFitTrainingHistory.createHistory(candidates,catalogue),start,end};
  }
  function tennisWeeklyProgress({definition,state,results,catalogue,now}) {
    const {candidates,history,start,end}=creditedThisWeek({state,results,catalogue,now});
    // Reuse the pinned Tennis policy's performed-dose interpretation, including unknown/zero work.
    const credited=candidates.filter(result=>root.GarageFitCoachTennisPolicy.interpretDose({definition,state,result,history,
        evidence:history.sessionEvidence(result.sessionResultId)}).meaningful);
    const count=credited.length;
    const target=state.currentTargets.programmeSettings.weeklyCoachFrequency;
    // Labels come from the result's recorded role id and the pinned definition, never the current rotation.
    const labels=new Map(Object.values(definition.sessionRoles || {}).flat().map(role=>[role.id,role.label]));
    const roles=credited.slice().sort((a,b)=>Date.parse(a.endedAt)-Date.parse(b.endedAt)).map(result=>({
      endedAt:result.endedAt,sessionResultId:result.sessionResultId,roleId:result.sessionRole || null,
      label:labels.get(result.sessionRole) || 'Workout type unavailable',partial:result.finalStatus==='partial'}));
    return {count,target,filled:Math.min(count,target),roles,start:start.toISOString(),end:end.toISOString()};
  }
  // Short plain-English purpose per Tennis role id (presentation copy only).
  const ROLE_PURPOSES={'full-body':'Trains the whole body for tennis in one session.',
    'strength-stability':'Builds strength and stability for your legs, upper body and trunk.',
    'movement-conditioning':'Builds court movement, power and conditioning.',
    'strength':'Builds strength in your legs, upper body and trunk.',
    'movement-power':'Builds court movement and power.',
    'conditioning-resilience':'Builds conditioning and resilience.'};
  function generalFitnessReason({plan, workout, defaultDuration}) {
    const {priorities} = plan.rationale, prescription = plan.prescription;
    const chosen = workout?.workoutFamilyId || prescription.workoutFamilyPlan.candidates[0].workoutFamilyId;
    const family = priorities.families.find(item => item.workoutFamilyId === chosen);
    const effect = priorities.effects.find(item => item.effect === family.primaryEffect);
    const focus = effect.effect === 'challenge' ? 'whole-body training' : effect.label;
    const reasons = [];
    if (workout?.familyReplan?.replanned) {
      reasons.push('This workout still gives you time to work on '+focus+'.');
    } else {
      const reason = root.GarageFitCoachGeneralFitnessPolicy.primaryFamilyReason(family, priorities);
      if (reason === 'resistance') reasons.push('Today makes room for resistance training in your weekly plan.');
      else if (reason === 'balance') reasons.push(effect.confidence === 'unknown'
        ? 'Today’s workout gives extra attention to '+focus+' as part of a balanced plan.'
        : 'Your recent workouts and your training plan suggest giving '+focus+' extra attention today.');
      else reasons.push('Today adds variety with a focus on '+focus+'.');
      if (priorities.recovery.preferLowerDemand && !family.recoveryPenalty) {
        const causes = priorities.recovery.reasons;
        reasons.push(causes.includes('reported-hard-activity')
          ? 'A less demanding workout gives you time to recover after the hard activity you reported.'
          : 'A less demanding workout gives you time to recover after recent demanding training.');
      }
    }
    if (prescription.difficulty === 'easy') reasons.push('The workout is set to Easy.');
    if (prescription.duration < defaultDuration) reasons.push('It fits the '+prescription.duration+' minutes you chose.');
    return reasons.join(' ');
  }
  // Where each programme message belongs in the Coach preview. `status` is a subdued
  // adjustment label, `notices` stay visible with a remedy, and `why` is the collapsed
  // Why this workout? explanation. Unknown warning codes stay visible rather than
  // being hidden. The Generator's own main-underfilled diagnostic was never shown.
  function previewMessages({plan, workout, state, catalogue}) {
    const context=plan.prescription.programmeContext, status=[], notices=[], why=[];
    if ((workout.prescriptionOutcome?.softRelaxations || []).length) status.push('Adjusted · Some supporting choices changed to keep your strength targets.');
    // A family plan reports transparently when today's settings could not build the
    // intended workout type, or needed another style within the same family.
    const replan=workout.familyReplan;
    if (replan?.replanned) {
      const requested=familyDefinition(replan.requestedWorkoutFamilyId,replan.requestedWorkoutFamilyVersion);
      status.push('Adjusted · '+(requested ? requested.name : 'The planned workout type')+' didn’t fit today’s options, so Coach chose a different workout.');
    }
    const alternateFormat=root.GarageFitWorkoutPreview.alternateFormatMessage(workout);
    if (alternateFormat) status.push('Adjusted · '+alternateFormat);
    const deferred=(context.deferredAnchorRequirementIds || []).map(id=>state.anchors.find(anchor=>anchor.requirementId===id)).filter(Boolean);
    if (deferred.length) why.push('Not scheduled today · '+deferred.map(anchor=>catalogue[anchor.exerciseId].name).join(', ')+'. Your targets for these exercises stay the same.');
    const unavailable=context.maintenanceUnavailable || [];
    if (unavailable.length) {
      notices.push('With today’s equipment, some whole-body exercises don’t fit ('+unavailable.join(', ')+'). Add suitable equipment when available.');
      why.push('You don’t need to make up exercises that don’t fit today’s equipment.');
    }
    // Capability diagnostics are not actionable today; group them in plain language.
    const labels=new Map((plan.rationale.priorities.coverage?.capabilities || []).map(cap=>[cap.capabilityId,cap.label]));
    const warnings=context.warnings || [], codes=code=>warnings.filter(warning=>warning.code===code);
    const impossible=codes('tennis-capability-unavailable'), blocked=new Set(impossible.map(warning=>warning.capabilityId));
    const label=warning=>labels.get(warning.capabilityId) || warning.capabilityId.replaceAll('-',' ');
    warnings.forEach(warning => {
      if (warning.code==='tennis-session-role-unavailable') {
        status.push('Adjusted · Coach chose a different session type because the planned exercises didn’t fit today.');
        why.push('The replacement includes time to prepare and rest. You don’t need to make up the other session.');
      } else if (warning.code==='tennis-anchor-unavailable') {
        const anchor=state.anchors.find(item=>item.requirementId===warning.requirementId);
        const name=catalogue[anchor?.exerciseId]?.name || 'A usual strength exercise';
        notices.push(name+' couldn’t fit today. Your target stays the same. Try allowing more time or adding back its equipment.');
      } else if (warning.code==='tennis-capability-time-limit') {
        why.push(label(warning)+' didn’t fit alongside today’s exercises. Your next plan will use the work you record.');
      } else if (warning.code==='tennis-constrained-movement') {
        notices.push('Today uses gentler movement drills. There are no required strength exercises, and there’s still time to warm up and recover.');
      } else if (warning.code==='tennis-role-movement-shortfall') {
        notices.push('Today’s options couldn’t fit both side-to-side drills and extra core, conditioning or power work. This workout covers only part of the planned movement session.');
      } else if (!['tennis-capability-unavailable','tennis-capability-facets-unavailable'].includes(warning.code)) {
        notices.push(warning.message || 'Some planned work couldn’t fit today.');
      }
    });
    if (impossible.length) why.push('Not possible with today’s equipment, space or session limits: '+impossible.map(label).join(', ')+'.');
    const partial=codes('tennis-capability-facets-unavailable').filter(warning=>!blocked.has(warning.capabilityId));
    if (partial.length) why.push('Some exercises aren’t available today: '+partial.map(warning=>label(warning)+' ('+warning.facets.join(', ').replaceAll('-',' ')+')').join(', ')+'.');
    return {status, notices, why};
  }
  let policyRegistry=null;
  // General Strength and Build Arms use their own pinned policy's meaningful-work
  // rule (any performed main work), never Tennis dose interpretation. Their
  // weekly frequency is a fixed range or aim from the versioned definition.
  function programmeWeeklyProgress({definition,state,results,catalogue,now}) {
    if (definition.type==='tennis-conditioning') {
      const weekly=tennisWeeklyProgress({definition,state,results,catalogue,now});
      return {...weekly,minimum:weekly.target,label:weekly.count+(weekly.count===1?' session':' sessions'),note:weekly.target+' sessions selected per week'};
    }
    const policy=(policyRegistry=policyRegistry || root.GarageFitCoachPolicies.createDefaultRegistry()).get(definition.type);
    const {candidates,history,start,end}=creditedThisWeek({state,results,catalogue,now});
    const counted=candidates.filter(result=>policy.interpretDose({definition,state,result,history,
      evidence:history.sessionEvidence(result.sessionResultId)}).meaningful), count=counted.length;
    const maintenance=state.mode==='maintenance', frequency=maintenance?definition.maintenancePolicy.frequency:definition.recommendedFrequency;
    const plural=value=>value===1?' session':' sessions';
    const aim=!maintenance && frequency.aimSessionsPerWeek;
    const target=aim || frequency.maxSessionsPerWeek;
    // Sessions that recorded their delivered workout family list it; legacy sessions
    // without an identity keep neutral copy and are never assigned a family.
    const identity=root.GarageFitCoachProgressUI.workoutIdentity;
    const roles=counted.slice().sort((a,b)=>Date.parse(a.endedAt)-Date.parse(b.endedAt)).map(result=>({
      endedAt:result.endedAt,sessionResultId:result.sessionResultId,label:identity(result)?.label || 'Workout type unavailable',partial:result.finalStatus==='partial'}));
    return {count,target,minimum:frequency.minSessionsPerWeek,filled:Math.min(count,target),start:start.toISOString(),end:end.toISOString(),...(roles ? {roles} : {}),
      label:count+plural(count),
      note:aim ? 'Aim for '+aim+'; '+frequency.minSessionsPerWeek+' is acceptable' : frequency.minSessionsPerWeek+'–'+frequency.maxSessionsPerWeek+' sessions recommended'};
  }
  // Credited sessions in each of the last N local weeks (oldest first), by the same credit rule as
  // the current-week card. Zero weeks are shown as zero: there is no target to repay (#192).
  function weeklyConsistency({definition,state,results,catalogue,now,weeks}) {
    const policy=(policyRegistry=policyRegistry || root.GarageFitCoachPolicies.createDefaultRegistry()).get(definition.type);
    const current=localWeek(now).start, list=[];
    for (let offset=0;offset<weeks;offset++) {
      const start=new Date(current); start.setDate(start.getDate()-7*offset);
      const end=new Date(start); end.setDate(end.getDate()+7);
      const {candidates,history}=creditedThisWeek({state,results,catalogue,now,week:{start,end}});
      const count=candidates.filter(result=>policy.interpretDose({definition,state,result,history,evidence:history.sessionEvidence(result.sessionResultId)}).meaningful).length;
      list.unshift({start:start.toISOString(),count,current:offset===0});
    }
    return list;
  }
  // The published workout family definition for this version, or null.
  function familyDefinition(workoutFamilyId, workoutFamilyVersion) {
    const versions=root.GarageFitData.workoutFamilies?.[workoutFamilyId];
    return versions && versions[workoutFamilyVersion] || null;
  }
  // Application orchestration. Programme decisions stay in the pure engine;
  // records go through the store and execution evidence through the tracker.
  function createController({store, engine, catalogue, buildTimeline, clock = () => new Date().toISOString(),
    id = prefix => prefix+':'+(root.crypto && root.crypto.randomUUID ? root.crypto.randomUUID() : Date.now()+':'+Math.random()),
    definitionFor = state => {
      const versions = root.GarageFitData.programmes[state.programmeDefinitionId];
      const def = versions && versions[state.programmeDefinitionVersion];
      if (!def) throw new Error('The saved programme definition version is unavailable. Records have been retained.');
      return def;
    }} = {}) {
    let state = null, results = [], preview = null, previewKey = null, tracker = null, draft = null, pendingResult = null, preparationContext = null;
    // Shared approximate preferences, read only for a definition that opts into them (#190).
    let externalPreferences = null;
    const definition = () => definitionFor(state);
    const meaningful = root.GarageFitCoachRecovery.meaningful;
    const recovery = root.GarageFitCoachRecovery.createRecovery({store, engine, definitionFor});
    let errors = [], blocked = false;
    // Benchmark observations (#192) can be older than the rolling window, so they are read by exercise from
    // this instance's saved results (bounded, newest first), alongside the window already loaded.
    const BENCHMARK_HISTORY_LIMIT = 24;
    let benchmarkResults = [], contextResults = [], incompleteContext = false;
    async function loadBenchmarkResults(def) {
      benchmarkResults = []; contextResults = [];
      if (!def.benchmarkPolicy) return;
      const found = new Map(), prefix = root.GarageFitCoachGeneralFitnessPolicy.BENCHMARK_PREFIX;
      for (const item of def.benchmarkPolicy.benchmarks) {
        const query = await store.listSessionResults({programmeInstanceId: state.programmeInstanceId, exerciseId: item.exerciseId, limit: BENCHMARK_HISTORY_LIMIT});
        errors.push(...query.errors); query.results.forEach(result => found.set(result.sessionResultId, result));
      }
      results.forEach(result => { if (result.programmeInstanceId === state.programmeInstanceId) found.set(result.sessionResultId, result); });
      benchmarkResults = [...found.values()].filter(result => (result.plannedWork || []).some(item => typeof item.requirementId === 'string' && item.requirementId.startsWith(prefix)))
        .sort((a,b) => Date.parse(a.endedAt) - Date.parse(b.endedAt));
      contextResults = results.slice();
    }
    async function recentHistory() {
      if (!state) { results = []; benchmarkResults = []; contextResults = []; incompleteContext = false; return; }
      const def = definition(), now=clock(), since = new Date(Math.min(localWeek(now).start.getTime(),
        Date.parse(now) - Math.max(def.coverageTargets.windowDays, def.doseTargets.windowDays || 0) * 86400000)).toISOString();
      const scoped = {programmeInstanceId: state.programmeInstanceId};
      const queries = [await store.listSessionResults({...scoped, since}), await store.listSessionResults({...scoped, limit: 8})];
      if (def.coverageTargets.includeStandaloneHistory) queries.push(await store.listSessionResults({source: 'generator', since}));
      // Performed context from every PickSetGo source (bounded). It informs planning only:
      // the engine credits this instance's own Coach results and nothing else.
      incompleteContext = false;
      if (def.coverageTargets.includeCrossSourceHistory) {
        const limit = root.GarageFitTrainingHistory.MAX_RECENT_SESSION_LIMIT;
        const query = await store.listSessionResults({sources: ['coach','generator','fixed'],
          performedOnly: true, since, limit, candidateLimit: limit,
          ...(def.resistanceDayPolicy ? {reportTruncation: true} : {})});
        incompleteContext = !!query.truncated || !!query.undated || query.errors.length > 0;
        queries.push(query);
      }
      const byId = new Map();
      queries.forEach(query => { errors.push(...query.errors); query.results.forEach(result => byId.set(result.sessionResultId, result)); });
      const lastMeaningful = (state.recentSessionSummaries || []).slice().reverse().find(item => item.meaningful);
      const lastMeaningfulId = state.currentTargets && state.currentTargets.lastMeaningfulSessionResultId || lastMeaningful && lastMeaningful.sessionResultId;
      if (lastMeaningfulId && !byId.has(lastMeaningfulId)) {
        try { const last = await store.getSessionResult(lastMeaningfulId); if (last) byId.set(last.sessionResultId, last); }
        catch (error) { errors.push(error); }
      }
      results = [...byId.values()].sort((a,b) => Date.parse(a.endedAt) - Date.parse(b.endedAt));
      await loadBenchmarkResults(def);
    }
    async function load(force = false) {
      errors = []; blocked = false;
      // A live tracker belongs to the current player, not to crash recovery.
      if (!tracker) {
        const recovered = await recovery.reconcile(force);
        errors = recovered.errors; draft = recovered.draft; blocked = recovered.draftBlocked;
      }
      try {
        const reference = await store.loadActiveProgramme();
        state = reference ? await store.loadProgrammeState(reference.programmeInstanceId) : null;
        if (reference && (!state || !Model().sameRecord(reference, Model().createActiveProgramme(Model().programmeDefinitionRef(state))))) throw new Error('The saved active programme reference does not match its state. Records have been retained.');
        if (state) engine.validateProgrammeState(definition(),state);
        await recentHistory();
      } catch (error) { errors.push(error); blocked = true; state = null; }
      await loadExternalPreferences();
      return snapshot();
    }
    // Damaged preferences are reported but never block the programme: planning then has none.
    async function loadExternalPreferences() {
      externalPreferences = null;
      if (!state || !definition().externalActivityPolicy) return;
      try { externalPreferences = await store.loadCoachPreferences(); } catch (error) { errors.push(error); }
    }
    function snapshot() { return {state: state && clone(state), results: clone(results.filter(item => state && item.programmeInstanceId === state.programmeInstanceId)),
      preview, errors: errors.slice(), blocked, interruptedDraft: draft && !tracker ? clone(draft) : null,
      // Loaded only for a definition that uses them; null there means the record could not be read.
      externalPreferences: externalPreferences && clone(externalPreferences)}; }
    // Evidence for the optional benchmark views: read-only copies, empty for a definition without benchmarks.
    function progressEvidence() { return {benchmarkResults: clone(benchmarkResults), contextResults: clone(contextResults),
      ...(state && definition().resistanceDayPolicy ? {incompleteContext} : {})}; }
    function assess(def, equipment, programmeSettings) { return engine.assessProgrammeFeasibility(def,
      {equipment, ...(programmeSettings === undefined ? {} : {programmeSettings})}); }
    async function start(def, equipment, programmeSettings) {
      if (blocked) throw new Error('Resolve the saved programme error before starting another.');
      if (draft || state && state.status !== 'completed') throw new Error('Finish the current programme before starting another.');
      const now = clock();
      const started = engine.startProgramme(def, {equipment, programmeInstanceId: id('programme'),
        ...(def.contextPolicy ? {localDate: localDay(now)} : {}),
        ...(programmeSettings === undefined ? {} : {programmeSettings})}, now);
      if (!started.state) return started;
      await store.saveProgrammeState(started.state);
      await store.saveActiveProgramme(Model().createActiveProgramme(Model().programmeDefinitionRef(started.state)));
      state = started.state; preview = null;
      // A v3 restart uses older performed work immediately as context. Progress
      // views and benchmark history still filter by the new instance.
      if (def.resistanceDayPolicy) await recentHistory();
      await loadExternalPreferences();
      return started;
    }
    function today(input = {}) {
      const now = clock(), localDate = localDay(now), def = definition();
      const external = def.externalActivityPolicy ? {localDate, externalActivity: Model().externalActivityContext(
        externalPreferences || Model().createCoachPreferences(), input.sessionContext || {}, localDate)} : {};
      return {...input, ...(def.contextPolicy ? {localDate} : {}), ...external, ...(def.resistanceDayPolicy ? {incompleteTrainingContext: incompleteContext} : {}), now, prescriptionId: id('prescription')};
    }
    function plan(input) { return engine.planNextSession(definition(), state, results, today(input)); }
    // Everything that shapes today's session: the user's choices (not the request
    // time or id), the local day, the programme state and the performed history.
    function preparationKey(input) {
      const {now, prescriptionId, localDate, ...choices} = input || {};
      const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
        ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
      return JSON.stringify(canonical({choices, day: localDay(clock()), state, ...(definition().resistanceDayPolicy ? {incompleteContext} : {}), results: results.map(item => item.sessionResultId)}));
    }
    function prepare(input) {
      if (draft || tracker) throw new Error('Save the current session before preparing another.');
      preview = null; previewKey = null;
      const key = preparationKey(input), context = today(input), plan = engine.planNextSession(definition(), state, results, context);
      preparationContext = context;
      if (!plan.prescription) return {status: 'infeasible', plan, today: context};
      const crossSource = definition().coverageTargets.includeCrossSourceHistory;
      const history = results.filter(item => crossSource || item.programmeInstanceId === state.programmeInstanceId).slice(-4).reverse()
        .map(item => [...new Set((item.performedWork || []).filter(work => ['completed','partial'].includes(work.status)).map(work => work.exerciseId))]);
      // Newest completed session per family, derived on demand from the results already loaded (never stored).
      let recentFamilySessions = {};
      try { recentFamilySessions = root.GarageFitTrainingHistory.createHistory(results, catalogue).lastCompletedFamilySessions(); } catch (error) { recentFamilySessions = {}; }
      const workout = root.GarageFitGenerator.generate({catalogue, sessionPrescription: plan.prescription, history, recentProtocols:root.GarageFitGenerator.recentProtocolsFromResults(results), recentFamilySessions});
      const deliveredWorkload = definition().type === 'general-fitness'
        ? root.GarageFitCoachGeneralFitnessPolicy.assessAthleticV6Workload({workout, catalogue}) : null;
      preview = {workout, plan, today: context, generatedAt: clock()};
      // A family-preserving preview swap mutates the workout. Recompute this transient
      // interpretation on access so snapshots/reopened previews describe that delivery.
      if (deliveredWorkload) Object.defineProperty(preview, 'deliveredWorkload', {enumerable: true,
        get: () => root.GarageFitCoachGeneralFitnessPolicy.assessAthleticV6Workload({workout, catalogue})});
      previewKey = key;
      return preview;
    }
    // Reopening an unchanged preview returns the same prepared (and possibly
    // edited) session. Changed choices, day, state or history prepare afresh.
    function previewToday(input) {
      if (draft || tracker) throw new Error('Save the current session before preparing another.');
      return preview && previewKey === preparationKey(input) ? preview : prepare(input);
    }
    function alternatives(requirementId, context) { return engine.getAnchorAlternatives(definition(), state, today(context), requirementId); }
    function substitute(requirementId, exerciseId, context) {
      const input = context || preparationContext || preview && preview.today;
      if (!input) throw new Error('Prepare today’s session first.');
      return prepare({...input, anchorSubstitutions: {...(preparationContext && preparationContext.anchorSubstitutions), [requirementId]: exerciseId}});
    }
    function restore(requirementId) {
      const input = preparationContext || preview && preview.today;
      if (!input) throw new Error('Prepare today’s session first.');
      const anchorSubstitutions = {...input.anchorSubstitutions};
      delete anchorSubstitutions[requirementId];
      return prepare({...input, anchorSubstitutions});
    }
    async function begin() {
      if (!preview || draft) throw new Error('Prepare a session before beginning.');
      if (!tracker && (definition().contextPolicy || definition().resistanceDayPolicy) && localDay(clock()) !== localDay(preview.today.now)) {
        preview = null;
        throw new Error('The local day changed. Prepare today’s session again.');
      }
      const family = preview.plan.prescription.workoutFamilyPlan, workout = preview.workout;
      if (!tracker && (family?.candidates.some(candidate=>candidate.emphasis!=null) || workout.emphasis!=null)) {
        const delivered = family?.candidates.find(candidate=>candidate.workoutFamilyId===workout.workoutFamilyId
          && candidate.workoutFamilyVersion===workout.workoutFamilyVersion);
        const definition = root.GarageFitData.workoutFamilies[delivered?.workoutFamilyId]?.[delivered?.workoutFamilyVersion];
        const expectedConfirmation = definition?.technicalPowerExerciseId ? family.technicalPowerConfirmed===true : undefined;
        const constraints = workout.familyConstraints;
        const changed = ['excludedExerciseIds','excludedImpact','bodyPositions','movementRoom'].some(key =>
          JSON.stringify(family?.[key]??undefined) !== JSON.stringify(constraints?.[key]))
          || expectedConfirmation!==constraints?.technicalPowerConfirmed;
        if (!delivered || changed || (delivered.emphasis??undefined)!==workout.emphasis
          || !root.GarageFitGenerator.validateFamilyWorkout(workout,{catalogue,equipment:preview.today.equipment}).valid) {
          preview=null; previewKey=null;
          throw new Error('Today’s workout no longer fits the confirmed options. Prepare it again before starting.');
        }
      }
      const plannedWork = tracker ? tracker.plannedWork() : root.GarageFitSessionTracker.plannedWorkFromTimeline(buildTimeline(preview.workout));
      const substitutions = preview.today.anchorSubstitutions || {};
      plannedWork.forEach(item => { if (substitutions[item.requirementId]) item.exerciseId = state.anchors.find(anchor => anchor.requirementId === item.requirementId).exerciseId; });
      if (!tracker) {
        const next = engine.beginSession(definition(),state,preview.plan.prescription,clock());
        if (!Model().sameRecord(next,state)) {
          await store.saveProgrammeState(next);
          state = next;
        }
        tracker = root.GarageFitSessionTracker.createTracker({store, clock, source: 'coach', draftId: id('draft'),
          programmeInstanceId: state.programmeInstanceId, prescriptionId: preview.plan.prescription.prescriptionId,
          workoutId: preview.workout.id, ...root.GarageFitSessionTracker.identityFromWorkout(preview.workout),
          sessionRole: preview.plan.prescription.sessionRole, generatedAt: preview.generatedAt, plannedWork, meaningful,
          overrides: preview.plan.prescription.programmeContext.overrides});
        await tracker.start();
      } else await store.saveSessionDraft(tracker.draft());
      for (const item of plannedWork.filter(item => substitutions[item.requirementId] && substitutions[item.requirementId] !== item.exerciseId)) {
        await tracker.recordSubstitution({occurrenceId: item.occurrenceId, toExerciseId: substitutions[item.requirementId], reason: 'Just for today'});
      }
      draft = tracker.draft(); return tracker;
    }
    async function finish(kind, feedback, actualDurationSeconds) {
      if (!tracker && draft) {
        const resumable = Model().createSessionDraft({...clone(draft), finalisation: {state: 'in-progress', sessionResultId: null}});
        tracker = root.GarageFitSessionTracker.createTracker({store, clock, draft: resumable, meaningful});
      }
      if (!tracker) throw new Error('No active Coach session.');
      if (!pendingResult) pendingResult = await (kind === 'complete' ? tracker.complete({feedback, actualDurationSeconds}) : tracker.exitEarly({feedback, actualDurationSeconds}));
      state = await recovery.persist(pendingResult, results);
      await recentHistory();
      const result = pendingResult; pendingResult = null; tracker = null; draft = null; preview = null;
      return result;
    }
    async function manage(action) {
      if (draft || tracker) throw new Error('Save the session before changing the programme.');
      let next;
      if (action === 'continue') next = engine.acknowledgeBlockReview(definition(), state, clock());
      else if (action === 'maintenance') next = engine.enterMaintenanceMode(engine.acknowledgeBlockReview(definition(), state, clock()));
      else if (action === 'development') next = engine.exitMaintenanceMode(state);
      else if (action === 'pause') next = engine.pauseProgramme(state);
      else if (action === 'resume') next = engine.resumeProgramme(state);
      else if (action === 'finish') next = engine.finishProgramme(state);
      else throw new Error('Unknown programme action.');
      await store.saveProgrammeState(next); state = next; preview = null;
    }
    async function saveProgrammeChange(change) {
      if (blocked || !state) throw new Error('Load a valid programme before changing it.');
      if (draft || tracker || pendingResult) throw new Error('Save the session before changing the programme.');
      if (await store.loadSessionDraft()) throw new Error('Save the session before changing the programme.');
      // Read the durable state, so saving preferences cannot overwrite reconciled work.
      const reference = await store.loadActiveProgramme();
      const previous = await store.loadProgrammeState(state.programmeInstanceId);
      const expected = Model().createActiveProgramme(Model().programmeDefinitionRef(state));
      if (!previous || !Model().sameRecord(reference, expected)
        || !Model().sameRecord(Model().programmeDefinitionRef(previous), Model().programmeDefinitionRef(state))) {
        throw new Error('The active programme changed. Reload Coach before saving settings.');
      }
      const next = change(definitionFor(previous), previous);
      await store.saveProgrammeState(next);
      state = next; preview = null; preparationContext = null;
      await recentHistory();
      return clone(next);
    }
    const saveProgrammeSettings = patch => saveProgrammeChange((def,previous) => {
      const now = clock();
      return engine.updateProgrammeSettings(def,previous,patch,{now,localDate:localDay(now)});
    });
    const saveSportReview = response => saveProgrammeChange((def,previous) => engine.recordSportReview(def,previous,response,clock()));
    // Optional exercise-variation progression. Offered only between sessions; deciding
    // re-checks the durable state, so a stale or replayed choice never changes it twice.
    function variationRecommendations(equipment) {
      if (blocked || !state || state.status !== 'active' || draft || tracker || pendingResult) return [];
      return engine.variationProgressionRecommendations(definition(), state, {equipment});
    }
    const decideVariation = (method, recommendationId, equipment) => saveProgrammeChange((def,previous) => {
      const outcome = engine[method](def,previous,{recommendationId,equipment,now:clock()});
      if (outcome.status === 'stale') throw new Error('This progression suggestion is out of date. Coach has refreshed your options.');
      return outcome.state;
    });
    const confirmVariation = (recommendationId, equipment) => decideVariation('confirmVariationProgression', recommendationId, equipment);
    const declineVariation = (recommendationId, equipment) => decideVariation('declineVariationProgression', recommendationId, equipment);
    // Context across programme instances is queried explicitly; it never joins the
    // credited results passed to the released programme planner or anchors.
    const trainingEvidence = options => root.GarageFitTrainingHistory.loadRecentSummary(store, catalogue, options);
    // Preferences are shared user context, never part of programme state, credited
    // history or Tennis settings. Only a definition with externalActivityPolicy (General
    // Fitness) receives them as approximate planning context; a change re-plans its preview.
    const saveExternalActivityPreferences = async activities => {
      const saved = await store.saveCoachPreferences(Model().createCoachPreferences({usualExternalActivities: activities}));
      if (state && definition().externalActivityPolicy) { externalPreferences = await store.loadCoachPreferences(); preview = null; }
      return saved;
    };
    const clearExternalActivityPreferences = async () => {
      const cleared = await store.clearCoachPreferences();
      if (state && definition().externalActivityPolicy) { externalPreferences = Model().createCoachPreferences(); preview = null; }
      else if (externalPreferences) { externalPreferences = null; preview = null; }
      return cleared;
    };
    const externalActivityContext = async (sessionContext = {}) => Model().externalActivityContext(
      await store.loadCoachPreferences(), sessionContext, localDay(clock()));
    return {load, snapshot, progressEvidence, assess, start, plan, prepare, previewToday, alternatives, substitute, restore, begin, finish, manage, saveProgrammeSettings, trainingEvidence,
      saveExternalActivityPreferences, clearExternalActivityPreferences, externalActivityContext,
      saveSportReview, variationRecommendations, confirmVariation, declineVariation, sportReview: () => engine.sportReview(definition(),state,clock()),
      review: () => engine.programmeReview(definition(), state, clock())};
  }

  function mount({catalogue, equipment, getEquipment, setEquipment, buildTimeline, preparationPreview, play, showScreen, stopPlayer, onViewChange, onSessionSaved}) {
    let storage;
    try { storage=root.localStorage; } catch (error) { storage=null; }
    const store = root.GarageFitCoachStore.createStore(storage);
    const engine = root.GarageFitCoachEngine.createEngine({catalogue, assessSessionPrescription: root.GarageFitGenerator.assessSessionPrescription});
    const controller = createController({store, engine, catalogue, buildTimeline});
    const programmes = Object.values(root.GarageFitData.programmes).map(versions => versions[Math.max(...Object.keys(versions).map(Number))]);
    let def = programmes[0], activeResistance = null, sessionSetups = {};
    const el = id => document.getElementById(id);
    let options = null, busy = false, sessionActive = false, endKind = null, endSeconds = null, lastSaved = '', lastSavedStatus = null, initialisation = Promise.resolve(), adjustmentOpen = false, previewEditing = false, disclosureOpen = {}, overviewOpen = false;
    function button(text, action, primary = false) {
      const node = document.createElement('button'); node.type = 'button'; node.textContent = text;
      node.className = primary ? 'generator-primary' : 'ctrl-btn ctrl-secondary'; node.onclick = () => run(action); return node;
    }
    function paragraph(text) { const node = document.createElement('p'); node.textContent = text; return node; }
    const plural=(count,word)=>count+' '+word+(count===1?'':'s');
    function heading(text) { const node = document.createElement('h2'); node.textContent = text; return node; }
    const tennisViews = root.GarageFitCoachTennisUI.createViews({button,paragraph,heading,catalogue});
    const progressViews = root.GarageFitCoachProgressUI.createViews({button,paragraph,heading,catalogue});
    const isTennis = () => def.type === 'tennis-conditioning';
    async function run(action) {
      if (busy) return; busy = true;
      const focused=document.activeElement, focusLabel=focused?.getAttribute?.('aria-label'), focusText=focused?.textContent;
      const preparationSlot=focused?.getAttribute?.('data-coach-preparation-swap');
      const messages=['coachError','coachPreviewError','coachResultError','coachProgressError','coachSettingsError'];
      [...messages,'coachPlayerError'].forEach(id => {el(id).textContent='';});
      try { return await action(); }
      catch (error) { messages.forEach(id => {el(id).textContent=error.message;}); el('coachPlayerError').textContent = 'Could not save. '+error.message+' Try again before leaving.'; }
      finally {
        busy = false;
        // A rerender replaces controls; return keyboard focus to the same control.
        if (focused?.isConnected===false) ['coachContent','coachPreviewContent','coachProgressContent','coachSettingsContent'].flatMap(id=>[...el(id).querySelectorAll('button,select,input,summary')])
          .find(node=>preparationSlot ? node.getAttribute('data-coach-preparation-swap')===preparationSlot
            : focusLabel ? node.getAttribute('aria-label')===focusLabel : node.textContent===focusText)?.focus();
      }
    }
    function resetOptions() {
      previewEditing = false;
      const state = controller.snapshot().state;
      if (state) def = root.GarageFitData.programmes[state.programmeDefinitionId][state.programmeDefinitionVersion];
      options = {duration: def.sessionTemplate.duration, equipment: getEquipment().slice(), easyToday: false, bodyFocus: null};
      if (def.contextPolicy) options.sessionContext = {readiness: {value:'normal',localDate:localDay(new Date().toISOString())}};
      adjustmentOpen = false;
      disclosureOpen = {};
    }
    const patternNames = {squat: 'squat', hinge: 'hinge', lunge: 'lunge', push: 'push', pull: 'pull', core: 'core', carry: 'carry'};
    function conflictText(conflicts) {
      return [...new Set((conflicts || []).map(item => {
        if (item.code === 'tennis-rest-recommended') return 'Rest makes sense before your event. No gentle workout fits today’s time, equipment and settings. Your targets and progress stay as they are.';
        if (item.code === 'missing-pattern') return 'Add equipment for '+item.pattern+' work.';
        if (item.code === 'recovery-interval') return 'Take more recovery time before your next workout.';
        if (item.code === 'tennis-no-useful-session') return 'No tennis workout fits today’s options with enough time to warm up and rest. Try allowing more time or adding suitable equipment.';
        if (item.code === 'tennis-preflight-required') return 'Coach couldn’t check that a tennis workout would fit safely. Try again.';
        if (item.code === 'family-plan-not-feasible' || item.code === 'family-plan-unavailable') return 'Coach couldn’t find a workout that fits today’s options.';
        if (item.code === 'anchor-unavailable') return item.directElbowAction
          ? 'No suitable '+(item.directElbowAction === 'flexion' ? 'curl' : 'extension')+' fits your equipment. This type of arm exercise is required to start.'
          : 'Your equipment doesn’t support a suitable exercise for '+item.requirementId.replace(/^(?:tennis-)?anchor-/,'').replaceAll('-',' ')+' work.';
        if (['equipment-mismatch','required-anchor-unavailable','difficulty-ineligible'].includes(item.code)) return 'A required strength exercise is unavailable today. Add back its equipment or choose a suitable substitute.';
        if (['insufficient-duration','unsupported-duration','insufficient-main-time'].includes(item.code)) return 'The required exercises need more time. Try 30 or 45 minutes.';
        return 'Coach couldn’t fit the required exercises today. Try changing your equipment or session length.';
      }))].join(' ');
    }
    function rationale(plan, workout) {
      if (isTennis()) return tennisViews.whyToday(plan);
      if (plan.prescription?.workoutFamilyPlan) return generalFitnessReason({plan, workout, defaultDuration:def.sessionTemplate.duration});
      const prescription = plan.prescription;
      const patterns = plan.rationale.priorities.movements.filter(item => item.deficit > 0).map(item => patternNames[item.pattern]);
      if (prescription?.sessionRole==='maintenance') return 'Keep your usual strength targets with fewer sets and fewer extra exercises today.';
      const shorter = prescription && prescription.duration < def.sessionTemplate.duration;
      const easy = prescription?.difficulty==='easy' ? ' You chose Easy today.' : '';
      if (plan.rationale.priorities.directDose) {
        return 'Curls and extensions come first.'+(shorter ? ' This shorter session has less time for other exercises.'
          : patterns.length ? ' The rest of the workout gives some attention to '+patterns.slice(0,3).join(', ')+' work.'
            : ' The rest of the workout trains your whole body.')+easy;
      }
      return (shorter ? 'The shorter workout keeps your usual strength exercises and trims the extras.'
        : patterns.length ? 'Today gives extra attention to '+patterns.slice(0,3).join(', ')+' work to round out your training.'
          : 'Today keeps your usual strength exercises and includes work for the whole body.')+easy;
    }
    async function open() { overviewOpen = false; showScreen('coach'); await initialisation; await run(async () => {
      await controller.load(); lastSaved='';
      resetOptions(); render();
    }); }
    function renderToday(focusLabel) {
      render();
      // Replanning replaces the controls; keep keyboard focus on the same choice.
      const controls=el('coachContent').querySelectorAll('button,select,input');
      [...controls].find(node=>node.getAttribute('aria-label')===focusLabel || node.textContent===focusLabel)?.focus();
    }
    function renderAdjust(wrap, plan) {
      const details = document.createElement('details'), summary = document.createElement('summary'); summary.textContent = 'Adjust today'; details.className = 'generator-options'; details.append(summary);
      details.id='coachAdjustToday';
      const readiness=options.sessionContext?.readiness?.value || 'normal';
      // Summarise the actual choices; non-Tennis programmes have no readiness or sport settings.
      const values=[...(def.contextPolicy ? [readiness.charAt(0).toUpperCase()+readiness.slice(1)] : []),options.duration+' min available',
        options.equipment.length ? equipment.filter(item=>options.equipment.includes(item.id)).map(item=>item.name).join(', ') : 'Bodyweight only'];
      if (options.easyToday) values.push('Easy today');
      if (options.bodyFocus) values.push(options.bodyFocus.charAt(0).toUpperCase()+options.bodyFocus.slice(1)+' emphasis');
      if (isTennis()) {
        const config=controller.snapshot().state.currentTargets.programmeSettings;
        if (config.focus!=='balanced') values.push('Focus: '+tennisViews.focusName(config.focus));
        if (config.usualPlayingDays.length) values.push('Tennis: '+config.usualPlayingDays.map(day=>day.slice(0,3)).join(', '));
        if (config.typicalSportIntensity!=='moderate') values.push(config.typicalSportIntensity+' tennis');
        if (config.intent==='event') values.push('Event: '+config.significantEventDate);
      }
      if (Object.keys(options.anchorSubstitutions || {}).length) values.push('Strength exercise swapped today');
      const value=document.createElement('span'); value.className='coach-adjust-summary';
      value.textContent=values.join(' · '); summary.appendChild(value);
      summary.setAttribute('aria-label','Adjust today · '+value.textContent);
      details.open = adjustmentOpen; details.ontoggle = () => { if (details.isConnected!==false) adjustmentOpen = details.open; };
      const durations = document.createElement('div'); durations.className = 'choice-row';
      const unavailable = [];
      def.supportedDurations.forEach(value => {
        const item = button(value+' min', () => { options.duration = value; adjustmentOpen=true; renderToday(value+' min'); });
        item.setAttribute('aria-pressed', String(options.duration === value));
        if (isTennis()) {
          const plan = controller.plan({...options,duration:value});
          if (!plan.prescription && !plan.conflicts.some(conflict => conflict.code==='tennis-rest-recommended')) {
            item.disabled = true; item.setAttribute('aria-label',value+' minutes unavailable with today’s options'); unavailable.push(value);
          }
        }
        durations.append(item);
      });
      const availableTime = heading('Available time');
      details.append(unavailable.length ? root.GarageFitContextualInfo.row(availableTime, 'About unavailable durations',
        unavailable.join('/')+' minutes isn’t enough for the required exercises with today’s options. Try more time, add back equipment or choose a suitable substitute.') : availableTime, durations);
      if (def.contextPolicy) {
        const readiness = tennisViews.selectField('Readiness today (optional)',[['fresh','Fresh'],['normal','Normal'],['tired','Tired']],options.sessionContext?.readiness?.value || 'normal', {
          id: 'coach-today-readiness', infoLabel: 'About readiness',
          infoCopy: 'Normal if unanswered. This check-in affects today’s session, not your persistent targets.'
        });
        readiness.select.onchange = () => {
          options.sessionContext = {...options.sessionContext,readiness:{value:readiness.select.value,localDate:localDay(new Date().toISOString())}};
          adjustmentOpen=true; renderToday('Readiness today (optional)');
        };
        details.append(readiness.field);
      }
      const easy = document.createElement('label'), check = document.createElement('input'); check.type = 'checkbox'; check.checked = options.easyToday;
      check.setAttribute('aria-label','Easy today');
      check.onchange = () => { options.easyToday = check.checked; adjustmentOpen=true; renderToday('Easy today'); }; easy.append(check, paragraph(controller.snapshot().state.anchors.length ? 'Easy today · keep your current targets' : 'Easy today')); details.append(easy);
      if (plan.prescription?.workoutFamilyPlan?.candidates[0]?.emphasis==='directional-power') {
        const room=tennisViews.selectField('Movement space today',[['small','Limited room'],['room','Room for travelling steps']],
          options.smallSpace===false?'room':'small');
        room.select.onchange=()=>{options.smallSpace=room.select.value!=='room'; renderToday('Movement space today');};
        details.append(room.field);
      }
      const select = document.createElement('select'); select.setAttribute('aria-label', 'Body emphasis');
      [['','Whole body'],['upper','Upper'],['lower','Lower'],['core','Core']].forEach(([value,label]) => { const option = document.createElement('option'); option.value=value; option.textContent=label; select.append(option); });
      select.value=options.bodyFocus || ''; select.onchange=() => { options.bodyFocus=select.value || null; adjustmentOpen=true; renderToday('Body emphasis'); }; if (!isTennis()) details.append(heading('Body emphasis'), select);
      details.append(root.GarageFitContextualInfo.row(heading('My Equipment'), 'About My Equipment', root.GarageFitContextualInfo.equipmentCopy));
      const kit = document.createElement('div'); kit.className = 'equipment-list';
      equipment.forEach(item => { const control = button(item.name, () => { const owned=getEquipment(); setEquipment(owned.includes(item.id) ? owned.filter(id => id !== item.id) : [...owned,item.id]); adjustmentOpen=true; renderToday(item.name); }); control.setAttribute('aria-pressed',String(options.equipment.includes(item.id))); kit.append(control); });
      details.append(kit); wrap.append(details);
    }
    // The programme list/home and programme overviews share the coach screen; overviewOpen is the one
    // internal view flag the shared back navigation needs. render() always returns to the list/home.
    function render() { overviewOpen = false; renderView(); if (onViewChange) onViewChange(); }
    function renderView() {
      // Ownership is shared. Only future planning reads the latest selection;
      // prepared prescriptions and live trackers retain their original context.
      if (options) options.equipment=getEquipment().slice();
      const wrap=el('coachContent'); wrap.innerHTML=''; wrap.classList.remove('coach-programme-selection'); const current=controller.snapshot(), state=current.state;
      if (current.errors.length) {
        wrap.append(paragraph('Some Coach records could not be recovered. Saved evidence has been retained.'),
          ...current.errors.map(error => paragraph(error.message)), button('Retry recovery', async () => { await controller.load(true); resetOptions(); render(); }));
        if (current.blocked) return;
      }
      if (current.interruptedDraft) { wrap.append(heading('Interrupted session'),paragraph('Your recorded work is safe. Save it before starting another session.'),button('Save performed work',() => showEnd('exit',null),true)); return; }
      if (!state || state.status==='completed') {
        wrap.classList.add('coach-programme-selection');
        wrap.append(paragraph('A training goal and sessions adapted to the work you actually do.'));
        wrap.append(heading('Fitness programmes'));
        programmes.filter(programme => programme.type !== 'tennis-conditioning').forEach(programme => wrap.append(programmeCard(programme,state)));
        wrap.append(heading('Sport cross-training'));
        programmes.filter(programme => programme.type === 'tennis-conditioning').forEach(programme => wrap.append(programmeCard(programme,state)));
        wrap.append(progressLink());
        return;
      }
      def = root.GarageFitData.programmes[state.programmeDefinitionId][state.programmeDefinitionVersion];
      renderHome(wrap,current);
    }
    const programmePresentation = {
      'general-fitness': {description:'Varied whole-body training for everyday fitness.', accent:'fitness'},
      'general-strength-4w': {description:'Build whole-body strength with a focused four-week plan.', accent:'strength'},
      'build-arms': {description:'Give arms extra attention while training your whole body.', accent:'arms'},
      'tennis-conditioning': {description:'Build strength, movement and conditioning for the court.', accent:'tennis'}
    };
    function programmeCard(programme, state) {
      const presentation=programmePresentation[programme.id];
      const name=programme.name;
      const card=button('',()=>{def=programme;overview();});
      card.className='coach-programme-card coach-programme-'+presentation.accent;
      card.setAttribute('aria-label',name);
      card.setAttribute('data-programme-id',programme.id);
      const copy=document.createElement('span'), category=document.createElement('span'), title=document.createElement('span'), description=document.createElement('span');
      category.className='coach-programme-category'; category.textContent=programme.type==='tennis-conditioning'?'Sport cross-training':'Fitness programme';
      copy.className='coach-programme-copy'; title.className='coach-programme-title'; title.textContent=name;
      description.className='coach-programme-description'; description.id='coach-programme-description-'+programme.id; description.textContent=presentation.description;
      card.setAttribute('aria-describedby',description.id);
      copy.append(category,title,description);
      const art=document.createElement('span'), image=document.createElement('img');
      art.className='coach-programme-art'; art.setAttribute('aria-hidden','true');
      image.src='assets/programmes/'+programme.id+'.webp'; image.alt=''; image.width=887; image.height=programme.id==='general-fitness' || programme.id==='general-strength-4w'?443:444;
      image.onerror=()=>{image.hidden=true;}; art.append(image);
      const chevron=document.createElement('span'); chevron.className='coach-programme-chevron'; chevron.textContent='›'; chevron.setAttribute('aria-hidden','true');
      card.append(copy,art,chevron);
      if (state?.status==='completed' && state.programmeDefinitionId===programme.id) {
        const footer=document.createElement('span'); footer.className='coach-programme-history';
        footer.id='coach-programme-history-'+programme.id;
        footer.textContent='Previous plan · '+plural(state.meaningfulSessionsCompleted,'session'); card.append(footer);
        card.setAttribute('aria-describedby',description.id+' '+footer.id);
      }
      return card;
    }
    function retainDisclosure(details,key) {
      if (Object.prototype.hasOwnProperty.call(disclosureOpen,key)) details.open=disclosureOpen[key];
      details.ontoggle=()=>{if (details.isConnected!==false) disclosureOpen[key]=details.open;};
    }
    // View-only identity is scoped to the programme and local calendar week.
    let weeklySelection=null, weeklyScope=null;
    function renderWeeklyProgress(wrap,weekly,state) {
      const scope=state.programmeInstanceId+':'+weekly.start;
      const records=weekly.roles || [];
      if (weeklyScope!==scope || !records.some(item=>item.sessionResultId===weeklySelection)) weeklySelection=null;
      weeklyScope=scope;
      const section=document.createElement('section'), row=document.createElement('div');
      section.className='coach-weekly'; row.className='coach-weekly-segments';
      section.setAttribute('aria-label','Current week, Monday to Sunday');
      const header=paragraph('This week · '+weekly.label); header.className='coach-weekly-heading';
      section.append(root.GarageFitContextualInfo.row(header, 'About this week',
        'Only saved sessions with enough recorded work from the main part of the workout count here. You don’t need to make up missed workouts.'), row);
      const panel=document.createElement('div'); panel.id='coach-weekly-detail'; panel.className='coach-weekly-detail';
      const controls=[];
      const dateLabel=item=>new Date(item.endedAt).toLocaleDateString(undefined,{weekday:'long',month:'short',day:'numeric'});
      function select(id) {
        weeklySelection=weeklySelection===id?null:id;
        update();
      }
      function update() {
        panel.replaceChildren(); panel.hidden=!weeklySelection;
        controls.forEach(({control,item})=>control.setAttribute('aria-expanded',String(item.sessionResultId===weeklySelection)));
        const index=records.findIndex(item=>item.sessionResultId===weeklySelection), item=records[index];
        if (!item) return;
        const close=button('Close session details',()=>{});
        close.onclick=()=>{select(null);controls.find(entry=>entry.item.sessionResultId===item.sessionResultId)?.control.focus();};
        panel.append(paragraph(dateLabel(item)+' · Session '+(index+1)),paragraph(item.label),paragraph(item.partial?'Partially completed':'✓ Completed'),close);
      }
      function sessionControl(item,index,bar) {
        const control=button(bar?'':dateLabel(item)+' · '+item.label,()=>select(item.sessionResultId));
        control.setAttribute('aria-label',dateLabel(item)+' · Session '+(index+1)+' · '+item.label+' · '+(item.partial?'Partially completed':'Completed'));
        control.setAttribute('aria-controls',panel.id); control.setAttribute('data-session-result-id',item.sessionResultId);
        control.onclick=()=>select(item.sessionResultId);
        control.className=bar?'filled':'ctrl-btn ctrl-secondary coach-weekly-extra'; controls.push({control,item}); return control;
      }
      for(let index=0;index<weekly.target;index++) {
        const segment=records[index]?sessionControl(records[index],index,true):document.createElement('span');
        row.append(segment);
      }
      section.append(panel,paragraph(weekly.note));
      if(records.length>weekly.target) {
        const overflow=document.createElement('details'), summary=document.createElement('summary');
        summary.textContent=plural(records.length-weekly.target,'more recorded session'); overflow.append(summary);
        records.slice(weekly.target).forEach((item,index)=>overflow.append(sessionControl(item,index+weekly.target,false)));
        section.append(overflow);
      }
      update(); wrap.append(section);
    }
    // The approved compact Coach home for every programme: title and status, this
    // week's credited sessions, collapsed Adjust today, the workout CTA, then the
    // shared Your progress and Programme settings destinations.
    function renderHome(wrap, current) {
      const state=current.state, now=new Date().toISOString(), tennis=isTennis();
      if (options.sessionContext?.readiness && options.sessionContext.readiness.localDate!==localDay(now)) {
        options.sessionContext.readiness={value:'normal',localDate:localDay(now)};
        delete options.sessionContext.technicalPowerConfirmed;
        delete options.smallSpace;
      }
      const review=def.openEnded?null:controller.review(), reviewDue=!!review?.due && state.status==='active';
      const plan=state.status==='active' && !sessionActive && !reviewDue?controller.plan(options):null;
      const intro=document.createElement('div'), title=document.createElement('div'), status=document.createElement('span');
      intro.className='coach-tennis-intro'; title.className='coach-programme-heading'; status.className='coach-status';
      status.textContent=reviewDue && !sessionActive?'Review due':programmeStatus(state);
      title.append(heading(def.name),status); intro.append(title,paragraph(displayObjective(def)));
      if (review && !reviewDue) {
        const weeks=Math.ceil(def.nominalDurationDays/7);
        intro.append(paragraph('Week '+Math.min(weeks,Math.floor(review.nominalProgress%def.nominalDurationDays/7)+1)+' of '+weeks+' · four-week block'));
      }
      wrap.append(intro);
      const weekly=programmeWeeklyProgress({definition:def,state,results:current.results,catalogue,now});
      renderWeeklyProgress(wrap,weekly,state);
      if (sessionActive) {
        const card=document.createElement('section'); card.className='coach-card';
        card.append(heading('Workout in progress'),button('Return to workout',()=>showScreen('workoutPlayer'),true)); wrap.append(card); return;
      }
      if (state.status==='paused') wrap.append(paragraph(state.anchors.length ? 'Paused · your targets and history are saved.' : 'Paused · history preserved.'),button('Resume',() => manage('resume'),true));
      else if (reviewDue) {
        const card=document.createElement('section'); card.className='coach-card coach-review';
        card.append(heading('Four-week review'),paragraph(review.meaningfulSessions+' sessions counted towards your programme this block'+(review.targetMet?' · Block target met':'')),
          button('Continue building',() => manage('continue'),true),button('Move to maintenance',() => manage('maintenance')),
          button('Finish programme',()=>{openSettings();confirmingFinish=true;renderSettings();}));
        wrap.append(card);
      }
      else {
        renderAdjust(wrap,plan);
        const card=document.createElement('section'); card.className='coach-card';
        card.setAttribute('data-coach-next','');
        const role=plan.prescription?.programmeContext.roleLabel;
        const rest=plan.conflicts.some(item=>item.code==='tennis-rest-recommended');
        const expired=plan.rationale.priorities.event?.phase==='expired';
        const workoutHeading = heading(expired ? 'Event date has passed' : plan.prescription ? 'Today’s workout' : rest ? 'Rest today' : 'Adjust today’s options');
        const reason = !tennis && !expired && !rest && plan.prescription ? rationale(plan) : null;
        card.append(reason ? root.GarageFitContextualInfo.row(workoutHeading, 'Why this workout', reason) : workoutHeading);
        if (plan.prescription) {
          // A family plan names its intended workout type; the preview shows the delivered one.
          const intended=plan.prescription.workoutFamilyPlan && familyDefinition(plan.prescription.workoutFamilyPlan.candidates[0].workoutFamilyId,
            plan.prescription.workoutFamilyPlan.candidates[0].workoutFamilyVersion);
          card.append(paragraph([role || intended?.name,plan.prescription.duration+' min',intended && plan.prescription.difficulty==='easy' ? 'Easy' : null].filter(Boolean).join(' · ')));
          const family=plan.prescription.workoutFamilyPlan, swing=catalogue['kettlebell-swing'];
          if (family?.candidates[0]?.emphasis==='directional-power' && plan.prescription.difficulty!=='easy'
            && !family.excludedImpact.includes(swing.impact) && !family.excludedExerciseIds.includes(swing.id)
            && root.GarageFitGenerator.requirementsMet(swing,options.equipment)) {
            const suitability=tennisViews.selectField('Kettlebell swings today',
              [['','Choose for this workout'],['yes','Yes, I’m comfortable'],['no','Use foundations']],
              options.sessionContext.technicalPowerConfirmed===true?'yes':options.sessionContext.technicalPowerConfirmed===false?'no':'');
            const help=paragraph('Confirm only if you know the swing, feel comfortable doing it today and have a suitable kettlebell weight.');
            help.id='coach-swing-suitability'; suitability.select.setAttribute('aria-describedby',help.id);
            suitability.select.onchange=()=>{
              if(suitability.select.value)options.sessionContext.technicalPowerConfirmed=suitability.select.value==='yes';
              else delete options.sessionContext.technicalPowerConfirmed;
              renderToday('Kettlebell swings today');
            };
            card.append(suitability.field,help);
          }
          card.append(button('View today’s workout',prepare,true));
          if (tennis && role && ROLE_PURPOSES[plan.prescription.sessionRole]) card.append(paragraph(ROLE_PURPOSES[plan.prescription.sessionRole]));
          else if (intended) card.append(paragraph(root.GarageFitWorkoutFamilies.getDescription(intended.id)));
          const event=plan.rationale.priorities.event;
          if (event && ['reduced','final'].includes(event.phase)) card.append(paragraph(tennisViews.eventMessage(event)));
        }
        else if (expired) card.append(button('Continue ongoing training',async()=>{
          await controller.saveProgrammeSettings({intent:'ongoing',significantEventDate:null,significantEventLabel:null});render();
        },true),button('Change event date',()=>{openSettings();el('coachSettingsContent').querySelector('input[aria-label="Important event date"]')?.focus();}));
        else if (rest) card.append(paragraph(plan.rationale.priorities.adaptation?.classification==='rest'
          ? tennisViews.whyToday(plan) : conflictText(plan.conflicts)));
        else {
          card.append(paragraph(conflictText(plan.conflicts)),paragraph((state.anchors.length ? 'Try more time, restore equipment or choose a compatible substitute.' : 'Try more time or restore equipment.')+(tennis?' You can also rest.':'')));
          state.anchors.forEach(anchor=>card.append(button('Substitute '+catalogue[anchor.exerciseId].name,()=>showSubstitutes(anchor.requirementId,options))));
        }
        wrap.append(card);
        if (state.status==='active') renderVariationProgressions(wrap);
      }
      if (lastSaved) {
        const notice=paragraph(lastSaved);
        if (lastSaved.startsWith('Session saved')) {
          notice.className='coach-save-status'+(lastSavedStatus==='completed'?' coach-save-complete':'');
          notice.setAttribute('role','status');
        }
        wrap.append(notice);
      }
      if (def.sportReviewPolicy && controller.sportReview()?.due) wrap.append(paragraph('An optional tennis check-in is ready in Your progress.'));
      wrap.append(progressLink(),settingsLink());
    }
    // A reviewed, optional move to a harder exercise variation. Factual evidence only:
    // the copy never claims readiness, and the user explicitly chooses or defers.
    function renderVariationProgressions(wrap) {
      controller.variationRecommendations(options.equipment).forEach(item => {
        const from=catalogue[item.fromExerciseId], to=catalogue[item.toExerciseId], sessions=item.evidence.consecutiveSessions;
        const amount=item.evidence.minimumSecondsPerSet!==undefined ? item.evidence.minimumSecondsPerSet+' sec' : item.evidence.minimumRepsPerSet+' reps';
        const start=root.GarageFitCoachProgressUI.prescriptionText(item.startingTarget,to);
        const card=document.createElement('section'); card.className='coach-card coach-variation';
        card.setAttribute('aria-label','Optional progression · '+to.name);
        const decide=(method,message)=>async()=>{
          try { await controller[method](item.recommendationId,options.equipment); lastSaved=message; if (method==='confirmVariation') delete options.anchorSubstitutions; }
          finally { render(); }
        };
        card.append(heading('Optional progression'),
          paragraph('Your last '+(sessions===1?'session':sessions+' sessions')+' of '+from.name+' had every set completed at '+amount+' or more.'),
          paragraph('You could try '+to.name+', starting at '+start+'. Choose it only if it feels right; it starts its own targets and your '+from.name+' history is kept.'),
          button('Try progression',decide('confirmVariation','Now training '+to.name+' · starting at '+start+'.'),true),
          button('Continue current exercise',decide('declineVariation','Keeping '+from.name+'. Coach will suggest this again only after more full sessions.')));
        wrap.append(card);
      });
    }
    function progressLink() {
      const link=button('Your progress',openProgress); link.classList?.add('coach-destination'); return link;
    }
    function settingsLink() {
      const link=button('Programme settings',openSettings); link.classList?.add('coach-destination'); return link;
    }
    let settingsNotice='', confirmingFinish=false;
    function openSettings() {
      settingsNotice=''; confirmingFinish=false; activityDraft=null;
      renderSettings(); showScreen('coachSettings');
      el('coachSettings').querySelector?.('.back-btn')?.focus?.();
    }
    // Rows that the programme definition fixes; they are shown, never edited.
    function readOnlyRows(wrap, rows) {
      const list=document.createElement('dl'); list.className='coach-settings-rows';
      rows.forEach(([label,value])=>{
        const term=document.createElement('dt'), detail=document.createElement('dd'); term.textContent=label; detail.textContent=value; list.append(term,detail);
      });
      wrap.append(list);
    }
    // One settings destination for every programme. Only the active programme's
    // existing settings and lifecycle commands render; nothing new is editable.
    function renderSettings() {
      const wrap=el('coachSettingsContent'); wrap.innerHTML='';
      const current=controller.snapshot(), state=current.state;
      if (!state || state.status==='completed' || current.blocked) {
        wrap.append(paragraph('No active programme. Your saved history is retained.'));
        return;
      }
      def=root.GarageFitData.programmes[state.programmeDefinitionId][state.programmeDefinitionVersion];
      const locked=sessionActive || !!current.interruptedDraft;
      const intro=document.createElement('div'), title=document.createElement('div'), status=document.createElement('span');
      intro.className='coach-tennis-intro'; title.className='coach-programme-heading'; status.className='coach-status';
      status.textContent=programmeStatus(state); title.append(heading(def.name),status); intro.append(title,paragraph(displayObjective(def))); wrap.append(intro);
      if (settingsNotice) { const notice=paragraph(settingsNotice); notice.setAttribute('role','status'); wrap.append(notice); }
      if (locked) wrap.append(paragraph('Save or finish your current workout before changing programme settings. Your recorded work is safe.'));
      const plan=progressViews.section('Training plan','coach-settings-plan');
      const review=def.openEnded?null:controller.review();
      const durations=def.sessionTemplate.duration+' min by default; '+def.supportedDurations.filter(value=>value!==def.sessionTemplate.duration).join(', ')+' min also supported';
      if (isTennis()) {
        const config=state.currentTargets.programmeSettings, development=state.currentTargets.tennisDevelopment;
        readOnlyRows(plan,[['Training phase',development?.phase==='consolidation'?'Lighter training':'Building fitness'],
          ['Strength targets',state.anchors.length+' regular strength targets keep their progress when settings change']]);
        if (locked) readOnlyRows(plan,[['Training focus',tennisViews.focusName(config.focus)],['PickSetGo sessions per week',String(config.weeklyCoachFrequency)],
          ['Usual tennis playing days',config.usualPlayingDays.length?config.usualPlayingDays.map(day=>day.charAt(0).toUpperCase()+day.slice(1,3)).join(', '):'Irregular / no fixed days'],
          ['Typical tennis intensity',config.typicalSportIntensity.charAt(0).toUpperCase()+config.typicalSportIntensity.slice(1)],
          ['Training intent',config.intent==='event'?'Event · '+(config.significantEventLabel?config.significantEventLabel+' · ':'')+config.significantEventDate:'Ongoing development']]);
        else {
          const form=tennisViews.settingsForm(config);
          plan.append(form.wrap,button('Save tennis settings',async()=>{
            await controller.saveProgrammeSettings(form.read()); settingsNotice='Tennis settings saved.'; renderSettings();
          },true));
          if (def.eventPolicy) renderEventSettings(plan,state);
        }
      } else {
        const strength=!def.openEnded, frequency=def.recommendedFrequency, anchored=state.anchors.length>0;
        plan.append(paragraph('Set by the programme; these are not editable.'));
        readOnlyRows(plan,[
          ['Sessions per week',strength ? frequency.minSessionsPerWeek+'–'+frequency.maxSessionsPerWeek+' in development; '
            +def.maintenancePolicy.frequency.minSessionsPerWeek+'–'+def.maintenancePolicy.frequency.maxSessionsPerWeek+' in maintenance'
            : frequency.aimSessionsPerWeek ? 'Aim for '+frequency.aimSessionsPerWeek+'; '+frequency.minSessionsPerWeek+' is acceptable'
            : frequency.minSessionsPerWeek+'–'+frequency.maxSessionsPerWeek+' recommended'],
          ['Mode',strength ? (state.mode==='maintenance'?'Maintenance':'Development') : anchored ? 'Open-ended development · no maintenance mode' : 'Open-ended · no maintenance mode'],
          ...(strength ? [['Four-week block',review.due?'Block complete · review due':'Week '+Math.min(Math.ceil(def.nominalDurationDays/7),Math.floor(review.nominalProgress%def.nominalDurationDays/7)+1)
            +' of '+Math.ceil(def.nominalDurationDays/7)+' · aim for '+def.completionCriteria.blockMeaningfulSessionTarget+' sessions that count towards your programme']] : []),
          ...(def.doseTargets.directElbowActions ? [['Direct arm work',def.doseTargets.directElbowActions.flexion+' curl and '+def.doseTargets.directElbowActions.extension
            +' extension set equivalents over the last '+def.doseTargets.windowDays+' days']] : []),
          ['Session length',durations],
          ...(anchored ? [['Strength targets',state.anchors.length+' regular strength targets']] : [])]);
      }
      wrap.append(plan);
      if (def.externalActivityPolicy) wrap.append(usualActivities(current,locked));
      const manageSection=progressViews.section('Programme management','coach-settings-management');
      readOnlyRows(manageSection,[['Status',state.status==='paused'?(state.anchors.length?'Paused · targets and history preserved':'Paused · history preserved'):'Active']]);
      if (!locked) {
        const act=action=>async()=>{ await controller.manage(action); resetOptions(); settingsNotice=''; confirmingFinish=false; renderSettings(); };
        if (review?.due && state.status==='active') {
          manageSection.append(heading('Four-week review'),paragraph(review.meaningfulSessions+' sessions counted towards your programme this block'+(review.targetMet?' · Block target met':'')),
            button('Continue building',act('continue'),true),button('Move to maintenance',act('maintenance')));
        } else if (def.supportsMaintenanceMode!==false && !def.openEnded) {
          manageSection.append(button(state.mode==='maintenance'?'Return to development':'Move to maintenance',act(state.mode==='maintenance'?'development':'maintenance')));
        }
        manageSection.append(button(state.status==='paused'?'Resume':'Pause',act(state.status==='paused'?'resume':'pause')));
        if (!confirmingFinish) manageSection.append(button('Finish programme',()=>{confirmingFinish=true;renderSettings();el('coachSettingsContent').querySelector?.('.coach-finish-confirm button')?.focus?.();}));
        else {
          const confirm=document.createElement('div'); confirm.className='coach-finish-confirm'; confirm.setAttribute('role','group'); confirm.setAttribute('aria-label','Confirm finish programme');
          confirm.append(paragraph('Finish '+def.name+'? This ends the programme. '+(state.anchors.length?'Your targets and session history stay':'Your session history stays')+' saved, and you can start a new programme afterwards.'),
            button('Confirm finish programme',async()=>{ await controller.manage('finish'); resetOptions(); confirmingFinish=false; showScreen('coach'); render(); },true),
            button('Keep programme',()=>{confirmingFinish=false;renderSettings();}));
          manageSection.append(confirm);
        }
      }
      wrap.append(manageSection);
    }
    // Optional usual activities outside PickSetGo, shared Coach preferences edited in the
    // existing settings screen. Approximate planning context only: never sessions or credit.
    let activityDraft=null;
    function usualActivities(current, locked) {
      const wrap=progressViews.section('Usual activities (optional)','coach-settings-activities');
      const saved=current.externalPreferences?.usualExternalActivities || [];
      wrap.append(paragraph('Other activities you usually do each week, such as running, cycling or a sport. Approximate is fine. They gently guide which workouts Coach suggests and never count as PickSetGo sessions.'));
      if (!current.externalPreferences) wrap.append(paragraph('Your saved usual activities could not be read. Saving or clearing replaces them; nothing else is changed.'));
      if (locked) {
        readOnlyRows(wrap,saved.length ? saved.map(item=>[item.activityType,item.sessionsPerWeek+' per week']) : [['Usual activities','None added']]);
        return wrap;
      }
      if (!activityDraft) activityDraft=saved.map(item=>({activityType:item.activityType,sessionsPerWeek:String(item.sessionsPerWeek)}));
      const form=document.createElement('div'); form.className='coach-settings';
      activityDraft.forEach((item,index)=>{
        const row=document.createElement('fieldset'), legend=document.createElement('legend'); legend.textContent='Activity '+(index+1); row.append(legend);
        const name=document.createElement('input'); name.type='text'; name.maxLength=100; name.value=item.activityType;
        name.setAttribute('aria-label','Activity '+(index+1)+' name'); name.oninput=()=>{item.activityType=name.value;};
        const count=document.createElement('input'); count.type='number'; count.min='0'; count.step='any'; count.inputMode='decimal'; count.value=item.sessionsPerWeek;
        count.setAttribute('aria-label','Activity '+(index+1)+' sessions per week'); count.oninput=()=>{item.sessionsPerWeek=count.value;};
        const nameField=document.createElement('label'), countField=document.createElement('label'); nameField.className=countField.className='coach-setting';
        nameField.append(paragraph('Activity'),name); countField.append(paragraph('Usual sessions per week'),count);
        const remove=button('Remove',()=>{activityDraft.splice(index,1);renderSettings();});
        remove.setAttribute('aria-label','Remove activity '+(index+1)); row.append(nameField,countField,remove); form.append(row);
      });
      if (!activityDraft.length) form.append(paragraph('None added.'));
      const add=button('Add activity',()=>{activityDraft.push({activityType:'',sessionsPerWeek:''});renderSettings();});
      add.disabled=activityDraft.length>=16; form.append(add);
      form.append(button('Save usual activities',async()=>{
        const activities=activityDraft.filter(item=>item.activityType.trim() || String(item.sessionsPerWeek).trim()).map(item=>({
          activityType:item.activityType.trim(),sessionsPerWeek:Number(item.sessionsPerWeek)}));
        if (activities.some(item=>!item.activityType || String(item.sessionsPerWeek).trim()==='' || !Number.isFinite(item.sessionsPerWeek) || item.sessionsPerWeek<=0))
          throw new Error('Enter a name and a number of sessions per week above zero for each activity, or remove it.');
        if (new Set(activities.map(item=>item.activityType.toLowerCase())).size!==activities.length) throw new Error('Each activity can be listed once.');
        await controller.saveExternalActivityPreferences(activities); await controller.load();
        activityDraft=null; settingsNotice=activities.length?'Usual activities saved.':'Usual activities cleared.'; renderSettings();
      },true));
      if (saved.length || !current.externalPreferences) form.append(button('Clear usual activities',async()=>{
        await controller.clearExternalActivityPreferences(); await controller.load();
        activityDraft=null; settingsNotice='Usual activities cleared.'; renderSettings();
      }));
      wrap.append(form); return wrap;
    }
    function programmeStatus(state) {
      if (state.status==='paused') return 'Paused';
      if (sessionActive) return 'Workout in progress';
      if (isTennis()) return state.currentTargets.programmeSettings.intent==='event'?'Event preparation'
        : state.currentTargets.tennisDevelopment?.phase==='consolidation'?'Lighter training':'Building fitness';
      return state.mode==='maintenance'?'Maintenance':def.openEnded?'Ongoing':'Development';
    }
    function openProgress() { return root.openSharedProgress(); }
    function openProgrammeProgress() {
      renderProgress(); showScreen('coachProgress');
      el('coachProgress').querySelector?.('.back-btn')?.focus?.();
    }
    // One progress destination for every programme; only supported features render.
    function renderProgress() {
      const wrap=el('coachProgressContent'); wrap.innerHTML='';
      const current=controller.snapshot(), state=current.state;
      if (!state || state.status==='completed' || current.blocked) {
        wrap.append(paragraph('No active programme. Your saved history is retained.'));
        return;
      }
      def=root.GarageFitData.programmes[state.programmeDefinitionId][state.programmeDefinitionVersion];
      const now=new Date().toISOString(), history=root.GarageFitTrainingHistory.createHistory(current.results,catalogue);
      const plan=isTennis() && state.status==='active' && !sessionActive && !current.interruptedDraft ? controller.plan(options) : null;
      const intro=document.createElement('div'), title=document.createElement('div'), status=document.createElement('span');
      intro.className='coach-tennis-intro'; title.className='coach-programme-heading'; status.className='coach-status';
      status.textContent=programmeStatus(state); title.append(heading(def.name),status); intro.append(title);
      const phase=progressViews.section('Programme phase','coach-progress-phase');
      let hold=null;
      if (isTennis()) {
        const development=state.currentTargets.tennisDevelopment, config=state.currentTargets.programmeSettings;
        phase.append(paragraph('Training phase · '+(development?.phase==='consolidation'?'Lighter training':'Building fitness')
          +(plan?.rationale.priorities.phase?.phase==='consolidation' && development?.phase!=='consolidation'?' · lighter workout recommended next':'')));
        const event=root.GarageFitCoachTennisPolicy.eventHorizon({definition:def,state,today:{localDate:localDay(now)}});
        if (event) {
          phase.append(paragraph('Event · '+(event.label ? event.label+' · ' : '')+event.eventDate+' · '+(event.daysUntil<0?'date passed':event.daysUntil+' days away')),paragraph(tennisViews.eventMessage(event)),paragraph(tennisViews.eventNote));
          if (event.holdProgression) hold='Keep your usual resistance and reps while preparing for your event.';
        } else phase.append(paragraph('Ongoing training · no fixed end date'));
        phase.append(paragraph(config.weeklyCoachFrequency+' PickSetGo sessions per week · '+plural(state.meaningfulSessionsCompleted,'session')+' counted towards your programme'));
      } else if (def.openEnded) {
        const frequency=def.recommendedFrequency;
        phase.append(paragraph('Open-ended programme · '+(frequency.aimSessionsPerWeek ? 'aim for '+frequency.aimSessionsPerWeek+' sessions per week; '+frequency.minSessionsPerWeek+' is acceptable'
          : frequency.minSessionsPerWeek+'–'+frequency.maxSessionsPerWeek+' sessions per week')),
          paragraph(plural(state.meaningfulSessionsCompleted,'session')+' counted towards your programme'));
      } else {
        const review=controller.review(), length=def.nominalDurationDays, weeks=Math.ceil(length/7), target=def.completionCriteria.blockMeaningfulSessionTarget;
        const index=Math.floor(review.nominalProgress/length), counts=state.currentTargets.blockMeaningfulCounts;
        const blockStart=Date.parse(state.startedAt)+index*length*86400000;
        const inBlock=counts ? counts[index] || 0 : (state.recentSessionSummaries || []).filter(item=>item.meaningful
          && Date.parse(item.endedAt)>=blockStart && Date.parse(item.endedAt)<blockStart+length*86400000).length;
        const frequency=state.mode==='maintenance'?def.maintenancePolicy.frequency:def.recommendedFrequency;
        phase.append(paragraph(review.due ? 'Four-week block complete · '+review.meaningfulSessions+' of '+target+' sessions counted'+(review.targetMet?' · block target met':'')+' · review on Coach home'
          : 'Week '+Math.min(weeks,Math.floor(review.nominalProgress%length/7)+1)+' of '+weeks+' · '+inBlock+' of '+target+' sessions counted this block'),
          paragraph((state.mode==='maintenance'?'Maintenance':'Development')+' · '+frequency.minSessionsPerWeek+'–'+frequency.maxSessionsPerWeek+' sessions per week · '
            +plural(state.meaningfulSessionsCompleted,'session')+' counted towards your programme'));
      }
      if (state.status==='paused') phase.append(paragraph(state.anchors.length ? 'Paused · targets and history are preserved.' : 'Paused · history is preserved.'));
      // Strength targets exist only for programmes with stable anchors.
      wrap.append(intro,phase);
      if (state.anchors.length) wrap.append(progressViews.strengthTargets({state,history,holdReason:hold}));
      if (def.doseTargets.directElbowActions) wrap.append(progressViews.armsExposure({definition:def,state,history,now}));
      if (def.benchmarkPolicy) {
        // Three separate views of General Fitness progress; there is no combined fitness score.
        const policy=root.GarageFitCoachGeneralFitnessPolicy, evidence=controller.progressEvidence();
        wrap.append(progressViews.consistency({weeks:weeklyConsistency({definition:def,state,results:current.results,catalogue,now,weeks:def.benchmarkPolicy.consistencyWeeks})}),
          progressViews.balance({summary:policy.balanceSummary({definition:def,history:root.GarageFitTrainingHistory.createHistory(evidence.contextResults,catalogue),catalogue,now,incompleteContext:evidence.incompleteContext})}),
          progressViews.improvement({items:policy.benchmarkImprovement({definition:def,state,history:root.GarageFitTrainingHistory.createHistory(evidence.benchmarkResults,catalogue)}),
            interval:{days:def.benchmarkPolicy.minimumIntervalDays,minutes:def.benchmarkPolicy.minimumDurationMinutes}}));
      }
      if (isTennis()) {
        const pin=def.sportPolicy, policy=root.GarageFitSportCoverage.createPolicy(root.GarageFitData.sportCapabilityPolicies[pin.sportId][pin.version],catalogue);
        const summary=plan?.rationale.priorities.coverage || policy.summarize(history,{now,programmeInstanceId:state.programmeInstanceId,
          focus:state.currentTargets.programmeSettings.focus,equipment:options.equipment,smallSpace:def.contextPolicy?.homeSmallSpace});
        wrap.append(progressViews.capabilityGrid(summary));
      }
      if (def.sportReviewPolicy) {
        const review=controller.sportReview();
        if (review && (review.due || review.latestFeedback)) {
          const check=progressViews.section('Tennis check-in'); renderSportReview(check,review,renderProgress); wrap.append(check);
        }
      }
      wrap.append(progressViews.sessionHistory({state,results:current.results}));
    }
    function renderEventSettings(wrap, state) {
      const config=state.currentTargets.programmeSettings, details=document.createElement('div'); details.className='coach-settings-event';
      const now=new Date().toISOString(), localDate=localDay(now), expired=config.intent==='event' && config.significantEventDate<localDate;
      const saved=message=>{settingsNotice=message;renderSettings();};
      details.append(heading('Training intent and event'),
        paragraph(config.intent==='event' ? 'Preparing for '+(config.significantEventLabel || 'your event')+' · '+config.significantEventDate : 'Ongoing development'),
        paragraph('Choose the event you’re training for. Your usual playing days, strength targets and history stay on your plan.'));
      if (expired) { details.append(paragraph('Your event date has passed. Return to ongoing training or choose a new date. You don’t need to make up missed workouts.')); }
      const date=document.createElement('input'); date.type='date'; date.min=localDate;
      date.value=config.significantEventDate || ''; date.setAttribute('aria-label','Important event date');
      const label=document.createElement('input'); label.type='text'; label.maxLength=60;
      label.value=config.significantEventLabel || ''; label.setAttribute('aria-label','Event label (optional)');
      details.append(paragraph('Event date'),date,paragraph('Short label (optional)'),label,
        button(config.intent==='event'?'Save event changes':'Prepare for event',async()=>{
          await controller.saveProgrammeSettings({intent:'event',significantEventDate:date.value,significantEventLabel:label.value.trim() || null});saved('Event saved.');
        }));
      if (config.intent==='event') details.append(button(expired?'Return to ongoing development':'Cancel event preparation',async()=>{
        await controller.saveProgrammeSettings({intent:'ongoing',significantEventDate:null,significantEventLabel:null});saved('Returned to ongoing development.');
      }));
      wrap.append(details);
    }
    function renderSportReview(wrap, review, rerender=render) {
      if (review.latestFeedback) wrap.append(paragraph('Last sport check-in · '+new Date(review.latestFeedback.timestamp).toLocaleDateString()
        +' · movement: '+review.latestFeedback.movement+', endurance: '+review.latestFeedback.endurance+', comfort: '+review.latestFeedback.comfort
        +'. How tennis feels can guide your plan. Your exercise progress comes from what you record.'));
      if (!review.due) return;
      const details=document.createElement('details'), summary=document.createElement('summary');
      summary.textContent='Optional tennis progress check-in'; details.append(summary,
        paragraph('How has tennis felt lately? No recent tennis experience can be Not sure. If tennis felt worse, Coach can suggest a lighter workout and keep your usual targets. This check-in doesn’t assess injuries.'));
      const answers={movement:'unsure',endurance:'unsure',comfort:'unsure'};
      [['movement','Court movement'],['endurance','Match endurance'],['comfort','Physical comfort']].forEach(([key,label]) => {
        const select=document.createElement('select'); select.setAttribute('aria-label',label);
        [['unsure','Not sure'],['better','Better'],['same','Same'],['worse','Worse']].forEach(([value,text]) => {
          const option=document.createElement('option'); option.value=value; option.textContent=text; select.append(option);
        });
        select.value='unsure'; select.onchange=()=>{answers[key]=select.value;}; details.append(paragraph(label),select);
      });
      const save=async response=>{await controller.saveSportReview(response);rerender();};
      details.append(button('Save tennis check-in',()=>save(answers)),button('Skip check-in',()=>save(null)));
      wrap.append(details);
    }
    function overview() { overviewOpen = true; overviewView(); if (onViewChange) onViewChange(); }
    // Top-left back to the programme list; selection and programme state are untouched.
    function overviewHeader(title) {
      const header = document.createElement('header'), back = document.createElement('button'), name = document.createElement('h1'), spacer = document.createElement('span');
      header.className = 'page-header'; back.type = 'button'; back.className = 'back-btn'; back.textContent = '←'; back.setAttribute('aria-label', 'Back to Coach programmes');
      back.onclick = () => run(backFromOverview); name.textContent = title; spacer.className = 'header-spacer'; header.append(back, name, spacer); return header;
    }
    function backFromOverview() { render(); }
    // Setup-only facts reuse the existing neutral tiles; labels carry the meaning.
    function setupFacts(frequency, frequencyHelp) {
      const grid=document.createElement('div'); grid.className='coach-progress-grid coach-setup-facts';
      [[frequency,frequencyHelp],[def.sessionTemplate.duration+' min default','Adjustable for each session']].forEach(([value,label])=>{
        const tile=document.createElement('div'); tile.className='coach-progress-tile';
        tile.append(text('strong','coach-progress-card-title',value),paragraph(label)); grid.append(tile);
      });
      return grid;
    }
    function setupHelp(label, copy) {
      const details=document.createElement('details'); details.className='coach-help coach-setup-help';
      details.append(text('summary','',label),paragraph(copy)); return details;
    }
    function overviewView() {
      el('coachContent').classList.remove('coach-programme-selection');
      if (isTennis()) { tennisOverview(); return; }
      const assessment=controller.assess(def,getEquipment()), wrap=el('coachContent'); wrap.innerHTML='';
      if (!def.anchorSelectionPolicy) {
        const frequency=def.recommendedFrequency;
        const facts=setupFacts(frequency.minSessionsPerWeek+'–'+frequency.maxSessionsPerWeek+' sessions per week','Recommended, not obligatory');
        const families=document.createElement('section'); families.className='coach-progress-section';
        const heading=document.createElement('h2'); heading.textContent=def.resistanceDayPolicy ? 'Seven ways to move' : 'Six ways to move';
        const grid=document.createElement('div'); grid.className='coach-progress-grid';
        def.familyBalancePolicy.families.forEach(item=>{
          const family=familyDefinition(item.workoutFamilyId,item.workoutFamilyVersion);
          const tile=document.createElement('div'); tile.className='coach-progress-card';
          const control=document.createElement('button'); control.type='button'; control.className='coach-progress-card-button';
          const label=document.createElement('span'); label.className='coach-progress-card-title'; label.textContent=family.name;
          const detail=document.createElement('div'); detail.className='coach-progress-detail'; detail.id='coach-family-'+family.id;
          detail.hidden=true; detail.append(paragraph(root.GarageFitWorkoutFamilies.getDescription(family.id)));
          control.setAttribute('aria-controls',detail.id); control.setAttribute('aria-expanded','false');
          control.append(label,text('span','coach-progress-card-line','Show details'));
          control.onclick=()=>{detail.hidden=!detail.hidden;control.setAttribute('aria-expanded',String(!detail.hidden));control.children[1].textContent=detail.hidden?'Show details':'Hide details';};
          tile.append(control,detail); grid.append(tile);
        });
        families.append(heading,grid);
        wrap.append(overviewHeader(def.name),paragraph('Build strength, fitness and confidence with a varied mix of workouts.'),facts,families);
        if (def.benchmarkPolicy) {
          const panel=document.createElement('section'); panel.className='coach-progress-tile coach-setup-benchmark';
          const heading=document.createElement('strong'); heading.textContent='Optional progress checks';
          panel.append(heading,paragraph('Around every four weeks, a short benchmark may be offered in a suitable Strength & Control session. Take it or skip it — your choice.'));
          wrap.append(panel);
        }
        wrap.append(paragraph('Train at your pace. Pause or finish whenever you choose.'));
        if (assessment.status==='infeasible') wrap.append(paragraph('Blocked · '+conflictText(assessment.conflicts)));
        wrap.append(button('Set up usual equipment',() => root.openEquipment('coach')));
        if (assessment.status!=='infeasible') wrap.append(button('Start programme',async () => {
          const started=await controller.start(def,getEquipment());
          if (!started.state) { wrap.append(paragraph(conflictText(started.assessment.conflicts))); return; }
          resetOptions(); render();
        },true));
        return;
      }
      const arms=!!def.doseTargets.directElbowActions;
      const anchor=def.anchorSelectionPolicy.requirements[0];
      wrap.append(overviewHeader(def.name),paragraph(arms ? def.objective+'. Keep building at your own pace.' : def.objective+' in a four-week block.'),
        setupFacts(def.recommendedFrequency.minSessionsPerWeek+'–'+def.recommendedFrequency.maxSessionsPerWeek+' sessions per week',arms ? 'Aim for 3; 2 is acceptable' : 'Recommended weekly rhythm'),
        paragraph(arms ? 'Curl and extension work comes first, alongside whole-body training.' : 'Squat · Push · Pull — core strength work, supported by whole-body training.'),
        setupHelp('How progression works',arms
          ? 'Build from 3 × 8 to 3 × 12 reps, then confirm more resistance. Over any 7 days, aim for the equivalent of 9 curl sets and 9 extension sets. Partial sets can contribute. Other exercises keep the rest of your body working.'
          : 'Keep familiar strength exercises, starting at '+anchor.targetSets+' × '+anchor.target.maxReps+' reps. Build reps, then confirm more resistance. Aim for '+def.completionCriteria.blockMeaningfulSessionTarget+' sessions that count towards your programme over four weeks. Record work from the main part of a workout for it to count.'),
        paragraph('Pause or finish whenever you choose.'),
        paragraph(assessment.status==='infeasible'?'Blocked · '+conflictText(assessment.conflicts):assessment.status==='partially-feasible'?'Your equipment covers the main strength exercises. Coach may adjust the extras.':'Your equipment supports this programme.'),
        button('Set up usual equipment',() => root.openEquipment('coach')));
      if (assessment.status!=='infeasible') wrap.append(button('Start programme',async () => {
        const started=await controller.start(def,getEquipment());
        if (!started.state) { wrap.append(paragraph(conflictText(started.assessment.conflicts))); return; }
        resetOptions(); render();
      },true));
    }
    function tennisOverview() {
      const wrap=el('coachContent'); wrap.innerHTML='';
      const defaults=Model().createProgrammeSettings(def.defaultProgrammeSettings);
      const form=tennisViews.settingsForm(defaults,{includeEvent:!!def.eventPolicy,localDate:localDay(new Date().toISOString())});
      wrap.append(overviewHeader(def.name),paragraph('Build balanced conditioning for tennis, around your time on court.'),
        setupFacts(defaults.weeklyCoachFrequency+' sessions per week default','Choose 1–3 in the settings below'),
        paragraph('Strength · Movement · Conditioning · Stability'),
        setupHelp('How training fits your tennis',def.movementFamilyPolicy
          ? 'Strength sessions build familiar knee, hinge, push and pull work from 2 × 6 to 2 × 10 reps. Movement sessions use footwork, balance and athletic drills with recovery. Lighter and pre-event days use a controlled alternative. Completed exercise work is not proof of improved tennis skill.'
          : 'Strength work builds from 2 × 6 to 2 × 10 reps. Each session selects the targets that fit your time.'),form.wrap);
      const assessment=controller.assess(def,getEquipment(),defaults), feasibility=paragraph('');
      const showAssessment=value=>{feasibility.textContent=value.status==='infeasible'?'Equipment needs attention · '+conflictText(value.conflicts)
        : 'Your equipment covers all four strength areas. Coach checks what fits whenever you choose a shorter workout.';};
      showAssessment(assessment); wrap.append(feasibility,button('Set up usual equipment',()=>root.openEquipment('coach')));
      if (assessment.status!=='infeasible') wrap.append(button('Start programme',async()=>{
        const config=Model().updateProgrammeSettings(defaults,form.read()), checked=controller.assess(def,getEquipment(),config);
        showAssessment(checked); if (checked.status==='infeasible') return;
        const started=await controller.start(def,getEquipment(),config);
        if (!started.state) {
          feasibility.textContent=conflictText(started.assessment.conflicts)+' Your choices have been kept here; choose ongoing training or adjust the event date if today’s work cannot fit.';
          return;
        }
        lastSaved=''; resetOptions(); render();
      },true));
      wrap.append(paragraph('History is local to this browser and device. Coach uses the work you record to track your progress.'));
    }
    function prepare() {
      previewEditing = false; delete disclosureOpen['preview-why'];
      const preview=controller.previewToday(options);
      if (preview.status==='infeasible') { showBlocked(preview); return; }
      renderPreview(preview);
    }
    function showBlocked(preview) {
        if (preview.plan.conflicts.some(item => item.code === 'tennis-rest-recommended')) {
          el('coachContent').append(paragraph(preview.plan.rationale.priorities.adaptation?.classification==='rest'
            ? rationale(preview.plan) : conflictText(preview.plan.conflicts))); return;
        }
        el('coachContent').append(paragraph('Blocked · '+conflictText(preview.plan.conflicts)));
        controller.snapshot().state.anchors.forEach(anchor => el('coachContent').append(button('Substitute '+catalogue[anchor.exerciseId].name,() => showSubstitutes(anchor.requirementId,preview.today))));
    }
    function text(tag, className, value) { const node=document.createElement(tag); node.className=className; node.textContent=value; return node; }
    function rowControl(label, accessibleName, action) {
      const node=button(label,action); node.className='swap-btn'; node.setAttribute('aria-label',accessibleName); return node;
    }
    // Generator protocol label plus the rest the player will actually give.
    function blockLabel(block,workout) {
      if(workout?.workoutFamilyId==='full-body-challenges'&&workout.workoutFamilyVersion===2)
        return root.GarageFitWorkoutPreview.protocolLabel(block,workout);
      if (workout?.emphasis==='directional-power') {
        if (block.familyContext?.role==='power') {
          const sets=block.prescription.rounds, rest=root.GarageFitGenerator.resolvedOccurrences(block)[0]?.restAfter;
          return sets===1?'Swing rehearsal':sets+' swing sets · '+rest+' sec rest between sets';
        }
        return root.GarageFitWorkoutPreview.protocolLabel(block);
      }
      // A superset label already names its changeover and post-pair rest.
      const rest=block.protocol==='rounds' && block.prescription.rounds>1 ? block.prescription.roundRestSeconds+' sec rest between rounds' : null;
      return [root.GarageFitWorkoutPreview.protocolLabel(block),rest].filter(Boolean).join(' · ');
    }
    // Strength target rows show sets, the performed quantity and Coach load guidance.
    function targetPrescription(exercise, block) {
      const planned=exercise.coachAnchor.plannedTarget, sets=planned.targetSets;
      const quantity=block.protocol==='timed_intervals' ? block.prescription.workSeconds+' sec' : root.GarageFitWorkoutPreview.formatPrescription({...exercise,load:null});
      const load=planned.suggestedLoad!=null ? planned.suggestedLoad+' '+planned.loadUnit+(planned.loadInterpretation==='per-item'?' each':' total') : exercise.load;
      return (sets ? sets+(sets===1?' set':' sets')+' × ' : '')+quantity+(load ? ' · '+load : '');
    }
    function effortCue(anchor, context) {
      if (anchor.plannedTarget.progressionIntent === 'Hold established resistance and reps for event preparation; leave comfortable reps in reserve')
        return 'Keep your usual resistance and reps, and finish each set with reps to spare.';
      const reserve=context.repsInReserve ?? context.essentialConstraints?.repsInReserve;
      return anchor.plannedTarget.progressionIntent || (reserve ? 'Leave about '+reserve+' reps in reserve' : null);
    }
    // Generator-style preview: the same section, block and row primitives, with a
    // small Strength target label for stable programme anchors and one Edit mode.
    function renderPreview(preview) {
      const ui=root.GarageFitWorkoutPreview, wrap=el('coachPreviewContent'); wrap.innerHTML='';
      const workout=preview.workout, prescription=preview.plan.prescription, context=prescription.programmeContext, state=controller.snapshot().state;
      const stable=new Set(state.anchors.map(anchor=>anchor.requirementId));
      const messages=previewMessages({plan:preview.plan,workout,state,catalogue});
      // The delivered workout's own family and style, never the planned or requested one.
      const identity=root.GarageFitCoachProgressUI.workoutIdentity(workout);
      const header=document.createElement('div'); header.className='coach-preview-header';
      header.append(text('div','preview-kicker',[prescription.duration+' min',programmeStatus(state),identity && prescription.difficulty==='easy' ? 'Easy' : null].filter(Boolean).join(' · ')),
        text('h2','preview-rounds',context.roleLabel || identity?.label || def.name));
      if (workout.emphasis==='directional-power') {
        const loaded=workout.familyStyleId==='loaded-power', constraints=workout.familyConstraints;
        const swing=catalogue['kettlebell-swing'];
        const reason=loaded?'Practise kettlebell swing sets with recovery between sets. Use a familiar, comfortable weight.'
          : !root.GarageFitGenerator.requirementsMet(swing,preview.today.equipment)?'A kettlebell is needed for swing sets.'
          : workout.difficulty==='easy'?'Easy uses controlled movement.'
          : constraints.excludedImpact?.includes(swing.impact)||constraints.excludedExerciseIds?.includes(swing.id)?'Today’s restrictions rule out swings.'
          : !constraints.technicalPowerConfirmed?'Swing suitability was not confirmed for this workout.'
          : 'Swings and their preparation could not fit today’s options.';
        header.append(text('p','equipment-note coach-preview-purpose',loaded?'Loaded power':'Directional foundations'));
        const status=text('p','coach-preview-status',reason);
        status.setAttribute('role','status'); header.append(status);
      } else if (identity) header.append(text('p','equipment-note coach-preview-purpose',root.GarageFitWorkoutFamilies.getDescription(workout.workoutFamilyId)));
      const kit = text('p','equipment-note',''), timeline=buildTimeline(workout);
      const preparation = preparationPreview?.(kit,timeline.find(phase => phase.kind === 'exercise')?.exercise,preview.today.equipment);
      if (kit.textContent) header.append(kit);
      // #449: Before you start, from the plan's own played exercises after every adjustment or swap.
      const setup=text('p','equipment-note workout-setup-preview hidden','');
      setup.setAttribute('role','status');
      if (ui.setupNotice(setup,ui.timelineExercises(timeline)).length) header.append(setup);
      wrap.append(header);
      messages.status.forEach(message => { const node=text('p','coach-preview-status',message); node.setAttribute('role','status'); wrap.append(node); });
      messages.notices.forEach(message => wrap.append(text('p','coach-preview-notice',message)));
      // An optional benchmark is described once, plainly, and can be skipped measurement by measurement.
      if (workout.main.blocks.some(block=>block.benchmark)) wrap.append(text('p','coach-preview-notice','Optional benchmark first: one set each of a few bodyweight exercises, repeated about every four weeks so you can compare. Skip any of it from the player; nothing is owed.'));
      function section(title, list) {
        const node=document.createElement('section'); node.className='coach-preview-section';
        node.append(ui.sectionHeading(title),list); wrap.append(node);
      }
      // One shared training-section reading (#242): a specialist family's preparation/finish blocks
      // are listed and timed as Warm-up/Cool-down; sections without work are not shown.
      const sectionPlan=root.GarageFitGenerator.trainingSectionPlan(workout), blocks=workout.main.blocks;
      function blockRows(list, block, index) {
        const where=sectionPlan.blocks[index];
        list.append(ui.blockHeading({index:where.position,total:where.count,section:where.section,prescription:(block.benchmark ? 'Optional benchmark · ' : '')+blockLabel(block,workout)}));
        block.exercises.forEach((exercise,exerciseIndex) => {
          ui.appendSetupTransitions(list,workout,{section:'main',blockIndex:index,exerciseIndex});
          const anchor=exercise.coachAnchor, target=!!anchor && stable.has(anchor.requirementId), controls=[];
          if (previewEditing && target) {
            controls.push(rowControl('Substitute','Substitute '+exercise.name,() => showSubstitutes(anchor.requirementId,preview.today)));
            if (preview.today.anchorSubstitutions?.[anchor.requirementId]) controls.push(rowControl('Restore','Restore prescribed exercise for '+exercise.name,() => {
              const revised=controller.restore(anchor.requirementId); options={...revised.today};
              if (!revised.workout) { previewEditing=false; showScreen('coach'); render(); showBlocked(revised); return; }
              renderPreview(revised);
            }));
          } else if (previewEditing && !block.benchmark && block.familyContext?.role!=='power' && (!anchor || anchor.importance!=='required')) {
            controls.push(rowControl('Swap','Swap '+exercise.name,() => { root.GarageFitGenerator.swap(workout,index,exerciseIndex,{catalogue,equipment:preview.today.equipment}); renderPreview(preview); }));
          }
          list.append(ui.exerciseRow({index:exerciseIndex,marker:ui.supersetMarker(block,exerciseIndex),name:exercise.name,
            prescription:block.benchmark ? 'As many controlled reps as you can' : ui.occurrenceTargetLabel(block,exerciseIndex)||(target ? targetPrescription(exercise,block) : block.protocol==='emom' ? ui.emomTargetLabel(block,exerciseIndex) : block.protocol==='timed_intervals' ? block.prescription.workSeconds+' sec' : ui.formatPrescription(exercise)),
            targetLabel:target ? 'Strength target' : block.benchmark ? 'Optional benchmark' : null, instruction:catalogue[exercise.id]?.instruction,exerciseId:exercise.id,
            cue:[target ? effortCue(anchor,context) : block.benchmark ? 'Record your reps in the player, or skip' : null,...(exercise.timedCues || []).map(cue=>cue.text)].filter(Boolean).join(' · '),controls}));
        });
      }
      function phase(title, key) {
        const part=workout[key], owned=sectionPlan.blocks.filter(item=>item.section===key);
        if ((!part || !part.exercises.length) && !owned.length) return;
        const list=text('ol','preview-list','');
        (part ? part.exercises : []).forEach((exercise,index) => {
          ui.appendSetupTransitions(list,workout,{section:key,exerciseIndex:index});
          const controls=[];
          if(workout.emphasis&&previewEditing&&['warmup','rampup'].includes(key)) {
            const swap=rowControl('Swap','Swap '+exercise.name,()=>{
              root.GarageFitGenerator.swapPreparation(workout,key,index,{catalogue,equipment:preview.today.equipment}); renderPreview(preview);
            });
            swap.setAttribute('data-coach-preparation-swap',key+':'+index);
            controls.push(swap);
          }
          list.append(ui.exerciseRow({index,name:exercise.name,prescription:ui.formatPrescription(exercise),instruction:catalogue[exercise.id]?.instruction,exerciseId:exercise.id,controls}));
        });
        owned.forEach(item => blockRows(list,blocks[item.blockIndex],item.blockIndex));
        section(title+' · '+ui.sectionDurationLabel(sectionPlan.seconds[key]),list);
      }
      phase('Warm-up','warmup'); phase('Ramp-up','rampup');
      const main=text('ol','preview-list',''), mainBlocks=sectionPlan.blocks.filter(item=>item.section==='main');
      mainBlocks.forEach(item => blockRows(main,blocks[item.blockIndex],item.blockIndex));
      section('Main workout · '+mainBlocks.length+' block'+(mainBlocks.length===1?'':'s'),main);
      phase('Cool-down','cooldown');
      wrap.append(text('div','preview-estimate','≈'+Math.round(workout.estimatedSeconds/60)+' min total'));
      if (previewEditing && stable.size) wrap.append(paragraph('Strength target substitutions are just for today. Replanning may change supporting exercises; review the revised workout before starting.'));
      const why=document.createElement('details'), summary=text('summary','','Why this workout?'); why.className='generator-options coach-why';
      const reason=rationale(preview.plan,workout).trim();
      why.append(summary,paragraph(reason.charAt(0).toUpperCase()+reason.slice(1)+(/[.!?]$/.test(reason)?'':'.')),...messages.why.map(paragraph));
      if (isTennis()) why.append(...tennisViews.coverageSummary(preview.plan.rationale.priorities.coverage).map(paragraph));
      retainDisclosure(why,'preview-why'); wrap.append(why);
      const actions=document.createElement('div'); actions.className='preview-actions coach-preview-actions';
      const edit=button(previewEditing?'Done Editing':'Edit Workout',() => { previewEditing=!previewEditing; renderPreview(preview); el('coachPreviewContent').querySelector('.coach-preview-actions button').focus(); });
      edit.className='preview-regenerate'; edit.setAttribute('aria-pressed',String(previewEditing));
      const start=button('Start workout',async () => { const tracker=await controller.begin(); sessionSetups={}; sessionActive=true; await play(workout,tracker,preview.today.equipment,preparation); },true);
      start.className='preview-start';
      actions.append(edit,start);
      wrap.append(actions); showScreen('coachPreview');
      root.garageFitWorkoutDiagnostics?.capture(workout,{source:'Coach',programme:def.name,programmeVersion:def.version,sessionRole:prescription.sessionRole,variationPreference:prescription.variationPreference,equipment:preview.today.equipment});
    }
    function showSubstitutes(requirementId, context) {
      const wrap=el('coachSubstituteContent'); wrap.innerHTML='';
      wrap.append(paragraph('This change is just for today. Your usual exercise and its progress stay the same. We’ll track the replacement separately.'));
      const anchor=controller.snapshot().state.anchors.find(item=>item.requirementId===requirementId);
      const alternatives=controller.alternatives(requirementId,context).filter(id=>id!==anchor.exerciseId);
      alternatives.forEach(id => wrap.append(button(catalogue[id].name,() => {
        const preview=controller.substitute(requirementId,id,context); options={...preview.today};
        if (!preview.workout) {showScreen('coach');render();showBlocked(preview);return;} renderPreview(preview);
      })));
      if (!alternatives.length) wrap.append(paragraph('No compatible alternative is available. Restore equipment or adjust today’s options.'));
      wrap.append(button('Cancel',backFromSubstitute));
      showScreen('coachSubstitute');
    }
    function backFromSubstitute() {
      const preview=controller.snapshot().preview;
      if (preview) renderPreview(preview); else { showScreen('coach'); render(); }
    }
    async function manage(action) { await controller.manage(action); resetOptions(); render(); }
    function isProgressionAnchor(phase) {
      const anchor=phase && phase.kind==='exercise' && phase.section==='main' && phase.protocol==='rounds' && !phase.variableTarget && !phase.timed && phase.exercise.coachAnchor;
      const state=controller.snapshot().state;
      return anchor && anchor.importance==='required' && state && state.anchors.some(item=>item.requirementId===anchor.requirementId);
    }
    // An embedded optional benchmark (#192): an unloaded one-set rep measurement. It reuses the anchor
    // actuals panel; only reps the user enters and an explicitly confirmed setup are recorded.
    function isBenchmarkPhase(phase) {
      return !!phase && phase.kind==='exercise' && phase.section==='main' && phase.protocol==='rounds' && !phase.timed && !!phase.benchmark;
    }
    function isPowerSet(phase) {
      return phase?.kind==='exercise' && !phase.timed && phase.familyContext?.workoutFamilyVersion===7
        && phase.familyContext.role==='power' && phase.trainingSection!=='rampup';
    }
    function renderPowerSet(phase, tracker) {
      const actual=tracker.outcome(phase.occurrenceId)?.sets?.[0];
      activeResistance={powerSet:true};
      el('coachResistanceSetup').classList.add('hidden');
      el('coachNumericLoad').classList.add('hidden');
      el('coachAnchorPlanned').textContent='Use a familiar weight. Stop the set if your form changes.';
      el('coachActualReps').value=actual?.reps ?? '';
      el('coachAnchorEdit').open=false;
      updateActualSummary();
    }
    function renderBenchmark(phase, tracker) {
      const benchmark=phase.benchmark, existing=tracker.outcome(phase.occurrenceId), actual=existing && existing.sets && existing.sets[0];
      activeResistance={requirementId:'benchmark:'+benchmark.benchmarkId, setup:benchmark.setupId, numericLoad:false, ready:false, benchmark:true};
      el('coachResistanceSetup').classList.remove('hidden'); el('coachNumericLoad').classList.add('hidden');
      el('coachHarderSetupLabel').classList.add('hidden'); el('coachHarderSetup').checked=false;
      el('coachSameSetupText').textContent='I did this with bodyweight only, no added load';
      el('coachSameSetup').checked=!!(actual && actual.resistanceSetup);
      el('coachAnchorPlanned').textContent='Optional benchmark · do as many controlled reps as you can in one set, then enter them. Skip it any time; nothing is owed.';
      el('coachActualReps').value=actual && actual.reps!==undefined && actual.reps!==null ? actual.reps : '';
      el('coachAnchorEdit').open=true; updateActualSummary();
    }
    function renderAnchor(phase, tracker) {
      const benchmark=sessionActive && isBenchmarkPhase(phase), power=sessionActive && isPowerSet(phase);
      const anchor=!benchmark && sessionActive && isProgressionAnchor(phase) && phase.exercise.coachAnchor;
      el('coachAnchorLog').classList.toggle('hidden',!anchor && !benchmark && !power);
      el('coachAnchorLog').setAttribute('aria-label',power?'Swing set result':'Anchor result');
      el('coachAnchorEdit').querySelector('summary').textContent=power?'Record swing reps':'Edit result';
      el('coachSkipBtn').classList.toggle('hidden',!sessionActive || !phase || phase.kind!=='exercise' || phase.timed);
      el('coachSameSetupText').textContent='I used the same resistance setup';
      if (benchmark) { renderBenchmark(phase,tracker); return; }
      if (power) { renderPowerSet(phase,tracker); return; }
      if (!anchor) return;
      const preview=controller.snapshot().preview, resistance=preview.plan.prescription.programmeContext.anchorResistance;
      activeResistance=resistance && resistance[anchor.requirementId] ? {...resistance[anchor.requirementId],requirementId:anchor.requirementId, prescriptionId:preview.plan.prescription.prescriptionId} : null;
      const setup=activeResistance && !activeResistance.numericLoad;
      el('coachResistanceSetup').classList.toggle('hidden',!setup);
      el('coachNumericLoad').classList.toggle('hidden',!!setup);
      el('coachSameSetup').checked=false; el('coachHarderSetup').checked=false;
      el('coachHarderSetupLabel').classList.toggle('hidden',!setup || !activeResistance.ready);
      const planned=anchor.plannedTarget, existing=tracker.outcome(phase.occurrenceId), actual=existing && existing.sets && existing.sets[0];
      el('coachAnchorPlanned').textContent='Planned: '+phase.exercise.prescription.value+' reps'+(planned.suggestedLoad!==undefined?' at '+planned.suggestedLoad+' '+planned.loadUnit+(planned.loadInterpretation==='per-item'?' each':' total'):' · confirm your actual load when known');
      el('coachActualReps').value=actual && actual.reps!==undefined?actual.reps:phase.exercise.prescription.value;
      el('coachActualLoad').value=actual && actual.load!==undefined?actual.load:planned.suggestedLoad ?? '';
      el('coachLoadUnit').value=actual && actual.loadUnit || planned.loadUnit || 'kg';
      el('coachLoadInterpretation').value=actual && actual.loadInterpretation || planned.loadInterpretation || ((phase.exercise.equipment || []).some(group=>group.includes('dumbbells'))?'per-item':'total');
      el('coachAnchorEdit').open=false; updateActualSummary();
    }
    function actualSet() {
      const reps=el('coachActualReps').value, load=el('coachActualLoad').value;
      const set={reps: reps===''?null:Number(reps), load:load===''?null:Number(load)};
      if (activeResistance?.powerSet) {
        set.load=null;
      } else if (activeResistance && activeResistance.benchmark) {
        set.load=null;
        if (el('coachSameSetup').checked) set.resistanceSetup=activeResistance.setup;
      } else if (activeResistance && !activeResistance.numericLoad) {
        set.load=null;
        if (el('coachSameSetup').checked || el('coachHarderSetup').checked) set.resistanceSetup=el('coachHarderSetup').checked
          ? activeResistance.prescriptionId : sessionSetups[activeResistance.requirementId] || activeResistance.setup;
      }
      if (set.reps!==null && (!Number.isInteger(set.reps)||set.reps<0) || set.load!==null && (!Number.isFinite(set.load)||set.load<0)) throw new Error('Enter non-negative actual reps and load, or leave unknown values blank.');
      if (set.load!==null) Object.assign(set,{loadUnit:el('coachLoadUnit').value,loadInterpretation:el('coachLoadInterpretation').value});
      return set;
    }
    function updateActualSummary() {
      try { const set=actualSet();
        if (activeResistance?.powerSet) {
          el('coachActualSummary').textContent=set.reps===null?'Enter your reps to confirm the set. Blank keeps the count unknown.'
            : set.reps===0?'Zero reps will be recorded as skipped.':set.reps+' actual reps';
          return;
        }
        if (activeResistance && activeResistance.benchmark) { el('coachActualSummary').textContent='Optional benchmark · Next records: '+(set.reps===null?'reps not entered, so nothing to compare':set.reps+' reps')
          +(set.resistanceSetup?' · bodyweight setup confirmed':set.reps===null?'':' · setup not confirmed, so it cannot be compared'); return; }
        el('coachActualSummary').textContent='Next confirms: '+(set.reps===null?'unknown reps':set.reps+' reps')+' · '+(activeResistance && !activeResistance.numericLoad ? set.resistanceSetup?'resistance setup confirmed':'setup not confirmed, so your target stays the same' : set.load===null?'load unknown':set.load+' '+set.loadUnit+(set.loadInterpretation==='per-item'?' each':' total')); } catch(error) { el('coachActualSummary').textContent=error.message; }
    }
    async function record(phase, tracker, action, elapsed) {
      if (busy) return false; return run(async () => {
        if (!phase || phase.kind!=='exercise') return true;
        if (phase.timed) await tracker.recordTimed(phase.occurrenceId,{plannedSeconds:phase.seconds,elapsedSeconds:elapsed});
        else if (action==='skip' || ['emom','ladder','pyramid','complex','density','amrap'].includes(phase.protocol) && action!=='done') await tracker.recordSkip(phase.occurrenceId);
        else if (isBenchmarkPhase(phase) && sessionActive) {
          // Done records exactly what was entered: blank reps or an unconfirmed setup stay unknown.
          const set=actualSet(); await tracker.recordAnchor(phase.occurrenceId,{status:'completed',sets:[set],targetAchieved:null});
        }
        else if (isPowerSet(phase) && sessionActive) {
          const {reps}=actualSet();
          if (reps===0) await tracker.recordSkip(phase.occurrenceId);
          else if (reps===null) await tracker.recordPartial(phase.occurrenceId,{note:'Reps not recorded'});
          else if (reps<phase.plannedPrescription.value) await tracker.recordPartial(phase.occurrenceId,{sets:[{reps}]});
          else await tracker.recordDone(phase.occurrenceId,{sets:[{reps}]});
        }
        else if (isProgressionAnchor(phase)) { const set=actualSet(); await tracker.recordAnchor(phase.occurrenceId,{status:'completed',sets:[set],targetAchieved:set.reps===null?null:set.reps>=phase.exercise.prescription.value}); if (set.resistanceSetup) sessionSetups[activeResistance.requirementId]=set.resistanceSetup; }
        else await tracker.recordDone(phase.occurrenceId);
        return true;
      });
    }
    function showEnd(kind, seconds) {
      stopPlayer(); endKind=kind; endSeconds=seconds;
      const current=controller.snapshot(), work=current.interruptedDraft?current.interruptedDraft.occurrenceOutcomes:root.coachPlayerTracker().performedWork();
      const count=work.filter(item=>['completed','partial'].includes(item.status)).length;
      el('coachResultSummary').textContent=count+' exercise '+(count===1?'entry':'entries')+' recorded. A session counts towards your programme only if the recorded work meets its requirements.';
      showScreen('coachResult');
    }
    async function saveFeedback(value) {
      await run(async () => { const result=await controller.finish(endKind,{difficulty:value},endSeconds); sessionActive=false;
        const stableIds=new Set(controller.snapshot().state.anchors.map(anchor=>anchor.requirementId));
        const recorded=result.anchorResults.filter(item=>item.status!=='skipped' && !item.requirementId.startsWith('benchmark:') && (!isTennis() || stableIds.has(item.requirementId))).length;
        const measured=result.anchorResults.filter(item=>item.requirementId.startsWith('benchmark:') && item.status==='completed' && item.sets && item.sets.some(set=>set.reps!==null && set.reps!==undefined)).length;
        const identity=root.GarageFitCoachProgressUI.workoutIdentity(result);
        lastSavedStatus=result.finalStatus;
        const status=result.finalStatus==='completed'?'Completed':result.finalStatus==='partial'?'Partially completed':'Not started';
        lastSaved=result.finalStatus==='abandoned'?'Session saved · Ended early.'
          : stableIds.size ? 'Session saved · '+status+' · '+plural(recorded,'strength target')+' logged'
          : ['Session saved',status,identity?.label,measured ? plural(measured,'benchmark')+' logged' : null].filter(Boolean).join(' · ');
        resetOptions(); showScreen('coach'); render(); if(onSessionSaved)await onSessionSaved(result); });
    }
    return {open, overview, controller, renderAnchor, record, showEnd, saveFeedback, updateActualSummary,
      isActive: () => sessionActive, isBusy: () => busy, run, backFromSubstitute, backFromOverview, inOverview: () => overviewOpen, openProgress, openProgrammeProgress,
      progressContext: async () => {await initialisation;const state=controller.snapshot().state;return state?{state,definition:root.GarageFitData.programmes[state.programmeDefinitionId]?.[state.programmeDefinitionVersion]}:null;}, openSettings, back: () => {previewEditing=false;showScreen('coach');render();},
      init: () => { initialisation=run(() => controller.load()); return initialisation; }};
  }
  root.GarageFitCoachUI = {createController, mount, tennisWeeklyProgress, programmeWeeklyProgress, weeklyConsistency, previewMessages, generalFitnessReason};
})(typeof window !== 'undefined' ? window : globalThis);
