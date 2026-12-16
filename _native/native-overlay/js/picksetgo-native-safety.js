'use strict';

// The shared engine still owns workout state and recording. This adapter
// freezes ordinary workouts when their foreground guidance cannot be verified.
if (window.Capacitor?.isNativePlatform?.()) {
  let lastTick = null;
  let stoppedScreen = null;
  let probe = null;
  const events = [];

  function record(reason, screen) {
    events.push([new Date().toISOString(), reason, screen, document.visibilityState,
      typeof audioCtx === 'undefined' ? 'absent' : audioCtx?.state || 'absent'].join(' '));
    if (events.length > 12) events.shift();
  }

  // The native speech session and WebKit can interrupt one another. Verify
  // WebKit's render clock without forcing a resume or extending the deadline
  // on duplicate notifications. No phase may advance while this is unresolved.
  function verifyAudio() {
    const screen = playerScreen();
    if (!screen || blocked() || probe || (screen === 'player' ? state.paused : workoutState.paused)) return;
    if (!check()) return;
    record('audio-interruption', screen);
    if (!audioCtx || audioCtx.state === 'closed') return interrupt('audio-unavailable');
    const sample = probe = {screen, context: audioCtx, start: workoutNow(), clock: audioCtx.currentTime};
    function observe() {
      if (probe !== sample) return;
      if (playerScreen() !== screen) { probe = null; return; }
      const elapsed = workoutNow() - sample.start;
      if (document.visibilityState !== 'visible') return interrupt('hidden');
      if (elapsed > 1000 || audioCtx !== sample.context) return interrupt('audio-unverified');
      const rendered = 1000 * (audioCtx.currentTime - sample.clock);
      if (audioCtx.state === 'running' && navigator.audioSession?.state !== 'interrupted' &&
          rendered >= 80 && rendered >= elapsed * 0.8) {
        probe = null;
        if (!check()) return;
        record('audio-clock-verified', screen);
        sample.continuation?.();
        return;
      }
      if (elapsed >= 600) return interrupt('audio-stalled');
      setTimeout(observe, 150);
    }
    setTimeout(observe, 150);
  }

  function deferProgress(continuation) {
    if (!probe) return false;
    // A timer tick or an in-flight Coach save can finish during verification.
    // Only replay that pending transition if this same run is still verified.
    probe.continuation ??= continuation;
    return true;
  }

  function beforeExit() {
    if (probe) interrupt('exit-during-audio-check');
  }

  function playerScreen() {
    if (window.workoutAudio?.owns()) return null;
    if (currentScreen === 'player' && state.running) return 'player';
    if (currentScreen === 'workoutPlayer' && workoutState.running) return 'workoutPlayer';
    return null;
  }

  function blocked() {
    return stoppedScreen !== null && stoppedScreen === currentScreen;
  }

  function interrupt(reason = 'native') {
    const screen = playerScreen();
    if (!screen || blocked()) return;
    if (screen === 'player' ? state.paused : workoutState.paused) return;
    probe = null;
    record(reason, screen);
    console.warn('[PickSetGo] guidance stopped', reason, screen);
    // There is no autonomous progression at a plain rep gate. Allow a
    // deliberate resume without counting the locked interval or assuming reps.
    const manual = window.workoutAudio?.manualPhase() &&
      ['hidden','scene-inactive','clock-gap'].includes(reason);
    if (!manual) stoppedScreen = screen;
    if (screen === 'player') {
      setRoutinePaused(true);
      stopTimer();
    } else {
      // Work recorded through the last foreground tick remains authoritative.
      // Never add the time between that observation and this interruption.
      const verified = lastTick?.screen === screen ? lastTick.monotonic : workoutState.startedAt;
      workoutState.elapsedMs += Math.max(0, verified - workoutState.startedAt);
      workoutState.paused = true;
      clearInterval(workoutState.timer);
      workoutState.timer = null;
      clearInterval(generatorState.phaseTimer);
      generatorState.phaseTimer = null;
      updateWorkoutPauseUI();
    }
    cancelSpeech();
    discardAudioNodes();
    lastTick = null;
    if (manual) return;
    const status = document.getElementById(screen === 'player' ? 'nativeRoutineStatus' : 'nativeWorkoutStatus');
    status.hidden = false;
  }

  function check() {
    const screen = playerScreen();
    if (!screen) return true;
    if (blocked()) return false;
    if (screen === 'player' ? state.paused : workoutState.paused) {
      lastTick = null;
      return true;
    }
    const wall = Date.now();
    const monotonic = workoutNow();
    if (document.visibilityState === 'hidden' ||
        (lastTick?.screen === screen &&
          Math.max(wall - lastTick.wall, monotonic - lastTick.monotonic) > 2000)) {
      interrupt(document.visibilityState === 'hidden' ? 'hidden' : 'clock-gap');
      return false;
    }
    if (probe) return false;
    lastTick = {screen, wall, monotonic};
    return true;
  }

  function navigation(from, to) {
    if (from === to) return;
    probe = null;
    lastTick = null;
    stoppedScreen = null;
    document.getElementById('nativeRoutineStatus').hidden = true;
    document.getElementById('nativeWorkoutStatus').hidden = true;
  }

  window.pickSetGoNativeSafety = {
    interrupt, blocked, check, navigation, verifyAudio, deferProgress, beforeExit,
    resetClock() { lastTick = null; probe = null; },
    diagnostics: () => events.slice()
  };
  document.addEventListener('visibilitychange', check, {capture: true});
  window.addEventListener('pagehide', () => interrupt('pagehide'), {capture: true});
}
