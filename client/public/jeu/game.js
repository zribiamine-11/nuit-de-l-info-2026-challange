const $ = (id) => document.getElementById(id);
const world = $("world"), snowLayer = $("snow-layer"), pinguEl = $("pingu"), visualEl = $("pingu-visual");
const storyToast = $("story-toast"), hudHp = $("hud-hp"), hudFields = $("hud-fields"), hudTime = $("hud-time");
const overlay = $("overlay"), overlayTitle = $("overlay-title"), overlayMsg = $("overlay-msg"), overlayBtn = $("overlay-btn");
const restartBtn = $("restart-btn"), pwGate = $("pw-gate"), exitBtn = $("exit-btn"), accessDetails = $("access-details");
const sliderPlat = $("slider-plat"), sliderRange = $("slider-range"), startPad = world.querySelector(".floor-pad.left");

const MOVE_ACCEL = 2300, AIR_ACCEL = 1550, GROUND_FRICTION = 1850;
const MAX_SPEED = 310, GRAVITY = 1550, MAX_FALL = 850;
const JUMP_SPEED = 600, JUMP_CUT = 0.45, COYOTE_TIME = 0.1, JUMP_BUFFER = 0.1;

const pingu = {
  x: 0, y: 0, vx: 0, vy: 0, w: 38, h: 44, dir: 1,
  grounded: false, coyoteTimer: 0, jumpBuffer: 0,
  scaleX: 1, scaleY: 1, hp: 3, invuln: 0,
};

let state = "start";
let elapsed = 0, sliderTime = 0, sliderX = 0, lastSliderX = 0, standingEl = null;
const keys = new Set();
let jumpHeld = false, lastTime = performance.now(), audioCtx = null;

function sfx(f1, f2, dur = 0.1, type = "triangle") {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f1, audioCtx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, f2), audioCtx.currentTime + dur);
    gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + dur);
  } catch (_) {}
}

function initSnow() {
  for (let i = 0; i < 16; i++) {
    const f = document.createElement("span");
    const size = 5 + (i % 4) * 2;
    f.className = "flake";
    f.style.cssText = `left:${(i * 6.3) % 98}%;width:${size}px;height:${size}px;` +
      `animation-duration:${5 + (i % 5) * 1.4}s;animation-delay:${-(i * 0.7)}s;`;
    snowLayer.appendChild(f);
  }
}

function burst(x, y, color = "#19a7ce", count = 7) {
  for (let i = 0; i < count; i++) {
    const p = document.createElement("span");
    p.className = "particle";
    p.style.background = color;
    p.style.left = `${x}px`;
    p.style.top = `${y}px`;
    world.appendChild(p);
    const angle = (Math.PI * 2 * i) / count + Math.random() * 0.5;
    const dist = 16 + Math.random() * 24;
    p.animate(
      [
        { transform: "translate(0,0) scale(1)", opacity: 1 },
        { transform: `translate(${Math.cos(angle) * dist}px,${Math.sin(angle) * dist - 8}px) scale(0.2)`, opacity: 0 },
      ],
      { duration: 360, easing: "ease-out" }
    ).onfinish = () => p.remove();
  }
}

function setToast(text) { storyToast.textContent = text; }

world.addEventListener("submit", (e) => e.preventDefault());
world.addEventListener("input", updateFormState);
accessDetails.querySelector("summary").addEventListener("click", (e) => e.preventDefault());
exitBtn.addEventListener("click", () => { if (state === "play" && !exitBtn.disabled) setToast("🖱️ Pas à la souris ! Amène Pingu toucher Submit → !"); });
overlayBtn.addEventListener("click", startOrReset);
restartBtn.addEventListener("click", resetGame);

window.addEventListener("blur", () => { keys.clear(); jumpHeld = false; });
window.addEventListener("resize", () => { if (state === "start") { spawnAtStart(); render(); } });

window.addEventListener("keydown", (e) => {
  if (document.querySelector('dialog[open]')) return;
  if (e.target.matches("input, textarea")) { if (e.code === "Enter") e.target.blur(); return; }
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) e.preventDefault();
  if (e.code === "Escape") { if (!e.repeat) resetGame(); return; }
  if (e.repeat && state !== "play") return;
  if (state !== "play" && (e.code === "Space" || e.code === "Enter")) { startOrReset(); return; }
  if (!keys.has(e.code) && isJumpKey(e.code)) {
    pingu.jumpBuffer = JUMP_BUFFER;
    jumpHeld = true;
  }
  keys.add(e.code);
});

