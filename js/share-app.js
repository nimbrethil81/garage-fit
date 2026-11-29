// Share PickSetGo (#435): one centrally owned invitation, native sharing from the
// user's tap, and an explicit-copy fallback. No storage, network or personal data.
(function (root) {
  const URL = 'https://nimbrethil81.github.io/garage-fit/';
  const INVITATION = [
    'Check out PickSetGo – a workout app that creates varied workouts around your time, equipment and fitness goals.',
    URL,
    'Add PickSetGo to your phone:',
    'iPhone: Open the link in Safari, tap Share, then Add to Home Screen. If you see Open as Web App, leave it switched on and tap Add.',
    'Android: Open the link in Chrome, tap the three-dot menu, then Add to Home screen or Install app.',
    'You can then open PickSetGo just like any other app.'
  ].join('\n\n');
  const COPIED = 'Invitation copied.';
  const MANUAL = 'Copy is unavailable. Select the invitation above and copy it manually.';
  let sharing = false;
  // reset() starts a new view; late results from an earlier view must not reopen or annotate it.
  let view = 0;

  const el = id => root.document.getElementById(id);
  const payload = () => ({text: INVITATION});

  function canShareNatively() {
    const nav = root.navigator;
    if (root.isSecureContext === false || !nav || typeof nav.share !== 'function') return false;
    if (typeof nav.canShare === 'function') {
      try { return nav.canShare(payload()) === true; } catch (error) { return false; }
    }
    return true;
  }

  function setStatus(text) { const status = el('shareCopyStatus'); if (status) status.textContent = text; }

  function showFallback() {
    el('shareInvitation').textContent = INVITATION;
    el('shareFallback').hidden = false;
    el('shareEntry').setAttribute('aria-expanded', 'true');
  }

  function reset() {
    view++;
    const fallback = el('shareFallback');
    if (fallback) fallback.hidden = true;
    el('shareEntry')?.setAttribute('aria-expanded', 'false');
    setStatus('');
  }

  async function share() {
    if (sharing) return 'busy';
    const started = view;
    setStatus('');
    if (!canShareNatively()) { showFallback(); return 'fallback'; }
    sharing = true;
    try {
      // Called synchronously from the click so the user activation is preserved.
      await root.navigator.share(payload());
      if (started === view) reset();
      return 'shared';
    } catch (error) {
      if (error && error.name === 'AbortError') return 'cancelled';
      if (started !== view) return 'stale';
      showFallback();
      return 'fallback';
    } finally {
      sharing = false;
    }
  }

  async function copy() {
    const started = view;
    setStatus('');
    el('shareInvitation').textContent = INVITATION;
    try {
      if (!root.navigator?.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await root.navigator.clipboard.writeText(INVITATION);
      if (started === view) setStatus(COPIED);
      return true;
    } catch (error) {
      if (started === view) setStatus(MANUAL);
      return false;
    }
  }

  root.picksetgoShare = Object.freeze({URL, INVITATION, share, copy, reset});
})(typeof window !== 'undefined' ? window : globalThis);
