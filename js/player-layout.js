/* Viewport and disclosure presentation; instruction activation delegates to the
   shared speech owner. No dependencies, timers or workout state here. */
(function () {
  const app = document.getElementById('app');
  const players = [...document.querySelectorAll('#player,#workoutPlayer')];
  const viewport = window.visualViewport;
  function syncViewport() {
    app.style.setProperty('--player-viewport-height', (viewport ? viewport.height : window.innerHeight) + 'px');
    app.style.setProperty('--player-viewport-top', (viewport ? viewport.offsetTop : 0) + 'px');
    // Keep the full-height standalone menu during the status-bar discrepancy,
    // but continue fitting above a software keyboard. Zoom is not a keyboard.
    const keyboard=viewport && (viewport.scale??1)===1 && window.innerHeight-viewport.height>150;
    app.style.setProperty('--standalone-menu-height', keyboard ? viewport.height+'px' : '100vh');
  }
  syncViewport();
  window.addEventListener('resize', syncViewport);
  viewport?.addEventListener('resize', syncViewport);
  viewport?.addEventListener('scroll', syncViewport);

  players.forEach(player => {
    const stage = player.querySelector('.routine-stage,.workout-stage');
    const actions = player.querySelector('.controls,.workout-actions');
    const header = player.querySelector('.player-top,.workout-player-top');
    const disclosures = [...stage.querySelectorAll('details')];
    disclosures.forEach(details => {
      const summary = details.querySelector('summary');
      const surface = document.createElement('div');
      surface.className = 'player-detail-surface';
      surface.setAttribute('role', 'region');
      surface.setAttribute('aria-label', summary.textContent);
      const heading = document.createElement('div');
      heading.className = 'player-detail-heading';
      const title = document.createElement('span');
      title.textContent = summary.textContent;
      const close = document.createElement('button');
      close.type = 'button'; close.className = 'player-detail-close'; close.textContent = 'Close';
      const content = document.createElement('div');
      content.className = 'player-detail-content';
      [...details.children].filter(child => child !== summary).forEach(child => content.appendChild(child));
      heading.append(title, close); surface.append(heading, content); details.appendChild(surface);
      if (['routineInstruction','workoutInstruction'].includes(details.id)) content.classList.add('player-instruction-content');
      const bindInstructionSpeech = () => {
        if (!['routineInstruction','workoutInstruction'].includes(details.id) || !instructionSpeechAvailable() || content.classList.contains('player-instruction-speech')) return;
        content.classList.add('player-instruction-speech');
        content.setAttribute('role', 'button');
        content.setAttribute('tabindex', '0');
        content.setAttribute('aria-label', 'Read exercise instruction aloud. Activate again to restart.');
        content.setAttribute('aria-describedby', details.id + 'Text ' + details.id + 'Guidance');
        const icon = document.createElement('span');
        icon.className = 'player-instruction-speaker';
        icon.setAttribute('aria-hidden', 'true');
        icon.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/></svg>';
        content.prepend(icon);
        content.addEventListener('click', () => speakDisplayedInstruction(details.id));
        content.addEventListener('keydown', event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            if (!event.repeat) speakDisplayedInstruction(details.id);
          }
        });
      };
      bindInstructionSpeech();
      window.addEventListener('garagefit-ready', bindInstructionSpeech);
      if (details.id === 'coachAnchorEdit') {
        // Retain the confirmation outside the editor and show its live text while
        // editing too. Keep the original live region as the sole announcer.
        const source = document.getElementById('coachActualSummary');
        const confirmation = document.createElement('p');
        confirmation.className = 'player-detail-confirmation';
        content.prepend(confirmation);
        const sync = () => { confirmation.textContent = source.textContent; };
        sync();
        new MutationObserver(sync).observe(source, {childList:true,subtree:true,characterData:true});
      }
      const dismiss = () => { details.open = false; summary.focus(); };
      close.addEventListener('click', dismiss);
      surface.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); dismiss(); }
      });
      details.addEventListener('toggle', () => {
        if (details.open) {
          disclosures.filter(other => other !== details).forEach(other => { other.open = false; });
          content.scrollTop = 0;
          close.focus({preventScroll:true});
        } else if (surface.contains(document.activeElement)) summary.focus({preventScroll:true});
      });
    });
    let frame;
    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (player.classList.contains('hidden')) return;
        mutations.disconnect();
        player.style.setProperty('--player-actions-height', actions.getBoundingClientRect().height + 'px');
        player.style.setProperty('--player-detail-top', (header.getBoundingClientRect().bottom - player.getBoundingClientRect().top + 6) + 'px');
        // Re-evaluate from the regular layout after orientation/text-size changes.
        player.classList.remove('player-reflow');
        const ring = stage.querySelector('.ring-wrap');
        const ringSize = ring.getBoundingClientRect().width;
        if (stage.scrollHeight > stage.clientHeight + 1 || stage.scrollWidth > stage.clientWidth + 1 || ringSize > 0 && ringSize < 100) player.classList.add('player-reflow');
        // A phase change closes a hidden disclosure without retaining input focus.
        disclosures.forEach(details => {
          if (details.closest('.hidden') && details.open) details.open = false;
        });
        // Exercise help shares the stage with a visible timer. Other editors keep their contract.
        const instruction=disclosures.find(d=>d.open && ['routineInstruction','workoutInstruction'].includes(d.id));
        if(instruction){
          const surface=instruction.querySelector('.player-detail-surface');
          const landscape=player.clientWidth>=540 && player.clientHeight<=480;
          surface.style.top=landscape?'':((ringSize>0 && !ring.closest('.hidden')?ring.getBoundingClientRect().bottom:header.getBoundingClientRect().bottom)-player.getBoundingClientRect().top+10)+'px';
          const content=instruction.querySelector('.player-detail-content');
          const region=instruction.querySelector('.player-instruction-image');
          // Catalogue text plus any workout guidance (#404) take precedence over artwork.
          const shown=[...instruction.querySelectorAll('.player-detail-content>p')].filter(p=>p.getClientRects().length);
          const textHeight=shown.length?shown.at(-1).getBoundingClientRect().bottom-shown[0].getBoundingClientRect().top:0;
          const available=content.clientHeight-textHeight-32;
          const availableWidth=Math.min(content.clientWidth-8,320);
          const show=region.datasetReady && availableWidth>=160 && available>=120;
          if(show){
            const ratio=Number(region.style.getPropertyValue('--illustration-ratio'));
            region.style.width=Math.min(availableWidth,available*ratio)+'px';
          }
          region.classList.toggle('hidden',!show);
        }
        observeMutations();
      });
    }
    const sizes = new ResizeObserver(schedule);
    [...player.querySelectorAll('.player-detail-content'), player, header, actions, stage.querySelector('.exercise-name,.workout-exercise')].forEach(element => sizes.observe(element));
    const mutations = new MutationObserver(schedule);
    function observeMutations() {
      mutations.observe(player, {childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['class','open']});
    }
    observeMutations();
  });
})();