window.addEventListener("keyup", (e) => {
  keys.delete(e.code);
  if (isJumpKey(e.code)) {
    jumpHeld = false;
    if (pingu.vy < 0) pingu.vy *= JUMP_CUT;
  }
});

function isJumpKey(code) { return ["Space", "ArrowUp", "KeyW", "KeyZ"].includes(code); }

function getInputDir() {
  return (keys.has("ArrowRight") || keys.has("KeyD") ? 1 : 0) -
         (keys.has("ArrowLeft") || keys.has("KeyA") || keys.has("KeyQ") ? 1 : 0);
}

function toLocalBox(el, originX, originY) {
  const r = el.getBoundingClientRect();
  const scale = world.getBoundingClientRect().width / world.offsetWidth || 1;
  return {
    el, left: (r.left - originX) / scale, top: (r.top - originY) / scale,
    right: (r.right - originX) / scale, bottom: (r.bottom - originY) / scale,
    width: r.width / scale, height: r.height / scale,
  };
}

function getWorldOrigin() {
  const wr = world.getBoundingClientRect();
  const scale = wr.width / world.offsetWidth || 1;
  return { x: wr.left + world.clientLeft * scale, y: wr.top + world.clientTop * scale };
}

function getSolidBoxes(origin) {
  const boxes = [];
  const sel = "[data-solid], .cb-step:checked, #access-details[open] [data-open-solid]";
  for (const el of world.querySelectorAll(sel)) {
    const box = toLocalBox(el, origin.x, origin.y);
    if (box.width > 0 && box.height > 0) {
      box.oneWay = !el.classList.contains("floor-pad") && el !== pwGate && el !== exitBtn && !(el.tagName === "SUMMARY" && !accessDetails.open);
      boxes.push(box);
    }
  }
  return boxes;
}

function overlaps(a, b, padX = 0, padY = padX) {
  return a.x < b.right + padX && a.x + a.w > b.left - padX &&
         a.y < b.bottom + padY && a.y + a.h > b.top - padY;
}

function spawnAtStart() {
  const origin = getWorldOrigin();
  const pad = toLocalBox(startPad, origin.x, origin.y);
  pingu.x = pad.left + 16;
  pingu.y = pad.top - pingu.h;
  pingu.vx = pingu.vy = 0;
  pingu.grounded = true;
  standingEl = startPad;
}

function startOrReset() {
  if (state !== "start") { resetGame(); return; }
  state = "play";
  overlay.classList.add("hidden");
  spawnAtStart();
  setToast("Objectif : active le pont, déplie le menu et attrape tes identifiants !");
}

function clearForm() {
  for (const input of world.querySelectorAll("input[required]")) input.value = "";
  for (const cb of world.querySelectorAll("input[type='checkbox']")) cb.checked = false;
  for (const tok of world.querySelectorAll(".token")) tok.classList.remove("collected");
  accessDetails.open = false;
}

function resetGame() {
  keys.clear(); jumpHeld = false;
  pingu.jumpBuffer = pingu.coyoteTimer = 0;
  standingEl = null;
  clearForm();
  pingu.hp = 3;
  pingu.invuln = elapsed = sliderTime = 0;
  state = "play";
  overlay.classList.add("hidden");
  setToast("Nouvelle tentative : pas de panique dans le kernel !");
  spawnAtStart();
  updateFormState();
  if (window.addonReset) addonReset();
}

function showEnd(won) {
  state = won ? "win" : "lose";
  if (won) {
    [523, 659, 784].forEach((f, i) => setTimeout(() => sfx(f, f * 1.05, 0.14), i * 80));
    overlayTitle.textContent = "200 OK — Formulaire validé !";
    overlayMsg.textContent = `Bravo ! Pingu a obtenu son badge Nuit de l'Info en ${elapsed.toFixed(1)}s (et survécu à la prod à 4h du mat).`;
  } else {
    sfx(160, 55, 0.35, "sawtooth");
    overlayTitle.textContent = "400 Bad Request — Rejeté !";
    overlayMsg.textContent = "Trop d'erreurs de validation ! Le serveur a redémarré sans sauvegarder Pingu.";
  }
  overlayBtn.textContent = "Rejouer (Espace)";
  overlay.classList.remove("hidden");
}

