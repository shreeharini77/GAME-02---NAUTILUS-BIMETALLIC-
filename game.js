(() => {
  "use strict";

  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");

  const W = canvas.width; // 960
  const H = canvas.height; // 600

  // HUD elements
  const hudLevel = document.getElementById("hudLevel");
  const hudLatched = document.getElementById("hudLatched");
  const hudRestartBtn = document.getElementById("hudRestartBtn");
  const hudMuteBtn = document.getElementById("hudMuteBtn");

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
      isMuted: () => muted,
      toggleMute() {
        muted = !muted;
        if (hudMuteBtn) hudMuteBtn.textContent = muted ? "MUTED" : "AUDIO ON";
      },
      hiss: () => noiseBurst(0.28, 2200, 0.14),
      crack: () => {
        noiseBurst(0.09, 3400, 0.22);
        tone("triangle", 420, 90, 0.08, 0.14);
      },
      latchSnap: () => {
        tone("square", 880, 1320, 0.06, 0.12);
        setTimeout(() => tone("triangle", 1180, 760, 0.08, 0.1), 50);
      },
      rumble: () => tone("sawtooth", 92, 36, 0.35, 0.18),
      sonar: () => tone("sine", 980, 520, 0.42, 0.14),
      alarm: () => {
        tone("square", 620, 480, 0.12, 0.1);
        setTimeout(() => tone("square", 620, 480, 0.12, 0.1), 150);
      },
    };
  })();

  if (hudMuteBtn) hudMuteBtn.addEventListener("click", () => SFX.toggleMute());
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

  // Explicit state machine
  const STATES = Object.freeze({
    MENU: "MENU",
    PLAYING: "PLAYING",
    LEVEL_COMPLETE: "LEVEL_COMPLETE",
    GAME_OVER: "GAME_OVER",
    VICTORY: "VICTORY",
    PAUSED: "PAUSED",
  });

  // Level depth targets (meters)
  const LEVEL_TARGETS = [300, 650, 1000];
  let level = 1;

  // 60 FPS loop constants
  const TARGET_FPS = 60;
  const FIXED_STEP = 1 / TARGET_FPS;
  const MAX_DT = 0.05; // clamped dt

  const BALLAST_PRESETS = [20, 40, 65, 90];
  let ballastTarget = null; // null when steering directly with W/S or Arrows

  function setBallastPreset(pct) {
    const clamped = Math.max(0, Math.min(100, pct));
    ballastTarget = clamped;
    rig.ballast = clamped;
  }

  // Ballast preset buttons (1-4)
  document.querySelectorAll(".mini-btn[data-ballast]").forEach((btn) => {
    btn.addEventListener("click", () => {
      setBallastPreset(Number(btn.dataset.ballast));
    });
  });

  // Mouse wheel scroll adjusts ballast smoothly
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const base = ballastTarget === null ? rig.ballast : ballastTarget;
      const delta = e.deltaY > 0 ? 6 : -6;
      setBallastPreset(base + delta);
    },
    { passive: false }
  );

  // Input state
  const keys = Object.create(null);
  window.addEventListener("keydown", (e) => {
    const code = e.code;
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(code)) {
      e.preventDefault();
    }
    keys[code] = true;

    if (code === "Digit1") setBallastPreset(BALLAST_PRESETS[0]);
    else if (code === "Digit2") setBallastPreset(BALLAST_PRESETS[1]);
    else if (code === "Digit3") setBallastPreset(BALLAST_PRESETS[2]);
    else if (code === "Digit4") setBallastPreset(BALLAST_PRESETS[3]);
    else if (code === "KeyM") SFX.toggleMute();
    else if (code === "Space" && state === STATES.PLAYING) {
      triggerPulse();
    } else if (code === "KeyP" && (state === STATES.PLAYING || state === STATES.PAUSED)) {
      togglePause();
    } else if (
      code === "KeyR" &&
      (state === STATES.PLAYING ||
        state === STATES.GAME_OVER ||
        state === STATES.VICTORY ||
        state === STATES.PAUSED)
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

  // Game state
  let state = STATES.MENU;
  let lastTime = 0;
  let accumulator = 0;
  let elapsed = 0;
  let depth = 0;
  let score = 0;
  let shake = 0;
  let spawnTimer = 0;
  // Sine-wave ambient temperature cycle: -1 (CONTRACTION/cool) to +1 (EXPANSION/warm)
  let ambientTemp = 0;
  const AMBIENT_FREQ = 0.42; // radians/sec (~15s full cycle)

  const sub = {
    x: 180,
    y: H * 0.5,
    vx: 0,
    vy: 0,
    angle: 0,
    hull: 100,
    temp: 0, // -100 (steel/cold) to +100 (brass/hot)
    pulse: 100, // 0..100
    invuln: 0,
    propPhase: 0,
  };

  // Explicit rig state telemetry
  const rig = {
    x: 180,
    y: H * 0.5,
    ballast: 50, // 0..100
    heat: 0, // -100..100
    target: 0, // nominal thermal target
    min: -85, // safe min heat
    max: 85, // safe max heat
    bendAngle: 0, // degrees
    latch: "OPEN", // "OPEN" | "LOCKED"
    latchHold: 0, // seconds held inside target bracket (lock at 0.35s)
  };
  const LATCH_HOLD_REQUIRED = 0.35;
  let level1LockDoneTimer = 0; // auto-advance after locking on Level 1
  let gateCharge = 0; // 0..1 power level driving the right gate
  let gateOpen = 0; // 0 (closed) .. 1 (slid open)

  let entities = [];
  let particles = [];
  let waves = [];
  let snow = [];
  let trenchOffset = 0;

  function initAmbient() {
    snow = [];
    for (let i = 0; i < 68; i++) {
      snow.push({
        x: Math.random() * W,
        y: Math.random() * H,
        r: 0.8 + Math.random() * 1.9,
        s: 14 + Math.random() * 32,
        a: 0.15 + Math.random() * 0.38,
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
    // Reset cycle, ballast, heat/beat, latches, gate, gradients (level), hull, and guide
    elapsed = 0;
    ambientTemp = 0;
    depth = 0;
    score = 0;
    level = 1;
    shake = 0;
    accumulator = 0;
    spawnTimer = 0.6;
    ballastTarget = null;
    level1LockDoneTimer = 0;
    gateCharge = 0;
    gateOpen = 0;

    sub.x = 190;
    sub.y = H * 0.5;
    sub.vx = 0;
    sub.vy = 0;
    sub.angle = 0;
    sub.hull = 100;
    sub.temp = 0;
    sub.pulse = 100;
    sub.invuln = 0;

    rig.x = Math.round(sub.x);
    rig.y = Math.round(sub.y);
    rig.ballast = 50;
    rig.heat = 0;
    rig.target = 0;
    rig.bendAngle = 0;
    rig.latch = "OPEN";
    rig.latchHold = 0;
    entities = [];
    particles = [];
    waves = [];
    trenchOffset = 0;

    // Level 1: 2 rigs on vents, wide thresholds to learn
    if (level === 1) {
      rig.min = -95;
      rig.max = 95;
      entities.push({ type: "core", x: 520, y: 260, r: 13, phase: 0, vx: -90 });
      entities.push({ type: "vent", x: 460, y: H - 62, w: 72, h: 165, phase: 0, vx: -85 });
      entities.push({ type: "vent", x: 760, y: H - 62, w: 72, h: 175, phase: 1.4, vx: -85 });
    } else if (level === 2) {
      // Level 2: 3 rigs, tighter thresholds, slow horizontal gradient, moderate air
      rig.min = -65;
      rig.max = 65;
      entities.push({ type: "vent", x: 400, y: H - 62, w: 66, h: 155, phase: 0, vx: -95 });
      entities.push({ type: "vent", x: 640, y: H - 62, w: 66, h: 170, phase: 1.2, vx: -95 });
      entities.push({ type: "vent", x: 880, y: H - 62, w: 66, h: 160, phase: 2.4, vx: -95 });
    } else {
      // Level 3: 4 rigs, faster cycle, 2 staggered gradients, fair timing window
      rig.min = -75;
      rig.max = 75;
      entities.push({ type: "vent", x: 340, y: H - 62, w: 64, h: 160, phase: 0, vx: -102 });
      entities.push({ type: "vent", x: 540, y: H - 62, w: 64, h: 175, phase: 1.0, vx: -102 });
      entities.push({ type: "vent", x: 740, y: H - 62, w: 64, h: 155, phase: 2.0, vx: -102 });
      entities.push({ type: "vent", x: 940, y: H - 62, w: 64, h: 170, phase: 3.0, vx: -102 });
    }
  }

  function startGame() {
    resetGame();
    state = STATES.PLAYING;
    hideAllOverlays();
    updateHUD();
  }

  function advanceLevel() {
    if (level >= LEVEL_TARGETS.length) return;
    level += 1;
    sub.hull = Math.min(100, sub.hull + 30);
    sub.temp = 0;
    sub.pulse = 100;
    sub.invuln = 1.0;
    entities = [];
    waves = [];
    spawnTimer = 0.5;
    state = STATES.PLAYING;
    hideAllOverlays();
    updateHUD();
  }

  function completeLevel() {
    if (score > bestScore) {
      bestScore = score;
      localStorage.setItem(BEST_KEY, String(bestScore));
    }
    hudBest.textContent = String(bestScore).padStart(3, "0");

    if (level >= LEVEL_TARGETS.length) {
      state = STATES.VICTORY;
      vicDepth.textContent = `${Math.floor(depth)}m`;
      vicScore.textContent = String(score);
      vicBest.textContent = String(bestScore);
      hideAllOverlays();
      victoryOverlay.classList.remove("hidden");
    } else {
      state = STATES.LEVEL_COMPLETE;
      levelCompleteCrest.textContent = `SECTOR ${level} CLEARED`;
      lcDepth.textContent = `${Math.floor(depth)}m`;
      lcScore.textContent = String(score);
      hideAllOverlays();
      levelCompleteOverlay.classList.remove("hidden");
    }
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

  function endGame() {
    state = STATES.GAME_OVER;
    if (score > bestScore) {
      bestScore = score;
      localStorage.setItem(BEST_KEY, String(bestScore));
    }
    finalDepth.textContent = `${Math.floor(depth)}m`;
    finalScore.textContent = String(score);
    finalBest.textContent = String(bestScore);
    hudBest.textContent = String(bestScore).padStart(3, "0");
    hideAllOverlays();
    gameOverOverlay.classList.remove("hidden");
    updateHUD();
  }

  function triggerPulse() {
    if (sub.pulse < 100) return;
    sub.pulse = 0;
    SFX.hiss();
    SFX.sonar();
    waves.push({ x: sub.x, y: sub.y, r: 24, maxR: 260, alpha: 1 });
    shake = Math.max(shake, 5);
    for (let i = 0; i < 18; i++) {
      const ang = (Math.PI * 2 * i) / 18;
      particles.push({
        x: sub.x + Math.cos(ang) * 20,
        y: sub.y + Math.sin(ang) * 20,
        vx: Math.cos(ang) * (90 + Math.random() * 80),
        vy: Math.sin(ang) * (90 + Math.random() * 80),
        life: 0.45 + Math.random() * 0.25,
        maxLife: 0.7,
        r: 2.5 + Math.random() * 2,
        color: "#6ff3dc",
      });
    }
  }

  function spawnEntity() {
    const roll = Math.random();
    const speedScale = 1 + Math.min(depth / 1800, 0.85);
    if (roll < 0.34) {
      entities.push({
        type: "core",
        x: W + 40,
        y: 80 + Math.random() * (H - 160),
        r: 13,
        phase: Math.random() * Math.PI * 2,
        vx: -(125 + Math.random() * 40) * speedScale,
      });
    } else if (roll < 0.66) {
      entities.push({
        type: "mine",
        x: W + 50,
        y: 85 + Math.random() * (H - 170),
        r: 20 + Math.random() * 6,
        phase: Math.random() * Math.PI * 2,
        vx: -(115 + Math.random() * 55) * speedScale,
      });
    } else if (roll < 0.78) {
      entities.push({
        type: "magnet",
        x: W + 60,
        y: 190 + Math.random() * 220,
        w: 44,
        h: 30,
        bandMin: 120 + Math.random() * 90,
        bandMax: 370 + Math.random() * 110,
        vy: (Math.random() < 0.5 ? 1 : -1) * (85 + Math.random() * 45),
        vx: -105 * speedScale,
        phase: 0,
      });
    } else if (roll < 0.90) {
      entities.push({
        type: "vent",
        x: W + 70,
        y: H - 62,
        w: 62 + Math.random() * 22,
        h: 170 + Math.random() * 90,
        phase: Math.random() * Math.PI * 2,
        vx: -110 * speedScale,
      });
    } else {
      entities.push({
        type: "cryo",
        x: W + 70,
        y: 56,
        w: 68 + Math.random() * 24,
        h: 170 + Math.random() * 95,
        phase: Math.random() * Math.PI * 2,
        vx: -110 * speedScale,
      });
    }
  }

  function burst(x, y, color, count = 14) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 40 + Math.random() * 140;
      particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0.35 + Math.random() * 0.4,
        maxLife: 0.75,
        r: 2 + Math.random() * 3.5,
        color,
      });
    }
  }

  function clamp(val, min, max, fallback = 0) {
    return Number.isFinite(val) ? Math.max(min, Math.min(max, val)) : fallback;
  }

  function damageHull(amount) {
    // Locked rigs are immune to hull damage
    if (sub.invuln > 0 || rig.latch === "LOCKED") return;
    SFX.crack();
    SFX.rumble();
    sub.hull = clamp(sub.hull - amount, 0, 100, 0);
    sub.invuln = 0.75;
    shake = Math.max(shake, 10);
    burst(sub.x, sub.y, "#ff7357", 18);
    if (sub.hull <= 0) {
      endGame();
    }
  }

  function update(dt) {
    elapsed += dt;
    // Ambient marine snow drifts always
    for (const p of snow) {
      p.x -= p.s * dt * (state === STATES.PLAYING ? 1.8 : 0.7);
      p.y += Math.sin(elapsed + p.r) * 8 * dt;
      if (p.x < -5) {
        p.x = W + 5;
        p.y = Math.random() * H;
      }
    }

    if (state !== STATES.PLAYING) return;

    const scrollSpeed = 120 + Math.min(depth * 0.08, 120);
    trenchOffset = (trenchOffset + scrollSpeed * dt) % 120;
    depth += (scrollSpeed * dt) * 0.12;

    if (depth >= LEVEL_TARGETS[level - 1]) {
      completeLevel();
      return;
    }

    // Controls
    let ix = 0;
    let iy = 0;
    if (keys["ArrowLeft"] || keys["KeyA"]) ix -= 1;
    if (keys["ArrowRight"] || keys["KeyD"]) ix += 1;
    if (keys["ArrowUp"] || keys["KeyW"]) {
      iy -= 1;
      ballastTarget = null;
    }
    if (keys["ArrowDown"] || keys["KeyS"]) {
      iy += 1;
      ballastTarget = null;
    }

    const minY = 58;
    const maxY = H - 58;

    const agility = 1 - Math.min(Math.abs(sub.temp) / 260, 0.35);
    const accel = 760 * agility;
    sub.vx += ix * accel * dt;
    sub.vy += iy * accel * dt;

    // Smoothly steer toward ballast preset target (buttons / 1-4 / scroll)
    if (ballastTarget !== null) {
      const targetY = minY + (ballastTarget / 100) * (maxY - minY);
      const err = targetY - sub.y;
      sub.vy += err * 5.2 * dt;
    }

    // Water drag
    const drag = Math.pow(0.08, dt);
    sub.vx *= drag;
    sub.vy *= drag;

    sub.x += sub.vx * dt;
    sub.y += sub.vy * dt;

    // Keep within trench walls
    if (sub.y < minY) {
      sub.y = minY;
      sub.vy = Math.abs(sub.vy) * 0.35;
    } else if (sub.y > maxY) {
      sub.y = maxY;
      sub.vy = -Math.abs(sub.vy) * 0.35;
    }
    sub.x = Math.max(54, Math.min(W - 90, sub.x));
    sub.angle = Math.max(-0.32, Math.min(0.32, sub.vy * 0.0012));
    sub.propPhase += dt * (12 + Math.abs(sub.vx) * 0.05);

    if (sub.invuln > 0) sub.invuln -= dt;
    if (sub.pulse < 100) sub.pulse = Math.min(100, sub.pulse + dt * 20);
    if (shake > 0) shake = Math.max(0, shake - dt * 24);

    // Ambient sine-wave temperature cycling (EXPANSION / CONTRACTION)
    // Level 3 runs a faster cycle
    const freqScale = level === 3 ? 1.55 : 1.0;
    ambientTemp = Math.sin(elapsed * AMBIENT_FREQ * freqScale);

    // Subtle abyssal drift coupled to ambient sine temperature
    // High ballast (>50%) heats faster; low ballast (<50%) cools faster
    const ballastFactor = (rig.ballast - 50) / 50; // -1 (low/cool) .. +1 (high/heat)
    sub.temp += (ambientTemp * 11 + ballastFactor * 26) * dt;
    sub.temp = Math.max(-100, Math.min(100, sub.temp));
    sub.temp *= Math.pow(0.75, dt);

    // Charge right gate via power cable when latch is LOCKED
    if (rig.latch === "LOCKED") {
      gateCharge = Math.min(1, gateCharge + dt * 0.45);
    }
    if (gateCharge >= 1) {
      gateOpen = Math.min(1, gateOpen + dt * 1.4);
      // Clear endpoint: once the exit gate slides open, crossing it (or reaching full open) finishes the level
      if (gateOpen >= 1 || sub.x >= W - 120) {
        completeLevel();
        return;
      }
    } else {
      gateOpen = Math.max(0, gateOpen - dt * 0.8);
    }

    // Auto-advance from Level 1 after locking the latch briefly
    if (level === 1) {
      if (rig.latch === "LOCKED") {
        level1LockDoneTimer += dt;
        if (level1LockDoneTimer >= 1.2) {
          level1LockDoneTimer = 0;
          completeLevel();
          return;
        }
      } else {
        level1LockDoneTimer = 0;
      }
    }
    rig.x = Math.round(sub.x);
    rig.y = Math.round(sub.y);
    rig.ballast = Math.max(0, Math.min(100, Math.round(((sub.y - minY) / (maxY - minY)) * 100)));
    rig.heat = Math.round(sub.temp);
    rig.target = Math.round(ambientTemp * 30);
    rig.bendAngle = Number((-(ambientTemp * 0.7 + (sub.temp / 100) * 0.6) * 28).toFixed(1));

    // Hold strip tip inside target bracket for 0.35s to LOCK with sparks
    // Level 1: ±55 (wide), Level 2: ±24 (tight), Level 3: ±30 (fair window for faster cycle)
    const lockTolerance = level === 1 ? 55 : level === 2 ? 24 : 30;
    const tipInBracket =
      rig.heat >= rig.min && rig.heat <= rig.max && Math.abs(rig.heat - rig.target) <= lockTolerance;
    const prevLatch = rig.latch;
    if (tipInBracket) {
      rig.latchHold = Math.min(LATCH_HOLD_REQUIRED, rig.latchHold + dt);
      if (rig.latchHold >= LATCH_HOLD_REQUIRED) {
        rig.latch = "LOCKED";
        if (prevLatch !== "LOCKED") {
          SFX.latchSnap();
          // Emit spark burst at the brass chamber latch bracket
          burst(18 + 12 + 64, H - 152 + 16 + 37, "#ffe066", 16);
          burst(18 + 12 + 64, H - 152 + 16 + 37, "#3fe0c5", 8);
        }
      }
    } else {
      rig.latchHold = 0;
      rig.latch = "OPEN";
    }

    // Spawn entities
    spawnTimer -= dt;
    if (spawnTimer <= 0) {
      spawnEntity();
      spawnTimer = Math.max(0.55, 1.35 - depth * 0.00045) + Math.random() * 0.35;
    }

    // Update sonar/steam waves
    for (let i = waves.length - 1; i >= 0; i--) {
      const w = waves[i];
      w.r += 420 * dt;
      w.alpha = Math.max(0, 1 - w.r / w.maxR);

      // Shatter mines inside pulse ring
      for (let j = entities.length - 1; j >= 0; j--) {
        const e = entities[j];
        if (e.type === "mine") {
          const dist = Math.hypot(e.x - w.x, e.y - w.y);
          if (Math.abs(dist - w.r) < e.r + 18) {
            burst(e.x, e.y, "#ffb84d", 16);
            score += 2;
            entities.splice(j, 1);
          }
        }
      }

      if (w.r >= w.maxR) waves.splice(i, 1);
    }

    // Update entities & collisions
    for (let i = entities.length - 1; i >= 0; i--) {
      const e = entities[i];
      e.x += (e.vx ?? -scrollSpeed) * dt;
      e.phase += dt * 2.5;

      if (e.type === "core") {
        e.y += Math.sin(e.phase) * 20 * dt;
        const d = Math.hypot(e.x - sub.x, e.y - sub.y);
        if (d < e.r + 28) {
          score += 5;
          sub.hull = Math.min(100, sub.hull + 4);
          sub.pulse = Math.min(100, sub.pulse + 18);
          burst(e.x, e.y, "#ffca63", 12);
          entities.splice(i, 1);
          continue;
        }
      } else if (e.type === "mine") {
        e.y += Math.sin(e.phase * 0.7) * 14 * dt;
        const d = Math.hypot(e.x - sub.x, e.y - sub.y);
        if (d < e.r + 22) {
          damageHull(22);
          entities.splice(i, 1);
          continue;
        }
      } else if (e.type === "magnet") {
        // Patrol vertically within edged depth band
        e.y += e.vy * dt;
        if (e.y - e.h * 0.5 < e.bandMin) {
          e.y = e.bandMin + e.h * 0.5;
          e.vy = Math.abs(e.vy);
        } else if (e.y + e.h * 0.5 > e.bandMax) {
          e.y = e.bandMax - e.h * 0.5;
          e.vy = -Math.abs(e.vy);
        }

        // AABB collision check with submarine rig
        const subHalfW = 34;
        const subHalfH = 18;
        const hit =
          Math.abs(sub.x - e.x) < subHalfW + e.w * 0.5 &&
          Math.abs(sub.y - e.y) < subHalfH + e.h * 0.5;

        if (hit && rig.latch !== "LOCKED" && rig.ballast > 60) {
          // Unlocked rig with >60 ballast: cuts hull & ballast
          damageHull(16);
          const nextBallast = Math.max(10, rig.ballast - 22);
          setBallastPreset(nextBallast);
          burst(e.x, e.y, "#ff5d5d", 14);
          entities.splice(i, 1);
          continue;
        }
      } else if (e.type === "magnet") {
        // Edged depth band rails
        ctx.save();
        ctx.strokeStyle = "rgba(110, 198, 255, 0.28)";
        ctx.setLineDash([5, 5]);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(e.x - 28, e.bandMin);
        ctx.lineTo(e.x + 28, e.bandMin);
        ctx.moveTo(e.x - 28, e.bandMax);
        ctx.lineTo(e.x + 28, e.bandMax);
        ctx.stroke();
        ctx.setLineDash([]);

        // Magnet body (blue N / red S poles)
        const mx = e.x - e.w * 0.5;
        const my = e.y - e.h * 0.5;
        ctx.fillStyle = "#2b7bb9";
        ctx.fillRect(mx, my, e.w * 0.5, e.h);
        ctx.fillStyle = "#c94a4a";
        ctx.fillRect(mx + e.w * 0.5, my, e.w * 0.5, e.h);
        ctx.strokeStyle = "#e7b875";
        ctx.lineWidth = 2;
        ctx.strokeRect(mx, my, e.w, e.h);

        ctx.fillStyle = "#f2f7fb";
        ctx.font = "bold 11px Consolas, monospace";
        ctx.fillText("N", mx + 7, e.y + 4);
        ctx.fillText("S", mx + e.w - 14, e.y + 4);
        ctx.restore();
      } else if (e.type === "vent") {
        // Heats the brass half of the bimetallic strip
        if (Math.abs(sub.x - e.x) < e.w * 0.65 && sub.y > H - 62 - e.h) {
          sub.temp = Math.min(100, sub.temp + 68 * dt);
          sub.pulse = Math.min(100, sub.pulse + 10 * dt);
        }
        // Rising hydrothermal vent bubbles
        if (Math.random() < 0.25) {
          particles.push({
            x: e.x + (Math.random() - 0.5) * 20,
            y: H - 62,
            vx: -30 + (Math.random() - 0.5) * 18,
            vy: -55 - Math.random() * 55,
            life: 0.7 + Math.random() * 0.5,
            maxLife: 1.2,
            r: 2 + Math.random() * 3,
            color: "rgba(255, 204, 130, 0.55)",
          });
        }
      } else if (e.type === "cryo") {
        // Cools the steel half of the bimetallic strip
        if (Math.abs(sub.x - e.x) < e.w * 0.65 && sub.y < 56 + e.h) {
          sub.temp = Math.max(-100, sub.temp - 68 * dt);
        }
      }

      if (e.x < -120) entities.splice(i, 1);
    }

    // Extreme thermal stress slowly damages hull
    if (Math.abs(sub.temp) > 85) {
      sub.hull = Math.max(0, sub.hull - 9 * dt);
      if (sub.hull <= 0) {
        endGame();
        return;
      }
    }

    // Bubbles from propeller
    if (Math.random() < 0.45) {
      particles.push({
        x: sub.x - 38,
        y: sub.y + (Math.random() - 0.5) * 10,
        vx: -60 - Math.random() * 40,
        vy: -12 - Math.random() * 18,
        life: 0.45 + Math.random() * 0.3,
        maxLife: 0.75,
        r: 1.8 + Math.random() * 2.5,
        color: "rgba(180, 232, 245, 0.75)",
      });
    }

    // Update particles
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
    const levelRigTotal = level === 1 ? 2 : level === 2 ? 3 : 4;
    const latchedCount = Math.min(
      levelRigTotal,
      Math.floor(gateCharge * levelRigTotal + (rig.latch === "LOCKED" ? 0.5 : 0))
    );
    hudLevel.textContent = `${level}/${LEVEL_TARGETS.length}`;
    hudLatched.textContent = `${latchedCount}/${levelRigTotal}`;
    hudDepth.textContent = `${String(Math.floor(depth)).padStart(4, "0")}m`;
    hudHullText.textContent = `${Math.ceil(sub.hull)}%`;
    hudHullBar.style.width = `${sub.hull}%`;
    hudScore.textContent = String(score).padStart(3, "0");
    hudPulseBar.style.width = `${sub.pulse}%`;

    const pct = 50 + sub.temp * 0.48;
    hudTempNeedle.style.left = `${Math.max(4, Math.min(96, pct))}%`;

    // Ambient sine cycle band & phase label
    const bandWidth = Math.abs(ambientTemp) * 48;
    if (ambientTemp >= 0) {
      hudAmbientBand.style.left = "50%";
      hudAmbientBand.style.width = `${bandWidth}%`;
      hudAmbientBand.style.background = "rgba(255, 148, 56, 0.48)";
      hudCyclePhase.textContent = ambientTemp > 0.12 ? "EXPANSION" : "EQUILIBRIUM";
      hudCyclePhase.style.color = ambientTemp > 0.12 ? "#ffb84d" : "#849eb3";
    } else {
      hudAmbientBand.style.left = `${50 - bandWidth}%`;
      hudAmbientBand.style.width = `${bandWidth}%`;
      hudAmbientBand.style.background = "rgba(74, 174, 255, 0.48)";
      hudCyclePhase.textContent = ambientTemp < -0.12 ? "CONTRACTION" : "EQUILIBRIUM";
      hudCyclePhase.style.color = ambientTemp < -0.12 ? "#6ec6ff" : "#849eb3";
    }
    const pctSign = ambientTemp >= 0 ? "+" : "";
    hudCycleVal.textContent = `${pctSign}${Math.round(ambientTemp * 100)}%`;

    const absT = Math.abs(sub.temp);
    if (absT > 85) {
      hudTempState.textContent = sub.temp > 0 ? "OVERHEAT" : "CRYOLOCK";
      hudTempState.style.color = "#ff5d5d";
      hudStatusDot.className = "status-dot danger";
      hudStatusText.textContent = "THERMAL STRESS";
      hudStatusText.style.color = "#ff5d5d";
    } else if (absT > 50) {
      hudTempState.textContent = sub.temp > 0 ? "BRASS HOT" : "STEEL COLD";
      hudTempState.style.color = "#ffb84d";
      hudStatusDot.className = "status-dot warn";
      hudStatusText.textContent = "TRIM BALANCE";
      hudStatusText.style.color = "#ffb84d";
    } else {
      hudTempState.textContent = "NOMINAL";
      hudTempState.style.color = "#3fe0c5";
      hudStatusDot.className = "status-dot";
      hudStatusText.textContent =
        state === STATES.PLAYING ? `SECTOR ${level}/${LEVEL_TARGETS.length}` : state;
      hudStatusText.style.color = "#3fe0c5";
    }
  }

  function drawBackground() {
    // Level 1 uses flat no-gradient abyssal background for clean readability
    // Level 2 uses 1 slow horizontal gradient
    if (level === 1) {
      ctx.fillStyle = "#081724";
      ctx.fillRect(0, 0, W, H);
    } else if (level === 2) {
      const shift = Math.sin(elapsed * 0.25) * 180;
      const hGrad = ctx.createLinearGradient(shift, 0, W + shift, 0);
      hGrad.addColorStop(0, "#0b2438");
      hGrad.addColorStop(0.5, "#061522");
      hGrad.addColorStop(1, "#0d202e");
      ctx.fillStyle = hGrad;
      ctx.fillRect(0, 0, W, H);
    } else {
      // Level 3: 2 staggered gradients
      const shiftA = Math.sin(elapsed * 0.42) * 200;
      const g1 = ctx.createLinearGradient(shiftA, 0, W + shiftA, H * 0.65);
      g1.addColorStop(0, "#0c243a");
      g1.addColorStop(0.5, "#05121f");
      g1.addColorStop(1, "#18131d");
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, W, H);

      const shiftB = Math.cos(elapsed * 0.34 + 1.4) * 220;
      const g2 = ctx.createLinearGradient(W + shiftB, H, shiftB, H * 0.2);
      g2.addColorStop(0, "rgba(255, 132, 42, 0.10)");
      g2.addColorStop(0.5, "rgba(63, 224, 197, 0.05)");
      g2.addColorStop(1, "rgba(42, 128, 224, 0.10)");
      ctx.fillStyle = g2;
      ctx.fillRect(0, 0, W, H);
    }

    // Subtle caustic shafts
    ctx.save();
    for (let i = 0; i < 4; i++) {
      const rx = ((i * 290 - elapsed * 18) % (W + 260) + (W + 260)) % (W + 260) - 130;
      const rg = ctx.createLinearGradient(rx, 0, rx + 90, H);
      rg.addColorStop(0, "rgba(63, 224, 197, 0.06)");
      rg.addColorStop(1, "rgba(63, 224, 197, 0)");
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.moveTo(rx, 0);
      ctx.lineTo(rx + 95, 0);
      ctx.lineTo(rx + 180, H);
      ctx.lineTo(rx + 40, H);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // Marine snow & bioluminescent plankton specks
    for (const p of snow) {
      const twinkle = 0.55 + 0.45 * Math.sin(elapsed * 2.4 + p.x * 0.05);
      ctx.fillStyle =
        p.r > 2.0
          ? `rgba(111, 243, 220, ${p.a * twinkle})`
          : `rgba(176, 220, 238, ${p.a})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Parallax distant abyssal ridges (far layer & mid layer)
    ctx.fillStyle = "rgba(10, 26, 40, 0.55)";
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W + 80; x += 80) {
      const h = H - 85 - Math.sin((x + trenchOffset * 0.3) * 0.012) * 34;
      ctx.lineTo(x, h);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "rgba(8, 20, 32, 0.72)";
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W + 60; x += 60) {
      const h = H - 56 - Math.cos((x + trenchOffset * 0.55) * 0.018) * 20;
      ctx.lineTo(x, h);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();

    // Expansion heat shimmer (warm phase)
    if (ambientTemp > 0.15) {
      ctx.save();
      ctx.strokeStyle = `rgba(255, 168, 72, ${ambientTemp * 0.12})`;
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 6; i++) {
        const sy = 90 + i * 78;
        ctx.beginPath();
        for (let x = 0; x <= W; x += 40) {
          const yOff = Math.sin(x * 0.025 + elapsed * 6 + i) * (3 + ambientTemp * 3);
          if (x === 0) ctx.moveTo(x, sy + yOff);
          else ctx.lineTo(x, sy + yOff);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    // Contractional currents (cool phase)
    if (ambientTemp < -0.15) {
      ctx.save();
      const cool = -ambientTemp;
      ctx.strokeStyle = `rgba(96, 198, 255, ${cool * 0.22})`;
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 8; i++) {
        const cy = 70 + i * 64;
        const cx = W - ((elapsed * (180 + i * 24) + i * 190) % (W + 180));
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + 85 + cool * 45, cy);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Trench ceiling & floor silhouettes
    ctx.fillStyle = "#08121c";
    ctx.strokeStyle = "rgba(110, 135, 156, 0.3)";
    ctx.lineWidth = 2;

    // Ceiling
    ctx.beginPath();
    ctx.moveTo(0, 0);
    for (let x = 0; x <= W + 60; x += 60) {
      const ridge = 32 + Math.sin((x + trenchOffset) * 0.025) * 10;
      ctx.lineTo(x, ridge);
    }
    ctx.lineTo(W, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Floor
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W + 60; x += 60) {
      const ridge = H - 32 - Math.cos((x + trenchOffset) * 0.028) * 11;
      ctx.lineTo(x, ridge);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  function drawEntities() {
    for (const e of entities) {
      if (e.type === "vent") {
        // Thermal plume
        const plume = ctx.createLinearGradient(e.x, H - 34, e.x, H - 62 - e.h);
        plume.addColorStop(0, "rgba(255, 138, 43, 0.55)");
        plume.addColorStop(0.55, "rgba(235, 92, 24, 0.22)");
        plume.addColorStop(1, "rgba(235, 92, 24, 0)");
        ctx.fillStyle = plume;
        ctx.beginPath();
        ctx.moveTo(e.x - e.w * 0.32, H - 30);
        ctx.lineTo(e.x - e.w * 0.65 + Math.sin(e.phase) * 8, H - 62 - e.h);
        ctx.lineTo(e.x + e.w * 0.65 + Math.cos(e.phase) * 8, H - 62 - e.h);
        ctx.lineTo(e.x + e.w * 0.32, H - 30);
        ctx.closePath();
        ctx.fill();

        // Vent chimney
        ctx.fillStyle = "#2b1d14";
        ctx.strokeStyle = "#c9924a";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(e.x - 24, H - 24);
        ctx.lineTo(e.x - 14, H - 62);
        ctx.lineTo(e.x + 14, H - 62);
        ctx.lineTo(e.x + 24, H - 24);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (e.type === "cryo") {
        const plume = ctx.createLinearGradient(e.x, 30, e.x, 56 + e.h);
        plume.addColorStop(0, "rgba(74, 184, 255, 0.48)");
        plume.addColorStop(0.6, "rgba(50, 140, 210, 0.16)");
        plume.addColorStop(1, "rgba(50, 140, 210, 0)");
        ctx.fillStyle = plume;
        ctx.beginPath();
        ctx.moveTo(e.x - e.w * 0.35, 28);
        ctx.lineTo(e.x - e.w * 0.68 + Math.sin(e.phase) * 8, 56 + e.h);
        ctx.lineTo(e.x + e.w * 0.68 + Math.cos(e.phase) * 8, 56 + e.h);
        ctx.lineTo(e.x + e.w * 0.35, 28);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = "#193044";
        ctx.strokeStyle = "#6ec6ff";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(e.x - 24, 22);
        ctx.lineTo(e.x - 12, 56);
        ctx.lineTo(e.x + 12, 56);
        ctx.lineTo(e.x + 24, 22);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (e.type === "core") {
        ctx.save();
        ctx.translate(e.x, e.y);
        const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, e.r * 2.1);
        glow.addColorStop(0, "rgba(255, 216, 125, 0.95)");
        glow.addColorStop(0.5, "rgba(255, 168, 52, 0.35)");
        glow.addColorStop(1, "rgba(255, 168, 52, 0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(0, 0, e.r * 2.1, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#ffca63";
        ctx.strokeStyle = "#fff1c9";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, e.r * 0.72, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      } else if (e.type === "mine") {
        ctx.save();
        ctx.translate(e.x, e.y);
        ctx.rotate(e.phase * 0.25);

        // Spikes
        ctx.strokeStyle = "#5c6d7d";
        ctx.lineWidth = 4;
        for (let s = 0; s < 8; s++) {
          const a = (Math.PI * 2 * s) / 8;
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * (e.r - 4), Math.sin(a) * (e.r - 4));
          ctx.lineTo(Math.cos(a) * (e.r + 8), Math.sin(a) * (e.r + 8));
          ctx.stroke();
        }

        const mg = ctx.createRadialGradient(-5, -5, 3, 0, 0, e.r);
        mg.addColorStop(0, "#4a5968");
        mg.addColorStop(1, "#182028");
        ctx.fillStyle = mg;
        ctx.beginPath();
        ctx.arc(0, 0, e.r, 0, Math.PI * 2);
        ctx.fill();

        // Blinking red eye
        const blink = 0.55 + Math.sin(e.phase * 2.6) * 0.45;
        ctx.fillStyle = `rgba(255, 76, 76, ${blink})`;
        ctx.beginPath();
        ctx.arc(0, 0, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  function drawSubmarine() {
    ctx.save();
    ctx.translate(sub.x, sub.y);
    ctx.rotate(sub.angle);

    if (sub.invuln > 0 && Math.floor(elapsed * 18) % 2 === 0) {
      ctx.globalAlpha = 0.55;
    }

    // Forward headlamp cone
    const beam = ctx.createRadialGradient(28, 2, 4, 155, 2, 165);
    beam.addColorStop(0, "rgba(255, 234, 178, 0.34)");
    beam.addColorStop(0.55, "rgba(111, 243, 220, 0.08)");
    beam.addColorStop(1, "rgba(111, 243, 220, 0)");
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(28, -4);
    ctx.lineTo(290, -82);
    ctx.lineTo(290, 86);
    ctx.lineTo(28, 6);
    ctx.closePath();
    ctx.fill();

    // Spinning brass propeller
    const propH = 12 + Math.sin(sub.propPhase) * 6;
    ctx.fillStyle = "#c9924a";
    ctx.fillRect(-44, -propH * 0.5, 6, propH);

    // Conning tower (steel)
    ctx.fillStyle = "#3a5368";
    ctx.strokeStyle = "#9bb4c7";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(-14, -27, 24, 14, 4);
    ctx.fill();
    ctx.stroke();

    // Upper hull: steel (cool)
    ctx.fillStyle = "#48657c";
    ctx.beginPath();
    ctx.ellipse(0, 0, 38, 19, 0, Math.PI, Math.PI * 2);
    ctx.fill();

    // Lower hull: brass (warm)
    ctx.fillStyle = "#b9803b";
    ctx.beginPath();
    ctx.ellipse(0, 0, 38, 19, 0, 0, Math.PI);
    ctx.fill();

    // Bimetallic seam
    ctx.strokeStyle = "#e7b875";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-36, 0);
    ctx.lineTo(36, 0);
    ctx.stroke();

    // Rivets
    ctx.fillStyle = "#2b2015";
    for (let rx = -24; rx <= 24; rx += 12) {
      ctx.beginPath();
      ctx.arc(rx, 6, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Outer hull outline
    ctx.strokeStyle = "#d9c2a3";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.ellipse(0, 0, 38, 19, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Glowing portholes
    for (const px of [18, 2, -14]) {
      ctx.fillStyle = "#5ff0d6";
      ctx.strokeStyle = "#e7b875";
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(px, -4, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
  }

  function drawBrassChamber() {
    const cx = 18;
    const cy = H - 152;
    const cw = 184;
    const ch = 104;

    ctx.save();

    // Chamber outer brass frame
    const frameGrad = ctx.createLinearGradient(cx, cy, cx, cy + ch);
    frameGrad.addColorStop(0, "#d9a65d");
    frameGrad.addColorStop(0.5, "#8f5e27");
    frameGrad.addColorStop(1, "#523514");
    ctx.fillStyle = frameGrad;
    ctx.strokeStyle = "#f0c98a";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(cx, cy, cw, ch, 10);
    ctx.fill();
    ctx.stroke();

    // Corner rivets
    ctx.fillStyle = "#2e1c0c";
    for (const [rx, ry] of [
      [cx + 8, cy + 8],
      [cx + cw - 8, cy + 8],
      [cx + 8, cy + ch - 8],
      [cx + cw - 8, cy + ch - 8],
    ]) {
      ctx.beginPath();
      ctx.arc(rx, ry, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Inner recessed glass cavity for dual Bézier bimetallic strip
    const gx = cx + 12;
    const gy = cy + 16;
    const gw = 128;
    const gh = 74;

    ctx.fillStyle = "#061019";
    ctx.fillRect(gx, gy, gw, gh);

    // Blue-to-orange thermal calibration grid
    const gridGrad = ctx.createLinearGradient(gx, gy, gx + gw, gy);
    gridGrad.addColorStop(0, "rgba(64, 158, 255, 0.28)");
    gridGrad.addColorStop(0.5, "rgba(180, 200, 220, 0.14)");
    gridGrad.addColorStop(1, "rgba(255, 136, 48, 0.28)");
    ctx.strokeStyle = gridGrad;
    ctx.lineWidth = 1;
    for (let x = gx + 16; x < gx + gw; x += 16) {
      ctx.beginPath();
      ctx.moveTo(x, gy);
      ctx.lineTo(x, gy + gh);
      ctx.stroke();
    }
    for (let y = gy + 18; y < gy + gh; y += 18) {
      ctx.beginPath();
      ctx.moveTo(gx, y);
      ctx.lineTo(gx + gw, y);
      ctx.stroke();
    }

    // Dual quadratic Bézier strip bending with combined thermal state
    const bendInput = Math.max(-1, Math.min(1, ambientTemp * 0.7 + (sub.temp / 100) * 0.6));
    const midX = gx + gw * 0.5;
    const anchorY = gy + gh * 0.5;
    const bendOffset = -bendInput * 28; // negative bends up (expansion)

    // Upper steel strip (cool blue)
    ctx.strokeStyle = "#5cb6ff";
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(gx + 10, anchorY - 3);
    ctx.quadraticCurveTo(midX, anchorY - 3 + bendOffset, gx + gw - 10, anchorY - 3);
    ctx.stroke();

    // Lower brass strip (warm orange)
    ctx.strokeStyle = "#ff9638";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(gx + 10, anchorY + 3);
    ctx.quadraticCurveTo(midX, anchorY + 3 + bendOffset, gx + gw - 10, anchorY + 3);
    ctx.stroke();

    // Anchor clamps
    ctx.fillStyle = "#c9924a";
    ctx.fillRect(gx + 5, anchorY - 9, 8, 18);
    ctx.fillRect(gx + gw - 13, anchorY - 9, 8, 18);

    // Latch bracket + green target icon at center of the strip
    const targetY = anchorY - (rig.target / 100) * 28;
    const isLocked = rig.latch === "LOCKED";
    const holdRatio = Math.max(0, Math.min(1, rig.latchHold / LATCH_HOLD_REQUIRED));

    // Bracket jaws
    ctx.strokeStyle = isLocked ? "#3fe0c5" : "#d9a65d";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(midX - 10, targetY - 12);
    ctx.lineTo(midX - 10, targetY - 6);
    ctx.moveTo(midX + 10, targetY - 12);
    ctx.lineTo(midX + 10, targetY - 6);
    ctx.moveTo(midX - 10, targetY + 12);
    ctx.lineTo(midX - 10, targetY + 6);
    ctx.moveTo(midX + 10, targetY + 12);
    ctx.lineTo(midX + 10, targetY + 6);
    ctx.stroke();

    // Green target icon (diamond + dot)
    ctx.save();
    ctx.translate(midX, targetY);
    ctx.fillStyle = isLocked ? "rgba(63, 224, 197, 0.35)" : "rgba(64, 232, 130, 0.22)";
    ctx.strokeStyle = isLocked ? "#3fe0c5" : "#40e882";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(6, 0);
    ctx.lineTo(0, 6);
    ctx.lineTo(-6, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Hold-to-lock progress ring (0 -> 0.35s)
    if (holdRatio > 0 && !isLocked) {
      ctx.strokeStyle = "#ffe066";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 11, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * holdRatio);
      ctx.stroke();
    }
    ctx.restore();

    // Glass border & label
    ctx.strokeStyle = "rgba(231, 184, 117, 0.55)";
    ctx.lineWidth = 1.2;
    ctx.strokeRect(gx, gy, gw, gh);

    ctx.fillStyle = "#f0d3a2";
    ctx.font = "bold 9px Consolas, monospace";
    ctx.fillText("BIMETALLIC CHAMBER", gx + 6, cy + 12);

    // Vertical water gauge tube on the right side of the chamber
    const wx = gx + gw + 10;
    const wy = gy;
    const ww = 22;
    const wh = gh;

    ctx.fillStyle = "#040c14";
    ctx.strokeStyle = "#c9924a";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(wx, wy, ww, wh, 5);
    ctx.fill();
    ctx.stroke();

    // Water level reflects depth progress + gentle wave meniscus
    const maxDepth = LEVEL_TARGETS[LEVEL_TARGETS.length - 1];
    const fillRatio = Math.max(0.18, Math.min(0.95, 0.22 + (depth / maxDepth) * 0.72));
    const fillH = wh * fillRatio;
    const fillTop = wy + wh - fillH;

    const waterGrad = ctx.createLinearGradient(wx, fillTop, wx, wy + wh);
    waterGrad.addColorStop(0, "rgba(79, 224, 210, 0.9)");
    waterGrad.addColorStop(1, "rgba(24, 98, 152, 0.92)");
    ctx.fillStyle = waterGrad;
    ctx.beginPath();
    ctx.roundRect(wx + 2, fillTop, ww - 4, fillH - 2, 3);
    ctx.fill();

    // Animated meniscus highlight
    const waveY = fillTop + Math.sin(elapsed * 4) * 1.4;
    ctx.strokeStyle = "rgba(210, 252, 255, 0.85)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(wx + 3, waveY);
    ctx.lineTo(wx + ww - 3, waveY);
    ctx.stroke();

    // Gauge tick marks
    ctx.strokeStyle = "rgba(240, 201, 138, 0.6)";
    ctx.lineWidth = 1;
    for (let i = 1; i <= 4; i++) {
      const ty = wy + (wh * i) / 5;
      ctx.beginPath();
      ctx.moveTo(wx + 2, ty);
      ctx.lineTo(wx + 8, ty);
      ctx.stroke();
    }

    // Compact rig state readout panel next to brass chamber
    const rx = cx + cw + 10;
    const ry = cy;
    const rw = 212;
    const rh = ch;
    ctx.fillStyle = "rgba(7, 15, 24, 0.88)";
    ctx.strokeStyle = rig.latch === "LOCKED" ? "#3fe0c5" : "#ffb84d";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(rx, ry, rw, rh, 8);
    ctx.fill();
    ctx.stroke();

    ctx.font = "11px Consolas, monospace";
    ctx.fillStyle = "#e7b875";
    ctx.fillText(`RIG  X:${rig.x}  Y:${rig.y}`, rx + 10, ry + 20);
    ctx.fillStyle = "#dce8f2";
    ctx.fillText(`BALLAST : ${String(rig.ballast).padStart(3, " ")}%`, rx + 10, ry + 38);
    ctx.fillText(`HEAT    : ${rig.heat}  (TGT ${rig.target})`, rx + 10, ry + 54);
    ctx.fillText(`MIN/MAX : ${rig.min} / ${rig.max}`, rx + 10, ry + 70);
    ctx.fillText(`BEND    : ${rig.bendAngle.toFixed(1)} deg`, rx + 10, ry + 86);
    ctx.fillStyle = rig.latch === "LOCKED" ? "#3fe0c5" : "#ff8c52";
    ctx.fillText(`LATCH   : ${rig.latch}`, rx + 122, ry + 86);

    ctx.restore();
  }

  function drawLevel1Guide() {
    if (level !== 1 || state !== STATES.PLAYING) return;

    ctx.save();

    // 1. Pulsing cyan sonar ring around the submarine
    const pulseR = 46 + ((elapsed * 42) % 38);
    const pulseA = Math.max(0, 1 - (pulseR - 46) / 38) * 0.7;
    ctx.strokeStyle = `rgba(63, 224, 197, ${pulseA})`;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(sub.x, sub.y, pulseR, 0, Math.PI * 2);
    ctx.stroke();

    // 2. Up / Down arrow next to the submarine toward thermal target
    const diff = rig.heat - rig.target;
    if (Math.abs(diff) > 10) {
      const goUp = diff > 0; // high heat -> move up (lower ballast) to cool
      const ax = sub.x + 56;
      const ay = sub.y + Math.sin(elapsed * 7) * 5;
      ctx.fillStyle = "#3fe0c5";
      ctx.beginPath();
      if (goUp) {
        ctx.moveTo(ax, ay - 12);
        ctx.lineTo(ax - 8, ay + 4);
        ctx.lineTo(ax + 8, ay + 4);
      } else {
        ctx.moveTo(ax, ay + 12);
        ctx.lineTo(ax - 8, ay - 4);
        ctx.lineTo(ax + 8, ay - 4);
      }
      ctx.closePath();
      ctx.fill();
    }

    // 3. Hint banner at top center
    const hintText =
      rig.latch === "LOCKED"
        ? "LATCH LOCKED! AUTO-ADVANCING..."
        : "GUIDE: Use W/S, 1-4, or Scroll to align strip with the green target & hold 0.35s";
    ctx.font = "bold 12px Consolas, monospace";
    const tw = ctx.measureText(hintText).width;
    const bx = (W - tw) / 2 - 16;
    const by = 18;
    ctx.fillStyle = "rgba(6, 18, 28, 0.85)";
    ctx.strokeStyle = rig.latch === "LOCKED" ? "#40e882" : "#3fe0c5";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(bx, by, tw + 32, 28, 6);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = rig.latch === "LOCKED" ? "#40e882" : "#9ff7ea";
    ctx.fillText(hintText, bx + 16, by + 18);

    ctx.restore();
  }

  function drawPowerCableAndGate() {
    ctx.save();

    const gateX = W - 26;
    const cableY = H - 22;
    const startX = 202; // right edge of brass chamber

    // Insulated dark steel cable
    ctx.strokeStyle = "#1c2a36";
    ctx.lineWidth = 7;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(startX, cableY);
    ctx.lineTo(gateX, cableY);
    ctx.stroke();

    // Inner brass conduit line
    ctx.strokeStyle = rig.latch === "LOCKED" ? "#ffb84d" : "#6b4c26";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(startX, cableY);
    ctx.lineTo(gateX, cableY);
    ctx.stroke();

    // Travelling golden pulse while LOCKED
    if (rig.latch === "LOCKED" || gateCharge >= 1) {
      const len = gateX - startX;
      for (let i = 0; i < 3; i++) {
        const px = startX + ((elapsed * 260 + i * (len / 3)) % len);
        ctx.fillStyle = "#ffe066";
        ctx.beginPath();
        ctx.arc(px, cableY, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Vertical link branches up to visible vent rigs
    for (const e of entities) {
      if (e.type === "vent" && e.x > startX && e.x < gateX) {
        ctx.strokeStyle = rig.latch === "LOCKED" ? "#ffca63" : "#4a3820";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(e.x, cableY);
        ctx.lineTo(e.x, H - 50);
        ctx.stroke();
      }
    }

    // Right pressure gate doors (slide open vertically when full)
    const doorGap = gateOpen * 160;
    const halfH = H * 0.5;

    // Exit glow when opening
    if (gateOpen > 0.05) {
      ctx.fillStyle = `rgba(63, 224, 197, ${gateOpen * 0.25})`;
      ctx.fillRect(gateX - 6, halfH - doorGap, 24, doorGap * 2);
    }

    // Top door
    ctx.fillStyle = "#263645";
    ctx.strokeStyle = gateCharge >= 1 ? "#ffe066" : "#c9924a";
    ctx.lineWidth = 2.5;
    ctx.fillRect(gateX, 0, 26, halfH - doorGap);
    ctx.strokeRect(gateX, 0, 26, halfH - doorGap);

    // Bottom door
    ctx.fillRect(gateX, halfH + doorGap, 26, halfH - doorGap);
    ctx.strokeRect(gateX, halfH + doorGap, 26, halfH - doorGap);

    // Gate charge indicator bar
    const barH = 120;
    const barY = halfH - barH * 0.5;
    ctx.fillStyle = "rgba(6, 14, 22, 0.85)";
    ctx.fillRect(gateX + 7, barY, 12, barH);
    const fillH = barH * gateCharge;
    ctx.fillStyle = gateCharge >= 1 ? "#40e882" : "#ffca63";
    ctx.fillRect(gateX + 9, barY + barH - fillH, 8, fillH);

    ctx.restore();
  }

  function render() {
    ctx.save();
    if (shake > 0) {
      ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    }

    drawBackground();
    drawEntities();

    // Sonar / Steam Pulse rings
    for (const w of waves) {
      ctx.strokeStyle = `rgba(111, 243, 220, ${w.alpha * 0.85})`;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(w.x, w.y, w.r, 0, Math.PI * 2);
      ctx.stroke();
    }

    drawSubmarine();

    // Particles
    for (const p of particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Subtle vignette
    const vig = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, W * 0.65);
    vig.addColorStop(0, "rgba(0, 0, 0, 0)");
    vig.addColorStop(1, "rgba(0, 0, 0, 0.42)");
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);

    // Warm / cool ambient tint driven by sine temperature cycle
    if (Math.abs(ambientTemp) > 0.02) {
      const tintAlpha = Math.abs(ambientTemp) * 0.14;
      ctx.fillStyle =
        ambientTemp > 0
          ? `rgba(255, 132, 42, ${tintAlpha})`
          : `rgba(54, 148, 255, ${tintAlpha})`;
      ctx.fillRect(0, 0, W, H);
    }

    drawPowerCableAndGate();
    drawBrassChamber();
    drawLevel1Guide();

    ctx.restore();
  }

  function loop(now) {
    const rawDt = (now - lastTime) / 1000;
    lastTime = now;
    const clampedDt = Math.max(0, Math.min(rawDt, MAX_DT));
    accumulator += clampedDt;

    while (accumulator >= FIXED_STEP) {
      update(FIXED_STEP);
      accumulator -= FIXED_STEP;
    }

    render();
    requestAnimationFrame(loop);
  }

  startBtn.addEventListener("click", startGame);
  resumeBtn.addEventListener("click", togglePause);
  nextLevelBtn.addEventListener("click", advanceLevel);
  victoryRestartBtn.addEventListener("click", startGame);
  restartBtn.addEventListener("click", startGame);
  hudRestartBtn.addEventListener("click", startGame);

  initAmbient();
  resetGame();
  updateHUD();
  requestAnimationFrame((t) => {
    lastTime = t;
    requestAnimationFrame(loop);
  });
})();
