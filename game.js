'use strict';

/* ER SHIFT! v2 - 응급실 의료용품 정리 낙하 퍼즐
 * 1부: 순수 규칙 로직 (Node에서 require 해서 테스트할 수 있음)
 * 2부: 브라우저 화면, 입력, 사운드, 효과 (document가 있을 때만 실행) */

// ===================== 1부: 규칙 =====================
const COLS = 7;
const ROWS = 11;
const MIN_GROUP = 5;          // 상하좌우로 5개 이상 연결된 경우만 제거 (모든 난이도 공통)
const CLEARS_PER_STAGE = 30;  // 단계 상승에 필요한 정리 개수
const SHIFT_TARGET = 120;     // 이 개수 이상 정리하면 SHIFT COMPLETE
const GATHER_MS = 160;        // 그룹 중심으로 살짝 모이는 시간
const CLEAR_MS = 420;         // 제거 애니메이션 전체 시간 (모임 + 반짝임)
const SETTLE_MS = 220;        // 중력 낙하 애니메이션 시간
const STEP_GAP_MS = 120;      // 연쇄 단계 사이 간격

// 앞의 4개는 EASY, 5개는 NORMAL, 6개는 HARD에서 사용된다.
const ITEMS = [
  { id: 'heart', fill: '#ffb3c7', dark: '#e0708f' },        // 심박
  { id: 'pill', fill: '#a8d8ff', dark: '#5aa6e0' },         // 알약
  { id: 'bandage', fill: '#b5ead7', dark: '#4fb994' },      // 붕대
  { id: 'stethoscope', fill: '#fff3a3', dark: '#e0c23a' },  // 청진기
  { id: 'syringe', fill: '#d4b8ff', dark: '#9a6fe0' },      // 주사기
  { id: 'thermometer', fill: '#f4f8fc', dark: '#9aaec6' },  // 체온계 (HARD 전용)
];

const DIFFICULTIES = {
  easy: { label: 'EASY', kinds: 4, interval: 1100, desc: '블록 4종 · 느린 낙하' },
  normal: { label: 'NORMAL', kinds: 5, interval: 900, desc: '블록 5종 · 기본 낙하' },
  hard: { label: 'HARD', kinds: 6, interval: 620, desc: '블록 6종 · 빠른 낙하' },
};

// 회전 시 두 번째 블록(위성) 위치: 0=위, 1=오른쪽, 2=아래, 3=왼쪽 (시계 방향)
const OFFSETS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const KICKS = [[0, 0], [-1, 0], [1, 0], [0, -1]];
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

function createGrid() {
  return Array.from({ length: ROWS }, () => Array(COLS).fill(null));
}

// 서로 다른 두 종류의 블록을 뽑는다 (kinds: 사용할 블록 종류 수)
function randomPair(rng, kinds) {
  const a = Math.floor(rng() * kinds);
  let b = Math.floor(rng() * (kinds - 1));
  if (b >= a) b++;
  return { a, b };
}

function spawnPiece(pair) {
  return { x: 3, y: 1, rot: 0, a: pair.a, b: pair.b };
}

function pieceCells(p) {
  const [dx, dy] = OFFSETS[p.rot];
  return [
    { x: p.x, y: p.y, c: p.a },
    { x: p.x + dx, y: p.y + dy, c: p.b },
  ];
}

function canPlace(grid, p) {
  return pieceCells(p).every(({ x, y }) =>
    x >= 0 && x < COLS && y >= 0 && y < ROWS && grid[y][x] === null);
}

function tryMove(grid, p, dx, dy) {
  const q = { ...p, x: p.x + dx, y: p.y + dy };
  return canPlace(grid, q) ? q : null;
}

// 시계 방향 회전. 막히면 벽 차기(kick)를 시도한다.
function tryRotate(grid, p, dir) {
  const rot = (p.rot + (dir > 0 ? 1 : 3)) % 4;
  for (const [kx, ky] of KICKS) {
    const q = { ...p, rot, x: p.x + kx, y: p.y + ky };
    if (canPlace(grid, q)) return q;
  }
  return null;
}

function hardDropDistance(grid, p) {
  let d = 0;
  let q = p;
  let next;
  while ((next = tryMove(grid, q, 0, 1))) {
    q = next;
    d++;
  }
  return d;
}

function lockPiece(grid, p) {
  for (const { x, y, c } of pieceCells(p)) grid[y][x] = c;
}

// 같은 종류가 상하좌우로 이어진 덩어리 중 MIN_GROUP 이상인 것을 찾는다.
// 대각선은 연결로 보지 않으며, ㄱ자·ㄴ자 등 모든 모양을 인정한다.
function findGroups(grid) {
  const seen = grid.map(row => row.map(() => false));
  const groups = [];
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const c = grid[y][x];
      if (c === null || seen[y][x]) continue;
      const group = [];
      const stack = [{ x, y }];
      seen[y][x] = true;
      while (stack.length) {
        const cur = stack.pop();
        group.push(cur);
        for (const [dx, dy] of DIRS) {
          const nx = cur.x + dx;
          const ny = cur.y + dy;
          if (nx < 0 || nx >= COLS || ny < 0 || ny >= ROWS) continue;
          if (seen[ny][nx] || grid[ny][nx] !== c) continue;
          seen[ny][nx] = true;
          stack.push({ x: nx, y: ny });
        }
      }
      if (group.length >= MIN_GROUP) groups.push(group);
    }
  }
  return groups;
}

function removeCells(grid, cells) {
  for (const { x, y } of cells) grid[y][x] = null;
}

// 각 열의 블록을 아래로 밀착시킨다. 이동 기록을 반환한다(애니메이션용).
function applyGravity(grid) {
  const moves = [];
  for (let x = 0; x < COLS; x++) {
    let writeY = ROWS - 1;
    for (let y = ROWS - 1; y >= 0; y--) {
      const c = grid[y][x];
      if (c === null) continue;
      if (y !== writeY) {
        grid[writeY][x] = c;
        grid[y][x] = null;
        moves.push({ x, from: y, to: writeY, c });
      }
      writeY--;
    }
  }
  return moves;
}