function updateFormState() {
  const required = [...world.querySelectorAll("input[required]")];
  const validCount = required.filter((i) => i.value.trim() !== "" && i.checkValidity()).length;
  hudHp.textContent = `❤️ ${pingu.hp}`;
  hudFields.textContent = `📋 ${validCount}/${required.length}`;
  hudTime.textContent = `${elapsed.toFixed(1)}s`;

  const allValid = validCount === required.length;
  exitBtn.disabled = !allValid;
  pwGate.classList.toggle("unlocked", allValid);
  if (allValid) pwGate.removeAttribute("data-solid");
  else pwGate.dataset.solid = "";
}

function updateSlider(dt) {
  sliderTime += dt * 1.35;
  const pct = (Math.sin(sliderTime) * 0.5 + 0.5) * 100;
  sliderRange.value = Math.round(pct);
  sliderPlat.textContent = `${Math.round(pct)}%`;

  const travel = Math.max(0, sliderRange.clientWidth - sliderPlat.offsetWidth);
  lastSliderX = sliderX;
  sliderX = (pct / 100) * travel;
  sliderPlat.style.transform = `translate3d(${sliderX.toFixed(1)}px, 0, 0)`;

  if (pingu.grounded && standingEl === sliderPlat) pingu.x += sliderX - lastSliderX;
}

function updateInteractions(origin) {
  for (const sw of world.querySelectorAll("[data-switch]")) {
    if (!overlaps(pingu, toLocalBox(sw, origin.x, origin.y), 4, 24)) continue;
    const cb = sw.querySelector("input[type='checkbox']");
    if (cb && !cb.checked) {
      cb.checked = true;
      for (const step of world.querySelectorAll(`[data-bridge='${sw.dataset.switch}']`)) step.checked = true;
      sfx(440, 680, 0.09, "square");
      burst(pingu.x + pingu.w / 2, pingu.y + pingu.h, "#06d6a0", 8);
      setToast("☑ Pont de checkboxes déployé ! Saute au-dessus de l'erreur.");
    }
  }

  const summary = accessDetails.querySelector("summary");
  if (!accessDetails.open && overlaps(pingu, toLocalBox(summary, origin.x, origin.y), 4)) {
    accessDetails.open = true;
    sfx(380, 620, 0.1, "square");
    burst(pingu.x + pingu.w / 2, pingu.y, "#ffbe0b", 8);
    setToast("📂 Menu PinguRoot déplié ! Monte les marches vers le slider.");
  }

  for (const tok of world.querySelectorAll(".token:not(.collected)")) {
    if (!overlaps(pingu, toLocalBox(tok, origin.x, origin.y), 4, 30)) continue;
    tok.classList.add("collected");
    const targetInput = document.getElementById(tok.dataset.token);
    if (targetInput) targetInput.value = tok.dataset.value;
    sfx(540, 920, 0.14, "triangle");
    burst(pingu.x + pingu.w / 2, pingu.y + pingu.h / 2, "#19a7ce", 10);
    updateFormState();
    setToast(exitBtn.disabled ? "Un badge en poche ! Attrape le second pour ouvrir la sortie." : "Deux badges validés ! Rejoins S’échapper en haut à droite.");
  }

  if (pingu.invuln <= 0) {
    for (const haz of world.querySelectorAll("[data-hazard]")) {
      if (!overlaps(pingu, toLocalBox(haz, origin.x, origin.y))) continue;
      pingu.hp -= 1;
      pingu.invuln = 1.1;
      pingu.vy = -340;
      world.classList.remove("shake");
      void world.offsetWidth;
      world.classList.add("shake");
      sfx(190, 75, 0.18, "sawtooth");
      burst(pingu.x + pingu.w / 2, pingu.y + pingu.h, "#ef476f", 9);
      setToast("⚠ Aïe ! Erreur de syntaxe dans les nageoires !");
      updateFormState();
      if (pingu.hp <= 0) showEnd(false);
      break;
    }
  }

  if (!exitBtn.disabled && overlaps(pingu, toLocalBox(exitBtn, origin.x, origin.y), 4)) {
    burst(pingu.x + pingu.w / 2, pingu.y + pingu.h / 2, "#06d6a0", 14);
    showEnd(true);
  }
}

