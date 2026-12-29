(() => {
  "use strict";

  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");
  const W = canvas.width; // 960
  const H = canvas.height; // 600

  // HUD elements
  const hudLevel = document.getElementById("hudLevel");
  const hudLatched = document.getElementById("hudLatched");
  const hudDepth = document.getElementById("hudDepth");
  const hudHullText = document.getElementById("hudHullText");
  const hudHullBar = document.getElementById("hudHullBar");
  const hudTempState = document.getElementById("hudTempState");
  const hudTempNeedle = document.getElementById("hudTempNeedle");
  const hudAmbientBand = document.getElementById("hudAmbientBand");
  const hudCyclePhase = document.getElementById("hudCyclePhase");
  const hudCycleVal = document.getElementById("hudCycleVal");
  const hudScore = document.getElementById("hudScore");
  const hudBest = document.getElementById("hudBest");
  const hudPulseBar = document.getElementById("hudPulseBar");
  const hudStatusDot = document.getElementById("hudStatusDot");
  const hudStatusText = document.getElementById("hudStatusText");
  const hudMuteBtn = document.getElementById("hudMuteBtn");
  const hudRestartBtn = document.getElementById("hudRestartBtn");

  // Overlays
  const titleOverlay = document.getElementById("titleOverlay");
  const pauseOverlay = document.getElementById("pauseOverlay");
  const levelCompleteOverlay = document.getElementById("levelCompleteOverlay");
  const victoryOverlay = document.getElementById("victoryOverlay");
  const gameOverOverlay = document.getElementById("gameOverOverlay");
  const startBtn = document.getElementById("startBtn");
  const resumeBtn = document.getElementById("resumeBtn");
  const nextLevelBtn = document.getElementById("nextLevelBtn");
  const victoryRestartBtn = document.getElementById("victoryRestartBtn");
  const restartBtn = document.getElementById("restartBtn");
  const levelCompleteCrest = document.getElementById("levelCompleteCrest");
  const lcDepth = document.getElementById("lcDepth");
  const lcScore = document.getElementById("lcScore");
  const vicDepth = document.getElementById("vicDepth");
  const vicScore = document.getElementById("vicScore");
  const vicBest = document.getElementById("vicBest");
  const finalDepth = document.getElementById("finalDepth");
  const finalScore = document.getElementById("finalScore");
  const finalBest = document.getElementById("finalBest");

  const BEST_KEY = "nautilus_bimetallic_best";
  let bestScore = Number(localStorage.getItem(BEST_KEY) || 0);
  hudBest.textContent = String(bestScore).padStart(3, "0");

  // Utilities
  function clamp(v, min, max, fallback = 0) {
    return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
  }

  // Procedural Web Audio synth (zero external files)
  const SFX = (() => {
    let actx = null;
    let muted = false;

    function ensure() {
      if (muted) return null;
      if (!actx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        actx = new AC();
      }
      if (actx.state === "suspended") actx.resume();
      return actx;
    }

    function noiseBurst(dur, filterFreq, gainVal) {
      const c = ensure();
      if (!c) return;
      const len = Math.floor(c.sampleRate * dur);
      const buf = c.createBuffer(1, len, c.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      const src = c.createBufferSource();
      src.buffer = buf;
      const flt = c.createBiquadFilter();
      flt.type = "bandpass";
      flt.frequency.value = filterFreq;
      const g = c.createGain();
      g.gain.setValueAtTime(gainVal, c.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur);
      src.connect(flt).connect(g).connect(c.destination);
      src.start();
    }

    function tone(type, f1, f2, dur, gainVal) {
      const c = ensure();
      if (!c) return;
      const osc = c.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(f1, c.currentTime);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, f2), c.currentTime + dur);
      const g = c.createGain();
      g.gain.setValueAtTime(gainVal, c.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur);
      osc.connect(g).connect(c.destination);
      osc.start();
      osc.stop(c.currentTime + dur);
    }

    return {
      toggleMute() {
        muted = !muted;
        if (hudMuteBtn) hudMuteBtn.textContent = muted ? "MUTED" : "AUDIO ON";
      },
      hiss: () => noiseBurst(0.24, 2200, 0.12),
      crack: () => {
        noiseBurst(0.09, 3400, 0.2);
        tone("triangle", 420, 90, 0.08, 0.12);
      },
      latchSnap: () => {
        tone("square", 880, 1320, 0.06, 0.11);
        setTimeout(() => tone("triangle", 1180, 760, 0.08, 0.09), 50);
      },
      rumble: () => tone("sawtooth", 92, 36, 0.3, 0.15),
      sonar: () => tone("sine", 980, 520, 0.38, 0.12),
      alarm: () => {
        tone("square", 620, 480, 0.12, 0.08);
        setTimeout(() => tone("square", 620, 480, 0.12, 0.08), 150);
      },
    };
  })();

  if (hudMuteBtn) hudMuteBtn.addEventListener("click", () => SFX.toggleMute());

  // State machine
  const STATES = Object.freeze({
    MENU: "MENU",
    PLAYING: "PLAYING",
    LEVEL_COMPLETE: "LEVEL_COMPLETE",
    GAME_OVER: "GAME_OVER",
    VICTORY: "VICTORY",
    PAUSED: "PAUSED",
  });

  // Level definitions: 2 rigs -> 3 rigs -> 4 rigs (tuned for fair play)
  const LEVELS = [
    { num: 1, count: 2, depth: 250, min: -92, max: 92, tol: 24, freq: 0.36, magnets: 0 },
    { num: 2, count: 3, depth: 600, min: -86, max: 86, tol: 21, freq: 0.44, magnets: 1 },
    { num: 3, count: 4, depth: 1000, min: -84, max: 84, tol: 19, freq: 0.48, magnets: 1 },
  ];

  const FIXED_STEP = 1 / 60;
  const MAX_DT = 0.05;
  const LATCH_HOLD_REQUIRED = 0.35;
  const BALLAST_PRESETS = [20, 40, 65, 90];

  let state = STATES.MENU;
  let levelIdx = 0;
  let lastTime = 0;
  let accumulator = 0;
  let elapsed = 0;
  let score = 0;
  let hull = 100;
  let shake = 0;
  let ambientTemp = 0;
  let gateCharge = 0;
  let gateOpen = 0;
  let selectedRig = 0;
  let invuln = 0;
  let pulseCharge = 100;

  let rigs = [];
  let magnets = [];
  let particles = [];
  let plankton = [];
  let bubbles = [];

  const keys = Object.create(null);

  function initAmbient() {
    plankton = [];
    for (let i = 0; i < 60; i++) {
      plankton.push({
        x: Math.random() * W,
        y: Math.random() * H,
        r: 0.8 + Math.random() * 2.1,
        s: 12 + Math.random() * 24,
        a: 0.16 + Math.random() * 0.42,
      });
    }
  }

  function buildLevel(idx) {
    levelIdx = clamp(idx, 0, LEVELS.length - 1, 0);
    const cfg = LEVELS[levelIdx];
    rigs = [];
    magnets = [];
    particles = [];
    bubbles = [];
    gateCharge = 0;
    gateOpen = 0;
    selectedRig = 0;
    invuln = 0;
    pulseCharge = 100;

    const usableW = W - 150;
    const gap = 22;
    const rigW = Math.min(220, (usableW - gap * (cfg.count - 1)) / cfg.count);
    const totalW = cfg.count * rigW + (cfg.count - 1) * gap;
    const startX = (W - 70 - totalW) * 0.5;
    const rigY = 175;
    const rigH = 265;

    for (let i = 0; i < cfg.count; i++) {
      const target = i % 2 === 0 ? -34 + (i * 8) : 34 - (i * 6);
      const startHeat = i % 2 === 0 ? 58 : -58; // Always start off-target so player MUST work
      rigs.push({
        id: i,
        x: startX + i * (rigW + gap),
        y: rigY,
        w: rigW,
        h: rigH,
        ballast: startHeat > 0 ? 82 : 18,
        heat: startHeat,
        target: clamp(target, -55, 55, 0),
        min: cfg.min,
        max: cfg.max,
        bendAngle: 0,
        latch: "OPEN",
        latchHold: 0,
      });
    }

    for (let m = 0; m < cfg.magnets; m++) {
      magnets.push({
        x: startX + rigW * 0.5 + m * (rigW + gap),
        y: 125 + m * 20,
        w: 44,
        h: 26,
        bandMin: 80,
        bandMax: 165,
        vy: 55 + m * 15,
        vx: (m % 2 === 0 ? 1 : -1) * 78,
      });
    }
  }

  function hideAllOverlays() {
    titleOverlay.classList.add("hidden");
    pauseOverlay.classList.add("hidden");
    levelCompleteOverlay.classList.add("hidden");
    victoryOverlay.classList.add("hidden");
    gameOverOverlay.classList.add("hidden");
  }

  function resetGame() {
    elapsed = 0;
    accumulator = 0;
    ambientTemp = 0;
    score = 0;
    hull = 100;
    shake = 0;
    buildLevel(0);
  }

  function startGame() {
    resetGame();
    state = STATES.PLAYING;
    hideAllOverlays();
    updateHUD();
  }

  function retryCurrentLevel() {
    hull = 100;
    shake = 0;
    ambientTemp = 0;
    buildLevel(levelIdx);
    state = STATES.PLAYING;
    hideAllOverlays();
    updateHUD();
  }

  function advanceLevel() {
    if (levelIdx + 1 >= LEVELS.length) return;
    hull = clamp(hull + 25, 0, 100, 100);
    buildLevel(levelIdx + 1);
    state = STATES.PLAYING;
    hideAllOverlays();
    updateHUD();
  }

  function completeLevel() {
    SFX.sonar();
    if (score > bestScore) {
      bestScore = score;
      localStorage.setItem(BEST_KEY, String(bestScore));
    }
    hudBest.textContent = String(bestScore).padStart(3, "0");
    hideAllOverlays();
    const depth = LEVELS[levelIdx].depth;
    if (levelIdx + 1 >= LEVELS.length) {
      state = STATES.VICTORY;
      vicDepth.textContent = `${depth}m`;
      vicScore.textContent = String(score);
      vicBest.textContent = String(bestScore);
      victoryOverlay.classList.remove("hidden");
    } else {
      state = STATES.LEVEL_COMPLETE;
      levelCompleteCrest.textContent = `SECTOR ${levelIdx + 1}`;
      lcDepth.textContent = `${depth}m`;
      lcScore.textContent = String(score);
      levelCompleteOverlay.classList.remove("hidden");
    }
    updateHUD();
  }

  function endGame() {
    SFX.alarm();
    state = STATES.GAME_OVER;
    if (score > bestScore) {
      bestScore = score;
      localStorage.setItem(BEST_KEY, String(bestScore));
    }
    finalDepth.textContent = `${LEVELS[levelIdx].depth}m`;
    finalScore.textContent = String(score);
    finalBest.textContent = String(bestScore);
    hudBest.textContent = String(bestScore).padStart(3, "0");
    hideAllOverlays();
    gameOverOverlay.classList.remove("hidden");
    updateHUD();
  }

  function togglePause() {
    if (state === STATES.PLAYING) {
      state = STATES.PAUSED;
      pauseOverlay.classList.remove("hidden");
    } else if (state === STATES.PAUSED) {
      state = STATES.PLAYING;
      pauseOverlay.classList.add("hidden");
    }
  }

  function burst(x, y, color, count = 14) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 45 + Math.random() * 140;
      particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0.35 + Math.random() * 0.35,
        maxLife: 0.7,
        r: 2 + Math.random() * 3,
        color,
      });
    }
  }

  function setBallast(pct) {
    const r = rigs[selectedRig];
    if (!r || r.latch === "LOCKED") return;
    r.ballast = clamp(pct, 0, 100, 50);
  }

  function triggerSteamPulse() {
    if (pulseCharge < 100 || state !== STATES.PLAYING) return;
    pulseCharge = 0;
    SFX.hiss();
    SFX.sonar();
    // Vent stabilizes all unlocked rigs slightly toward their target
    for (const r of rigs) {
      if (r.latch !== "LOCKED") {
        r.heat += (r.target - r.heat) * 0.4;
        burst(r.x + r.w * 0.5, r.y + r.h * 0.5, "#6ff3dc", 12);
      }
    }
  }

  // Input listeners
  window.addEventListener("keydown", (e) => {
    const code = e.code;
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(code)) {
      e.preventDefault();
    }
    keys[code] = true;

    if (code === "KeyM") SFX.toggleMute();
    else if (code === "Digit1") setBallast(BALLAST_PRESETS[0]);
    else if (code === "Digit2") setBallast(BALLAST_PRESETS[1]);
    else if (code === "Digit3") setBallast(BALLAST_PRESETS[2]);
    else if (code === "Digit4") setBallast(BALLAST_PRESETS[3]);
    else if (code === "ArrowLeft" || code === "KeyA") {
      if (state === STATES.PLAYING && rigs.length > 0) {
        selectedRig = (selectedRig - 1 + rigs.length) % rigs.length;
      }
    } else if (code === "ArrowRight" || code === "KeyD") {
      if (state === STATES.PLAYING && rigs.length > 0) {
        selectedRig = (selectedRig + 1) % rigs.length;
      }
    } else if (code === "Space" && state === STATES.PLAYING) {
      triggerSteamPulse();
    } else if (code === "KeyP" && (state === STATES.PLAYING || state === STATES.PAUSED)) {
      togglePause();
    } else if (code === "KeyR" && state === STATES.GAME_OVER) {
      retryCurrentLevel();
    } else if (
      code === "KeyR" &&
      (state === STATES.PLAYING ||
        state === STATES.PAUSED ||
        state === STATES.VICTORY)
    ) {
      startGame();
    } else if (code === "Enter" && state === STATES.MENU) {
      startGame();
    } else if (code === "Enter" && state === STATES.LEVEL_COMPLETE) {
      advanceLevel();
    }
  });

  window.addEventListener("keyup", (e) => {
    keys[e.code] = false;
  });

  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const r = rigs[selectedRig];
    if (!r || r.latch === "LOCKED") return;
    setBallast(r.ballast + (e.deltaY > 0 ? 6 : -6));
  }, { passive: false });

  canvas.addEventListener("click", (e) => {
    if (state !== STATES.PLAYING) return;
    const rect = canvas.getBoundingClientRect();
    const mx = ((e.clientX - rect.left) / rect.width) * W;
    const my = ((e.clientY - rect.top) / rect.height) * H;
    for (let i = 0; i < rigs.length; i++) {
      const r = rigs[i];
      if (mx >= r.x && mx <= r.x + r.w && my >= r.y && my <= r.y + r.h) {
        selectedRig = i;
        break;
      }
    }
  });

  document.querySelectorAll(".mini-btn[data-ballast]").forEach((btn) => {
    btn.addEventListener("click", () => setBallast(Number(btn.dataset.ballast)));
  });

  startBtn.addEventListener("click", startGame);
  resumeBtn.addEventListener("click", togglePause);
  nextLevelBtn.addEventListener("click", advanceLevel);
  victoryRestartBtn.addEventListener("click", startGame);
  restartBtn.addEventListener("click", retryCurrentLevel);
  if (hudRestartBtn) hudRestartBtn.addEventListener("click", startGame);

  function update(dt) {
    elapsed += dt;

    // Ambient plankton specks always drift
    for (const p of plankton) {
      p.x -= p.s * dt;
      p.y += Math.sin(elapsed + p.r) * 8 * dt;
      if (p.x < -6) {
        p.x = W + 6;
        p.y = Math.random() * H;
      }
    }

    if (state !== STATES.PLAYING) return;

    const cfg = LEVELS[levelIdx];
    ambientTemp = Math.sin(elapsed * cfg.freq);
    if (invuln > 0) invuln = Math.max(0, invuln - dt);
    if (shake > 0) shake = Math.max(0, shake - dt * 24);
    pulseCharge = clamp(pulseCharge + dt * 16, 0, 100, 100);

    // Direct W/S or ArrowUp/Down tuning: UP bends strip UP, DOWN bends strip DOWN
    const active = rigs[selectedRig];
    if (active && active.latch !== "LOCKED") {
      if (keys["ArrowUp"] || keys["KeyW"]) {
        active.ballast = clamp(active.ballast + 62 * dt, 0, 100, 50);
      }
      if (keys["ArrowDown"] || keys["KeyS"]) {
        active.ballast = clamp(active.ballast - 62 * dt, 0, 100, 50);
      }
    }

    // Update each bimetallic rig
    let lockedCount = 0;
    let anyOverStress = false;
    for (const r of rigs) {
      // Rising vent bubbles beneath every rig
      if (Math.random() < 0.22) {
        bubbles.push({
          x: r.x + r.w * 0.5 + (Math.random() - 0.5) * 44,
          y: H - 52,
          vy: -45 - Math.random() * 55,
          r: 2 + Math.random() * 3,
          life: 1.0,
        });
      }

      if (r.latch === "LOCKED") {
        lockedCount += 1;
        r.heat += (r.target - r.heat) * Math.min(1, dt * 8);
        r.bendAngle = Number((-(r.heat / 100) * 34).toFixed(1));
        continue;
      }

      // High ballast (>50) heats faster; low ballast (<50) cools faster
      const ballastFactor = (r.ballast - 50) / 50; // -1 .. +1
      r.heat += (ballastFactor * 52 + ambientTemp * 12) * dt;
      r.heat = clamp(r.heat, -100, 100, 0);
      r.bendAngle = Number((-(r.heat / 100) * 34).toFixed(1));

      // Check green target bracket hold (0.35s to LOCK)
      const inBracket = Math.abs(r.heat - r.target) <= cfg.tol;
      if (inBracket) {
        r.latchHold = Math.min(LATCH_HOLD_REQUIRED, r.latchHold + dt);
        if (r.latchHold >= LATCH_HOLD_REQUIRED) {
          r.latch = "LOCKED";
          lockedCount += 1;
          score += 25;
          hull = clamp(hull + 15, 0, 100, 100); // Locking a rig reinforces hull
          SFX.latchSnap();
          burst(r.x + r.w * 0.5, r.y + r.h * 0.45, "#ffe066", 18);
          burst(r.x + r.w * 0.5, r.y + r.h * 0.45, "#3fe0c5", 10);
          // Auto-advance selection to next unlocked rig
          const nextIdx = rigs.findIndex((item) => item.latch !== "LOCKED");
          if (nextIdx !== -1) selectedRig = nextIdx;
        }
      } else {
        r.latchHold = Math.max(0, r.latchHold - dt * 1.4);
      }

      // Flag thermal stress if unlocked rig hits extreme edge
      if (r.heat <= r.min || r.heat >= r.max) {
        anyOverStress = true;
      }
    }

    // Only drain gently if a rig is pinned at extreme edge; Level 1 has no stress drain
    if (anyOverStress && levelIdx > 0 && invuln <= 0) {
      hull = clamp(hull - 0.8 * dt, 0, 100, 0);
    }

    // Moving magnets in edged depth bands (AABB hit on unlocked rig > 60 ballast)
    for (const m of magnets) {
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      if (m.x < 40 || m.x > W - 110) m.vx *= -1;
      if (m.y < m.bandMin || m.y > m.bandMax) m.vy *= -1;

      for (const r of rigs) {
        if (r.latch === "LOCKED" || r.ballast <= 60) continue;
        const hit =
          m.x + m.w * 0.5 > r.x &&
          m.x - m.w * 0.5 < r.x + r.w &&
          m.y + m.h * 0.5 > r.y - 20 &&
          m.y - m.h * 0.5 < r.y + r.h;
        if (hit && invuln <= 0) {
          invuln = 1.0;
          hull = clamp(hull - 10, 0, 100, 0);
          r.ballast = clamp(r.ballast - 18, 0, 100, 50);
          shake = 9;
          SFX.crack();
          SFX.rumble();
          burst(m.x, m.y, "#ff5d5d", 14);
        }
      }
    }

    if (hull <= 0) {
      endGame();
      return;
    }

    // Power gate charges to 100% when ALL rigs are locked
    if (lockedCount === rigs.length && rigs.length > 0) {
      gateCharge = clamp(gateCharge + dt * 0.9, 0, 1, 1);
      if (gateCharge >= 1) {
        gateOpen = clamp(gateOpen + dt * 1.4, 0, 1, 1);
        if (gateOpen >= 1) {
          completeLevel();
          return;
        }
      }
    } else {
      gateCharge = lockedCount / Math.max(1, rigs.length);
      gateOpen = Math.max(0, gateOpen - dt);
    }

    // Update bubbles & particles
    for (let i = bubbles.length - 1; i >= 0; i--) {
      const b = bubbles[i];
      b.y += b.vy * dt;
      b.life -= dt;
      if (b.life <= 0 || b.y < 140) bubbles.splice(i, 1);
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) particles.splice(i, 1);
    }

    updateHUD();
  }

  function updateHUD() {
    const cfg = LEVELS[levelIdx];
    const lockedCount = rigs.filter((r) => r.latch === "LOCKED").length;
    const active = rigs[selectedRig] || { heat: 0, latch: "OPEN" };

    hudLevel.textContent = `${cfg.num}/${LEVELS.length}`;
    hudLatched.textContent = `${lockedCount}/${rigs.length}`;
    hudDepth.textContent = `${String(cfg.depth).padStart(4, "0")}m`;
    hudHullText.textContent = `${Math.ceil(hull)}%`;
    hudHullBar.style.width = `${clamp(hull, 0, 100, 0)}%`;
    hudScore.textContent = String(score).padStart(3, "0");
    hudPulseBar.style.width = `${clamp(pulseCharge, 0, 100, 0)}%`;

    hudTempNeedle.style.left = `${clamp(50 + active.heat * 0.48, 4, 96, 50)}%`;
    const bandW = Math.abs(ambientTemp) * 48;
    if (ambientTemp >= 0) {
      hudAmbientBand.style.left = "50%";
      hudAmbientBand.style.width = `${bandW}%`;
      hudAmbientBand.style.background = "rgba(255, 148, 56, 0.48)";
      hudCyclePhase.textContent = ambientTemp > 0.12 ? "EXPANSION" : "EQUILIBRIUM";
      hudCyclePhase.style.color = ambientTemp > 0.12 ? "#ffb84d" : "#849eb3";
    } else {
      hudAmbientBand.style.left = `${50 - bandW}%`;
      hudAmbientBand.style.width = `${bandW}%`;
      hudAmbientBand.style.background = "rgba(74, 174, 255, 0.48)";
      hudCyclePhase.textContent = ambientTemp < -0.12 ? "CONTRACTION" : "EQUILIBRIUM";
      hudCyclePhase.style.color = ambientTemp < -0.12 ? "#6ec6ff" : "#849eb3";
    }
    hudCycleVal.textContent = `${ambientTemp >= 0 ? "+" : ""}${Math.round(ambientTemp * 100)}%`;

    if (Math.abs(active.heat) > 75) {
      hudTempState.textContent = active.heat > 0 ? "OVERHEAT" : "CRYOLOCK";
      hudTempState.style.color = "#ff5d5d";
      hudStatusDot.className = "status-dot danger";
      hudStatusText.textContent = "THERMAL STRESS";
      hudStatusText.style.color = "#ff5d5d";
    } else {
      hudTempState.textContent = active.latch === "LOCKED" ? "LOCKED" : "BALANCING";
      hudTempState.style.color = active.latch === "LOCKED" ? "#40e882" : "#3fe0c5";
      hudStatusDot.className = "status-dot";
      hudStatusText.textContent = `SECTOR ${cfg.num}/${LEVELS.length}`;
      hudStatusText.style.color = "#3fe0c5";
    }
  }

  function drawBackground() {
    if (levelIdx === 0) {
      // Level 1: clean flat abyssal backdrop
      ctx.fillStyle = "#081724";
      ctx.fillRect(0, 0, W, H);
    } else if (levelIdx === 1) {
      // Level 2: 1 slow horizontal gradient
      const s = Math.sin(elapsed * 0.25) * 180;
      const g = ctx.createLinearGradient(s, 0, W + s, 0);
      g.addColorStop(0, "#0b2438");
      g.addColorStop(0.5, "#061522");
      g.addColorStop(1, "#0d202e");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    } else {
      // Level 3: 2 staggered gradients
      const s1 = Math.sin(elapsed * 0.42) * 200;
      const g1 = ctx.createLinearGradient(s1, 0, W + s1, H * 0.65);
      g1.addColorStop(0, "#0c243a");
      g1.addColorStop(0.5, "#05121f");
      g1.addColorStop(1, "#18131d");
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, W, H);

      const s2 = Math.cos(elapsed * 0.34 + 1.4) * 220;
      const g2 = ctx.createLinearGradient(W + s2, H, s2, H * 0.2);
      g2.addColorStop(0, "rgba(255, 132, 42, 0.12)");
      g2.addColorStop(0.5, "rgba(63, 224, 197, 0.05)");
      g2.addColorStop(1, "rgba(42, 128, 224, 0.12)");
      ctx.fillStyle = g2;
      ctx.fillRect(0, 0, W, H);
    }

    // Parallax abyssal floor silhouettes
    ctx.fillStyle = "rgba(7, 19, 30, 0.6)";
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W + 60; x += 60) {
      ctx.lineTo(x, H - 72 - Math.sin(x * 0.015 + elapsed * 0.15) * 18);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();

    // Twinkling plankton specks
    for (const p of plankton) {
      const tw = 0.55 + 0.45 * Math.sin(elapsed * 2.5 + p.x * 0.04);
      ctx.fillStyle =
        p.r > 2.0
          ? `rgba(111, 243, 220, ${p.a * tw})`
          : `rgba(176, 220, 238, ${p.a})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Heat shimmer (expansion) & cool currents (contraction)
    if (ambientTemp > 0.15) {
      ctx.strokeStyle = `rgba(255, 168, 72, ${ambientTemp * 0.12})`;
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 5; i++) {
        const sy = 100 + i * 95;
        ctx.beginPath();
        for (let x = 0; x <= W; x += 48) {
          const yOff = Math.sin(x * 0.02 + elapsed * 6 + i) * 4;
          if (x === 0) ctx.moveTo(x, sy + yOff);
          else ctx.lineTo(x, sy + yOff);
        }
        ctx.stroke();
      }
    } else if (ambientTemp < -0.15) {
      ctx.strokeStyle = `rgba(96, 198, 255, ${-ambientTemp * 0.22})`;
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 6; i++) {
        const cy = 90 + i * 82;
        const cx = W - ((elapsed * (170 + i * 25) + i * 200) % (W + 160));
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + 90, cy);
        ctx.stroke();
      }
    }

    // Trench floor & brass rail
    ctx.fillStyle = "#08121c";
    ctx.fillRect(0, H - 54, W, 54);
    ctx.strokeStyle = "rgba(201, 146, 74, 0.4)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, H - 54);
    ctx.lineTo(W, H - 54);
    ctx.stroke();
  }

  function drawRig(r, isSelected) {
    ctx.save();

    // Hydrothermal vent under rig
    ctx.fillStyle = "#2b1d14";
    ctx.strokeStyle = "#c9924a";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(r.x + r.w * 0.5 - 26, H - 40);
    ctx.lineTo(r.x + r.w * 0.5 - 14, r.y + r.h);
    ctx.lineTo(r.x + r.w * 0.5 + 14, r.y + r.h);
    ctx.lineTo(r.x + r.w * 0.5 + 26, H - 40);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Cyan selection sonar ring
    if (isSelected && state === STATES.PLAYING) {
      const pr = 10 + Math.sin(elapsed * 5) * 4;
      ctx.strokeStyle = r.latch === "LOCKED" ? "#40e882" : "#3fe0c5";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(r.x - pr * 0.5, r.y - pr * 0.5, r.w + pr, r.h + pr, 14);
      ctx.stroke();
    }

    // Riveted brass chamber frame
    const fg = ctx.createLinearGradient(r.x, r.y, r.x, r.y + r.h);
    fg.addColorStop(0, "#d9a65d");
    fg.addColorStop(0.5, "#8f5e27");
    fg.addColorStop(1, "#523514");
    ctx.fillStyle = fg;
    ctx.strokeStyle = r.latch === "LOCKED" ? "#40e882" : "#f0c98a";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(r.x, r.y, r.w, r.h, 12);
    ctx.fill();
    ctx.stroke();

    // Inner glass chamber
    const gx = r.x + 12;
    const gy = r.y + 30;
    const gw = r.w - 50;
    const gh = r.h - 76;
    ctx.fillStyle = "#061019";
    ctx.fillRect(gx, gy, gw, gh);

    // Blue-to-orange calibration grid
    const gg = ctx.createLinearGradient(gx, gy, gx + gw, gy);
    gg.addColorStop(0, "rgba(64, 158, 255, 0.30)");
    gg.addColorStop(0.5, "rgba(180, 200, 220, 0.14)");
    gg.addColorStop(1, "rgba(255, 136, 48, 0.30)");
    ctx.strokeStyle = gg;
    ctx.lineWidth = 1;
    for (let x = gx + 18; x < gx + gw; x += 18) {
      ctx.beginPath();
      ctx.moveTo(x, gy);
      ctx.lineTo(x, gy + gh);
      ctx.stroke();
    }
    for (let y = gy + 24; y < gy + gh; y += 24) {
      ctx.beginPath();
      ctx.moveTo(gx, y);
      ctx.lineTo(gx + gw, y);
      ctx.stroke();
    }

    // Dual quadratic Bézier bimetallic strip (blue steel + orange brass)
    const midX = gx + gw * 0.5;
    const midY = gy + gh * 0.5;
    const bendPx = -(r.heat / 100) * (gh * 0.42);
    ctx.lineCap = "round";
    ctx.strokeStyle = "#5cb6ff";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(gx + 8, midY - 3);
    ctx.quadraticCurveTo(midX, midY - 3 + bendPx, gx + gw - 8, midY - 3);
    ctx.stroke();

    ctx.strokeStyle = "#ff9638";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(gx + 8, midY + 3);
    ctx.quadraticCurveTo(midX, midY + 3 + bendPx, gx + gw - 8, midY + 3);
    ctx.stroke();

    // Latch bracket + green target icon
    const targetY = midY - (r.target / 100) * (gh * 0.42);
    const isLocked = r.latch === "LOCKED";
    const holdRatio = clamp(r.latchHold / LATCH_HOLD_REQUIRED, 0, 1, 0);

    ctx.strokeStyle = isLocked ? "#40e882" : "#e7b875";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(midX - 10, targetY - 12);
    ctx.lineTo(midX - 10, targetY - 5);
    ctx.moveTo(midX + 10, targetY - 12);
    ctx.lineTo(midX + 10, targetY - 5);
    ctx.moveTo(midX - 10, targetY + 12);
    ctx.lineTo(midX - 10, targetY + 5);
    ctx.moveTo(midX + 10, targetY + 12);
    ctx.lineTo(midX + 10, targetY + 5);
    ctx.stroke();

    ctx.fillStyle = isLocked ? "rgba(64, 232, 130, 0.4)" : "rgba(64, 232, 130, 0.18)";
    ctx.strokeStyle = isLocked ? "#40e882" : "#5dff9e";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(midX, targetY - 6);
    ctx.lineTo(midX + 6, targetY);
    ctx.lineTo(midX, targetY + 6);
    ctx.lineTo(midX - 6, targetY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    if (holdRatio > 0 && !isLocked) {
      ctx.strokeStyle = "#ffe066";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(midX, targetY, 12, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * holdRatio);
      ctx.stroke();
    }

    // Water ballast gauge on right side of rig
    const wx = gx + gw + 8;
    const wy = gy;
    const ww = 20;
    const wh = gh;
    ctx.fillStyle = "#040c14";
    ctx.strokeStyle = "#c9924a";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(wx, wy, ww, wh, 5);
    ctx.fill();
    ctx.stroke();

    const fillH = Math.max(4, (wh - 4) * (r.ballast / 100));
    const fillTop = wy + wh - 2 - fillH;
    ctx.fillStyle = r.ballast > 60 ? "rgba(255, 138, 56, 0.85)" : "rgba(63, 224, 197, 0.85)";
    ctx.beginPath();
    ctx.roundRect(wx + 2, fillTop, ww - 4, fillH, 3);
    ctx.fill();

    // Header & footer telemetry labels inside rig
    ctx.fillStyle = "#f2d6a8";
    ctx.font = "bold 11px Consolas, monospace";
    ctx.fillText(`RIG ${r.id + 1}`, r.x + 14, r.y + 20);
    ctx.fillStyle = isLocked ? "#40e882" : "#ff9b5e";
    ctx.fillText(r.latch, r.x + r.w - 56, r.y + 20);

    ctx.fillStyle = "#dce8f2";
    ctx.font = "11px Consolas, monospace";
    ctx.fillText(`BAL:${Math.round(r.ballast)}%  HT:${Math.round(r.heat)}`, r.x + 14, r.y + r.h - 24);
    ctx.fillStyle = "#849eb3";
    ctx.fillText(`TGT:${r.target}  BEND:${r.bendAngle.toFixed(0)}°`, r.x + 14, r.y + r.h - 9);

    // Up / Down directional guide arrow above selected unlocked rig
    if (isSelected && !isLocked && state === STATES.PLAYING) {
      const goUp = r.heat < r.target; // target is higher -> press UP
      const ax = r.x + r.w * 0.5;
      const ay = r.y - 24 + Math.sin(elapsed * 6) * 4;
      ctx.fillStyle = goUp ? "#ff9638" : "#5cb6ff";
      ctx.beginPath();
      if (goUp) {
        ctx.moveTo(ax, ay - 10);
        ctx.lineTo(ax - 8, ay + 4);
        ctx.lineTo(ax + 8, ay + 4);
      } else {
        ctx.moveTo(ax, ay + 10);
        ctx.lineTo(ax - 8, ay - 4);
        ctx.lineTo(ax + 8, ay - 4);
      }
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }

  function drawPowerCableAndGate() {
    ctx.save();
    const gateX = W - 34;
    const cableY = H - 24;
    const startX = rigs.length > 0 ? rigs[0].x + rigs[0].w * 0.5 : 80;
    const allLocked = rigs.length > 0 && rigs.every((r) => r.latch === "LOCKED");

    // Cable backbone
    ctx.strokeStyle = "#1c2a36";
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(startX, cableY);
    ctx.lineTo(gateX, cableY);
    ctx.stroke();

    ctx.strokeStyle = allLocked ? "#ffe066" : "#805c2e";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(startX, cableY);
    ctx.lineTo(gateX, cableY);
    ctx.stroke();

    // Vertical branches to every rig
    for (const r of rigs) {
      const rx = r.x + r.w * 0.5;
      ctx.strokeStyle = r.latch === "LOCKED" ? "#ffe066" : "#4a3820";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(rx, cableY);
      ctx.lineTo(rx, r.y + r.h);
      ctx.stroke();

      if (r.latch === "LOCKED") {
        const px = rx + ((elapsed * 220) % Math.max(10, gateX - rx));
        ctx.fillStyle = "#ffe066";
        ctx.beginPath();
        ctx.arc(px, cableY, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Right pressure gate doors
    const gap = gateOpen * 160;
    const halfH = H * 0.5;
    if (gateOpen > 0.05) {
      ctx.fillStyle = `rgba(63, 224, 197, ${gateOpen * 0.3})`;
      ctx.fillRect(gateX - 6, halfH - gap, 40, gap * 2);
    }

    ctx.fillStyle = "#263645";
    ctx.strokeStyle = gateCharge >= 1 ? "#40e882" : "#c9924a";
    ctx.lineWidth = 2.5;
    ctx.fillRect(gateX, 0, 34, halfH - gap);
    ctx.strokeRect(gateX, 0, 34, halfH - gap);
    ctx.fillRect(gateX, halfH + gap, 34, halfH - gap);
    ctx.strokeRect(gateX, halfH + gap, 34, halfH - gap);

    // Gate charge bar
    const bh = 140;
    const by = halfH - bh * 0.5;
    ctx.fillStyle = "#060e16";
    ctx.fillRect(gateX + 10, by, 14, bh);
    const fh = bh * gateCharge;
    ctx.fillStyle = gateCharge >= 1 ? "#40e882" : "#ffca63";
    ctx.fillRect(gateX + 12, by + bh - fh, 10, fh);

    ctx.restore();
  }

  function render() {
    ctx.save();
    if (shake > 0) {
      ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    }

    drawBackground();

    // Vent bubbles
    for (const b of bubbles) {
      ctx.fillStyle = `rgba(255, 204, 130, ${b.life * 0.55})`;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Moving magnets
    for (const m of magnets) {
      ctx.strokeStyle = "rgba(110, 198, 255, 0.25)";
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.moveTo(m.x - 32, m.bandMin);
      ctx.lineTo(m.x + 32, m.bandMin);
      ctx.moveTo(m.x - 32, m.bandMax);
      ctx.lineTo(m.x + 32, m.bandMax);
      ctx.stroke();
      ctx.setLineDash([]);

      const mx = m.x - m.w * 0.5;
      const my = m.y - m.h * 0.5;
      ctx.fillStyle = "#2b7bb9";
      ctx.fillRect(mx, my, m.w * 0.5, m.h);
      ctx.fillStyle = "#c94a4a";
      ctx.fillRect(mx + m.w * 0.5, my, m.w * 0.5, m.h);
      ctx.strokeStyle = "#e7b875";
      ctx.lineWidth = 2;
      ctx.strokeRect(mx, my, m.w, m.h);
      ctx.fillStyle = "#f2f7fb";
      ctx.font = "bold 11px Consolas, monospace";
      ctx.fillText("N", mx + 7, m.y + 4);
      ctx.fillText("S", mx + m.w - 14, m.y + 4);
    }

    // Bimetallic Nautilus Rigs
    for (let i = 0; i < rigs.length; i++) {
      drawRig(rigs[i], i === selectedRig);
    }

    drawPowerCableAndGate();

    // Sparks / particles
    for (const p of particles) {
      ctx.globalAlpha = clamp(p.life / p.maxLife, 0, 1, 0);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Warm / cool ambient tint driven by sine temperature cycle
    if (Math.abs(ambientTemp) > 0.02) {
      const a = Math.abs(ambientTemp) * 0.14;
      ctx.fillStyle =
        ambientTemp > 0 ? `rgba(255, 132, 42, ${a})` : `rgba(54, 148, 255, ${a})`;
      ctx.fillRect(0, 0, W, H);
    }

    // Level 1 automated step-by-step live guide
    if (levelIdx === 0 && state === STATES.PLAYING) {
      const lockedCount = rigs.filter((r) => r.latch === "LOCKED").length;
      const active = rigs[selectedRig];
      let txt = "";
      if (lockedCount === rigs.length) {
        txt = "ALL RIGS LOCKED! Gold pulses charging the right pressure gate...";
      } else if (active && active.latch !== "LOCKED") {
        const cfg = LEVELS[0];
        if (Math.abs(active.heat - active.target) <= cfg.tol) {
          const left = Math.max(0, LATCH_HOLD_REQUIRED - active.latchHold).toFixed(2);
          txt = `STEP 2/3: HOLD STEADY! Locking RIG ${active.id + 1} in ${left}s...`;
        } else if (lockedCount === 0) {
          const dir =
            active.heat < active.target
              ? "Hold UP / W (or press 3-4) to bend UP"
              : "Hold DOWN / S (or press 1-2) to bend DOWN";
          txt = `STEP 1/3: ${dir} into the green diamond on RIG ${active.id + 1}`;
        } else {
          const dir =
            active.heat < active.target
              ? "Hold UP / W to bend UP"
              : "Hold DOWN / S to bend DOWN";
          txt = `STEP 3/3: Great! Now ${dir} on RIG ${active.id + 1} to open the gate`;
        }
      } else {
        txt = "STEP 3/3: Press D / Right Arrow (or click the unlocked rig) to switch";
      }
      ctx.font = "bold 12px Consolas, monospace";
      const tw = ctx.measureText(txt).width;
      const bx = (W - tw) * 0.5 - 14;
      ctx.fillStyle = "rgba(6, 18, 28, 0.90)";
      ctx.strokeStyle = lockedCount === rigs.length ? "#40e882" : "#3fe0c5";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(bx, 18, tw + 28, 28, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = lockedCount === rigs.length ? "#40e882" : "#9ff7ea";
      ctx.fillText(txt, bx + 14, 36);
    }

    ctx.restore();
  }

  function loop(now) {
    const rawDt = (now - lastTime) / 1000;
    lastTime = now;
    accumulator += clamp(rawDt, 0, MAX_DT, 0);
    while (accumulator >= FIXED_STEP) {
      update(FIXED_STEP);
      accumulator -= FIXED_STEP;
    }
    render();
    requestAnimationFrame(loop);
  }

  initAmbient();
  resetGame();
  updateHUD();
  requestAnimationFrame((t) => {
    lastTime = t;
    requestAnimationFrame(loop);
  });
})();
