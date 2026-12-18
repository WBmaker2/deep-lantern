// 심해 등불 — Deep Lantern
// Canvas 2D + WebAudio only. No external assets.
//
// 조작: 화면(또는 Space / ↑ / W)을 누르고 있으면 상승, 떼면 가라앉습니다.
//       누르고 있는 위치(또는 ← → / A D)로 좌우로 헤엄칩니다.
// 목표: 등불이 꺼지기 전에 최대한 깊이 내려가고 플랑크톤을 모아 점수를 올립니다.

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");

// ---------------------------------------------------------------------------
// DOM
// ---------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const ui = {
  hud: $("hud"),
  score: $("score"),
  bestInline: $("best-inline"),
  depth: $("depth"),
  zoneLabel: $("zone-label"),
  zoneBanner: $("zone-banner"),
  zoneBannerText: $("zone-banner-text"),
  tutorialChip: $("tutorial-chip"),
  fuelMeter: $("fuel-meter"),
  fuelFill: $("fuel-fill"),
  fuelPct: $("fuel-pct"),
  muteBtn: $("mute-btn"),
  iconSoundOn: $("icon-sound-on"),
  iconSoundOff: $("icon-sound-off"),
  pauseBtn: $("pause-btn"),
  titleScreen: $("title-screen"),
  startBtn: $("start-btn"),
  titleBest: $("title-best"),
  pauseScreen: $("pause-screen"),
  resumeBtn: $("resume-btn"),
  restartPauseBtn: $("restart-from-pause-btn"),
  quitPauseBtn: $("quit-from-pause-btn"),
  gameoverScreen: $("gameover-screen"),
  retryBtn: $("retry-btn"),
  homeBtn: $("home-btn"),
  finalScore: $("final-score"),
  recordBadge: $("record-badge"),
  finalBest: $("final-best"),
  statDepth: $("stat-depth"),
  statPlankton: $("stat-plankton"),
  statTime: $("stat-time"),
  live: $("live-region"),
  updatesScreen: $("updates-screen"),
  updatesBtn: $("updates-btn"),
  updatesCloseBtn: $("updates-close-btn"),
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, k) => a + (b - a) * k;
const rand = (a, b) => a + Math.random() * (b - a);

/** Smooth curve from edge0 to edge1; works even when edge0 > edge1. */
function sstep(edge0, edge1, x) {
  const d = edge1 - edge0;
  const f = d === 0 ? (x >= edge1 ? 1 : 0) : clamp((x - edge0) / d, 0, 1);
  return f * f * (3 - 2 * f);
}

function mod(n, m) {
  return ((n % m) + m) % m;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t0 = Math.imul(a ^ (a >>> 15), 1 | a);
    t0 = (t0 + Math.imul(t0 ^ (t0 >>> 7), 61 | t0)) ^ t0;
    return ((t0 ^ (t0 >>> 14)) >>> 0) / 4294967296;
  };
}

const fmt = (n) => Math.round(n).toLocaleString("ko-KR");

function readStore(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v;
  } catch {
    return fallback;
  }
}

function writeStore(key, value) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    /* private mode or file:// — the game still works without storage */
  }
}

function rgbCss(c, a = 1) {
  return `rgba(${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])}, ${a})`;
}

function mixRgb(a, b, k) {
  return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
}

// ---------------------------------------------------------------------------
// Audio — synthesized ambience & effects, no sound files
// ---------------------------------------------------------------------------
const sound = (() => {
  const VOLUME = 0.9;
  const PENTA = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51, 1567.98, 1760.0];
  const GOLDEN_NOTES = [783.99, 987.77, 1174.66, 1567.98];
  const ZONE_NOTES = [659.25, 987.77];
  const OVER_NOTES = [392.0, 329.63, 261.63, 196.0, 146.83];

  let ac = null;
  let master = null;
  let ambientGain = null;
  let ambientStarted = false;
  let muted = readStore("deep-lantern-muted", "0") === "1";
  let ducked = false;

  function ensure() {
    if (ac) {
      if (ac.state === "suspended") ac.resume().catch(() => {});
      return ac;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      ac = new AC();
    } catch {
      ac = null;
      return null;
    }
    master = ac.createGain();
    master.gain.value = muted ? 0 : VOLUME;
    master.connect(ac.destination);
    startAmbient();
    if (ac.state === "suspended") ac.resume().catch(() => {});
    return ac;
  }

  function startAmbient() {
    if (ambientStarted || !ac) return;
    ambientStarted = true;
    ambientGain = ac.createGain();
    ambientGain.gain.value = 0.5;
    ambientGain.connect(master);

    const drone = (freq, type, gain) => {
      const o = ac.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      const g = ac.createGain();
      g.gain.value = gain;
      o.connect(g);
      g.connect(ambientGain);
      o.start();
    };
    drone(55, "sine", 0.055);
    drone(82.41, "sine", 0.026);
    drone(110.2, "triangle", 0.011);

    // Soft sea hum from looped low-passed noise.
    const len = ac.sampleRate * 2;
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const data = buf.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.02 * w) / 1.02;
      data[i] = lastOut * 3.2;
    }
    const src = ac.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const lp = ac.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 320;
    lp.Q.value = 0.4;
    const ng = ac.createGain();
    ng.gain.value = 0.14;
    src.connect(lp);
    lp.connect(ng);
    ng.connect(ambientGain);
    src.start();

    const lfo = ac.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoG = ac.createGain();
    lfoG.gain.value = 0.11;
    lfo.connect(lfoG);
    lfoG.connect(ambientGain.gain);
    lfo.start();
  }

  function tone(freq, type, when, dur, gain, freqEnd) {
    if (!ac) return;
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, when);
    if (freqEnd) o.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), when + dur);
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), when + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    o.connect(g);
    g.connect(master);
    o.start(when);
    o.stop(when + dur + 0.04);
  }

  function noise(when, dur, gain, cutoff, type = "lowpass") {
    if (!ac) return;
    const len = Math.max(1, Math.floor(ac.sampleRate * dur));
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ac.createBufferSource();
    src.buffer = buf;
    const f = ac.createBiquadFilter();
    f.type = type;
    f.frequency.value = cutoff;
    const g = ac.createGain();
    g.gain.setValueAtTime(gain, when);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    src.connect(f);
    f.connect(g);
    g.connect(master);
    src.start(when);
  }

  function applyDuck() {
    if (!ac || !ambientGain) return;
    const target = ducked ? 0.22 : 0.5;
    ambientGain.gain.setTargetAtTime(target, ac.currentTime, 0.12);
  }

  return {
    ensure,
    debugState: () => ({ created: !!ac, state: ac ? ac.state : "none", muted, ducked }),
    isMuted: () => muted,
    setMuted(next) {
      muted = next;
      writeStore("deep-lantern-muted", muted ? "1" : "0");
      if (!muted) ensure();
      if (ac && master) master.gain.setTargetAtTime(muted ? 0 : VOLUME, ac.currentTime, 0.03);
    },
    toggleMuted() {
      this.setMuted(!muted);
      return muted;
    },
    setDucked(next) {
      ducked = next;
      applyDuck();
    },
    playStart() {
      if (!ac) return;
      const n = ac.currentTime;
      tone(523.25, "sine", n, 0.5, 0.07);
      tone(783.99, "sine", n + 0.1, 0.5, 0.06);
      tone(1046.5, "triangle", n + 0.2, 0.6, 0.05);
      noise(n, 0.55, 0.045, 900);
    },
    playCollect(combo, golden) {
      if (!ac) return;
      const n = ac.currentTime;
      if (golden) {
        GOLDEN_NOTES.forEach((freq, i) => {
          tone(freq, "triangle", n + i * 0.055, 0.38, 0.1);
          tone(freq * 2, "sine", n + i * 0.055, 0.22, 0.03);
        });
        noise(n, 0.25, 0.02, 5200, "highpass");
      } else {
        const freq = PENTA[(combo - 1) % PENTA.length];
        tone(freq, "sine", n, 0.32, 0.115);
        tone(freq * 2, "triangle", n, 0.18, 0.032);
      }
    },
    playHit() {
      if (!ac) return;
      const n = ac.currentTime;
      tone(172, "sawtooth", n, 0.28, 0.14, 55);
      tone(92, "sine", n, 0.34, 0.22, 45);
      noise(n, 0.22, 0.2, 520);
    },
    playBubble() {
      if (!ac) return;
      const n = ac.currentTime;
      const f = rand(360, 640);
      tone(f, "sine", n, 0.07, 0.026, f * 1.3);
    },
    playWarning() {
      if (!ac) return;
      const n = ac.currentTime;
      tone(660, "sine", n, 0.09, 0.042);
      tone(523.25, "sine", n + 0.14, 0.11, 0.04);
    },
    playZone() {
      if (!ac) return;
      const n = ac.currentTime;
      ZONE_NOTES.forEach((freq, i) => tone(freq, "sine", n + i * 0.09, 0.55, 0.045));
    },
    playGameOver() {
      if (!ac) return;
      const n = ac.currentTime;
      OVER_NOTES.forEach((freq, i) => {
        tone(freq, "triangle", n + i * 0.16, 0.65, 0.11);
        tone(freq / 2, "sine", n + i * 0.16, 0.7, 0.06);
      });
      noise(n, 1.1, 0.08, 380);
    },
  };
})();

