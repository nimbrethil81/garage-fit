'use strict';

// The shared player resolves every phase. Swift receives only a finite audio
// score. It cannot resolve a workout, advance a rep or write a session result.
(function () {
  const bridge = window.Capacitor?.isNativePlatform?.() && window.Capacitor.Plugins?.WorkoutAudio;
  if (!bridge) return;
  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    return Array.from(bytes, n => n.toString(16).padStart(2,'0')).join('')
      .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  }
  const page = uuid();
  const attached = bridge.attach({document:page}).then(() => true, () => false);
  let active = null, releasing = Promise.resolve(), fallback = false, quiet = false;
  const events = [];
  const byId = id => document.getElementById(id);
  function note(text) {
    events.push(new Date().toISOString() + ' ' + text);
    if (events.length > 12) events.shift();
  }
  const readyMessage = 'Background audio ready · You can lock the screen.';
  let hideReady;
  function status(text) {
    clearTimeout(hideReady);
    const element = byId(currentScreen === 'player' ? 'routineAudioStatus' : 'workoutAudioStatus');
    if (element) {
      element.textContent = text;
      element.hidden = !text;
      if (text === readyMessage) hideReady = setTimeout(() => {
        if (element.textContent === readyMessage) element.hidden = true;
      }, 3000);
    }
  }

  function eligible(phase) {
    return phase && Number.isFinite(phase.seconds) && phase.seconds > 0 &&
      !['emom', 'amrap', 'density'].includes(phase.protocol) &&
      (phase.kind !== 'exercise' || phase.timed);
  }

  function generatedSegment() {
    const phases = [];
    let index = generatorState.timelineIndex;
    for (; eligible(generatorState.timeline[index]); index++) {
      const phase = generatorState.timeline[index];
      phases.push({phase, index, seconds:phase.seconds, exercise:phase.exercise, side:phase.side,
        label:phase.kind === 'ready' ? 'Get ready.' : generatedRecoveryAnnouncement(phase) || 'Rest.'});
    }
    return {phases, next:generatorState.timeline[index]};
  }

  // A routine playlist already contains its work, side and rest prescriptions.
  // These offsets are checked against the timer actually requested at each step.
  function routineSegment() {
    const phases = [];
    if (state.phase === 'ready') phases.push({index:0, kind:'ready', seconds:3, label:'Get ready.'});
    for (let i = state.idx; i < state.list.length; i++) {
      const ex = state.list[i];
      if (i !== state.idx || state.phase !== 'rest') {
        if (state.key === 'fixedSequence' && ex.reps != null) return {phases, next:ex};
        if (!(ex.work > 0)) return {phases:[]};
        phases.push({index:i, kind:'work', seconds:ex.work, exercise:ex, side:ex.side});
      }
      if (ex.rest && i + 1 < state.list.length) {
        phases.push({index:i, kind:'rest', seconds:ex.rest, label:'Rest. Next, ' + state.list[i+1].name + '.'});
      }
    }
    return {phases};
  }

  function manualPhase() {
    if (currentScreen === 'player') return state.phase === 'reps';
    if (currentScreen !== 'workoutPlayer') return false;
    if (workoutState.mode === 'fixed') return !isAmrapWorkout();
    const phase = currentGeneratedPhase();
    return phase?.kind === 'exercise' && !phase.timed &&
      !isEmomPhase() && !isDensityPhase() && !isAmrapBlockPhase();
  }

  function score(segment) {
    const pref = speechVoices.preference();
    const clips = [], ticks = [], chimes = [];
    let end = 0;
    for (const item of segment.phases) {
      item.start = end;
      end += item.seconds;
      item.end = end;
      const ex = item.exercise;
      if (item.start > 0) chimes.push(item.start);
      const cues = ex ? GarageFitTimedCues.createTracker(ex.timedCues, item.seconds).cues : [];
      const side = ex && / [-–—] (left|right)$/i.test(ex.name) ? null : item.side;
      const name = ex && exerciseCueParts(ex.name, item.seconds + ' seconds', side).join(' ');
      const entries = [{offsetSeconds:0.3, text:name || item.label,
        fallback:ex ? exerciseCueParts(ex.name, '', side).join(' ').trim() :
          item.kind === 'ready' || item.phase?.kind === 'ready' ? 'Ready.' : 'Rest.'},
        ...cues.slice().sort((a,b) => a.offsetSeconds - b.offsetSeconds)];
      for (const [i, entry] of entries.entries()) {
        const until = entries[i+1] ? entries[i+1].offsetSeconds - 0.75 : item.seconds - 0.45;
        if (until <= entry.offsetSeconds) return null;
        clips.push({at:item.start + entry.offsetSeconds, until:item.start + until,
          text:entry.text, fallback:entry.fallback});
      }
      if (ex) for (let n = 3; n >= 1; n--) if (item.seconds > n) ticks.push(end - n);
    }
    // A short audible end marker is outside measured work. It never supplies
    // evidence of a rep or gives an interactive protocol a head start.
    chimes.push(end);
    const next = segment.next;
    const prompt = next ? 'Return to the app to continue.' : 'Workout complete.';
    const reps = next?.reps ?? (next?.kind === 'exercise' && !next.timed &&
      !['emom','amrap','density'].includes(next.protocol) ? generatedPhasePrescription(next).value : null);
    clips.push({at:end + 0.3, until:end + 3.6, text:reps ?
      (next.exercise?.name || next.name) + ', ' + reps + ' reps. Confirm in the app.' : prompt,
      fallback:prompt});
    return {duration:end + 4, clips, ticks, chimes, voice:pref?.voiceURI,
      name:pref?.name, language:pref?.lang};
  }

  const command = (run, action, extra) => bridge.command({document:page, run:run.id, action, ...extra});
  function release(run) {
    if (active !== run) return;
    active = null;
    clearInterval(run.timer);
    if (run.sent) releasing = command(run, 'end').catch(() => note('Audio release not acknowledged'));
    window.pickSetGoNativeSafety?.resetClock();
    status('');
  }
  function paused(run, value) {
    if (run.routine) { state.paused = value; updateRoutineControls(); }
    else { workoutState.paused = value; updateWorkoutPauseUI(); }
  }
  function fail(run, message) {
    if (active !== run) return;
    clearInterval(run.timer);
    run.failed = true;
    paused(run, true);
    note(message);
    status(message + ' Exit to keep only verified work.');
    command(run, 'pause').catch(() => {});
  }

  function routineTimer(seconds, complete, tick, session, restart) {
    if (fallback) return false;
    const handler = {seconds, complete, tick, session, restart, credited:0};
    if (active) {
      active.handler = handler;
    } else if (!begin(true, handler)) return false;
    clearInterval(state.timer);
    state.timer = null;
    renderTick(seconds, seconds);
    updateRoutineControls();
    return true;
  }

  function generatedTimer() {
    if (fallback) return false;
    if (!active && !begin(false)) return false;
    const phase = currentGeneratedPhase();
    generatorState.phaseTimer = null;
    generatorState.phaseTickAt = null;
    generatorState.cueTracker = GarageFitTimedCues.createTracker(phase.exercise?.timedCues, phase.seconds);
    return true;
  }

  function begin(routine, handler) {
    const segment = routine ? routineSegment() : generatedSegment();
    if (!segment.phases.length) return false;
    const track = score(segment);
    if (!track || track.duration > 7200) {
      fallback = true;
      status('Foreground only · Keep this screen open.');
      return false;
    }
    // Read the shared clock before switching authority so time spent on a
    // manual exercise is retained, while audio preparation is never credited.
    const base = routine || generatorState.timelineIndex === 0 ? 0 : currentWorkoutElapsedMs();
    const run = active = {id:uuid(), routine, handler, segment, base, cursor:0, position:0,
      duration:track.duration, busy:true, preparing:true, screen:currentScreen};
    if (!routine) {
      workoutState.elapsedMs = base;
      clearInterval(workoutState.timer);
      workoutState.timer = null;
    }
    status('Preparing audio · Keep this screen open.');
    prepare(run, track);
    return true;
  }

  async function prepare(run, track) {
    try {
      cancelSpeech();
      discardAudioNodes();
      const web = audioCtx;
      audioCtx = null;
      audioHealth.ctx = null;
      if (web && web.state !== 'closed') { web.onstatechange = null; await web.close(); }
      await releasing;
      if (!await attached) throw Error('Bridge unavailable');
      if (active !== run) return;
      run.sent = true;
      const snapshot = await command(run, 'start', {track:JSON.stringify(track)});
      if (active !== run) return;
      run.preparing = false;
      if (snapshot.status === 'ready') throw Error('Not active');
      await reconcile(run, snapshot);
      if (active === run && !run.failed) run.timer = setInterval(() => request('status'), 200);
    } catch (error) {
      if (active !== run) return;
      if (!run.preparing || document.visibilityState !== 'visible') {
        fail(run, 'Audio could not be verified.');
        return;
      }
      // No audio started. Restore the ordinary Build 3 timers from zero.
      release(run);
      fallback = true;
      note('foreground fallback: ' + error.message);
      status('Foreground only · Keep this screen open.');
      if (run.routine) run.handler.restart();
      else { startWorkoutClock(); enterGeneratedPhase(generatorState.timelineIndex); }
      if (run.segment.phases[0].label === 'Get ready.') speak('Get ready.');
    } finally {
      run.busy = false;
      flush(run);
    }
  }

  function renderRoutine(run, item, elapsed) {
    const h = run.handler;
    if (!h || h.seconds !== item.seconds || state.idx !== item.index || state.phase !== item.kind)
      throw Error('Routine changed');
    const seconds = Math.min(item.seconds, Math.floor(elapsed));
    if (h.session?.history && !(h.session.excludeReady && state.phase === 'ready'))
      h.session.history.seconds += seconds - h.credited;
    h.credited = seconds;
    state.remaining = item.seconds - seconds;
    renderTick(state.remaining, item.seconds);
    h.tick?.(seconds);
  }

  async function reconcile(run, snapshot) {
    if (active !== run) return;
    if (snapshot.run !== run.id || !Number.isFinite(snapshot.position) ||
        snapshot.position < run.position || snapshot.position > run.duration ||
        !['playing','paused','finished'].includes(snapshot.status) ||
        (snapshot.status === 'finished' && snapshot.position !== run.duration))
      throw Error(snapshot.reason || 'Invalid playback snapshot');
    // WebContent can be suspended for the entire segment. Consume each elapsed
    // boundary once, in order, through the same callbacks as a foreground tick.
    if (document.visibilityState === 'hidden') return;
    const finished = snapshot.status === 'finished';
    const items = run.segment.phases;
    const position = Math.min(snapshot.position, items.at(-1).end);
    run.position = snapshot.position;
    if (!run.routine) {
      workoutState.elapsedMs = run.base + position * 1000;
      workoutState.paused = false;
    } else state.paused = false;
    while (active === run && run.cursor < items.length) {
      const item = items[run.cursor];
      const last = run.cursor === items.length - 1;
      const complete = position >= item.end && (!last || finished);
      const progress = Math.max(0, Math.min(item.seconds, position - item.start));
      if (run.routine) renderRoutine(run, item, progress);
      else {
        if (currentGeneratedPhase() !== item.phase || generatorState.timelineIndex !== item.index)
          throw Error('Timeline changed');
        generatorState.remaining = item.seconds - progress;
        renderGeneratedCountdown();
        showDueTimedCues(generatorState.cueTracker, progress, 'workoutTimedCue');
      }
      if (!complete) break;
      run.cursor++;
      if (run.routine) {
        const h = run.handler;
        run.handler = null;
        if (h.session) h.session.lastAdvance = Date.now();
        h.complete();
      } else {
        await finishGeneratedTimer();
        if (active === run && generatorState.timelineIndex === item.index && workoutState.running)
          throw Error('Phase checkpoint failed');
      }
      if (last && active === run) {
        release(run);
        if (!run.routine && workoutState.running) startWorkoutClock();
        if (run.segment.next) status(manualPhase() ? 'Confirm only reps performed.' : 'Foreground only · Keep this screen open.');
        return;
      }
    }
    if (active !== run) return;
    const isPaused = snapshot.status === 'paused';
    run.paused = isPaused;
    paused(run, isPaused);
    if (!run.routine) renderWorkoutElapsed();
    const text = isPaused ? (snapshot.reason || 'Paused') + ' · Tap timer to resume.' :
      snapshot.replayingCue ? 'Replaying cue…' :
      position === items.at(-1).end ? 'Finishing audio…' : readyMessage;
    if (run.label !== text) { run.label = text; status(text); note(text); }
  }

  function flush(run) {
    if (active !== run || run.busy || !run.pending) return;
    const pending = run.pending;
    run.pending = null;
    pending();
  }
  async function request(action, then) {
    const run = active;
    if (!run || run.failed || document.visibilityState === 'hidden') return;
    if (run.paused && action === 'status') return;
    if (run.busy) {
      if (action !== 'status' && !run.pending) run.pending = () => request(action, then);
      return;
    }
    run.busy = true;
    try {
      const snapshot = await command(run, action);
      await reconcile(run, snapshot);
      if (active === run && then && document.visibilityState === 'visible') await then(run);
    } catch (error) {
      fail(run, error.message || 'Coaching stopped.');
    } finally {
      run.busy = false;
      flush(run);
    }
  }

  function toggle() {
    if (!active) return false;
    if (!exitState.type && !active.preparing) request(active.paused ? 'resume' : 'pause');
    return true;
  }

  function exit(type) {
    const run = active;
    if (!run) return false;
    const open = () => {
      run.dialog = true;
      openExitDialog(type);
      run.dialog = false;
    };
    if (run.dialog) return false;
    if (run.preparing || run.failed || run.paused) {
      paused(run, true);
      open();
      if (run.preparing) {
        release(run);
        fallback = true;
        if (run.routine) run.handler.restart();
        else startGeneratedCountdown(currentGeneratedPhase().seconds);
      }
    } else request('pause', open);
    return true;
  }

  // Explicit navigation takes a final native sample before the existing skip
  // or previous action. A tap can never confirm the next, unseen rep gate.
  function move(callback) {
    const run = active;
    if (!run) return false;
    if (run.paused || run.failed || run.preparing || exitState.type || coachAdvancing) return true;
    if (!run.routine && (generatedActionLocked() ||
        (callback === previousGeneratedPhase && previousGeneratedExerciseIndex() < 0))) return true;
    const cursor = run.cursor;
    request('pause', async () => {
      if (cursor !== run.cursor || !run.paused) return;
      release(run);
      paused(run, false);
      if (!run.routine) {
        startWorkoutClock();
        generatorState.actionAfterMs = null;
      }
      await callback();
    });
    return true;
  }

  function navigation(from, to) {
    if (from === to) return;
    if (active) release(active);
    fallback = false;
    quiet = to === 'done' || to === 'coachResult';
    for (const id of ['routineAudioStatus','workoutAudioStatus']) {
      const element = byId(id);
      if (element) element.hidden = true;
    }
  }
  // A trusted tap at a rep gate and the chime between two native runs can
  // both open a competing WebKit playback session. Keep the bridge in charge
  // of tones across those gaps without changing clock or interruption ownership.
  function quietTones() {
    if (active || quiet) return true;
    if (fallback) return false;
    if (currentScreen === 'player') return state.running;
    return currentScreen === 'workoutPlayer' && workoutState.running &&
      (manualPhase() || (workoutState.mode === 'generated' && eligible(currentGeneratedPhase())));
  }
  window.workoutAudio = {
    quietTones,
    routineTimer, generatedTimer, toggle, move, exit, navigation,
    owns: () => !!active,
    manualPhase,
    quiet: () => !!active || quiet || (!fallback && currentScreen === 'player' && state.running && state.phase !== 'reps'),
    diagnostics: () => events.slice(),
    foreground: () => { if (!active) status('Continue on screen · Keep this workout open.'); }
  };
  document.addEventListener('visibilitychange', () => request('status'), {capture:true});
  window.addEventListener('pagehide', () => { if (active) release(active); });
})();