function updatePhysics(dt) {
  elapsed += dt;
  hudTime.textContent = `${elapsed.toFixed(1)}s`;
  pingu.invuln = Math.max(0, pingu.invuln - dt);

  const dir = getInputDir();
  const accel = pingu.grounded ? MOVE_ACCEL : AIR_ACCEL;
  if (dir !== 0) {
    pingu.vx = Math.max(-MAX_SPEED, Math.min(MAX_SPEED, pingu.vx + dir * accel * dt));
    pingu.dir = dir;
  } else if (pingu.grounded) {
    const drop = GROUND_FRICTION * dt;
    pingu.vx = Math.abs(pingu.vx) <= drop ? 0 : pingu.vx - Math.sign(pingu.vx) * drop;
  } else {
    pingu.vx *= Math.pow(0.25, dt);
  }

  pingu.coyoteTimer = pingu.grounded ? COYOTE_TIME : Math.max(0, pingu.coyoteTimer - dt);
  pingu.jumpBuffer = Math.max(0, pingu.jumpBuffer - dt);

  if (pingu.jumpBuffer > 0 && pingu.coyoteTimer > 0) {
    pingu.vy = -JUMP_SPEED;
    pingu.grounded = false;
    pingu.coyoteTimer = 0;
    pingu.jumpBuffer = 0;
    pingu.scaleX = 0.8;
    pingu.scaleY = 1.22;
    sfx(260, 520, 0.11, "triangle");
    if (!jumpHeld) pingu.vy *= JUMP_CUT;
  }

  pingu.vy = Math.min(MAX_FALL, pingu.vy + GRAVITY * dt);
  const origin = getWorldOrigin();
  const solids = getSolidBoxes(origin);

  pingu.x += pingu.vx * dt;
  for (const box of solids) {
    if (box.oneWay || !overlaps(pingu, box)) continue;
    pingu.x = pingu.vx > 0 ? box.left - pingu.w : box.right;
    pingu.vx = 0;
  }
  pingu.x = Math.max(0, Math.min(world.clientWidth - pingu.w, pingu.x));

  const wasGrounded = pingu.grounded;
  const prevBottom = pingu.y + pingu.h;
  pingu.grounded = false;
  standingEl = null;
  pingu.y += pingu.vy * dt;

  for (const box of solids) {
    if (!overlaps(pingu, box)) continue;
    if (box.oneWay && (pingu.vy < 0 || prevBottom > box.top + 8)) continue;
    if (pingu.vy > 0) {
      pingu.y = box.top - pingu.h;
      if (!wasGrounded && pingu.vy > 180) {
        pingu.scaleX = 1.24;
        pingu.scaleY = 0.78;
        sfx(140, 80, 0.05, "sine");
        burst(pingu.x + pingu.w / 2, pingu.y + pingu.h, "#ffffff", 4);
      }
      pingu.vy = 0;
      pingu.grounded = true;
      standingEl = box.el;
    } else if (pingu.vy < 0) {
      pingu.y = box.bottom;
      pingu.vy = 0;
    }
  }

  if (pingu.y < 0) { pingu.y = 0; if (pingu.vy < 0) pingu.vy = 0; }
  if (pingu.y > world.clientHeight + 60) spawnAtStart();
  const recover = 1 - Math.exp(-14 * dt);
  pingu.scaleX += (1 - pingu.scaleX) * recover;
  pingu.scaleY += (1 - pingu.scaleY) * recover;

  updateInteractions(origin);
}

function updatePinguState() {
  let cls = "state-idle";
  if (pingu.invuln > 0) cls = "state-hit";
  else if (!pingu.grounded) cls = "state-jump";
  else if (Math.abs(pingu.vx) > 25) cls = "state-run";
  pinguEl.className = cls;
}

function render() {
  updatePinguState();
  pinguEl.style.transform = `translate3d(${pingu.x.toFixed(1)}px, ${pingu.y.toFixed(1)}px, 0)`;
  visualEl.style.transform = `scale(${(pingu.dir * pingu.scaleX).toFixed(3)}, ${pingu.scaleY.toFixed(3)})`;
}

function loop(now) {
  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;
  if (state === "play") {
    updateSlider(dt);
    updatePhysics(dt);
    render();
    if (window.addonUpdate) addonUpdate(dt);
  }
  requestAnimationFrame(loop);
}

window.addEventListener("load", () => { if (state === "start") { spawnAtStart(); render(); } });
clearForm();
initSnow();
updateFormState();
spawnAtStart();
render();
requestAnimationFrame(loop);
