(() => {
  'use strict';

  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d');

  // Viewport & display state
  const view = {
    width: 0,
    height: 0,
    dpr: 1,
  };

  // Game loop timing state
  const MAX_DELTA_TIME = 0.1;
  let lastTimestamp = 0;
  let elapsedTime = 0;
  let fps = 0;
  let fpsAccumulator = 0;
  let fpsFrames = 0;

  // Progressive beginner-friendly puzzle stages
  const stages = [
    {
      name: 'Stage 1: Calm Dock',
      dawnDuration: 75,
      toleranceDeg: 8,
      driftScale: 0,
      bearings: [-0.42, 0.58, -1.05],
      startOffsets: [1.15, -1.35, 1.65],
    },
    {
      name: 'Stage 2: Tradewinds',
      dawnDuration: 70,
      toleranceDeg: 6,
      driftScale: 0.45,
      bearings: [0.82, -0.95, 0.24],
      startOffsets: [-1.45, 1.75, -1.25],
    },
    {
      name: 'Stage 3: Dawn Fix',
      dawnDuration: 65,
      toleranceDeg: 5,
      driftScale: 0.85,
      bearings: [-1.32, 1.18, -0.52],
      startOffsets: [1.95, -1.85, 1.55],
    },
  ];

  // Puzzle round & dawn countdown state
  const gameState = {
    status: 'menu', // 'menu' | 'select' | 'playing' | 'paused' | 'won' | 'lost'
    stageIndex: 0,
    dawnDuration: stages[0].dawnDuration,
    timeRemaining: stages[0].dawnDuration,
  };

  // Progressive interactive tutorial state
  const tutorial = {
    visible: true,
    step: 0,
    moved: false,
    jumped: false,
    usedWinch: false,
    rotatedRing: false,
    steps: [
      { title: 'MOVEMENT', text: 'Move with A/D or Arrows and jump across docks with W/Up/Space.' },
      { title: 'WINCH CONTROLS', text: 'Adjust tether length with U/I or Mouse Wheel, or press T to toggle.' },
      { title: 'ALTITUDE RINGS', text: 'Rotate any ring with Q/E, Z/C, J/L, or drag it with the mouse.' },
      { title: 'STAR BEARINGS', text: 'Line up a ring marker with POLARIS, VEGA, or RIGEL to lock it.' },
      { title: 'TRIANGULATION', text: 'Lock all 3 stars so the bearing rays converge before dawn!' },
    ],
  };

  // Camera / parallax state (auto-drifts gently + responds to pointer)
  const camera = {
    scrollX: 0,
    scrollSpeed: 18, // gentle ambient wind drift (px/s)
    pointerX: 0,     // normalized -1..1
    pointerY: 0,     // normalized -1..1
    smoothX: 0,
    smoothY: 0,
  };

  // Procedural Web Audio sound engine (zero external audio assets required)
  const sfx = {
    ctx: null,
    muted: false,
    musicStarted: false,
    init() {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') this.ctx.resume();
        return;
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.startAmbientPad();
    },
    tone(freq, dur, type = 'sine', gainVal = 0.08, endFreq = null) {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, now + dur);
      g.gain.setValueAtTime(gainVal, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(g);
      g.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + dur);
    },
    startAmbientPad() {
      if (this.musicStarted || !this.ctx) return;
      this.musicStarted = true;
      const freqs = [146.83, 220.0, 293.66]; // Warm D-minor/fifth celestial drone
      freqs.forEach((f, i) => {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = i === 0 ? 'sine' : 'triangle';
        osc.frequency.value = f;
        g.gain.value = 0.012;
        osc.connect(g);
        g.connect(this.ctx.destination);
        osc.start();
      });
    },
    click() { this.init(); this.tone(520, 0.08, 'triangle', 0.06, 360); },
    lock() { this.init(); this.tone(587.33, 0.22, 'sine', 0.08, 880); },
    snap() { this.init(); this.tone(240, 0.28, 'sawtooth', 0.11, 52); },
    wind() { this.init(); this.tone(180, 0.55, 'sine', 0.04, 110); },
    victory() {
      this.init();
      [440, 554.37, 659.25, 880].forEach((f, i) => {
        setTimeout(() => this.tone(f, 0.45, 'triangle', 0.08), i * 110);
      });
    },
  };

  // Input state
  const keys = {
    left: false,
    right: false,
    jumpHeld: false,
    ringOuterL: false,
    ringOuterR: false,
    ringMidL: false,
    ringMidR: false,
    ringInnerL: false,
    ringInnerR: false,
    winchIn: false,
    winchOut: false,
  };

  // Winch tether cable state
  const winch = {
    connected: true,
    snapped: false,
    snapTimer: 0,
    snapCooldown: 1.6,
    length: 230,
    minLength: 90,
    maxLength: 420,
    distance: 0,
    tension: 0,          // 0 = slack, 0.5 = taut, 0.85+ = critical, >1.0 = over-tension
    overTensionTimer: 0,
    snapThresholdTime: 0.45,
    statusLabel: 'SLACK',
  };

  const cableSparks = [];

  // Periodic wind gust state & visual streaks
  const wind = {
    active: false,
    direction: 1, // 1 = right, -1 = left
    intensity: 0,
    timer: 5.0,
    duration: 3.4,
    cooldown: 6.5,
    streaks: [],
  };

  // Lightweight puzzle tokens resting on floating platforms
  const puzzleTokens = [];

  // Star-bearing target system (paired 1:1 with astrolabe rings)
  const targetStars = [
    { name: 'POLARIS', bearing: -0.42, color: '#ffd98a', ringIndex: 0, locked: false, errorDeg: 0 },
    { name: 'VEGA',    bearing:  0.58, color: '#9cf0ff', ringIndex: 1, locked: false, errorDeg: 0 },
    { name: 'RIGEL',   bearing: -1.05, color: '#c8dfff', ringIndex: 2, locked: false, errorDeg: 0 },
  ];

  // Mathematical triangulation result (in astrolabe-local coordinates)
  const triangulation = {
    intersections: [],
    fixX: 0,
    fixY: 0,
    errorRadius: 99,
    solved: false,
    wasSolved: false,
    lockFlash: 0,
    shockwaveRadius: 0,
  };

  // Winch-tether astrolabe state (with secondary relay node on Levels 2+)
  const astrolabe = {
    activeNode: 0, // 0 = Primary Zenith Node, 1 = Secondary Relay Node
    nodes: [
      { name: 'ZENITH NODE', xRatio: 0.72, yRatio: 0.30 },
      { name: 'RELAY NODE',  xRatio: 0.28, yRatio: 0.34 },
    ],
    xRatio: 0.72,
    yRatio: 0.30,
    radius: 108,
    aligned: false,
    alignScore: 0,
    lockTolerance: (5 * Math.PI) / 180, // 5 degrees accurate lock window
    hoverRingIndex: -1,
    dragRingIndex: -1,
    dragStartAngle: 0,
    dragRingStart: 0,
    pulsePhase: 0,
    rings: [
      {
        name: 'Outer',
        r: 102,
        thickness: 11,
        angle: 0.85,
        vel: 0,
        rotSpeed: 1.15,
        target: 0,
        drift: 0, // Stable starter-stage ring (no unwanted drift)
        starAngles: [0, Math.PI * 0.66, Math.PI * 1.33],
        color: '#c99b56',
      },
      {
        name: 'Mid',
        r: 72,
        thickness: 9,
        angle: -1.35,
        vel: 0,
        rotSpeed: 1.55,
        target: 0,
        drift: 0,
        starAngles: [0, Math.PI],
        color: '#d9b574',
      },
      {
        name: 'Inner',
        r: 44,
        thickness: 7,
        angle: 2.05,
        vel: 0,
        rotSpeed: 2.05,
        target: 0,
        drift: 0,
        starAngles: [0],
        color: '#8ee4ff',
      },
    ],
  };

  // Player character state & physics constants
  const player = {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    width: 24,
    height: 44,
    facing: 1, // 1 = right, -1 = left
    isGrounded: false,
    standingPlatform: null,
    coyoteTimer: 0,
    jumpBufferTimer: 0,
    runCycle: 0,
    squashX: 1,
    squashY: 1,
    // Tuning
    moveAccel: 1900,
    airAccel: 1200,
    maxSpeed: 290,
    groundFriction: 14,
    airDrag: 2.2,
    gravity: 1380,
    jumpVelocity: 590,
    maxFallSpeed: 880,
    coyoteTime: 0.12,
    jumpBufferTime: 0.12,
  };

  // Environment layers
  const stars = [];
  const cloudLayers = [[], [], []]; // 0: far, 1: mid, 2: foreground wisps
  const platforms = [];
  const skyWhales = [];
  const dustMotes = [];

  function rand(min, max) {
    return min + Math.random() * (max - min);
  }

  function wrapValue(val, span) {
    const m = val % span;
    return m < 0 ? m + span : m;
  }

  /**
   * Populate distant stars, parallax clouds, floating dock platforms,
   * ambient sky-whales, and glowing atmospheric motes.
   */
  function initEnvironment() {
    // 1. Distant stars (concentrated in the upper 70% of the sky)
    stars.length = 0;
    for (let i = 0; i < 140; i++) {
      const tier = Math.random();
      stars.push({
        x: Math.random(),
        y: Math.pow(Math.random(), 1.35) * 0.72,
        radius: tier > 0.9 ? rand(1.4, 2.3) : rand(0.5, 1.3),
        alpha: tier > 0.9 ? rand(0.7, 1.0) : rand(0.25, 0.75),
        twinkleSpeed: rand(0.7, 2.4),
        twinklePhase: rand(0, Math.PI * 2),
        parallax: tier > 0.9 ? 0.04 : 0.015,
        tint: Math.random() > 0.7 ? '#ffe8c2' : Math.random() > 0.5 ? '#c8e4ff' : '#ffffff',
      });
    }

    // 2. Cloud banks across 3 parallax depth layers
    const layerConfigs = [
      { count: 9,  speed: 0.08, yMin: 0.36, yMax: 0.76, scaleMin: 1.0, scaleMax: 1.7, colorTop: 'rgba(130, 148, 196, 0.34)', colorBot: 'rgba(42, 48, 86, 0.42)' },
      { count: 8,  speed: 0.22, yMin: 0.48, yMax: 0.88, scaleMin: 0.9, scaleMax: 1.45, colorTop: 'rgba(255, 214, 190, 0.28)', colorBot: 'rgba(68, 76, 122, 0.52)' },
      { count: 6,  speed: 0.55, yMin: 0.74, yMax: 0.98, scaleMin: 1.1, scaleMax: 1.9, colorTop: 'rgba(255, 228, 206, 0.16)', colorBot: 'rgba(46, 54, 92, 0.28)' },
    ];

    layerConfigs.forEach((cfg, idx) => {
      const list = cloudLayers[idx];
      list.length = 0;
      for (let i = 0; i < cfg.count; i++) {
        const puffs = [];
        const puffCount = Math.floor(rand(4, 7));
        for (let p = 0; p < puffCount; p++) {
          const t = puffCount > 1 ? p / (puffCount - 1) : 0.5;
          puffs.push({
            ox: (t - 0.5) * rand(140, 210),
            oy: Math.sin(t * Math.PI) * -rand(16, 40) + rand(-8, 10),
            r: (Math.sin(t * Math.PI) * 0.55 + 0.55) * rand(38, 66),
          });
        }
        list.push({
          x: (i / cfg.count) * 1.35 - 0.15 + rand(-0.04, 0.04),
          y: rand(cfg.yMin, cfg.yMax),
          scale: rand(cfg.scaleMin, cfg.scaleMax),
          drift: rand(4, 12) * (idx + 1) * 0.35,
          parallax: cfg.speed,
          colorTop: cfg.colorTop,
          colorBot: cfg.colorBot,
          puffs,
        });
      }
    });

    // 3. Distant gliding sky-whales
    skyWhales.length = 0;
    skyWhales.push(
      {
        x: 0.28,
        y: 0.30,
        scale: 1.05,
        speed: 0.012,
        bobSpeed: 0.45,
        bobAmp: 10,
        phase: 0.3,
        parallax: 0.14,
        alpha: 0.62,
      },
      {
        x: 0.78,
        y: 0.22,
        scale: 0.52,
        speed: 0.007,
        bobSpeed: 0.6,
        bobAmp: 6,
        phase: 2.1,
        parallax: 0.07,
        alpha: 0.36,
      }
    );

    loadStagePlatforms(0);
    initWindAndTokens();

    // 5. Floating warm atmospheric motes / sky plankton
    dustMotes.length = 0;
    for (let i = 0; i < 42; i++) {
      dustMotes.push({
        x: Math.random(),
        y: rand(0.18, 0.92),
        r: rand(1.0, 2.6),
        speedX: rand(4, 14),
        speedY: rand(-6, -1.5),
        alpha: rand(0.25, 0.7),
        phase: rand(0, Math.PI * 2),
        parallax: rand(0.3, 0.85),
      });
    }
  }

  /**
   * Resize the canvas to match the viewport using devicePixelRatio.
   */
  function resizeCanvas() {
    view.width = window.innerWidth;
    view.height = window.innerHeight;
    view.dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.floor(view.width * view.dpr);
    canvas.height = Math.floor(view.height * view.dpr);

    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  }

  function normalizeAngle(a) {
    const twoPi = Math.PI * 2;
    let m = a % twoPi;
    if (m > Math.PI) m -= twoPi;
    if (m < -Math.PI) m += twoPi;
    return m;
  }

  function getAstrolabeCenter() {
    return {
      x: view.width * astrolabe.xRatio - camera.smoothX * 16,
      y: view.height * astrolabe.yRatio - camera.smoothY * 10,
    };
  }

  function handlePointerDown(e) {
    const c = getAstrolabeCenter();
    const dx = e.clientX - c.x;
    const dy = e.clientY - c.y;
    const dist = Math.hypot(dx, dy);

    // Pick closest astrolabe ring within hit tolerance
    let picked = -1;
    let bestDiff = 18;
    for (let i = 0; i < astrolabe.rings.length; i++) {
      const diff = Math.abs(dist - astrolabe.rings[i].r);
      if (diff < bestDiff) {
        bestDiff = diff;
        picked = i;
      }
    }

    if (picked !== -1) {
      astrolabe.dragRingIndex = picked;
      astrolabe.dragStartAngle = Math.atan2(dy, dx);
      astrolabe.dragRingStart = astrolabe.rings[picked].angle;
    }
  }

  function handlePointerUp() {
    astrolabe.dragRingIndex = -1;
  }

  function handlePointerMove(e) {
    if (view.width === 0 || view.height === 0) return;
    camera.pointerX = (e.clientX / view.width - 0.5) * 2;
    camera.pointerY = (e.clientY / view.height - 0.5) * 2;

    if (astrolabe.dragRingIndex !== -1) {
      const c = getAstrolabeCenter();
      const angle = Math.atan2(e.clientY - c.y, e.clientX - c.x);
      const ring = astrolabe.rings[astrolabe.dragRingIndex];
      ring.angle = normalizeAngle(astrolabe.dragRingStart + (angle - astrolabe.dragStartAngle));
      ring.vel = 0;
      tutorial.rotatedRing = true;
    } else {
      const c = getAstrolabeCenter();
      const dist = Math.hypot(e.clientX - c.x, e.clientY - c.y);
      let hovered = -1;
      let bestDiff = 16;
      for (let i = 0; i < astrolabe.rings.length; i++) {
        const diff = Math.abs(dist - astrolabe.rings[i].r);
        if (diff < bestDiff) {
          bestDiff = diff;
          hovered = i;
        }
      }
      astrolabe.hoverRingIndex = hovered;
    }
  }

  function getPlatformRect(plat) {
    const w = view.width;
    const h = view.height;
    const span = w + 520;
    const px = wrapValue(plat.x * w - camera.scrollX * (plat.depth * 0.22) - camera.smoothX * 48 * plat.depth + 260, span) - 260;
    const bob = Math.sin(elapsedTime * plat.bobSpeed + plat.phase) * plat.bobAmp;
    const py = plat.y * h + bob - camera.smoothY * 22 * plat.depth;
    return {
      cx: px,
      left: px - plat.w * 0.5,
      right: px + plat.w * 0.5,
      top: py,
      bottom: py + plat.h,
      bob,
    };
  }

  function respawnPlayer() {
    const home = platforms[1] || platforms[0];
    if (home && view.width > 0 && view.height > 0) {
      const rect = getPlatformRect(home);
      player.x = rect.cx;
      player.y = rect.top - player.height * 0.5;
    } else {
      player.x = view.width * 0.5;
      player.y = view.height * 0.35;
    }
    player.vx = 0;
    player.vy = 0;
    player.isGrounded = false;
    player.standingPlatform = null;
    player.coyoteTimer = 0;
    player.jumpBufferTimer = 0;
  }

  function handleKeyDown(e) {
    if (e.code === 'KeyN') {
      sfx.init();
      sfx.muted = !sfx.muted;
      return;
    }
    if (gameState.status === 'menu') {
      if (e.code === 'Enter' || e.code === 'Space') {
        sfx.click();
        loadStage(0);
      } else if (e.code === 'KeyL') {
        sfx.click();
        gameState.status = 'select';
      }
      return;
    }
    if (gameState.status === 'select') {
      if (e.code === 'Digit1') loadStage(0);
      else if (e.code === 'Digit2') loadStage(1);
      else if (e.code === 'Digit3') loadStage(2);
      else if (e.code === 'Escape') gameState.status = 'menu';
      return;
    }
    if (gameState.status === 'paused') {
      if (e.code === 'KeyP' || e.code === 'Escape' || e.code === 'Enter') {
        gameState.status = 'playing';
      } else if (e.code === 'KeyR') {
        loadStage(gameState.stageIndex);
      } else if (e.code === 'KeyM') {
        gameState.status = 'menu';
      }
      return;
    }
    if (e.code === 'KeyP' || e.code === 'Escape') {
      if (gameState.status === 'playing') {
        gameState.status = 'paused';
        return;
      }
    }
    if (e.code === 'KeyM' && gameState.status !== 'playing') {
      gameState.status = 'menu';
      return;
    }
    if (e.code === 'KeyH') {
      tutorial.visible = !tutorial.visible;
      return;
    }
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
      keys.left = true;
      tutorial.moved = true;
    } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
      keys.right = true;
      tutorial.moved = true;
    } else if (e.code === 'ArrowUp' || e.code === 'KeyW' || e.code === 'Space') {
      if (!keys.jumpHeld) {
        player.jumpBufferTimer = player.jumpBufferTime;
      }
      keys.jumpHeld = true;
      tutorial.jumped = true;
      e.preventDefault();
    } else if (e.code === 'KeyR') {
      if (gameState.status !== 'playing') {
        loadStage(gameState.stageIndex); // Always restart current level
      } else {
        respawnPlayer();
      }
    } else if (e.code === 'Enter' && gameState.status !== 'playing') {
      resetPuzzleRound(); // Advance to next level on win, or retry on loss
    } else if (e.code === 'KeyQ') {
      keys.ringOuterL = true;
    } else if (e.code === 'KeyE') {
      keys.ringOuterR = true;
    } else if (e.code === 'KeyZ') {
      keys.ringMidL = true;
    } else if (e.code === 'KeyC') {
      keys.ringMidR = true;
    } else if (e.code === 'KeyJ') {
      keys.ringInnerL = true;
    } else if (e.code === 'KeyL') {
      keys.ringInnerR = true;
    } else if (e.code === 'Tab' && gameState.stageIndex > 0) {
      e.preventDefault();
      astrolabe.activeNode = (astrolabe.activeNode + 1) % astrolabe.nodes.length;
      const node = astrolabe.nodes[astrolabe.activeNode];
      astrolabe.xRatio = node.xRatio;
      astrolabe.yRatio = node.yRatio;
    } else if (e.code === 'KeyF') {
      // Snap-nudge rings toward their target star bearings
      for (let i = 0; i < astrolabe.rings.length; i++) {
        const ring = astrolabe.rings[i];
        const diff = normalizeAngle(ring.target - ring.angle);
        ring.angle = normalizeAngle(ring.angle + diff * 0.75);
      }
    } else if (e.code === 'KeyT') {
      toggleWinchConnection();
      tutorial.usedWinch = true;
    } else if (e.code === 'KeyU') {
      keys.winchIn = true;
      tutorial.usedWinch = true;
    } else if (e.code === 'KeyI') {
      keys.winchOut = true;
      tutorial.usedWinch = true;
    }
  }

  function handleKeyUp(e) {
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
      keys.left = false;
    } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
      keys.right = false;
    } else if (e.code === 'ArrowUp' || e.code === 'KeyW' || e.code === 'Space') {
      keys.jumpHeld = false;
      // Variable jump height when releasing jump early
      if (player.vy < -180) {
        player.vy *= 0.62;
      }
    } else if (e.code === 'KeyQ') {
      keys.ringOuterL = false;
    } else if (e.code === 'KeyE') {
      keys.ringOuterR = false;
    } else if (e.code === 'KeyZ') {
      keys.ringMidL = false;
    } else if (e.code === 'KeyC') {
      keys.ringMidR = false;
    } else if (e.code === 'KeyJ') {
      keys.ringInnerL = false;
    } else if (e.code === 'KeyL') {
      keys.ringInnerR = false;
    } else if (e.code === 'KeyU') {
      keys.winchIn = false;
    } else if (e.code === 'KeyI') {
      keys.winchOut = false;
    }
  }

  function handleWheel(e) {
    if (!winch.connected) return;
    const delta = Math.sign(e.deltaY) * 20;
    winch.length = Math.max(winch.minLength, Math.min(winch.maxLength, winch.length + delta));
    tutorial.usedWinch = true;
  }

  function spawnCableSparks(x, y, count, color) {
    for (let i = 0; i < count; i++) {
      const a = rand(0, Math.PI * 2);
      const spd = rand(60, 220);
      cableSparks.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 40,
        life: rand(0.25, 0.55),
        maxLife: 0.55,
        r: rand(1.5, 3.2),
        color,
      });
    }
  }

  function toggleWinchConnection() {
    if (winch.snapped && winch.snapTimer > 0) return;
    winch.connected = !winch.connected;
    winch.snapped = false;
    winch.tension = 0;
    winch.overTensionTimer = 0;
    if (winch.connected) {
      const c = getAstrolabeCenter();
      const d = Math.hypot(player.x - c.x, player.y - c.y);
      winch.length = Math.max(winch.minLength, Math.min(winch.maxLength, d + 12));
      winch.statusLabel = 'SLACK';
    } else {
      winch.statusLabel = 'DETACHED';
    }
  }

  function updateWinch(dt) {
    // Update spark particles
    for (let i = cableSparks.length - 1; i >= 0; i--) {
      const s = cableSparks[i];
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 320 * dt;
      s.life -= dt;
      if (s.life <= 0) {
        cableSparks.splice(i, 1);
      }
    }

    if (winch.snapTimer > 0) {
      winch.snapTimer = Math.max(0, winch.snapTimer - dt);
      if (winch.snapTimer === 0 && winch.snapped) {
        winch.snapped = false;
        winch.statusLabel = 'DETACHED';
      }
    }

    if (!winch.connected) {
      winch.tension = 0;
      winch.overTensionTimer = 0;
      return;
    }

    // Cable length adjustment (reel in / pay out)
    const reelSpeed = 180;
    if (keys.winchIn) {
      winch.length = Math.max(winch.minLength, winch.length - reelSpeed * dt);
    }
    if (keys.winchOut) {
      winch.length = Math.min(winch.maxLength, winch.length + reelSpeed * dt);
    }

    // Measure distance from astrolabe winch drum to player chest
    const c = getAstrolabeCenter();
    const px = player.x;
    const py = player.y - 6;
    const dx = px - c.x;
    const dy = py - c.y;
    const dist = Math.hypot(dx, dy);
    winch.distance = dist;

    if (dist <= winch.length) {
      // Slack cable
      const ratio = dist / winch.length;
      winch.tension = Math.max(0, (ratio - 0.72) / 0.28) * 0.45;
      winch.overTensionTimer = Math.max(0, winch.overTensionTimer - dt * 2);
      winch.statusLabel = ratio > 0.85 ? 'TAUT' : 'SLACK';
    } else {
      // Stretched cable beyond length: apply spring tension pull
      const stretch = dist - winch.length;
      const nx = dx / (dist || 1);
      const ny = dy / (dist || 1);
      const springPull = Math.min(stretch * 14, 980);

      player.vx -= nx * springPull * dt;
      player.vy -= ny * springPull * dt;

      // Tension scales with stretch relative to tolerance
      winch.tension = Math.min(1.4, 0.55 + stretch / 95);

      if (winch.tension > 0.92) {
        winch.overTensionTimer += dt;
        winch.statusLabel = 'CRITICAL';
        if (Math.random() < 0.35) {
          spawnCableSparks((c.x + px) * 0.5, (c.y + py) * 0.5, 1, '#ff7b6b');
        }
      } else {
        winch.overTensionTimer = Math.max(0, winch.overTensionTimer - dt * 1.5);
        winch.statusLabel = 'TAUT';
      }

      // Snap cable if over-tension persists
      if (winch.overTensionTimer >= winch.snapThresholdTime) {
        winch.connected = false;
        winch.snapped = true;
        winch.snapTimer = winch.snapCooldown;
        winch.tension = 0;
        winch.overTensionTimer = 0;
        winch.statusLabel = 'SNAPPED!';
        spawnCableSparks((c.x + px) * 0.5, (c.y + py) * 0.5, 18, '#ff9a7a');
        sfx.snap();
        // Small recoil impulse
        player.vx += nx * 160;
        player.vy += ny * 110 - 60;
      }
    }
  }

  function loadStagePlatforms(index) {
    platforms.length = 0;
    let dockSpecs;

    if (index === 0) {
      // Calm, wide, beginner-friendly starter docks
      dockSpecs = [
        { x: 0.17, y: 0.64, w: 230, h: 34, depth: 0.38, bobAmp: 3, bobSpeed: 0.7, hasCrane: true, lanterns: [-84, 0, 84] },
        { x: 0.50, y: 0.56, w: 320, h: 42, depth: 0.48, bobAmp: 3.5, bobSpeed: 0.6, hasTower: true, lanterns: [-126, -42, 42, 126] },
        { x: 0.83, y: 0.66, w: 210, h: 32, depth: 0.42, bobAmp: 3, bobSpeed: 0.8, hasMooring: true, lanterns: [-72, 72] },
        { x: 0.36, y: 0.79, w: 270, h: 36, depth: 0.72, bobAmp: 2.5, bobSpeed: 0.65, hasMooring: true, lanterns: [-98, 0, 98] },
      ];
    } else {
      // Advanced multi-tiered sky-whale cloud dock with narrow ledges & higher perches
      dockSpecs = [
        { x: 0.12, y: 0.72, w: 120, h: 28, depth: 0.36, bobAmp: 5.5, bobSpeed: 1.05, hasMooring: true, lanterns: [-36, 36] },
        { x: 0.31, y: 0.58, w: 150, h: 32, depth: 0.44, bobAmp: 6.0, bobSpeed: 0.88, hasCrane: true, lanterns: [-50, 50] },
        { x: 0.49, y: 0.44, w: 108, h: 26, depth: 0.50, bobAmp: 6.5, bobSpeed: 1.15, hasMooring: true, lanterns: [0] },
        { x: 0.63, y: 0.63, w: 210, h: 38, depth: 0.46, bobAmp: 4.5, bobSpeed: 0.76, hasTower: true, lanterns: [-76, 0, 76] },
        { x: 0.85, y: 0.50, w: 112, h: 26, depth: 0.40, bobAmp: 7.0, bobSpeed: 1.22, hasMooring: true, lanterns: [-34, 34] },
        { x: 0.44, y: 0.81, w: 136, h: 28, depth: 0.72, bobAmp: 4.0, bobSpeed: 0.95, hasMooring: true, lanterns: [-42, 42] },
      ];
    }

    dockSpecs.forEach((spec, i) => {
      platforms.push({
        ...spec,
        phase: i * 1.45,
      });
    });
  }

  function loadStage(index) {
    const safeIdx = Math.max(0, Math.min(stages.length - 1, index));
    const st = stages[safeIdx];
    gameState.stageIndex = safeIdx;
    gameState.status = 'playing';
    gameState.dawnDuration = st.dawnDuration;
    gameState.timeRemaining = st.dawnDuration;

    loadStagePlatforms(safeIdx);

    astrolabe.lockTolerance = (st.toleranceDeg * Math.PI) / 180;
    const baseDrifts = [0.04, -0.055, 0.075];

    for (let i = 0; i < astrolabe.rings.length; i++) {
      targetStars[i].bearing = st.bearings[i];
      astrolabe.rings[i].target = st.bearings[i];
      astrolabe.rings[i].angle = normalizeAngle(st.bearings[i] + st.startOffsets[i]);
      astrolabe.rings[i].vel = 0;
      astrolabe.rings[i].drift = baseDrifts[i] * st.driftScale;
    }

    triangulation.solved = false;
    triangulation.wasSolved = false;
    triangulation.lockFlash = 0;
    triangulation.shockwaveRadius = 0;
    astrolabe.aligned = false;

    winch.connected = true;
    winch.snapped = false;
    winch.snapTimer = 0;
    winch.tension = 0;
    winch.overTensionTimer = 0;
    winch.statusLabel = 'SLACK';

    respawnPlayer();
  }

  function resetPuzzleRound() {
    if (gameState.status === 'won' && gameState.stageIndex < stages.length - 1) {
      loadStage(gameState.stageIndex + 1);
    } else if (gameState.status === 'won') {
      loadStage(0);
    } else {
      loadStage(gameState.stageIndex);
    }
  }

  function updateAstrolabe(dt) {
    const outerInput = (keys.ringOuterR ? 1 : 0) - (keys.ringOuterL ? 1 : 0);
    const midInput = (keys.ringMidR ? 1 : 0) - (keys.ringMidL ? 1 : 0);
    const innerInput = (keys.ringInnerR ? 1 : 0) - (keys.ringInnerL ? 1 : 0);
    const inputs = [outerInput, midInput, innerInput];

    let totalAlign = 0;
    let allLocked = true;

    for (let i = 0; i < astrolabe.rings.length; i++) {
      const ring = astrolabe.rings[i];
      const star = targetStars[i];
      if (star) {
        ring.target = star.bearing;
      }

      // Require winch tether connection to rotate altitude rings
      if (!winch.connected) {
        ring.vel = 0;
        const rawDiff = normalizeAngle(ring.angle - ring.target);
        const diff = Math.abs(rawDiff);
        totalAlign += Math.max(0, 1 - diff / (Math.PI * 0.65));
        const isLocked = diff <= astrolabe.lockTolerance;
        if (star) {
          star.locked = isLocked;
          star.errorDeg = Math.round((rawDiff * 180) / Math.PI);
        }
        if (!isLocked) allLocked = false;
        continue;
      }

      if (inputs[i] !== 0) {
        tutorial.rotatedRing = true;
        const targetVel = inputs[i] * ring.rotSpeed;
        ring.vel += (targetVel - ring.vel) * Math.min(1, 10 * dt);
        ring.angle = normalizeAngle(ring.angle + ring.vel * dt);
      } else if (astrolabe.dragRingIndex !== i) {
        ring.vel *= Math.max(0, 1 - 10 * dt);
        if (!astrolabe.aligned) {
          ring.angle = normalizeAngle(ring.angle + (ring.vel + ring.drift) * dt);
        }
      }

      const rawDiff = normalizeAngle(ring.angle - ring.target);
      const diff = Math.abs(rawDiff);
      const score = Math.max(0, 1 - diff / (Math.PI * 0.65));
      totalAlign += score;
      const isLocked = diff <= astrolabe.lockTolerance;
      if (star) {
        star.locked = isLocked;
        star.errorDeg = Math.round((rawDiff * 180) / Math.PI);
      }
      if (!isLocked) {
        allLocked = false;
      }
    }

    astrolabe.alignScore = totalAlign / astrolabe.rings.length;
    astrolabe.aligned = allLocked;
    astrolabe.pulsePhase += (allLocked ? 4.5 : 1.8) * dt;

    computeTriangulation();
  }

  /**
   * Intersect two 2D lines defined by point + direction vector.
   * Returns null if parallel or near-parallel.
   */
  function intersectRays(p1, d1, p2, d2) {
    const det = d1.x * d2.y - d1.y * d2.x;
    if (Math.abs(det) < 0.08) return null;
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const t = (dx * d2.y - dy * d2.x) / det;
    return {
      x: p1.x + t * d1.x,
      y: p1.y + t * d1.y,
    };
  }

  /**
   * Compute pairwise intersections of the 3 ring bearing lines aimed from
   * their target star rim anchors. When all 3 rings match their star bearings,
   * the rays converge on the target celestial position (0, 0).
   */
  function computeTriangulation() {
    const rays = [];
    const anchorR = astrolabe.radius + 14;

    for (let i = 0; i < astrolabe.rings.length; i++) {
      const ring = astrolabe.rings[i];
      const star = targetStars[i];
      if (!star) continue;

      // Fixed anchor on the outer rim at the star's true bearing
      const sa = star.bearing - Math.PI * 0.5;
      const p = { x: Math.cos(sa) * anchorR, y: Math.sin(sa) * anchorR };
      // Inward ray rotated by the ring's current angular alignment error
      const ra = ring.angle + Math.PI * 0.5;
      const d = { x: Math.cos(ra), y: Math.sin(ra) };
      rays.push({ p, d, color: star.color });
    }

    const pts = [];
    for (let i = 0; i < rays.length; i++) {
      for (let j = i + 1; j < rays.length; j++) {
        const hit = intersectRays(rays[i].p, rays[i].d, rays[j].p, rays[j].d);
        if (hit && Math.hypot(hit.x, hit.y) < astrolabe.radius * 1.45) {
          pts.push(hit);
        }
      }
    }

    triangulation.intersections = pts;
    if (pts.length >= 2) {
      let sx = 0;
      let sy = 0;
      for (let i = 0; i < pts.length; i++) {
        sx += pts[i].x;
        sy += pts[i].y;
      }
      triangulation.fixX = sx / pts.length;
      triangulation.fixY = sy / pts.length;

      let spread = Math.hypot(triangulation.fixX, triangulation.fixY);
      for (let i = 0; i < pts.length; i++) {
        spread += Math.hypot(pts[i].x - triangulation.fixX, pts[i].y - triangulation.fixY);
      }
      triangulation.errorRadius = spread / (pts.length + 1);
      const guardedTokens = puzzleTokens.filter((tok) => {
        const plat = platforms[tok.platIndex];
        return plat && Math.abs(tok.offsetX) <= plat.w * 0.24;
      }).length;
      const tokensReady = gameState.stageIndex === 0 || guardedTokens >= Math.min(2, puzzleTokens.length);
      triangulation.solved = astrolabe.aligned && triangulation.errorRadius < 14 && tokensReady;
    } else {
      triangulation.fixX = 0;
      triangulation.fixY = 0;
      triangulation.errorRadius = 99;
      triangulation.solved = false;
    }

    // Trigger celebratory shockwave & spark burst on new lock
    if (triangulation.solved && !triangulation.wasSolved) {
      const c = getAstrolabeCenter();
      triangulation.lockFlash = 1;
      triangulation.shockwaveRadius = 12;
      spawnCableSparks(c.x, c.y, 26, '#a6f4ff');
      spawnCableSparks(c.x, c.y, 14, '#ffe399');
      sfx.victory();
      if (gameState.status === 'playing') {
        gameState.status = 'won';
      }
    }
    triangulation.wasSolved = triangulation.solved;

    if (triangulation.lockFlash > 0) {
      triangulation.lockFlash = Math.max(0, triangulation.lockFlash - 0.022);
      triangulation.shockwaveRadius += 4.2;
    }
  }

  function updatePlayer(dt) {
    // 1. Horizontal input
    const moveDir = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
    if (moveDir !== 0) {
      player.facing = moveDir;
      const accel = player.isGrounded ? player.moveAccel : player.airAccel;
      player.vx += moveDir * accel * dt;
      if (Math.abs(player.vx) > player.maxSpeed) {
        player.vx = Math.sign(player.vx) * player.maxSpeed;
      }
    } else {
      const drag = player.isGrounded ? player.groundFriction : player.airDrag;
      player.vx *= Math.max(0, 1 - drag * dt);
      if (Math.abs(player.vx) < 4) player.vx = 0;
    }

    // 2. Coyote time & jump buffering
    if (player.isGrounded) {
      player.coyoteTimer = player.coyoteTime;
    } else {
      player.coyoteTimer = Math.max(0, player.coyoteTimer - dt);
    }
    if (player.jumpBufferTimer > 0) {
      player.jumpBufferTimer = Math.max(0, player.jumpBufferTimer - dt);
    }

    if (player.jumpBufferTimer > 0 && player.coyoteTimer > 0) {
      player.vy = -player.jumpVelocity;
      player.isGrounded = false;
      player.standingPlatform = null;
      player.coyoteTimer = 0;
      player.jumpBufferTimer = 0;
      player.squashX = 0.78;
      player.squashY = 1.24;
    }

    // 3. Apply gravity & move
    const prevBottom = player.y + player.height * 0.5;
    player.vy = Math.min(player.vy + player.gravity * dt, player.maxFallSpeed);

    player.x += player.vx * dt;
    player.y += player.vy * dt;

    // Keep player inside horizontal viewport bounds
    const halfW = player.width * 0.5;
    if (player.x < halfW) {
      player.x = halfW;
      player.vx = 0;
    } else if (player.x > view.width - halfW) {
      player.x = view.width - halfW;
      player.vx = 0;
    }

    // 4. Platform collision detection (one-way top landing)
    const wasGrounded = player.isGrounded;
    player.isGrounded = false;
    player.standingPlatform = null;

    const newBottom = player.y + player.height * 0.5;
    if (player.vy >= 0) {
      for (let i = 0; i < platforms.length; i++) {
        const plat = platforms[i];
        const rect = getPlatformRect(plat);
        const withinX = player.x + halfW * 0.75 > rect.left && player.x - halfW * 0.75 < rect.right;
        const crossingTop = prevBottom <= rect.top + 12 && newBottom >= rect.top - 2;

        if (withinX && crossingTop) {
          player.y = rect.top - player.height * 0.5;
          if (!wasGrounded && player.vy > 180) {
            player.squashX = 1.22;
            player.squashY = 0.78;
          }
          player.vy = 0;
          player.isGrounded = true;
          player.standingPlatform = plat;
          break;
        }
      }
    }

    // 5. Squash & stretch recovery and run cycle animation
    const relax = 1 - Math.exp(-12 * dt);
    player.squashX += (1 - player.squashX) * relax;
    player.squashY += (1 - player.squashY) * relax;

    if (player.isGrounded && Math.abs(player.vx) > 20) {
      player.runCycle += Math.abs(player.vx) * 0.045 * dt;
    } else {
      player.runCycle = 0;
    }

    // Respawn if player falls off the bottom of the sky
    if (player.y - player.height > view.height + 120) {
      respawnPlayer();
    }
  }

  /**
   * Update simulation state.
   * @param {number} dt - Delta time in seconds.
   */
  function update(dt) {
    elapsedTime += dt;
    camera.scrollX += camera.scrollSpeed * dt;

    // Smooth pointer parallax easing
    const ease = 1 - Math.exp(-4.5 * dt);
    camera.smoothX += (camera.pointerX - camera.smoothX) * ease;
    camera.smoothY += (camera.pointerY - camera.smoothY) * ease;

    // Twinkle stars
    for (let i = 0; i < stars.length; i++) {
      stars[i].twinklePhase += stars[i].twinkleSpeed * dt;
    }

    // Drift sky-whales slowly across the horizon
    for (let i = 0; i < skyWhales.length; i++) {
      const w = skyWhales[i];
      w.x = wrapValue(w.x + w.speed * dt, 1.38);
      if (w.x > 1.2) w.x -= 1.38;
    }

    if (gameState.status === 'playing') {
      updatePlayer(dt);
      updateAstrolabe(dt);
      updateWinch(dt);
      updateWind(dt);
      updateTutorial();

      // Dawn countdown
      gameState.timeRemaining = Math.max(0, gameState.timeRemaining - dt);
      if (gameState.timeRemaining <= 0) {
        gameState.status = 'lost';
      }
    }

    // FPS tracking
    fpsAccumulator += dt;
    fpsFrames += 1;
    if (fpsAccumulator >= 0.5) {
      fps = Math.round(fpsFrames / fpsAccumulator);
      fpsAccumulator = 0;
      fpsFrames = 0;
    }
  }

  /**
   * Render atmospheric twilight sky, horizon glow, and faint sun/moon halo.
   */
  function renderSky() {
    const w = view.width;
    const h = view.height;

    const skyGrad = ctx.createLinearGradient(0, 0, 0, h);
    skyGrad.addColorStop(0.0, '#070b1a');
    skyGrad.addColorStop(0.28, '#101b38');
    skyGrad.addColorStop(0.56, '#21335b');
    skyGrad.addColorStop(0.76, '#584b76');
    skyGrad.addColorStop(0.90, '#c47b78');
    skyGrad.addColorStop(1.0, '#f0b68a');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, w, h);

    // Horizon solar/amber glow offset slightly by pointer parallax
    const sunX = w * 0.64 - camera.smoothX * 14;
    const sunY = h * 0.78 - camera.smoothY * 8;
    const glow = ctx.createRadialGradient(sunX, sunY, 10, sunX, sunY, Math.max(w, h) * 0.55);
    glow.addColorStop(0, 'rgba(255, 224, 178, 0.36)');
    glow.addColorStop(0.35, 'rgba(244, 152, 126, 0.16)');
    glow.addColorStop(1, 'rgba(244, 152, 126, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    // Subtle diagonal atmospheric light rays
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (let i = 0; i < 3; i++) {
      const rx = sunX - 240 + i * 190;
      const rayGrad = ctx.createLinearGradient(rx, 0, rx - 140, h);
      rayGrad.addColorStop(0, 'rgba(255, 214, 170, 0)');
      rayGrad.addColorStop(0.55, 'rgba(255, 214, 170, 0.035)');
      rayGrad.addColorStop(1, 'rgba(255, 214, 170, 0)');
      ctx.fillStyle = rayGrad;
      ctx.beginPath();
      ctx.moveTo(rx - 45, 0);
      ctx.lineTo(rx + 65, 0);
      ctx.lineTo(rx - 120, h);
      ctx.lineTo(rx - 260, h);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  /**
   * Render distant twinkling stars.
   */
  function renderStars() {
    const w = view.width;
    const h = view.height;
    const span = w + 120;

    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      const twinkle = 0.62 + 0.38 * Math.sin(s.twinklePhase);
      const px = wrapValue(s.x * span - camera.scrollX * s.parallax - camera.smoothX * 18 * s.parallax * 10, span) - 60;
      const py = s.y * h - camera.smoothY * 14 * s.parallax * 10;

      ctx.globalAlpha = s.alpha * twinkle;
      ctx.fillStyle = s.tint;
      ctx.beginPath();
      ctx.arc(px, py, s.radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  /**
   * Render a silhouetted sky-whale with undulating tail fluke and bioluminescent dots.
   */
  function renderSkyWhale(whale) {
    const w = view.width;
    const h = view.height;
    const px = whale.x * w - camera.smoothX * 36 * whale.parallax;
    const py = whale.y * h + Math.sin(elapsedTime * whale.bobSpeed + whale.phase) * whale.bobAmp - camera.smoothY * 18 * whale.parallax;
    const s = whale.scale;
    const tailWag = Math.sin(elapsedTime * 1.4 + whale.phase) * 9;

    ctx.save();
    ctx.translate(px, py);
    ctx.scale(s, s);
    ctx.globalAlpha = whale.alpha;

    // Soft atmospheric rim glow behind whale
    const halo = ctx.createRadialGradient(0, 0, 10, 0, 0, 110);
    halo.addColorStop(0, 'rgba(130, 210, 255, 0.14)');
    halo.addColorStop(1, 'rgba(130, 210, 255, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.ellipse(0, 0, 115, 50, 0, 0, Math.PI * 2);
    ctx.fill();

    // Whale body silhouette facing right
    ctx.fillStyle = '#182442';
    ctx.beginPath();
    ctx.moveTo(82, -2);
    ctx.bezierCurveTo(64, -26, 22, -30, -18, -14);
    ctx.bezierCurveTo(-50, -2, -74, 2, -96, -2 + tailWag * 0.65);
    // Upper fluke
    ctx.quadraticCurveTo(-114, -22 + tailWag, -124, -18 + tailWag);
    ctx.quadraticCurveTo(-112, -2 + tailWag * 0.7, -104, 2 + tailWag * 0.65);
    // Lower fluke
    ctx.quadraticCurveTo(-118, 22 + tailWag, -126, 18 + tailWag);
    ctx.quadraticCurveTo(-104, 14 + tailWag * 0.6, -88, 9 + tailWag * 0.45);
    // Belly
    ctx.bezierCurveTo(-52, 22, 10, 30, 56, 18);
    ctx.bezierCurveTo(76, 13, 86, 5, 82, -2);
    ctx.closePath();
    ctx.fill();

    // Long pectoral wing-fin
    ctx.fillStyle = '#131d36';
    ctx.beginPath();
    ctx.moveTo(22, 12);
    ctx.quadraticCurveTo(0, 38, -26, 46 + tailWag * 0.2);
    ctx.quadraticCurveTo(-10, 26, 4, 14);
    ctx.closePath();
    ctx.fill();

    // Faint sunlit dorsal highlight
    ctx.strokeStyle = 'rgba(255, 210, 185, 0.28)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(78, -5);
    ctx.bezierCurveTo(54, -24, 14, -26, -24, -11);
    ctx.stroke();

    // Bioluminescent flank markings
    ctx.fillStyle = 'rgba(130, 232, 255, 0.78)';
    const dots = [
      [48, 4, 2.0],
      [34, 8, 2.2],
      [18, 9, 1.8],
      [2, 7, 1.7],
      [-14, 5, 1.5],
      [-32, 4, 1.3],
    ];
    for (let i = 0; i < dots.length; i++) {
      const [dx, dy, dr] = dots[i];
      const pulse = 0.6 + 0.4 * Math.sin(elapsedTime * 2.2 + i * 0.7 + whale.phase);
      ctx.globalAlpha = whale.alpha * pulse;
      ctx.beginPath();
      ctx.arc(dx, dy, dr, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  /**
   * Render one parallax layer of billowing clouds.
   */
  function renderCloudLayer(layerIndex) {
    const list = cloudLayers[layerIndex];
    const w = view.width;
    const h = view.height;
    const span = w + 520;

    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      const scroll = camera.scrollX * c.parallax + elapsedTime * c.drift;
      const px = wrapValue(c.x * span - scroll - camera.smoothX * 42 * c.parallax, span) - 260;
      const py = c.y * h - camera.smoothY * 20 * c.parallax;

      ctx.save();
      ctx.translate(px, py);
      ctx.scale(c.scale, c.scale);

      // Cloud shadow base
      ctx.fillStyle = c.colorBot;
      for (let p = 0; p < c.puffs.length; p++) {
        const pf = c.puffs[p];
        ctx.beginPath();
        ctx.arc(pf.ox, pf.oy + 8, pf.r * 0.96, 0, Math.PI * 2);
        ctx.fill();
      }

      // Sunlit upper puffs
      ctx.fillStyle = c.colorTop;
      for (let p = 0; p < c.puffs.length; p++) {
        const pf = c.puffs[p];
        ctx.beginPath();
        ctx.arc(pf.ox, pf.oy, pf.r, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }
  }

  /**
   * Render a hanging warm dock lantern with gentle sway and radial glow.
   */
  function renderLantern(x, y, phase) {
    const sway = Math.sin(elapsedTime * 1.9 + phase) * 3;
    const flicker = 0.85 + 0.15 * Math.sin(elapsedTime * 7.5 + phase * 3);

    ctx.save();
    ctx.translate(x, y);

    // Rope
    ctx.strokeStyle = 'rgba(40, 32, 30, 0.9)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(sway, 16);
    ctx.stroke();

    // Warm halo
    const halo = ctx.createRadialGradient(sway, 19, 1, sway, 19, 28 * flicker);
    halo.addColorStop(0, 'rgba(255, 226, 150, 0.65)');
    halo.addColorStop(0.4, 'rgba(255, 168, 86, 0.22)');
    halo.addColorStop(1, 'rgba(255, 140, 60, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(sway, 19, 28 * flicker, 0, Math.PI * 2);
    ctx.fill();

    // Lantern core
    ctx.fillStyle = '#ffe5a3';
    ctx.beginPath();
    ctx.arc(sway, 19, 3.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  /**
   * Render a floating cloud-dock platform with rock/cloud cushion,
   * timber deck, mooring posts, optional crane/tower, and hanging lanterns.
   */
  function renderPlatform(plat) {
    const w = view.width;
    const h = view.height;
    const span = w + 520;
    const px = wrapValue(plat.x * w - camera.scrollX * (plat.depth * 0.22) - camera.smoothX * 48 * plat.depth + 260, span) - 260;
    const bob = Math.sin(elapsedTime * plat.bobSpeed + plat.phase) * plat.bobAmp;
    const py = plat.y * h + bob - camera.smoothY * 22 * plat.depth;
    const hw = plat.w * 0.5;
    const hh = plat.h;

    ctx.save();
    ctx.translate(px, py);

    // 1. Soft billowing cloud cushion tucked beneath the dock
    ctx.fillStyle = 'rgba(215, 208, 228, 0.22)';
    const cushionCount = Math.max(4, Math.floor(plat.w / 46));
    for (let i = 0; i < cushionCount; i++) {
      const t = i / (cushionCount - 1);
      const cx = (t - 0.5) * plat.w * 0.92;
      const cr = 22 + Math.sin(t * Math.PI) * 14;
      ctx.beginPath();
      ctx.arc(cx, hh + 6, cr, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Underside rocky hull keel
    ctx.fillStyle = '#25263a';
    ctx.beginPath();
    ctx.moveTo(-hw + 14, hh * 0.35);
    ctx.lineTo(hw - 14, hh * 0.35);
    ctx.lineTo(hw * 0.62, hh * 1.15);
    ctx.lineTo(hw * 0.14, hh * 1.48);
    ctx.lineTo(-hw * 0.26, hh * 1.32);
    ctx.lineTo(-hw * 0.68, hh * 0.96);
    ctx.closePath();
    ctx.fill();

    // Subtle underside brass/stone strut shading
    ctx.fillStyle = '#1b1d2e';
    ctx.beginPath();
    ctx.moveTo(0, hh * 0.35);
    ctx.lineTo(hw - 14, hh * 0.35);
    ctx.lineTo(hw * 0.62, hh * 1.15);
    ctx.lineTo(hw * 0.14, hh * 1.48);
    ctx.closePath();
    ctx.fill();

    // 3. Optional dock crane / beacon tower / mooring post
    if (plat.hasCrane) {
      ctx.strokeStyle = '#3a2d32';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(-hw * 0.45, 0);
      ctx.lineTo(-hw * 0.45, -72);
      ctx.lineTo(hw * 0.12, -92);
      ctx.stroke();

      // Crane cable
      ctx.strokeStyle = 'rgba(200, 190, 180, 0.55)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(hw * 0.12, -92);
      ctx.lineTo(hw * 0.12, -32);
      ctx.stroke();
    } else if (plat.hasTower) {
      // Dockmaster lighthouse / mooring spire
      ctx.fillStyle = '#332939';
      ctx.fillRect(-16, -68, 32, 68);
      ctx.fillStyle = '#473644';
      ctx.beginPath();
      ctx.moveTo(-24, -68);
      ctx.lineTo(0, -96);
      ctx.lineTo(24, -68);
      ctx.closePath();
      ctx.fill();

      // Warm tower beacon window
      const beacon = 0.78 + 0.22 * Math.sin(elapsedTime * 2.1);
      const bGlow = ctx.createRadialGradient(0, -52, 2, 0, -52, 34 * beacon);
      bGlow.addColorStop(0, 'rgba(255, 226, 152, 0.85)');
      bGlow.addColorStop(1, 'rgba(255, 168, 86, 0)');
      ctx.fillStyle = bGlow;
      ctx.beginPath();
      ctx.arc(0, -52, 34 * beacon, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff0c2';
      ctx.fillRect(-6, -58, 12, 12);
    } else if (plat.hasMooring) {
      ctx.fillStyle = '#3a2d36';
      ctx.fillRect(-hw * 0.35, -34, 8, 34);
      ctx.fillRect(hw * 0.32, -26, 8, 26);
    }

    // 4. Timber deck & sunlit top edge
    ctx.fillStyle = '#4e3531';
    ctx.fillRect(-hw, 0, plat.w, 12);
    ctx.fillStyle = '#6c493f';
    ctx.fillRect(-hw, 0, plat.w, 5);
    ctx.fillStyle = 'rgba(255, 214, 170, 0.35)';
    ctx.fillRect(-hw, 0, plat.w, 1.8);

    // Mooring bollards
    ctx.fillStyle = '#2d232b';
    ctx.fillRect(-hw + 12, -10, 7, 10);
    ctx.fillRect(hw - 19, -10, 7, 10);

    // 5. Hanging lanterns underneath the deck edge
    for (let i = 0; i < plat.lanterns.length; i++) {
      renderLantern(plat.lanterns[i], 12, plat.phase + i * 1.1);
    }

    ctx.restore();
  }

  /**
   * Render drifting luminous atmospheric motes / sky plankton.
   */
  function renderDustMotes() {
    const w = view.width;
    const h = view.height;

    for (let i = 0; i < dustMotes.length; i++) {
      const m = dustMotes[i];
      const px = wrapValue(m.x * w + elapsedTime * m.speedX - camera.scrollX * m.parallax * 0.3 - camera.smoothX * 30 * m.parallax, w);
      const py = wrapValue(m.y * h + elapsedTime * m.speedY - camera.smoothY * 14 * m.parallax, h);
      const pulse = 0.55 + 0.45 * Math.sin(elapsedTime * 1.8 + m.phase);

      ctx.fillStyle = `rgba(255, 232, 186, ${(m.alpha * pulse).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(px, py, m.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /**
   * Render the sky-whale harpooner player character.
   */
  function renderPlayer() {
    const px = player.x;
    const footY = player.y + player.height * 0.5;
    const runSwing = player.isGrounded && Math.abs(player.vx) > 20 ? Math.sin(player.runCycle * Math.PI * 2) : 0;
    const idleBob = player.isGrounded && Math.abs(player.vx) <= 20 ? Math.sin(elapsedTime * 3.2) * 1.4 : 0;

    ctx.save();
    ctx.translate(px, footY);
    ctx.scale(player.facing * player.squashX, player.squashY);

    // Subtle ground contact shadow
    if (player.isGrounded) {
      ctx.fillStyle = 'rgba(10, 12, 24, 0.35)';
      ctx.beginPath();
      ctx.ellipse(0, 0, 13, 3.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Flowing crimson-amber scarf trailing behind
    const scarfWave = Math.sin(elapsedTime * 9) * 3;
    ctx.strokeStyle = '#e06c5c';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-2, -29 + idleBob);
    ctx.quadraticCurveTo(-12 - Math.abs(player.vx) * 0.03, -27 + scarfWave, -20 - Math.abs(player.vx) * 0.04, -22 + scarfWave * 1.3);
    ctx.stroke();

    // Legs
    ctx.strokeStyle = '#20263b';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-3, -14 + idleBob);
    ctx.lineTo(-4 + runSwing * 7, -2);
    ctx.moveTo(3, -14 + idleBob);
    ctx.lineTo(4 - runSwing * 7, -2);
    ctx.stroke();

    // Coat / torso
    ctx.fillStyle = '#2f3d5c';
    ctx.beginPath();
    ctx.roundRect(-9, -31 + idleBob, 18, 19, 5);
    ctx.fill();

    // Brass shoulder clasp & belt
    ctx.fillStyle = '#d9a45c';
    ctx.fillRect(-9, -18 + idleBob, 18, 3);

    // Harpoon strapped diagonally on back
    ctx.strokeStyle = '#8b6d5c';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(-10, -10 + idleBob);
    ctx.lineTo(12, -40 + idleBob);
    ctx.stroke();
    ctx.fillStyle = '#cde8ff';
    ctx.beginPath();
    ctx.moveTo(15, -44 + idleBob);
    ctx.lineTo(8, -40 + idleBob);
    ctx.lineTo(13, -36 + idleBob);
    ctx.closePath();
    ctx.fill();

    // Head
    ctx.fillStyle = '#f2d3be';
    ctx.beginPath();
    ctx.arc(0, -37 + idleBob, 7.5, 0, Math.PI * 2);
    ctx.fill();

    // Aviator hood / goggles
    ctx.fillStyle = '#3a2b34';
    ctx.beginPath();
    ctx.arc(-1, -39 + idleBob, 7.8, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#8ee4ff';
    ctx.beginPath();
    ctx.arc(4, -37 + idleBob, 2.1, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  /**
   * Render the main winch-tether astrolabe mechanism with rotating altitude rings,
   * star markers, central alignment points, and taut tether line to the dock.
   */
  function renderAstrolabe() {
    const c = getAstrolabeCenter();
    const lockGlow = astrolabe.aligned ? 1 : astrolabe.alignScore * 0.55;
    const pulse = 0.85 + 0.15 * Math.sin(astrolabe.pulsePhase);

    // Winch tether cable connecting astrolabe to the main tower dock
    const mainDock = platforms[1];
    if (mainDock) {
      const dockRect = getPlatformRect(mainDock);
      ctx.save();
      ctx.strokeStyle = astrolabe.aligned ? 'rgba(142, 228, 255, 0.58)' : 'rgba(220, 190, 135, 0.30)';
      ctx.lineWidth = astrolabe.aligned ? 2.2 : 1.4;
      ctx.setLineDash(astrolabe.aligned ? [] : [5, 5]);
      ctx.beginPath();
      ctx.moveTo(c.x, c.y + astrolabe.radius * 0.2);
      ctx.quadraticCurveTo(
        (c.x + dockRect.cx) * 0.5 + 22,
        (c.y + dockRect.top) * 0.5 + 24,
        dockRect.cx,
        dockRect.top - 68
      );
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(c.x, c.y);

    // Back celestial aura
    const aura = ctx.createRadialGradient(0, 0, 8, 0, 0, astrolabe.radius + 38);
    aura.addColorStop(0, astrolabe.aligned ? 'rgba(130, 232, 255, 0.28)' : 'rgba(225, 180, 110, 0.14)');
    aura.addColorStop(0.6, 'rgba(30, 50, 90, 0.12)');
    aura.addColorStop(1, 'rgba(20, 30, 60, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, 0, astrolabe.radius + 38, 0, Math.PI * 2);
    ctx.fill();

    // Fixed cardinal alignment reticle & zenith marker
    ctx.strokeStyle = 'rgba(255, 228, 178, 0.26)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, -astrolabe.radius - 16);
    ctx.lineTo(0, astrolabe.radius + 16);
    ctx.moveTo(-astrolabe.radius - 14, 0);
    ctx.lineTo(astrolabe.radius + 14, 0);
    ctx.stroke();

    // Top alignment target chevron
    ctx.fillStyle = astrolabe.aligned ? '#8ee4ff' : '#ffe0a3';
    ctx.beginPath();
    ctx.moveTo(0, -astrolabe.radius - 6);
    ctx.lineTo(-6, -astrolabe.radius - 16);
    ctx.lineTo(6, -astrolabe.radius - 16);
    ctx.closePath();
    ctx.fill();

    // Target star bearing sightlines & rim indicators
    for (let i = 0; i < targetStars.length; i++) {
      const star = targetStars[i];
      const ba = star.bearing - Math.PI * 0.5; // 0 = top zenith
      const bx = Math.cos(ba) * (astrolabe.radius + 20);
      const by = Math.sin(ba) * (astrolabe.radius + 20);

      ctx.save();
      ctx.strokeStyle = star.locked ? 'rgba(156, 240, 255, 0.72)' : 'rgba(255, 224, 160, 0.28)';
      ctx.lineWidth = star.locked ? 1.8 : 1;
      ctx.setLineDash(star.locked ? [] : [4, 4]);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.setLineDash([]);

      // Star bearing diamond marker
      ctx.fillStyle = star.locked ? '#b8fbff' : star.color;
      ctx.beginPath();
      ctx.arc(bx, by, star.locked ? 5 : 3.6, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = '9px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.textAlign = Math.cos(ba) >= 0 ? 'left' : 'right';
      ctx.textBaseline = 'middle';
      const lx = Math.cos(ba) * (astrolabe.radius + 30);
      const ly = Math.sin(ba) * (astrolabe.radius + 30);
      ctx.fillStyle = star.locked ? '#b8fbff' : 'rgba(255, 238, 210, 0.78)';
      ctx.fillText(star.locked ? `${star.name} *` : `${star.name}`, lx, ly);
      ctx.restore();
    }

    // Draw each rotating altitude ring
    for (let i = 0; i < astrolabe.rings.length; i++) {
      const ring = astrolabe.rings[i];
      const diff = Math.abs(normalizeAngle(ring.angle - ring.target));
      const isRingLocked = diff <= astrolabe.lockTolerance;
      const isDragging = astrolabe.dragRingIndex === i;
      const isHovered = astrolabe.hoverRingIndex === i;

      ctx.save();
      ctx.rotate(ring.angle);

      // Ring brass/cyan body
      ctx.strokeStyle = isRingLocked
        ? '#9cf0ff'
        : isDragging
          ? '#ffe5a3'
          : isHovered
            ? '#ffd98a'
            : ring.color;
      ctx.lineWidth = isHovered || isDragging ? ring.thickness + 2 : ring.thickness;
      ctx.globalAlpha = isRingLocked || isDragging || isHovered ? 0.94 : 0.72;
      ctx.beginPath();
      ctx.arc(0, 0, ring.r, 0, Math.PI * 2);
      ctx.stroke();

      // Engraved degree tick marks
      ctx.globalAlpha = 0.75;
      ctx.strokeStyle = 'rgba(20, 22, 36, 0.75)';
      ctx.lineWidth = 1.4;
      const ticks = 12 + i * 0;
      for (let t = 0; t < (i === 0 ? 24 : i === 1 ? 16 : 12); t++) {
        const a = (t / (i === 0 ? 24 : i === 1 ? 16 : 12)) * Math.PI * 2;
        const innerR = ring.r - ring.thickness * 0.45;
        const outerR = ring.r + ring.thickness * 0.45;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * innerR, Math.sin(a) * innerR);
        ctx.lineTo(Math.cos(a) * outerR, Math.sin(a) * outerR);
        ctx.stroke();
      }

      // Star markers mounted on the ring (aligned at top = -Math.PI/2)
      for (let s = 0; s < ring.starAngles.length; s++) {
        const sa = ring.starAngles[s] - Math.PI * 0.5;
        const sx = Math.cos(sa) * ring.r;
        const sy = Math.sin(sa) * ring.r;
        const isPrimary = s === 0;

        if (isPrimary) {
          const sGlow = ctx.createRadialGradient(sx, sy, 1, sx, sy, isRingLocked ? 14 : 9);
          sGlow.addColorStop(0, isRingLocked ? '#c8fbff' : '#fff2c2');
          sGlow.addColorStop(1, 'rgba(130, 232, 255, 0)');
          ctx.fillStyle = sGlow;
          ctx.globalAlpha = 1;
          ctx.beginPath();
          ctx.arc(sx, sy, isRingLocked ? 14 : 9, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.fillStyle = isPrimary ? (isRingLocked ? '#e6ffff' : '#ffe399') : 'rgba(255, 240, 200, 0.75)';
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.arc(sx, sy, isPrimary ? 4.2 : 2.6, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }

    // Triangulation error triangle & celestial fix marker
    if (triangulation.intersections.length >= 2) {
      const pts = triangulation.intersections;
      ctx.save();
      ctx.fillStyle = triangulation.solved
        ? 'rgba(142, 240, 255, 0.22)'
        : 'rgba(255, 200, 120, 0.14)';
      ctx.strokeStyle = triangulation.solved
        ? 'rgba(156, 245, 255, 0.85)'
        : 'rgba(255, 205, 130, 0.55)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x, pts[i].y);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Triangulated fix centroid dot
      ctx.fillStyle = triangulation.solved ? '#e0ffff' : '#ffd28a';
      ctx.beginPath();
      ctx.arc(triangulation.fixX, triangulation.fixY, triangulation.solved ? 4.2 : 2.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // One-shot success shockwave ring on lock
    if (triangulation.lockFlash > 0) {
      ctx.save();
      ctx.strokeStyle = `rgba(166, 244, 255, ${(triangulation.lockFlash * 0.9).toFixed(3)})`;
      ctx.lineWidth = 3.5 * triangulation.lockFlash;
      ctx.beginPath();
      ctx.arc(0, 0, triangulation.shockwaveRadius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Central alignment core
    const coreRadius = 11 + lockGlow * 4 * pulse;
    const coreGlow = ctx.createRadialGradient(0, 0, 2, 0, 0, coreRadius * 2.1);
    coreGlow.addColorStop(0, astrolabe.aligned ? 'rgba(180, 252, 255, 0.95)' : 'rgba(255, 224, 150, 0.7)');
    coreGlow.addColorStop(1, 'rgba(120, 210, 255, 0)');
    ctx.fillStyle = coreGlow;
    ctx.beginPath();
    ctx.arc(0, 0, coreRadius * 2.1, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = astrolabe.aligned ? '#e8ffff' : '#ffe4a8';
    ctx.beginPath();
    ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#33282f';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.stroke();

    // Compact alignment label beneath astrolabe
    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = astrolabe.aligned ? '#a6f4ff' : 'rgba(255, 232, 196, 0.72)';
    const pct = Math.round(astrolabe.alignScore * 100);
    const fixText = !winch.connected
      ? 'WINCH DISCONNECTED — PRESS T'
      : triangulation.solved
        ? 'FIX LOCKED (100%)'
        : `ASTROLABE ${pct}%  ERR:${Math.round(triangulation.errorRadius)}px`;
    ctx.fillText(fixText, 0, astrolabe.radius + 20);

    ctx.restore();
  }

  /**
   * Render the active winch tether cable between the astrolabe and the player,
   * with catenary sag when slack, vibration & red glow at critical tension,
   * and snap spark particles.
   */
  function renderWinchCable() {
    const c = getAstrolabeCenter();
    const px = player.x;
    const py = player.y - 6;

    if (winch.connected) {
      const t = winch.tension;
      const isCritical = t > 0.85;
      const isTaut = t > 0.35;

      // Slack sag decreases as tension rises
      const slackAmt = Math.max(0, winch.length - winch.distance);
      const sag = isTaut ? 0 : Math.min(72, slackAmt * 0.55);
      const jitter = isCritical ? Math.sin(elapsedTime * 55) * 4.5 : 0;

      const midX = (c.x + px) * 0.5 + jitter;
      const midY = (c.y + py) * 0.5 + sag + jitter * 0.5;

      ctx.save();
      if (isCritical) {
        ctx.strokeStyle = 'rgba(255, 100, 88, 0.92)';
        ctx.lineWidth = 3.0;
        ctx.shadowColor = '#ff5245';
        ctx.shadowBlur = 10;
      } else if (isTaut) {
        ctx.strokeStyle = 'rgba(142, 228, 255, 0.88)';
        ctx.lineWidth = 2.4;
      } else {
        ctx.strokeStyle = 'rgba(224, 188, 128, 0.72)';
        ctx.lineWidth = 2.0;
      }

      ctx.beginPath();
      ctx.moveTo(c.x, c.y);
      ctx.quadraticCurveTo(midX, midY, px, py);
      ctx.stroke();

      // Anchor clasp at player end
      ctx.fillStyle = isCritical ? '#ff7c70' : '#ffe399';
      ctx.beginPath();
      ctx.arc(px, py, 3.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Draw snap / tension sparks
    for (let i = 0; i < cableSparks.length; i++) {
      const s = cableSparks[i];
      ctx.globalAlpha = Math.max(0, s.life / s.maxLife);
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Tension meter bar below the astrolabe label
    ctx.save();
    const barW = 112;
    const barH = 6;
    const bx = c.x - barW * 0.5;
    const by = c.y + astrolabe.radius + 36;

    ctx.fillStyle = 'rgba(14, 18, 32, 0.65)';
    ctx.fillRect(bx, by, barW, barH);

    const fillPct = Math.min(1, winch.tension);
    ctx.fillStyle = winch.snapped
      ? '#ff6b61'
      : winch.tension > 0.85
        ? '#ff5f52'
        : winch.tension > 0.4
          ? '#8ee4ff'
          : '#d9b574';
    ctx.fillRect(bx, by, barW * fillPct, barH);

    ctx.strokeStyle = 'rgba(255, 228, 190, 0.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(bx, by, barW, barH);

    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = winch.snapped || winch.tension > 0.85 ? '#ff9d94' : 'rgba(255, 232, 196, 0.72)';
    const lenTxt = winch.connected ? `${Math.round(winch.distance)}/${Math.round(winch.length)}m` : '--';
    ctx.fillText(`WINCH: ${winch.statusLabel}  ${lenTxt}`, c.x, by + 10);
    ctx.restore();
  }

  /**
   * Render top-right puzzle status panel with progress bar, directional ring guides,
   * incorrect alignment warnings, and lock success signal.
   */
  function renderPuzzlePanel() {
    const panelW = 228;
    const panelH = 124;
    const x = view.width - panelW - 14;
    const y = 14;

    ctx.save();
    // Glassy dark slate panel
    ctx.fillStyle = 'rgba(10, 15, 28, 0.72)';
    ctx.strokeStyle = triangulation.solved
      ? 'rgba(156, 245, 255, 0.75)'
      : 'rgba(255, 224, 170, 0.28)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(x, y, panelW, panelH, 8);
    ctx.fill();
    ctx.stroke();

    // Header status pill
    const pct = Math.round(astrolabe.alignScore * 100);
    const stateLabel = triangulation.solved
      ? 'FIX LOCKED'
      : pct >= 75
        ? 'CLOSING IN'
        : pct >= 35
          ? 'CALIBRATING'
          : 'MISALIGNED';
    const stateColor = triangulation.solved
      ? '#9cf5ff'
      : pct >= 75
        ? '#ffe599'
        : pct >= 35
          ? '#ffd28a'
          : '#ff8a7a';

    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = stateColor;
    ctx.fillText(stateLabel, x + 12, y + 10);

    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(255, 240, 215, 0.85)';
    ctx.fillText(`${pct}%`, x + panelW - 12, y + 10);

    // Overall progress bar
    const barW = panelW - 24;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.fillRect(x + 12, y + 28, barW, 5);
    ctx.fillStyle = stateColor;
    ctx.fillRect(x + 12, y + 28, barW * astrolabe.alignScore, 5);

    // Per-star alignment guide rows
    const keysHint = ['Q/E', 'Z/C', 'J/L'];
    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    for (let i = 0; i < targetStars.length; i++) {
      const star = targetStars[i];
      const ry = y + 46 + i * 24;
      const absErr = Math.abs(star.errorDeg);
      const isFar = absErr > 75;

      // Status indicator dot
      ctx.fillStyle = star.locked ? '#9cf5ff' : isFar ? '#ff7d6e' : star.color;
      ctx.beginPath();
      ctx.arc(x + 17, ry + 6, 4, 0, Math.PI * 2);
      ctx.fill();

      // Star name + ring key hint
      ctx.textAlign = 'left';
      ctx.fillStyle = star.locked ? '#c8fbff' : 'rgba(255, 238, 210, 0.86)';
      ctx.fillText(`${star.name} (${keysHint[i]})`, x + 28, ry);

      // Directional guide or LOCKED badge
      ctx.textAlign = 'right';
      if (star.locked) {
        ctx.fillStyle = '#9cf5ff';
        ctx.fillText('LOCKED', x + panelW - 12, ry);
      } else {
        const dir = star.errorDeg > 0 ? '<<' : '>>';
        ctx.fillStyle = isFar ? '#ff8a7a' : 'rgba(255, 224, 150, 0.82)';
        ctx.fillText(`${dir} ${absErr}°`, x + panelW - 12, ry);
      }
    }

    ctx.restore();
  }

  /**
   * Render top-center dawn countdown timer bar.
   */
  function renderDawnTimer() {
    const t = gameState.timeRemaining;
    const ratio = t / gameState.dawnDuration;
    const barW = 210;
    const x = view.width * 0.5 - barW * 0.5;
    const y = 16;
    const isUrgent = t <= 12 && gameState.status === 'playing';
    const isWarn = t <= 25 && gameState.status === 'playing';

    ctx.save();
    ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = gameState.status === 'won'
      ? '#9cf5ff'
      : isUrgent
        ? '#ff7d6e'
        : isWarn
          ? '#ffd28a'
          : 'rgba(255, 238, 210, 0.88)';
    const mins = Math.floor(t / 60);
    const secs = Math.floor(t % 60).toString().padStart(2, '0');
    ctx.fillText(`STAGE ${gameState.stageIndex + 1}/${stages.length}  •  DAWN IN ${mins}:${secs}`, view.width * 0.5, y);

    ctx.fillStyle = 'rgba(10, 14, 26, 0.65)';
    ctx.fillRect(x, y + 18, barW, 5);
    ctx.fillStyle = gameState.status === 'won'
      ? '#9cf5ff'
      : isUrgent
        ? '#ff6b5e'
        : isWarn
          ? '#ffbe6b'
          : '#f0c48a';
    ctx.fillRect(x, y + 18, barW * Math.max(0, ratio), 5);
    ctx.restore();
  }

  /**
   * Render state overlays for Main Menu, Level Selection, Paused, Victory, and Game Over.
   */
  function renderEndOverlay() {
    if (gameState.status === 'playing') return;

    const cx = view.width * 0.5;
    const cy = view.height * 0.46;

    ctx.save();
    ctx.fillStyle = 'rgba(6, 10, 22, 0.58)';
    ctx.fillRect(0, 0, view.width, view.height);

    const cardW = 400;
    const cardH = gameState.status === 'select' ? 200 : 156;
    ctx.fillStyle = 'rgba(12, 18, 34, 0.94)';
    ctx.strokeStyle = gameState.status === 'won'
      ? 'rgba(156, 245, 255, 0.85)'
      : gameState.status === 'lost'
        ? 'rgba(255, 130, 110, 0.85)'
        : 'rgba(255, 224, 170, 0.6)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(cx - cardW * 0.5, cy - cardH * 0.5, cardW, cardH, 12);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (gameState.status === 'menu') {
      ctx.fillStyle = '#ffe5a8';
      ctx.font = '700 28px system-ui, -apple-system, sans-serif';
      ctx.fillText('HARPOON ASTROBLE', cx, cy - 34);
      ctx.fillStyle = 'rgba(255, 238, 215, 0.82)';
      ctx.font = '13px system-ui, -apple-system, sans-serif';
      ctx.fillText('Align the star bearings before dawn breaks', cx, cy + 2);
      ctx.fillStyle = '#9cf5ff';
      ctx.font = '600 13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.fillText('ENTER: Start   |   L: Level Select   |   N: Audio', cx, cy + 40);
    } else if (gameState.status === 'select') {
      ctx.fillStyle = '#ffe5a8';
      ctx.font = '700 20px system-ui, -apple-system, sans-serif';
      ctx.fillText('SELECT LEVEL', cx, cy - 64);
      ctx.font = '13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      for (let i = 0; i < stages.length; i++) {
        ctx.fillStyle = i === 0 ? '#9cf5ff' : 'rgba(255, 238, 215, 0.88)';
        ctx.fillText(`[${i + 1}]  ${stages[i].name}  (${stages[i].dawnDuration}s)`, cx, cy - 22 + i * 28);
      }
      ctx.fillStyle = 'rgba(255, 232, 196, 0.6)';
      ctx.font = '12px system-ui, -apple-system, sans-serif';
      ctx.fillText('Press 1, 2, or 3  |  ESC: Main Menu', cx, cy + 70);
    } else if (gameState.status === 'paused') {
      ctx.fillStyle = '#ffe5a8';
      ctx.font = '700 24px system-ui, -apple-system, sans-serif';
      ctx.fillText('PAUSED', cx, cy - 30);
      ctx.fillStyle = 'rgba(255, 238, 215, 0.86)';
      ctx.font = '13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.fillText('ENTER/P: Resume   |   R: Restart', cx, cy + 12);
      ctx.fillStyle = 'rgba(255, 232, 196, 0.62)';
      ctx.fillText('M: Main Menu', cx, cy + 40);
    } else {
      const won = gameState.status === 'won';
      ctx.fillStyle = won ? '#b8fbff' : '#ff9a8b';
      ctx.font = '700 22px system-ui, -apple-system, sans-serif';
      ctx.fillText(won ? 'CELESTIAL FIX LOCKED' : 'DAWN ARRIVED', cx, cy - 30);

      ctx.fillStyle = 'rgba(255, 238, 215, 0.86)';
      ctx.font = '13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      const sub = won
        ? `Triangulated with ${gameState.timeRemaining.toFixed(1)}s before dawn`
        : `Alignment reached ${Math.round(astrolabe.alignScore * 100)}% before sunrise`;
      ctx.fillText(sub, cx, cy + 6);

      ctx.fillStyle = 'rgba(255, 232, 196, 0.72)';
      ctx.font = '12px system-ui, -apple-system, sans-serif';
      const cta = won && gameState.stageIndex < stages.length - 1
        ? `ENTER: Level ${gameState.stageIndex + 2}   |   R: Restart   |   M: Menu`
        : 'ENTER: Play Again   |   R: Restart   |   M: Menu';
      ctx.fillText(cta, cx, cy + 40);
    }

    ctx.restore();
  }

  function initWindAndTokens() {
    wind.streaks.length = 0;
    for (let i = 0; i < 18; i++) {
      wind.streaks.push({
        x: Math.random(),
        y: rand(0.18, 0.88),
        len: rand(45, 110),
        speed: rand(340, 560),
        alpha: rand(0.12, 0.34),
      });
    }

    puzzleTokens.length = 0;
    for (let i = 0; i < Math.min(3, platforms.length); i++) {
      puzzleTokens.push({
        platIndex: i,
        offsetX: rand(-35, 35),
        vx: 0,
        r: 7,
      });
    }
  }

  function updateWind(dt) {
    wind.timer -= dt;
    if (!wind.active && wind.timer <= 0) {
      wind.active = true;
      wind.direction = Math.random() < 0.5 ? 1 : -1;
      wind.timer = wind.duration;
      sfx.wind();
    } else if (wind.active && wind.timer <= 0) {
      wind.active = false;
      wind.timer = wind.cooldown;
    }

    const targetIntensity = wind.active ? 1 : 0;
    wind.intensity += (targetIntensity - wind.intensity) * Math.min(1, 3.2 * dt);

    // Move wind streaks
    for (let i = 0; i < wind.streaks.length; i++) {
      const s = wind.streaks[i];
      if (wind.intensity > 0.04) {
        s.x = wrapValue(s.x + (wind.direction * s.speed * wind.intensity * dt) / Math.max(1, view.width), 1);
      }
    }

    // Push lightweight puzzle tokens across exposed platforms
    for (let i = 0; i < puzzleTokens.length; i++) {
      const tok = puzzleTokens[i];
      const plat = platforms[tok.platIndex];
      if (!plat) continue;

      const rect = getPlatformRect(plat);
      const tx = rect.cx + tok.offsetX;
      const ty = rect.top - tok.r;

      // Guarded center zone shields tokens from wind
      const guardedHalf = plat.w * 0.24;
      const isGuarded = Math.abs(tok.offsetX) <= guardedHalf;

      if (wind.intensity > 0.05 && !isGuarded) {
        tok.vx += wind.direction * 95 * wind.intensity * dt;
      }

      // Allow player to push/nudge movable tokens
      if (Math.abs(player.y + player.height * 0.5 - rect.top) < 24 && Math.abs(player.x - tx) < tok.r + player.width * 0.55) {
        tok.vx += (player.x < tx ? 1 : -1) * 140 * dt;
      }

      tok.vx *= Math.max(0, 1 - 3.6 * dt);
      tok.offsetX += tok.vx * dt;

      // Ledge collision detection & automatic recovery if pushed past edge
      const limit = plat.w * 0.5 - tok.r - 4;
      if (Math.abs(tok.offsetX) > limit) {
        // Recover token softly back onto guarded center zone
        spawnCableSparks(tx, ty, 6, '#ffe5a3');
        tok.offsetX = 0;
        tok.vx = 0;
      }
    }

    // Subtle wind nudge on airborne player during gusts
    if (wind.intensity > 0.1 && !player.isGrounded) {
      player.vx += wind.direction * 110 * wind.intensity * dt;
    }
  }

  function renderWindAndTokens() {
    // Wind gust streak effects
    if (wind.intensity > 0.05) {
      ctx.save();
      ctx.strokeStyle = 'rgba(220, 240, 255, 0.55)';
      ctx.lineWidth = 1.4;
      for (let i = 0; i < wind.streaks.length; i++) {
        const s = wind.streaks[i];
        const sx = s.x * view.width;
        const sy = s.y * view.height;
        ctx.globalAlpha = s.alpha * wind.intensity;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx - wind.direction * s.len * wind.intensity, sy);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Lightweight puzzle tokens on platforms
    for (let i = 0; i < puzzleTokens.length; i++) {
      const tok = puzzleTokens[i];
      const plat = platforms[tok.platIndex];
      if (!plat) continue;
      const rect = getPlatformRect(plat);
      const tx = rect.cx + tok.offsetX;
      const ty = rect.top - tok.r;

      ctx.save();
      const glow = ctx.createRadialGradient(tx, ty, 1, tx, ty, tok.r * 2.2);
      glow.addColorStop(0, 'rgba(255, 224, 150, 0.7)');
      glow.addColorStop(1, 'rgba(255, 190, 90, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(tx, ty, tok.r * 2.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffe5a3';
      ctx.strokeStyle = '#6c493f';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(tx, ty, tok.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  function updateTutorial() {
    if (!tutorial.visible || gameState.status !== 'playing') return;
    if (tutorial.step === 0 && tutorial.moved && tutorial.jumped) {
      tutorial.step = 1;
    } else if (tutorial.step === 1 && tutorial.usedWinch) {
      tutorial.step = 2;
    } else if (tutorial.step === 2 && tutorial.rotatedRing) {
      tutorial.step = 3;
    } else if (tutorial.step === 3 && targetStars.some((s) => s.locked)) {
      tutorial.step = 4;
    }
  }

  /**
   * Render progressive interactive tutorial card at bottom-center.
   */
  function renderStarterGuide() {
    if (!tutorial.visible || gameState.status !== 'playing') return;

    const current = tutorial.steps[tutorial.step];
    const guideW = 470;
    const guideH = 56;
    const x = view.width * 0.5 - guideW * 0.5;
    const y = view.height - guideH - 14;

    ctx.save();
    ctx.fillStyle = 'rgba(10, 15, 28, 0.78)';
    ctx.strokeStyle = 'rgba(156, 240, 255, 0.42)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(x, y, guideW, guideH, 9);
    ctx.fill();
    ctx.stroke();

    // Header badge + step dots
    ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#9cf0ff';
    ctx.fillText(`TUTORIAL ${tutorial.step + 1}/${tutorial.steps.length}  •  ${current.title}`, x + 14, y + 10);

    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(255, 232, 196, 0.5)';
    ctx.fillText('Hide: H', x + guideW - 14, y + 10);

    // Step instruction text
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255, 242, 224, 0.9)';
    ctx.font = '12px system-ui, -apple-system, sans-serif';
    ctx.fillText(current.text, x + 14, y + 29);

    ctx.restore();
  }

  /**
   * Render compact top-left HUD card with objective, winch status, and controls.
   */
  function renderHUD() {
    const st = stages[gameState.stageIndex];
    const x = 14;
    const y = 14;
    const w = 286;
    const h = 92;

    ctx.save();
    ctx.fillStyle = 'rgba(10, 15, 28, 0.68)';
    ctx.strokeStyle = 'rgba(255, 224, 170, 0.24)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 8);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    ctx.fillStyle = '#ffe5a8';
    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillText(`OBJECTIVE: ${st.name.toUpperCase()}`, x + 12, y + 10);

    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillStyle = winch.snapped || winch.tension > 0.85 ? '#ff9d94' : '#a6e9ff';
    const lenTxt = winch.connected ? `${Math.round(winch.distance)}/${Math.round(winch.length)}m` : '--';
    ctx.fillText(`WINCH: ${winch.statusLabel} (${lenTxt})`, x + 12, y + 29);

    ctx.fillStyle = 'rgba(255, 235, 210, 0.68)';
    ctx.fillText(`FPS: ${fps}  |  ${player.isGrounded ? 'GROUNDED' : 'AIRBORNE'}`, x + 12, y + 48);

    ctx.fillStyle = 'rgba(255, 235, 210, 0.5)';
    const hint = gameState.stageIndex > 0
      ? 'A/D Move • Tab Switch Node • H Tutorial'
      : 'A/D Move • W/Space Jump • H Tutorial';
    ctx.fillText(hint, x + 12, y + 67);
    ctx.restore();

    renderDawnTimer();
    renderPuzzlePanel();
    renderStarterGuide();
    renderEndOverlay();
  }

  /**
   * Main layered render entry point (back-to-front painter's order).
   */
  function render() {
    ctx.clearRect(0, 0, view.width, view.height);

    renderSky();
    renderStars();
    renderSkyWhale(skyWhales[1]); // farthest whale
    renderCloudLayer(0);          // distant cloud banks
    renderSkyWhale(skyWhales[0]); // mid-ground whale
    renderCloudLayer(1);          // mid-ground sunlit clouds
    renderAstrolabe();            // winch-tether astrolabe mechanism

    // Floating cloud-dock platforms sorted roughly back-to-front
    for (let i = 0; i < platforms.length; i++) {
      renderPlatform(platforms[i]);
    }

    renderWinchCable();
    renderWindAndTokens();
    renderPlayer();
    renderDustMotes();
    renderCloudLayer(2);          // soft foreground mist wisps
    renderHUD();
  }

  /**
   * Core game loop powered by requestAnimationFrame.
   */
  function gameLoop(timestamp) {
    if (lastTimestamp === 0) {
      lastTimestamp = timestamp;
    }

    const rawDt = (timestamp - lastTimestamp) / 1000;
    const dt = Math.min(Math.max(rawDt, 0), MAX_DELTA_TIME);
    lastTimestamp = timestamp;

    update(dt);
    render();

    window.requestAnimationFrame(gameLoop);
  }

  function init() {
    initEnvironment();
    resizeCanvas();
    respawnPlayer();
    window.addEventListener('resize', resizeCanvas);
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('wheel', handleWheel, { passive: true });
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.requestAnimationFrame(gameLoop);
  }

  init();
})();
