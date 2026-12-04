let tpCooldown = 0;

function addonReset() {
  tpCooldown = 0;
  for (const el of world.querySelectorAll("[data-push]")) {
    el.dataset.pushX = "0";
    el.style.transform = "translate3d(0, 0, 0)";
  }
  for (const el of world.querySelectorAll("[data-crumble]")) {
    delete el.dataset.crackTimer;
    delete el.dataset.respawnTimer;
    el.classList.remove("cracking", "fallen");
    el.dataset.solid = "";
  }
  for (const el of world.querySelectorAll("[data-spring]")) {
    el.classList.remove("sprung");
  }
}

function addonUpdate(dt) {
  if (tpCooldown > 0) tpCooldown = Math.max(0, tpCooldown - dt);
  const origin = getWorldOrigin();

  // <button data-spring>: launches Pingu high and squashes button
  for (const btn of world.querySelectorAll("[data-spring]")) {
    const box = toLocalBox(btn, origin.x, origin.y);
    if (pingu.grounded && standingEl === btn) {
      pingu.vy = -760;
      pingu.grounded = false;
      pingu.scaleX = 0.74;
      pingu.scaleY = 1.28;
      btn.classList.add("sprung");
      setTimeout(() => btn.classList.remove("sprung"), 180);
      sfx(320, 880, 0.14, "sine");
      burst(pingu.x + pingu.w / 2, box.top, "#ffbe0b", 8);
      setToast("🚀 Bouton ressort activé ! Boing !");
    }
  }

  // <p data-ice>: slippery low-friction glide when standing on ice paragraph
  if (pingu.grounded && standingEl && standingEl.hasAttribute("data-ice")) {
    if (getInputDir() === 0) {
      pingu.x = Math.max(0, Math.min(world.clientWidth - pingu.w, pingu.x + pingu.dir * 125 * dt));
    }
  }

  // <a data-tp>: teleporter link to target element
  if (tpCooldown <= 0) {
    for (const link of world.querySelectorAll("a[data-tp]")) {
      if (!overlaps(pingu, toLocalBox(link, origin.x, origin.y), 4, 24)) continue;
      const target = document.getElementById(link.dataset.tp);
      if (!target) continue;
      const tBox = toLocalBox(target, origin.x, origin.y);
      burst(pingu.x + pingu.w / 2, pingu.y + pingu.h / 2, "#19a7ce", 10);
      pingu.x = Math.max(0, Math.min(world.clientWidth - pingu.w, tBox.left));
      pingu.y = Math.max(0, tBox.top - pingu.h - 4);
      pingu.vy = -120;
      tpCooldown = 1.2;
      link.classList.add("tp-flash");
      target.classList.add("tp-flash");
      setTimeout(() => { link.classList.remove("tp-flash"); target.classList.remove("tp-flash"); }, 320);
      sfx(680, 1180, 0.14, "triangle");
      burst(pingu.x + pingu.w / 2, pingu.y + pingu.h / 2, "#74c0fc", 10);
      setToast("🔗 Téléportation via balise <a> réussie !");
      break;
    }
  }

  // <input data-push>: pushable DOM block
  const dir = getInputDir();
  if (dir !== 0) {
    for (const blk of world.querySelectorAll("[data-push]")) {
      const box = toLocalBox(blk, origin.x, origin.y);
      const touchingSide = overlaps(pingu, box, 4, -4);
      if (!touchingSide) continue;
      const pushX = parseFloat(blk.dataset.pushX || "0") + dir * 135 * dt;
      const clamped = Math.max(-80, Math.min(180, pushX));
      blk.dataset.pushX = String(clamped);
      blk.style.transform = `translate3d(${clamped.toFixed(1)}px, 0, 0)`;
    }
  }

  // [data-crumble]: cracks under Pingu, falls/disappears, then respawns
  for (const el of world.querySelectorAll("[data-crumble]")) {
    if (el.dataset.respawnTimer) {
      const rem = parseFloat(el.dataset.respawnTimer) - dt;
      if (rem <= 0) {
        delete el.dataset.respawnTimer;
        el.classList.remove("fallen");
        el.dataset.solid = "";
      } else {
        el.dataset.respawnTimer = String(rem);
      }
      continue;
    }
    if (pingu.grounded && standingEl === el && !el.dataset.crackTimer) {
      el.dataset.crackTimer = "0.45";
      el.classList.add("cracking");
      setToast("🍪 Attention ! Cet élément HTML se fissure !");
    }
    if (el.dataset.crackTimer) {
      const left = parseFloat(el.dataset.crackTimer) - dt;
      if (left <= 0) {
        delete el.dataset.crackTimer;
        el.classList.remove("cracking");
        el.classList.add("fallen");
        el.removeAttribute("data-solid");
        el.dataset.respawnTimer = "2.8";
        sfx(210, 90, 0.14, "sawtooth");
      } else {
        el.dataset.crackTimer = String(left);
      }
    }
  }
}

const themeBtn = document.getElementById("theme-btn");