// ---------------------------------------------------------------------------
// Constants & state
// ---------------------------------------------------------------------------
const METER = 8; // world pixels per meter
const CHUNK = 760; // world pixels per generated chunk
const MAX_FUEL = 30; // seconds of lantern light at 100%
const START_FUEL = 24;
const DRAIN_PER_SEC = 1.0;
const LOW_FUEL = 0.22;
const PLANKTON_FUEL = 2.0;
const GOLDEN_FUEL = 5.0;
const HIT_FUEL = 5.5;
const PLANKTON_SCORE = 10;
const GOLDEN_SCORE = 50;
const INVULN_TIME = 1.35;
const MAX_PARTICLES = 260;
const MAX_BUBBLES = 80;

const ZONES = [
  { at: 0, name: "햇살의 수면" },
  { at: 95, name: "푸른 여울" },
  { at: 285, name: "어스름 심해" },
  { at: 570, name: "캄캄한 심해" },
  { at: 950, name: "무저갱" },
];

const BG_STOPS = [
  { y: 0, top: [13, 68, 88], bottom: [5, 38, 54] },
  { y: 1500, top: [8, 44, 68], bottom: [4, 24, 42] },
  { y: 3400, top: [7, 19, 45], bottom: [3, 9, 26] },
  { y: 6500, top: [4, 7, 22], bottom: [1, 3, 10] },
  { y: 10000, top: [2, 3, 12], bottom: [0, 1, 5] },
];

let W = 0;
let H = 0;
let DPR = 1;
let prefersReducedMotion = false;
try {
  prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
} catch {
  /* ignore */
}

let state = "title"; // title | playing | paused | gameover
let updatesOpen = false; // update-history modal on the title screen
let t = 0; // visual clock (stops while paused)
let gameT = 0; // seconds survived in the current run
let last = performance.now();

let best = readStore("deep-lantern-best", "0");
best = Number.isFinite(Number(best)) ? Math.max(0, Math.floor(Number(best))) : 0;

let player = { x: 0, y: 0, vx: 0, vy: 0, face: 1, invuln: 0, hitFlash: 0 };
let fuel = START_FUEL;
let points = 0;
let score = 0;
let depthM = 0;
let maxDepthM = 0;
let zoneIndex = 0;
let counts = { plankton: 0, golden: 0, hits: 0 };
let camY = 0;
let chunks = new Map();
let nextChunk = 0;
let bubbles = [];
let particles = [];
let floatTexts = [];
let snow = [];
let combo = 0;
let comboTimer = 0;
let bubbleTick = 0;
let warnTick = 0;
let tutorialHold = 0;
let tutorialDone = false;
let shake = 0;
let gameOverAt = 0;
let newBest = false;
let zoneBannerTimer = 0;
let fxCache = { vignette: null, vw: 0, vh: 0 };

let hudCache = { score: -1, depth: -1, pct: -1, zone: -1, low: null, best: -1 };

const keys = new Set();
let pointerHeld = false;
let pointerId = null;
let pointerX = null;

const ambient = { layout: null, items: [], jellies: [], bubbleTick: 0 };

// ---------------------------------------------------------------------------
// Canvas sizing, snow & title ambience
// ---------------------------------------------------------------------------
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = Math.max(320, window.innerWidth);
  H = Math.max(320, window.innerHeight);
  canvas.width = Math.round(W * DPR);
  canvas.height = Math.round(H * DPR);
  canvas.style.width = `${W}px`;
  canvas.style.height = `${H}px`;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

  if (player) player.x = clamp(player.x, 24, W - 24);

  snow = [];
  const tints = ["#c8f4ff", "#a8ecff", "#d8f0ff", "#c4d8ff"];
  for (let i = 0; i < 86; i++) {
    snow.push({
      x: Math.random(),
      y: Math.random() * (H + 40),
      z: Math.random(),
      r: rand(0.8, 2.4),
      phase: rand(0, Math.PI * 2),
      tint: tints[Math.floor(Math.random() * tints.length)],
    });
  }
  fxCache.vignette = null;

  buildAmbient();
}

function buildAmbient() {
  // Mirrors the CSS: wide desktop windows and short landscape screens put the
  // title card on the left and the swimming fish on the right.
  const side = (W >= 860 && H >= 640) || (W >= 700 && H <= 520 && W >= H * 1.35);
  const mobile = !side;
  const cx = mobile ? W * 0.5 : W * 0.72;
  const cy = mobile ? H * 0.2 : H * 0.5;
  ambient.layout = { mobile, cx, cy };
  ambient.bubbleTick = 0.25;

  const rng = mulberry32(20261218);
  const items = [];
  if (mobile) {
    for (let i = 0; i < 9; i++) {
      items.push({
        xf: 0.1 + rng() * 0.8,
        yf: 0.06 + rng() * 0.2,
        kind: i === 2 ? "golden" : "plankton",
        phase: rng() * 6.28,
        bobSpeed: 1.1 + rng(),
      });
    }
  } else {
    for (let i = 0; i < 14; i++) {
      items.push({
        xf: 0.54 + rng() * 0.42,
        yf: 0.16 + rng() * 0.68,
        kind: i === 3 ? "golden" : "plankton",
        phase: rng() * 6.28,
        bobSpeed: 1.1 + rng(),
      });
    }
  }
  ambient.items = items;
  ambient.jellies = mobile
    ? [{ xf: 0.86, yf: 0.09, phase: 0.5, pulse: 1.6 }]
    : [
        { xf: 0.91, yf: 0.24, phase: 0.5, pulse: 1.6 },
        { xf: 0.58, yf: 0.8, phase: 2.1, pulse: 1.9 },
      ];
}

function ambientFishPos() {
  const { mobile, cx, cy } = ambient.layout;
  return {
    x: cx + (mobile ? Math.sin(t * 0.5) * 10 : Math.sin(t * 0.45) * 26),
    y: cy + Math.sin(t * 0.8) * (mobile ? 8 : 18),
  };
}

// ---------------------------------------------------------------------------
// World generation
// ---------------------------------------------------------------------------
function makePlankton(xFrac, worldY, kind, seed) {
  return {
    kind,
    xFrac,
    y: worldY,
    phase: seed * 1.37 + 0.4,
    bob: kind === "golden" ? 8 : 5,
    bobSpeed: kind === "golden" ? 1.5 : 1.4,
    r: kind === "golden" ? 7 : 4.8,
    taken: false,
  };
}