// 점수: 블록당 10점, 동시 그룹 보너스 50점, 연쇄 단계만큼 배수, 2연쇄부터 단계 보너스 100점
function scoreFor(cellCount, groupCount, chain) {
  const base = cellCount * 10 + (groupCount - 1) * 50;
  return base * chain + (chain >= 2 ? (chain - 1) * 100 : 0);
}

// 현재 판에서 제거할 그룹이 있으면 한 단계 정보를 돌려준다. 없으면 null.
function clearStep(grid, chain) {
  const groups = findGroups(grid);
  if (!groups.length) return null;
  const cells = groups.flat();
  return { groups, cells, points: scoreFor(cells.length, groups.length, chain) };
}

// 동기 방식 연쇄 해결 (검증용). 연쇄가 끝나면 결과를 돌려준다.
function resolveBoard(grid) {
  let chain = 0;
  let cleared = 0;
  let points = 0;
  let step;
  while ((step = clearStep(grid, chain + 1))) {
    chain++;
    cleared += step.cells.length;
    points += step.points;
    removeCells(grid, step.cells);
    applyGravity(grid);
  }
  return { chains: chain, cleared, points };
}

// 가장 윗줄(0행)에 블록이 있으면 게임 종료
function isTopOut(grid) {
  return grid[0].some(v => v !== null);
}

// 위쪽 3줄에 블록이 쌓여 긴장 상태인지
function nearTop(grid) {
  return grid.slice(0, 3).some(row => row.some(v => v !== null));
}

function stageOf(cleared) {
  return 1 + Math.floor(cleared / CLEARS_PER_STAGE);
}

function isShiftComplete(cleared) {
  return cleared >= SHIFT_TARGET;
}

// 단계가 오를수록 낙하 간격이 줄어든다 (최소 80ms)
function fallInterval(stage, diffKey) {
  const base = DIFFICULTIES[diffKey].interval;
  return Math.max(80, Math.round(base * Math.pow(0.85, stage - 1)));
}

const Core = {
  COLS, ROWS, MIN_GROUP, CLEARS_PER_STAGE, SHIFT_TARGET, ITEMS, DIFFICULTIES,
  createGrid, randomPair, spawnPiece, pieceCells, canPlace, tryMove, tryRotate,
  hardDropDistance, lockPiece, findGroups, removeCells, applyGravity,
  scoreFor, clearStep, resolveBoard, isTopOut, nearTop, stageOf, isShiftComplete, fallInterval,
};
if (typeof module !== 'undefined' && module.exports) module.exports = Core;

// ===================== 2부: 브라우저 =====================
if (typeof document !== 'undefined') initGame();

