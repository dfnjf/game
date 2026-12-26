/* =========================================================================
 * 荒核 RUSTCORE：零号禁区（独立游戏版）— 完整引擎与客户端状态机
 * 模式：无尽突围 (endless) / 撤离行动 (extract)
 * 纯 Canvas 2D + WebAudio 合成音效，零外部依赖
 * ========================================================================= */
(function () {
  'use strict';

  const D = window.RC_DATA;
  const { OPERATORS, WEAPONS, UPGRADES, EVOLVES, ICONS } = D;
  const WORLD_W = 2600, WORLD_H = 2000;

  const $ = (id) => document.getElementById(id);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const fmtNum = (n) => Math.round(n).toLocaleString('en-US');
  const fmtTime = (s) => {
    const t = Math.max(0, Math.floor(s));
    return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  };

  // DOM 引用
  const viewport = $('viewport'), canvas = $('game-canvas'), ctx = canvas.getContext('2d');
  const miniCanvas = $('minimap'), mctx = miniCanvas.getContext('2d');
  const hudLayer = $('hud-layer');
  const screens = { menu: $('screen-menu'), pause: $('screen-pause'), levelup: $('screen-levelup'), shop: $('screen-shop'), end: $('screen-end') };
  const helpModal = $('modal-help');

  // 持久化：偏好与生涯战绩
  function loadJSON(key, fallback) {
    try { return Object.assign({}, fallback, JSON.parse(localStorage.getItem(key) || '{}')); }
    catch (e) { return Object.assign({}, fallback); }
  }
  function saveJSON(key, obj) {
    try { localStorage.setItem(key, JSON.stringify(obj)); } catch (e) { }
  }

  const prefs = loadJSON(D.LS_PREFS, { mode: 'endless', opIdx: 0, wepIdx: 0, diff: 'normal' });
  if (!OPERATORS[prefs.opIdx]) prefs.opIdx = 0;
  if (!WEAPONS[prefs.wepIdx]) prefs.wepIdx = 0;
  const career = loadJSON(D.LS_CAREER, {
    runs: 0, wins: 0, totalKills: 0, bestEndlessTime: 0, bestEndlessKills: 0, bestExtractTime: 0
  });
  const savePrefs = () => saveJSON(D.LS_PREFS, prefs);
  const saveCareer = () => saveJSON(D.LS_CAREER, career);

  let state = 'menu'; // menu | playing | levelup | paused | ended
  let W = 1280, H = 720, dpr = 1;
  let isTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
  let muted = false;

  // 世界数据
  let groundCanvas = null, obstacles = [];
  let player = null, weapon = null, opCfg = null, mode = 'endless', diff = 'normal';
  let enemies = [], bullets = [], gems = [], particles = [], arcs = [], afterimages = [];
  let cam = { x: WORLD_W / 2, y: WORLD_H / 2 };
  let mouse = { x: 640, y: 360, down: false, inside: false };
  const keys = {};
  let joy = { x: 0, y: 0, active: false };
  let elapsed = 0, spawnTimer = 1, wave = 1, waveAnnounced = 1, lastBossAt = -999, bossCount = 0;
  let shake = 0, hitFlash = 0, banner = null, pendingLv = 0, uidSeq = 1, hudTimer = 0;
  let extractData = null;
  let strikeZones = [], supplyCrates = [], firePools = [];
  let activeEvent = null, eventBag = [], naturalCrateTimer = 70, lastStrikeSfx = 0;
  let menuTime = 0, menuDust = [];

  /* ================= 音效合成器 ================= */
  let ac = null, master = null, lastShootSfx = 0, noiseBuf = null;
  function ensureAudio() {
    if (muted) return;
    try {
      if (!ac) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        ac = new AC();
        master = ac.createGain();
        master.gain.value = 0.45;
        master.connect(ac.destination);
        const len = Math.floor(ac.sampleRate * 1.2);
        noiseBuf = ac.createBuffer(1, len, ac.sampleRate);
        const d = noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      }
      if (ac.state === 'suspended') ac.resume();
    } catch (e) { }
  }
  function tone(type, f0, f1, dur, vol, delay = 0) {
    if (!ac || muted) return;
    const t = ac.currentTime + delay;
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(master);
    o.start(t); o.stop(t + dur + 0.02);
  }
  function noiseBurst(dur, freq, q, vol, filterType = 'bandpass', delay = 0) {
    if (!ac || muted || !noiseBuf) return;
    const t = ac.currentTime + delay;
    const src = ac.createBufferSource(); src.buffer = noiseBuf;
    const f = ac.createBiquadFilter(); f.type = filterType; f.frequency.value = freq; f.Q.value = q;
    const g = ac.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f); f.connect(g); g.connect(master);
    src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.02);
  }
  function sfx(name) {
    if (muted) return;
    const now = performance.now();
    switch (name) {
      case 'shoot':
        if (now - lastShootSfx < 68) return;
        lastShootSfx = now;
        if (weapon && weapon.id === 'rail') { noiseBurst(0.14, 950, 1, 0.26); tone('sawtooth', 640, 110, 0.16, 0.16); }
        else if (weapon && weapon.id === 'shotgun') { noiseBurst(0.13, 620, 0.8, 0.34, 'lowpass'); tone('square', 140, 45, 0.1, 0.16); }
        else if (weapon && weapon.id === 'arc') { tone('sawtooth', 980, 380, 0.07, 0.06); }
        else { noiseBurst(0.055, 1500, 1.2, 0.15); tone('square', 190, 65, 0.055, 0.07); }
        break;
      case 'drone': tone('triangle', 920, 420, 0.05, 0.022); break;
      case 'boom': noiseBurst(0.55, 320, 0.7, 0.5, 'lowpass'); tone('sine', 110, 28, 0.5, 0.5); break;
      case 'emp':
        noiseBurst(0.7, 900, 0.6, 0.35, 'lowpass'); tone('sawtooth', 640, 60, 0.55, 0.18); tone('sine', 90, 30, 0.7, 0.35);
        break;
      case 'pickup': tone('sine', 660, 1060, 0.07, 0.045); break;
      case 'hp': tone('sine', 440, 880, 0.16, 0.09); break;
      case 'level':
        tone('triangle', 440, 440, 0.12, 0.13, 0); tone('triangle', 554, 554, 0.12, 0.13, 0.09); tone('triangle', 659, 659, 0.22, 0.14, 0.18);
        break;
      case 'beacon':
        tone('sine', 330, 330, 0.2, 0.16, 0); tone('sine', 440, 440, 0.2, 0.16, 0.14); tone('sine', 660, 660, 0.35, 0.18, 0.28);
        break;
      case 'win':
        [523, 659, 784, 1046].forEach((f, i) => tone('triangle', f, f, 0.35, 0.16, i * 0.14));
        break;
      case 'hurt': tone('sawtooth', 160, 55, 0.16, 0.16); break;
      case 'dash': noiseBurst(0.18, 1100, 0.8, 0.22, 'highpass'); break;
      case 'alarm':
        tone('sawtooth', 300, 460, 0.28, 0.12, 0); tone('sawtooth', 300, 460, 0.28, 0.12, 0.34);
        break;
      case 'reload': tone('square', 320, 240, 0.04, 0.06, 0); tone('square', 460, 520, 0.05, 0.06, 0.18); break;
      case 'click': tone('triangle', 620, 780, 0.05, 0.06); break;
    }
  }

  /* ================= 尺寸 ================= */
  function resize() {
    const r = viewport.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = Math.max(300, r.width); H = Math.max(220, r.height);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
  }
  if (window.ResizeObserver) new ResizeObserver(resize).observe(viewport);
  window.addEventListener('resize', resize);
  resize();

  /* ================= 地图 ================= */
  function rndSeed(seed) {
    let s = seed >>> 0;
    return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }

  function buildMap() {
    const rand = rndSeed(((Date.now() % 999983) | 1) ^ 0x5f3759df);
    obstacles = [];
    let tries = 0;
    while (obstacles.length < 23 && tries < 600) {
      tries++;
      const w = 80 + rand() * 130, h = 64 + rand() * 110;
      const x = 120 + rand() * (WORLD_W - 240 - w), y = 120 + rand() * (WORLD_H - 240 - h);
      if (Math.hypot(x + w / 2 - WORLD_W / 2, y + h / 2 - WORLD_H / 2) < 260) continue;
      let overlap = false;
      for (const o of obstacles) {
        if (x < o.x + o.w + 95 && x + w + 95 > o.x && y < o.y + o.h + 95 && y + h + 95 > o.y) { overlap = true; break; }
      }
      if (overlap) continue;
      obstacles.push({ x, y, w, h, kind: rand() < 0.55 ? 'concrete' : 'wreck' });
    }

    groundCanvas = document.createElement('canvas');
    groundCanvas.width = WORLD_W; groundCanvas.height = WORLD_H;
    const g = groundCanvas.getContext('2d');
    g.fillStyle = '#282b23'; g.fillRect(0, 0, WORLD_W, WORLD_H);

    for (let i = 0; i < 70; i++) {
      const x = rand() * WORLD_W, y = rand() * WORLD_H, r = 90 + rand() * 260;
      const grd = g.createRadialGradient(x, y, 0, x, y, r);
      grd.addColorStop(0, rand() > 0.5 ? 'rgba(98,58,30,0.24)' : 'rgba(14,16,14,0.3)');
      grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let i = 0; i < 15000; i++) {
      g.fillStyle = rand() > 0.5 ? 'rgba(255,230,190,0.04)' : 'rgba(0,0,0,0.1)';
      g.fillRect(rand() * WORLD_W, rand() * WORLD_H, 2 + rand() * 3, 2 + rand() * 3);
    }

    // 十字废弃公路
    g.fillStyle = '#2e3132'; g.fillRect(0, 925, WORLD_W, 150); g.fillRect(1230, 0, 140, WORLD_H);
    g.strokeStyle = 'rgba(222,196,110,0.34)'; g.lineWidth = 4; g.setLineDash([36, 30]);
    g.beginPath(); g.moveTo(0, 1000); g.lineTo(WORLD_W, 1000); g.stroke();
    g.beginPath(); g.moveTo(1300, 0); g.lineTo(1300, WORLD_H); g.stroke(); g.setLineDash([]);

    g.save();
    g.font = '900 64px Consolas, monospace'; g.fillStyle = 'rgba(235,225,200,0.065)';
    g.fillText('SECTOR-07 // QUARANTINE ZONE', 420, 620);
    g.fillText('EXTRACTION ZONE', 1780, 1540);
    g.restore();

    // 出生点涂装
    const px = WORLD_W / 2, py = WORLD_H / 2;
    g.save(); g.translate(px, py);
    g.strokeStyle = 'rgba(245,184,30,0.38)'; g.lineWidth = 8; g.setLineDash([28, 18]);
    g.beginPath(); g.arc(0, 0, 105, 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
    g.strokeStyle = 'rgba(245,184,30,0.35)'; g.lineWidth = 2; g.beginPath(); g.arc(0, 0, 82, 0, Math.PI * 2); g.stroke();
    g.fillStyle = 'rgba(245,184,30,0.45)'; g.font = 'bold 18px Consolas, monospace'; g.textAlign = 'center';
    g.fillText('LZ-07 DROP ZONE', 0, -122); g.restore();

    // 辐射坑与静态残骸
    for (let i = 0; i < 7; i++) {
      const x = 200 + rand() * (WORLD_W - 400), y = 200 + rand() * (WORLD_H - 400);
      if (Math.hypot(x - px, y - py) < 330) continue;
      const grd = g.createRadialGradient(x, y, 4, x, y, 70);
      grd.addColorStop(0, 'rgba(120,210,50,0.26)'); grd.addColorStop(1, 'rgba(20,30,10,0.4)');
      g.fillStyle = grd; g.beginPath(); g.arc(x, y, 70, 0, Math.PI * 2); g.fill();
    }
    for (let i = 0; i < 28; i++) {
      g.save(); g.translate(rand() * WORLD_W, rand() * WORLD_H); g.rotate(rand() * Math.PI * 2);
      g.fillStyle = '#2e2d28'; g.fillRect(-26, -13, 52, 26);
      g.fillStyle = '#1c1b19'; g.fillRect(-10, -11, 20, 22);
      g.restore();
    }

    // 掩体块
    for (const o of obstacles) {
      g.fillStyle = 'rgba(0,0,0,0.42)'; g.fillRect(o.x + 10, o.y + 14, o.w, o.h);
      if (o.kind === 'concrete') {
        g.fillStyle = '#3f4243'; g.fillRect(o.x, o.y, o.w, o.h);
        g.fillStyle = '#535759'; g.fillRect(o.x, o.y, o.w, 12);
        g.strokeStyle = '#1b1d1e'; g.lineWidth = 3; g.strokeRect(o.x, o.y, o.w, o.h);
        g.fillStyle = 'rgba(245,184,30,0.6)';
        for (let sx = o.x + 6; sx < o.x + o.w - 14; sx += 22) g.fillRect(sx, o.y + o.h - 9, 11, 5);
      } else {
        g.fillStyle = '#4e3123'; g.fillRect(o.x, o.y, o.w, o.h);
        g.fillStyle = '#633f2c'; g.fillRect(o.x, o.y, o.w, 14);
        g.strokeStyle = '#231710'; g.lineWidth = 3; g.strokeRect(o.x, o.y, o.w, o.h);
      }
    }
    g.strokeStyle = 'rgba(255,90,31,0.5)'; g.lineWidth = 16; g.strokeRect(8, 8, WORLD_W - 16, WORLD_H - 16);
    g.strokeStyle = '#ff5a1f'; g.lineWidth = 3; g.strokeRect(16, 16, WORLD_W - 32, WORLD_H - 32);
  }

  function circleRectResolve(e) {
    for (const o of obstacles) {
      if (e.x + e.r + 40 < o.x || e.x - e.r - 40 > o.x + o.w || e.y + e.r + 40 < o.y || e.y - e.r - 40 > o.y + o.h) continue;
      const cx = Math.max(o.x, Math.min(e.x, o.x + o.w));
      const cy = Math.max(o.y, Math.min(e.y, o.y + o.h));
      let dx = e.x - cx, dy = e.y - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 < e.r * e.r) {
        const d = Math.sqrt(d2);
        if (d < 0.001) {
          const l = e.x - o.x, r = o.x + o.w - e.x, t = e.y - o.y, b = o.y + o.h - e.y;
          const m = Math.min(l, r, t, b);
          if (m === l) e.x = o.x - e.r; else if (m === r) e.x = o.x + o.w + e.r;
          else if (m === t) e.y = o.y - e.r; else e.y = o.y + o.h + e.r;
        } else {
          e.x += (dx / d) * (e.r - d); e.y += (dy / d) * (e.r - d);
        }
      }
    }
    e.x = Math.max(e.r + 20, Math.min(WORLD_W - e.r - 20, e.x));
    e.y = Math.max(e.r + 20, Math.min(WORLD_H - e.r - 20, e.y));
  }

  function pointInObstacle(x, y) {
    for (const o of obstacles) if (x >= o.x && x <= o.x + o.w && y >= o.y && y <= o.y + o.h) return true;
    return false;
  }

  function findFreeSpot(angle, distFrom, dist) {
    for (let r = dist; r > 260; r -= 50) {
      for (let off = -0.6; off <= 0.6; off += 0.15) {
        const x = clamp(distFrom.x + Math.cos(angle + off) * r, 90, WORLD_W - 90);
        const y = clamp(distFrom.y + Math.sin(angle + off) * r, 90, WORLD_H - 90);
        if (!pointInObstacle(x, y)) return { x, y };
      }
    }
    return { x: clamp(distFrom.x + Math.cos(angle) * 320, 100, WORLD_W - 100), y: clamp(distFrom.y + Math.sin(angle) * 320, 100, WORLD_H - 100) };
  }

  /* ================= 数值派生 ================= */
  function stats() {
    const m = player.mods, w = weapon, p = player;
    const rally = p.rallyBuff > 0 ? 1.35 : 1;
    const evo = p.evolved;
    const ultMul = p.ultActive > 0 ? 1 : 0;
    let count = w.count + m.multishot;
    if (evo && w.id === 'rifle') count += 4;
    if (evo && w.id === 'shotgun') count += 4;
    let pierce = w.pierce + m.pierce;
    if (evo && w.id === 'rail') pierce += 60;
    return {
      dmg: w.dmg * (1 - Math.min(m.multishot * 0.06, 0.25)) * rally * (1 + p.overclockLv * 0.12) * (1 + ultMul * 0.25),
      interval: (w.interval / (1 + m.firerate * 0.2)) / (1 + ultMul * 0.35),
      count,
      fan: w.count > 1 ? w.fan + m.multishot * 0.05 + (evo && w.id === 'shotgun' ? 0.22 : 0) : (m.multishot * 0.11) + (evo && w.id === 'rifle' ? 0.42 : 0),
      pierce,
      speed: 255 * opCfg.speedMul * (1 + m.speed * 0.11) * (1 + ultMul * 0.15),
      dashMax: Math.max(0.85, 2.1 * opCfg.dashCdMul * (1 - m.speed * 0.13)),
      nadeMax: Math.max(4, 11 * (1 - m.emp * 0.18)),
      nadeDmg: 140 * (1 + m.emp * 0.28) * (p.rallyBuff > 0 ? 1.35 : 1),
      nadeR: 255 * (1 + m.emp * 0.2),
      magnetR: 95 * (1 + m.magnet * 0.5),
      maxAmmo: Math.round(w.mag * (1 + m.mag * 0.35)),
      reloadMax: p.ultActive > 0 ? 0.22 : Math.max(0.5, w.reload * (1 - m.mag * 0.14))
    };
  }

  function resetPlayer() {
    opCfg = OPERATORS[prefs.opIdx];
    weapon = WEAPONS[prefs.wepIdx];
    const maxHp = Math.round(100 * opCfg.hpMul);
    const maxSh = 30 + opCfg.shBonus;
    player = {
      x: WORLD_W / 2, y: WORLD_H / 2, r: 15, angle: -Math.PI / 2,
      hp: maxHp, maxHp, sh: maxSh, maxSh, shTimer: 0,
      fireCd: 0, ammo: weapon.mag, reload: 0,
      dashT: 0, dashCd: 0, dashDx: 1, dashDy: 0, nadeCd: 0, invuln: 0,
      xp: 0, xpNext: 10, lv: 1, kills: 0, scrap: 0, dmgDealt: 0,
      regen: opCfg.regen, rallyBuff: 0, droneAngle: 0, droneFire: 0, dashHitSet: new Set(),
      ult: 0, ultActive: 0, evolved: false, overclockLv: 0, thorCd: 0,
      shopBought: { oc: 0, mod: 0, heal: 0, drop: 0 },
      mods: { multishot: 0, pierce: 0, firerate: 0, explosive: 0, chain: 0, speed: 0, hp: 0, magnet: 0, drone: 0, emp: 0, regen: 0, mag: 0 }
    };
    player.ammo = stats().maxAmmo;
  }

  function setupExtract() {
    if (mode !== 'extract') { extractData = null; return; }
    const center = { x: WORLD_W / 2, y: WORLD_H / 2 };
    const baseAngles = [-1.62, 0.45, 2.65];
    const beacons = baseAngles.map((a, i) => {
      const ang = a + (Math.random() - 0.5) * 0.35;
      const pos = findFreeSpot(ang, center, 640 + i * 90 + Math.random() * 140);
      return { id: i + 1, x: pos.x, y: pos.y, progress: 0, taken: false };
    });
    extractData = { beacons, takenCount: 0, phase: 'beacons', zone: null };
  }

  /* ================= 特效辅助 ================= */
  function spawnParticles(x, y, n, color, speed = 180, life = 0.4, size = 3) {
    if (particles.length > 450) return;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = Math.random() * speed;
      particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: life * (0.6 + Math.random() * 0.7), max: life, color, size: size * (0.6 + Math.random() * 0.8), type: 'spark' });
    }
  }
  function spawnRing(x, y, color, maxR = 90, life = 0.35) {
    particles.push({ x, y, life, max: life, color, size: maxR, type: 'ring' });
  }
  function dmgText(x, y, text, color, big) {
    if (particles.length > 450) return;
    particles.push({ x: x + (Math.random() - 0.5) * 14, y: y - 12, vx: (Math.random() - 0.5) * 30, vy: -70, life: 0.55, max: 0.55, text: String(text), color, size: big ? 19 : 13.5, type: 'text' });
  }
  function announce(text, sub, color) {
    banner = { text, sub: sub || '', color: color || '#f5b81e', t: 3.2, max: 3.2 };
  }

  function hurtPlayer(dmg) {
    const p = player;
    if (p.invuln > 0 || p.dashT > 0 || state !== 'playing') return;
    dmg *= (1 - opCfg.armor);
    p.invuln = 0.48; p.shTimer = 4;
    shake = Math.max(shake, 8); hitFlash = 0.45;
    sfx('hurt');
    if (p.sh > 0) { const ab = Math.min(p.sh, dmg); p.sh -= ab; dmg -= ab; }
    if (dmg > 0) p.hp -= dmg;
    spawnParticles(p.x, p.y, 12, '#ff3b3b', 220, 0.35);
    if (p.hp <= 0) { p.hp = 0; endRun(false); }
  }

  function damageEnemy(e, amount, kx = 0, ky = 0, isCrit = false, silent = false) {
    if (e.hp <= 0 || e.dead) return;
    e.hp -= amount; e.flash = 0.09;
    player.dmgDealt += amount;
    e.x += kx; e.y += ky;
    if (!silent) dmgText(e.x, e.y - e.r, Math.round(amount), isCrit ? '#ffb21e' : '#f2ede2', isCrit);
    if (e.hp <= 0) killEnemy(e);
  }

  function gainUlt(n) {
    if (!player || player.ultActive > 0) return;
    player.ult = clamp(player.ult + n, 0, 100);
  }

  // 通用爆炸：对敌伤害、对玩家伤害（可分离），支持引力牵引
  function explodeAt(x, y, r, dmgEnemy, dmgPlayer, color, pull = 0) {
    spawnRing(x, y, color, r * 1.25, 0.42);
    spawnRing(x, y, '#ffffff', r * 0.7, 0.26);
    spawnParticles(x, y, 26, color, 320, 0.5, 4);
    const pd = Math.hypot(player.x - x, player.y - y);
    if (pd < 680) shake = Math.max(shake, Math.max(5, 14 * (1 - pd / 680)));
    const now = performance.now();
    if (pd < 520 && now - lastStrikeSfx > 140) { lastStrikeSfx = now; sfx('boom'); }
    for (const o of enemies) {
      if (o.dead) continue;
      const ox = o.x - x, oy = o.y - y, d = Math.hypot(ox, oy) || 1;
      if (d < r + o.r) {
        const fall = 1 - Math.min(0.5, (d / (r + o.r)) * 0.35);
        damageEnemy(o, dmgEnemy * fall, (ox / d) * (pull ? -pull : 26), (oy / d) * (pull ? -pull : 26), false, true);
        if (pull) { o.x -= (ox / d) * pull; o.y -= (oy / d) * pull; }
      }
    }
    if (dmgPlayer > 0 && pd < r + player.r * 0.5) hurtPlayer(dmgPlayer);
  }

  function detonateBomber(e, playerDmg) {
    if (e.exploded) return;
    e.exploded = true;
    explodeAt(e.x, e.y, 104, 110 + e.maxHp * 0.9, playerDmg, '#ff9b1e');
  }

  function killEnemy(e, selfBlast = false) {
    e.dead = true;
    player.kills++;
    if (opCfg.special === 'raven') player.sh = Math.min(player.maxSh, player.sh + 3);
    const col = e.type === 'spitter' ? '#baff3d' : (e.type === 'boss' ? '#ff8b3d' : '#ff6a2b');
    spawnParticles(e.x, e.y, e.type === 'boss' ? 60 : 14, col, e.type === 'boss' ? 360 : 210, 0.55, e.type === 'boss' ? 6 : 3.5);
    spawnRing(e.x, e.y, col, e.type === 'boss' ? 220 : 48, e.type === 'boss' ? 0.6 : 0.28);
    if (e.type === 'bomber') detonateBomber(e, selfBlast ? 24 : 12);
    if (e.affix === 'split' && !e.deadSpawned) {
      e.deadSpawned = true;
      for (const off of [-22, 22]) spawnEnemy('hound', { x: e.x + off, y: e.y + (Math.random() - 0.5) * 20, noAffix: true });
    }
    gainUlt(e.type === 'boss' ? 45 : (e.elite ? 5 : 0.85));
    if (e.type === 'boss') {
      shake = Math.max(shake, 20); sfx('boom');
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        gems.push({ x: e.x + Math.cos(a) * 24, y: e.y + Math.sin(a) * 24, vx: Math.cos(a) * 170, vy: Math.sin(a) * 170, kind: 'xp', val: 8, r: 7 });
      }
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.3;
        gems.push({ x: e.x + Math.cos(a) * 50, y: e.y + Math.sin(a) * 50, vx: Math.cos(a) * 200, vy: Math.sin(a) * 200, kind: 'scrap', val: 15, r: 7 });
      }
      gems.push({ x: e.x, y: e.y, vx: 0, vy: 0, kind: 'hp', val: 45, r: 10 });
      player.scrap += 80;
      pendingLv += 1;
      announce('机甲击毁 //「牧羊人」信号熄灭', '掉落源核结晶与大量废料 · 免费模组三选一', '#baff3d');
    } else {
      const val = e.elite ? 7 : (e.type === 'spitter' || e.type === 'mortar' ? 5 : 3);
      gems.push({ x: e.x, y: e.y, vx: (Math.random() - 0.5) * 90, vy: (Math.random() - 0.5) * 90, kind: 'xp', val, r: e.elite ? 7 : 5.5 });
      const r = Math.random();
      if (e.elite) {
        gems.push({ x: e.x - 12, y: e.y + 8, vx: -25, vy: 20, kind: 'scrap', val: 14, r: 7 });
        if (r < 0.25) gems.push({ x: e.x + 14, y: e.y, vx: 30, vy: -20, kind: 'hp', val: 25, r: 9 });
      } else if (r < 0.06) gems.push({ x: e.x + 14, y: e.y, vx: 30, vy: -20, kind: 'hp', val: 25, r: 9 });
      else if (r < 0.34) gems.push({ x: e.x - 12, y: e.y + 8, vx: -25, vy: 20, kind: 'scrap', val: 4, r: 6 });
    }
  }

  function triggerChain(fromEnemy, baseDmg) {
    let cur = fromEnemy;
    const visited = new Set([fromEnemy.id]);
    const jumps = 2 + Math.min(player.mods.chain, 3) + (player.evolved && weapon.id === 'arc' ? 4 : 0);
    const pts = [{ x: fromEnemy.x, y: fromEnemy.y }];
    for (let j = 0; j < jumps; j++) {
      let best = null, bd = 240;
      for (const e of enemies) {
        if (e.dead || visited.has(e.id)) continue;
        const d = Math.hypot(e.x - cur.x, e.y - cur.y);
        if (d < bd) { bd = d; best = e; }
      }
      if (!best) break;
      visited.add(best.id);
      pts.push({ x: best.x, y: best.y });
      damageEnemy(best, baseDmg * 0.6, 0, 0, false);
      cur = best;
    }
    if (pts.length > 1) {
      const jag = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        jag.push(a);
        for (let s = 1; s <= 3; s++) {
          const t = s / 4;
          jag.push({ x: a.x + (b.x - a.x) * t + (Math.random() - 0.5) * 26, y: a.y + (b.y - a.y) * t + (Math.random() - 0.5) * 26 });
        }
      }
      jag.push(pts[pts.length - 1]);
      arcs.push({ pts: jag, life: 0.2, max: 0.2 });
    }
  }

  function shootPlayer() {
    const p = player, st = stats(), w = weapon;
    if (p.ammo <= 0 && p.ultActive <= 0) { startReload(); return; }
    if (p.ultActive <= 0) p.ammo--;
    p.fireCd = st.interval;
    const n = st.count;
    const fanTotal = st.fan;
    const isHive = p.evolved && w.id === 'rifle';
    for (let i = 0; i < n; i++) {
      const baseA = n > 1 ? p.angle - fanTotal / 2 + (i / (n - 1)) * fanTotal : p.angle;
      const a = baseA + (Math.random() - 0.5) * 2 * w.spread;
      bullets.push({
        x: p.x + Math.cos(a) * 26, y: p.y + Math.sin(a) * 26,
        vx: Math.cos(a) * w.speed, vy: Math.sin(a) * w.speed,
        dmg: st.dmg, life: w.id === 'shotgun' && p.evolved ? w.life * 1.32 : w.life,
        pierce: st.pierce, hits: 0, hit: new Set(),
        from: 'p', r: isHive ? w.bulletR + 0.8 : w.bulletR,
        color: p.evolved ? (w.id === 'rifle' ? '#ffcf3d' : (w.id === 'rail' ? '#9df8ff' : w.bColor)) : w.bColor,
        crit: w.crit, chainP: p.evolved && w.id === 'arc' ? 1 : Math.max(w.chainBase, Math.min(0.6, 0.22 * p.mods.chain)),
        beam: !!w.beam || w.id === 'rail',
        sing: p.evolved && w.id === 'rail', hive: isHive, dragon: p.evolved && w.id === 'shotgun'
      });
    }
    // 雷神之怒：周期性向周围敌人劈落 3 道天雷
    if (p.evolved && w.id === 'arc' && p.thorCd <= 0) {
      p.thorCd = 0.42;
      const near = enemies.filter(e => !e.dead && Math.hypot(e.x - p.x, e.y - p.y) < 520).slice(0, 12);
      for (let k = 0; k < Math.min(3, near.length); k++) {
        const target = near[Math.floor(Math.random() * near.length)];
        if (!target || target.dead) continue;
        const pts = [];
        const sx = target.x + (Math.random() - 0.5) * 60, sy = target.y - 260;
        for (let s = 0; s <= 5; s++) pts.push({ x: sx + (target.x - sx) * (s / 5) + (s > 0 && s < 5 ? (Math.random() - 0.5) * 34 : 0), y: sy + (target.y - sy) * (s / 5) });
        arcs.push({ pts, life: 0.24, max: 0.24 });
        damageEnemy(target, st.dmg * 2.4, 0, 0, true);
      }
      if (near.length) sfx('drone');
    }
    particles.push({ x: p.x + Math.cos(p.angle) * (w.barrel + 4), y: p.y + Math.sin(p.angle) * (w.barrel + 4), life: 0.05, max: 0.05, color: '#ffe8a8', size: w.id === 'shotgun' ? 15 : 10, type: 'flash' });
    sfx('shoot');
    if (w.id === 'shotgun' || w.id === 'rail') shake = Math.max(shake, w.id === 'rail' ? 5 : 3);
    if (p.ammo <= 0) startReload();
  }

  function startReload() {
    const p = player, st = stats();
    if (p.ultActive > 0) { p.reload = 0; p.ammo = st.maxAmmo; return; }
    if (p.reload > 0 || p.ammo >= st.maxAmmo) return;
    p.reload = st.reloadMax;
    sfx('reload');
  }

  function doDash() {
    if (state !== 'playing') return;
    const p = player, st = stats();
    if (p.dashCd > 0 || p.dashT > 0) return;
    let dx = 0, dy = 0;
    if (keys.KeyW || keys.ArrowUp) dy -= 1;
    if (keys.KeyS || keys.ArrowDown) dy += 1;
    if (keys.KeyA || keys.ArrowLeft) dx -= 1;
    if (keys.KeyD || keys.ArrowRight) dx += 1;
    if (joy.active) { dx = joy.x; dy = joy.y; }
    const len = Math.hypot(dx, dy);
    if (len < 0.1) { dx = Math.cos(p.angle); dy = Math.sin(p.angle); } else { dx /= len; dy /= len; }
    p.dashDx = dx; p.dashDy = dy;
    p.dashT = 0.17; p.dashCd = st.dashMax;
    p.invuln = Math.max(p.invuln, 0.25);
    p.dashHitSet.clear();
    sfx('dash');
    spawnParticles(p.x, p.y, 14, '#53e0d4', 160, 0.3, 3);
  }

  function doNade() {
    if (state !== 'playing') return;
    const p = player, st = stats();
    if (p.nadeCd > 0) return;
    p.nadeCd = st.nadeMax;
    shake = Math.max(shake, 14); sfx('emp');
    spawnRing(p.x, p.y, '#53e0d4', st.nadeR, 0.5);
    spawnRing(p.x, p.y, '#bafff8', st.nadeR * 0.75, 0.36);
    spawnParticles(p.x, p.y, 42, '#53e0d4', 380, 0.55, 4);
    bullets = bullets.filter(b => b.from !== 'e' || Math.hypot(b.x - p.x, b.y - p.y) > st.nadeR);
    let hits = 0;
    for (const e of enemies) {
      if (e.dead) continue;
      const d = Math.hypot(e.x - p.x, e.y - p.y);
      if (d < st.nadeR + e.r) {
        hits++;
        e.stun = Math.max(e.stun, e.type === 'boss' ? 1.8 : 2.6);
        if (e.shieldDown !== undefined) e.shieldDown = Math.max(e.shieldDown, 6);
        if (e.type === 'boss') e.state = 'chase';
        const k = e.type === 'boss' ? 5 : 28, a = Math.atan2(e.y - p.y, e.x - p.x);
        damageEnemy(e, st.nadeDmg, Math.cos(a) * k, Math.sin(a) * k, false);
      }
    }
    if (opCfg.special === 'raven') {
      p.rallyBuff = 4.0;
      dmgText(p.x, p.y - 32, '过载增伤 +35%', '#ffb066', true);
    } else if (opCfg.special === 'medic' && hits > 0) {
      const heal = Math.min(36, hits * 6);
      p.hp = Math.min(p.maxHp, p.hp + heal);
      sfx('hp');
      dmgText(p.x, p.y - 32, '+' + Math.round(heal) + ' 纳米修复', '#4de2b3', true);
    }
  }

  /* ================= 刷怪 ================= */
  function spawnEnemy(type, opts = {}) {
    const hardCap = type === 'boss' ? 185 : 164;
    if (enemies.length >= hardCap) return null;
    const hard = diff === 'hard';
    const fragMul = extractData ? (1 + extractData.takenCount * 0.18) : 1;
    const lateRamp = Math.max(0, elapsed - 360);
    const hpMul = (1 + elapsed * 0.0062 + lateRamp * lateRamp * 0.0000035) * (hard ? 1.25 : 1) * (1 + (extractData ? extractData.takenCount * 0.12 : 0));
    let x = opts.x, y = opts.y;
    if (x === undefined) {
      for (let i = 0; i < 10; i++) {
        const a = Math.random() * Math.PI * 2, dist = 560 + Math.random() * 260;
        x = clamp(player.x + Math.cos(a) * dist, 50, WORLD_W - 50);
        y = clamp(player.y + Math.sin(a) * dist, 50, WORLD_H - 50);
        if (Math.hypot(x - player.x, y - player.y) > 380 && !pointInObstacle(x, y)) break;
      }
    }
    const base = { id: uidSeq++, type, x, y, angle: 0, cd: 0.6 + Math.random(), stun: 0, flash: 0, hitCd: 0, state: 'chase', t: 0, elite: false, shieldDown: 0, burnT: 0, burnDps: 0, burnTick: 0, affix: null };
    let e;
    const dmgMul = hard ? 1.22 : 1;
    if (type === 'raider') {
      const elite = opts.elite !== undefined ? opts.elite : (!opts.noAffix && elapsed > 75 && Math.random() < 0.24);
      e = { ...base, r: elite ? 20 : 15, hp: (elite ? 95 : 48) * hpMul, speed: elite ? 112 : 106, elite, dmg: 12 * dmgMul };
    } else if (type === 'hound') {
      e = { ...base, r: 11.5, hp: 28 * hpMul, speed: 150, dmg: 10 * dmgMul };
    } else if (type === 'spitter') {
      e = { ...base, r: 15, hp: 42 * hpMul, speed: 84, dmg: 11 * dmgMul };
    } else if (type === 'shielder') {
      e = { ...base, r: 19, hp: 135 * hpMul, speed: 88, dmg: 15 * dmgMul };
    } else if (type === 'mortar') {
      e = { ...base, r: 17, hp: 68 * hpMul, speed: 76, dmg: 14 * dmgMul, cd: 1.6 + Math.random() * 1.4 };
    } else if (type === 'bomber') {
      e = { ...base, r: 12.5, hp: 30 * hpMul, speed: 174, dmg: 20 * dmgMul };
    } else {
      e = { ...base, r: 44, hp: (980 + bossCount * 420) * (1 + elapsed * 0.0038) * (hard ? 1.25 : 1) * fragMul, speed: 66 + Math.min(24, bossCount * 2), dmg: 26 * dmgMul, state: 'chase', pattern: 0, patternCd: 2.8, spiralA: 0, fireAcc: 0 };
    }
    if (e.elite && !opts.noAffix) {
      e.affix = opts.affix || ['berserk', 'shield', 'split'][Math.floor(Math.random() * 3)];
      if (e.affix === 'berserk') { e.speed *= 1.36; e.hp *= 1.2; }
      if (e.affix === 'shield') { e.hp *= 1.25; e.r += 2; }
    }
    e.maxHp = e.hp;
    enemies.push(e);
    return e;
  }

  function spawnBoss() {
    bossCount++; lastBossAt = elapsed;
    const pos = findFreeSpot(Math.random() * Math.PI * 2, player, 680);
    const b = spawnEnemy('boss', pos);
    if (b) {
      sfx('alarm');
      const sub = bossCount >= 3 ? '已解锁：螺旋弹幕 · 跃击震地 · 冲锋（Q 脉冲雷可瘫痪）'
        : (bossCount >= 2 ? '已解锁新招式：旋转螺旋弹幕 · Q 脉冲雷可瘫痪' : '注意红色冲锋预警区 · Q 脉冲雷可将其瘫痪');
      announce(`⚠ 高能警报 //「牧羊人」改型 MK-${bossCount} 空降`, sub, '#ff4a3d');
      spawnRing(pos.x, pos.y, '#ff3b3b', 240, 0.7);
    }
  }

  /* ================= 波次事件、补给空投与超载大招 ================= */
  const WAVE_EVENTS = [
    { type: 'swarm', name: '猎犬狂潮', sub: '高速猎犬群持续包抄 · 保持移动不要站桩', dur: 28 },
    { type: 'ring', name: '锈潮合围', sub: '四面八方包围圈收拢 · 寻找缺口突围或用冲刺穿缝', dur: 20 },
    { type: 'barrage', name: '炮火覆盖', sub: '敌方重炮压制 16 秒 · 远离地面红圈预警', dur: 16 },
    { type: 'supply', name: '空投补给', sub: '两枚源核补给舱已落地 · 跟随绿光柱开启', dur: 18 },
    { type: 'elite', name: '精英悬赏', sub: '精英猎杀小队空降 · 击杀必掉大量废料', dur: 22 }
  ];

  function spawnSupplyCrate(near = false) {
    const a = Math.random() * Math.PI * 2;
    const pos = findFreeSpot(a, player, near ? 290 : (470 + Math.random() * 230));
    const crate = { x: pos.x, y: pos.y, r: 24, life: 75, max: 75 };
    supplyCrates.push(crate);
    return crate;
  }

  function triggerWaveEvent(w, forceType = '') {
    if (w < 2) return;
    if (!eventBag.length) {
      eventBag = WAVE_EVENTS.map(e => e.type);
      for (let i = eventBag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1)); [eventBag[i], eventBag[j]] = [eventBag[j], eventBag[i]];
      }
    }
    const type = forceType || eventBag.shift();
    const def = WAVE_EVENTS.find(d => d.type === type);
    activeEvent = { ...def, t: 0, tick: 0 };
    sfx('alarm');
    if (type === 'ring') {
      const count = Math.min(40, 20 + Math.floor(w * 1.2));
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 + Math.random() * 0.08;
        const dist = 630 + Math.random() * 90;
        const x = clamp(player.x + Math.cos(a) * dist, 50, WORLD_W - 50);
        const y = clamp(player.y + Math.sin(a) * dist, 50, WORLD_H - 50);
        if (pointInObstacle(x, y)) continue;
        const r = Math.random();
        spawnEnemy(r < 0.2 && elapsed > 220 ? 'bomber' : (r < 0.45 ? 'hound' : 'raider'), { x, y });
      }
    } else if (type === 'supply') {
      spawnSupplyCrate(); spawnSupplyCrate();
    } else if (type === 'elite') {
      const n = 3 + Math.min(4, Math.floor(w / 4));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const baseType = elapsed > 110 && i % 3 === 0 ? 'shielder' : (i % 2 ? 'spitter' : 'raider');
        spawnEnemy(baseType, {
          x: clamp(player.x + Math.cos(a) * 620, 60, WORLD_W - 60),
          y: clamp(player.y + Math.sin(a) * 620, 60, WORLD_H - 60),
          elite: true, affix: ['berserk', 'shield', 'split'][i % 3]
        });
      }
    }
    announce(`第 ${w} 波特殊事件 // ${def.name}`, def.sub, type === 'supply' ? '#4de2b3' : '#ff6a2b');
  }

  function updateEvents(dt) {
    naturalCrateTimer -= dt;
    if (naturalCrateTimer <= 0) {
      naturalCrateTimer = 82 + Math.random() * 18;
      spawnSupplyCrate();
    }

    if (activeEvent) {
      activeEvent.t += dt; activeEvent.tick -= dt;
      if (activeEvent.type === 'swarm' && activeEvent.tick <= 0) {
        activeEvent.tick = 2.6;
        const baseA = Math.random() * Math.PI * 2;
        for (let i = 0; i < 6; i++) {
          const a = baseA + (i - 2.5) * 0.12;
          spawnEnemy('hound', { x: clamp(player.x + Math.cos(a) * 640, 50, WORLD_W - 50), y: clamp(player.y + Math.sin(a) * 640, 50, WORLD_H - 50) });
        }
      } else if (activeEvent.type === 'barrage' && activeEvent.tick <= 0) {
        activeEvent.tick = 0.42;
        for (let i = 0; i < 2; i++) {
          const x = clamp(player.x + (Math.random() - 0.5) * 740, 40, WORLD_W - 40);
          const y = clamp(player.y + (Math.random() - 0.5) * 640, 40, WORLD_H - 40);
          if (!pointInObstacle(x, y)) strikeZones.push({ x, y, r: 58, t: 0, delay: 1.45, dmg: 17, color: '#ff5a1f', kind: 'barrage' });
        }
      }
      if (activeEvent.t >= activeEvent.dur) activeEvent = null;
    }

    for (const c of supplyCrates) {
      c.life -= dt;
      if (c.life <= 0) { c.dead = true; continue; }
      if (Math.hypot(player.x - c.x, player.y - c.y) < c.r + player.r + 12) {
        c.dead = true;
        player.scrap += 90; gainUlt(25);
        player.hp = Math.min(player.maxHp, player.hp + 22 * opCfg.medMul);
        sfx('beacon');
        spawnRing(c.x, c.y, '#4de2b3', 200, 0.6);
        for (let k = 0; k < 10; k++) {
          const a = (k / 10) * Math.PI * 2;
          gems.push({ x: c.x, y: c.y, vx: Math.cos(a) * 170, vy: Math.sin(a) * 170, kind: 'xp', val: 6, r: 6 });
        }
        pendingLv += 1;
        announce('补给舱已开启 // 获得战备物资', '废料 +90 · 生命恢复 · 免费模组三选一', '#4de2b3');
      }
    }
    supplyCrates = supplyCrates.filter(c => !c.dead);

    for (const z of strikeZones) {
      z.t += dt;
      if (z.t >= z.delay) {
        z.dead = true;
        explodeAt(z.x, z.y, z.r, z.enemyDmg || 0, z.dmg, z.color || '#ff5a1f');
      }
    }
    strikeZones = strikeZones.filter(z => !z.dead);

    for (const f of firePools) {
      f.life -= dt; f.tick -= dt;
      if (f.tick <= 0) {
        f.tick = 0.4;
        for (const e of enemies) {
          if (e.dead) continue;
          if (Math.hypot(e.x - f.x, e.y - f.y) < f.r + e.r * 0.5) damageEnemy(e, f.dps * 0.4, 0, 0, false, true);
        }
      }
    }
    firePools = firePools.filter(f => f.life > 0);
  }

  function doUlt() {
    if (state !== 'playing') return;
    const p = player;
    if (p.ult < 100) { dmgText(p.x, p.y - 34, `超载充能 ${Math.floor(p.ult)}%`, '#a9a296', false); return; }
    p.ult = 0; p.ultActive = 6.5; p.invuln = Math.max(p.invuln, 1.3); p.reload = 0;
    p.ammo = stats().maxAmmo;
    shake = Math.max(shake, 22);
    sfx('emp'); sfx('boom');
    spawnRing(p.x, p.y, '#53e0d4', 860, 0.7);
    spawnRing(p.x, p.y, '#ffd34d', 620, 0.55);
    spawnParticles(p.x, p.y, 60, '#53e0d4', 520, 0.7, 4.5);
    bullets = bullets.filter(b => b.from !== 'e');
    for (const e of enemies) {
      if (e.dead) continue;
      const d = Math.hypot(e.x - p.x, e.y - p.y);
      if (d < 860) {
        const ang = Math.atan2(e.y - p.y, e.x - p.x);
        damageEnemy(e, 220 + stats().dmg * 5, Math.cos(ang) * 38, Math.sin(ang) * 38, true);
        e.stun = Math.max(e.stun, e.type === 'boss' ? 1.6 : 2.6);
        e.shieldDown = Math.max(e.shieldDown || 0, 6);
      }
    }
    announce('源核超载 // 火力全开 6.5 秒', '无限弹药 · 射速 +35% · 伤害 +25% · 已清空周围弹幕', '#53e0d4');
  }

  /* ================= 撤离模式逻辑 ================= */
  function updateExtract(dt) {
    if (!extractData || state !== 'playing') return;
    const p = player, ed = extractData;
    let activeBeacon = null;

    if (ed.phase === 'beacons') {
      for (const b of ed.beacons) {
        if (b.taken) continue;
        const d = Math.hypot(b.x - p.x, b.y - p.y);
        if (d < 76) {
          activeBeacon = b;
          b.progress = Math.min(1, b.progress + dt * 0.34);
          if (b.progress >= 1) {
            b.taken = true; ed.takenCount++;
            sfx('beacon');
            spawnRing(b.x, b.y, '#f5b81e', 220, 0.6);
            spawnParticles(b.x, b.y, 40, '#ffe08a', 260, 0.6, 4);
            for (let k = 0; k < 8; k++) {
              const a = (k / 8) * Math.PI * 2;
              gems.push({ x: b.x + Math.cos(a) * 28, y: b.y + Math.sin(a) * 28, vx: Math.cos(a) * 150, vy: Math.sin(a) * 150, kind: 'xp', val: 5, r: 6 });
            }
            // 守卫反扑
            for (let k = 0; k < 6 + ed.takenCount * 2; k++) {
              const a = (k / (6 + ed.takenCount * 2)) * Math.PI * 2;
              const sx = clamp(b.x + Math.cos(a) * 430, 60, WORLD_W - 60), sy = clamp(b.y + Math.sin(a) * 430, 60, WORLD_H - 60);
              spawnEnemy(k % 3 === 0 ? 'hound' : 'raider', { x: sx, y: sy });
            }
            if (ed.takenCount >= 3) {
              ed.phase = 'extract';
              const pos = findFreeSpot(Math.random() * Math.PI * 2, p, 700);
              ed.zone = { x: pos.x, y: pos.y, r: 98, progress: 0 };
              announce('源核集齐 // 撤离信标已开启！', '前往绿色光柱撤离区，坚守 8 秒完成撤离', '#4de2b3');
              sfx('beacon');
            } else {
              announce(`源核碎片已夺取 (${ed.takenCount}/3)`, '敌方守卫正在赶来 · 继续寻找下一座金色信标', '#f5b81e');
            }
          }
        } else {
          b.progress = Math.max(0, b.progress - dt * 0.12);
        }
      }

      // 读条 UI
      if (activeBeacon && !activeBeacon.taken) {
        $('hud-progress').hidden = false;
        $('prog-label').textContent = `正在夺取源核信标 ${ed.takenCount + 1} / 3`;
        $('prog-pct').textContent = `${Math.floor(activeBeacon.progress * 100)}%`;
        $('prog-fill').style.width = `${activeBeacon.progress * 100}%`;
        $('prog-sub').textContent = '停留在金色信标范围内 · 离开将缓慢回退';
      } else {
        $('hud-progress').hidden = true;
      }
    } else if (ed.phase === 'extract' && ed.zone) {
      const z = ed.zone;
      const inside = Math.hypot(z.x - p.x, z.y - p.y) < z.r;
      if (inside) {
        z.progress = Math.min(1, z.progress + dt / 8);
        // 撤离区内增援骚扰
        if (Math.random() < dt * 0.9) spawnEnemy(Math.random() < 0.4 ? 'hound' : 'raider');
        if (z.progress >= 1) {
          $('hud-progress').hidden = true;
          endRun(true);
          return;
        }
      } else {
        z.progress = Math.max(0, z.progress - dt * 0.08);
      }
      if (z.progress > 0 || inside) {
        $('hud-progress').hidden = false;
        $('prog-label').textContent = inside ? '撤离运输机对接中' : '已离开撤离区（进度回退）';
        const left = (8 * (1 - z.progress)).toFixed(1);
        $('prog-pct').textContent = `${left}s`;
        $('prog-fill').style.width = `${z.progress * 100}%`;
        $('prog-sub').textContent = '留在绿色光柱圈内坚持 8 秒即可通关';
      } else {
        $('hud-progress').hidden = true;
      }
    }
  }

  /* ================= 升级系统 ================= */
  function openLevelUp() {
    state = 'levelup';
    mouse.down = false;
    syncChrome();
    sfx('level');
    const picks = [];
    const evo = EVOLVES[weapon.id];
    if (!player.evolved && evo && player.mods[evo.req] >= evo.reqLv) {
      picks.push({ ...evo, key: '__evo', isEvo: true });
    }
    const pool = UPGRADES.filter(u => player.mods[u.key] < u.max);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    for (const u of pool) { if (picks.length < 3) picks.push(u); }
    const bonusCards = [
      { key: '__overclock', name: '超限火力核心', icon: 'boom', color: '#ff8b3d', desc: '主武器基础伤害永久 +10%，不受模组等级上限限制。', stat: () => `伤害加成 +${player.overclockLv * 12}%（叠加）` },
      { key: '__repair', name: '战地整备补给', icon: 'heal', color: '#4de2b3', desc: '立即回复 40% 最大生命并补满护盾，额外获得 60 废料。', stat: () => '生命 +40% · 护盾全满 · 废料 +60' },
      { key: '__ultcharge', name: '源核聚能电池', icon: 'emp', color: '#53e0d4', desc: '立即充满源核超载能量（可随时按 E 释放），并获得 80 废料。', stat: () => '超载充能 100% · 废料 +80' }
    ];
    for (const b of bonusCards) { if (picks.length < 3) picks.push(b); }
    currentPicks = picks.slice(0, 3);
    $('levelup-list').innerHTML = currentPicks.map((u, i) => {
      const lv = player.mods[u.key] || 0;
      const tag = u.isEvo ? 'SUPER WEAPON // 超武进化！' : (u.key.startsWith('__') ? 'OVERDRIVE // 超限整备' : (lv === 0 ? 'NEW MODULE // 新模组' : `UPGRADE // LV.${lv} → LV.${lv + 1}`));
      return `<button type="button" class="lv-card${u.isEvo ? ' evolve' : ''}" data-key="${u.key}" style="--c:${u.color}">
        <span class="lv-hotkey">${i + 1}</span>
        <svg viewBox="0 0 44 44" aria-hidden="true">${ICONS[u.icon]}</svg>
        <span class="lv-lv">${tag}</span>
        <h4>${u.name}</h4>
        <span class="lv-stat">${u.stat(lv)}</span>
        <p>${u.desc}</p>
      </button>`;
    }).join('');
    showScreen('levelup');
  }
  let currentPicks = [];

  function grantMod(key) {
    const p = player, m = p.mods;
    m[key] = (m[key] || 0) + 1;
    if (key === 'hp') { p.maxHp += 25; p.hp = Math.min(p.maxHp, p.hp + 30); p.maxSh += 15; p.sh = p.maxSh; }
    if (key === 'regen') { p.hp = Math.min(p.maxHp, p.hp + 40); p.regen += 1.3; }
    if (key === 'mag') p.ammo = stats().maxAmmo;
  }

  function applyUpgrade(key) {
    const p = player;
    if (key === '__evo') {
      p.evolved = true;
      p.ammo = stats().maxAmmo; p.reload = 0;
      const evo = EVOLVES[weapon.id];
      announce(`超武觉醒 // ${evo.short} 已上线`, '主武器形态重构完成 · 火力全面解放', '#ffd34d');
    } else if (key === '__overclock') {
      p.overclockLv += 1;
    } else if (key === '__repair') {
      p.hp = Math.min(p.maxHp, p.hp + p.maxHp * 0.4); p.sh = p.maxSh; p.scrap += 60;
    } else if (key === '__ultcharge') {
      p.ult = 100; p.scrap += 80;
    } else {
      grantMod(key);
    }
    pendingLv = Math.max(0, pendingLv - 1);
    finishLevelUp();
  }

  /* ================= 废料黑市 ================= */
  let shopMsg = '';
  function getShopItems() {
    const b = player.shopBought, evo = EVOLVES[weapon.id];
    const list = [];
    if (!player.evolved && evo) {
      list.push({
        id: 'evo', featured: true, name: `★ 超武核心注入 · ${evo.short}`, tag: 'BLACK MARKET SPECIAL // 免前置立即进化',
        desc: `直接重构当前主武器：${evo.desc.replace(/^前置：[^。]+。/, '')}（常规途径需将「${UPGRADES.find(u => u.key === evo.req).name}」升至 Lv.3 后在升级中选择）`,
        price: 360
      });
    }
    list.push({ id: 'oc', name: '火力超频改装', tag: `当前已叠加 +${player.overclockLv * 12}% 基础伤害`, desc: '主武器基础伤害永久 +12%，可无限叠加，与所有模组相乘生效。', price: 100 + b.oc * 70 });
    const leftPool = UPGRADES.filter(u => player.mods[u.key] < u.max);
    list.push({ id: 'mod', name: '随机战术模组箱', tag: `剩余可升级模组：${leftPool.length} 种`, desc: '立即随机抽取一项未满级的战术模组 +1 级，直接生效，无需等待升级。', price: 150 + b.mod * 60, available: leftPool.length > 0 });
    list.push({ id: 'heal', name: '纳米全量维修', tag: '紧急续航保障', desc: '立即回满全部生命值与能量护盾，并获得 2 秒短暂无敌保护。', price: 80 + b.heal * 25 });
    list.push({ id: 'drop', name: '呼叫源核补给空投', tag: '地图主动事件', desc: '立即在附近投放一枚源核补给舱（靠近自动开启：废料 +90、结晶与一次免费模组三选一）。', price: 170 + b.drop * 35 });
    return list;
  }

  function renderShop() {
    if (!player) return;
    $('shop-scrap').textContent = fmtNum(player.scrap);
    const sub = document.querySelector('.shop-card .p-sub');
    if (sub) sub.innerHTML = `可用废料 <b class="shop-scrap" id="shop-scrap">${fmtNum(player.scrap)}</b> · ${shopMsg || '花费废料强化火力、扩充模组或呼叫空投补给'}`;
    $('shop-list').innerHTML = getShopItems().map(it => {
      const ok = it.available !== false && player.scrap >= it.price;
      return `<button type="button" class="shop-item${it.featured ? ' evolve' : ''}" data-shop="${it.id}" ${ok ? '' : 'disabled'} style="${it.featured ? 'grid-column:1/-1;border-color:#ffd34d;background:linear-gradient(90deg,rgba(245,184,30,.16),rgba(255,255,255,.03))' : ''}">
        <span class="si-top"><b>${it.name}</b><span class="si-price">${it.price}<small> 废料</small></span></span>
        <span class="si-tag">${it.available === false ? '已全部升满' : it.tag}</span>
        <p>${it.desc}</p>
      </button>`;
    }).join('');
  }

  function openShop() {
    if (state !== 'playing') return;
    state = 'shop';
    keysClear(); mouse.down = false;
    shopMsg = '';
    renderShop();
    showScreen('shop');
    syncChrome();
    sfx('click');
  }

  function closeShop() {
    if (state !== 'shop') return;
    state = 'playing';
    keysClear(); mouse.down = false;
    showScreen(null);
    syncChrome();
    lastFrame = performance.now();
  }

  function buyShopItem(id) {
    if (state !== 'shop' || !player) return;
    const item = getShopItems().find(i => i.id === id);
    if (!item || item.available === false || player.scrap < item.price) { sfx('hurt'); return; }
    player.scrap -= item.price;
    if (id === 'evo') {
      player.evolved = true;
      player.ammo = stats().maxAmmo; player.reload = 0;
      shopMsg = `已注入超武核心：<b style="color:#ffd34d">${EVOLVES[weapon.id].short}</b> 进化完成！`;
      sfx('level');
    } else if (id === 'oc') {
      player.shopBought.oc++; player.overclockLv++;
      shopMsg = `火力超频改装完成，当前累计伤害加成 <b style="color:#ffd34d">+${player.overclockLv * 12}%</b>`;
      sfx('click');
    } else if (id === 'mod') {
      const pool = UPGRADES.filter(u => player.mods[u.key] < u.max);
      if (pool.length) {
        const pick = pool[Math.floor(Math.random() * pool.length)];
        grantMod(pick.key); player.shopBought.mod++;
        shopMsg = `模组箱开启：获得 <b style="color:#53e0d4">${pick.name} Lv.${player.mods[pick.key]}</b>`;
        sfx('level');
      }
    } else if (id === 'heal') {
      player.hp = player.maxHp; player.sh = player.maxSh; player.invuln = Math.max(player.invuln, 2);
      player.shopBought.heal++;
      shopMsg = '纳米维修完成：生命与护盾已全部回满';
      sfx('hp');
    } else if (id === 'drop') {
      player.shopBought.drop++;
      spawnSupplyCrate(true);
      shopMsg = '补给空投已投放至你附近，跟随绿色光柱或边缘箭头前往开启！';
      sfx('beacon');
    }
    renderShop();
    updateHUD(true);
  }

  $('shop-list').addEventListener('click', (e) => {
    const btn = e.target.closest('.shop-item');
    if (btn && !btn.disabled) buyShopItem(btn.dataset.shop);
  });
  $('btn-close-shop').addEventListener('click', closeShop);
  $('btn-shop-top').addEventListener('click', () => { if (state === 'shop') closeShop(); else openShop(); });
  $('btn-scrap-open').addEventListener('click', () => { if (state === 'shop') closeShop(); else openShop(); });
  function finishLevelUp() {
    if (pendingLv > 0) { openLevelUp(); return; }
    state = 'playing';
    player.invuln = Math.max(player.invuln, 1.2);
    showScreen(null);
    syncChrome();
  }
  $('levelup-list').addEventListener('click', (e) => {
    const btn = e.target.closest('.lv-card');
    if (btn && state === 'levelup') { sfx('click'); applyUpgrade(btn.dataset.key); }
  });

  /* ================= 状态切换与面板 ================= */
  function showScreen(name) {
    Object.entries(screens).forEach(([k, el]) => { el.hidden = (k !== name); });
  }

  function setStatus(text, live) {
    const s = $('cb-status');
    s.classList.toggle('live', !!live);
    s.innerHTML = `<i></i>${text}`;
  }

  function syncChrome() {
    const inGame = state !== 'menu';
    hudLayer.hidden = !inGame;
    $('btn-pause-top').hidden = !(state === 'playing' || state === 'paused');
    $('btn-pause-top').textContent = state === 'paused' ? '继续 P' : '暂停 P';
    $('btn-shop-top').hidden = !(state === 'playing' || state === 'shop');
    const showTouch = isTouch && state === 'playing';
    $('touch-ui').hidden = !showTouch;
    document.body.classList.toggle('touch-mode', isTouch);
    canvas.style.cursor = (state === 'playing' && !isTouch && !mouse.overHud) ? 'none' : 'default';
    if (state === 'playing') setStatus('作战链路在线', true);
    else if (state === 'paused') setStatus('行动已暂停', false);
    else if (state === 'levelup') setStatus('模组合成中', false);
    else if (state === 'shop') setStatus('黑市交易中', false);
    else if (state === 'ended') setStatus('行动已结束', false);
    else setStatus('主菜单待命', false);
  }

  function renderCareer() {
    const c = career;
    $('career-stats').innerHTML = `
      <div><small>无尽最佳存活</small><b>${c.bestEndlessTime > 0 ? fmtTime(c.bestEndlessTime) : '--:--'}</b></div>
      <div><small>撤离最快通关</small><b>${c.bestExtractTime > 0 ? fmtTime(c.bestExtractTime) : '未通关'}</b></div>
      <div><small>累计击杀 / 出击</small><b>${fmtNum(c.totalKills)} / ${c.runs}</b></div>`;
  }

  function renderMenuSelections() {
    $$('#mode-options .mode-card').forEach(b => b.classList.toggle('active', b.dataset.mode === prefs.mode));
    $$('.diff-btn').forEach(b => {
      const on = b.dataset.diff === prefs.diff;
      b.classList.toggle('active', on); b.setAttribute('aria-checked', String(on));
    });

    $('operator-options').innerHTML = OPERATORS.map((o, i) => `
      <button type="button" class="op-card${i === prefs.opIdx ? ' active' : ''}" data-op="${i}" style="--c:${o.color}">
        <div class="op-av">${D.helmetSVG(o.id)}</div>
        <span class="op-code">${o.code}</span>
        <b>${o.name}</b><small>${o.role}</small>
      </button>`).join('');
    const op = OPERATORS[prefs.opIdx];
    $('op-passive-label').textContent = `被动「${op.passiveTitle}」`;
    $('op-passive-text').textContent = op.passiveText;
    $('op-passive-text').style.borderLeftColor = op.color;

    $('weapon-options').innerHTML = WEAPONS.map((w, i) => `
      <button type="button" class="wep-card${i === prefs.wepIdx ? ' active' : ''}" data-wep="${i}" style="--wc:${w.color}">
        <div class="wc-top"><b>${w.short}</b><i class="wc-dot"></i></div>
        <small>${w.statsLabel}</small>
      </button>`).join('');
    $('wep-desc-text').textContent = `${WEAPONS[prefs.wepIdx].name}：${WEAPONS[prefs.wepIdx].desc}`;
    $('wep-desc-text').style.borderLeftColor = WEAPONS[prefs.wepIdx].color;
    renderCareer();
  }

  function toMenu() {
    state = 'menu';
    keysClear(); mouse.down = false;
    helpModal.hidden = true;
    showScreen('menu');
    syncChrome();
    renderMenuSelections();
    // 背景漫游初始化
    if (!groundCanvas) buildMap();
    if (!player) resetPlayer();
  }

  function startGame() {
    ensureAudio();
    keysClear(); mouse.down = false;
    helpModal.hidden = true;
    mode = prefs.mode; diff = prefs.diff;
    buildMap();
    resetPlayer();
    setupExtract();
    enemies = []; bullets = []; gems = []; particles = []; arcs = []; afterimages = [];
    strikeZones = []; supplyCrates = []; firePools = [];
    activeEvent = null; eventBag = []; naturalCrateTimer = 68; lastStrikeSfx = 0;
    elapsed = 0; spawnTimer = 0.3; wave = 1; waveAnnounced = 1; lastBossAt = -999; bossCount = 0;
    shake = 0; hitFlash = 0; pendingLv = 0; banner = null;
    cam.x = player.x; cam.y = player.y;
    state = 'playing';
    showScreen(null);
    syncChrome();

    // 填充 HUD 静态部分
    $('hud-avatar').innerHTML = D.helmetSVG(opCfg.id);
    $('hud-opname').innerHTML = `${opCfg.name} <span class="hud-code">${opCfg.code}</span>`;
    $('hud-wname').textContent = weapon.short;
    $('hud-wname').classList.remove('evo');
    $('nade-label').textContent = opCfg.special === 'medic' ? '修复脉冲' : (opCfg.special === 'raven' ? '超载脉冲' : '脉冲雷');
    $('hud-extract').hidden = mode !== 'extract';
    $('hud-wave-line').innerHTML = mode === 'extract' ? '威胁等级 <b id="hud-wave">01</b>' : '威胁波次 <b id="hud-wave">01</b>';

    if (mode === 'extract') {
      announce('撤离行动开始 // 夺取 3 座源核信标', '跟随金色方向箭头前进 · 靠近信标自动夺取', '#f5b81e');
    } else {
      announce('无尽突围开始 // 活下去', '攒废料按 B 逛黑市 · 前置模组 Lv.3 解锁超武进化', '#ff8047');
    }
    updateHUD(true);
  }

  function setPaused(p) {
    if (p && state === 'playing') {
      state = 'paused'; keysClear(); mouse.down = false;
      $('pause-stats').innerHTML = `
        <div><small>存活时间</small><b>${fmtTime(elapsed)}</b></div>
        <div><small>击杀数</small><b>${player.kills}</b></div>
        <div><small>当前等级</small><b>LV.${player.lv}</b></div>`;
      renderModPills($('pause-mods'));
      showScreen('pause');
    } else if (!p && state === 'paused') {
      if (!helpModal.hidden) helpModal.hidden = true;
      state = 'playing';
      showScreen(null);
      lastFrame = performance.now();
    }
    syncChrome();
  }

  function renderModPills(el) {
    if (!player) return;
    const owned = UPGRADES.filter(u => player.mods[u.key] > 0);
    const html = (player.evolved ? `<span class="mod-pill evo">★ 超武 · ${EVOLVES[weapon.id].short}</span>` : '')
      + (player.overclockLv > 0 ? `<span class="mod-pill">超频改装 +${player.overclockLv * 12}%</span>` : '')
      + owned.map(u => `<span class="mod-pill">${u.name} Lv.${player.mods[u.key]}</span>`).join('');
    el.innerHTML = html || '<span class="mod-pill none">尚未安装额外模组</span>';
  }

  function endRun(win) {
    if (state === 'ended') return;
    state = 'ended';
    keysClear(); mouse.down = false;
    $('hud-progress').hidden = true; $('hud-boss').hidden = true;

    const time = Math.floor(elapsed), kills = player.kills;
    let rank, isNew = false, recordText = '';

    if (win) {
      sfx('win');
      rank = time < 150 ? 'S' : time < 210 ? 'A' : time < 280 ? 'B' : 'C';
    } else {
      sfx('boom'); shake = 24;
      spawnParticles(player.x, player.y, 50, '#ff5a1f', 320, 0.8, 5);
      const score = time * 12 + kills * 8;
      rank = score >= 5200 ? 'S' : score >= 2800 ? 'A' : score >= 1200 ? 'B' : 'C';
    }

    career.runs += 1; career.totalKills += kills; if (win) career.wins += 1;
    if (mode === 'endless') {
      if (time > career.bestEndlessTime || (time === career.bestEndlessTime && kills > career.bestEndlessKills)) {
        career.bestEndlessTime = time; career.bestEndlessKills = kills; isNew = true;
      }
      recordText = `无尽最佳：存活 ${fmtTime(career.bestEndlessTime)} · 击杀 ${career.bestEndlessKills}`;
    } else {
      if (win && (career.bestExtractTime === 0 || time < career.bestExtractTime)) {
        career.bestExtractTime = time; isNew = true;
      }
      recordText = career.bestExtractTime > 0 ? `撤离最快纪录：${fmtTime(career.bestExtractTime)}（通关 ${career.wins} 次）` : '尚未成功撤离 · 再接再厉';
    }
    saveCareer();

    $('end-card').classList.toggle('win', win);
    $('end-badge').textContent = win ? 'MISSION COMPLETE // 撤离成功' : 'SIGNAL LOST // 信号中断';
    $('end-heading').textContent = win ? '源核已送达，你活着回来了！' : (isNew ? '虽败犹荣 · 刷新个人纪录' : '你倒在了锈潮里');
    $('end-rank').textContent = rank;
    $('end-subtitle').textContent = win ? '撤离评级' : '生存评级';
    $('end-record-note').textContent = (isNew ? '★ 新纪录！' : '') + recordText;
    $('end-stats').innerHTML = `
      <div><small>存活时间</small><b>${fmtTime(time)}</b></div>
      <div><small>击杀数</small><b>${kills}</b></div>
      <div><small>最终等级</small><b>LV.${player.lv}</b></div>
      <div><small>收集废料</small><b>${player.scrap}</b></div>
      <div><small>总伤害输出</small><b>${fmtNum(player.dmgDealt)}</b></div>
      <div><small>作战干员</small><b>${opCfg.code}</b></div>`;
    renderModPills($('end-mods'));
    showScreen('end');
    syncChrome();
    renderCareer();
  }

  /* ================= 主更新 ================= */
  function update(dt) {
    const p = player, st = stats();
    elapsed += dt;
    shake *= Math.exp(-9 * dt);
    hitFlash = Math.max(0, hitFlash - dt * 1.8);
    if (p.rallyBuff > 0) p.rallyBuff = Math.max(0, p.rallyBuff - dt);
    if (p.ultActive > 0) p.ultActive = Math.max(0, p.ultActive - dt);
    if (p.thorCd > 0) p.thorCd = Math.max(0, p.thorCd - dt);
    if (banner) { banner.t -= dt; if (banner.t <= 0) banner = null; }

    // 波次与 Boss
    wave = Math.floor(elapsed / 45) + 1;
    if (wave !== waveAnnounced) {
      waveAnnounced = wave;
      if (wave >= 2) triggerWaveEvent(wave);
      else announce(`锈潮波次 0${wave} // 威胁升级`, '敌人数量与强度上升', '#f5b81e');
    }
    const nextBossDue = lastBossAt < 0 ? 35 : lastBossAt + Math.max(34, 50 - bossCount * 1.4);
    if (elapsed >= nextBossDue && !enemies.some(e => e.type === 'boss' && !e.dead)) spawnBoss();

    // 刷怪（随时间逐步解锁护盾卫 / 迫击重炮 / 自爆虫）
    spawnTimer -= dt;
    const fragRush = extractData ? (1 + extractData.takenCount * 0.25) : 1;
    const cap = Math.min(142, (24 + elapsed * 0.36) * (diff === 'hard' ? 1.25 : 1) * fragRush);
    if (spawnTimer <= 0 && enemies.length < cap) {
      spawnTimer = Math.max(0.2, 1.25 - elapsed * 0.0068) / (diff === 'hard' ? 1.35 : 1) / fragRush;
      const roll = Math.random();
      let type = 'raider';
      if (elapsed > 220 && roll > 0.88) type = 'bomber';
      else if (elapsed > 170 && roll > 0.79) type = 'mortar';
      else if (elapsed > 110 && roll > 0.66) type = 'shielder';
      else if (elapsed > 28 && roll > 0.48) type = 'spitter';
      else if (elapsed > 10 && roll > 0.24) type = 'hound';
      spawnEnemy(type);
      if (elapsed > 95 && Math.random() < 0.16) spawnEnemy('raider');
    }
    updateEvents(dt);
    if (state !== 'playing') return;

    // 玩家位移
    let mx = 0, my = 0;
    if (keys.KeyW || keys.ArrowUp) my -= 1;
    if (keys.KeyS || keys.ArrowDown) my += 1;
    if (keys.KeyA || keys.ArrowLeft) mx -= 1;
    if (keys.KeyD || keys.ArrowRight) mx += 1;
    if (joy.active) { mx = joy.x; my = joy.y; }
    const mlen = Math.hypot(mx, my);
    if (mlen > 1) { mx /= mlen; my /= mlen; }

    p.fireCd = Math.max(0, p.fireCd - dt);
    p.dashCd = Math.max(0, p.dashCd - dt);
    p.nadeCd = Math.max(0, p.nadeCd - dt);
    p.invuln = Math.max(0, p.invuln - dt);
    if (p.regen > 0) p.hp = Math.min(p.maxHp, p.hp + p.regen * dt);
    p.shTimer -= dt;
    if (p.shTimer <= 0 && p.sh < p.maxSh) p.sh = Math.min(p.maxSh, p.sh + 10 * dt);

    if (p.reload > 0) {
      p.reload -= dt;
      if (p.reload <= 0) { p.reload = 0; p.ammo = st.maxAmmo; sfx('reload'); }
    }

    if (p.dashT > 0) {
      p.dashT -= dt;
      p.x += p.dashDx * 880 * dt; p.y += p.dashDy * 880 * dt;
      afterimages.push({ x: p.x, y: p.y, angle: p.angle, life: 0.24 });
      circleRectResolve(p);
      // 铁砧冲撞伤害
      if (opCfg.dashImpact) {
        for (const e of enemies) {
          if (e.dead || p.dashHitSet.has(e.id)) continue;
          if (Math.hypot(e.x - p.x, e.y - p.y) < e.r + p.r + 14) {
            p.dashHitSet.add(e.id);
            const a = Math.atan2(e.y - p.y, e.x - p.x);
            damageEnemy(e, opCfg.dashImpact, Math.cos(a) * 36, Math.sin(a) * 36, true);
            spawnRing(e.x, e.y, '#f5b81e', 50, 0.25);
          }
        }
      }
    } else {
      p.x += mx * st.speed * dt; p.y += my * st.speed * dt;
      circleRectResolve(p);
    }

    // 瞄准与射击
    if (isTouch) {
      let best = null, bd = 740;
      for (const e of enemies) {
        if (e.dead) continue;
        const d = Math.hypot(e.x - p.x, e.y - p.y);
        if (d < bd) { bd = d; best = e; }
      }
      if (best) p.angle = Math.atan2(best.y - p.y, best.x - p.x);
      else if (mlen > 0.1) p.angle = Math.atan2(my, mx);
      if (best && bd < 700 && p.reload <= 0 && p.fireCd <= 0) shootPlayer();
    } else {
      const wx = cam.x - W / 2 + mouse.x, wy = cam.y - H / 2 + mouse.y;
      p.angle = Math.atan2(wy - p.y, wx - p.x);
      if (mouse.down && p.reload <= 0 && p.fireCd <= 0) shootPlayer();
    }

    // 无人机
    if (p.mods.drone > 0) {
      p.droneAngle += dt * 2.1; p.droneFire -= dt;
      if (p.droneFire <= 0) {
        p.droneFire = Math.max(0.2, 0.5 - p.mods.drone * 0.06);
        for (let i = 0; i < p.mods.drone; i++) {
          const a = p.droneAngle + (i * Math.PI * 2) / p.mods.drone;
          const dx = p.x + Math.cos(a) * 54, dy = p.y + Math.sin(a) * 54;
          let target = null, td = 440;
          for (const e of enemies) {
            if (e.dead) continue;
            const d = Math.hypot(e.x - dx, e.y - dy);
            if (d < td) { td = d; target = e; }
          }
          if (target) {
            const ta = Math.atan2(target.y - dx, target.x - dx);
            bullets.push({ x: dx, y: dy, vx: Math.cos(ta) * 820, vy: Math.sin(ta) * 820, dmg: 15 + p.lv, life: 0.7, pierce: 0, hit: new Set(), from: 'd', r: 3.2, color: '#53e0d4', crit: 0, chainP: 0 });
            if (i === 0) sfx('drone');
          }
        }
      }
    }

    // 相机
    cam.x += (p.x - cam.x) * Math.min(1, dt * 7);
    cam.y += (p.y - cam.y) * Math.min(1, dt * 7);
    cam.x = W >= WORLD_W ? WORLD_W / 2 : clamp(cam.x, W / 2, WORLD_W - W / 2);
    cam.y = H >= WORLD_H ? WORLD_H / 2 : clamp(cam.y, H / 2, WORLD_H - H / 2);

    // 敌人 AI
    for (const e of enemies) {
      if (e.dead) continue;
      e.flash = Math.max(0, e.flash - dt); e.hitCd = Math.max(0, e.hitCd - dt);
      e.shieldDown = Math.max(0, (e.shieldDown || 0) - dt);
      if (e.burnT > 0) {
        e.burnT -= dt; e.burnTick -= dt;
        if (e.burnTick <= 0) { e.burnTick = 0.5; damageEnemy(e, e.burnDps * 0.5, 0, 0, false, true); }
        if (e.dead) continue;
      }
      if (e.stun > 0) { e.stun -= dt; continue; }
      const dx = p.x - e.x, dy = p.y - e.y, dist = Math.hypot(dx, dy) || 1;
      const nx = dx / dist, ny = dy / dist;
      if (!(e.type === 'boss' && e.state === 'aim' && e.t >= 0.65)) e.angle = Math.atan2(dy, dx);

      if (e.type === 'raider') {
        e.x += nx * e.speed * dt; e.y += ny * e.speed * dt;
        if (dist < e.r + p.r + 6 && e.hitCd <= 0) { hurtPlayer(e.dmg); e.hitCd = 0.8; }
      } else if (e.type === 'hound') {
        e.t += dt;
        if (e.state === 'chase') {
          e.x += nx * e.speed * dt; e.y += ny * e.speed * dt;
          if (dist < 265 && e.cd <= 0) { e.state = 'windup'; e.t = 0; e.tx = nx; e.ty = ny; }
        } else if (e.state === 'windup') {
          e.tx = nx; e.ty = ny;
          if (e.t > 0.42) { e.state = 'lunge'; e.t = 0; sfx('dash'); }
        } else if (e.state === 'lunge') {
          e.x += e.tx * 540 * dt; e.y += e.ty * 540 * dt;
          if (dist < e.r + p.r + 8 && e.hitCd <= 0) { hurtPlayer(e.dmg + 3); e.hitCd = 1; }
          if (e.t > 0.3) { e.state = 'chase'; e.cd = 2.2; e.t = 0; }
        }
        e.cd -= dt;
      } else if (e.type === 'spitter') {
        let sx = 0, sy = 0;
        if (dist > 330) { sx = nx; sy = ny; } else if (dist < 215) { sx = -nx; sy = -ny; }
        else { sx = -ny * 0.5; sy = nx * 0.5; }
        e.x += sx * e.speed * dt; e.y += sy * e.speed * dt;
        e.cd -= dt;
        if (e.cd <= 0 && dist < 640) {
          e.cd = 2.4 + Math.random() * 0.5;
          bullets.push({ x: e.x + nx * 18, y: e.y + ny * 18, vx: nx * 270, vy: ny * 270, dmg: e.dmg, life: 3, pierce: 0, hit: new Set(), from: 'e', r: 7, color: '#baff3d' });
        }
        if (dist < e.r + p.r + 4 && e.hitCd <= 0) { hurtPlayer(8); e.hitCd = 1; }
      } else if (e.type === 'shielder') {
        e.x += nx * e.speed * dt; e.y += ny * e.speed * dt;
        if (dist < e.r + p.r + 6 && e.hitCd <= 0) { hurtPlayer(e.dmg); e.hitCd = 1.1; }
      } else if (e.type === 'mortar') {
        let sx = 0, sy = 0;
        if (dist > 520) { sx = nx; sy = ny; } else if (dist < 290) { sx = -nx; sy = -ny; } else { sx = -ny * 0.6; sy = nx * 0.6; }
        e.x += sx * e.speed * dt; e.y += sy * e.speed * dt;
        e.cd -= dt;
        if (e.cd <= 0 && dist < 820) {
          e.cd = 3.9 + Math.random() * 0.8;
          strikeZones.push({ x: p.x + (Math.random() - 0.5) * 36, y: p.y + (Math.random() - 0.5) * 36, r: 64, t: 0, delay: 1.45, dmg: e.dmg + 4, color: '#ff6a2b', kind: 'mortar', sx: e.x, sy: e.y });
          spawnParticles(e.x, e.y - 14, 8, '#ffae5c', 120, 0.3, 3);
        }
        if (dist < e.r + p.r + 4 && e.hitCd <= 0) { hurtPlayer(9); e.hitCd = 1; }
      } else if (e.type === 'bomber') {
        if (e.state === 'fuse') {
          e.t += dt;
          e.x += nx * e.speed * 0.22 * dt; e.y += ny * e.speed * 0.22 * dt;
          if (e.t >= 0.62) { killEnemy(e, true); continue; }
        } else {
          e.x += nx * e.speed * dt; e.y += ny * e.speed * dt;
          if (dist < e.r + p.r + 50) { e.state = 'fuse'; e.t = 0; spawnRing(e.x, e.y, '#ff9b1e', 48, 0.25); }
        }
      } else if (e.type === 'boss') {
        if (e.state === 'chase') {
          e.x += nx * e.speed * dt; e.y += ny * e.speed * dt;
          e.patternCd -= dt;
          if (e.patternCd <= 0) {
            const seq = bossCount >= 3 ? [0, 3, 1, 4, 2] : (bossCount >= 2 ? [0, 3, 1, 2] : [0, 1, 2]);
            const modeIdx = seq[e.pattern % seq.length]; e.pattern++; e.patternCd = 4.2;
            if (modeIdx === 0) {
              const cnt = 20, off = Math.random() * Math.PI;
              for (let k = 0; k < cnt; k++) {
                const a = off + (k / cnt) * Math.PI * 2;
                bullets.push({ x: e.x + Math.cos(a) * 40, y: e.y + Math.sin(a) * 40, vx: Math.cos(a) * 235, vy: Math.sin(a) * 235, dmg: 14, life: 4.2, pierce: 0, hit: new Set(), from: 'e', r: 7, color: '#ff7b3b' });
              }
              spawnRing(e.x, e.y, '#ff7b3b', 120, 0.35); sfx('boom');
            } else if (modeIdx === 1) { e.state = 'aim'; e.t = 0; e.tx = nx; e.ty = ny; }
            else if (modeIdx === 3) { e.state = 'spiral'; e.t = 0; e.spiralA = Math.random() * Math.PI * 2; e.fireAcc = 0; announce('敌方弹幕织网 // 螺旋弹链', '寻找弹幕缝隙穿插走位 · 或用冲刺无敌帧穿过', '#ff7b3b'); }
            else if (modeIdx === 4) { e.state = 'slamAim'; e.t = 0; e.tx = p.x; e.ty = p.y; sfx('alarm'); }
            else {
              for (let k = 0; k < 5; k++) {
                const a = (k / 5) * Math.PI * 2;
                spawnEnemy(k % 2 ? 'hound' : 'raider', { x: e.x + Math.cos(a) * 78, y: e.y + Math.sin(a) * 78 });
              }
              announce('敌方增援投放', '「牧羊人」释放了掠夺者无人机群', '#ff7b3b');
            }
          }
        } else if (e.state === 'spiral') {
          e.t += dt; e.fireAcc += dt;
          e.x += nx * e.speed * 0.4 * dt; e.y += ny * e.speed * 0.4 * dt;
          while (e.fireAcc >= 0.1) {
            e.fireAcc -= 0.1; e.spiralA += 0.25;
            for (let k = 0; k < 3; k++) {
              const a = e.spiralA + (k * Math.PI * 2) / 3;
              bullets.push({ x: e.x + Math.cos(a) * 42, y: e.y + Math.sin(a) * 42, vx: Math.cos(a) * 275, vy: Math.sin(a) * 275, dmg: 13, life: 4.2, pierce: 0, hit: new Set(), from: 'e', r: 6.5, color: '#ff7b3b' });
            }
          }
          if (e.t >= 2.3) { e.state = 'chase'; e.patternCd = 2.5; }
        } else if (e.state === 'slamAim') {
          e.t += dt;
          if (e.t < 0.38) { e.tx = p.x; e.ty = p.y; }
          if (e.t >= 0.86) {
            e.x = e.tx; e.y = e.ty; circleRectResolve(e);
            explodeAt(e.x, e.y, 132, 0, 24, '#ff5a1f');
            for (let k = 0; k < 16; k++) {
              const a = (k / 16) * Math.PI * 2;
              bullets.push({ x: e.x + Math.cos(a) * 36, y: e.y + Math.sin(a) * 36, vx: Math.cos(a) * 300, vy: Math.sin(a) * 300, dmg: 13, life: 3.5, pierce: 0, hit: new Set(), from: 'e', r: 6.5, color: '#ff7b3b' });
            }
            shake = Math.max(shake, 16);
            e.state = 'chase'; e.patternCd = 2.4;
          }
        } else if (e.state === 'aim') {
          e.t += dt;
          if (e.t < 0.65) { e.tx = nx; e.ty = ny; e.angle = Math.atan2(dy, dx); }
          if (e.t >= 1.05) { e.state = 'charge'; e.t = 0; sfx('dash'); }
        } else if (e.state === 'charge') {
          e.t += dt;
          const ox = e.x, oy = e.y;
          e.x += e.tx * 820 * dt; e.y += e.ty * 820 * dt;
          circleRectResolve(e);
          if (Math.hypot(e.x - ox, e.y - oy) < 2) e.t += 0.15;
          if (dist < e.r + p.r + 12 && e.hitCd <= 0) { hurtPlayer(e.dmg + 8); e.hitCd = 0.8; }
          if (e.t > 0.55) { e.state = 'chase'; e.patternCd = 2.4; shake = Math.max(shake, 8); spawnRing(e.x, e.y, '#ff6a2b', 90, 0.35); }
        }
        if (e.state !== 'charge' && dist < e.r + p.r + 6 && e.hitCd <= 0) { hurtPlayer(18); e.hitCd = 1; }
      }
      circleRectResolve(e);
    }

    // 敌人分离
    for (let i = 0; i < enemies.length; i++) {
      const a = enemies[i]; if (a.dead) continue;
      for (let j = i + 1; j < enemies.length; j++) {
        const b = enemies[j]; if (b.dead) continue;
        const dx = b.x - a.x, dy = b.y - a.y, minD = a.r + b.r;
        if (Math.abs(dx) > minD || Math.abs(dy) > minD) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 > 0 && d2 < minD * minD) {
          const d = Math.sqrt(d2), push = (minD - d) * 0.3;
          const px2 = (dx / d) * push, py2 = (dy / d) * push;
          const wa = (a.type === 'boss' || a.type === 'shielder') ? 0.2 : 1, wb = (b.type === 'boss' || b.type === 'shielder') ? 0.2 : 1;
          a.x -= px2 * wa; a.y -= py2 * wa; b.x += px2 * wb; b.y += py2 * wb;
        }
      }
    }

    // 子弹
    for (const b of bullets) {
      b.life -= dt; b.x += b.vx * dt; b.y += b.vy * dt;
      if (b.life <= 0 || b.x < 10 || b.x > WORLD_W - 10 || b.y < 10 || b.y > WORLD_H - 10) {
        if (b.sing && !b.dead) explodeAt(b.x, b.y, 120, b.dmg * 2.8, 0, '#53e0d4', 52);
        b.dead = true; continue;
      }
      if (pointInObstacle(b.x, b.y)) {
        if (b.sing && !b.dead) explodeAt(b.x, b.y, 110, b.dmg * 2.4, 0, '#53e0d4', 45);
        b.dead = true; spawnParticles(b.x, b.y, 4, '#9c9484', 110, 0.25, 2); continue;
      }
      if (b.from === 'e') {
        if (Math.hypot(b.x - p.x, b.y - p.y) < p.r + b.r) { b.dead = true; hurtPlayer(b.dmg); }
      } else {
        for (const e of enemies) {
          if (e.dead || b.hit.has(e.id)) continue;
          const rr = e.r + b.r;
          if (Math.abs(b.x - e.x) > rr || Math.abs(b.y - e.y) > rr) continue;
          if ((b.x - e.x) ** 2 + (b.y - e.y) ** 2 < rr * rr) {
            b.hit.add(e.id);
            const crit = Math.random() < b.crit;
            const dmg = b.dmg * (crit ? 2 : 1);
            const bl = Math.hypot(b.vx, b.vy) || 1;
            let dealt = dmg;
            // 正面能量盾：正面子弹大幅减伤（绕后 / 脉冲雷 / 溅射可克制）
            if ((e.type === 'shielder' || e.affix === 'shield') && (e.shieldDown || 0) <= 0) {
              const bAng = Math.atan2(b.vy, b.vx);
              const dAng = Math.atan2(Math.sin(bAng - e.angle), Math.cos(bAng - e.angle));
              if (Math.abs(dAng) > Math.PI - 1.22) {
                dealt = dmg * 0.2;
                spawnParticles(e.x + Math.cos(e.angle) * e.r, e.y + Math.sin(e.angle) * e.r, 6, '#53e0d4', 170, 0.22, 2.5);
              }
            }
            damageEnemy(e, dealt, (b.vx / bl) * (b.sing ? 1.5 : 5), (b.vy / bl) * (b.sing ? 1.5 : 5), crit);
            spawnParticles(b.x, b.y, 5, b.color, 180, 0.25, 2.5);
            if (b.from === 'p') {
              if (b.hive && firePools.length < 44 && Math.random() < 0.24) {
                firePools.push({ x: e.x, y: e.y, r: 54, life: 3.2, tick: 0, dps: st.dmg * 1.9 });
              }
              if (b.dragon) {
                e.burnT = Math.max(e.burnT || 0, 2.6);
                e.burnDps = Math.max(e.burnDps || 0, dmg * 0.6);
                e.burnTick = Math.min(e.burnTick || 0.2, 0.2);
                spawnRing(b.x, b.y, '#ff8b3d', 40, 0.18);
                for (const o of enemies) {
                  if (o.dead || o === e) continue;
                  if (Math.hypot(o.x - b.x, o.y - b.y) < 44 + o.r) {
                    o.burnT = Math.max(o.burnT || 0, 2.2); o.burnDps = Math.max(o.burnDps || 0, dmg * 0.4);
                    damageEnemy(o, dmg * 0.28, 0, 0, false, true);
                  }
                }
              }
              if (p.mods.explosive > 0) {
                const rad = 62 + p.mods.explosive * 12;
                spawnRing(b.x, b.y, '#ff7b2b', rad, 0.25);
                for (const o of enemies) {
                  if (o.dead || o === e) continue;
                  if (Math.hypot(o.x - b.x, o.y - b.y) < rad + o.r) damageEnemy(o, dmg * 0.42, 0, 0, false);
                }
              }
              if (b.chainP > 0 && Math.random() < b.chainP) triggerChain(e, dmg);
            }
            if (b.sing) {
              b.hits = (b.hits || 0) + 1;
              if (b.hits >= 6) { explodeAt(b.x, b.y, 128, b.dmg * 3.2, 0, '#53e0d4', 58); b.dead = true; break; }
              b.dmg *= 0.94;
            } else if (b.pierce > 0) { b.pierce--; b.dmg *= 0.88; } else { b.dead = true; break; }
          }
        }
      }
    }
    bullets = bullets.filter(b => !b.dead);
    enemies = enemies.filter(e => !e.dead);

    // 掉落拾取
    for (const g of gems) {
      g.vx *= Math.exp(-6 * dt); g.vy *= Math.exp(-6 * dt);
      const dx = p.x - g.x, dy = p.y - g.y, d = Math.hypot(dx, dy) || 1;
      const mr = st.magnetR * (g.kind === 'xp' ? 1 : 1.15);
      if (d < mr) { const pull = 720 * (1.2 - d / (mr * 1.5)); g.vx += (dx / d) * pull * dt * 8; g.vy += (dy / d) * pull * dt * 8; }
      g.x += g.vx * dt; g.y += g.vy * dt;
      if (d < p.r + g.r + 8) {
        g.dead = true;
        if (g.kind === 'xp') { p.xp += g.val * (1 + p.mods.magnet * 0.15); sfx('pickup'); }
        else if (g.kind === 'hp') { p.hp = Math.min(p.maxHp, p.hp + g.val * opCfg.medMul); sfx('hp'); dmgText(p.x, p.y - 24, '+' + Math.round(g.val * opCfg.medMul), '#4de2b3', true); }
        else { p.scrap += g.val; gainUlt(0.6); }
      }
    }
    gems = gems.filter(g => !g.dead);

    // 撤离模式目标推进（可能触发胜利）
    updateExtract(dt);
    if (state !== 'playing') { renderLastFrameFX(dt); return; }

    while (p.xp >= p.xpNext) { p.xp -= p.xpNext; p.lv++; p.xpNext = Math.floor(p.xpNext * 1.24 + 5); pendingLv++; }
    if (pendingLv > 0 && state === 'playing') openLevelUp();

    renderLastFrameFX(dt);
    hudTimer -= dt;
    if (hudTimer <= 0) { hudTimer = 0.06; updateHUD(false); }
  }

  function renderLastFrameFX(dt) {
    for (const q of particles) {
      q.life -= dt;
      if (q.type === 'spark' || q.type === 'text') { q.x += q.vx * dt; q.y += q.vy * dt; q.vx *= 0.94; if (q.type === 'spark') q.vy *= 0.94; }
    }
    particles = particles.filter(q => q.life > 0);
    for (const a of arcs) a.life -= dt;
    arcs = arcs.filter(a => a.life > 0);
    for (const a of afterimages) a.life -= dt;
    afterimages = afterimages.filter(a => a.life > 0);
  }

  /* ================= HUD & 小地图 ================= */
  function updateHUD(force) {
    if (!player) return;
    const p = player, st = stats();
    $('hp-fill').style.width = `${Math.max(0, (p.hp / p.maxHp) * 100)}%`;
    $('hp-text').textContent = `${Math.ceil(p.hp)} / ${p.maxHp}`;
    $('sh-fill').style.width = `${p.maxSh ? (p.sh / p.maxSh) * 100 : 0}%`;
    $('xp-fill').style.width = `${Math.min(100, (p.xp / p.xpNext) * 100)}%`;
    $('hud-lv').textContent = `LV.${p.lv}`;
    $('hud-wave').textContent = String(wave).padStart(2, '0');
    $('hud-kills').textContent = p.kills;
    $('hud-time').textContent = fmtTime(elapsed);
    $('hud-scrap').textContent = p.scrap;

    const dashRatio = p.dashCd > 0 ? p.dashCd / st.dashMax : 0;
    $('chip-dash').classList.toggle('cooling', dashRatio > 0);
    $('dash-cd').style.width = `${dashRatio * 100}%`;
    const nadeRatio = p.nadeCd > 0 ? p.nadeCd / st.nadeMax : 0;
    $('chip-nade').classList.toggle('cooling', nadeRatio > 0);
    $('nade-cd').style.width = `${nadeRatio * 100}%`;

    $('ammo-text').textContent = p.ultActive > 0 ? '∞ 超载' : (p.reload > 0 ? '换弹' : `${p.ammo}/${st.maxAmmo}`);
    $('reload-fill').style.width = p.reload > 0 ? `${(1 - p.reload / st.reloadMax) * 100}%` : '0%';

    if (p.evolved) {
      $('hud-wname').textContent = '★ ' + EVOLVES[weapon.id].short;
      $('hud-wname').classList.add('evo');
    }
    $('ult-fill').style.width = `${p.ultActive > 0 ? (p.ultActive / 6.5) * 100 : p.ult}%`;
    $('chip-ult').classList.toggle('ready', p.ult >= 100 && p.ultActive <= 0);
    $('chip-ult').classList.toggle('active', p.ultActive > 0);
    $('ult-label').textContent = p.ultActive > 0 ? `超载 ${p.ultActive.toFixed(1)}s` : (p.ult >= 100 ? '超载就绪' : `超载 ${Math.floor(p.ult)}%`);
    const tUlt = $('tbtn-ult');
    tUlt.classList.toggle('ready', p.ult >= 100 && p.ultActive <= 0);
    tUlt.textContent = p.ultActive > 0 ? '超载中' : (p.ult >= 100 ? '超载!' : `超载 ${Math.floor(p.ult)}%`);
    $('hud-event-sub').textContent = activeEvent ? `⚠ ${activeEvent.name} · 剩余 ${Math.max(0, Math.ceil(activeEvent.dur - activeEvent.t))}s` : '';

    const boss = enemies.find(e => e.type === 'boss' && !e.dead);
    $('hud-boss').hidden = !boss;
    if (boss) $('boss-fill').style.width = `${Math.max(0, (boss.hp / boss.maxHp) * 100)}%`;

    if (mode === 'extract' && extractData) {
      for (let i = 0; i < 3; i++) {
        const b = extractData.beacons[i];
        const el = $(`frag-${i + 1}`);
        el.classList.toggle('got', b.taken);
        el.textContent = b.taken ? `源核 ${i + 1} ✓` : (b.progress > 0.05 ? `${Math.floor(b.progress * 100)}%` : `源核 ${i + 1}`);
      }
      $('obj-text').textContent = extractData.phase === 'beacons'
        ? `目标：夺取源核信标 (${extractData.takenCount}/3)`
        : '目标：进入绿色撤离光柱坚守 8 秒！';
    }

    drawMinimap();
  }

  function drawMinimap() {
    const mw = miniCanvas.width, mh = miniCanvas.height;
    const sx = mw / WORLD_W, sy = mh / WORLD_H;
    mctx.fillStyle = '#0d1714'; mctx.fillRect(0, 0, mw, mh);
    mctx.fillStyle = 'rgba(120,130,120,0.32)';
    for (const o of obstacles) mctx.fillRect(o.x * sx, o.y * sy, Math.max(2, o.w * sx), Math.max(2, o.h * sy));

    // 网格线
    mctx.strokeStyle = 'rgba(83,224,212,0.08)'; mctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      mctx.beginPath(); mctx.moveTo((mw / 4) * i, 0); mctx.lineTo((mw / 4) * i, mh); mctx.stroke();
      mctx.beginPath(); mctx.moveTo(0, (mh / 4) * i); mctx.lineTo(mw, (mh / 4) * i); mctx.stroke();
    }

    // 目标
    if (extractData) {
      for (const b of extractData.beacons) {
        mctx.fillStyle = b.taken ? 'rgba(245,184,30,0.35)' : '#ffd34d';
        mctx.beginPath(); mctx.arc(b.x * sx, b.y * sy, b.taken ? 3 : 5, 0, Math.PI * 2); mctx.fill();
        if (!b.taken) { mctx.strokeStyle = 'rgba(255,211,77,0.45)'; mctx.stroke(); }
      }
      if (extractData.zone) {
        const z = extractData.zone;
        mctx.strokeStyle = '#4de2b3'; mctx.lineWidth = 2;
        mctx.beginPath(); mctx.arc(z.x * sx, z.y * sy, 8, 0, Math.PI * 2); mctx.stroke();
        mctx.fillStyle = 'rgba(77,226,179,0.4)'; mctx.beginPath(); mctx.arc(z.x * sx, z.y * sy, 6, 0, Math.PI * 2); mctx.fill();
      }
    }

    // 补给舱
    for (const c of supplyCrates) {
      mctx.fillStyle = '#4de2b3';
      mctx.fillRect(c.x * sx - 3.2, c.y * sy - 3.2, 6.4, 6.4);
    }

    // 敌人
    for (const e of enemies) {
      if (e.dead) continue;
      mctx.fillStyle = e.type === 'boss' ? '#ff8b1f' : (e.elite ? '#e06bff' : (e.type === 'bomber' ? '#ffb82e' : 'rgba(255,70,50,0.85)'));
      const r = e.type === 'boss' ? 3.8 : (e.elite ? 2.6 : 1.6);
      mctx.beginPath(); mctx.arc(e.x * sx, e.y * sy, r, 0, Math.PI * 2); mctx.fill();
    }

    // 玩家与视野朝向
    if (player) {
      const px = player.x * sx, py = player.y * sy;
      mctx.fillStyle = 'rgba(83,224,212,0.16)';
      mctx.beginPath(); mctx.moveTo(px, py);
      mctx.arc(px, py, 13, player.angle - 0.5, player.angle + 0.5); mctx.closePath(); mctx.fill();
      mctx.fillStyle = '#ffffff';
      mctx.beginPath(); mctx.arc(px, py, 3.2, 0, Math.PI * 2); mctx.fill();
    }
    mctx.strokeStyle = 'rgba(83,224,212,0.3)'; mctx.lineWidth = 2; mctx.strokeRect(1, 1, mw - 2, mh - 2);
  }

  /* ================= 渲染 ================= */
  function drawPoly(points, fill, stroke, lw = 2) {
    ctx.beginPath(); ctx.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
  }

  function drawBeaconWorld(b, time) {
    ctx.save(); ctx.translate(b.x, b.y);
    const pulse = 0.5 + 0.5 * Math.sin(time * 3 + b.id);
    // 地面信标底座光环
    ctx.strokeStyle = b.taken ? 'rgba(245,184,30,0.35)' : '#f5b81e';
    ctx.lineWidth = 3; ctx.setLineDash([12, 8]);
    ctx.beginPath(); ctx.arc(0, 0, 56, time * 0.4, time * 0.4 + Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    if (!b.taken) {
      const grd = ctx.createRadialGradient(0, 0, 4, 0, 0, 90);
      grd.addColorStop(0, `rgba(245,184,30,${0.22 + pulse * 0.15})`); grd.addColorStop(1, 'rgba(245,184,30,0)');
      ctx.fillStyle = grd; ctx.beginPath(); ctx.arc(0, 0, 90, 0, Math.PI * 2); ctx.fill();
      // 冲天光柱
      const bg = ctx.createLinearGradient(0, 0, 0, -340);
      bg.addColorStop(0, 'rgba(245,184,30,0.35)'); bg.addColorStop(1, 'rgba(245,184,30,0)');
      ctx.fillStyle = bg; ctx.beginPath(); ctx.moveTo(-14, 0); ctx.lineTo(-3, -340); ctx.lineTo(3, -340); ctx.lineTo(14, 0); ctx.closePath(); ctx.fill();
    }
    // 立体信标水晶/柱
    ctx.fillStyle = b.taken ? '#4a3f24' : '#1e2229';
    ctx.strokeStyle = b.taken ? '#8f7529' : '#ffd75e'; ctx.lineWidth = 2.5;
    drawPoly([[-14, 10], [-9, -26], [0, -36], [9, -26], [14, 10], [0, 18]], ctx.fillStyle, ctx.strokeStyle, 2.5);
    ctx.fillStyle = b.taken ? 'rgba(255,215,94,0.5)' : '#ffe08a';
    ctx.beginPath(); ctx.arc(0, -12, 6 + pulse * 2, 0, Math.PI * 2); ctx.fill();

    // 进度环（正在夺取时）
    if (!b.taken && b.progress > 0.01) {
      ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.arc(0, 0, 64, -Math.PI / 2, -Math.PI / 2 + b.progress * Math.PI * 2); ctx.stroke();
    }

    // 顶部标签
    ctx.font = 'bold 12px "Microsoft YaHei", sans-serif'; ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(-48, -78, 96, 20);
    ctx.fillStyle = b.taken ? '#9b8d65' : '#ffd75e';
    ctx.fillText(b.taken ? '已夺取' : `源核信标 0${b.id}`, 0, -63);
    ctx.restore();
  }

  function drawExtractZone(z, time) {
    ctx.save(); ctx.translate(z.x, z.y);
    // 绿光地面
    const grd = ctx.createRadialGradient(0, 0, 10, 0, 0, z.r + 40);
    grd.addColorStop(0, 'rgba(77,226,179,0.22)'); grd.addColorStop(1, 'rgba(77,226,179,0.02)');
    ctx.fillStyle = grd; ctx.beginPath(); ctx.arc(0, 0, z.r + 40, 0, Math.PI * 2); ctx.fill();

    ctx.strokeStyle = '#4de2b3'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(0, 0, z.r, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([18, 12]); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, z.r - 12, -time, Math.PI * 2 - time); ctx.stroke();
    ctx.setLineDash([]);

    // 升空光柱
    const bg = ctx.createLinearGradient(0, 0, 0, -420);
    bg.addColorStop(0, 'rgba(77,226,179,0.36)'); bg.addColorStop(1, 'rgba(77,226,179,0)');
    ctx.fillStyle = bg;
    ctx.beginPath(); ctx.moveTo(-z.r * 0.75, 0); ctx.lineTo(-z.r * 0.4, -420); ctx.lineTo(z.r * 0.4, -420); ctx.lineTo(z.r * 0.75, 0); ctx.closePath(); ctx.fill();

    if (z.progress > 0.01) {
      ctx.strokeStyle = '#baffd8'; ctx.lineWidth = 7;
      ctx.beginPath(); ctx.arc(0, 0, z.r + 10, -Math.PI / 2, -Math.PI / 2 + z.progress * Math.PI * 2); ctx.stroke();
    }
    ctx.font = 'bold 14px "Microsoft YaHei", sans-serif'; ctx.textAlign = 'center';
    ctx.fillStyle = '#baffd8';
    ctx.fillText('撤离点 EXTRACTION', 0, -24);
    ctx.restore();
  }

  function drawEnemy(e, time) {
    ctx.save(); ctx.translate(e.x, e.y);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath(); ctx.ellipse(3, e.r * 0.55, e.r * 1.05, e.r * 0.6, 0, 0, Math.PI * 2); ctx.fill();
    ctx.rotate(e.angle);
    const baseCol = e.flash > 0 ? '#ffffff' : null;

    if (e.type === 'raider') {
      const c = baseCol || (e.elite ? '#a8322d' : '#8e3b26');
      drawPoly([[-12, -14], [12, -16], [17, 0], [12, 16], [-12, 14], [-17, 0]], c, '#1d0d09', 2);
      drawPoly([[8, -20], [30, -26], [26, -16], [10, -12]], baseCol || '#d9c4a3', '#1d0d09', 1.5);
      drawPoly([[8, 20], [28, 24], [24, 14], [10, 12]], baseCol || '#d9c4a3', '#1d0d09', 1.5);
      ctx.fillStyle = baseCol || '#ff4a2b'; ctx.fillRect(4, -7, 8, 14);
    } else if (e.type === 'hound') {
      if (e.state === 'windup') {
        ctx.save(); ctx.rotate(-e.angle);
        ctx.strokeStyle = 'rgba(255,120,40,0.7)'; ctx.lineWidth = 2; ctx.setLineDash([6, 6]);
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(e.angle) * 200, Math.sin(e.angle) * 200); ctx.stroke();
        ctx.restore();
      }
      ctx.translate(0, e.state === 'windup' ? (Math.random() - 0.5) * 3 : 0);
      drawPoly([[16, 0], [-6, -11], [-16, -7], [-10, 0], [-16, 7], [-6, 11]], baseCol || '#7b7f2c', '#1a1b08', 2);
      ctx.fillStyle = baseCol || '#e6ff4a'; ctx.fillRect(5, -5, 5, 3); ctx.fillRect(5, 2, 5, 3);
    } else if (e.type === 'spitter') {
      ctx.fillStyle = baseCol || '#4e6e25';
      ctx.beginPath(); ctx.arc(0, 0, 14, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#1a260b'; ctx.lineWidth = 3; ctx.stroke();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + time * 0.5;
        ctx.strokeStyle = baseCol || '#9bd13c'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(Math.cos(a) * 10, Math.sin(a) * 10); ctx.lineTo(Math.cos(a) * 20, Math.sin(a) * 20); ctx.stroke();
      }
      ctx.fillStyle = baseCol || (e.cd < 0.4 ? '#e8ff70' : '#baff3d');
      ctx.beginPath(); ctx.arc(4, 0, e.cd < 0.4 ? 7 : 5, 0, Math.PI * 2); ctx.fill();
    } else if (e.type === 'shielder') {
      drawPoly([[-15, -16], [12, -18], [20, -10], [20, 10], [12, 18], [-15, 16], [-20, 0]], baseCol || '#415c73', '#101a24', 2.5);
      ctx.fillStyle = baseCol || '#ff8b3d'; ctx.fillRect(6, -10, 6, 20);
      ctx.fillStyle = '#1c2833'; ctx.fillRect(-10, -6, 10, 12);
      // 正面能量护盾
      if (e.shieldDown <= 0) {
        ctx.fillStyle = 'rgba(83,224,212,0.18)';
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, e.r + 12, -1.15, 1.15); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = '#53e0d4'; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(0, 0, e.r + 11, -1.12, 1.12); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(0, 0, e.r + 13, -1.05, 1.05); ctx.stroke();
      } else {
        ctx.strokeStyle = 'rgba(83,224,212,0.22)'; ctx.lineWidth = 2; ctx.setLineDash([4, 6]);
        ctx.beginPath(); ctx.arc(0, 0, e.r + 11, -1.1, 1.1); ctx.stroke(); ctx.setLineDash([]);
      }
    } else if (e.type === 'mortar') {
      ctx.strokeStyle = '#2a241a'; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.moveTo(-6, -8); ctx.lineTo(-22, -20); ctx.moveTo(-6, 8); ctx.lineTo(-22, 20); ctx.moveTo(-10, 0); ctx.lineTo(-24, 0); ctx.stroke();
      ctx.fillStyle = baseCol || '#5c523c'; ctx.beginPath(); ctx.arc(0, 0, 16, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#1d1912'; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.fillStyle = baseCol || '#7b6d4e'; ctx.fillRect(-4, -8, 28, 16);
      ctx.fillStyle = e.cd < 0.6 ? '#ffcf5a' : '#ff6a2b'; ctx.fillRect(20, -6, 5, 12);
    } else if (e.type === 'bomber') {
      const fusing = e.state === 'fuse';
      const blink = fusing && Math.floor(time * 22) % 2 === 0;
      if (fusing) {
        const pRatio = Math.min(1, e.t / 0.62);
        ctx.save(); ctx.rotate(-e.angle);
        ctx.strokeStyle = `rgba(255,120,30,${0.35 + pRatio * 0.5})`; ctx.lineWidth = 2; ctx.setLineDash([6, 5]);
        ctx.beginPath(); ctx.arc(0, 0, 104, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = `rgba(255,90,20,${0.08 + pRatio * 0.18})`;
        ctx.beginPath(); ctx.arc(0, 0, 104 * pRatio, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
      drawPoly([[15, 0], [5, -12], [-11, -10], [-14, 0], [-11, 10], [5, 12]], blink ? '#ffffff' : (fusing ? '#ff9b1e' : '#b85a1e'), '#231006', 2);
      ctx.fillStyle = blink ? '#ff3b3b' : '#ffd34d';
      ctx.beginPath(); ctx.arc(2, 0, fusing ? 6 : 4.5, 0, Math.PI * 2); ctx.fill();
    } else if (e.type === 'boss') {
      ctx.save(); ctx.rotate(-e.angle);
      ctx.strokeStyle = 'rgba(255,59,59,0.45)'; ctx.lineWidth = 2; ctx.setLineDash([10, 8]);
      ctx.beginPath(); ctx.arc(0, 0, 58 + Math.sin(time * 5) * 4, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
      if (e.state === 'aim') {
        ctx.save();
        ctx.rotate(Math.atan2(e.ty, e.tx) - e.angle);
        const pulse = 0.22 + 0.2 * Math.sin(time * 30);
        ctx.fillStyle = `rgba(255,40,30,${pulse})`; ctx.fillRect(0, -44, 520, 88);
        ctx.strokeStyle = 'rgba(255,80,60,0.85)'; ctx.lineWidth = 2; ctx.strokeRect(0, -44, 520, 88);
        ctx.restore();
      }
      drawPoly([[-38, -34], [34, -40], [48, -20], [48, 20], [34, 40], [-38, 34], [-46, 0]], baseCol || '#34343c', '#111116', 3);
      drawPoly([[-24, -26], [26, -28], [36, -14], [36, 14], [26, 28], [-24, 26]], baseCol || '#4d3c38', '#1b1412', 2);
      const coreG = ctx.createRadialGradient(0, 0, 2, 0, 0, 22);
      coreG.addColorStop(0, '#fff1c8'); coreG.addColorStop(0.5, '#ff5a1f'); coreG.addColorStop(1, 'rgba(255,90,31,0)');
      ctx.fillStyle = coreG; ctx.beginPath(); ctx.arc(0, 0, 22, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = baseCol || '#222229'; ctx.fillRect(14, -12, 38, 9); ctx.fillRect(14, 3, 38, 9);
    }

    if (e.affix && e.type !== 'boss') {
      ctx.rotate(-e.angle);
      const ac = e.affix === 'berserk' ? '#ff4a3d' : (e.affix === 'shield' ? '#53e0d4' : '#d96bff');
      ctx.strokeStyle = ac; ctx.lineWidth = 2; ctx.setLineDash([7, 5]);
      ctx.beginPath(); ctx.arc(0, 0, e.r + 9, time * 1.4, time * 1.4 + Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      ctx.rotate(e.angle);
    }

    if (e.burnT > 0) {
      ctx.fillStyle = 'rgba(255,130,30,0.55)';
      ctx.beginPath(); ctx.arc(Math.sin(time * 17) * 5, -e.r * 0.4, 5 + Math.sin(time * 23) * 2, 0, Math.PI * 2); ctx.fill();
    }

    if (e.stun > 0) {
      ctx.rotate(-e.angle);
      ctx.strokeStyle = 'rgba(83,224,212,0.85)'; ctx.lineWidth = 2.5;
      ctx.beginPath();
      for (let i = 0; i <= 8; i++) {
        const a = (i / 8) * Math.PI * 2, rr = e.r + 5 + (Math.random() - 0.5) * 6;
        if (i === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr); else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      ctx.stroke();
    }
    ctx.restore();

    if (e.type !== 'boss' && e.hp < e.maxHp) {
      const w = e.r * 2.2;
      ctx.fillStyle = 'rgba(0,0,0,0.65)'; ctx.fillRect(e.x - w / 2, e.y - e.r - 12, w, 4);
      ctx.fillStyle = '#ff5a1f'; ctx.fillRect(e.x - w / 2, e.y - e.r - 12, w * Math.max(0, e.hp / e.maxHp), 4);
    }
  }

  function drawPlayer(time) {
    const p = player;
    for (const a of afterimages) {
      ctx.save(); ctx.translate(a.x, a.y); ctx.rotate(a.angle);
      ctx.globalAlpha = (a.life / 0.24) * 0.45;
      drawPoly([[16, 0], [-12, -14], [-8, 0], [-12, 14]], '#53e0d4', null);
      ctx.restore();
    }

    // 无人机
    if (p.mods.drone > 0) {
      for (let i = 0; i < p.mods.drone; i++) {
        const a = p.droneAngle + (i * Math.PI * 2) / p.mods.drone;
        const dx = p.x + Math.cos(a) * 54, dy = p.y + Math.sin(a) * 54;
        ctx.strokeStyle = 'rgba(83,224,212,0.22)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(dx, dy); ctx.stroke();
        ctx.save(); ctx.translate(dx, dy); ctx.rotate(a + time * 4);
        drawPoly([[9, 0], [0, -7], [-9, 0], [0, 7]], '#1d3c40', '#53e0d4', 1.5);
        ctx.restore();
      }
    }

    // 超载激活状态光环
    if (p.ultActive > 0) {
      ctx.strokeStyle = 'rgba(83,224,212,0.8)'; ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.arc(p.x, p.y, 30 + Math.sin(time * 16) * 5, time * 3, time * 3 + Math.PI * 1.5); ctx.stroke();
      ctx.fillStyle = 'rgba(83,224,212,0.09)';
      ctx.beginPath(); ctx.arc(p.x, p.y, 44, 0, Math.PI * 2); ctx.fill();
    } else if (p.ult >= 100) {
      ctx.strokeStyle = `rgba(255,211,77,${0.4 + 0.3 * Math.sin(time * 7)})`; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(p.x, p.y, 27, 0, Math.PI * 2); ctx.stroke();
    }

    // 渡鸦增伤光环
    if (p.rallyBuff > 0) {
      ctx.strokeStyle = 'rgba(255,150,60,0.75)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(p.x, p.y, 26 + Math.sin(time * 12) * 3, 0, Math.PI * 2); ctx.stroke();
    }

    ctx.save(); ctx.translate(p.x, p.y);
    ctx.strokeStyle = p.dashCd <= 0 ? 'rgba(83,224,212,0.4)' : 'rgba(83,224,212,0.15)';
    ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, 23, 0, Math.PI * 2); ctx.stroke();

    if (p.invuln > 0 && Math.floor(time * 24) % 2 === 0) ctx.globalAlpha = 0.5;
    ctx.rotate(p.angle);

    // 武器外观（按所选武器长度与色彩微调）
    ctx.fillStyle = weapon.id === 'rail' ? '#22424a' : '#232830';
    ctx.fillRect(4, -5, weapon.barrel, 10);
    ctx.fillStyle = weapon.color; ctx.fillRect(weapon.barrel - 8, -3, 9, 2);
    if (weapon.id === 'shotgun') { ctx.fillStyle = '#4a2f22'; ctx.fillRect(14, -7, 14, 14); }

    // 身体（干员配色肩甲）
    drawPoly([[15, 0], [8, -14], [-10, -13], [-15, 0], [-10, 13], [8, 14]], '#cfd6dc', '#161b21', 2.5);
    ctx.fillStyle = opCfg.color;
    ctx.fillRect(-4, -14, 9, 5); ctx.fillRect(-4, 9, 9, 5);
    ctx.fillStyle = '#2d3540'; ctx.beginPath(); ctx.arc(2, 0, 8.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#53e0d4'; ctx.fillRect(5, -5, 4, 10);

    if (p.sh > 1) {
      ctx.strokeStyle = 'rgba(83,224,212,0.65)'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(0, 0, 21, -1.1, 1.1); ctx.stroke();
    }
    ctx.restore();
  }

  function renderWorld(now) {
    const time = now / 1000;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#111411'; ctx.fillRect(0, 0, W, H);
    if (!groundCanvas) return;

    const sx = (Math.random() - 0.5) * shake, sy = (Math.random() - 0.5) * shake;
    ctx.save();
    ctx.translate(Math.round(W / 2 - cam.x + sx), Math.round(H / 2 - cam.y + sy));
    ctx.drawImage(groundCanvas, 0, 0);

    // 信标与撤离区（世界层）
    if (extractData && state !== 'menu') {
      for (const b of extractData.beacons) drawBeaconWorld(b, time);
      if (extractData.zone) drawExtractZone(extractData.zone, time);
    }

    // 地面灼烧火域（超武效果）
    for (const f of firePools) {
      const a = Math.min(1, f.life / 0.8);
      ctx.fillStyle = `rgba(255,90,20,${0.16 * a})`;
      ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = `rgba(255,170,50,${0.45 * a})`; ctx.lineWidth = 2;
      ctx.setLineDash([10, 8]); ctx.beginPath(); ctx.arc(f.x, f.y, f.r * 0.85, time * 1.5, time * 1.5 + Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      for (let k = 0; k < 3; k++) {
        const fa = time * 2 + k * 2.1 + f.x;
        ctx.fillStyle = `rgba(255,${150 + Math.floor(Math.sin(time * 12 + k) * 50)},50,${0.45 * a})`;
        ctx.beginPath(); ctx.arc(f.x + Math.cos(fa) * f.r * 0.5, f.y + Math.sin(fa * 1.3) * f.r * 0.5, 6, 0, Math.PI * 2); ctx.fill();
      }
    }

    // 迫击炮与轰炸预警圈（含下落炮弹）
    for (const z of strikeZones) {
      const pRatio = Math.max(0, Math.min(1, z.t / z.delay));
      ctx.fillStyle = `rgba(255,60,40,${0.09 + pRatio * 0.18})`;
      ctx.beginPath(); ctx.arc(z.x, z.y, z.r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = z.color; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(z.x, z.y, z.r, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,220,180,0.75)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(z.x, z.y, z.r, -Math.PI / 2, -Math.PI / 2 + pRatio * Math.PI * 2); ctx.stroke();
      if (z.kind === 'mortar') {
        const u = 1 - pRatio;
        const mx = z.x * pRatio + (z.sx || z.x) * u, my = z.y * pRatio + (z.sy || z.y) * u - Math.sin(pRatio * Math.PI) * 160;
        ctx.fillStyle = 'rgba(0,0,0,0.4)'; ctx.beginPath(); ctx.ellipse(z.x * pRatio + (z.sx || z.x) * u, z.y * pRatio + (z.sy || z.y) * u, 6, 3, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#ffd34d'; ctx.beginPath(); ctx.arc(mx, my, 5, 0, Math.PI * 2); ctx.fill();
      }
    }

    // 空投补给舱（绿色光柱 + 箱体）
    for (const c of supplyCrates) {
      ctx.save(); ctx.translate(c.x, c.y);
      const pulse = 0.6 + 0.4 * Math.sin(time * 4);
      const grd = ctx.createLinearGradient(0, -300, 0, 0);
      grd.addColorStop(0, 'rgba(77,226,179,0)'); grd.addColorStop(1, 'rgba(77,226,179,0.32)');
      ctx.fillStyle = grd; ctx.fillRect(-26, -300, 52, 300);
      ctx.strokeStyle = 'rgba(77,226,179,0.75)'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(0, 0, 40 + pulse * 8, 0, Math.PI * 2); ctx.stroke();
      ctx.rotate(time * 0.9);
      ctx.strokeStyle = 'rgba(77,226,179,0.4)'; ctx.setLineDash([12, 10]);
      ctx.beginPath(); ctx.arc(0, 0, 52, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      ctx.rotate(-time * 0.9);
      ctx.fillStyle = '#1d352d'; ctx.fillRect(-20, -20, 40, 40);
      ctx.strokeStyle = '#4de2b3'; ctx.lineWidth = 3; ctx.strokeRect(-20, -20, 40, 40);
      ctx.fillStyle = '#4de2b3'; ctx.fillRect(-11, -3.5, 22, 7); ctx.fillRect(-3.5, -11, 7, 22);
      ctx.font = 'bold 11px "Microsoft YaHei", sans-serif'; ctx.textAlign = 'center';
      ctx.fillStyle = '#9effe2'; ctx.fillText('源核补给', 0, 68);
      ctx.restore();
    }

    // Boss 跃击震地预警圈
    for (const e of enemies) {
      if (e.type === 'boss' && e.state === 'slamAim' && !e.dead) {
        const r = 132, pr = Math.min(1, e.t / 0.86);
        ctx.save();
        ctx.fillStyle = `rgba(255,40,30,${0.14 + pr * 0.24})`;
        ctx.beginPath(); ctx.arc(e.tx, e.ty, r, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#ff3b3b'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(e.tx, e.ty, r, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(e.tx, e.ty, r * (1 - pr * 0.75), 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      }
    }

    // 掉落物
    for (const g of gems) {
      if (g.x < cam.x - W / 2 - 30 || g.x > cam.x + W / 2 + 30 || g.y < cam.y - H / 2 - 30 || g.y > cam.y + H / 2 + 30) continue;
      ctx.save(); ctx.translate(g.x, g.y + Math.sin(time * 5 + g.x) * 2);
      if (g.kind === 'xp') {
        ctx.fillStyle = 'rgba(186,255,61,0.18)'; ctx.beginPath(); ctx.arc(0, 0, 13, 0, Math.PI * 2); ctx.fill();
        drawPoly([[0, -g.r], [g.r * 0.7, 0], [0, g.r], [-g.r * 0.7, 0]], '#baff3d', '#efffcf', 1);
      } else if (g.kind === 'hp') {
        ctx.fillStyle = '#173b28'; ctx.fillRect(-9, -9, 18, 18);
        ctx.strokeStyle = '#4de2b3'; ctx.lineWidth = 1.5; ctx.strokeRect(-9, -9, 18, 18);
        ctx.fillStyle = '#4de2b3'; ctx.fillRect(-2.5, -6, 5, 12); ctx.fillRect(-6, -2.5, 12, 5);
      } else { ctx.fillStyle = '#f5b81e'; ctx.fillRect(-5, -5, 10, 10); }
      ctx.restore();
    }

    for (const e of enemies) {
      if (e.x < cam.x - W / 2 - 100 || e.x > cam.x + W / 2 + 100 || e.y < cam.y - H / 2 - 100 || e.y > cam.y + H / 2 + 100) continue;
      drawEnemy(e, time);
    }

    if (player && state !== 'ended') drawPlayer(time);

    // 子弹
    for (const b of bullets) {
      ctx.strokeStyle = b.color; ctx.lineWidth = b.beam ? b.r * 1.5 : b.r * 1.15; ctx.lineCap = 'round';
      ctx.beginPath();
      const l = b.from === 'e' ? 0.035 : (b.beam ? 0.055 : 0.028);
      ctx.moveTo(b.x, b.y); ctx.lineTo(b.x - b.vx * l, b.y - b.vy * l); ctx.stroke();
      ctx.lineCap = 'butt';
      if (b.from === 'e') { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(b.x, b.y, b.r * 0.45, 0, Math.PI * 2); ctx.fill(); }
    }

    for (const a of arcs) {
      ctx.globalAlpha = Math.max(0, a.life / a.max);
      ctx.strokeStyle = '#53e0d4'; ctx.lineWidth = 5; ctx.lineJoin = 'round';
      ctx.beginPath(); a.pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.stroke();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.stroke();
      ctx.globalAlpha = 1;
    }

    for (const q of particles) {
      const ratio = Math.max(0, q.life / q.max);
      ctx.globalAlpha = ratio;
      if (q.type === 'ring') {
        ctx.strokeStyle = q.color; ctx.lineWidth = 4 * ratio + 1;
        ctx.beginPath(); ctx.arc(q.x, q.y, q.size * (1 - ratio * 0.85), 0, Math.PI * 2); ctx.stroke();
      } else if (q.type === 'text') {
        ctx.font = `900 ${q.size}px Consolas, monospace`; ctx.textAlign = 'center';
        ctx.fillStyle = '#000'; ctx.fillText(q.text, q.x + 1.5, q.y + 1.5);
        ctx.fillStyle = q.color; ctx.fillText(q.text, q.x, q.y);
      } else if (q.type === 'flash') {
        ctx.fillStyle = q.color; ctx.beginPath(); ctx.arc(q.x, q.y, q.size, 0, Math.PI * 2); ctx.fill();
      } else { ctx.fillStyle = q.color; ctx.fillRect(q.x - q.size / 2, q.y - q.size / 2, q.size, q.size); }
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    // 屏幕暗角与受击反馈
    const nearWall = player && (player.x < 110 || player.x > WORLD_W - 110 || player.y < 110 || player.y > WORLD_H - 110);
    if (state === 'playing' && (nearWall || hitFlash > 0)) {
      const a = Math.max(hitFlash * 0.65, nearWall ? 0.1 + 0.07 * Math.sin(time * 8) : 0);
      const grd = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.65);
      grd.addColorStop(0, 'rgba(255,30,30,0)'); grd.addColorStop(1, `rgba(255,30,30,${a})`);
      ctx.fillStyle = grd; ctx.fillRect(0, 0, W, H);
    }
    const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.36, W / 2, H / 2, Math.max(W, H) * 0.72);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.48)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);

    // 屏幕外目标方向指示箭头
    if (state === 'playing' || state === 'paused') drawTargetIndicators(time);

    // 横幅
    if (banner && (state === 'playing' || state === 'paused')) drawBanner();

    // 准星（避开 HUD 面板，防止压住文字）
    if (state === 'playing' && !isTouch && mouse.inside && !mouse.overHud) {
      ctx.save(); ctx.translate(mouse.x, mouse.y);
      ctx.strokeStyle = weapon.color || '#ff6a2b'; ctx.lineWidth = 2;
      const r = 10 + (player.fireCd > 0 ? 4 : 0);
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-r - 6, 0); ctx.lineTo(-r + 3, 0); ctx.moveTo(r - 3, 0); ctx.lineTo(r + 6, 0);
      ctx.moveTo(0, -r - 6); ctx.lineTo(0, -r + 3); ctx.moveTo(0, r - 3); ctx.lineTo(0, r + 6); ctx.stroke();
      ctx.fillStyle = '#ffcf7d'; ctx.fillRect(-1.5, -1.5, 3, 3);
      ctx.restore();
    }
  }

  function drawTargetIndicators(time) {
    const targets = [];
    if (extractData) {
      if (extractData.phase === 'beacons') {
        extractData.beacons.forEach(b => { if (!b.taken) targets.push({ x: b.x, y: b.y, color: '#ffd34d' }); });
      } else if (extractData.zone) {
        targets.push({ x: extractData.zone.x, y: extractData.zone.y, color: '#4de2b3', evac: true });
      }
    }
    supplyCrates.forEach(c => targets.push({ x: c.x, y: c.y, color: '#4de2b3', tag: '补给' }));

    const cx = W / 2, cy = H / 2;
    const halfW = W / 2 - 42, halfH = H / 2 - 46;
    for (const t of targets) {
      const sx = t.x - cam.x + cx, sy = t.y - cam.y + cy;
      const inside = sx > 36 && sx < W - 36 && sy > 60 && sy < H - 48;
      if (inside) continue; // 屏幕内目标已有光柱/世界标签指示

      const dx = t.x - player.x, dy = t.y - player.y;
      const distM = Math.round(Math.hypot(dx, dy) / 10);
      const ang = Math.atan2(dy, dx);

      // 边缘交点
      let ex = cx + Math.cos(ang) * 99999, ey = cy + Math.sin(ang) * 99999;
      ex = clamp(ex, 46, W - 46); ey = clamp(ey, 130, H - 58);
      // 用参数化求射线与矩形框交点
      const tx = halfW / (Math.abs(Math.cos(ang)) || 1e-6);
      const ty = halfH / (Math.abs(Math.sin(ang)) || 1e-6);
      const tt = Math.min(tx, ty);
      ex = cx + Math.cos(ang) * tt; ey = cy + Math.sin(ang) * tt;
      ey = Math.max(138, ey); // 避开顶部 HUD

      ctx.save();
      ctx.translate(ex, ey);
      ctx.fillStyle = 'rgba(8,12,10,0.72)';
      ctx.beginPath(); ctx.arc(0, 0, 24, 0, Math.PI * 2); ctx.fill();
      ctx.rotate(ang);
      const psize = 12 + Math.sin(time * 6) * 2;
      drawPoly([[psize, 0], [-psize * 0.6, -9], [-psize * 0.3, 0], [-psize * 0.6, 9]], t.color, '#111', 1.5);
      ctx.rotate(-ang);
      ctx.font = 'bold 11px Consolas, monospace'; ctx.textAlign = 'center';
      ctx.fillStyle = t.color;
      ctx.fillText(t.tag ? `${t.tag} ${distM}m` : `${distM}m`, 0, 39);
      ctx.restore();
    }
  }

  function drawBanner() {
    const a = Math.min(1, banner.t / 0.5, (banner.max - banner.t) / 0.25);
    ctx.save(); ctx.globalAlpha = Math.max(0, a); ctx.textAlign = 'center';
    if (W < 760) {
      const y = Math.round(H * 0.68);
      const bw = Math.min(W - 40, 340);
      ctx.font = '900 13px "Microsoft YaHei", sans-serif';
      ctx.fillStyle = 'rgba(8,10,12,0.8)'; ctx.fillRect(W / 2 - bw / 2, y - 14, bw, 28);
      ctx.strokeStyle = 'rgba(255,90,31,0.45)'; ctx.lineWidth = 1; ctx.strokeRect(W / 2 - bw / 2, y - 14, bw, 28);
      ctx.fillStyle = banner.color; ctx.fillText(banner.text, W / 2, y + 5, bw - 16);
    } else {
      const y = Math.round(H * 0.74);
      const bw = Math.min(840, W * 0.78);
      ctx.font = `900 ${Math.min(25, W * 0.028)}px "Microsoft YaHei", sans-serif`;
      ctx.fillStyle = 'rgba(8,10,12,0.74)';
      ctx.fillRect(W / 2 - bw / 2, y - 26, bw, 58);
      ctx.strokeStyle = 'rgba(255,90,31,0.35)'; ctx.lineWidth = 1; ctx.strokeRect(W / 2 - bw / 2, y - 26, bw, 58);
      ctx.fillStyle = banner.color; ctx.fillText(banner.text, W / 2, y + 4, bw - 30);
      ctx.font = '13px "Microsoft YaHei", sans-serif'; ctx.fillStyle = '#e5dfd2';
      ctx.fillText(banner.sub, W / 2, y + 24, bw - 30);
    }
    ctx.restore();
  }

  // 主菜单动态背景漫游
  function renderMenuScene(now, dt) {
    menuTime += dt;
    if (!groundCanvas) { buildMap(); resetPlayer(); }
    cam.x = WORLD_W / 2 + Math.cos(menuTime * 0.06) * 320;
    cam.y = WORLD_H / 2 + Math.sin(menuTime * 0.045) * 220;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#111411'; ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.translate(Math.round(W / 2 - cam.x), Math.round(H / 2 - cam.y));
    ctx.drawImage(groundCanvas, 0, 0);
    ctx.restore();

    // 沙尘漂浮粒子
    ctx.fillStyle = 'rgba(255,190,120,0.22)';
    for (let i = 0; i < 45; i++) {
      const x = ((i * 173.3 + menuTime * (40 + i % 30)) % (W + 60)) - 30;
      const y = ((i * 97.7 + Math.sin(menuTime * 0.4 + i) * 30) % H + H) % H;
      ctx.beginPath(); ctx.arc(x, y, (i % 3) + 1, 0, Math.PI * 2); ctx.fill();
    }
    // 探照灯光束缓扫
    const sweepX = W * 0.72 + Math.sin(menuTime * 0.25) * 160;
    const g = ctx.createLinearGradient(sweepX, 0, sweepX - 380, H);
    g.addColorStop(0, 'rgba(255,180,90,0.08)'); g.addColorStop(1, 'rgba(255,180,90,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.moveTo(sweepX, 0); ctx.lineTo(sweepX - 420, H); ctx.lineTo(sweepX - 180, H); ctx.closePath(); ctx.fill();
  }

  /* ================= 主循环 ================= */
  let lastFrame = performance.now();
  function mainLoop(now) {
    const dt = Math.min(0.05, Math.max(0, (now - lastFrame) / 1000));
    lastFrame = now;
    if (state === 'menu') renderMenuScene(now, dt);
    else if (state === 'playing') { update(dt); renderWorld(now); }
    else if (state === 'ended') { renderLastFrameFX(dt); renderWorld(now); }
    else renderWorld(now); // paused / levelup 静态画面
    requestAnimationFrame(mainLoop);
  }

  /* ================= 输入 ================= */
  function keysClear() { for (const k in keys) keys[k] = false; joy.x = 0; joy.y = 0; }

  function openHelp() {
    if (state === 'playing') setPaused(true);
    helpModal.hidden = false;
  }
  function closeHelp() { helpModal.hidden = true; }

  window.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (e.code === 'KeyH') {
      e.preventDefault();
      helpModal.hidden ? openHelp() : closeHelp();
      return;
    }
    if (e.code === 'KeyP' || e.code === 'Escape') {
      if (!helpModal.hidden) { closeHelp(); return; }
      if (state === 'shop') { closeShop(); return; }
      if (state === 'playing') { e.preventDefault(); setPaused(true); }
      else if (state === 'paused') { e.preventDefault(); setPaused(false); }
      return;
    }
    if (e.code === 'KeyB') {
      if (!helpModal.hidden) return;
      if (state === 'shop') { e.preventDefault(); closeShop(); }
      else if (state === 'playing') { e.preventDefault(); openShop(); }
      return;
    }
    if (state === 'levelup') {
      const map = { Digit1: 0, Numpad1: 0, Digit2: 1, Numpad2: 1, Digit3: 2, Numpad3: 2 };
      if (e.code in map && currentPicks[map[e.code]]) {
        e.preventDefault(); sfx('click'); applyUpgrade(currentPicks[map[e.code]].key);
      }
      return;
    }
    if (state !== 'playing' || !helpModal.hidden) return;
    if (['ControlLeft', 'ControlRight', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    keys[e.code] = true;
    if ((e.code === 'ControlLeft' || e.code === 'ControlRight') && !e.repeat) doDash();
    if (e.code === 'KeyQ' && !e.repeat) doNade();
    if (e.code === 'KeyE' && !e.repeat) doUlt();
    if (e.code === 'KeyR' && !e.repeat) startReload();
  });

  window.addEventListener('keyup', (e) => { keys[e.code] = false; });
  window.addEventListener('blur', () => { keysClear(); mouse.down = false; if (state === 'playing') setPaused(true); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'playing') setPaused(true); });
  if ('IntersectionObserver' in window) {
    new IntersectionObserver((entries) => {
      entries.forEach(en => {
        if (!en.isIntersecting && en.intersectionRatio === 0 && state === 'playing' && !isFullscreen()) setPaused(true);
      });
    }, { threshold: 0 }).observe(viewport);
  }

  const hudPanelSel = '.hud-tl, .hud-tr-stats, .minimap-wrap, .hud-extract, .hud-progress, .sk-chip, .hud-boss';
  function isOverHudPanel(clientX, clientY) {
    const panels = document.querySelectorAll(hudPanelSel);
    for (const el of panels) {
      const pr = el.getBoundingClientRect();
      if (pr.width > 0 && pr.height > 0 &&
          clientX >= pr.left && clientX <= pr.right && clientY >= pr.top && clientY <= pr.bottom) {
        return true;
      }
    }
    return false;
  }
  function refreshCursor() {
    canvas.style.cursor = (state === 'playing' && !isTouch) ? (mouse.overHud ? 'default' : 'none') : 'default';
  }
  window.addEventListener('blur', () => { mouse.overHud = false; });
  canvas.addEventListener('mousemove', (e) => {
    const r = canvas.getBoundingClientRect();
    mouse.x = (e.clientX - r.left) * (W / r.width); mouse.y = (e.clientY - r.top) * (H / r.height);
    mouse.inside = true;
    mouse.overHud = isOverHudPanel(e.clientX, e.clientY);
    refreshCursor();
  });
  canvas.addEventListener('mouseleave', () => { mouse.inside = false; mouse.overHud = false; mouse.down = false; canvas.style.cursor = ''; });
  canvas.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || state !== 'playing') return;
    ensureAudio();
    const r = canvas.getBoundingClientRect();
    mouse.x = (e.clientX - r.left) * (W / r.width); mouse.y = (e.clientY - r.top) * (H / r.height);
    mouse.inside = true; mouse.down = true;
    if (!isTouch && player.reload <= 0 && player.fireCd <= 0) shootPlayer();
  });
  window.addEventListener('mouseup', () => { mouse.down = false; });
  canvas.addEventListener('contextmenu', (e) => { if (state === 'playing') e.preventDefault(); });

  // 触屏
  const joyEl = $('joy-base'), knob = $('joy-knob');
  let joyTouchId = null;
  function updateJoyFromTouch(t) {
    const r = joyEl.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let dx = t.clientX - cx, dy = t.clientY - cy;
    const maxR = r.width * 0.38, d = Math.hypot(dx, dy);
    if (d > maxR) { dx = (dx / d) * maxR; dy = (dy / d) * maxR; }
    joy.x = dx / maxR; joy.y = dy / maxR; joy.active = true;
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
  }
  joyEl.addEventListener('touchstart', (e) => {
    e.preventDefault(); isTouch = true; document.body.classList.add('touch-mode');
    const t = e.changedTouches[0]; joyTouchId = t.identifier; updateJoyFromTouch(t);
  }, { passive: false });
  joyEl.addEventListener('touchmove', (e) => {
    e.preventDefault();
    for (const t of e.changedTouches) if (t.identifier === joyTouchId) updateJoyFromTouch(t);
  }, { passive: false });
  const endJoy = (e) => {
    for (const t of e.changedTouches) if (t.identifier === joyTouchId) {
      joyTouchId = null; joy.x = 0; joy.y = 0; joy.active = false; knob.style.transform = 'translate(0px,0px)';
    }
  };
  joyEl.addEventListener('touchend', endJoy);
  joyEl.addEventListener('touchcancel', endJoy);
  $('tbtn-dash').addEventListener('touchstart', (e) => { e.preventDefault(); doDash(); }, { passive: false });
  $('tbtn-nade').addEventListener('touchstart', (e) => { e.preventDefault(); doNade(); }, { passive: false });
  $('tbtn-ult').addEventListener('touchstart', (e) => { e.preventDefault(); doUlt(); }, { passive: false });
  $('tbtn-ult').addEventListener('click', (e) => { e.preventDefault(); doUlt(); });

  // 菜单选择事件
  $('mode-options').addEventListener('click', (e) => {
    const b = e.target.closest('.mode-card'); if (!b) return;
    prefs.mode = b.dataset.mode; savePrefs(); sfx('click'); renderMenuSelections();
  });
  $('operator-options').addEventListener('click', (e) => {
    const b = e.target.closest('.op-card'); if (!b) return;
    prefs.opIdx = parseInt(b.dataset.op, 10); savePrefs(); sfx('click'); renderMenuSelections();
  });
  $('weapon-options').addEventListener('click', (e) => {
    const b = e.target.closest('.wep-card'); if (!b) return;
    prefs.wepIdx = parseInt(b.dataset.wep, 10); savePrefs(); sfx('click'); renderMenuSelections();
  });
  document.querySelectorAll('.diff-btn').forEach(b => {
    b.addEventListener('click', () => { prefs.diff = b.dataset.diff; savePrefs(); sfx('click'); renderMenuSelections(); });
  });

  $('btn-deploy').addEventListener('click', startGame);
  $('btn-resume').addEventListener('click', () => setPaused(false));
  $('btn-pause-top').addEventListener('click', () => { if (state === 'playing') setPaused(true); else if (state === 'paused') setPaused(false); });
  $('btn-restart').addEventListener('click', startGame);
  $('btn-to-menu').addEventListener('click', toMenu);
  $('btn-again').addEventListener('click', startGame);
  $('btn-end-menu').addEventListener('click', toMenu);
  $('btn-help').addEventListener('click', () => { helpModal.hidden ? openHelp() : closeHelp(); });
  $('btn-close-help').addEventListener('click', closeHelp);
  helpModal.addEventListener('click', (e) => { if (e.target === helpModal) closeHelp(); });

  $('btn-mute').addEventListener('click', (e) => {
    muted = !muted;
    if (master) master.gain.value = muted ? 0 : 0.45;
    if (!muted) ensureAudio();
    e.currentTarget.textContent = muted ? '音效：关' : '音效：开';
  });

  function isFullscreen() { return document.fullscreenElement === document.documentElement || document.webkitFullscreenElement === document.documentElement; }
  $('btn-fs').addEventListener('click', (e) => {
    if (!isFullscreen()) {
      const el = document.documentElement, req = el.requestFullscreen || el.webkitRequestFullscreen;
      if (req) { try { const p = req.call(el); if (p && p.catch) p.catch(() => {}); } catch (err) { } }
    } else {
      const ex = document.exitFullscreen || document.webkitExitFullscreen;
      if (ex) ex.call(document);
    }
  });
  document.addEventListener('fullscreenchange', () => { $('btn-fs').textContent = isFullscreen() ? '退出全屏' : '全屏'; });

  // 暴露调试接口供自动化测试验证完整流程
  window.RustCoreGame = {
    getState: () => ({
      state, mode, elapsed, wave, kills: player ? player.kills : 0,
      hp: player ? player.hp : 0, lv: player ? player.lv : 0, ammo: player ? player.ammo : 0,
      scrap: player ? player.scrap : 0, ult: player ? player.ult : 0, ultActive: player ? player.ultActive : 0,
      evolved: player ? player.evolved : false, overclockLv: player ? player.overclockLv : 0, bossCount,
      mods: player ? { ...player.mods } : null, weapon: weapon ? weapon.id : '',
      event: activeEvent ? { type: activeEvent.type, name: activeEvent.name } : null,
      crates: supplyCrates.map(c => ({ x: c.x, y: c.y, life: c.life })), strikeZones: strikeZones.length,
      enemies: enemies.filter(e => !e.dead).slice(0, 200).map(e => ({ type: e.type, x: e.x, y: e.y, hp: e.hp, maxHp: e.maxHp, state: e.state, shieldDown: e.shieldDown, affix: e.affix })),
      extract: extractData ? { phase: extractData.phase, taken: extractData.takenCount, beacons: extractData.beacons.map(b => ({ x: b.x, y: b.y, taken: b.taken, progress: b.progress })), zone: extractData.zone ? { x: extractData.zone.x, y: extractData.zone.y, progress: extractData.zone.progress } : null } : null
    }),
    debugAddXP: (n) => { if (player && state === 'playing') { player.xp += n; } },
    debugTeleport: (x, y) => { if (player) { player.x = x; player.y = y; cam.x = x; cam.y = y; } },
    debugSetInvuln: (sec) => { if (player) player.invuln = sec; },
    debugSetPlayerHP: (hp) => { if (player) { player.hp = hp; if (hp <= 0) endRun(false); } },
    debugSetScrap: (n) => { if (player) { player.scrap = n; updateHUD(true); } },
    debugSetUlt: (n) => { if (player) { player.ult = n; updateHUD(true); } },
    debugSetElapsed: (sec) => { elapsed = sec; },
    debugGrantMod: (key, lv = 1) => { for (let i = 0; i < lv; i++) grantMod(key); },
    debugSpawnEnemy: (type, count = 1, dist = 260) => {
      const out = [];
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 - Math.PI / 2;
        const e = spawnEnemy(type, { x: clamp(player.x + Math.cos(a) * dist, 60, WORLD_W - 60), y: clamp(player.y + Math.sin(a) * dist, 60, WORLD_H - 60), noAffix: type !== 'raider' });
        if (e) out.push(e.id);
      }
      return out;
    },
    debugSpawnBoss: (n = 3) => { bossCount = n - 1; spawnBoss(); },
    debugTriggerEvent: (type) => { triggerWaveEvent(6, type); }
  };

  // 启动
  buildMap();
  resetPlayer();
  renderMenuSelections();
  syncChrome();
  requestAnimationFrame(mainLoop);
})();