function generateChunk(k) {
  const top = k * CHUNK;
  const items = [];
  const hazards = [];
  const decos = [];
  const nominalW = Math.max(W, 320);

  // --- background silhouettes -------------------------------------------
  const kelpCount = 2 + Math.floor(Math.random() * 3);
  for (let i = 0; i < kelpCount; i++) {
    const left = Math.random() < 0.5;
    decos.push({
      type: "kelp",
      x: left ? rand(0.025, 0.14) : rand(0.86, 0.975),
      y: top + rand(90, CHUNK),
      height: rand(140, 300),
      phase: rand(0, 6.28),
    });
  }
  if (k === 0 || Math.random() < 0.72) {
    decos.push({
      type: "rock",
      x: Math.random() < 0.5 ? rand(-0.02, 0.1) : rand(0.9, 1.02),
      y: top + rand(220, CHUNK - 20),
      size: rand(70, 130),
    });
  }

  // --- plankton ----------------------------------------------------------
  if (k === 0) {
    // A gentle teaching trail near the surface.
    const trail = [
      [0.5, 170], [0.54, 218], [0.6, 264], [0.6, 318], [0.54, 364],
      [0.46, 418], [0.42, 476], [0.48, 540], [0.56, 600], [0.5, 668],
    ];
    trail.forEach(([xf, yOff], i) => items.push(makePlankton(xf, top + yOff, "plankton", i + 1)));
    items.push(makePlankton(0.28, top + 566, "golden", 41));
  } else {
    const clusterCount = 2 + (Math.random() < 0.55 ? 1 : 0) + (k > 6 && Math.random() < 0.4 ? 1 : 0);
    const used = [];
    for (let c = 0; c < clusterCount; c++) {
      const count = 2 + Math.floor(Math.random() * 3);
      let base = { x: rand(0.14, 0.86), y: rand(90, CHUNK - 90) };
      for (let tries = 0; tries < 14; tries++) {
        const cand = { x: rand(0.14, 0.86), y: rand(90, CHUNK - 90) };
        if (used.every((u) => Math.abs(u.x - cand.x) * nominalW + Math.abs(u.y - cand.y) > 130)) {
          base = cand;
          break;
        }
      }
      used.push(base);
      const dir = Math.random() < 0.5 ? 1 : -1;
      const slope = rand(-0.95, 0.95);
      const spacing = rand(42, 54);
      for (let i = 0; i < count; i++) {
        const off = (i - (count - 1) / 2) * spacing;
        let xf = base.x + (off * dir) / nominalW;
        xf = clamp(xf, 0.08, 0.92);
        const yOff = clamp(base.y + off * slope * dir * 0.6 + Math.sin(i * 1.4 + c) * 10, 56, CHUNK - 56);
        items.push(makePlankton(xf, top + yOff, "plankton", c * 10 + i + 1));
      }
    }

    const goldenChance = Math.min(0.85, 0.5 + k * 0.03);
    const goldenCount = (Math.random() < goldenChance ? 1 : 0) + (k >= 5 && Math.random() < 0.28 ? 1 : 0);
    for (let g = 0; g < goldenCount; g++) {
      let pos = { x: rand(0.15, 0.85), y: rand(100, CHUNK - 100) };
      for (let tries = 0; tries < 16; tries++) {
        const cand = { x: rand(0.12, 0.88), y: rand(90, CHUNK - 90) };
        const clear = items.every((it) => Math.abs(it.xFrac - cand.x) * nominalW + Math.abs(it.y - (top + cand.y)) > 88);
        if (clear) {
          pos = cand;
          break;
        }
      }
      items.push(makePlankton(pos.x, top + pos.y, "golden", 500 + k + g * 17));
    }
  }

  // --- hazards -----------------------------------------------------------
  // Narrow screens have much less room to dodge, so thin the hazards there.
  let jellies = k === 0 ? 0 : Math.min(4, 1 + Math.floor((k - 1) / 2));
  let fishes = k < 2 ? 0 : Math.min(2, 1 + Math.floor((k - 2) / 4));
  if (W < 600) {
    if (k >= 2) jellies = Math.max(1, jellies - 1);
    fishes = Math.min(fishes, 1);
  }
  const placedHaz = [];

  for (let i = 0; i < jellies; i++) {
    let h = { x: rand(0.12, 0.88), y: rand(150, CHUNK - 130) };
    for (let tries = 0; tries < 18; tries++) {
      const cand = { x: rand(0.12, 0.88), y: rand(150, CHUNK - 130) };
      if (placedHaz.every((p) => Math.abs(p.x - cand.x) * nominalW + Math.abs(p.y - cand.y) > 190)) {
        h = cand;
        break;
      }
    }
    placedHaz.push(h);
    hazards.push({
      type: "jelly",
      x: h.x,
      y: top + h.y,
      phase: rand(0, Math.PI * 2),
      pulse: rand(1.5, 2.2),
      driftAmp: rand(22, 46) / nominalW,
      driftSpeed: rand(0.35, 0.7),
      bobAmp: rand(10, 22),
      bobSpeed: rand(0.6, 1.1),
    });
  }

  for (let i = 0; i < fishes; i++) {
    let h = { y: rand(190, CHUNK - 150) };
    for (let tries = 0; tries < 18; tries++) {
      const candY = rand(190, CHUNK - 150);
      if (placedHaz.every((p) => Math.abs(p.y - candY) > 205)) {
        h = { y: candY };
        break;
      }
    }
    placedHaz.push({ x: 0.5, y: h.y });
    hazards.push({
      type: "fish",
      center: 0.5 + rand(-0.06, 0.06),
      y: top + h.y,
      travel: rand(0.26, 0.34),
      omega: rand(0.42, 0.62),
      phase: rand(0, Math.PI * 2),
      ampY: rand(6, 12),
    });
  }

  return { items, hazards, decos };
}

function ensureChunks() {
  const need = Math.floor((camY + H + CHUNK * 0.75) / CHUNK);
  while (nextChunk <= need) {
    chunks.set(nextChunk, generateChunk(nextChunk));
    nextChunk++;
  }
}

function itemPos(it) {
  return {
    x: it.xFrac * W + Math.sin(t * 0.9 + it.phase) * 5,
    y: it.y + Math.sin(t * it.bobSpeed + it.phase) * it.bob,
  };
}

function hazardPos(hz) {
  if (hz.type === "jelly") {
    return {
      x: (hz.x + Math.sin(t * hz.driftSpeed + hz.phase) * hz.driftAmp) * W,
      y: hz.y + Math.sin(t * hz.bobSpeed + hz.phase * 1.3) * hz.bobAmp,
    };
  }
  const a = t * hz.omega + hz.phase;
  return {
    x: (hz.center + Math.sin(a) * hz.travel) * W,
    y: hz.y + Math.sin(t * 1.2 + hz.phase) * hz.ampY,
  };
}

// ---------------------------------------------------------------------------
// Scenes & game flow
// ---------------------------------------------------------------------------
function clearInputs() {
  keys.clear();
  pointerHeld = false;
  pointerId = null;
  pointerX = null;
}

function isThrusting() {
  return pointerHeld || keys.has("Space") || keys.has("ArrowUp") || keys.has("KeyW");
}

function blurActive() {
  const el = document.activeElement;
  if (el && el !== document.body && typeof el.blur === "function") el.blur();
}

function focusLater(el, expectedScene) {
  setTimeout(() => {
    if (state !== expectedScene) return;
    try {
      el.focus({ preventScroll: true });
    } catch {
      el.focus();
    }
  }, 40);
}

function setScene(next) {
  state = next;
  document.body.dataset.scene = next;
  ui.titleScreen.hidden = next !== "title";
  ui.pauseScreen.hidden = next !== "paused";
  ui.gameoverScreen.hidden = next !== "gameover";
  ui.hud.setAttribute("aria-hidden", next === "title" || next === "gameover" ? "true" : "false");
  clearInputs();
  if (next === "playing") {
    blurActive();
  } else if (next === "title") {
    focusLater(ui.startBtn, "title");
  } else if (next === "paused") {
    focusLater(ui.resumeBtn, "paused");
  } else if (next === "gameover") {
    focusLater(ui.retryBtn, "gameover");
  }
}

function updateHud(force = false) {
  score = points + maxDepthM;
  if (force || score !== hudCache.score) {
    ui.score.textContent = fmt(score);
    hudCache.score = score;
  }
  if (force || maxDepthM !== hudCache.depth) {
    ui.depth.textContent = fmt(maxDepthM);
    hudCache.depth = maxDepthM;
  }
  const frac = clamp(fuel / MAX_FUEL, 0, 1);
  const pct = Math.ceil(frac * 100);
  if (force || pct !== hudCache.pct) {
    ui.fuelFill.style.transform = `scaleX(${frac})`;
    ui.fuelPct.textContent = `${pct}%`;
    ui.fuelMeter.setAttribute("aria-valuenow", String(pct));
    hudCache.pct = pct;
  }
  const low = frac <= LOW_FUEL;
  if (force || low !== hudCache.low) {
    ui.fuelMeter.classList.toggle("low", low);
    hudCache.low = low;
  }
  if (force || zoneIndex !== hudCache.zone) {
    ui.zoneLabel.textContent = ZONES[zoneIndex].name;
    hudCache.zone = zoneIndex;
  }
  if (force || best !== hudCache.best) {
    ui.bestInline.textContent = fmt(best);
    hudCache.best = best;
  }
}

function updateTitleBest() {
  ui.titleBest.textContent = best > 0 ? `${fmt(best)}점` : "아직 기록이 없어요";
  ui.bestInline.textContent = fmt(best);
}

function setTutorialChip(show) {
  ui.tutorialChip.classList.toggle("gone", !show);
}

function hideZoneBanner() {
  if (zoneBannerTimer) {
    clearTimeout(zoneBannerTimer);
    zoneBannerTimer = 0;
  }
  ui.zoneBanner.classList.remove("show");
}

function showZoneBanner(name) {
  ui.zoneBannerText.textContent = `${name} 진입`;
  ui.zoneBanner.classList.add("show");
  if (zoneBannerTimer) clearTimeout(zoneBannerTimer);
  zoneBannerTimer = setTimeout(() => {
    ui.zoneBanner.classList.remove("show");
    zoneBannerTimer = 0;
  }, 2300);
}

function resetRun() {
  gameT = 0;
  points = 0;
  score = 0;
  fuel = START_FUEL;
  combo = 0;
  comboTimer = 0;
  bubbleTick = 0;
  warnTick = 0;
  counts = { plankton: 0, golden: 0, hits: 0 };
  chunks.clear();
  nextChunk = 0;
  bubbles.length = 0;
  particles.length = 0;
  floatTexts.length = 0;
  player = { x: W * 0.5, y: 0, vx: 0, vy: 30, face: 1, invuln: 0, hitFlash: 0 };
  camY = -H * 0.42;
  depthM = 0;
  maxDepthM = 0;
  zoneIndex = 0;
  shake = 0;
  tutorialHold = 0;
  tutorialDone = false;
  newBest = false;
  hudCache = { score: -1, depth: -1, pct: -1, zone: -1, low: null, best: -1 };
  setTutorialChip(true);
  hideZoneBanner();
}