function setDarkMode(on) {
  document.body.classList.toggle("dark-mode", on);
  if (themeBtn) themeBtn.textContent = on ? "☀️ Light (T)" : "🌙 Dark (T)";
}

function toggleDarkMode() {
  const next = !document.body.classList.contains("dark-mode");
  setDarkMode(next);
  sfx(next ? 240 : 480, next ? 520 : 280, 0.12, "sine");
  burst(pingu.x + pingu.w / 2, pingu.y + pingu.h / 2, next ? "#c084fc" : "#ffbe0b", 8);
  setToast(next ? "🌙 Mode Sombre activé : plateformes secrètes révélées !" : "☀️ Mode Clair activé : retour à la normale !");
}

if (themeBtn) {
  themeBtn.addEventListener("click", () => {
    toggleDarkMode();
    themeBtn.blur();
  });
}

window.addEventListener("keydown", (e) => {
  if (e.target.matches("input, textarea") || document.querySelector('dialog[open]')) return;
  if (e.code === "KeyT" && !e.repeat && state === "play") toggleDarkMode();
});

const _baseAddonReset = addonReset;
addonReset = function () {
  _baseAddonReset();
  setDarkMode(false);
};

const muteBtn = document.getElementById("mute-btn");
const panicEl = document.getElementById("pingu-panic");
let isMuted = false;
let wasGroundedFeel = true;

const _origSfx = sfx;
sfx = function (...args) {
  if (!isMuted) _origSfx(...args);
};

function toggleMute() {
  isMuted = !isMuted;
  if (muteBtn) muteBtn.textContent = isMuted ? "🔇" : "🔊";
  setToast(isMuted ? "🔇 Son coupé (M)" : "🔊 Son activé (M)");
}

if (muteBtn) {
  muteBtn.addEventListener("click", () => {
    toggleMute();
    muteBtn.blur();
  });
}

window.addEventListener("keydown", (e) => {
  if (e.target.matches("input, textarea") || document.querySelector('dialog[open]')) return;
  if (e.code === "KeyM" && !e.repeat) toggleMute();
});

const _origShowEndFeel = showEnd;
showEnd = function (won) {
  if (!won) {
    burst(pingu.x + pingu.w / 2, pingu.y + pingu.h / 2, "#ef476f", 18);
    pinguEl.classList.add("state-dead");
  } else {
    burst(pingu.x + pingu.w / 2, pingu.y + pingu.h / 2, "#ffbe0b", 18);
  }
  _origShowEndFeel(won);
};

const _baseUpdateFeel = addonUpdate;
addonUpdate = function (dt) {
  _baseUpdateFeel(dt);

  // Jump takeoff particles
  if (wasGroundedFeel && !pingu.grounded && pingu.vy < -100) {
    burst(pingu.x + pingu.w / 2, pingu.y + pingu.h, "#74c0fc", 6);
  }
  wasGroundedFeel = pingu.grounded;

  // Falling panic reaction when dropping fast
  const fallingFast = !pingu.grounded && pingu.vy > 380;
  pinguEl.classList.toggle("state-fall", fallingFast);
  if (panicEl && fallingFast && pingu.y > world.clientHeight - 160) {
    panicEl.textContent = "🐧!";
  } else if (panicEl) {
    panicEl.textContent = "😱";
  }
};

const _resetFeel = addonReset;
addonReset = function () {
  _resetFeel();
  wasGroundedFeel = true;
  pinguEl.classList.remove("state-fall", "state-dead");
};

const kpsConsole = document.getElementById("kps-console");
const DEATH_QUIPS = [
  "segfault dans la nageoire gauche (core dumped).",
  "Pingu a essayé de push --force sur la banquise.",
  "Erreur fatale : café = null à 3h42 du matin.",
  "NullPointerException : poisson introuvable dans le DOM.",
];
const WIN_QUIPS = [
  "Code propre, café chaud, jury conquis !",
  "Zéro bug en prod (promis, on n'a pas regardé la console).",
  "Pingu passe root sur le serveur de l'ESIEA !",
];

function logConsole(msg) {
  if (!kpsConsole) return;
  const t = typeof elapsed === "number" ? elapsed.toFixed(1) : "0.0";
  kpsConsole.textContent = `[${t}s] kps@pingu:~$ ${msg}`;
}

const _origSetToastKps = setToast;
setToast = function (text) {
  _origSetToastKps(text);
  logConsole(text);
};

const _origShowEndKps = showEnd;
showEnd = function (won) {
  _origShowEndKps(won);
  overlay.classList.toggle("kernel-panic", !won);
  overlay.classList.toggle("win-screen", won);

  if (!won) {
    const quip = DEATH_QUIPS[Math.floor(Math.random() * DEATH_QUIPS.length)];
    overlayTitle.textContent = "💀 KERNEL PANIC — KPS OS";
    overlayMsg.textContent =
      `[ ${elapsed.toFixed(2)}s ] Oops: PinguSegfault at 0x00000404\n` +
      `Cause: ${quip}\n` +
      `Stack: validateForm() < pingu.jump() < banquise.sys`;
    logConsole(`KERNEL PANIC (${quip})`);
  } else {
    const quip = WIN_QUIPS[Math.floor(Math.random() * WIN_QUIPS.length)];
    overlayTitle.textContent = "200 OK — KPS VALIDÉ !";
    overlayMsg.textContent = `${quip} Temps : ${elapsed.toFixed(1)}s.`;
    logConsole(`200 OK — Formulaire validé en ${elapsed.toFixed(1)}s`);
  }
};

