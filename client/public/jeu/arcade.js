/* Responsive camera, accessible controls and progress. No dependency or canvas. */
(() => {
  const viewport = document.getElementById('arena-viewport');
  const help = document.getElementById('help-dialog');
  // Keep the introduction readable independently of the stage's visual scale.
  viewport.appendChild(overlay);
  let scale = 1;
  let resumeAfterHelp = false;
  let best = null;
  try { const n = Number(localStorage.getItem('kps-best-time-v1')); if (n > 0 && Number.isFinite(n)) best = n; } catch (_) {}
  const record = document.getElementById('best-time');
  const showRecord = () => { record.textContent = best === null ? '—' : `${best.toFixed(1)} s`; };
  showRecord();

  function camera() {
    const mobile = viewport.clientWidth < 560;
    scale = mobile ? Math.max(.66, viewport.clientWidth / 1000) : viewport.clientWidth / 1000;
    viewport.style.height = `${580 * scale}px`;
    const pan = mobile ? Math.max(0, Math.min(1000 * scale - viewport.clientWidth, (pingu.x + pingu.w / 2) * scale - viewport.clientWidth * .42)) : 0;
    world.style.transform = `translateX(${-pan}px) scale(${scale})`;
  }
  new ResizeObserver(() => { camera(); if (state === 'start') { spawnAtStart(); render(); } }).observe(viewport);
  const baseRender = render;
  render = function () { camera(); baseRender(); };
  camera(); spawnAtStart(); render();

  function syncProgress() {
    const steps = {
      bridge: world.querySelector('[data-switch] input').checked,
      // readonly inputs are skipped by checkValidity(): also require a collected value.
      email: document.getElementById('in-email').value !== '' && document.getElementById('in-email').checkValidity(),
      pass: document.getElementById('in-pass').value !== '' && document.getElementById('in-pass').checkValidity(),
      exit: state === 'win',
    };
    for (const [id, done] of Object.entries(steps)) {
      const item = document.getElementById(`mission-${id}`);
      item.classList.toggle('complete',done);
      item.setAttribute('aria-label',`${item.querySelector('strong').textContent} : ${done ? 'terminé' : 'à faire'}`);
    }
    hudHp.textContent = `♥ ${pingu.hp}`;
    hudHp.setAttribute('aria-label',`${pingu.hp} vies restantes`);
    hudFields.textContent = `${Number(steps.email)+Number(steps.pass)}/2 badges`;
    hudTime.textContent = `${elapsed.toFixed(1)}s`;
    const dark = document.body.classList.contains('dark-mode');
    themeBtn.setAttribute('aria-pressed',String(dark));
    themeBtn.textContent = dark ? '☀ Jour' : '☾ Nuit';
    muteBtn.textContent = isMuted ? 'Muet' : 'Son';
    muteBtn.setAttribute('aria-pressed',String(isMuted));
    muteBtn.setAttribute('aria-label',isMuted ? 'Activer le son' : 'Couper le son');
  }
  const baseAddonUpdate = addonUpdate;
  addonUpdate = function (dt) { baseAddonUpdate(dt); syncProgress(); };
  const baseReset = resetGame;
  resetGame = function () { baseReset(); syncProgress(); };
  // Listeners in game.js retain their function reference, so also observe its reset hook.
  const baseAddonReset = addonReset;
  addonReset = function () { baseAddonReset(); syncProgress(); };
  const baseEnd = showEnd;
  showEnd = function (won) {
    baseEnd(won);
    keys.clear(); jumpHeld = false;
    overlay.querySelector('.overlay-eyebrow').textContent = won ? 'MISSION ACCOMPLIE' : 'ÇA ARRIVE MÊME AUX MEILLEURS';
    overlay.querySelector('.overlay-footnote').textContent = won ? 'Votre meilleur temps reste sur cet appareil.' : 'Le formulaire n’aura pas le dernier mot.';
    if (won && !document.body.classList.contains('root-secret') && (best === null || elapsed < best)) {
      best = elapsed;
      try { localStorage.setItem('kps-best-time-v1',String(best)); } catch (_) {}
      showRecord();
    }
    syncProgress();
  };

  function openHelp() {
    resumeAfterHelp = state === 'play';
    if (resumeAfterHelp) state = 'pause';
    keys.clear(); jumpHeld = false;
    help.showModal();
  }
  document.getElementById('help-btn').addEventListener('click',openHelp);
  document.getElementById('close-help').addEventListener('click',()=>help.close());
  document.getElementById('help-play').addEventListener('click',()=>help.close());
  help.addEventListener('close',()=>{ if (resumeAfterHelp) state = 'play'; resumeAfterHelp = false; document.getElementById('help-btn').blur(); });

  const pointers = new Map();
  function release(pointerId) {
    const control = pointers.get(pointerId);
    if (!control) return;
    pointers.delete(pointerId);
    if (![...pointers.values()].some(p=>p.dataset.control===control.dataset.control)) {
      keys.delete(control.dataset.control);
      control.classList.remove('pressed');
      if (isJumpKey(control.dataset.control)) { jumpHeld = false; if (pingu.vy < 0) pingu.vy *= JUMP_CUT; }
    }
  }
  for (const button of document.querySelectorAll('[data-control]')) {
    button.addEventListener('pointerdown',event=>{
      event.preventDefault(); button.setPointerCapture(event.pointerId);
      if (state !== 'play') return;
      pointers.set(event.pointerId,button);
      button.classList.add('pressed');
      const key = button.dataset.control;
      if (isJumpKey(key) && !keys.has(key)) { pingu.jumpBuffer = JUMP_BUFFER; jumpHeld = true; }
      keys.add(key);
    });
    for (const event of ['pointerup','pointercancel','lostpointercapture']) button.addEventListener(event,e=>release(e.pointerId));
  }
  window.addEventListener('blur',()=>{ for (const id of [...pointers.keys()]) release(id); });
  document.addEventListener('visibilitychange',()=>{ if(document.hidden) { keys.clear(); jumpHeld=false; } });
  // Do not scroll the browser when Pingu touches gameplay links.
  for (const link of world.querySelectorAll('a')) link.addEventListener('click',e=>e.preventDefault());
  syncProgress();
  themeBtn.addEventListener('click',syncProgress);
  muteBtn.addEventListener('click',syncProgress);
})();