function startGame() {
  if (updatesOpen) closeUpdates(false);
  if (state === "gameover" && performance.now() - gameOverAt < 550) return;
  sound.ensure();
  sound.setDucked(false);
  resetRun();
  ensureChunks();
  updateHud(true);
  setScene("playing");
  sound.playStart();
}

function pauseGame() {
  if (state !== "playing") return;
  sound.setDucked(true);
  setScene("paused");
}

function resumeGame() {
  if (state !== "paused") return;
  sound.ensure();
  sound.setDucked(false);
  setScene("playing");
}

function goHome() {
  sound.setDucked(false);
  resetRun();
  setScene("title");
  updateTitleBest();
  updateHud(true);
}

function endGame() {
  if (state === "gameover") return;
  fuel = 0;
  score = points + maxDepthM;
  newBest = score > best;
  if (newBest) {
    best = score;
    writeStore("deep-lantern-best", best);
  }
  gameOverAt = performance.now();

  ui.finalScore.textContent = fmt(score);
  ui.recordBadge.hidden = !newBest;
  ui.finalBest.textContent = fmt(best);
  ui.statDepth.textContent = `${fmt(maxDepthM)}m`;
  const totalPlankton = counts.plankton + counts.golden;
  ui.statPlankton.textContent = `${fmt(totalPlankton)}마리`;
  ui.statTime.textContent = `${Math.max(1, Math.round(gameT))}초`;

  setScene("gameover");
  sound.setDucked(false);
  updateTitleBest();
  updateHud(true);
  sound.playGameOver();
  ui.live.textContent = `잠수 종료. 점수 ${score}점, 도달 깊이 ${maxDepthM}미터. ${newBest ? "새 최고 기록입니다." : ""}`;
}

function openUpdates() {
  if (state !== "title") return;
  updatesOpen = true;
  ui.titleScreen.hidden = true;
  ui.updatesScreen.hidden = false;
  try {
    ui.updatesCloseBtn.focus({ preventScroll: true });
  } catch {
    ui.updatesCloseBtn.focus();
  }
}

function closeUpdates(refocus = true) {
  if (!updatesOpen) return;
  updatesOpen = false;
  ui.updatesScreen.hidden = true;
  if (state === "title") ui.titleScreen.hidden = false;
  if (refocus) {
    try {
      ui.updatesBtn.focus({ preventScroll: true });
    } catch {
      ui.updatesBtn.focus();
    }
  }
}

function toggleMute() {
  sound.ensure();
  sound.toggleMuted();
  syncMuteButton();
}

function syncMuteButton() {
  const m = sound.isMuted();
  ui.muteBtn.setAttribute("aria-pressed", String(m));
  ui.muteBtn.setAttribute("aria-label", m ? "소리 켜기" : "소리 끄기");
  ui.iconSoundOn.hidden = m;
  ui.iconSoundOff.hidden = !m;
}

// ---------------------------------------------------------------------------
// Effects spawning
// ---------------------------------------------------------------------------
function spawnBubble() {
  if (bubbles.length >= MAX_BUBBLES) bubbles.shift();
  const speed = Math.hypot(player.vx, player.vy);
  const life = rand(0.7, 1.35);
  bubbles.push({
    x: player.x - player.face * rand(14, 22) + rand(-3, 3),
    y: player.y + rand(-5, 7),
    vx: -player.face * rand(12, 46) + player.vx * 0.12 + rand(-12, 12),
    vy: rand(-62, -22) + player.vy * 0.08,
    r: rand(1.8, 5.2),
    life,
    maxLife: life,
    speed,
  });
}

function addFloatText(x, y, text, color, size) {
  floatTexts.push({
    x,
    y,
    text,
    color,
    size,
    life: 1.05,
    maxLife: 1.05,
    vy: -48,
    vx: rand(-9, 9),
  });
}

function burst(x, y, count, colors, speed) {
  for (let i = 0; i < count; i++) {
    if (particles.length >= MAX_PARTICLES) particles.shift();
    const a = rand(0, Math.PI * 2);
    const sp = rand(0.25, 1) * speed;
    const life = rand(0.38, 0.9);
    particles.push({
      x,
      y,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp - 12,
      r: rand(1.2, 3.6),
      color: colors[Math.floor(Math.random() * colors.length)],
      life,
      maxLife: life,
      drag: 2.6,
    });
  }
}

function collectItem(it, p) {
  it.taken = true;
  const golden = it.kind === "golden";
  if (golden) counts.golden++;
  else counts.plankton++;
  const pts = golden ? GOLDEN_SCORE : PLANKTON_SCORE;
  points += pts;
  fuel = Math.min(MAX_FUEL, fuel + (golden ? GOLDEN_FUEL : PLANKTON_FUEL));
  combo = (comboTimer > 0 ? combo : 0) + 1;
  comboTimer = 2.4;
  sound.playCollect(combo, golden);
  addFloatText(p.x, p.y - 20, `+${pts}`, golden ? "#ffe08a" : "#a8fff4", golden ? 23 : 17);
  if (golden) addFloatText(p.x, p.y - 46, "등불 회복!", "#ffd27a", 13.5);
  burst(p.x, p.y, golden ? 22 : 10, golden ? ["#ffe08a", "#ffb347", "#fff6d8"] : ["#a8fff4", "#58e6ff", "#e6fffb"], golden ? 190 : 120);
  updateHud();
}

function hitHazard(p) {
  if (player.invuln > 0) return;
  player.invuln = INVULN_TIME;
  player.hitFlash = 1;
  counts.hits++;
  fuel = Math.max(0, fuel - HIT_FUEL);
  combo = 0;
  comboTimer = 0;
  shake = Math.max(shake, 9);
  const dx = player.x - p.x;
  player.vx += Math.sign(dx || 1) * 190;
  player.vy = Math.max(player.vy, 125);
  sound.playHit();
  const pctLoss = Math.round((HIT_FUEL / MAX_FUEL) * 100);
  addFloatText(player.x, player.y - 30, `등불 -${pctLoss}%`, "#ff9a9a", 17);
  burst(player.x, player.y, 15, ["#ff8f8f", "#ffb37a", "#ffffff"], 175);
  if (fuel <= 0) {
    updateHud(true);
    endGame();
  }
}

// ---------------------------------------------------------------------------
// Updates
// ---------------------------------------------------------------------------
function updatePlaying(dt) {
  gameT += dt;

  const thrust = isThrusting();

  // horizontal steering: keyboard axes + steering toward the held pointer
  let ax = 0;
  if (keys.has("ArrowLeft") || keys.has("KeyA")) ax -= 1;
  if (keys.has("ArrowRight") || keys.has("KeyD")) ax += 1;
  if (pointerHeld && pointerX !== null) {
    const dxTo = pointerX - player.x;
    if (Math.abs(dxTo) > 4) ax += clamp(dxTo * 0.02, -1, 1);
  }
  ax = clamp(ax, -1, 1);

  // vertical physics: buoyancy (sink) vs. thrust (rise with drag)
  player.vy += (thrust ? -860 : 360) * dt;
  player.vy *= Math.exp(-2.2 * dt);
  player.vy = clamp(player.vy, -390, 220);

  // horizontal physics
  player.vx += ax * 1250 * dt;
  player.vx *= Math.exp(-4.2 * dt);
  player.vx = clamp(player.vx, -330, 330);

  player.x += player.vx * dt;
  player.y += player.vy * dt;

  const margin = 22;
  if (player.x < margin) {
    player.x = margin;
    if (player.vx < 0) player.vx *= -0.35;
  }
  if (player.x > W - margin) {
    player.x = W - margin;
    if (player.vx > 0) player.vx *= -0.35;
  }
  if (Math.abs(player.vx) > 12) player.face = player.vx > 0 ? 1 : -1;

  // follow camera
  const targetCam = player.y - H * 0.42;
  camY += (targetCam - camY) * (1 - Math.exp(-5.5 * dt));
  ensureChunks();

  // depth, score & zones
  const dM = Math.max(0, Math.floor(player.y / METER));
  if (dM > maxDepthM) maxDepthM = dM;
  depthM = maxDepthM;
  let zi = 0;
  for (let i = 0; i < ZONES.length; i++) if (depthM >= ZONES[i].at) zi = i;
  if (zi !== zoneIndex) {
    zoneIndex = zi;
    showZoneBanner(ZONES[zi].name);
    sound.playZone();
  }

  // lantern fuel
  fuel -= DRAIN_PER_SEC * dt;
  if (fuel <= 0) {
    fuel = 0;
    updateHud(true);
    endGame();
    return;
  }

  // timers
  player.invuln = Math.max(0, player.invuln - dt);
  player.hitFlash = Math.max(0, player.hitFlash - dt * 2.6);
  comboTimer -= dt;
  if (comboTimer <= 0) combo = 0;

  // low fuel warning
  if (fuel / MAX_FUEL <= LOW_FUEL) {
    warnTick -= dt;
    if (warnTick <= 0) {
      warnTick = 1.3;
      sound.playWarning();
    }
  } else {
    warnTick = 0;
  }

  // tutorial hint retires after the first real thrust (or a few seconds)
  if (!tutorialDone) {
    if (thrust) tutorialHold += dt;
    if (tutorialHold > 1.0 || gameT > 9) {
      tutorialDone = true;
      setTutorialChip(false);
    }
  }

  // thrust bubbles
  if (thrust) {
    bubbleTick -= dt;
    if (bubbleTick <= 0) {
      bubbleTick = rand(0.06, 0.11);
      spawnBubble();
      sound.playBubble();
    }
  } else {
    bubbleTick = 0;
  }

  // collisions with pickups & hazards in nearby chunks
  const minK = Math.max(0, Math.floor((camY - 120) / CHUNK));
  const maxK = Math.floor((camY + H + 120) / CHUNK);
  for (let k = minK; k <= maxK; k++) {
    const ch = chunks.get(k);
    if (!ch) continue;

    for (const it of ch.items) {
      if (it.taken) continue;
      const p = itemPos(it);
      const sy = p.y - camY;
      if (sy < -80 || sy > H + 80) continue;
      const dx = p.x - player.x;
      const dy = p.y - player.y;
      const rr = 30 + it.r;
      if (dx * dx + dy * dy < rr * rr) collectItem(it, p);
    }

    for (const hz of ch.hazards) {
      const p = hazardPos(hz);
      const sy = p.y - camY;
      if (sy < -100 || sy > H + 100) continue;
      const dx = p.x - player.x;
      const dy = p.y - player.y;
      const rr = 34;
      if (dx * dx + dy * dy < rr * rr) hitHazard(p);
      if (state !== "playing") return;
    }
  }

  updateHud();
}