function initGame() {
  const $ = id => document.getElementById(id);
  const CELL = 40;
  const W = COLS * CELL;
  const H = ROWS * CELL;
  const bctx = $('board').getContext('2d');
  const nctx = $('next').getContext('2d');
  const nurseCtxs = [$('nurse').getContext('2d'), $('nurseTitle').getContext('2d')];

  const THEMES = {
    day: {
      label: 'DAY', boardTop: '#ffffff', board: '#e6f6ff', grid: 'rgba(80,130,180,0.16)',
      glow: 'rgba(255,236,160,0.9)', nurse: ['#bfe9ff', '#ffffff'],
    },
    evening: {
      label: 'EVENING', boardTop: '#6a3b52', board: '#3a2238', grid: 'rgba(255,190,140,0.14)',
      glow: 'rgba(255,160,110,0.9)', nurse: ['#ffb784', '#ffd9b8'],
    },
    night: {
      label: 'NIGHT', boardTop: '#16295e', board: '#0b1433', grid: 'rgba(120,255,170,0.12)',
      glow: 'rgba(180,120,255,0.95)', nurse: ['#0e2a4a', '#1d7a5a'],
    },
  };
  const LABELS = { idle: '파이팅!', joy: '좋아요!', applause: '짝짝짝!', tense: '위험해요!', defeat: '다음엔 꼭!' };

  // ---------- 저장소 ----------
  const KEY = {
    best: d => 'ershift-best-' + d,
    mute: 'ershift-mute',
    theme: 'ershift-theme',
    diff: 'ershift-diff',
  };
  function readRaw(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function writeRaw(key, value) {
    try { localStorage.setItem(key, String(value)); } catch (e) { /* 저장 불가 환경은 무시 */ }
  }
  function readInt(key) {
    return parseInt(readRaw(key), 10) || 0;
  }
  function pick(value, table, fallback) {
    return Object.prototype.hasOwnProperty.call(table, value) ? value : fallback;
  }

  // ---------- 상태 ----------
  let theme = pick(readRaw(KEY.theme), THEMES, 'night');
  let diff = pick(readRaw(KEY.diff), DIFFICULTIES, 'normal');
  let muted = readRaw(KEY.mute) === '1';
  const best = {
    easy: readInt(KEY.best('easy')),
    normal: readInt(KEY.best('normal')),
    hard: readInt(KEY.best('hard')),
  };

  let game = null;          // 현재 판 상태
  let phase = 'title';      // title | playing | clearing | paused | over
  let pausedFrom = null;
  let fallAcc = 0;
  let softDown = false;
  let particles = [];
  let floaters = [];
  let glowUntil = 0;
  let mood = 'idle';
  let moodUntil = 0;

  function fmt(n) { return Number(n).toLocaleString('ko-KR'); }
  function fmtTime(ms) {
    const s = Math.floor(ms / 1000);
    const pad = v => String(v).padStart(2, '0');
    return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
  }
  function clamp01(v) { return Math.max(0, Math.min(1, v)); }
  function easeOut(v) { return 1 - Math.pow(1 - v, 3); }

  // ---------- 사운드 (Web Audio로 직접 합성) ----------
  let actx = null;
  function ensureAudio() {
    if (!actx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) actx = new AC();
    }
    if (actx && actx.state === 'suspended') actx.resume();
  }
  function tone(freq, dur, o = {}) {
    if (!actx || muted) return;
    const t = actx.currentTime + (o.delay || 0);
    const osc = actx.createOscillator();
    const gain = actx.createGain();
    osc.type = o.type || 'square';
    osc.frequency.setValueAtTime(freq, t);
    if (o.slide) osc.frequency.exponentialRampToValueAtTime(o.slide, t + dur);
    gain.gain.setValueAtTime(o.vol || 0.06, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain).connect(actx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }
  const SFX = {
    move: () => tone(520, 0.03, { vol: 0.03, type: 'triangle' }),
    rotate: () => tone(660, 0.05, { vol: 0.04, type: 'triangle', slide: 880 }),
    lock: () => tone(160, 0.12, { vol: 0.12, type: 'sine', slide: 90 }),
    clear: () => [523, 659, 784, 1047].forEach((f, i) =>
      tone(f, 0.12, { vol: 0.05, delay: i * 0.05, type: 'triangle' })),
    chain: level => {
      const root = 523 * Math.pow(1.12, Math.min(level, 8) - 2);
      [1, 1.25, 1.5, 2].forEach((m, i) =>
        tone(root * m, 0.18, { vol: 0.06, delay: i * 0.06, type: 'square' }));
    },
    stage: () => [660, 880, 990].forEach((f, i) =>
      tone(f, 0.2, { vol: 0.07, delay: i * 0.12, type: 'sine' })),
    start: () => [440, 660].forEach((f, i) =>
      tone(f, 0.15, { vol: 0.06, delay: i * 0.1, type: 'triangle' })),
    win: () => [523, 659, 784, 1047, 1319].forEach((f, i) =>
      tone(f, 0.3, { vol: 0.07, delay: i * 0.1, type: 'triangle' })),
    over: () => tone(440, 0.9, { vol: 0.1, type: 'sawtooth', slide: 110 }),
  };

  // ---------- 판 / 흐름 ----------
  function newGame(d) {
    const rng = Math.random;
    const kinds = DIFFICULTIES[d].kinds;
    return {
      diff: d, kinds, rng,
      grid: createGrid(),
      next: randomPair(rng, kinds),
      piece: null,
      score: 0,
      cleared: 0,
      chain: 0,        // 현재 연쇄 번호
      maxChain: 0,     // 최대 콤보
      playMs: 0,
      anim: null,      // 제거 애니메이션 { cells, start, step }
      settle: null,    // 낙하 애니메이션 { moves, start }
      nextStepAt: 0,
      win: false,
    };
  }

  function spawnNext() {
    const p = spawnPiece(game.next);
    game.next = randomPair(game.rng, game.kinds);
    if (!canPlace(game.grid, p)) return false;
    game.piece = p;
    fallAcc = 0;
    return true;
  }

  function setPhase(p) { phase = p; }

  function startGame() {
    ensureAudio();
    game = newGame(diff);
    particles = [];
    floaters = [];
    fallAcc = 0;
    softDown = false;
    spawnNext();
    setPhase('playing');
    showOverlay(null);
    setMood('idle', 0);
    updateHUD();
    SFX.start();
  }

  function showTitle() {
    game = null;
    particles = [];
    floaters = [];
    softDown = false;
    setPhase('title');
    setMood('idle', 0);
    showOverlay('title');
    refreshTitle();
    updateHUD();
  }

  function togglePause() {
    if (phase === 'paused') {
      setPhase(pausedFrom);
      pausedFrom = null;
      showOverlay(null);
    } else if (phase === 'playing' || phase === 'clearing') {
      pausedFrom = phase;
      setPhase('paused');
      softDown = false;
      showOverlay('pause');
    }
    updateHUD();
  }

  function stepDown() {
    const q = tryMove(game.grid, game.piece, 0, 1);
    if (q) {
      game.piece = q;
      if (softDown) game.score += 1;
    } else {
      beginLock();
    }
  }

  function hardDrop() {
    const d = hardDropDistance(game.grid, game.piece);
    game.piece = { ...game.piece, y: game.piece.y + d };
    game.score += d * 2;
    beginLock();
    updateHUD();
  }

  function beginLock() {
    lockPiece(game.grid, game.piece);
    game.piece = null;
    softDown = false;
    game.chain = 0;
    game.nextStepAt = performance.now() + 120;
    setPhase('clearing');
    SFX.lock();
  }

  // 제거 애니메이션 → 제거 → 중력 → 다음 연쇄 확인을 순서대로 진행한다.
  function updateResolution(now) {
    const g = game;
    if (g.anim) {
      if (now - g.anim.start < CLEAR_MS) return;
      removeCells(g.grid, g.anim.cells);
      const moves = applyGravity(g.grid);
      g.anim = null;
      g.settle = moves.length ? { moves, start: now } : null;
      g.nextStepAt = now + (moves.length ? SETTLE_MS : 0) + STEP_GAP_MS;
      if (isShiftComplete(g.cleared)) endGame(true);
      return;
    }
    if (now < g.nextStepAt) return;

    const step = clearStep(g.grid, g.chain + 1);
    if (!step) {
      finishResolution();
      return;
    }
    const before = stageOf(g.cleared);
    g.chain++;
    g.maxChain = Math.max(g.maxChain, g.chain);
    g.cleared += step.cells.length;
    g.score += step.points;

    const cells = [];
    for (const grp of step.groups) {
      const cx = grp.reduce((s, c) => s + c.x, 0) / grp.length;
      const cy = grp.reduce((s, c) => s + c.y, 0) / grp.length;
      for (const c of grp) cells.push({ x: c.x, y: c.y, c: g.grid[c.y][c.x], cx, cy });
    }
    g.anim = { cells, start: now, step };
    onClearEffects(step, now);

    if (stageOf(g.cleared) > before) {
      SFX.stage();
      addFloater(`STAGE ${stageOf(g.cleared)}`, W / 2, H / 2, '#fff3a3', 1300, 28);
    }
    updateHUD();
  }

  function finishResolution() {
    if (isTopOut(game.grid) || !spawnNext()) {
      endGame(false);
      return;
    }
    setPhase('playing');
    updateHUD();
  }

  function endGame(win) {
    const g = game;
    g.win = win;
    g.piece = null;
    softDown = false;
    setPhase('over');
    const prev = best[g.diff];
    const isNew = g.score > 0 && g.score > prev;
    if (g.score > prev) {
      best[g.diff] = g.score;
      writeRaw(KEY.best(g.diff), g.score);
    }
    if (win) SFX.win(); else SFX.over();
    showResult(g, win, isNew);
    if (isNew) celebrate();
    showOverlay('result');
    updateHUD();
  }

  function act(action) {
    if (phase !== 'playing' || !game.piece) return;
    const p = game.piece;
    let q = null;
    if (action === 'left') q = tryMove(game.grid, p, -1, 0);
    else if (action === 'right') q = tryMove(game.grid, p, 1, 0);
    else if (action === 'rotate') {
      q = tryRotate(game.grid, p, 1);
      if (q) SFX.rotate();
    } else if (action === 'drop') {
      hardDrop();
      return;
    }
    if (q) {
      game.piece = q;
      if (action === 'left' || action === 'right') SFX.move();
    }
  }

  function update(now, dt) {
    if (!game) return;
    if (phase === 'playing' || phase === 'clearing') game.playMs += dt;
    if (phase === 'clearing') {
      updateResolution(now);
    } else if (phase === 'playing' && game.piece) {
      fallAcc += dt;
      const base = fallInterval(stageOf(game.cleared), game.diff);
      const interval = softDown ? Math.min(45, base) : base;
      if (fallAcc >= interval) {
        fallAcc = 0;
        stepDown();
      }
    }
    for (const p of particles) {
      p.x += p.vx * dt / 16;
      p.y += p.vy * dt / 16;
      p.vy += 0.12 * dt / 16;
      p.rot += p.vr * dt / 16;
      p.life -= dt;
    }
    particles = particles.filter(p => p.life > 0);
    for (const f of floaters) f.life -= dt;
    floaters = floaters.filter(f => f.life > 0);
  }

  // ---------- 기분(표정) 상태 ----------
  function setMood(m, ms) {
    mood = m;
    moodUntil = ms ? performance.now() + ms : 0;
  }
  function currentMood(now) {
    if (phase === 'over') return game && game.win ? 'applause' : 'defeat';
    if (now < moodUntil) return mood;
    if (game && (phase === 'playing' || phase === 'clearing' || phase === 'paused') && nearTop(game.grid)) {
      return 'tense';
    }
    return 'idle';
  }

  // ---------- 효과 ----------
  const PARTICLE_KINDS = ['star', 'sparkle', 'cross', 'pill', 'heart'];
  function spawnParticles(px, py, color) {
    for (let i = 0; i < 4; i++) {
      particles.push({
        kind: PARTICLE_KINDS[Math.floor(Math.random() * PARTICLE_KINDS.length)],
        x: px, y: py,
        vx: (Math.random() - 0.5) * 5,
        vy: -Math.random() * 5 - 1,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.3,
        size: 4 + Math.random() * 3,
        life: 700, max: 700,
        color,
      });
    }
  }

  function onClearEffects(step, now) {
    for (const grp of step.groups) {
      for (const c of grp) {
        spawnParticles(c.x * CELL + CELL / 2, c.y * CELL + CELL / 2, ITEMS[game.grid[c.y][c.x]].fill);
      }
    }
    const first = step.groups[0];
    const fx = (first.reduce((s, c) => s + c.x, 0) / first.length) * CELL + CELL / 2;
    const fy = (first.reduce((s, c) => s + c.y, 0) / first.length) * CELL + CELL / 2;
    const chain = game.chain;
    if (chain >= 2) {
      SFX.chain(chain);
      setMood('applause', 1400);
      showCombo(chain);
      addFloater(`+${fmt(step.points)}`, fx, fy, '#fff3a3', 900, 18);
      if (chain >= 3) boardFx('glow', now);
      if (chain >= 3) boardFx('shake', now);
    } else {
      SFX.clear();
      setMood('joy', 900);
      addFloater(`+${fmt(step.points)}`, fx, fy, '#b5ead7', 800, 16);
    }
  }

  function addFloater(text, x, y, color, life, size) {
    floaters.push({ text, x, y, color, life, max: life, size });
  }

  function showCombo(n) {
    const el = $('comboLabel');
    el.textContent = `${n} COMBO`;
    el.dataset.level = Math.min(n, 5);
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    const sub = $('comboSub');
    sub.textContent = `점수 ×${n}`;
    sub.classList.remove('show');
    void sub.offsetWidth;
    sub.classList.add('show');
  }

  function boardFx(kind) {
    const wrap = $('boardWrap');
    wrap.classList.remove(kind);
    void wrap.offsetWidth;
    wrap.classList.add(kind);
    glowUntil = kind === 'glow' ? performance.now() + 900 : glowUntil;
    setTimeout(() => wrap.classList.remove(kind), kind === 'glow' ? 900 : 380);
  }

  function celebrate() {
    const box = $('confetti');
    box.textContent = '';
    const colors = ['#ffb3c7', '#a8d8ff', '#b5ead7', '#fff3a3', '#d4b8ff', '#39ff9a'];
    for (let i = 0; i < 46; i++) {
      const bit = document.createElement('span');
      bit.className = 'confetti-bit';
      bit.style.setProperty('--x', `${Math.random() * 100}%`);
      bit.style.setProperty('--c', colors[i % colors.length]);
      bit.style.setProperty('--d', `${2 + Math.random() * 1.8}s`);
      bit.style.setProperty('--delay', `${Math.random() * 0.6}s`);
      bit.style.setProperty('--dx', `${(Math.random() - 0.5) * 120}px`);
      box.appendChild(bit);
    }
  }

  // ---------- 그리기 도구 ----------
  function rr(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function heartPath(ctx, r) {
    ctx.beginPath();
    ctx.moveTo(0, r * 0.85);
    ctx.bezierCurveTo(-r * 1.25, r * 0.1, -r * 0.95, -r * 0.95, 0, -r * 0.4);
    ctx.bezierCurveTo(r * 0.95, -r * 0.95, r * 1.25, r * 0.1, 0, r * 0.85);
    ctx.closePath();
  }

  function starPath(ctx, r) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const rad = i % 2 ? r * 0.45 : r;
      const a = -Math.PI / 2 + i * Math.PI / 5;
      ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    ctx.closePath();
  }

  // 의료용품 아이콘 (cx, cy 기준, r은 대략적인 반지름)
  function drawIcon(ctx, id, r) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    switch (id) {
      case 'heart': {
        heartPath(ctx, r);
        ctx.fillStyle = '#e0708f';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(1.5, r * 0.16);
        ctx.beginPath();
        ctx.moveTo(-r * 1.2, 0);
        ctx.lineTo(-r * 0.5, 0);
        ctx.lineTo(-r * 0.2, -r * 0.5);
        ctx.lineTo(r * 0.1, r * 0.35);
        ctx.lineTo(r * 0.35, 0);
        ctx.lineTo(r * 1.2, 0);
        ctx.stroke();
        break;
      }
      case 'pill': {
        ctx.rotate(-Math.PI / 4);
        rr(ctx, -r * 1.1, -r * 0.45, r * 2.2, r * 0.9, r * 0.45);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.save();
        ctx.clip();
        ctx.fillStyle = '#5aa6e0';
        ctx.fillRect(0, -r * 2, r * 2, r * 4);
        ctx.restore();
        break;
      }
      case 'bandage': {
        ctx.rotate(-0.5);
        rr(ctx, -r * 1.15, -r * 0.5, r * 2.3, r * 1.0, r * 0.2);
        ctx.fillStyle = '#fff7e8';
        ctx.fill();
        ctx.strokeStyle = '#c9a878';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#f0b890';
        ctx.fillRect(-r * 0.3, -r * 0.3, r * 0.6, r * 0.6);
        ctx.fillStyle = '#c9a878';
        for (const x of [-r * 0.75, r * 0.75]) {
          ctx.beginPath();
          ctx.arc(x, 0, r * 0.07, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
      case 'stethoscope': {
        ctx.strokeStyle = '#4a5a86';
        ctx.lineWidth = Math.max(2, r * 0.2);
        ctx.beginPath();
        ctx.arc(0, -r * 0.25, r * 0.8, 0, Math.PI);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-r * 0.8, -r * 0.25);
        ctx.lineTo(-r * 0.8, -r * 0.8);
        ctx.moveTo(r * 0.8, -r * 0.25);
        ctx.lineTo(r * 0.8, -r * 0.8);
        ctx.moveTo(0, r * 0.55);
        ctx.lineTo(0, r * 0.65);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, r * 0.95, r * 0.3, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.stroke();
        break;
      }
      case 'syringe': {
        ctx.rotate(-Math.PI / 4);
        ctx.strokeStyle = '#5b4a86';
        ctx.lineWidth = Math.max(1.5, r * 0.12);
        ctx.beginPath();
        ctx.moveTo(-r * 1.5, 0);
        ctx.lineTo(-r * 1.0, 0);
        ctx.stroke();
        rr(ctx, -r * 1.0, -r * 0.42, r * 1.9, r * 0.84, r * 0.15);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#ff8fb3';
        ctx.fillRect(-r * 0.95, -r * 0.3, r * 0.8, r * 0.6);
        ctx.fillStyle = '#5b4a86';
        ctx.fillRect(r * 0.9, -r * 0.12, r * 0.6, r * 0.24);
        ctx.fillRect(r * 1.45, -r * 0.4, r * 0.12, r * 0.8);
        break;
      }
      case 'thermometer': {
        rr(ctx, -r * 0.24, -r * 1.05, r * 0.48, r * 1.5, r * 0.24);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.strokeStyle = '#8294ad';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#ff5d7a';
        ctx.fillRect(-r * 0.1, -r * 0.45, r * 0.2, r * 0.95);
        ctx.beginPath();
        ctx.arc(0, r * 0.62, r * 0.36, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#8294ad';
        ctx.lineWidth = 1.2;
        for (let i = 0; i < 3; i++) {
          const y = -r * 0.7 + i * r * 0.35;
          ctx.beginPath();
          ctx.moveTo(r * 0.3, y);
          ctx.lineTo(r * 0.5, y);
          ctx.stroke();
        }
        break;
      }
    }
    ctx.restore();
  }

  // 블록 한 칸 (px, py: 좌상단 좌표)
  function drawCell(ctx, px, py, item, size, scale = 1) {
    const s = size * scale;
    const cx = px + size / 2;
    const cy = py + size / 2;
    const x = cx - s / 2 + 2;
    const y = cy - s / 2 + 2;
    const w = s - 4;
    ctx.save();
    const grad = ctx.createLinearGradient(0, y, 0, y + w);
    grad.addColorStop(0, item.fill);
    grad.addColorStop(1, item.dark);
    rr(ctx, x, y, w, w, Math.min(10, w * 0.28));
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(31,43,82,0.4)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.beginPath();
    ctx.ellipse(x + w * 0.3, y + w * 0.22, w * 0.16, w * 0.09, -0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.translate(cx, cy);
    drawIcon(ctx, item.id, s * 0.36);
    ctx.restore();
  }

  function drawParticle(ctx, p) {
    const s = p.size;
    ctx.save();
    ctx.globalAlpha = clamp01(p.life / p.max);
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    switch (p.kind) {
      case 'star':
        starPath(ctx, s * 1.2);
        ctx.fillStyle = '#fff3a3';
        ctx.fill();
        break;
      case 'sparkle':
        ctx.beginPath();
        ctx.moveTo(0, -s * 1.4);
        ctx.quadraticCurveTo(0, 0, s * 1.4, 0);
        ctx.quadraticCurveTo(0, 0, 0, s * 1.4);
        ctx.quadraticCurveTo(0, 0, -s * 1.4, 0);
        ctx.quadraticCurveTo(0, 0, 0, -s * 1.4);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        break;
      case 'cross':
        ctx.fillStyle = '#ff6b8a';
        ctx.fillRect(-s * 0.35, -s, s * 0.7, s * 2);
        ctx.fillRect(-s, -s * 0.35, s * 2, s * 0.7);
        break;
      case 'pill':
        rr(ctx, -s * 1.1, -s * 0.45, s * 2.2, s * 0.9, s * 0.45);
        ctx.fillStyle = p.color;
        ctx.fill();
        break;
      case 'heart':
        heartPath(ctx, s * 0.9);
        ctx.fillStyle = '#ffb3c7';
        ctx.fill();
        break;
    }
    ctx.restore();
  }

  // ---------- 게임판 그리기 ----------
  function drawBoard(now) {
    const T = THEMES[theme];
    const ctx = bctx;
    ctx.clearRect(0, 0, W, H);
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, T.boardTop);
    bg.addColorStop(1, T.board);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = T.grid;
    ctx.lineWidth = 1;
    for (let x = 1; x < COLS; x++) {
      ctx.beginPath(); ctx.moveTo(x * CELL + 0.5, 0); ctx.lineTo(x * CELL + 0.5, H); ctx.stroke();
    }
    for (let y = 1; y < ROWS; y++) {
      ctx.beginPath(); ctx.moveTo(0, y * CELL + 0.5); ctx.lineTo(W, y * CELL + 0.5); ctx.stroke();
    }

    if (!game) return;
    const g = game;
    const animKeys = new Set(g.anim ? g.anim.cells.map(c => c.x + ',' + c.y) : []);
    const settleSkip = new Set(g.settle ? g.settle.moves.map(m => m.x + ',' + m.to) : []);

    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const c = g.grid[y][x];
        if (c === null) continue;
        const key = x + ',' + y;
        if (animKeys.has(key) || settleSkip.has(key)) continue;
        drawCell(ctx, x * CELL, y * CELL, ITEMS[c], CELL);
      }
    }

    // 중력 낙하 애니메이션
    if (g.settle) {
      const e = easeOut(clamp01((now - g.settle.start) / SETTLE_MS));
      for (const m of g.settle.moves) {
        const yy = m.from + (m.to - m.from) * e;
        drawCell(ctx, m.x * CELL, yy * CELL, ITEMS[m.c], CELL);
      }
    }

    // 제거 애니메이션: 그룹 중심으로 모인 뒤 반짝이며 사라진다
    if (g.anim) {
      const el = now - g.anim.start;
      const k = easeOut(clamp01(el / GATHER_MS)) * 0.3;
      const fp = clamp01((el - GATHER_MS) / (CLEAR_MS - GATHER_MS));
      const flash = fp > 0 ? 0.3 + 0.5 * Math.abs(Math.sin(fp * Math.PI * 3)) * (1 - fp) : 0;
      const scale = 1 - 0.15 * fp * fp;
      for (const c of g.anim.cells) {
        const x = c.x + (c.cx - c.x) * k;
        const y = c.y + (c.cy - c.y) * k;
        drawCell(ctx, x * CELL, y * CELL, ITEMS[c.c], CELL, scale);
        if (flash > 0) {
          ctx.save();
          ctx.globalAlpha = flash;
          rr(ctx, x * CELL + 3, y * CELL + 3, CELL - 6, CELL - 6, 9);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.restore();
        }
      }
    }

    // 조작 중인 블록
    if (g.piece) {
      for (const { x, y, c } of pieceCells(g.piece)) {
        drawCell(ctx, x * CELL, y * CELL, ITEMS[c], CELL);
      }
    }

    // 높은 콤보의 부드러운 빛
    if (now < glowUntil) {
      const a = (glowUntil - now) / 900 * 0.4;
      const rg = ctx.createRadialGradient(W / 2, H / 2, 20, W / 2, H / 2, H * 0.7);
      rg.addColorStop(0, T.glow);
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }

    for (const p of particles) drawParticle(ctx, p);

    for (const f of floaters) {
      const a = clamp01(f.life / f.max);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.font = `900 ${f.size}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(10,15,40,0.7)';
      ctx.fillStyle = f.color;
      const yy = f.y - (1 - a) * 24;
      ctx.strokeText(f.text, f.x, yy);
      ctx.fillText(f.text, f.x, yy);
      ctx.restore();
    }
  }

  function drawNext() {
    const ctx = nctx;
    ctx.clearRect(0, 0, 100, 130);
    if (!game) return;
    const n = game.next;
    const s = 36;
    drawCell(ctx, 32, 46, ITEMS[n.b], s);
    drawCell(ctx, 32, 82, ITEMS[n.a], s);
  }

  // ---------- 간호사 캐릭터 (SD 스타일, 캔버스로 직접 그림) ----------
  function limb(ctx, pts) {
    const path = () => {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    };
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    path();
    ctx.strokeStyle = '#a9dfcf';
    ctx.lineWidth = 20;
    ctx.stroke();
    path();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 15;
    ctx.stroke();
  }

  function hand(ctx, x, y) {
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.fillStyle = '#ffe3d0';
    ctx.fill();
    ctx.strokeStyle = '#e0b9a2';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  function drawNurse(ctx, mood, t, win) {
    const T = THEMES[theme];
    const SW = 200;
    const SH = 240;
    ctx.clearRect(0, 0, SW, SH);

    // 배경 (테마별 분위기)
    const bg = ctx.createLinearGradient(0, 0, 0, SH);
    bg.addColorStop(0, T.nurse[0]);
    bg.addColorStop(1, T.nurse[1]);
    rr(ctx, 2, 2, SW - 4, SH - 4, 18);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.save();
    ctx.clip();
    if (theme === 'day') {
      ctx.fillStyle = 'rgba(255,246,176,0.9)';
      ctx.beginPath(); ctx.arc(SW - 28, 26, 16, 0, Math.PI * 2); ctx.fill();
    } else if (theme === 'evening') {
      ctx.fillStyle = 'rgba(255,224,138,0.8)';
      ctx.beginPath(); ctx.arc(SW - 30, SH - 30, 34, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.strokeStyle = 'rgba(57,255,154,0.18)';
      ctx.lineWidth = 1;
      for (let y = 40; y < SH; y += 20) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(SW, y); ctx.stroke();
      }
    }
    ctx.restore();

    const bob = mood === 'joy' || mood === 'applause'
      ? -Math.abs(Math.sin(t * 7)) * 5
      : mood === 'idle' ? Math.sin(t * 2.2) * 1.5 : 0;
    ctx.save();
    ctx.translate(0, bob);

    // 간호복 (몸통)
    ctx.beginPath();
    ctx.moveTo(62, 166);
    ctx.lineTo(138, 166);
    ctx.quadraticCurveTo(150, 200, 156, 236);
    ctx.lineTo(44, 236);
    ctx.quadraticCurveTo(50, 200, 62, 166);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#a9dfcf';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(84, 166);
    ctx.lineTo(100, 186);
    ctx.lineTo(116, 166);
    ctx.lineWidth = 5;
    ctx.stroke();
    // 가슴 배지 (십자)
    ctx.fillStyle = '#ff8fb0';
    ctx.fillRect(122, 190, 6, 14);
    ctx.fillRect(118, 194, 14, 6);

    // 팔
    const skinHand = [];
    if (mood === 'joy') {
      limb(ctx, [[62, 176], [40, 128]]);
      limb(ctx, [[138, 176], [160, 128]]);
      skinHand.push([40, 128], [160, 128]);
    } else if (mood === 'applause') {
      const gap = 6 + 10 * (0.5 + 0.5 * Math.sin(t * 12));
      limb(ctx, [[66, 180], [100 - gap / 2, 168]]);
      limb(ctx, [[134, 180], [100 + gap / 2, 168]]);
      skinHand.push([100 - gap / 2, 168], [100 + gap / 2, 168]);
    } else if (mood === 'tense') {
      limb(ctx, [[62, 178], [52, 140]]);
      limb(ctx, [[138, 178], [148, 140]]);
      skinHand.push([52, 138], [148, 138]);
    } else if (mood === 'defeat') {
      limb(ctx, [[62, 180], [52, 212]]);
      limb(ctx, [[138, 180], [148, 212]]);
      skinHand.push([52, 212], [148, 212]);
    } else {
      // 응원하는 자세: 오른팔 들어 주먹
      const pump = 6 * Math.abs(Math.sin(t * 4));
      limb(ctx, [[138, 176], [160, 150 - pump], [166, 126 - pump]]);
      limb(ctx, [[62, 178], [50, 206]]);
      skinHand.push([166, 126 - pump], [50, 206]);
    }
    for (const [hx, hy] of skinHand) hand(ctx, hx, hy);

    // 목
    ctx.fillStyle = '#ffe3d0';
    rr(ctx, 92, 148, 16, 22, 6);
    ctx.fill();

    // 머리: 뒷머리 → 얼굴 → 앞머리 → 간호모
    ctx.fillStyle = '#7a4e42';
    ctx.beginPath();
    ctx.ellipse(100, 110, 56, 52, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffe3d0';
    ctx.beginPath();
    ctx.arc(100, 108, 48, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#7a4e42';
    ctx.beginPath();
    ctx.moveTo(54, 96);
    ctx.quadraticCurveTo(66, 70, 100, 72);
    ctx.quadraticCurveTo(134, 70, 146, 96);
    ctx.quadraticCurveTo(128, 84, 100, 86);
    ctx.quadraticCurveTo(72, 84, 54, 96);
    ctx.closePath();
    ctx.fill();
    rr(ctx, 66, 40, 68, 30, 12);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#cfd8e3';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#ff8fb0';
    ctx.fillRect(97, 47, 6, 16);
    ctx.fillRect(92, 52, 16, 6);

    // 볼 터치
    ctx.fillStyle = 'rgba(255,143,176,0.5)';
    ctx.beginPath(); ctx.ellipse(72, 124, 7, 4.5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(128, 124, 7, 4.5, 0, 0, Math.PI * 2); ctx.fill();

    // 눈 (표정별)
    const ink = '#2d2a3e';
    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    if (mood === 'joy' || mood === 'applause') {
      ctx.beginPath(); ctx.arc(80, 112, 6, Math.PI, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(120, 112, 6, Math.PI, Math.PI * 2); ctx.stroke();
    } else if (mood === 'tense') {
      for (const ex of [80, 120]) {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.ellipse(ex, 110, 7, 8, 0, 0, Math.PI * 2); ctx.fill();
        ctx.lineWidth = 1.5; ctx.stroke();
        ctx.fillStyle = ink;
        ctx.beginPath(); ctx.arc(ex, 111, 3, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = '#9fdcff';
      ctx.beginPath();
      ctx.moveTo(142, 74);
      ctx.quadraticCurveTo(136, 86, 142, 92);
      ctx.quadraticCurveTo(148, 86, 142, 74);
      ctx.fill();
    } else if (mood === 'defeat') {
      ctx.beginPath(); ctx.moveTo(74, 108); ctx.lineTo(86, 112); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(114, 112); ctx.lineTo(126, 108); ctx.stroke();
      ctx.fillStyle = '#8fd3ff';
      ctx.beginPath(); ctx.arc(86, 124, 3, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.beginPath(); ctx.ellipse(80, 110, 4, 5, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(120, 110, 4, 5, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(81, 108, 1.5, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(121, 108, 1.5, 0, Math.PI * 2); ctx.fill();
    }

    // 입
    ctx.strokeStyle = ink;
    ctx.fillStyle = '#8b3a5a';
    ctx.lineWidth = 2.2;
    if (mood === 'joy') {
      ctx.beginPath(); ctx.moveTo(90, 126); ctx.arc(100, 126, 10, 0, Math.PI); ctx.closePath(); ctx.fill();
    } else if (mood === 'applause') {
      ctx.beginPath(); ctx.moveTo(88, 126); ctx.arc(100, 126, 12, 0, Math.PI); ctx.closePath(); ctx.fill();
    } else if (mood === 'tense') {
      ctx.beginPath();
      ctx.moveTo(92, 132);
      ctx.quadraticCurveTo(96, 128, 100, 132);
      ctx.quadraticCurveTo(104, 136, 108, 132);
      ctx.stroke();
    } else if (mood === 'defeat') {
      ctx.beginPath(); ctx.arc(100, 140, 8, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
    } else {
      ctx.beginPath(); ctx.arc(100, 126, 7, Math.PI * 0.15, Math.PI * 0.85); ctx.stroke();
    }

    ctx.restore();

    // 말풍선
    const label = win && mood === 'applause' ? '수고했어요!' : LABELS[mood];
    ctx.font = 'bold 13px system-ui, "Malgun Gothic", sans-serif';
    const tw = ctx.measureText(label).width;
    rr(ctx, 100 - tw / 2 - 8, 6, tw + 16, 24, 10);
    ctx.fillStyle = 'rgba(255,255,255,0.93)';
    ctx.fill();
    ctx.fillStyle = '#24415e';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 100, 18);
  }

  // ---------- 화면 (HUD, 오버레이, 테마) ----------
  const OVERLAYS = {
    title: $('titleScreen'),
    how: $('howScreen'),
    pause: $('pauseScreen'),
    result: $('resultScreen'),
  };
  function showOverlay(name) {
    for (const key of Object.keys(OVERLAYS)) OVERLAYS[key].hidden = key !== name;
  }

  function applyTheme() {
    document.body.dataset.theme = theme;
  }

  function setTheme(t) {
    theme = t;
    writeRaw(KEY.theme, t);
    applyTheme();
    refreshTitle();
    updateHUD();
  }

  function setDiff(d) {
    diff = d;
    writeRaw(KEY.diff, d);
    refreshTitle();
    updateHUD();
  }

  function toggleMute() {
    muted = !muted;
    writeRaw(KEY.mute, muted ? '1' : '0');
    refreshMute();
  }

  function refreshMute() {
    document.querySelectorAll('[data-mute]').forEach(btn => {
      btn.textContent = muted ? '소리 켜기 (M)' : '소리 끄기 (M)';
      btn.setAttribute('aria-pressed', String(muted));
    });
  }

  function refreshTitle() {
    document.querySelectorAll('.theme-btn').forEach(btn =>
      btn.setAttribute('aria-pressed', String(btn.dataset.theme === theme)));
    document.querySelectorAll('.diff-btn').forEach(btn =>
      btn.setAttribute('aria-pressed', String(btn.dataset.diff === diff)));
    for (const d of Object.keys(DIFFICULTIES)) $('best-' + d).textContent = fmt(best[d]);
    $('titleBest').textContent = fmt(best[diff]);
  }

  function showResult(g, win, isNew) {
    const status = $('resStatus');
    status.textContent = win ? 'SHIFT COMPLETE' : 'GAME OVER';
    status.className = 'status ' + (win ? 'win' : 'lose');
    $('resDiff').textContent = `(${DIFFICULTIES[g.diff].label})`;
    $('resScore').textContent = fmt(g.score);
    $('resBest').textContent = fmt(best[g.diff]);
    $('resCombo').textContent = g.maxChain >= 2 ? `${g.maxChain} COMBO` : '없음';
    $('resCleared').textContent = fmt(g.cleared);
    $('resStage').textContent = stageOf(g.cleared);
    $('resTime').textContent = fmtTime(g.playMs);
    $('newRecord').hidden = !isNew;
    $('confetti').textContent = '';
  }

  function updateHUD() {
    const g = game;
    const d = g ? g.diff : diff;
    $('score').textContent = fmt(g ? g.score : 0);
    $('best').textContent = fmt(best[d]);
    $('stage').textContent = g ? stageOf(g.cleared) : 1;
    $('cleared').textContent = g ? fmt(g.cleared) : 0;
    $('target').textContent = SHIFT_TARGET;
    $('maxcombo').textContent = g ? g.maxChain : 0;
    $('time').textContent = fmtTime(g ? g.playMs : 0);
    $('diffName').textContent = DIFFICULTIES[d].label;
    $('themeName').textContent = THEMES[theme].label;
    const pauseLabel = phase === 'paused' ? '계속 (P)' : '일시정지 (P)';
    if ($('btnPause').textContent !== pauseLabel) $('btnPause').textContent = pauseLabel;
  }

  // ---------- 입력 ----------
  function inGame() {
    return phase === 'playing' || phase === 'clearing' || phase === 'paused';
  }

  window.addEventListener('keydown', e => {
    if (e.key === 'm' || e.key === 'M') {
      if (!e.repeat) toggleMute();
      return;
    }
    if (!inGame()) return;
    switch (e.key) {
      case 'ArrowLeft': e.preventDefault(); act('left'); break;
      case 'ArrowRight': e.preventDefault(); act('right'); break;
      case 'ArrowUp': e.preventDefault(); if (!e.repeat) act('rotate'); break;
      case 'ArrowDown': e.preventDefault(); softDown = true; break;
      case ' ': e.preventDefault(); if (!e.repeat) act('drop'); break;
      case 'p': case 'P': if (!e.repeat) togglePause(); break;
    }
  });
  window.addEventListener('keyup', e => {
    if (e.key === 'ArrowDown') softDown = false;
  });
  window.addEventListener('blur', () => { softDown = false; });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && (phase === 'playing' || phase === 'clearing')) togglePause();
  });

  // 터치 버튼: 누르고 있으면 좌·우 이동을 반복하고 아래는 계속 빠르게 낙하
  let holdTimer = null;
  function stopHold() {
    clearTimeout(holdTimer);
    holdTimer = null;
    softDown = false;
  }
  document.querySelectorAll('.touch-btn').forEach(btn => {
    const action = btn.dataset.act;
    btn.addEventListener('pointerdown', e => {
      e.preventDefault();
      ensureAudio();
      if (action === 'pause') { togglePause(); return; }
      if (!inGame()) return;
      if (action === 'down') { softDown = true; return; }
      act(action);
      if (action === 'left' || action === 'right') {
        const repeat = () => {
          act(action);
          holdTimer = setTimeout(repeat, 90);
        };
        holdTimer = setTimeout(repeat, 200);
      }
    });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) {
      btn.addEventListener(ev, stopHold);
    }
  });

  $('btnStart').addEventListener('click', startGame);
  $('btnHow').addEventListener('click', () => showOverlay('how'));
  $('btnHowClose').addEventListener('click', () => showOverlay('title'));
  $('btnPause').addEventListener('click', togglePause);
  $('btnHome').addEventListener('click', showTitle);
  $('btnResume').addEventListener('click', togglePause);
  $('btnRestart').addEventListener('click', startGame);
  $('btnPauseHome').addEventListener('click', showTitle);
  $('btnRetry').addEventListener('click', startGame);
  $('btnResultHome').addEventListener('click', showTitle);
  document.querySelectorAll('.theme-btn').forEach(btn =>
    btn.addEventListener('click', () => setTheme(btn.dataset.theme)));
  document.querySelectorAll('.diff-btn').forEach(btn =>
    btn.addEventListener('click', () => setDiff(btn.dataset.diff)));
  document.querySelectorAll('[data-mute]').forEach(btn =>
    btn.addEventListener('click', () => { ensureAudio(); toggleMute(); }));

  // ---------- 메인 루프 ----------
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(64, now - last);
    last = now;
    update(now, dt);
    drawBoard(now);
    drawNext();
    const m = currentMood(now);
    const t = now / 1000;
    for (const ctx of nurseCtxs) drawNurse(ctx, m, t, !!(game && game.win));
    updateHUD();
    requestAnimationFrame(frame);
  }

  applyTheme();
  refreshMute();
  showTitle();
  requestAnimationFrame(frame);
}
