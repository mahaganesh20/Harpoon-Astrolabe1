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

  // Camera / parallax state (auto-drifts gently + responds to pointer)
  const camera = {
    scrollX: 0,
    scrollSpeed: 18, // gentle ambient wind drift (px/s)
    pointerX: 0,     // normalized -1..1
    pointerY: 0,     // normalized -1..1
    smoothX: 0,
    smoothY: 0,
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

    // 4. Floating cloud-dock platforms (relative coordinates wrapped smoothly)
    platforms.length = 0;
    const dockSpecs = [
      { x: 0.18, y: 0.62, w: 190, h: 34, depth: 0.38, bobAmp: 5, bobSpeed: 0.9, hasCrane: true, lanterns: [-72, 0, 72] },
      { x: 0.52, y: 0.55, w: 280, h: 42, depth: 0.48, bobAmp: 6, bobSpeed: 0.72, hasTower: true, lanterns: [-112, -38, 38, 112] },
      { x: 0.84, y: 0.66, w: 170, h: 32, depth: 0.42, bobAmp: 4.5, bobSpeed: 1.05, hasMooring: true, lanterns: [-60, 60] },
      { x: 0.36, y: 0.79, w: 230, h: 36, depth: 0.72, bobAmp: 3.5, bobSpeed: 0.85, hasMooring: true, lanterns: [-88, 0, 88] },
    ];
    dockSpecs.forEach((spec, i) => {
      platforms.push({
        ...spec,
        phase: i * 1.65,
      });
    });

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

  function handlePointerMove(e) {
    if (view.width === 0 || view.height === 0) return;
    camera.pointerX = (e.clientX / view.width - 0.5) * 2;
    camera.pointerY = (e.clientY / view.height - 0.5) * 2;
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
      w.x = wrapValue(w.x + w.speed * dt, 1.38) ;
      if (w.x > 1.2) w.x -= 1.38;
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
   * Render subtle title badge and compact engine HUD.
   */
  function renderHUD() {
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    ctx.fillStyle = 'rgba(255, 235, 210, 0.72)';
    ctx.font = '12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillText(`FPS: ${fps}  |  ${view.width}x${view.height} @${view.dpr}x  |  ${elapsedTime.toFixed(1)}s`, 14, 14);
    ctx.restore();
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

    // Floating cloud-dock platforms sorted roughly back-to-front
    for (let i = 0; i < platforms.length; i++) {
      renderPlatform(platforms[i]);
    }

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
    window.addEventListener('resize', resizeCanvas);
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.requestAnimationFrame(gameLoop);
  }

  init();
})();