function updateTitle(dt) {
  if (!ambient.layout) return;
  ambient.bubbleTick -= dt;
  if (ambient.bubbleTick <= 0) {
    ambient.bubbleTick = rand(0.3, 0.6);
    const fish = ambientFishPos();
    const life = rand(0.8, 1.5);
    if (bubbles.length >= MAX_BUBBLES) bubbles.shift();
    bubbles.push({
      x: fish.x - 21 + rand(-4, 4),
      y: fish.y + rand(-4, 6),
      vx: rand(-24, -6),
      vy: rand(-46, -24),
      r: rand(1.8, 4.6),
      life,
      maxLife: life,
    });
  }
}

function updateEffects(dt) {
  for (let i = bubbles.length - 1; i >= 0; i--) {
    const b = bubbles[i];
    b.vy -= 34 * dt;
    b.vx *= Math.exp(-1.3 * dt);
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.life -= dt;
    if (b.life <= 0) bubbles.splice(i, 1);
  }
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    const drag = Math.exp(-p.drag * dt);
    p.vx *= drag;
    p.vy *= drag;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.life -= dt;
    if (p.life <= 0) particles.splice(i, 1);
  }
  for (let i = floatTexts.length - 1; i >= 0; i--) {
    const f = floatTexts[i];
    f.y += f.vy * dt;
    f.vy *= Math.exp(-2.2 * dt);
    f.x += f.vx * dt;
    f.life -= dt;
    if (f.life <= 0) floatTexts.splice(i, 1);
  }
  if (shake > 0) shake = Math.max(0, shake - dt * 30);
}

// ---------------------------------------------------------------------------
// Rendering — shared pieces
// ---------------------------------------------------------------------------
function bgColorsAt(worldY) {
  const stops = BG_STOPS;
  if (worldY <= stops[0].y) return stops[0];
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (worldY <= b.y) {
      const f = sstep(a.y, b.y, worldY);
      return { top: mixRgb(a.top, b.top, f), bottom: mixRgb(a.bottom, b.bottom, f) };
    }
  }
  return stops[stops.length - 1];
}