let cooldown404 = 0;

const _baseUpdateKps = addonUpdate;
addonUpdate = function (dt) {
  _baseUpdateKps(dt);
  if (cooldown404 > 0) cooldown404 = Math.max(0, cooldown404 - dt);
  const origin = getWorldOrigin();

  // Enter 404 glitch zone when touching /404 link
  if (!world.classList.contains("mode-404") && cooldown404 <= 0) {
    const link404 = world.querySelector("[data-enter-404]");
    if (link404 && overlaps(pingu, toLocalBox(link404, origin.x, origin.y), 4, 24)) {
      world.classList.add("mode-404");
      sfx(180, 420, 0.2, "sawtooth");
      burst(pingu.x + pingu.w / 2, pingu.y + pingu.h / 2, "#ef476f", 12);
      setToast("GET /diplome -> 404 Not Found ! Touche le bloc 301 Redirect !");
    }
  } else if (world.classList.contains("mode-404")) {
    const exit404 = world.querySelector("[data-exit-404]");
    if (exit404 && overlaps(pingu, toLocalBox(exit404, origin.x, origin.y), 6, 6)) {
      world.classList.remove("mode-404");
      cooldown404 = 2.0;
      pingu.hp = Math.min(3, pingu.hp + 1);
      updateFormState();
      pingu.vy = -420;
      sfx(520, 880, 0.14, "triangle");
      burst(pingu.x + pingu.w / 2, pingu.y + pingu.h / 2, "#06d6a0", 12);
      setToast("301 Moved Permanently : retour sur la page (+1 ❤️) !");
    }
  }
};

const _resetKps = addonReset;
addonReset = function () {
  _resetKps();
  cooldown404 = 0;
  world.classList.remove("mode-404");
  overlay.classList.remove("kernel-panic", "win-screen");
  logConsole("init pingu.exe --ready");
};

const KONAMI = ["arrowup", "arrowup", "arrowdown", "arrowdown", "arrowleft", "arrowright", "arrowleft", "arrowright", "b", "a"];
let konamiIdx = 0;
const sudoEgg = document.getElementById("sudo-egg");

function unlockRootSecret() {
  if (document.body.classList.contains("root-secret")) return;
  document.body.classList.add("root-secret");
  [440, 554, 659, 880].forEach((f, i) => setTimeout(() => sfx(f, f * 1.04, 0.12, "square"), i * 70));
  burst(pingu.x + pingu.w / 2, pingu.y + pingu.h / 2, "#4ade80", 18);
  setToast("👑 EASTER EGG : Mode SUDO ROOT débloqué ! Atteins la sortie verte en haut à droite !");
}

if (sudoEgg) {
  sudoEgg.addEventListener("click", unlockRootSecret);
}

window.addEventListener("keydown", (e) => {
  if (e.target.matches("input, textarea") || document.querySelector('dialog[open]')) return;
  const k = e.key.toLowerCase();
  if (k === KONAMI[konamiIdx]) {
    konamiIdx += 1;
    if (konamiIdx === KONAMI.length) {
      konamiIdx = 0;
      unlockRootSecret();
    }
  } else {
    konamiIdx = k === KONAMI[0] ? 1 : 0;
  }
});

const _baseUpdateEgg = addonUpdate;
addonUpdate = function (dt) {
  _baseUpdateEgg(dt);
  if (!document.body.classList.contains("root-secret")) return;

  // Slight low-gravity float boost in Root mode so Pingu can reach the secret exit
  if (!pingu.grounded && keys.has("Space")) pingu.vy -= 260 * dt;

  const rootGoal = world.querySelector("[data-root-goal]");
  if (rootGoal && overlaps(pingu, toLocalBox(rootGoal, getWorldOrigin().x, getWorldOrigin().y), 6, 6)) {
    showEnd(true);
    overlayTitle.textContent = "👑 ROOT ACCESS — FIN SECRÈTE (UID=0)";
    overlayMsg.textContent = `Pingu a hacké le kernel via l'Easter Egg en ${elapsed.toFixed(1)}s et supprimé les partiels d'ESIEA !`;
    logConsole("SUDO ROOT ENDING unlocked!");
  }
};

const _resetEgg = addonReset;
addonReset = function () {
  _resetEgg();
  konamiIdx = 0;
  document.body.classList.remove("root-secret");
};

document.addEventListener("click", (e) => {
  e.target.closest?.("button")?.blur();
});

window.addEventListener("resize", () => {
  pingu.x = Math.max(0, Math.min(world.clientWidth - pingu.w, pingu.x));
  pingu.y = Math.max(0, Math.min(world.clientHeight - pingu.h, pingu.y));
  if (state === "play") render();
});