function drawOceanBg(depthRefY) {
  const depth = Math.max(0, depthRefY);
  const cols = bgColorsAt(depth);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, rgbCss(cols.top));
  g.addColorStop(1, rgbCss(cols.bottom));
  ctx.fillStyle = g;
  ctx.fillRect(-80, -80, W + 160, H + 160);

  // Soft light shafts near the surface.
  const rayAlpha = clamp(1 - depth / 1500, 0, 1);
  if (rayAlpha > 0.02) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < 5; i++) {
      const bx = W * (0.08 + i * 0.21) + Math.sin(t * 0.18 + i * 1.7) * 32;
      const bw = 26 + i * 9;
      const spread = 130;
      const rg = ctx.createLinearGradient(bx, -40, bx + spread * 0.5, H * 0.82);
      rg.addColorStop(0, `rgba(150, 238, 255, ${0.14 * rayAlpha})`);
      rg.addColorStop(0.55, `rgba(110, 220, 250, ${0.05 * rayAlpha})`);
      rg.addColorStop(1, "rgba(90, 200, 240, 0)");
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.moveTo(bx, -40);
      ctx.lineTo(bx + bw, -40);
      ctx.lineTo(bx + bw + spread * 1.4, H * 0.86);
      ctx.lineTo(bx + spread * 0.55, H * 0.86);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawDarkness(lx, ly, lightR) {
  const g = ctx.createRadialGradient(lx, ly, lightR * 0.22, lx, ly, lightR);
  g.addColorStop(0, "rgba(2, 7, 16, 0)");
  g.addColorStop(0.5, "rgba(2, 7, 16, 0.1)");
  g.addColorStop(0.8, "rgba(1, 5, 13, 0.66)");
  g.addColorStop(1, "rgba(1, 4, 12, 0.92)");
  ctx.fillStyle = g;
  ctx.fillRect(-90, -90, W + 180, H + 180);
}

function drawSnow(depthRefY) {
  ctx.save();
  for (const p of snow) {
    const depthF = 0.25 + p.z * 0.65;
    const y = mod(p.y - depthRefY * depthF, H + 40) - 20;
    const x = mod(p.x * W + Math.sin(t * 0.25 + p.phase) * 16 + Math.sin(t * 0.1 + p.phase) * 10, W + 20) - 10;
    ctx.globalAlpha = 0.14 + p.z * 0.3;
    ctx.fillStyle = p.tint;
    ctx.beginPath();
    ctx.arc(x, y, p.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawWarmGlow(lx, ly, lightR) {
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const g = ctx.createRadialGradient(lx, ly, 0, lx, ly, lightR * 0.9);
  g.addColorStop(0, "rgba(120, 220, 255, 0.14)");
  g.addColorStop(0.45, "rgba(60, 170, 220, 0.06)");
  g.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = g;
  ctx.fillRect(lx - lightR, ly - lightR, lightR * 2, lightR * 2);

  const w = ctx.createRadialGradient(lx, ly, 0, lx, ly, lightR * 0.5);
  w.addColorStop(0, "rgba(255, 200, 110, 0.16)");
  w.addColorStop(1, "rgba(255, 170, 70, 0)");
  ctx.fillStyle = w;
  ctx.fillRect(lx - lightR * 0.5, ly - lightR * 0.5, lightR, lightR);
  ctx.restore();
}

function entityLit(x, yScreen, lx, ly, lightR) {
  const d = Math.hypot(x - lx, yScreen - ly);
  return 0.32 + 0.68 * sstep(lightR * 1.2, lightR * 0.5, d);
}

function drawDecos() {
  const minK = Math.max(0, Math.floor((camY - 240) / CHUNK));
  const maxK = Math.floor((camY + H + 240) / CHUNK);
  const deepF = clamp((camY + H * 0.5) / 5000, 0, 1);
  for (let k = minK; k <= maxK; k++) {
    const ch = chunks.get(k);
    if (!ch) continue;
    for (const d of ch.decos) {
      const x = d.x * W;
      const y = d.y - camY;
      if (d.type === "kelp") {
        if (y < -30 || y > H + 340) continue;
        drawKelp(x, y, d, deepF);
      } else {
        if (y < -180 || y > H + 180) continue;
        drawRock(x, y, d, deepF);
      }
    }
  }
}

function drawKelp(x, y, d, deepF) {
  const col = mixRgb([8, 62, 66], [12, 20, 54], deepF);
  ctx.save();
  ctx.lineCap = "round";
  for (let b = 0; b < 3; b++) {
    const spread = (b - 1) * 10;
    const h = d.height * (0.72 + 0.14 * (b === 1 ? 1 : 0)) * (1 - 0.12 * Math.abs(b - 1));
    ctx.strokeStyle = rgbCss(col, 0.78);
    ctx.lineWidth = 8 - b * 1.6;
    ctx.beginPath();
    let px = x + spread;
    let py = y;
    ctx.moveTo(px, py);
    const segs = 4;
    for (let s = 1; s <= segs; s++) {
      const f = s / segs;
      const sway = Math.sin(t * 0.7 + d.phase + f * 2.2 + b * 0.6) * 16 * f;
      const nx = x + spread + (b - 1) * f * 26 + sway;
      const ny = y - h * f;
      const mx = (px + nx) / 2 + (b === 0 ? -6 : 6) * f;
      const my = (py + ny) / 2;
      ctx.quadraticCurveTo(mx, my, nx, ny);
      px = nx;
      py = ny;
    }
    ctx.stroke();
  }
  ctx.restore();
}

function drawRock(x, y, d, deepF) {
  const col = mixRgb([5, 26, 36], [8, 12, 28], deepF);
  const s = d.size;
  ctx.save();
  ctx.fillStyle = rgbCss(col, 0.92);
  ctx.beginPath();
  ctx.moveTo(x - s, y + s * 0.5);
  ctx.bezierCurveTo(x - s * 0.9, y - s * 0.3, x - s * 0.25, y - s * 0.75, x + s * 0.12, y - s * 0.42);
  ctx.bezierCurveTo(x + s * 0.55, y - s * 0.6, x + s * 0.95, y - s * 0.1, x + s, y + s * 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = rgbCss(mixRgb([30, 96, 110], [40, 52, 100], deepF), 0.36);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x - s * 0.55, y - s * 0.26);
  ctx.quadraticCurveTo(x - s * 0.2, y - s * 0.62, x + s * 0.1, y - s * 0.4);
  ctx.stroke();
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Rendering — glowing things
// ---------------------------------------------------------------------------
function drawPlankton(it, x, y, lit) {
  const golden = it.kind === "golden";
  const pulse = 0.86 + 0.14 * Math.sin(t * 2.4 + it.phase);
  const R = (golden ? 30 : 19) * pulse;
  ctx.save();
  ctx.globalAlpha = 0.36 + 0.64 * lit;

  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const g = ctx.createRadialGradient(x, y, 0, x, y, R);
  if (golden) {
    g.addColorStop(0, "rgba(255, 240, 180, 0.95)");
    g.addColorStop(0.3, "rgba(255, 190, 80, 0.55)");
    g.addColorStop(1, "rgba(255, 150, 40, 0)");
  } else {
    g.addColorStop(0, "rgba(190, 255, 250, 0.9)");
    g.addColorStop(0.32, "rgba(70, 230, 215, 0.5)");
    g.addColorStop(1, "rgba(30, 160, 190, 0)");
  }
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, R, 0, Math.PI * 2);
  ctx.fill();

  if (golden) {
    ctx.strokeStyle = "rgba(255, 235, 170, 0.75)";
    ctx.lineWidth = 1.6;
    ctx.lineCap = "round";
    const spin = t * 0.7 + it.phase;
    for (let i = 0; i < 2; i++) {
      const a = spin + (i * Math.PI) / 2;
      const len = 13 + 3 * Math.sin(t * 3 + it.phase + i);
      ctx.beginPath();
      ctx.moveTo(x - Math.cos(a) * len, y - Math.sin(a) * len);
      ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
      ctx.stroke();
    }
  }
  ctx.restore();

  ctx.fillStyle = golden ? "#fff6d8" : "#eafffb";
  ctx.beginPath();
  ctx.arc(x, y, golden ? 5.4 : 3.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawHazard(hz, x, y, lit) {
  if (hz.type === "jelly") drawJelly(x, y, hz, lit);
  else drawHunter(x, y, hz, lit);
}

function drawJelly(x, y, hz, lit) {
  const pulse = 0.5 + 0.5 * Math.sin(t * hz.pulse * 2.1 + hz.phase);
  const rx = 21 * (1 + 0.08 * pulse);
  const ry = 17 * (1 - 0.1 * pulse);
  const bright = 0.45 + 0.55 * Math.max(lit, 0.5);

  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha = bright;

  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const hg = ctx.createRadialGradient(0, 0, 2, 0, 0, 52);
  hg.addColorStop(0, "rgba(255, 130, 200, 0.34)");
  hg.addColorStop(1, "rgba(160, 90, 255, 0)");
  ctx.fillStyle = hg;
  ctx.beginPath();
  ctx.arc(0, 0, 52, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.lineCap = "round";
  for (let i = 0; i < 4; i++) {
    const tx = -13 + i * 8.6;
    const sway = Math.sin(t * 2.8 + hz.phase + i * 1.1) * 7;
    ctx.strokeStyle = i % 2 === 0 ? "rgba(255, 170, 220, 0.72)" : "rgba(205, 165, 255, 0.62)";
    ctx.lineWidth = 2.3;
    ctx.beginPath();
    ctx.moveTo(tx, ry * 0.55);
    ctx.bezierCurveTo(tx + sway * 0.5, ry + 9, tx - sway, ry + 20, tx + sway, ry + 32);
    ctx.stroke();
  }

  const bg = ctx.createLinearGradient(0, -ry * 1.2, 0, 8);
  bg.addColorStop(0, "rgba(255, 190, 228, 0.92)");
  bg.addColorStop(0.55, "rgba(240, 130, 220, 0.82)");
  bg.addColorStop(1, "rgba(140, 100, 245, 0.72)");
  ctx.fillStyle = bg;
  ctx.strokeStyle = "rgba(255, 220, 245, 0.55)";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(-rx, 0);
  ctx.bezierCurveTo(-rx, -ry * 1.4, rx, -ry * 1.4, rx, 0);
  const n = 4;
  const w = (rx * 2) / n;
  for (let i = 0; i < n; i++) {
    const x0 = rx - i * w;
    const x1 = rx - (i + 1) * w;
    ctx.quadraticCurveTo((x0 + x1) / 2, 8 - (i % 2) * 3, x1, 0);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "rgba(255, 236, 250, 0.55)";
  ctx.beginPath();
  ctx.ellipse(-3, -ry * 0.45, rx * 0.36, ry * 0.32, -0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawHunter(x, y, hz, lit) {
  const a = t * hz.omega + hz.phase;
  const dir = Math.cos(a) >= 0 ? 1 : -1;
  const flick = Math.sin(t * 9 + hz.phase) * 3.5;

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(dir, 1);
  ctx.globalAlpha = 0.6 + 0.4 * Math.max(lit, 0.55);

  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const eg = ctx.createRadialGradient(17, -3, 0, 17, -3, 26);
  eg.addColorStop(0, "rgba(255, 150, 90, 0.7)");
  eg.addColorStop(1, "rgba(255, 90, 60, 0)");
  ctx.fillStyle = eg;
  ctx.beginPath();
  ctx.arc(17, -3, 26, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = "rgba(6, 16, 36, 0.95)";
  ctx.strokeStyle = "rgba(84, 150, 190, 0.45)";
  ctx.lineWidth = 1.4;

  // tail
  ctx.beginPath();
  ctx.moveTo(-26, 0);
  ctx.quadraticCurveTo(-36, -9 + flick, -46, -13 + flick);
  ctx.quadraticCurveTo(-39, -1, -45, 12 + flick);
  ctx.quadraticCurveTo(-35, 8 + flick, -26, 3);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // dorsal fin
  ctx.beginPath();
  ctx.moveTo(-12, -10);
  ctx.quadraticCurveTo(-2, -24 - flick * 0.4, 10, -10);
  ctx.closePath();
  ctx.fill();

  // body
  const body = ctx.createLinearGradient(0, -14, 0, 14);
  body.addColorStop(0, "rgba(16, 40, 70, 0.96)");
  body.addColorStop(1, "rgba(4, 10, 24, 0.98)");
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.ellipse(0, 0, 31, 12.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // jaw & teeth
  ctx.strokeStyle = "rgba(150, 205, 230, 0.55)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(10, 6);
  ctx.quadraticCurveTo(22, 8.5, 31, 1.5);
  ctx.stroke();
  ctx.fillStyle = "rgba(230, 245, 255, 0.75)";
  for (let i = 0; i < 4; i++) {
    const tx = 14 + i * 4.4;
    ctx.beginPath();
    ctx.moveTo(tx, 6.6 + i * 0.4);
    ctx.lineTo(tx + 1.8, 10.2 + i * 0.3);
    ctx.lineTo(tx + 3.2, 6.9 + i * 0.4);
    ctx.closePath();
    ctx.fill();
  }

  // glowing eye
  ctx.fillStyle = "#ffcf8a";
  ctx.beginPath();
  ctx.arc(17, -3, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#2a1206";
  ctx.beginPath();
  ctx.arc(18.2, -3, 1.9, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
  ctx.beginPath();
  ctx.arc(16.2, -4.3, 1.0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawLanternFish(x, y, theta, face, speed, alphaMul) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(theta);
  ctx.scale(face, 1);
  ctx.globalAlpha = alphaMul;

  const flutter = Math.sin(t * (7 + speed * 5)) * (5 + speed * 5);

  // tail
  ctx.fillStyle = "rgba(255, 196, 110, 0.6)";
  ctx.beginPath();
  ctx.moveTo(-17, 0);
  ctx.quadraticCurveTo(-27, -10 + flutter, -34, -12 + flutter);
  ctx.quadraticCurveTo(-29, 0, -34, 12 + flutter);
  ctx.quadraticCurveTo(-27, 10 + flutter, -17, 2);
  ctx.closePath();
  ctx.fill();

  // dorsal fin
  ctx.fillStyle = "rgba(255, 180, 96, 0.5)";
  ctx.beginPath();
  ctx.moveTo(-7, -13);
  ctx.quadraticCurveTo(-2, -22 - flutter * 0.3, 5, -13);
  ctx.closePath();
  ctx.fill();

  // body
  const body = ctx.createLinearGradient(-18, -14, 14, 16);
  body.addColorStop(0, "#fff3cf");
  body.addColorStop(0.55, "#ffd27a");
  body.addColorStop(1, "#f09a45");
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.ellipse(0, 0, 21, 14.5, 0, 0, Math.PI * 2);
  ctx.fill();

  // belly light
  ctx.fillStyle = "rgba(255, 250, 230, 0.35)";
  ctx.beginPath();
  ctx.ellipse(-2, 4, 13, 7, 0, 0, Math.PI * 2);
  ctx.fill();

  // side fin
  ctx.fillStyle = "rgba(255, 170, 90, 0.55)";
  ctx.beginPath();
  ctx.ellipse(-4, 5 + Math.sin(t * 9) * 1.2, 6, 3, 0.5, 0, Math.PI * 2);
  ctx.fill();

  // cheek
  ctx.fillStyle = "rgba(255, 120, 110, 0.32)";
  ctx.beginPath();
  ctx.arc(10, 3, 3.4, 0, Math.PI * 2);
  ctx.fill();

  // eye
  ctx.fillStyle = "#0a2630";
  ctx.beginPath();
  ctx.arc(8, -3.5, 4.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.arc(9.4, -5, 1.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(255, 255, 255, 0.7)";
  ctx.beginPath();
  ctx.arc(6.6, -2.2, 0.8, 0, Math.PI * 2);
  ctx.fill();

  // lure stalk
  ctx.strokeStyle = "rgba(255, 214, 130, 0.9)";
  ctx.lineWidth = 2.2;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(4, -13);
  ctx.quadraticCurveTo(16, -24, 21, -28);
  ctx.stroke();

  // lantern glow
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const lg = ctx.createRadialGradient(22, -29, 0, 22, -29, 36);
  lg.addColorStop(0, "rgba(255, 230, 150, 0.9)");
  lg.addColorStop(0.35, "rgba(255, 190, 90, 0.34)");
  lg.addColorStop(1, "rgba(255, 170, 60, 0)");
  ctx.fillStyle = lg;
  ctx.beginPath();
  ctx.arc(22, -29, 36, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // lantern core
  ctx.fillStyle = "#fff6d8";
  ctx.beginPath();
  ctx.arc(22, -29, 5.2, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

/** Screen position of the lantern lure (local point 22, -29) for a fish at x,y. */
function lurePoint(x, y, theta, face) {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  return { x: x + face * (22 * c + 29 * s), y: y + (22 * s - 29 * c) };
}

function drawBubbles(viewCamY) {
  ctx.save();
  for (const b of bubbles) {
    const a = clamp(b.life / b.maxLife, 0, 1);
    const sy = b.y - viewCamY;
    ctx.globalAlpha = a * 0.65;
    ctx.strokeStyle = "rgba(190, 240, 255, 0.9)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(b.x, sy, b.r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "rgba(200, 245, 255, 0.22)";
    ctx.fill();
    ctx.fillStyle = "rgba(255, 255, 255, 0.7)";
    ctx.beginPath();
    ctx.arc(b.x - b.r * 0.3, sy - b.r * 0.3, Math.max(0.6, b.r * 0.22), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawParticlesAndTexts(viewCamY) {
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  for (const p of particles) {
    const a = clamp(p.life / p.maxLife, 0, 1);
    ctx.globalAlpha = a;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y - viewCamY, p.r * (0.5 + 0.5 * a), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const f of floatTexts) {
    const k = clamp(f.life / f.maxLife, 0, 1);
    const age = 1 - k;
    ctx.globalAlpha = Math.min(1, k * 1.6);
    ctx.font = `800 ${f.size}px "Pretendard", "Apple SD Gothic Neo", "Noto Sans KR", system-ui, sans-serif`;
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(2, 12, 20, 0.65)";
    ctx.strokeText(f.text, f.x, f.y - viewCamY);
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, f.x, f.y - viewCamY - age * 8);
  }
  ctx.restore();
}

function drawScreenFx(fuelFrac) {
  if (!fxCache.vignette || fxCache.vw !== W || fxCache.vh !== H) {
    const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.42, W / 2, H / 2, Math.max(W, H) * 0.78);
    vg.addColorStop(0, "rgba(0, 0, 0, 0)");
    vg.addColorStop(1, "rgba(0, 4, 10, 0.42)");
    fxCache.vignette = vg;
    fxCache.vw = W;
    fxCache.vh = H;
  }
  ctx.fillStyle = fxCache.vignette;
  ctx.fillRect(0, 0, W, H);

  if (state !== "playing" && state !== "paused") return;

  if (fuelFrac <= LOW_FUEL) {
    const k = 1 - fuelFrac / LOW_FUEL;
    const a = Math.max(0, (0.1 + 0.07 * Math.sin(t * 5.2)) * (0.4 + 0.6 * k));
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.32, W / 2, H / 2, Math.max(W, H) * 0.72);
    g.addColorStop(0, "rgba(255, 60, 70, 0)");
    g.addColorStop(1, `rgba(255, 55, 70, ${a})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  if (player.hitFlash > 0) {
    ctx.fillStyle = `rgba(255, 70, 85, ${player.hitFlash * 0.22})`;
    ctx.fillRect(0, 0, W, H);
  }
}

// ---------------------------------------------------------------------------
// Rendering — scenes
// ---------------------------------------------------------------------------
function drawWorldEntities(lureX, lureY, lightR) {
  const minK = Math.max(0, Math.floor((camY - 120) / CHUNK));
  const maxK = Math.floor((camY + H + 120) / CHUNK);
  for (let k = minK; k <= maxK; k++) {
    const ch = chunks.get(k);
    if (!ch) continue;

    for (const hz of ch.hazards) {
      const p = hazardPos(hz);
      const sy = p.y - camY;
      if (sy < -110 || sy > H + 110) continue;
      const lit = entityLit(p.x, sy, lureX, lureY, lightR);
      drawHazard(hz, p.x, sy, lit);
    }
    for (const it of ch.items) {
      if (it.taken) continue;
      const p = itemPos(it);
      const sy = p.y - camY;
      if (sy < -70 || sy > H + 70) continue;
      const lit = entityLit(p.x, sy, lureX, lureY, lightR);
      drawPlankton(it, p.x, sy, lit);
    }
  }
}

function renderGameScene() {
  const reduce = prefersReducedMotion ? 0.22 : 1;
  const sxOff = shake > 0 ? (Math.random() * 2 - 1) * shake * reduce : 0;
  const syOff = shake > 0 ? (Math.random() * 2 - 1) * shake * reduce : 0;

  const frac = clamp(fuel / MAX_FUEL, 0, 1);
  const unit = clamp(Math.min(W, H) / 640, 0.72, 1.12);
  const lightR = lerp(150, 335, Math.pow(frac, 0.62)) * unit;
  const theta = player.face * clamp(player.vy * 0.00065, -0.25, 0.22);
  const lure = lurePoint(player.x, player.y - camY, theta, player.face);

  ctx.save();
  ctx.translate(sxOff, syOff);

  drawOceanBg(camY + H * 0.5);
  drawDecos();
  drawDarkness(lure.x, lure.y, lightR);
  drawSnow(camY);
  drawWorldEntities(lure.x, lure.y, lightR);
  drawBubbles(camY);

  let alphaMul = 1;
  if (state === "playing" && player.invuln > 0) {
    alphaMul = 0.42 + 0.58 * (Math.sin(t * 30) > 0 ? 1 : 0.25);
  }
  const speed = Math.min(1, Math.hypot(player.vx, player.vy) / 260);
  drawLanternFish(player.x, player.y - camY, theta, player.face, speed, alphaMul);

  drawWarmGlow(lure.x, lure.y, lightR);
  drawParticlesAndTexts(camY);

  ctx.restore();

  drawScreenFx(frac);
}

function renderTitleScene() {
  if (!ambient.layout) buildAmbient();
  const fish = ambientFishPos();
  const theta = Math.sin(t * 0.45) * 0.09;
  const lure = lurePoint(fish.x, fish.y, theta, 1);
  const unit = clamp(Math.min(W, H) / 640, 0.72, 1.12);
  const lightR = 300 * unit;
  const shift = 180 + Math.sin(t * 0.08) * 50;

  drawOceanBg(560 + Math.sin(t * 0.08) * 60);

  ctx.save();
  drawDarkness(lure.x, lure.y, lightR);
  drawSnow(shift);

  for (const j of ambient.jellies) {
    const p = {
      x: j.xf * W + Math.sin(t * 0.3 + j.phase) * 26,
      y: j.yf * H + Math.sin(t * 0.7 + j.phase) * 14,
    };
    drawHazard({ type: "jelly", phase: j.phase, pulse: j.pulse }, p.x, p.y, 0.72);
  }

  for (const it of ambient.items) {
    const p = {
      x: it.xf * W + Math.sin(t * 0.7 + it.phase) * 6,
      y: it.yf * H + Math.sin(t * it.bobSpeed + it.phase) * 5,
    };
    const lit = entityLit(p.x, p.y, lure.x, lure.y, lightR);
    drawPlankton({ kind: it.kind, phase: it.phase, r: it.kind === "golden" ? 7 : 4.8 }, p.x, p.y, lit);
  }

  drawBubbles(0);
  drawLanternFish(fish.x, fish.y, theta, 1, 0.48, 1);
  drawWarmGlow(lure.x, lure.y, lightR);
  ctx.restore();

  drawScreenFx(1);
}

function render() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  if (state === "title") renderTitleScene();
  else renderGameScene();
}

// ---------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------
function frame(now) {
  const dt = Math.min(Math.max((now - last) / 1000, 0), 0.05);
  last = now;

  if (state !== "paused") t += dt;
  if (state === "playing") updatePlaying(dt);
  else if (state === "title") updateTitle(dt);

  if (state !== "paused") updateEffects(dt);

  render();
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------
function isConfirmKey(code) {
  return code === "Space" || code === "Enter" || code === "NumpadEnter";
}

function isSecondaryButtonFocused() {
  const el = document.activeElement;
  return !!el && el.tagName === "BUTTON" && el !== ui.startBtn && el !== ui.retryBtn;
}

window.addEventListener("keydown", (e) => {
  const c = e.code;

  if (updatesOpen) {
    if (c === "Escape" && !e.repeat) {
      e.preventDefault();
      closeUpdates();
    }
    return;
  }

  if (c === "KeyM" && !e.repeat) {
    toggleMute();
    return;
  }

  if (state === "title") {
    if (isConfirmKey(c)) {
      if (isSecondaryButtonFocused()) return;
      e.preventDefault();
      if (!e.repeat) startGame();
    }
    return;
  }

  if (state === "gameover") {
    if (isConfirmKey(c)) {
      if (isSecondaryButtonFocused()) return;
      e.preventDefault();
      if (!e.repeat) startGame();
    }
    return;
  }

  if (state === "paused") {
    if ((c === "Escape" || c === "KeyP") && !e.repeat) {
      e.preventDefault();
      resumeGame();
      return;
    }
    if (isConfirmKey(c) && (!document.activeElement || document.activeElement === document.body)) {
      e.preventDefault();
      if (!e.repeat) resumeGame();
    }
    return;
  }

  // playing
  if (c === "Space" || c === "ArrowUp" || c === "KeyW") {
    e.preventDefault();
    keys.add(c);
    sound.ensure();
    return;
  }
  if (c === "ArrowLeft" || c === "KeyA" || c === "ArrowRight" || c === "KeyD") {
    e.preventDefault();
    keys.add(c);
    return;
  }
  if (c === "ArrowDown" || c === "KeyS") {
    e.preventDefault();
    return;
  }
  if ((c === "Escape" || c === "KeyP") && !e.repeat) {
    e.preventDefault();
    pauseGame();
  }
});

window.addEventListener("keyup", (e) => {
  keys.delete(e.code);
});

canvas.addEventListener("pointerdown", (e) => {
  if (state !== "playing") return;
  if (e.pointerType === "mouse" && e.button !== 0) return;
  e.preventDefault();
  sound.ensure();
  pointerHeld = true;
  pointerId = e.pointerId;
  pointerX = e.clientX;
  try {
    canvas.setPointerCapture(e.pointerId);
  } catch {
    /* older browsers */
  }
});

canvas.addEventListener("pointermove", (e) => {
  if (!pointerHeld || e.pointerId !== pointerId) return;
  pointerX = e.clientX;
});

function endPointer(e) {
  if (pointerId !== null && e.pointerId !== pointerId) return;
  pointerHeld = false;
  pointerId = null;
  pointerX = null;
}
canvas.addEventListener("pointerup", endPointer);
canvas.addEventListener("pointercancel", endPointer);
canvas.addEventListener("lostpointercapture", endPointer);
canvas.addEventListener("contextmenu", (e) => e.preventDefault());

window.addEventListener("blur", clearInputs);
document.addEventListener("visibilitychange", () => {
  if (document.hidden && state === "playing") pauseGame();
});

// UI buttons
ui.startBtn.addEventListener("click", () => startGame());
ui.retryBtn.addEventListener("click", () => startGame());
ui.homeBtn.addEventListener("click", () => goHome());
ui.resumeBtn.addEventListener("click", () => resumeGame());
ui.restartPauseBtn.addEventListener("click", () => startGame());
ui.quitPauseBtn.addEventListener("click", () => goHome());
ui.pauseBtn.addEventListener("click", () => pauseGame());
ui.muteBtn.addEventListener("click", () => toggleMute());
ui.updatesBtn.addEventListener("click", () => openUpdates());
ui.updatesCloseBtn.addEventListener("click", () => closeUpdates());
ui.updatesScreen.addEventListener("pointerdown", (e) => {
  if (e.target === ui.updatesScreen) closeUpdates();
});

window.addEventListener("resize", resize);
if (window.visualViewport) window.visualViewport.addEventListener("resize", resize);

// ---------------------------------------------------------------------------
// Test hooks & boot
// ---------------------------------------------------------------------------
window.__OHMYGAME_PLAYTEST__ = () => ({
  scene: state,
  score,
  best,
  depth: maxDepthM,
  fuel: Math.round(fuel * 10) / 10,
  fuelPct: Math.round(clamp(fuel / MAX_FUEL, 0, 1) * 100),
  plankton: counts.plankton,
  golden: counts.golden,
  hits: counts.hits,
  time: Math.round(gameT * 10) / 10,
  zone: ZONES[zoneIndex].name,
  player: { x: Math.round(player.x), y: Math.round(player.y), vy: Math.round(player.vy) },
  holding: isThrusting(),
  width: W,
  height: H,
});

if (new URLSearchParams(location.search).has("debug")) {
  window.__DEEP_LANTERN_DEBUG__ = {
    start: () => startGame(),
    end: () => {
      if (state !== "playing") return false;
      fuel = 0;
      updateHud(true);
      endGame();
      return true;
    },
    setFuel: (v) => {
      fuel = clamp(Number(v) || 0, 0, MAX_FUEL);
      updateHud(true);
    },
    teleport: (meters) => {
      if (state !== "playing") return null;
      player.y = Math.max(0, Number(meters) || 0) * METER;
      player.vx = 0;
      player.vy = 0;
      camY = player.y - H * 0.42;
      ensureChunks();
      return window.__OHMYGAME_PLAYTEST__();
    },
    snapToItem: (kind = "plankton") => {
      if (state !== "playing") return null;
      for (const ch of chunks.values()) {
        for (const it of ch.items) {
          if (!it.taken && it.kind === kind) {
            const p = itemPos(it);
            player.x = clamp(p.x, 24, W - 24);
            player.y = p.y;
            player.vx = 0;
            player.vy = 0;
            camY = player.y - H * 0.42;
            ensureChunks();
            return { x: p.x, y: p.y };
          }
        }
      }
      return null;
    },
    snapToHazard: (type = "jelly") => {
      if (state !== "playing") return null;
      while (nextChunk <= 4) {
        chunks.set(nextChunk, generateChunk(nextChunk));
        nextChunk++;
      }
      for (const ch of chunks.values()) {
        for (const hz of ch.hazards) {
          if (hz.type === type) {
            const p = hazardPos(hz);
            player.x = clamp(p.x, 24, W - 24);
            player.y = p.y;
            player.vx = 0;
            player.vy = 0;
            camY = player.y - H * 0.42;
            ensureChunks();
            return { x: p.x, y: p.y };
          }
        }
      }
      return null;
    },
    state: () => window.__OHMYGAME_PLAYTEST__(),
    audio: () => sound.debugState(),
  };
}

syncMuteButton();
updateTitleBest();
resize();
last = performance.now();
requestAnimationFrame(frame);
