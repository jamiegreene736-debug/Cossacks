// Terrain: modelled diorama board — material field, parcels, hedgerows,
// road and stream baked into tiles, with depth-sorted woodland canopies.
import { TEAM_START_SLOTS, WORLD } from '../config.js';
import { getProductionArt, COUNTRY_TREE_ROOT_X, COUNTRY_TREE_ROOT_Y } from './art-assets.js';
import { circuitClearance, LOOP_HALF_STRAIGHT } from '../railway-geometry.js';
import { wallClearingFootprint } from '../wall-clearing.js';
import { redTreeArt } from './tree-preview.js';
let terrainCanvas = null;
// ===========================================================================
//  TERRAIN SUBSYSTEM — "Kriegsspiel Table": a modelled 1:72 diorama board
//  under a single warm gallery photoflood mounted up and to the left.
//
//  Geometry, lighting and sprite preparation run once per battle in buildTerrain().
//  The ground uses frustum-culled tiles. Upright trees use a spatial index
//  and share depth ordering with units and buildings as the camera turns.
//
//  Replaces, in render.js:
//      function rnd(a, b)          (kept, identical)
//      function buildTerrain()     (rewritten)
//      function drawTree(g,x,y,r)  (rewritten, signature-compatible)
//
//  MEMORY REASONING (WORLD is 6600 x 4200 = 27.72 Mpx):
//    * 1.5:1 bake = 62.37 Mpx * 4 B = 249.5 MB, held as 50 tile canvases of
//      660 x 840 world px (+2 device px bleed). The extra density is required
//      because the camera can magnify the terrain well beyond 1:1 while the
//      photographic trees and buildings retain substantially more source
//      detail. A 1:1 ground bake is visibly soft beside those assets.
//      Tiling means a) Skia samples only the texels actually on screen, and
//      b) no single allocation is huge. 6600/660 = 10 and 4200/840 = 5 divide
//      exactly, so there are no partial edge tiles.
//    * Expected steady state: 64.10 Mpx resident = 256.4 MB
//      (50 tiles = 62.37 Mpx, plus the 1650 x 1050 composite = 1.73 Mpx).
//    * Expected transient peak: 126.47 Mpx = 505.9 MB, during slicing, when
//      the full-size scratch and the finished tiles are both live. The
//      scratch is released (width = height = 1) immediately afterwards, and
//      the peak occurs BEFORE startBattle() allocates decalCanvas (110.9 MB)
//      and the two sprite atlases — so the peaks never coincide.
//      The 0.25:1 composite is built before the tiles so its halving chain
//      does not stack on top of that peak.
//    * Chrome's budget is ~268 Mpx total canvas area; this remains well below
//      that pixel budget. decalCanvas is allocated only after the full-size
//      terrain scratch has been released.
//    * terrainCanvas is retained as that 1650 x 1050 (0.25:1) composite. It
//      feeds the existing minimap bake in startBattle() unchanged, and is a
//      safe whole-world fallback blit.
//    * TERRAIN_SCALE is the single knob for the degradation ladder. It is
//      deliberately LAST-but-one to be reduced: half-res terrain is the exact
//      cause of the current "blurry when zoomed" complaint. At 1.5 the ground
//      stays crisp through the normal inspection zoom while frustum culling
//      keeps the per-frame draw cost unchanged.
// ===========================================================================

// ---------------------------------------------------------------------------
//  Module-level state (NEW — add these declarations to render.js)
// ---------------------------------------------------------------------------

const TERRAIN_SCALE = 1.5;      // texels per world pixel. Degradation knob.
const TILE_W = 660;             // world px — 6600 / 660 = 10 columns exactly
const TILE_H = 840;             // world px — 4200 / 840 = 5 rows    exactly
const TILE_BLEED = 2;           // device px of overlap, kills seam hairlines

let terrainTiles = null;        // [{c, wx, wy, ww, wh}] frustum-culled blits
let terrainCols = 0, terrainRows = 0;
let terrainField = null;        // Float32Array material field, WORLD/4
let terrainFieldW = 0, terrainFieldH = 0, terrainFieldStep = 4;
let terrainFeatures = null;     // { road, stream, parcels, hedges, trees, ford }
let visibleTreeIndex = null;
let pathSceneryIndex = null;
const clearedTrees = new Set();

const wallClearedTrees = new Set();
let processedClearings = null;
let processedCount = 0;

export function visitWallTrees(footprint, callback) {
  visitVisibleTerrainTrees(footprint, tree => {
    if (footprint.contains(tree.x, tree.y)) callback(tree);
  });
}

export function syncWallClearings(world) {
  const before = wallClearedTrees.size;
  const records = world.wallClearings;
  const reset = records !== processedClearings || (records?.length || 0) < processedCount;
  if (reset) {
    wallClearedTrees.clear();
    processedClearings = records;
    processedCount = 0;
  }
  while (processedCount < (records?.length || 0)) {
    const footprint = wallClearingFootprint(records[processedCount++]);
    visibleTreeIndex?.(footprint, tree => {
      if (footprint.contains(tree.x, tree.y)) wallClearedTrees.add(tree);
    });
  }
  return wallClearedTrees.size !== before || (reset && before > 0);
}

export function clearCastleScenery(courts, trains = []) {
  clearedTrees.clear();
  for (const { loop } of trains) {
    if (!loop) continue;
    const w = loop.radius + LOOP_HALF_STRAIGHT + 70, h = loop.radius + 70;
    visibleTreeIndex?.({ left: loop.x - w, right: loop.x + w, top: loop.y - h, bottom: loop.y + h }, tree => {
      if (circuitClearance(loop, tree.x, tree.y) < 22 + tree.width * 0.4) clearedTrees.add(tree);
    });
  }
  for (const { x, y, radius } of courts) {
    visibleTreeIndex?.({ left: x - radius, right: x + radius, top: y - radius, bottom: y + radius }, tree => {
      if (Math.hypot(tree.x - x, tree.y - y) <= radius + tree.width * 0.5) clearedTrees.add(tree);
    });
  }
}

export function visitPathScenery(bounds, callback) {
  pathSceneryIndex?.(bounds, prop => { if (!clearedTrees.has(prop.tree) && !wallClearedTrees.has(prop.tree)) callback(prop); });
}

// ---------------------------------------------------------------------------
//  Lighting model — ONE sun for the entire game. Nothing invents its own.
// ---------------------------------------------------------------------------

const SUN = {
  x: -0.64, y: -0.77,             // unit vector TOWARD the light (up-left)
  elevDeg: 38,
  shadow: { x: 0.64, y: 0.77 },   // direction shadows fall (down-right)
  lenMul: 0.55,                   // shadow offset = objectHeight * lenMul
  squash: 0.42,                   // shadow ellipse ry / rx
  key: '#FFF1CE',                 // warm photoflood
  fill: '#8FA4C4',                // cool room bounce
  bounce: '#B9A277',              // warm kick off the board
  shadowRGB: '26,30,48',          // cool violet — never pure black
};

// ---------------------------------------------------------------------------
//  Palette. PALETTE LAW: no ground pixel exceeds 27% HSL saturation, and
//  ground hue is confined to 24deg..111deg (earth -> straw -> turf). This is
//  an enforced invariant, not a description: it is what stops the warm post
//  grade + additive haze + grain from swallowing the troops into sepia.
//  Foliage is separated from turf by VALUE (much darker), not by hue, so the
//  green-on-green failure is avoided at the ground/tree boundary too.
// ---------------------------------------------------------------------------

const T = {
  PRIME:        '#6E7546',
  TURF_DEEP:    '#39422B',
  TURF_SHADE:   '#475C40',
  TURF_MID:     '#718757',
  TURF_LIT:     '#9DA872',
  TURF_DRY:     '#ADA976',
  STRAW:        '#BBA570',
  STRAW_LIGHT:  '#D5C595',
  EARTH:        '#7A5F3E',
  EARTH_LIGHT:  '#A08059',
  EARTH_DARK:   '#4A3826',
  MUD:          '#634E33',
  ROAD_BED:     '#8A7350',
  ROAD_DUST:    '#B7A57E',
  SAND:         '#A99A72',
  SAND_LIGHT:   '#C9BA91',
  SAND_DARK:    '#746448',
  SCRUB_COOL:   '#5E6E5C',
  ROCK:         '#8A8578',
  ROCK_LIGHT:   '#B5B0A0',
  ROCK_DARK:    '#57544B',
  WATER:        '#4A5A5E',
  WATER_DEEP:   '#33403F',
  WATER_SPEC:   '#7E959A',
  FOLIAGE_DEEP: '#25331F',
  FOLIAGE_BASE: '#37492C',
  FOLIAGE_LIT:  '#576B37',
  FOLIAGE_EDGE: '#7E8F46',
  CONIFER_DEEP: '#1E2B22',
  CONIFER_BASE: '#2C3F30',
  CONIFER_LIT:  '#44573A',
  TRUNK:        '#4A3B2C',
  TRUNK_LIT:    '#6E5940',
  TRUNK_DARK:   '#2B2118',
  BOARD_EDGE:   '#232A1C',
  VOID:         '#161A12',
};

// Grass ramps — six values each, drawn from by local material.
const TUFT_TURF  = ['#414B2C', '#4F5A33', '#616D3B', '#75824A', '#8C9A58', '#A6B26B'];
const TUFT_STRAW = ['#6E6238', '#8A7A44', '#A89253', '#C0A968', '#D2BE84', '#E2D3A2'];
const TUFT_DRY   = ['#514C31', '#63603C', '#787048', '#8C8253', '#A29562', '#B8A876'];
const FLOWERS    = ['#D9D2B0', '#C9A6B4', '#E0C878', '#BFC7D2', '#D8B9A0'];

// Calm zones: the two settlement footprints and the contested centre. Painterly
// density yields to placement legibility where the player actually builds.
const CALM_ZONES = [
  ...TEAM_START_SLOTS.player.map(slot => ({
    x: slot.x,
    y: WORLD.h * slot.y,
    r: slot.x < 1000 ? 880 : 760,
  })),
  ...TEAM_START_SLOTS.rival.map(slot => ({
    x: slot.x,
    y: WORLD.h * slot.y,
    r: slot.x > WORLD.w - 1000 ? 880 : 760,
  })),
  { x: WORLD.w / 2, y: WORLD.h / 2, r: 780 },
];

// ---------------------------------------------------------------------------
//  Tiny shared utilities (redeclared so this file stands alone)
// ---------------------------------------------------------------------------

function rnd(a, b) { return a + Math.random() * (b - a); }
function rndi(a, b) { return (a + Math.random() * (b - a + 1)) | 0; }
function pick(arr) { return arr[(Math.random() * arr.length) | 0]; }
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function lerp(a, b, t) { return a + (b - a) * t; }
function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

// ---------------------------------------------------------------------------
//  Colour arithmetic — the acrylic ramp, applied to every terrain material.
// ---------------------------------------------------------------------------

function toRGB(hex) {
  const s = hex.charCodeAt(0) === 35 ? hex.slice(1) : hex;
  const n = parseInt(s, 16);
  if (s.length === 3) {
    return [((n >> 8) & 15) * 17, ((n >> 4) & 15) * 17, (n & 15) * 17];
  }
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex(r, g, b) {
  const ri = clamp(Math.round(r), 0, 255);
  const gi = clamp(Math.round(g), 0, 255);
  const bi = clamp(Math.round(b), 0, 255);
  return '#' + (0x1000000 + (ri << 16) + (gi << 8) + bi).toString(16).slice(1);
}

function mixHex(a, b, t) {
  const A = toRGB(a), B = toRGB(b);
  return toHex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t);
}

function rgba(hex, a) {
  const c = toRGB(hex);
  return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
}

function relLum(hex) {
  const c = toRGB(hex);
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

// Force-clamp: guarantees any lining stays at or below 58 relative luminance,
// so contrast against mid-ground survives no matter what basecoat is fed in.
function clampDark(hex, maxLum) {
  const L = relLum(hex);
  if (L <= maxLum) return hex;
  const c = toRGB(hex), k = maxLum / Math.max(1, L);
  return toHex(c[0] * k, c[1] * k, c[2] * k);
}

// The five-value acrylic ramp expanded from a single basecoat.
function ramp(base) {
  return {
    line:  clampDark(mixHex(base, '#14100C', 0.74), 58),
    shade: mixHex(base, '#1B2033', 0.42),
    base:  base,
    lit:   mixHex(base, '#FFE9BC', 0.30),
    edge:  mixHex(base, '#FFF6DE', 0.60),
  };
}

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h;
  if (mx === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (mx === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return [h, s, l];
}

function hue2rgb(p, q, t) {
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

function hslToHex(h, s, l) {
  h = ((h % 1) + 1) % 1;
  s = clamp(s, 0, 1); l = clamp(l, 0, 1);
  if (s === 0) return toHex(l * 255, l * 255, l * 255);
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return toHex(hue2rgb(p, q, h + 1 / 3) * 255, hue2rgb(p, q, h) * 255, hue2rgb(p, q, h - 1 / 3) * 255);
}

// Per-instance jitter, so a 300-tree wood is not 300 identical stamps.
function shiftHSL(hex, dh, ds, dl) {
  const c = toRGB(hex);
  const hsl = rgbToHsl(c[0], c[1], c[2]);
  return hslToHex(hsl[0] + dh, hsl[1] + ds, hsl[2] + dl);
}

// PALETTE LAW enforcement helper. Any ground material passes through this.
function lawful(hex) {
  const c = toRGB(hex);
  const hsl = rgbToHsl(c[0], c[1], c[2]);
  const h = clamp(hsl[0], 24 / 360, 111 / 360);
  const s = Math.min(hsl[1], 0.27);
  return hslToHex(h, s, hsl[2]);
}

// ---------------------------------------------------------------------------
//  Value noise / fBm
// ---------------------------------------------------------------------------

function ihash(x, y, s) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function vnoise(x, y, s) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = ihash(xi, yi, s), b = ihash(xi + 1, yi, s);
  const c = ihash(xi, yi + 1, s), d = ihash(xi + 1, yi + 1, s);
  const t = a + (b - a) * u;
  return t + ((c + (d - c) * u) - t) * v;
}

function fbm(x, y, seed, octaves, wl0, gain) {
  let amp = 1, sum = 0, norm = 0, wl = wl0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * vnoise(x / wl, y / wl, seed + i * 977);
    norm += amp;
    amp *= gain;
    wl *= 0.5;
  }
  return sum / norm;
}

// One-dimensional wobble for road widths, rut wander, furrow waviness.
function n1(t, seed) { return vnoise(t, seed * 0.371, seed) * 2 - 1; }

// Exactly-tiling value noise: the integer lattice cell indices are wrapped
// modulo (px, py), so the field is perfectly periodic with period px/py cells.
// This is how a seamless noise tile should be built. The alternative — cross-
// fading the tile against a shifted copy of itself — is only C0 continuous
// (it leaves a slope kink at the seam) and it averages two independent samples
// across the tile interior, which halves the noise amplitude. Wrapping the
// lattice has neither problem and costs nothing.
// Callers MUST choose frequencies such that tileSize * frequency is an
// integer, or the lattice will not line up with the tile edge.
function vnoiseTile(x, y, s, px, py) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const x0 = ((xi % px) + px) % px, x1 = ((x0 + 1) % px);
  const y0 = ((yi % py) + py) % py, y1 = ((y0 + 1) % py);
  const a = ihash(x0, y0, s), b = ihash(x1, y0, s);
  const c = ihash(x0, y1, s), d = ihash(x1, y1, s);
  const t = a + (b - a) * u;
  return t + ((c + (d - c) * u) - t) * v;
}

// ---------------------------------------------------------------------------
//  Geometry helpers
// ---------------------------------------------------------------------------

// A closed, organically irregular blob: N points on a radius-jittered circle,
// smoothed with quadraticCurveTo through segment midpoints. This is what makes
// dirt patches and field parcels read as observed rather than as ellipses.
function blobPoints(cx, cy, rx, ry, n, jitter, rot) {
  const pts = [];
  const phase = Math.random() * 100;
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * Math.PI * 2;
    const k = 1 + (vnoise(Math.cos(a) * 2.2 + phase, Math.sin(a) * 2.2 + phase, 7717) * 2 - 1) * jitter;
    pts.push([cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k]);
  }
  return pts;
}

function smoothClosedPath(g, pts) {
  const n = pts.length;
  if (n < 3) return;
  let mx = (pts[n - 1][0] + pts[0][0]) / 2;
  let my = (pts[n - 1][1] + pts[0][1]) / 2;
  g.beginPath();
  g.moveTo(mx, my);
  for (let i = 0; i < n; i++) {
    const cur = pts[i], nxt = pts[(i + 1) % n];
    g.quadraticCurveTo(cur[0], cur[1], (cur[0] + nxt[0]) / 2, (cur[1] + nxt[1]) / 2);
  }
  g.closePath();
}

function smoothOpenPath(g, pts) {
  const n = pts.length;
  if (n < 2) return;
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < n - 1; i++) {
    g.quadraticCurveTo(pts[i][0], pts[i][1], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2);
  }
  g.lineTo(pts[n - 1][0], pts[n - 1][1]);
}

function polyBounds(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) {
    if (p[0] < x0) x0 = p[0];
    if (p[1] < y0) y0 = p[1];
    if (p[0] > x1) x1 = p[0];
    if (p[1] > y1) y1 = p[1];
  }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}


function distToPolyline(pts, x, y) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0], ay = pts[i][1], bx = pts[i + 1][0], by = pts[i + 1][1];
    const dx = bx - ax, dy = by - ay;
    const L = dx * dx + dy * dy;
    let t = L > 0 ? ((x - ax) * dx + (y - ay) * dy) / L : 0;
    t = clamp(t, 0, 1);
    const px = ax + dx * t - x, py = ay + dy * t - y;
    const d = px * px + py * py;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

// Sample a cubic bezier into a dense polyline so it can be measured against.

// 0 = open battlefield (paint freely), 1 = settlement / contested centre
// (keep it calm and low-detail so placement previews and adjacency read).
function calmness(x, y) {
  let m = 0;
  for (const z of CALM_ZONES) {
    const d = Math.hypot(x - z.x, y - z.y);
    const k = 1 - smoothstep(z.r * 0.55, z.r, d);
    if (k > m) m = k;
  }
  return m;
}

// ---------------------------------------------------------------------------
//  Batched stroke accumulator. 60,000 grass tufts become ~20 stroke() calls
//  instead of 60,000 beginPath/stroke pairs. Same pixels, a fraction of the
//  bake. Chunked so no single path grows past ~4,000 segments.
// ---------------------------------------------------------------------------

function makeBatch() { return new Map(); }

function batchSeg(b, style, w, x0, y0, x1, y1) {
  const k = style + '|' + w;
  let a = b.get(k);
  if (a === undefined) { a = { style: style, w: w, pts: [] }; b.set(k, a); }
  a.pts.push(x0, y0, x1, y1);
}

function flushBatch(g, b) {
  for (const a of b.values()) {
    g.strokeStyle = a.style;
    g.lineWidth = a.w;
    const p = a.pts;
    for (let base = 0; base < p.length; base += 16000) {
      const end = Math.min(p.length, base + 16000);
      g.beginPath();
      for (let i = base; i < end; i += 4) {
        g.moveTo(p[i], p[i + 1]);
        g.lineTo(p[i + 2], p[i + 3]);
      }
      g.stroke();
    }
  }
  b.clear();
}

function makeDotBatch() { return new Map(); }

function batchDot(b, style, x, y, r) {
  let a = b.get(style);
  if (a === undefined) { a = []; b.set(style, a); }
  a.push(x, y, r);
}

function flushDotBatch(g, b) {
  for (const [style, p] of b) {
    g.fillStyle = style;
    for (let base = 0; base < p.length; base += 12000) {
      const end = Math.min(p.length, base + 12000);
      g.beginPath();
      for (let i = base; i < end; i += 3) {
        g.moveTo(p[i] + p[i + 2], p[i + 1]);
        g.arc(p[i], p[i + 1], p[i + 2], 0, 6.2831853);
      }
      g.fill();
    }
  }
  b.clear();
}

// ---------------------------------------------------------------------------
//  Contact shadow — the single construction used by every object on the board.
//  Never a flat-alpha ellipse: always a radial gradient, offset along
//  SUN.shadow, in the cool violet shadow colour.
// ---------------------------------------------------------------------------

function contactShadow(g, x, y, rx, height, strength) {
  const off = height * SUN.lenMul;
  const cx = x + SUN.shadow.x * off;
  const cy = y + SUN.shadow.y * off * 0.55;
  const R = rx * 1.5;
  const grad = g.createRadialGradient(cx, cy, 0, cx, cy, R);
  grad.addColorStop(0, 'rgba(' + SUN.shadowRGB + ',' + (0.46 * strength) + ')');
  grad.addColorStop(0.55, 'rgba(' + SUN.shadowRGB + ',' + (0.20 * strength) + ')');
  grad.addColorStop(1, 'rgba(' + SUN.shadowRGB + ',0)');
  g.save();
  g.translate(cx, cy);
  g.scale(1, SUN.squash);
  g.translate(-cx, -cy);
  g.fillStyle = grad;
  g.beginPath();
  g.arc(cx, cy, R, 0, 6.2831853);
  g.fill();
  g.restore();
}

// ===========================================================================
//  L1 — MATERIAL FIELD
//  6-octave fBm generated at 1/4 world resolution via ImageData, then
//  upscaled with imageSmoothingQuality 'high' and a 3px blur so region
//  boundaries are organic rather than banded. This replaces the 110
//  hard-edged giant ellipses that the user correctly called "smudges".
// ===========================================================================

function buildMaterialField(fw, fh, seed) {
  const f = new Float32Array(fw * fh);
  const step = WORLD.w / fw;
  const OCT = [
    [1024, 1.00], [512, 0.55], [256, 0.30], [128, 0.17], [64, 0.09], [32, 0.05],
  ];
  let norm = 0;
  for (let k = 0; k < OCT.length; k++) norm += OCT[k][1];
  let lo = Infinity, hi = -Infinity;
  for (let j = 0; j < fh; j++) {
    const wy = j * step;
    const row = j * fw;
    for (let i = 0; i < fw; i++) {
      const wx = i * step;
      let v = 0;
      for (let k = 0; k < OCT.length; k++) {
        const wl = OCT[k][0];
        v += OCT[k][1] * vnoise(wx / wl, wy / wl, seed + k * 977);
      }
      v /= norm;
      f[row + i] = v;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  // Renormalise so the whole 0..1 range is actually used and every material
  // band gets real coverage instead of clustering around 0.5.
  const span = hi - lo || 1;
  for (let i = 0; i < f.length; i++) f[i] = (f[i] - lo) / span;
  return f;
}

function sampleField(x, y) {
  if (!terrainField) return 0.5;
  const i = clamp((x / terrainFieldStep) | 0, 0, terrainFieldW - 1);
  const j = clamp((y / terrainFieldStep) | 0, 0, terrainFieldH - 1);
  return terrainField[j * terrainFieldW + i];
}


function paintMaterialField(g, fw, fh) {
  const scratch = document.createElement('canvas');
  scratch.width = fw; scratch.height = fh;
  const sg = scratch.getContext('2d', { willReadFrequently: true });
  const img = sg.createImageData(fw, fh);
  const d = img.data;

  // Precompute the five band colours once instead of parsing hex per pixel.
  const bands = [T.TURF_SHADE, T.TURF_MID, T.TURF_LIT, T.STRAW, T.STRAW_LIGHT].map(function (h) {
    return toRGB(lawful(h));
  });
  // Blend across each band edge so the upscale has soft, organic transitions
  // even before the blur.
  const edges = [0.30, 0.52, 0.70, 0.84];
  const feather = 0.055;

  for (let p = 0, i = 0; p < terrainField.length; p++, i += 4) {
    const n = terrainField[p];
    let bi = 0;
    while (bi < 4 && n >= edges[bi]) bi++;
    let r, gr, b;
    const c0 = bands[bi];
    // Feather toward the neighbouring band when close to an edge.
    let mixT = 0, c1 = c0;
    if (bi > 0 && n - edges[bi - 1] < feather) {
      mixT = 0.5 * (1 - (n - edges[bi - 1]) / feather);
      c1 = bands[bi - 1];
    } else if (bi < 4 && edges[bi] - n < feather) {
      mixT = 0.5 * (1 - (edges[bi] - n) / feather);
      c1 = bands[bi + 1];
    }
    r = c0[0] + (c1[0] - c0[0]) * mixT;
    gr = c0[1] + (c1[1] - c0[1]) * mixT;
    b = c0[2] + (c1[2] - c0[2]) * mixT;
    d[i] = r; d[i + 1] = gr; d[i + 2] = b; d[i + 3] = 255;
  }
  sg.putImageData(img, 0, 0);

  // Blur on the SMALL canvas (1300x800), never on the 16.6 Mpx world surface.
  const soft = document.createElement('canvas');
  soft.width = fw; soft.height = fh;
  const fg = soft.getContext('2d');
  fg.filter = 'blur(3px)';
  fg.drawImage(scratch, 0, 0);
  fg.filter = 'none';

  g.save();
  g.imageSmoothingEnabled = true;
  // Bilinear enlargement preserves the soft field gradient at board scale.
  g.imageSmoothingQuality = 'low';
  g.drawImage(soft, 0, 0, WORLD.w, WORLD.h);
  g.restore();

  scratch.width = 1; scratch.height = 1;
  soft.width = 1; soft.height = 1;
}

function setPatternNativeScale(pattern, scale) {
  try {
    pattern.setTransform(new DOMMatrix().scaleSelf(1 / scale, 1 / scale));
  } catch (e) { /* pattern transforms unsupported: fall back to world scale */ }
}

function paintMeadowTexture(g, scale) {
  const meadow = getProductionArt('englishMeadow');
  if (!meadow) return;
  // Colour-correct the small repeat tile once. Applying the same filter to
  // a world-sized fill requires an additional 62-megapixel intermediate.
  const tile = document.createElement('canvas');
  tile.width = meadow.naturalWidth || meadow.width;
  tile.height = meadow.naturalHeight || meadow.height;
  const tileCtx = tile.getContext('2d', { alpha: false });
  tileCtx.filter = 'saturate(0.78) contrast(1.16)';
  tileCtx.drawImage(meadow, 0, 0);
  const pattern = g.createPattern(tile, 'repeat');
  if (!pattern) return;
  // Canvas patterns otherwise inherit the terrain CTM, stretching each source
  // pixel across `scale` bake texels. Counter-scale the pattern so the new
  // terrain density reveals real source detail instead of enlarging the old
  // one-pixel-per-world texture.
  setPatternNativeScale(pattern, scale);

  g.save();
  // The source is surface information, not the surface colour. A mostly
  // opaque source-over pass made every material band converge on the same
  // pale olive and erased the broad turf/dry-grass structure underneath it.
  // A restrained source-over pass retains the photographed blade and clover
  // structure while the procedural material field continues to own most of
  // the hue and value.
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 0.26;
  g.fillStyle = pattern;
  g.fillRect(0, 0, WORLD.w, WORLD.h);

  g.globalCompositeOperation = 'soft-light';
  g.globalAlpha = 0.24;
  g.fillRect(0, 0, WORLD.w, WORLD.h);

  // A restrained multiply pass restores dark blade roots without veiling the
  // lit tips. It is deliberately much weaker than the former source-over mix.
  const natural = g.createPattern(meadow, 'repeat');
  if (natural) {
    setPatternNativeScale(natural, scale);
    g.fillStyle = natural;
  }
  g.globalCompositeOperation = 'multiply';
  g.globalAlpha = 0.07;
  g.fillRect(0, 0, WORLD.w, WORLD.h);
  g.restore();
}

// A seamless directional micro-height field. The meadow photograph supplies
// recognisable vegetation, while this tile supplies the missing grazing light:
// tiny sunward crests and cool lee hollows. It is applied only to the open
// ground, before parcels, roads and water are painted, so those materials keep
// their own purpose-built relief models.
function makeGrassReliefTile(size, seed) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const g = c.getContext('2d', { willReadFrequently: true });
  const img = g.createImageData(size, size);
  const d = img.data;
  const coarseFreq = 1 / 32;
  const fineFreq = 1 / 8;
  const coarsePeriod = Math.round(size * coarseFreq);
  const finePeriod = Math.round(size * fineFreq);
  const heightAt = function (x, y) {
    return vnoiseTile(x * coarseFreq, y * coarseFreq, seed, coarsePeriod, coarsePeriod) * 0.68
      + vnoiseTile(x * fineFreq, y * fineFreq, seed + 311, finePeriod, finePeriod) * 0.32;
  };

  // The tile is periodic. Cache its heights once, then read neighboring
  // samples for both slope and curvature (nine evaluations per texel before).
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) heights[y * size + x] = heightAt(x, y);
  }
  for (let y = 0, p = 0; y < size; y++) {
    const row = y * size;
    const up = ((y + size - 1) % size) * size, down = ((y + 1) % size) * size;
    const up2 = ((y + size - 2) % size) * size, down2 = ((y + 2) % size) * size;
    for (let x = 0; x < size; x++, p += 4) {
      const h = heights[row + x];
      const dx = heights[row + (x + 1) % size] - heights[row + (x + size - 1) % size];
      const dy = heights[down + x] - heights[up + x];
      const slope = -(dx * SUN.x + dy * SUN.y);
      const curvature = heights[row + (x + 2) % size] + heights[row + (x + size - 2) % size]
        + heights[up2 + x] + heights[down2 + x] - h * 4;
      const value = clamp(0.5 + slope * 2.9 + curvature * 0.48, 0.14, 0.86);
      const k = Math.round(value * 255);
      d[p] = k; d[p + 1] = k; d[p + 2] = k; d[p + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

function paintGrassRelief(g, scale) {
  const tile = makeGrassReliefTile(512, 6719);
  const pattern = g.createPattern(tile, 'repeat');
  if (!pattern) { tile.width = 1; tile.height = 1; return; }
  try {
    const inv = 1 / scale;
    pattern.setTransform(new DOMMatrix().scaleSelf(inv, inv));
  } catch (e) { /* pattern transforms unsupported: fall back to 1:1 repeat */ }

  g.save();
  g.globalCompositeOperation = 'overlay';
  g.globalAlpha = 0.19;
  g.fillStyle = pattern;
  g.fillRect(0, 0, WORLD.w, WORLD.h);
  g.restore();
  tile.width = 1; tile.height = 1;
}

const COUNTRY_VEGETATION_CELL = 512;

const cleanedShrubSheets = new WeakMap();

function countryShrubArt() {
  const source = getProductionArt('countryVegetation');
  if (!source) return null;
  if (cleanedShrubSheets.has(source)) return cleanedShrubSheets.get(source);
  // The photographic shrub plates have a nearly transparent grey backdrop.
  // Remove the matte while preserving fine branch and leaf edge coverage.
  const sheet = document.createElement('canvas');
  sheet.width = source.width; sheet.height = source.height;
  const ctx = sheet.getContext('2d');
  ctx.drawImage(source, 0, 0);
  const pixels = ctx.getImageData(0, 0, sheet.width, sheet.height);
  for (let i = 3; i < pixels.data.length; i += 4) {
    const alpha = pixels.data[i];
    if (alpha < 64) pixels.data[i] = Math.max(0, (alpha - 14) * 64 / 50);
  }
  ctx.putImageData(pixels, 0, 0);
  cleanedShrubSheets.set(source, sheet);
  return sheet;
}

function drawCountryVegetation(g, image, frame, x, baseY, width, flip) {
  // Tree/vegetation cells already include transparent padding. Clipping them to
  // a narrow teardrop path shaved the canopy and looked cut-off at close zoom.
  const height = width;
  const left = x - width / 2;
  const top = baseY - height;
  g.save();
  g.globalAlpha = 0.98;
  g.imageSmoothingEnabled = true;
  if ('imageSmoothingQuality' in g) g.imageSmoothingQuality = 'high';
  if (flip) {
    g.translate(x, 0);
    g.scale(-1, 1);
    g.drawImage(
      image,
      frame * COUNTRY_VEGETATION_CELL, 0,
      COUNTRY_VEGETATION_CELL, COUNTRY_VEGETATION_CELL,
      -width / 2, top, width, height,
    );
  } else {
    g.drawImage(
      image,
      frame * COUNTRY_VEGETATION_CELL, 0,
      COUNTRY_VEGETATION_CELL, COUNTRY_VEGETATION_CELL,
      left, top, width, height,
    );
  }
  g.restore();
}

function fillProductionMaterial(g, key, bounds, alpha, scale = TERRAIN_SCALE) {
  const image = getProductionArt(key);
  const pattern = image ? g.createPattern(image, 'repeat') : null;
  if (!pattern) return false;
  setPatternNativeScale(pattern, scale);
  g.save();
  g.globalAlpha = alpha;
  g.fillStyle = pattern;
  g.fillRect(bounds.x0 - 8, bounds.y0 - 8, bounds.w + 16, bounds.h + 16);
  g.restore();
  return true;
}

// ===========================================================================
//  L2 — PARCEL MAP
//  14-20 enclosed farmland parcels. This is the structure that makes a
//  European battlefield legible: "hold the ploughed field", "anchor on the
//  hedge". Noise is the break-up layer ON TOP of parcel geometry, never a
//  replacement for it.
// ===========================================================================

const PARCEL_KINDS = [
  { kind: 'plough', weight: 0.26 },
  { kind: 'pasture', weight: 0.26 },
  { kind: 'wheat', weight: 0.18 },
  { kind: 'fallow', weight: 0.16 },
  { kind: 'root', weight: 0.14 },
];

function pickParcelKind() {
  let r = Math.random(), acc = 0;
  for (const k of PARCEL_KINDS) {
    acc += k.weight;
    if (r <= acc) return k.kind;
  }
  return 'pasture';
}

function generateParcels(road, stream) {
  const parcels = [];
  const want = rndi(15, 20);
  let guard = 0;
  while (parcels.length < want && guard++ < 900) {
    let rx = rnd(210, 470);
    let ry = rx * rnd(0.58, 1.05);
    const x = rnd(rx + 90, WORLD.w - rx - 90);
    const y = rnd(ry + 90, WORLD.h - ry - 90);
    if (calmness(x, y) > 0.34) continue;
    // Survey each plot inside the road verge and floodplain. Trim plots near
    // either boundary instead of ploughing uninterrupted rows through a river.
    const margin = Math.min(distToPolyline(road, x, y) - 42, distToPolyline(stream, x, y) - 60);
    const scale = Math.min(1, margin / Math.hypot(rx, ry));
    if (scale < 0.56) continue;
    rx *= scale; ry *= scale;
    // Field edges follow the plough. Closely spaced points on either side
    // of each corner round the headlands without turning the plot into an oval.
    const ang = n1(x / 1800, 1357) * 0.46 + rnd(-0.14, 0.14);
    const cos = Math.cos(ang), sin = Math.sin(ang);
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => {
      const a = u * rx * rnd(0.82, 1.02), b = v * ry * rnd(0.75, 1.00);
      return [x + a * cos - b * sin, y + a * sin + b * cos];
    });
    const pts = [];
    for (let side = 0; side < corners.length; side++) {
      const a = corners[side], b = corners[(side + 1) % corners.length];
      for (const t of [0.06, 0.5, 0.94]) {
        pts.push([lerp(a[0], b[0], t) + rnd(-6, 6), lerp(a[1], b[1], t) + rnd(-6, 6)]);
      }
    }
    const bounds = polyBounds(pts);
    if (parcels.some(p => p.bounds.x0 - 12 < bounds.x1 && p.bounds.x1 + 12 > bounds.x0
      && p.bounds.y0 - 12 < bounds.y1 && p.bounds.y1 + 12 > bounds.y0)) continue;
    parcels.push({
      cx: x, cy: y, rx: rx, ry: ry, pts: pts, bounds,
      kind: pickParcelKind(), ang,
      seed: rnd(0, 9999),
    });
  }
  return parcels;
}

function paintParcel(g, p) {
  const b = p.bounds;
  const R = Math.hypot(b.w, b.h) * 0.62;

  g.save();
  smoothClosedPath(g, p.pts);
  g.clip();

  if (p.kind === 'plough') paintPloughed(g, p, b, R, T.EARTH, T.EARTH_DARK, T.EARTH_LIGHT, 7);
  else if (p.kind === 'root') paintPloughed(g, p, b, R, T.MUD, T.EARTH_DARK, mixHex(T.EARTH_LIGHT, T.TURF_MID, 0.3), 11, true);
  else if (p.kind === 'wheat') paintWheat(g, p, b, R);
  else if (p.kind === 'fallow') paintFallow(g, p, b, R);
  else paintPasture(g, p, b, R);

  g.restore();

  // Parcel lip: a 1.4px sunlit crest on the up-left boundary and a soft cool
  // shadow on the down-right, so the field reads as a modelled plane with an
  // edge rather than as a painted decal.
  //
  // OFFSET DIRECTION — this is easy to get backwards, so state the rule once.
  // The clip is the parcel interior; the stroked path is the SAME outline
  // translated by u. A boundary point b survives the clip iff b + u lies
  // INSIDE the parcel, i.e. iff u points from b back toward the interior.
  // For the up-left boundary the inward direction is +SUN.shadow (down-right),
  // so the sunlit crest must be offset along SUN.shadow, and the cool inner
  // shade — which belongs on the down-right boundary — along SUN. Offsetting
  // the crest toward the sun leaves the DOWN-RIGHT arc showing and inverts the
  // lighting on every field on the board.
  g.save();
  smoothClosedPath(g, p.pts);
  g.clip();
  g.lineWidth = 5;
  g.strokeStyle = 'rgba(' + SUN.shadowRGB + ',0.16)';
  g.save();
  g.translate(SUN.x * 2.6, SUN.y * 2.6);
  smoothClosedPath(g, p.pts);
  g.stroke();
  g.restore();
  g.restore();

  g.save();
  smoothClosedPath(g, p.pts);
  g.clip();
  g.lineWidth = 1.4;
  g.strokeStyle = rgba(T.STRAW_LIGHT, 0.22);
  g.translate(SUN.shadow.x * 1.3, SUN.shadow.y * 1.3);
  smoothClosedPath(g, p.pts);
  g.stroke();
  g.restore();
}

function paintPloughed(g, p, b, R, soil, dark, lightC, pitch, crossRows) {
  g.fillStyle = soil;
  g.fillRect(b.x0 - 8, b.y0 - 8, b.w + 16, b.h + 16);
  fillProductionMaterial(g, 'countrySoil', b, 0.68);

  // Soil mottle: broad irregular tone shifts so the earth is not a flat slab.
  for (let i = 0; i < 26; i++) {
    const mx = rnd(b.x0, b.x1), my = rnd(b.y0, b.y1);
    const pts = blobPoints(mx, my, rnd(40, 130), rnd(30, 90), 8, 0.35, rnd(0, 6.28));
    g.fillStyle = Math.random() < 0.5
      ? rgba(dark, rnd(0.10, 0.22))
      : rgba(lightC, rnd(0.08, 0.18));
    smoothClosedPath(g, pts);
    g.fill();
  }

  // Furrows. Each is a wavy polyline, not a ruled line: a dark bottom with a
  // lit ridge crest offset 1.5px toward the sun.
  g.save();
  g.translate(b.cx, b.cy);
  g.rotate(p.ang);
  const sunOffX = SUN.x * 1.5, sunOffY = SUN.y * 1.5;
  const segs = 10;
  const bottoms = makeBatch();
  const crests = makeBatch();
  for (let y = -R; y <= R; y += pitch) {
    const wob = 3.2;
    let px = -R, py = y + n1(y * 0.03, p.seed) * wob;
    for (let s = 1; s <= segs; s++) {
      const nx = -R + (2 * R) * (s / segs);
      const ny = y + n1(y * 0.03 + nx * 0.004, p.seed) * wob;
      batchSeg(bottoms, rgba(dark, 0.72), 2.4, px, py, nx, ny);
      batchSeg(crests, rgba(lightC, 0.55), 1.5, px + sunOffX, py + sunOffY, nx + sunOffX, ny + sunOffY);
      px = nx; py = ny;
    }
  }
  flushBatch(g, bottoms);
  flushBatch(g, crests);

  if (crossRows) {
    const cross = makeBatch();
    for (let x = -R; x <= R; x += pitch * 2.4) {
      batchSeg(cross, rgba(dark, 0.28), 1.6, x, -R, x, R);
    }
    flushBatch(g, cross);
    // Root-crop leaf clumps sitting in the drills.
    const dots = makeDotBatch();
    for (let i = 0; i < 900; i++) {
      const x = rnd(-R, R);
      const y = Math.round(rnd(-R, R) / pitch) * pitch;
      batchDot(dots, rgba(T.TURF_SHADE, 0.55), x, y + rnd(-1, 1), rnd(1.2, 2.6));
    }
    flushDotBatch(g, dots);
  }
  g.restore();

  // Clods and stones turned up by the plough. Every crumb has a cool contact
  // mark, an earth body and a sunward cap; paired tones survive downsampling
  // where single flat dots dissolve into texture noise.
  const clodShadows = makeDotBatch();
  const clodBodies = makeDotBatch();
  const clodLights = makeDotBatch();
  for (let i = 0; i < 920; i++) {
    const x = rnd(b.x0, b.x1), y = rnd(b.y0, b.y1);
    const r = rnd(0.65, 2.15);
    batchDot(clodShadows, 'rgba(' + SUN.shadowRGB + ',0.28)',
      x + SUN.shadow.x * r * 0.62, y + SUN.shadow.y * r * 0.62, r * 1.02);
    batchDot(clodBodies, Math.random() < 0.72 ? rgba(dark, 0.72) : rgba(T.ROCK, 0.58), x, y, r * 0.88);
    if (i % 2 === 0) batchDot(clodLights, rgba(lightC, 0.62),
      x + SUN.x * r * 0.32, y + SUN.y * r * 0.32, r * 0.34);
  }
  flushDotBatch(g, clodShadows);
  flushDotBatch(g, clodBodies);
  flushDotBatch(g, clodLights);
}

function paintWheat(g, p, b, R) {
  g.fillStyle = T.STRAW;
  g.fillRect(b.x0 - 8, b.y0 - 8, b.w + 16, b.h + 16);
  fillProductionMaterial(g, 'countryStubble', b, 0.56);
  for (let i = 0; i < 22; i++) {
    const pts = blobPoints(rnd(b.x0, b.x1), rnd(b.y0, b.y1), rnd(50, 150), rnd(35, 100), 8, 0.34, rnd(0, 6.28));
    g.fillStyle = Math.random() < 0.5
      ? rgba(T.STRAW_LIGHT, rnd(0.12, 0.26))
      : rgba(T.TURF_DRY, rnd(0.10, 0.20));
    smoothClosedPath(g, pts);
    g.fill();
  }
  // Crop rows: alternating lit stem bands and shadow gaps.
  g.save();
  g.translate(b.cx, b.cy);
  g.rotate(p.ang);
  const rows = makeBatch();
  for (let y = -R; y <= R; y += 9) {
    let px = -R, py = y;
    for (let s = 1; s <= 8; s++) {
      const nx = -R + (2 * R) * (s / 8);
      const ny = y + n1(y * 0.02 + nx * 0.003, p.seed) * 2.6;
      batchSeg(rows, rgba(T.EARTH, 0.22), 2.2, px, py + 2.5, nx, ny + 2.5);
      batchSeg(rows, rgba(T.STRAW_LIGHT, 0.42), 2.6, px, py, nx, ny);
      px = nx; py = ny;
    }
  }
  flushBatch(g, rows);
  // Standing ears — short vertical ticks catching the key light.
  const ears = makeBatch();
  for (let i = 0; i < 5200; i++) {
    const x = rnd(-R, R), y = rnd(-R, R);
    const len = rnd(2.4, 4.6);
    const a = -Math.PI / 2 + rnd(-0.30, 0.30);
    batchSeg(ears, i % 5 === 0 ? rgba(T.STRAW_LIGHT, 0.55) : rgba('#C9B476', 0.42),
      0.8, x, y, x + Math.cos(a) * len, y + Math.sin(a) * len);
  }
  flushBatch(g, ears);
  g.restore();
}

function paintFallow(g, p, b, R) {
  g.fillStyle = mixHex(T.TURF_MID, T.EARTH, 0.35);
  g.fillRect(b.x0 - 8, b.y0 - 8, b.w + 16, b.h + 16);
  fillProductionMaterial(g, 'countryStubble', b, 0.48);
  for (let i = 0; i < 34; i++) {
    const pts = blobPoints(rnd(b.x0, b.x1), rnd(b.y0, b.y1), rnd(30, 120), rnd(22, 80), 9, 0.42, rnd(0, 6.28));
    const c = Math.random();
    g.fillStyle = c < 0.34 ? rgba(T.TURF_SHADE, rnd(0.14, 0.28))
      : c < 0.68 ? rgba(T.EARTH, rnd(0.10, 0.22))
        : rgba(T.STRAW, rnd(0.10, 0.20));
    smoothClosedPath(g, pts);
    g.fill();
  }
  // Weedy clumps and thistle.
  const w = makeBatch();
  for (let i = 0; i < 2600; i++) {
    const x = rnd(b.x0, b.x1), y = rnd(b.y0, b.y1);
    const a = -Math.PI / 2 + rnd(-0.7, 0.7);
    const len = rnd(2.5, 5.5);
    batchSeg(w, pick(TUFT_DRY), 0.9, x, y, x + Math.cos(a) * len, y + Math.sin(a) * len);
  }
  flushBatch(g, w);
}

function paintPasture(g, p, b, R) {
  // Pasture is deliberately quiet — it is where troops will stand and must
  // not fight the figures for attention. Value variation only.
  for (let i = 0; i < 16; i++) {
    const pts = blobPoints(rnd(b.x0, b.x1), rnd(b.y0, b.y1), rnd(70, 190), rnd(50, 130), 8, 0.30, rnd(0, 6.28));
    g.fillStyle = Math.random() < 0.55
      ? rgba(T.TURF_LIT, rnd(0.08, 0.16))
      : rgba(T.TURF_SHADE, rnd(0.07, 0.14));
    smoothClosedPath(g, pts);
    g.fill();
  }
  // Grazing scars and a few bare patches where stock has trampled.
  for (let i = 0; i < 9; i++) {
    const pts = blobPoints(rnd(b.x0, b.x1), rnd(b.y0, b.y1), rnd(14, 40), rnd(10, 28), 9, 0.5, rnd(0, 6.28));
    g.fillStyle = rgba(T.EARTH, rnd(0.16, 0.30));
    smoothClosedPath(g, pts);
    g.fill();
  }
}

// ===========================================================================
//  L3 — DIRT / MUD PATCHES with organic edges (not plain ellipses)
// ===========================================================================

function paintDirtPatches(g, count) {
  for (let i = 0; i < count; i++) {
    const x = rnd(60, WORLD.w - 60), y = rnd(60, WORLD.h - 60);
    if (calmness(x, y) > 0.6) continue;
    const rx = rnd(26, 96), ry = rx * rnd(0.5, 0.95);
    const pts = blobPoints(x, y, rx, ry, rndi(10, 15), 0.42, rnd(0, 6.28));

    // Bare patches disperse into the surrounding turf. Several soft exposed
    // spots inside the patch avoid a hard dark contour around every depression.
    g.save();
    g.translate(x, y);
    g.scale(1, ry / rx);
    for (let lobe = 0; lobe < 4; lobe++) {
      const lx = rnd(-rx * 0.38, rx * 0.38), ly = rnd(-rx * 0.30, rx * 0.30);
      const radius = rx * rnd(0.46, 0.76);
      const fade = g.createRadialGradient(lx, ly, 0, lx, ly, radius);
      fade.addColorStop(0, rgba(T.EARTH, 0.60));
      fade.addColorStop(0.48, rgba(T.MUD, 0.33));
      fade.addColorStop(1, rgba(T.EARTH, 0));
      g.fillStyle = fade;
      g.fillRect(lx - radius, ly - radius, radius * 2, radius * 2);
    }
    g.restore();

    // Pebbly crumbs and tiny aggregate stop exposed soil reading as a smooth
    // brown stain. The clip keeps every incident inside the irregular patch.
    g.save();
    smoothClosedPath(g, pts);
    g.clip();
    const crumbShade = makeDotBatch();
    const crumbBody = makeDotBatch();
    const crumbLight = makeDotBatch();
    const crumbCount = Math.round(18 + rx * 0.16);
    for (let k = 0; k < crumbCount; k++) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.sqrt(Math.random());
      const px = x + Math.cos(a) * rx * d;
      const py = y + Math.sin(a) * ry * d;
      const r = rnd(0.55, 1.65);
      batchDot(crumbShade, 'rgba(' + SUN.shadowRGB + ',0.26)', px + 0.65, py + 0.72, r);
      batchDot(crumbBody, Math.random() < 0.78 ? rgba(T.EARTH_DARK, 0.66) : rgba(T.ROCK, 0.58), px, py, r * 0.82);
      if (k % 2 === 0) batchDot(crumbLight, rgba(T.EARTH_LIGHT, 0.58), px - r * 0.25, py - r * 0.30, r * 0.30);
    }
    flushDotBatch(g, crumbShade);
    flushDotBatch(g, crumbBody);
    flushDotBatch(g, crumbLight);

    // Dry fissures and compressed hoof pocks provide readable incidents at
    // command zoom. Keep them sparse: the patch remains exposed earth, not a
    // cracked-clay decal repeated across the battlefield.
    if (i % 3 === 0) {
      g.strokeStyle = rgba(T.EARTH_DARK, 0.52);
      g.lineWidth = 0.82;
      for (let crack = 0; crack < 3; crack++) {
        let px = x + rnd(-rx * 0.32, rx * 0.32);
        let py = y + rnd(-ry * 0.25, ry * 0.25);
        g.beginPath(); g.moveTo(px, py);
        for (let seg = 0; seg < 3; seg++) {
          px += rnd(-5.5, 5.5);
          py += rnd(2.0, 6.5);
          g.lineTo(px, py);
        }
        g.stroke();
      }
    }
    for (let pock = 0; pock < 5; pock++) {
      const px = x + rnd(-rx * 0.52, rx * 0.52);
      const py = y + rnd(-ry * 0.42, ry * 0.42);
      const pr = rnd(1.4, 3.2);
      g.fillStyle = 'rgba(' + SUN.shadowRGB + ',0.22)';
      g.beginPath(); g.ellipse(px + 0.7, py + 0.7, pr, pr * 0.52, rnd(-0.5, 0.5), 0, Math.PI * 2); g.fill();
      g.fillStyle = rgba(T.EARTH_LIGHT, 0.30);
      g.beginPath(); g.ellipse(px - 0.35, py - 0.35, pr * 0.62, pr * 0.22, rnd(-0.5, 0.5), 0, Math.PI * 2); g.fill();
    }
    g.restore();

    // Grass fringing back in over the edge so the boundary is not a hard line.
    const fr = makeBatch();
    const n = pts.length;
    for (let k = 0; k < 90; k++) {
      const t = Math.random() * n;
      const a0 = pts[t | 0], a1 = pts[((t | 0) + 1) % n];
      const f = t - (t | 0);
      const px = a0[0] + (a1[0] - a0[0]) * f + rnd(-4, 4);
      const py = a0[1] + (a1[1] - a0[1]) * f + rnd(-4, 4);
      const ang = -Math.PI / 2 + rnd(-0.5, 0.5);
      const len = rnd(2, 4.6);
      batchSeg(fr, pick(TUFT_TURF), 0.85, px, py, px + Math.cos(ang) * len, py + Math.sin(ang) * len);
    }
    flushBatch(g, fr);
  }
}

// ===========================================================================
//  L4 — HEDGEROWS, FIELD BOUNDARIES, FENCES
// ===========================================================================

// Arc-length walker. The hedge painter samples a polyline thousands of times,
// so the cumulative-distance table is built once and binary-searched, rather
// than re-measuring the whole line per sample.
function makeWalker(pts) {
  const cum = [0];
  for (let i = 0; i < pts.length - 1; i++) {
    cum.push(cum[i] + Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]));
  }
  const total = cum[cum.length - 1] || 1;
  return function (t) {
    const want = clamp(t, 0, 1) * total;
    let lo = 0, hi = cum.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= want) lo = mid; else hi = mid;
    }
    const seg = cum[lo + 1] - cum[lo];
    const f = seg > 0 ? (want - cum[lo]) / seg : 0;
    return {
      x: pts[lo][0] + (pts[lo + 1][0] - pts[lo][0]) * f,
      y: pts[lo][1] + (pts[lo + 1][1] - pts[lo][1]) * f,
      total: total,
    };
  };
}

function paintHedges(g, parcels, road, stream) {
  const hedges = [];
  for (const p of parcels) {
    if (Math.random() > 0.62) continue;
    // Trace part of the parcel outline, not all of it: real field boundaries
    // are broken by gates, gaps and grubbed-out sections.
    const n = p.pts.length;
    const start = rndi(0, n - 1);
    const runLen = rndi(Math.max(3, (n * 0.35) | 0), n - 1);
    const line = [];
    for (let i = 0; i <= runLen; i++) {
      const a = p.pts[(start + i) % n];
      line.push([a[0] + rnd(-6, 6), a[1] + rnd(-6, 6)]);
    }
    // Skip if it would sit on the road or the ford.
    if (distToPolyline(road, line[0][0], line[0][1]) < 60) continue;
    hedges.push({ pts: line, width: rnd(0.85, 1.25), dense: rnd(0.9, 1.4) });
  }

  // A few long independent boundaries crossing open ground for landmarks.
  for (let i = 0; i < 5; i++) {
    const x0 = rnd(300, WORLD.w - 300), y0 = rnd(240, WORLD.h - 240);
    if (calmness(x0, y0) > 0.4) continue;
    const a = rnd(0, Math.PI * 2);
    const line = [];
    let x = x0, y = y0, ang = a;
    const segs = rndi(6, 12);
    for (let s = 0; s <= segs; s++) {
      line.push([x, y]);
      ang += rnd(-0.28, 0.28);
      x += Math.cos(ang) * rnd(90, 170);
      y += Math.sin(ang) * rnd(90, 170);
      if (x < 120 || x > WORLD.w - 120 || y < 120 || y > WORLD.h - 120) break;
    }
    if (line.length > 3) hedges.push({ pts: line, width: rnd(0.9, 1.3), dense: rnd(1.0, 1.5) });
  }

  for (const h of hedges) paintHedgeFast(g, h.pts, h);
  return hedges;
}

// A hedgerow: ditch band, cast shadow, fence stakes, then a chain of
// overlapping foliage lobes with sun-facing lit lobes, an up-left-only edge
// rim, and twiggy break-up so the mass never reads as a smooth sausage.
function paintHedgeFast(g, pts, opts) {
  const dense = opts.dense || 1;
  const width = opts.width || 1;
  const walk = makeWalker(pts);
  const len = walk(1).total;
  const productionVegetation = countryShrubArt();

  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';

  g.save();
  g.translate(SUN.shadow.x * 10, SUN.shadow.y * 10);
  g.strokeStyle = 'rgba(' + SUN.shadowRGB + ','
    + (productionVegetation ? '0.15' : '0.28') + ')';
  g.lineWidth = (productionVegetation ? 10 : 15) * width;
  smoothOpenPath(g, pts);
  g.stroke();
  g.restore();

  g.save();
  g.translate(SUN.shadow.x * 5, SUN.shadow.y * 5);
  g.strokeStyle = rgba(T.TURF_DEEP, productionVegetation ? 0.34 : 0.60);
  g.lineWidth = (productionVegetation ? 5 : 9) * width;
  smoothOpenPath(g, pts);
  g.stroke();
  g.restore();

  const stakes = makeBatch();
  for (let d = 0; d < len; d += rnd(40, 70)) {
    const q = walk(d / len);
    batchSeg(stakes, T.TRUNK, 3, q.x, q.y + 4, q.x + rnd(-0.8, 0.8), q.y - rnd(9, 15));
    batchSeg(stakes, T.TRUNK_LIT, 1, q.x - 1, q.y + 3, q.x - 1 + rnd(-0.6, 0.6), q.y - rnd(8, 13));
  }
  flushBatch(g, stakes);

  if (productionVegetation) {
    const stampCount = Math.max(6, Math.round(len / (18 / dense)));
    for (let i = 0; i < stampCount; i++) {
      const q = walk((i + 0.35) / stampCount);
      const frame = i % 6 === 0 ? 1 : 2;
      drawCountryVegetation(
        g, productionVegetation, frame,
        q.x + rnd(-3.5, 3.5) * width,
        q.y + rnd(2, 6) * width,
        rnd(52, 66) * width,
        (i & 1) === 1,
      );
    }
    g.restore();
    return;
  }

  const count = Math.max(8, Math.round(len / (6 / dense)));
  // Per-lobe shiftHSL would mint a unique colour string per lobe, and the dot
  // batcher keys on colour — so every lobe would become its own single-element
  // bucket and batching would be defeated entirely. Quantise into two small
  // palettes instead: visually identical, ~14 buckets instead of ~200.
  const bodyPal = [], litPal = [];
  for (let i = 0; i < 8; i++) {
    bodyPal.push(shiftHSL(T.FOLIAGE_BASE, rnd(-0.022, 0.022), rnd(-0.03, 0.03), rnd(-0.035, 0.035)));
  }
  for (let i = 0; i < 6; i++) {
    litPal.push(shiftHSL(T.FOLIAGE_LIT, rnd(-0.02, 0.02), 0, rnd(-0.04, 0.04)));
  }
  const deep = makeDotBatch(), body = makeDotBatch(), lit = makeDotBatch(), rim = makeDotBatch();
  for (let i = 0; i < count; i++) {
    const q = walk(i / count);
    const jx = q.x + rnd(-4.5, 4.5) * width;
    const jy = q.y + rnd(-5, 4) * width;
    const r = rnd(7, 13) * width;
    batchDot(deep, T.FOLIAGE_DEEP, jx + 1.4, jy + 2.0, r);
    batchDot(body, pick(bodyPal), jx, jy, r * 0.94);
    if (Math.random() < 0.6) {
      batchDot(lit, pick(litPal), jx - 1.6 * width, jy - 2.1 * width, r * 0.56);
    }
    if (Math.random() < 0.30) {
      batchDot(rim, rgba(T.FOLIAGE_EDGE, 0.72), jx - r * 0.55, jy - r * 0.62, rnd(1.1, 2.2) * width);
    }
  }
  flushDotBatch(g, deep);
  flushDotBatch(g, body);
  flushDotBatch(g, lit);
  flushDotBatch(g, rim);

  const twigs = makeBatch();
  const tn = Math.round(count * 0.75);
  for (let i = 0; i < tn; i++) {
    const q = walk(Math.random());
    const a = rnd(-2.7, -0.4);
    const L = rnd(4, 12) * width;
    batchSeg(twigs, rgba(T.FOLIAGE_DEEP, 0.7), 1,
      q.x + rnd(-5, 5), q.y + rnd(-5, 5), q.x + Math.cos(a) * L, q.y + Math.sin(a) * L);
  }
  flushBatch(g, twigs);
  g.restore();
}

// ===========================================================================
//  L5 — THE ROAD. Opaque earth material, never a translucent stroke.
// ===========================================================================

// Chaikin corner-cutting: turns a handful of waypoints into a smooth,
// naturally-curved polyline. Four iterations is visually indistinguishable
// from a spline here and cannot overshoot the control hull.
function chaikin(pts, iters) {
  let p = pts;
  for (let k = 0; k < iters; k++) {
    const out = [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i], b = p[i + 1];
      out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
      out.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    out.push(p[p.length - 1]);
    p = out;
  }
  return p;
}

function resamplePolyline(pts, n) {
  const walk = makeWalker(pts);
  const out = [];
  for (let i = 0; i <= n; i++) {
    const q = walk(i / n);
    out.push([q.x, q.y]);
  }
  return out;
}

function polylineYAt(pts, x) {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    if ((x >= a[0] && x <= b[0]) || (x <= a[0] && x >= b[0])) {
      const dx = b[0] - a[0];
      const t = dx !== 0 ? (x - a[0]) / dx : 0;
      return a[1] + (b[1] - a[1]) * t;
    }
  }
  return pts[pts.length - 1][1];
}

// The road is routed to CROSS the stream at a ford. A road that never meets
// the water has no reason to bend, and the crossing is the single clearest
// landmark on an otherwise open 6600x4200 field. The stream must therefore be
// built first and passed in.
function buildRoadPath(stream) {
  const fordX = WORLD.w * rnd(0.44, 0.58);
  const fordY = polylineYAt(stream, fordX);
  // Cross on a straight approach. The former route touched the near bank
  // and turned back on the same side, leaving its bridge parallel to the water.
  const wps = [
    [-60, WORLD.h * rnd(0.38, 0.44)],
    [fordX * 0.46, WORLD.h * rnd(0.38, 0.46)],
    [fordX - 730, fordY - 690],
    [fordX - 95, fordY - 230],
    [fordX + 95, fordY + 230],
  ];
  for (let x = fordX + 540; x < WORLD.w; x += 440) {
    wps.push([x, Math.min(WORLD.h - 80, polylineYAt(stream, x) + 330)]);
  }
  wps.push([WORLD.w + 60, Math.min(WORLD.h - 80, polylineYAt(stream, WORLD.w) + 330)]);
  return resamplePolyline(chaikin(wps, 4), 280);
}

function roadWidthAt(t, seed) {
  // Full carriageway width. The former 20-40px ribbon could carry surface
  // texture but had no readable cross-section at gameplay zoom. A broader,
  // slowly varying agger leaves room for a raised crown, metalling, wheel
  // ruts and independent drainage ditches.
  return 48 + 10 * n1(t * 6, seed) + 4 * n1(t * 17, seed + 91);
}

// Fill each translucent ribbon once. Overlapping round-capped strokes left a
// chain of dark discs down the road and river, especially at inspection zoom.
function ribbonPath(g, pts, widthFn, offX = 0, offY = 0) {
  const left = [], right = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const r = widthFn(i / (pts.length - 1)) * 0.5 / (Math.hypot(dx, dy) || 1);
    const x = pts[i][0] + offX, y = pts[i][1] + offY;
    left.push([x - dy * r, y + dx * r]);
    right.push([x + dy * r, y - dx * r]);
  }
  g.beginPath();
  g.moveTo(...left[0]);
  for (let i = 1; i < left.length; i++) g.lineTo(...left[i]);
  for (let i = right.length - 1; i >= 0; i--) g.lineTo(...right[i]);
  g.closePath();
}

function strokeVarying(g, pts, widthFn, style, offX, offY) {
  ribbonPath(g, pts, widthFn, offX, offY);
  g.fillStyle = style;
  g.fill();
}

function offsetPolyline(pts, dist, wobbleSeed, wobbleAmp) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1;
    dx /= L; dy /= L;
    const w = wobbleAmp ? n1(i * 0.12, wobbleSeed) * wobbleAmp : 0;
    out.push([pts[i][0] - dy * (dist + w), pts[i][1] + dx * (dist + w)]);
  }
  return out;
}

function offsetVariablePolyline(pts, distanceFn, wobbleSeed, wobbleAmp) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1;
    dx /= L; dy /= L;
    const t = i / Math.max(1, pts.length - 1);
    const base = distanceFn(t);
    const wobble = wobbleAmp ? n1(i * 0.12, wobbleSeed) * wobbleAmp : 0;
    out.push([pts[i][0] - dy * (base + wobble), pts[i][1] + dx * (base + wobble)]);
  }
  return out;
}

function drawTerrainPebble(g, x, y, r, angle, wet) {
  const R = ramp(shiftHSL(wet ? mixHex(T.ROCK, T.WATER_DEEP, 0.18) : T.ROCK,
    rnd(-0.02, 0.02), rnd(-0.025, 0.01), rnd(-0.08, 0.07)));
  g.save();
  g.translate(x, y); g.rotate(angle || 0);
  g.fillStyle = 'rgba(' + SUN.shadowRGB + ',' + (wet ? 0.32 : 0.24) + ')';
  g.beginPath(); g.ellipse(r * 0.26, r * 0.42, r * 1.16, r * 0.60, 0, 0, 6.2831853); g.fill();
  g.fillStyle = R.shade;
  g.beginPath(); g.ellipse(0, r * 0.08, r, r * 0.62, 0, 0, 6.2831853); g.fill();
  g.fillStyle = R.base;
  g.beginPath(); g.ellipse(-r * 0.08, -r * 0.10, r * 0.90, r * 0.54, 0, 0, 6.2831853); g.fill();
  g.fillStyle = wet ? rgba(T.WATER_SPEC, 0.48) : R.lit;
  g.beginPath(); g.ellipse(-r * 0.34, -r * 0.30, r * 0.42, r * 0.18, -0.18, 0, 6.2831853); g.fill();
  g.restore();
}

function paintRoad(g, road, seed) {
  const wf = function (t) { return roadWidthAt(t, seed); };

  g.save();
  g.lineJoin = 'round';

  // (a) Shallow drainage ditches and raised agger slopes. Historic metalled
  // roads read as engineered ground because the carriageway sits above two
  // damp linear hollows, not because its texture is sharper.
  for (const side of [-1, 1]) {
    const ditch = offsetVariablePolyline(road,
      function (t) { return side * (wf(t) * 0.5 + 8); }, seed + 140 + side, 1.8);
    g.strokeStyle = 'rgba(' + SUN.shadowRGB + ',0.13)';
    g.lineWidth = 6.5;
    smoothOpenPath(g, ditch); g.stroke();
    g.strokeStyle = rgba(T.MUD, 0.34);
    g.lineWidth = 2.7;
    smoothOpenPath(g, ditch); g.stroke();
    g.strokeStyle = side < 0 ? rgba(T.STRAW_LIGHT, 0.34) : rgba(T.TURF_DEEP, 0.42);
    g.lineWidth = 1.25;
    g.save(); g.translate(SUN.x * 1.3, SUN.y * 1.3);
    smoothOpenPath(g, ditch); g.stroke(); g.restore();
  }

  // Dust halo thrown out either side by traffic.
  strokeVarying(g, road, function (t) { return wf(t) + 20; }, rgba(T.ROAD_DUST, 0.11), 0, 0);
  strokeVarying(g, road, function (t) { return wf(t) + 11; }, rgba(T.ROAD_DUST, 0.13), 0, 0);

  // (b) The down-sun agger face and sunward crest give the road measurable
  // height above the pasture.
  strokeVarying(g, road, function (t) { return wf(t) + 7; }, rgba(T.TURF_DEEP, 0.50),
    SUN.shadow.x * 3.6, SUN.shadow.y * 3.6);
  strokeVarying(g, road, function (t) { return wf(t) + 3; }, rgba(T.ROAD_DUST, 0.44),
    SUN.x * 1.7, SUN.y * 1.7);

  // (c) The road bed itself — solid packed earth.
  strokeVarying(g, road, wf, T.ROAD_BED, 0, 0);

  // (d) Earth mottle clipped into the road mask, so the bed is not a flat slab.
  g.save();
  ribbonPath(g, road, wf);
  g.clip();
  const roadTexture = getProductionArt('countryRoad');
  const roadPattern = roadTexture ? g.createPattern(roadTexture, 'repeat') : null;
  if (roadPattern) {
    setPatternNativeScale(roadPattern, TERRAIN_SCALE);
    g.save();
    // The photographic gravel is a material layer, not the form itself. Keep
    // it subordinate to the modeled crown, ruts and stone shoulders.
    g.globalAlpha = 0.58;
    g.fillStyle = roadPattern;
    g.fillRect(0, 0, WORLD.w, WORLD.h);
    g.restore();
  }
  for (let i = 0; i < 420; i++) {
    const q = road[(Math.random() * road.length) | 0];
    const pts = blobPoints(q[0] + rnd(-24, 24), q[1] + rnd(-24, 24), rnd(6, 26), rnd(4, 16), 8, 0.45, rnd(0, 6.28));
    const c = Math.random();
    g.fillStyle = c < 0.4 ? rgba(T.EARTH_DARK, rnd(0.10, 0.24))
      : c < 0.75 ? rgba(T.EARTH_LIGHT, rnd(0.10, 0.22))
        : rgba(T.MUD, rnd(0.10, 0.20));
    smoothClosedPath(g, pts);
    g.fill();
  }
  g.restore();

  // (e) Crown highlight — the compacted camber catching the key light.
  strokeVarying(g, road, function (t) { return wf(t) * 0.52; }, rgba(T.EARTH_LIGHT, 0.36),
    SUN.x * 1.5, SUN.y * 1.5);
  strokeVarying(g, road, function (t) { return wf(t) * 0.20; }, rgba(T.ROAD_DUST, 0.34),
    SUN.x * 2.4, SUN.y * 2.4);

  // (f) Two wheel ruts, each wandering independently, with a lit lip on the
  //     sun side. This is what makes it a rutted road rather than a stripe.
  for (const side of [-1, 1]) {
    const base = [];
    for (let i = 0; i < road.length; i++) {
      const t = i / (road.length - 1);
      const w = wf(t);
      const a = road[Math.max(0, i - 1)], b = road[Math.min(road.length - 1, i + 1)];
      let dx = b[0] - a[0], dy = b[1] - a[1];
      const L = Math.hypot(dx, dy) || 1;
      dx /= L; dy /= L;
      const off = side * w * 0.26 + n1(i * 0.09, seed + (side > 0 ? 31 : 77)) * 4;
      base.push([road[i][0] - dy * off, road[i][1] + dx * off]);
    }
    g.strokeStyle = rgba('#5B4530', 0.44);
    g.lineWidth = 3.3;
    smoothOpenPath(g, base);
    g.stroke();
    // Lit lip on the SUN side of each rut.
    g.strokeStyle = rgba(T.TRUNK_LIT, 0.40);
    g.lineWidth = 1.2;
    g.save();
    g.translate(SUN.x * 2.2, SUN.y * 2.2);
    smoothOpenPath(g, base);
    g.stroke();
    g.restore();
    // Cool shadow inside the rut bottom.
    g.strokeStyle = 'rgba(' + SUN.shadowRGB + ',0.22)';
    g.lineWidth = 1.35;
    g.save();
    g.translate(SUN.shadow.x * 0.9, SUN.shadow.y * 0.9);
    smoothOpenPath(g, base);
    g.stroke();
    g.restore();
  }

  // Occasional third rut / hoof-worn centre track.
  const centre = offsetPolyline(road, 0, seed + 13, 3);
  g.strokeStyle = rgba(T.EARTH_DARK, 0.20);
  g.lineWidth = 3;
  smoothOpenPath(g, centre);
  g.stroke();

  // (g) Fine aggregate plus larger shoulder cobbles. The larger stones have
  // separate cast, body and lit planes, so the metalling survives close zoom.
  const stones = makeDotBatch();
  for (let i = 0; i < 900; i++) {
    const idx = (Math.random() * (road.length - 1)) | 0;
    const t = idx / (road.length - 1);
    const w = wf(t) * 0.5;
    const a = road[idx], b = road[idx + 1];
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1;
    dx /= L; dy /= L;
    const off = rnd(-w, w);
    const along = rnd(0, L);
    const x = a[0] - dy * off + dx * along, y = a[1] + dx * off + dy * along;
    const r = rnd(0.6, 1.6);
    batchDot(stones, rgba(T.ROCK_DARK, 0.5), x + 0.5, y + 0.6, r);
    batchDot(stones, Math.random() < 0.5 ? rgba(T.ROCK, 0.75) : rgba(T.ROCK_LIGHT, 0.7), x, y, r * 0.9);
  }
  flushDotBatch(g, stones);

  for (let i = 0; i < 360; i++) {
    const idx = (Math.random() * (road.length - 1)) | 0;
    const t = idx / (road.length - 1), w = wf(t) * 0.5;
    const a = road[idx], b = road[idx + 1];
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
    const side = Math.random() < 0.5 ? -1 : 1;
    const off = side * rnd(w * 0.62, w * 0.98);
    const along = rnd(0, L);
    drawTerrainPebble(g, a[0] - dy * off + dx * along, a[1] + dx * off + dy * along,
      rnd(1.1, 2.3), rnd(-0.6, 0.6), false);
  }

  // (h) Edge scuffing — earth spilling irregularly into the grass, and grass
  //     encroaching back. Kills the "one clean stroke" look at the boundary.
  for (let i = 0; i < 260; i++) {
    const idx = (Math.random() * (road.length - 1)) | 0;
    const t = idx / (road.length - 1);
    const w = wf(t) * 0.5;
    const a = road[idx], b = road[idx + 1];
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1;
    dx /= L; dy /= L;
    const s = Math.random() < 0.5 ? -1 : 1;
    const off = s * (w + rnd(-2, 7));
    const x = a[0] - dy * off, y = a[1] + dx * off;
    const pts = blobPoints(x, y, rnd(4, 14), rnd(3, 9), 8, 0.5, rnd(0, 6.28));
    g.fillStyle = Math.random() < 0.6 ? rgba(T.EARTH, rnd(0.30, 0.6)) : rgba(T.TURF_SHADE, rnd(0.25, 0.5));
    smoothClosedPath(g, pts);
    g.fill();
  }

  // Grass fringe reclaiming the verges.
  const fringe = makeBatch();
  for (let i = 0; i < 2600; i++) {
    const idx = (Math.random() * (road.length - 1)) | 0;
    const t = idx / (road.length - 1);
    const w = wf(t) * 0.5;
    const a = road[idx], b = road[idx + 1];
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1;
    dx /= L; dy /= L;
    const s = Math.random() < 0.5 ? -1 : 1;
    const off = s * (w + rnd(-3, 10));
    const x = a[0] - dy * off, y = a[1] + dx * off;
    const ang = -Math.PI / 2 + rnd(-0.45, 0.45);
    const len = rnd(2.4, 5.2);
    batchSeg(fringe, pick(TUFT_DRY), 0.85, x, y, x + Math.cos(ang) * len, y + Math.sin(ang) * len);
  }
  flushBatch(g, fringe);

  g.restore();
}

// Puddles with a sky glint on the up-left edge — small, cheap, and exactly the
// kind of specific incident that makes baked terrain look observed.
function paintPuddles(g, road, seed, ford) {
  const waterTexture = getProductionArt('countryWater');
  const waterPattern = waterTexture ? g.createPattern(waterTexture, 'repeat') : null;
  if (waterPattern) setPatternNativeScale(waterPattern, TERRAIN_SCALE);
  for (let i = 0; i < 26; i++) {
    const idx = rndi(0, road.length - 2), t = idx / (road.length - 1);
    const a = road[idx], b = road[idx + 1];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const length = Math.hypot(dx, dy) || 1, along = Math.random();
    const rut = roadWidthAt(t, seed) * (Math.random() < 0.5 ? -0.26 : 0.26);
    const x = lerp(a[0], b[0], along) - dy / length * rut;
    const y = lerp(a[1], b[1], along) + dx / length * rut;
    if (x < 30 || x > WORLD.w - 30 || y < 30 || y > WORLD.h - 30
      || (ford && Math.hypot(x - ford.x, y - ford.y) < 145)) continue;
    const rx = rnd(4, 9), ry = rx * rnd(0.20, 0.38);
    g.save(); g.translate(x, y); g.rotate(Math.atan2(dy, dx)); g.translate(-x, -y);
    const pts = blobPoints(x, y, rx, ry, 13, 0.58, rnd(0, 6.28));

    g.fillStyle = rgba(T.EARTH_DARK, 0.55);
    smoothClosedPath(g, blobPoints(x, y, rx * 1.22, ry * 1.25, 10, 0.42, rnd(0, 6.28)));
    g.fill();

    const wg = g.createLinearGradient(x - rx, y - ry, x + rx, y + ry);
    wg.addColorStop(0, rgba(T.WATER_SPEC, 0.85));
    wg.addColorStop(0.4, rgba(T.WATER, 0.9));
    wg.addColorStop(1, rgba(T.WATER_DEEP, 0.92));
    g.fillStyle = waterPattern || wg;
    smoothClosedPath(g, pts);
    g.fill();
    if (waterPattern) {
      g.fillStyle = wg;
      g.globalAlpha = 0.38;
      smoothClosedPath(g, pts);
      g.fill();
      g.globalAlpha = 1;
    }

    // Sky glint: a bright arc on the up-left edge only.
    g.save();
    smoothClosedPath(g, pts);
    g.clip();
    g.strokeStyle = 'rgba(207,219,216,0.42)';
    g.lineWidth = 0.65;
    g.translate(SUN.shadow.x * 1.1, SUN.shadow.y * 1.1);
    smoothClosedPath(g, pts);
    g.stroke();
    g.restore();
    g.restore();
  }
}

// ===========================================================================
//  L6 — STREAM, with banks, reeds, a specular streak, and a plank bridge
//  where the road crosses. The ford is the map's clearest landmark.
// ===========================================================================

function buildStream() {
  const controls = [];
  const phase = rnd(0, Math.PI * 2), bendPhase = rnd(0, Math.PI * 2);
  // Two scales of bend. Adding offsets to the previous point and clamping
  // used to pin long reaches exactly to the southern or northern boundary.
  for (let x = -120; x < WORLD.w + 350; x += 210) {
    const y = WORLD.h * (0.797 + 0.054 * Math.sin(x / 730 + phase)
      + 0.026 * Math.sin(x / 310 + bendPhase)) + rnd(-21, 21);
    controls.push([x, y]);
  }
  return resamplePolyline(chaikin(controls, 3), 300);
}

function streamWidthAt(t, seed) {
  // Alternating broader pools and narrower riffles give the channel a real
  // plan form. The earlier 14-26px line could not expose banks, bars or bed.
  const sequence = 0.5 + 0.5 * Math.sin(t * Math.PI * 12 + 0.7);
  return 60 + 14 * n1(t * 5, seed) + 9 * n1(t * 27, seed + 211) + 10 * sequence;
}

function pathFrameAt(walk, t) {
  const a = walk(Math.max(0, t - 0.004));
  const b = walk(Math.min(1, t + 0.004));
  const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const dx = (b.x - a.x) / L, dy = (b.y - a.y) / L;
  return { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5,
    dx: dx, dy: dy, nx: -dy, ny: dx, angle: Math.atan2(dy, dx) };
}

function paintStreamPool(g, walk, t, width) {
  const f = pathFrameAt(walk, t);
  g.save(); g.translate(f.x, f.y); g.rotate(f.angle);
  const grad = g.createRadialGradient(-width * 0.16, -width * 0.08, 0,
    0, 0, width * 0.72);
  grad.addColorStop(0, rgba(T.WATER_DEEP, 0.88));
  grad.addColorStop(0.62, rgba(T.WATER_DEEP, 0.36));
  grad.addColorStop(1, rgba(T.WATER, 0));
  g.fillStyle = grad;
  g.beginPath(); g.ellipse(0, 0, width * 0.86, width * 0.38, 0, 0, 6.2831853); g.fill();
  // Wind breaks the sky reflection into small patches, fading at the edges.
  for (let i = 0; i < 24; i++) {
    const x = rnd(-width * 0.58, width * 0.46), y = rnd(-width * 0.20, width * 0.11);
    g.strokeStyle = rgba(T.WATER_SPEC, rnd(0.13, 0.34));
    g.lineWidth = rnd(0.45, 0.9);
    g.beginPath(); g.moveTo(x, y);
    g.quadraticCurveTo(x + 2.4, y - 0.7, x + rnd(4, 10), y + rnd(-0.6, 0.6));
    g.stroke();
  }
  g.restore();
}

function paintGravelBar(g, walk, t, width, side) {
  const f = pathFrameAt(walk, t);
  g.save();
  g.translate(f.x + f.nx * side * width * 0.45, f.y + f.ny * side * width * 0.45);
  g.rotate(f.angle);
  // Tapered, broken plan form: a gravel bar follows the current and pinches
  // at its ends; it must never read as a smooth oval island or puddle.
  const pts = blobPoints(-width * 0.05, 0, width * 0.74, width * 0.18, 15, 0.44, 0);
  const silt = g.createLinearGradient(0, -side * width * 0.23, 0, side * width * 0.17);
  silt.addColorStop(0, 'rgba(120,138,106,0.22)');
  silt.addColorStop(0.48, 'rgba(153,151,112,0.74)');
  silt.addColorStop(0.84, 'rgba(150,143,107,0.83)');
  silt.addColorStop(1, 'rgba(127,125,89,0.56)');
  smoothClosedPath(g, pts);
  g.fillStyle = silt; g.fill();
  g.clip();
  const grainShade = makeDotBatch();
  const grainLight = makeDotBatch();
  for (let i = 0; i < 110; i++) {
    const x = rnd(-width * 0.58, width * 0.52);
    const y = rnd(-width * 0.12, width * 0.12);
    const r = rnd(0.28, 0.75);
    batchDot(grainShade, rgba(T.SAND_DARK, 0.52), x + 0.35, y + 0.38, r);
    batchDot(grainLight, rgba(T.SAND_LIGHT, 0.64), x, y, r * 0.62);
  }
  flushDotBatch(g, grainShade);
  flushDotBatch(g, grainLight);
  for (let i = 0; i < 30; i++) {
    drawTerrainPebble(g, rnd(-width * 0.58, width * 0.52), rnd(-width * 0.12, width * 0.12),
      rnd(0.8, 2.4), rnd(-0.7, 0.7), i < 10);
  }
  g.restore();
}

function paintRiffle(g, walk, t, width) {
  const f = pathFrameAt(walk, t);
  g.save(); g.translate(f.x, f.y); g.rotate(f.angle);
  for (let i = 0; i < 16; i++) {
    drawTerrainPebble(g, rnd(-width * 0.34, width * 0.34), rnd(-width * 0.34, width * 0.34),
      rnd(1.5, 3.7), rnd(-0.8, 0.8), true);
  }
  // Short broken whitewater shelves run across, not along, the flow.
  g.strokeStyle = rgba('#D7E2DF', 0.58); g.lineWidth = 1.05;
  for (let i = 0; i < 9; i++) {
    const x = rnd(-width * 0.30, width * 0.30);
    const y = rnd(-width * 0.32, width * 0.22);
    g.beginPath(); g.moveTo(x - rnd(1, 4), y); g.lineTo(x + rnd(5, 12), y + rnd(-1, 1)); g.stroke();
  }
  g.restore();
}

// Build the water, submerged gravel and damp bank as one continuous surface.
// Only the narrow corridor containing the stream is rasterized. Each strip is
// discarded immediately after the bake and river length has no per-frame cost.
function paintChannelSurface(g, stream, widthAt) {
  const texSize = 256, wrap = texSize - 1;
  const grain = new Float32Array(texSize * texSize);
  const ripple = new Float32Array(grain.length);
  for (let y = 0; y < texSize; y++) {
    for (let x = 0; x < texSize; x++) {
      const k = y * texSize + x;
      grain[k] = ihash(x, y, 35) - 0.5;
      const wave = vnoiseTile(x / 16, y / 4, 53, 16, 64);
      ripple[k] = (wave - 0.5) * 17 + Math.max(0, wave - 0.68) * 56;
    }
  }
  const strip = document.createElement('canvas');
  // One sample per world pixel is enough for the bank slopes. The river
  // relief and reeds above this layer still use the full terrain bake density.
  const step = 96;
  let seg = 0;
  for (let left = 0; left < WORLD.w; left += step) {
    const width = Math.min(step, WORLD.w - left);
    const columns = [];
    let top = Infinity, bottom = -Infinity;
    for (let k = 0; k < width; k++) {
      const x = left + k + 0.5;
      while (seg < stream.length - 2 && stream[seg + 1][0] < x) seg++;
      const a = stream[seg], b = stream[seg + 1];
      const u = (x - a[0]) / (b[0] - a[0]);
      const cy = lerp(a[1], b[1], u);
      const cos = (b[0] - a[0]) / Math.hypot(b[0] - a[0], b[1] - a[1]);
      const half = widthAt((seg + u) / (stream.length - 1)) * 0.5;
      const edge = 3 * n1(x / 24, 226) + 1.4 * n1(x / 6, 94);
      const shelf = 0.23 + 0.12 * n1(x / 110, 781);
      columns.push({ cy, cos, half, edge, shelf });
      const extent = (half + 25) / cos;
      top = Math.min(top, Math.floor(cy - extent));
      bottom = Math.max(bottom, Math.ceil(cy + extent));
    }
    strip.width = width;
    strip.height = bottom - top + 1;
    const sg = strip.getContext('2d');
    const pixels = sg.createImageData(width, strip.height);
    for (let x = 0; x < width; x++) {
      const { cy, cos, half, edge, shelf } = columns[x];
      for (let y = 0; y < strip.height; y++) {
        const texel = ((y + top) & wrap) * texSize + ((left + x) & wrap);
        const noise = grain[texel];
        const distance = (top + y + 0.5 - cy) * cos;
        const shore = Math.abs(distance + edge) - half + noise * 1.5;
        if (shore >= 19) continue;
        const wet = smoothstep(2, 10, -shore);
        const depth = smoothstep(0, half * (distance > 0 ? 0.98 : 0.61),
          -shore - half * shelf);
        const bank = smoothstep(0, 17, shore);
        const texture = noise * lerp(28, 11, wet) + ripple[texel] * wet;
        const silt = (1 - depth) * wet;
        const i = (y * width + x) * 4;
        pixels.data[i]     = lerp(98 + 18 * bank, 47, wet) + 39 * silt + texture;
        pixels.data[i + 1] = lerp(89 + 25 * bank, 79, wet) + 25 * silt + texture;
        pixels.data[i + 2] = lerp(65 + 8 * bank, 77, wet) + 3 * silt + texture;
        pixels.data[i + 3] = Math.round(255 * (1 - smoothstep(1, 19, shore)));
      }
    }
    sg.putImageData(pixels, 0, 0);
    g.drawImage(strip, left, top);
  }
  strip.width = strip.height = 1;
}

function paintStream(g, stream, seed) {
  const wf = function (t) { return streamWidthAt(t, seed); };
  const productionAccents = getProductionArt('landscapeAccents');
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  paintChannelSurface(g, stream, wf);
  const water = getProductionArt('countryWater');
  const waterPattern = water ? g.createPattern(water, 'repeat') : null;
  if (waterPattern) {
    setPatternNativeScale(waterPattern, TERRAIN_SCALE);
    g.save();
    g.globalCompositeOperation = 'soft-light';
    g.globalAlpha = 0.36;
    strokeVarying(g, stream, t => wf(t) * 0.90, waterPattern, 0, 0);
    g.restore();
  }

  const walk = makeWalker(stream);
  for (const t of [0.08, 0.25, 0.42, 0.59, 0.76, 0.93]) paintStreamPool(g, walk, t, wf(t));

  // Ripple ticks catching light.
  // Five quantised alpha steps rather than a continuous random alpha: the
  // batcher keys on the style string, so a per-ripple alpha would produce
  // 1,500 single-element buckets and 1,500 stroke() calls.
  const rippleCols = [];
  for (let i = 0; i < 5; i++) rippleCols.push(rgba(T.WATER_SPEC, 0.16 + i * 0.065));
  const ripples = makeBatch();
  for (let i = 0; i < 1500; i++) {
    const t = Math.random();
    const q = walk(t);
    const w = wf(t) * 0.5;
    const ox = rnd(-w, w) * 0.85, oy = rnd(-w, w) * 0.5;
    batchSeg(ripples, pick(rippleCols), 0.8,
      q.x + ox, q.y + oy, q.x + ox + rnd(2, 6), q.y + oy + rnd(-0.6, 0.6));
  }
  flushBatch(g, ripples);

  // Alternating depositional bars and stony riffles break the uniform ribbon
  // into the pool-riffle sequence visible in natural gravel-bed channels.
  const incidents = [0.16, 0.33, 0.50, 0.67, 0.84];
  for (let i = 0; i < incidents.length; i++) {
    const t = incidents[i];
    paintGravelBar(g, walk, t - 0.025, wf(t), i % 2 ? -1 : 1);
    paintRiffle(g, walk, t + 0.026, wf(t) * 0.70);
  }

  // Bank failures, silt tongues and exposed roots interrupt the continuous
  // outline. Without these local overlaps even a meandering channel retains
  // the mechanically perfect edge of a canal.
  for (let i = 0; i < 190; i++) {
    const t = Math.random();
    const f = pathFrameAt(walk, t);
    const side = Math.random() < 0.5 ? -1 : 1;
    g.save();
    g.translate(f.x + f.nx * side * (wf(t) * 0.5 + rnd(-2, 6)),
      f.y + f.ny * side * (wf(t) * 0.5 + rnd(-2, 6)));
    g.rotate(f.angle);
    const patch = blobPoints(0, 0, rnd(3, 13), rnd(1.5, 4.5), 9, 0.40, rnd(-0.3, 0.3));
    const tone = Math.random();
    g.fillStyle = tone < 0.38 ? rgba(T.MUD, rnd(0.23, 0.43))
      : tone < 0.72 ? rgba(T.EARTH_DARK, rnd(0.16, 0.33))
        : rgba(T.TURF_SHADE, rnd(0.24, 0.43));
    smoothClosedPath(g, patch); g.fill();
    if (i % 4 === 0) {
      g.strokeStyle = rgba(T.TRUNK_DARK, 0.62); g.lineWidth = 0.75;
      for (let root = 0; root < 3; root++) {
        g.beginPath(); g.moveTo(rnd(-7, 7), side * rnd(-1, 2));
        g.lineTo(rnd(-10, 10), -side * rnd(3, 9)); g.stroke();
      }
    }
    g.restore();
  }

  // Reed fringe: detailed production clumps carry the silhouette, with fine
  // procedural blades filling the gaps between them.
  if (productionAccents) {
    for (let i = 0; i < 180; i++) {
      const t = Math.random();
      const f = pathFrameAt(walk, t);
      const side = Math.random() < 0.5 ? -1 : 1;
      // Reeds colonize the shallows in groups, with open gaps between beds.
      if (n1(t * 65, 986 + side) < -0.16) continue;
      const width = wf(t) * 0.5;
      for (let clump = 0; clump < 3; clump++) {
        const size = rnd(16, 32), across = side * (width + rnd(-5, 10)), along = rnd(-15, 15);
        const x = f.x + f.nx * across + f.dx * along, y = f.y + f.ny * across + f.dy * along;
        contactShadow(g, x, y, size * 0.31, size * 0.24, 0.60);
        drawCountryVegetation(g, productionAccents, 2, x, y, size, clump % 2 === 0);
      }
    }
  }
  const reeds = makeBatch();
  for (let i = 0; i < 1200; i++) {
    const t = Math.random();
    const q = walk(t);
    const w = wf(t) * 0.5;
    const s = Math.random() < 0.5 ? -1 : 1;
    const x = q.x + rnd(-4, 4);
    const y = q.y + s * (w + rnd(0, 9));
    const len = rnd(4, 10);
    const a = -Math.PI / 2 + rnd(-0.32, 0.32);
    batchSeg(reeds, Math.random() < 0.3 ? rgba(T.STRAW, 0.7) : rgba(T.TURF_DEEP, 0.85),
      0.9, x, y, x + Math.cos(a) * len, y + Math.sin(a) * len);
  }
  flushBatch(g, reeds);

  if (productionAccents) {
    for (let i = 0; i < 90; i++) {
      const t = Math.random();
      const q = walk(t);
      const w = wf(t) * 0.5;
      const side = Math.random() < 0.5 ? -1 : 1;
      const size = rnd(14, 25);
      drawCountryVegetation(
        g, productionAccents, 1,
        q.x + rnd(-5, 5), q.y + side * (w + rnd(1, 8)) + size * 0.30,
        size, ((i + side) & 1) === 0,
      );
    }
  }

  // Stones in the shallows.
  const st = makeDotBatch();
  for (let i = 0; i < 260; i++) {
    const t = Math.random();
    const q = walk(t);
    const w = wf(t) * 0.5;
    const x = q.x + rnd(-w, w), y = q.y + rnd(-w * 0.6, w * 0.6);
    const r = rnd(0.75, 2.1);
    batchDot(st, rgba(T.ROCK_DARK, 0.6), x + 0.6, y + 0.7, r);
    batchDot(st, rgba(T.ROCK, 0.7), x, y, r * 0.85);
    batchDot(st, rgba(T.ROCK_LIGHT, 0.6), x - r * 0.3, y - r * 0.35, r * 0.4);
  }
  flushDotBatch(g, st);

  g.restore();
}

function findFord(road, stream) {
  for (let i = 1; i < road.length; i++) {
    const a = road[i - 1], b = road[i];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    for (let j = 1; j < stream.length; j++) {
      const c = stream[j - 1], d = stream[j];
      if (Math.max(c[0], d[0]) < Math.min(a[0], b[0])
        || Math.min(c[0], d[0]) > Math.max(a[0], b[0])) continue;
      const sx = d[0] - c[0], sy = d[1] - c[1];
      const cross = dx * sy - dy * sx;
      if (Math.abs(cross) < 1e-8) continue;
      const px = c[0] - a[0], py = c[1] - a[1];
      const t = (px * sy - py * sx) / cross;
      const u = (px * dy - py * dx) / cross;
      if (t < 0 || t > 1 || u < 0 || u > 1) continue;
      return {
        x: a[0] + dx * t, y: a[1] + dy * t,
        angle: Math.atan2(dy, dx), streamT: (j - 1 + u) / (stream.length - 1),
        crossingSin: Math.abs(cross) / (Math.hypot(dx, dy) * Math.hypot(sx, sy)),
      };
    }
  }
  return null;
}

function paintBridge(g, ford, streamSeed) {
  if (!ford) return;
  g.save();
  g.translate(ford.x, ford.y);
  g.rotate(ford.angle);

  // Both abutments must sit above the bank, even at an oblique crossing.
  const bh = 58;
  const bw = (streamWidthAt(ford.streamT, streamSeed) + 40 + bh * Math.sqrt(Math.max(0, 1 - ford.crossingSin ** 2))) / ford.crossingSin;
  // Cast shadow on the water and banks.
  g.save();
  g.translate(SUN.shadow.x * 7, SUN.shadow.y * 7);
  g.fillStyle = 'rgba(' + SUN.shadowRGB + ',0.38)';
  g.fillRect(-bw / 2, -bh / 2, bw, bh);
  g.restore();

  // Sills support the deck below its lip. Plank grain follows each timber
  // across the span; wheel wear follows the road along it.
  g.fillStyle = '#494137';
  g.fillRect(-bw / 2, -bh / 2 + 3, bw, bh + 1.4);
  const timber = ['#81715b', '#827762', '#958673', '#746854', '#998a73'];
  for (let x = -bw / 2; x < bw / 2; ) {
    const w = Math.min(rnd(4.4, 7.5), bw / 2 - x);
    g.fillStyle = pick(timber);
    g.fillRect(x, -bh / 2, w, bh);
    g.fillStyle = 'rgba(48,39,30,0.50)';
    g.fillRect(x, -bh / 2, 0.65, bh);
    g.fillStyle = 'rgba(238,218,172,0.32)';
    g.fillRect(x + 0.8, -bh / 2, 0.65, bh);
    for (let grain = 0; grain < 8; grain++) {
      const gx = x + rnd(0.7, w), gy = rnd(-bh / 2, bh / 2 - 8);
      g.strokeStyle = grain % 3 ? 'rgba(48,39,29,0.24)' : 'rgba(244,224,192,0.33)';
      g.lineWidth = 0.5;
      g.beginPath(); g.moveTo(gx, gy);
      g.quadraticCurveTo(gx + rnd(-0.7, 0.7), gy + 5, gx, Math.min(bh / 2 - 1, gy + rnd(6, 17))); g.stroke();
    }
    for (const side of [-1, 1]) {
      g.fillStyle = '#49423a';
      g.fillRect(x + w * 0.5, side * (bh * 0.5 - 4), 0.9, 1.1);
    }
    x += w;
  }

  for (const side of [-1, 1]) {
    const y = side * bh * 0.24;
    const wear = g.createLinearGradient(0, y - 4, 0, y + 4);
    wear.addColorStop(0, 'rgba(211,198,168,0)');
    wear.addColorStop(0.50, 'rgba(211,198,168,0.35)');
    wear.addColorStop(1, 'rgba(211,198,168,0)');
    g.fillStyle = wear;
    g.fillRect(-bw / 2, y - 4, bw, 8);
  }

  // Coping stones at each bank and timber caps at the corners.
  for (const end of [-1, 1]) {
    const x = end < 0 ? -bw / 2 - 4 : bw / 2 - 3;
    g.fillStyle = '#5b5850';
    g.fillRect(x, -bh / 2 - 2, 7, bh + 4);
    for (let y = -bh / 2 - 1; y < bh / 2; ) {
      const len = Math.min(rnd(6, 11), bh / 2 - y + 1);
      g.fillStyle = pick(['#9c9887', '#ada58f', '#918c7a', '#b0a899']);
      g.fillRect(x + 0.8, y, 5.7, len - 0.8);
      g.fillStyle = 'rgba(241,226,195,0.52)';
      g.fillRect(x + 1, y, 4, 0.7);
      y += len;
    }
  }

  // The parapet shadow is cast across the floor, and the rail is lifted
  // clear of the posts' feet in screen space at every road angle.
  const upX = -Math.sin(ford.angle), upY = -Math.cos(ford.angle);
  for (const side of [-1, 1]) {
    const y = side * (bh * 0.5 - 1);
    const count = Math.ceil(bw / 24);
    g.strokeStyle = 'rgba(39,35,32,0.28)';
    g.lineWidth = 2.4;
    g.beginPath(); g.moveTo(-bw / 2 + 2, y + 3); g.lineTo(bw / 2 + 4, y + 3); g.stroke();
    for (let j = 0; j <= count; j++) {
      const x = lerp(-bw / 2 + 1.5, bw / 2 - 1.5, j / count);
      g.strokeStyle = '#4d4637'; g.lineWidth = 3.3;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + upX * 6, y + upY * 6); g.stroke();
      g.fillStyle = '#b0a08a';
      g.fillRect(x + upX * 6 - 1.4, y + upY * 6 - 1.3, 2.8, 2.2);
    }
    for (const rise of [2.5, 5.1]) {
      const railX = upX * rise, railY = y + upY * rise;
      g.strokeStyle = '#524b40'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(-bw / 2 + railX, railY); g.lineTo(bw / 2 + railX, railY); g.stroke();
      g.strokeStyle = '#b5a78e'; g.lineWidth = 0.72;
      g.beginPath(); g.moveTo(-bw / 2 + railX, railY - 0.6); g.lineTo(bw / 2 + railX, railY - 0.6); g.stroke();
    }
  }
  g.restore();
}

// ===========================================================================
//  L7 — STATIC GRASS / FLOCK at 1:1. This is the layer that survives the
//  2.4x zoom ceiling. Delivered as six pre-baked tileable 512x512 tuft
//  canvases stamped in a material-aware grid (6 tiles x 4 orientations = 24
//  distinct block appearances), plus individually placed hero tussocks and
//  ground litter coloured by the local material field.
// ===========================================================================

function makeTuftTile(size, ramp1, ramp2, density, seed) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const g = c.getContext('2d');
  g.lineCap = 'round';
  const shadows = makeBatch();
  const blades = makeBatch();
  const litTips = makeBatch();
  const roots = makeDotBatch();
  const margin = 13;
  for (let i = 0; i < density; i++) {
    const x = Math.random() * size, y = Math.random() * size;
    const patch = vnoiseTile(x / 64, y / 64, seed + 907, size / 64, size / 64);
    if (Math.random() > Math.min(1, 0.30 + patch * 0.95)) continue;
    const useA = Math.random() < 0.72;
    const pal = useA ? ramp1 : ramp2;
    // Weight toward the middle of the ramp so extremes stay as accents.
    const w = Math.random();
    const gi = w < 0.10 ? 0 : w < 0.30 ? 1 : w < 0.58 ? 2 : w < 0.80 ? 3 : w < 0.94 ? 4 : 5;
    // Wrap near-edge tufts so the tile is genuinely seamless (and stays
    // seamless under the flips used when stamping).
    const xs = (x < margin) ? [x, x + size] : (x > size - margin) ? [x, x - size] : [x];
    const ys = (y < margin) ? [y, y + size] : (y > size - margin) ? [y, y - size] : [y];
    for (const px of xs) {
      for (const py of ys) {
        const bladeCount = 2 + ((Math.random() * 3) | 0);
        const tallest = rnd(4.2, 7.8);
        batchSeg(shadows, 'rgba(' + SUN.shadowRGB + ',0.24)', 0.78,
          px + 0.4, py + 0.45,
          px + SUN.shadow.x * tallest * 0.72, py + SUN.shadow.y * tallest * 0.38);
        for (let blade = 0; blade < bladeCount; blade++) {
          const len = tallest * rnd(0.54, 1);
          const ang = (-100 + rnd(-34, 34) + Math.sin(seed + i * 0.17) * 4) * Math.PI / 180;
          const bx = px + rnd(-1.15, 1.15), by = py + rnd(-0.45, 0.45);
          const tx = bx + Math.cos(ang) * len, ty = by + Math.sin(ang) * len;
          const ci = clamp(gi + rndi(-1, 1), 0, 5);
          batchSeg(blades, pal[ci], blade === 0 ? 1.0 : 0.78, bx, by, tx, ty);
          if (blade === 0 && i % 3 === 0) {
            batchSeg(litTips, rgba(pal[Math.min(5, ci + 1)], 0.70), 0.55,
              lerp(bx, tx, 0.56), lerp(by, ty, 0.56), tx, ty);
          }
        }
        if (i % 2 === 0) batchDot(roots, rgba(T.TURF_DEEP, 0.38), px, py, 0.72);
      }
    }
  }
  flushBatch(g, shadows);
  flushBatch(g, blades);
  flushBatch(g, litTips);
  flushDotBatch(g, roots);
  return c;
}

function paintFlock(g) {
  const TILE = 512;
  const tiles = [
    makeTuftTile(TILE, TUFT_TURF, TUFT_TURF, 2500, 1),
    makeTuftTile(TILE, TUFT_TURF, TUFT_DRY, 2300, 2),
    makeTuftTile(TILE, TUFT_TURF, TUFT_STRAW, 2200, 3),
    makeTuftTile(TILE, TUFT_DRY, TUFT_TURF, 2150, 4),
    makeTuftTile(TILE, TUFT_DRY, TUFT_STRAW, 2050, 5),
    makeTuftTile(TILE, TUFT_STRAW, TUFT_DRY, 1950, 6),
  ];

  const cols = Math.ceil(WORLD.w / TILE);
  const rows = Math.ceil(WORLD.h / TILE);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = i * TILE, y = j * TILE;
      const field = sampleField(x + TILE * 0.5, y + TILE * 0.5);
      const first = field > 0.74 ? 4 : field > 0.58 ? 2 : 0;
      const t = tiles[first + (Math.random() < 0.5 ? 0 : 1)];
      const fx = Math.random() < 0.5 ? 1 : -1;
      const fy = Math.random() < 0.5 ? 1 : -1;
      g.save();
      // Settlement lawns retain the same depth cues at reduced contrast, so
      // footprints remain readable without reverting to smooth green carpet.
      g.globalAlpha = 0.40 - calmness(x + TILE * 0.5, y + TILE * 0.5) * 0.12;
      g.translate(x + (fx < 0 ? TILE : 0), y + (fy < 0 ? TILE : 0));
      g.scale(fx, fy);
      g.drawImage(t, 0, 0);
      g.restore();
    }
  }

  for (const t of tiles) { t.width = 1; t.height = 1; }
}

function paintHeroTufts(g, count) {
  const shadows = makeBatch();
  const blades = makeBatch();
  const highlights = makeBatch();
  const roots = makeDotBatch();
  const flowers = makeDotBatch();
  for (let i = 0; i < count; i++) {
    const x = Math.random() * WORLD.w;
    const y = Math.random() * WORLD.h;
    const n = sampleField(x, y);
    // Thin the accent layer over settlement ground so placement stays legible.
    if (Math.random() < calmness(x, y) * 0.45) continue;
    const pal = n > 0.80 ? TUFT_STRAW : n > 0.64 ? TUFT_DRY : TUFT_TURF;
    const w = Math.random();
    const gi = w < 0.08 ? 0 : w < 0.26 ? 1 : w < 0.54 ? 2 : w < 0.78 ? 3 : w < 0.93 ? 4 : 5;
    const tallest = rnd(5.0, 10.2);
    batchSeg(shadows, 'rgba(' + SUN.shadowRGB + ',0.28)', 0.9, x + 0.45, y + 0.55,
      x + SUN.shadow.x * tallest * 0.78, y + SUN.shadow.y * tallest * 0.42);
    const bladeCount = 2 + ((Math.random() * 4) | 0);
    for (let blade = 0; blade < bladeCount; blade++) {
      const len = tallest * rnd(0.48, 1);
      const ang = (-100 + rnd(-43, 43)) * Math.PI / 180;
      const bx = x + rnd(-1.4, 1.4), by = y + rnd(-0.5, 0.5);
      const tx = bx + Math.cos(ang) * len, ty = by + Math.sin(ang) * len;
      const ci = clamp(gi + rndi(-1, 1), 0, 5);
      batchSeg(blades, pal[ci], blade === 0 ? 1.15 : 0.82, bx, by, tx, ty);
      if (blade === 0 && i % 3 === 0) batchSeg(highlights,
        rgba(pal[Math.min(5, ci + 1)], 0.74), 0.6,
        lerp(bx, tx, 0.58), lerp(by, ty, 0.58), tx, ty);
    }
    if (i % 2 === 0) batchDot(roots, rgba(T.TURF_DEEP, 0.42), x, y, 0.78);
    if (Math.random() < 0.004) batchDot(flowers, pick(FLOWERS),
      x + rnd(-1, 1), y - tallest * rnd(0.72, 1), rnd(0.75, 1.35));
  }
  flushBatch(g, shadows);
  flushBatch(g, blades);
  flushBatch(g, highlights);
  flushDotBatch(g, roots);
  flushDotBatch(g, flowers);
}

function paintGroundLitter(g, count) {
  const shadows = makeBatch();
  const fragments = makeBatch();
  const pebbleShade = makeDotBatch();
  const pebbleBody = makeDotBatch();
  const pebbleLight = makeDotBatch();
  for (let i = 0; i < count; i++) {
    const x = Math.random() * WORLD.w, y = Math.random() * WORLD.h;
    if (Math.random() < calmness(x, y) * 0.58) continue;
    const field = sampleField(x, y);
    if (Math.random() < 0.72) {
      const len = rnd(1.4, field > 0.72 ? 4.2 : 3.0);
      const angle = rnd(-0.8, 0.8);
      batchSeg(shadows, 'rgba(' + SUN.shadowRGB + ',0.20)', 0.76,
        x + 0.55, y + 0.65, x + Math.cos(angle) * len + 0.55, y + Math.sin(angle) * len + 0.65);
      batchSeg(fragments, field > 0.72 ? pick(TUFT_STRAW) : pick(TUFT_DRY), 0.72,
        x, y, x + Math.cos(angle) * len, y + Math.sin(angle) * len);
    } else {
      const r = rnd(0.45, 1.35);
      batchDot(pebbleShade, rgba(T.ROCK_DARK, 0.44), x + 0.55, y + 0.62, r);
      batchDot(pebbleBody, rgba(Math.random() < 0.55 ? T.ROCK : T.EARTH_LIGHT, 0.62), x, y, r * 0.82);
      batchDot(pebbleLight, rgba(T.ROCK_LIGHT, 0.58), x - r * 0.24, y - r * 0.28, r * 0.28);
    }
  }
  flushBatch(g, shadows);
  flushBatch(g, fragments);
  flushDotBatch(g, pebbleShade);
  flushDotBatch(g, pebbleBody);
  flushDotBatch(g, pebbleLight);
}

// ===========================================================================
//  L9 — TREES, COPSES, BUSHES, ROCKS, SCRUB
//  drawTree keeps its (g, x, y, r) signature; a fifth optional options object
//  adds species / jitter / shadow control. All existing call sites work.
// ===========================================================================

// Foliage colour variants, built once and indexed per instance. Deriving four
// shiftHSL colours per tree would mean ~3,500 rgbToHsl/hslToHex round trips and
// as many unique colour strings across a 900-tree bake, for a variation the eye
// cannot distinguish from 16 pre-mixed sets.
let foliagePal = null;

function buildFoliagePalettes() {
  const mk = function (deepC, baseC, litC) {
    const out = [];
    for (let i = 0; i < 16; i++) {
      const h = rnd(-0.022, 0.022), sat = rnd(-0.04, 0.04), l = rnd(-0.05, 0.05);
      out.push({
        deep: shiftHSL(deepC, h, sat, l * 0.5),
        body: shiftHSL(baseC, h, sat, l),
        lit: shiftHSL(litC, h, sat, l),
        edge: shiftHSL(T.FOLIAGE_EDGE, h, sat, l),
      });
    }
    return out;
  };
  foliagePal = {
    broadleaf: mk(T.FOLIAGE_DEEP, T.FOLIAGE_BASE, T.FOLIAGE_LIT),
    conifer: mk(T.CONIFER_DEEP, T.CONIFER_BASE, T.CONIFER_LIT),
  };
}

// Actual trunk contact in each 512px atlas cell. Both billboard and cast
// silhouette pivot here, including mirrored variants.
const shadowMasks = new WeakMap();

function registerTreeArt(tree, image, variant) {
  const { species, r } = tree;
  const frame = species === 'conifer' ? 2 : species === 'poplar' ? 3 : variant & 1;
  tree.image = image;
  tree.sourceSize = COUNTRY_VEGETATION_CELL;
  tree.sourceX = frame * tree.sourceSize;
  tree.rootX = COUNTRY_TREE_ROOT_X[frame] / tree.sourceSize;
  tree.width = r * (species === 'poplar' ? 2.55 : species === 'conifer' ? 3.05 : 3.35);
  tree.foot = tree.width * (1 - COUNTRY_TREE_ROOT_Y / tree.sourceSize);
  tree.flip = (variant & 2) !== 0;
}

function treeShadowMask(tree) {
  let frames = shadowMasks.get(tree.image);
  if (!frames) shadowMasks.set(tree.image, frames = new Map());
  if (frames.has(tree.sourceX)) return frames.get(tree.sourceX);

  const mask = document.createElement('canvas');
  mask.width = mask.height = 160;
  const ctx = mask.getContext('2d');
  ctx.drawImage(tree.image, tree.sourceX, 0, tree.sourceSize, tree.sourceSize, 0, 0, mask.width, mask.height);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = 'rgb(' + SUN.shadowRGB + ')';
  ctx.fillRect(0, 0, mask.width, mask.height);
  frames.set(tree.sourceX, mask);
  return mask;
}

export function drawTreeShadow(g, tree) {
  const { x, y, width, foot } = tree;
  const cast = SUN.lenMul;
  const spread = tree.understory ? 0.85 : 0.78;
  g.save();
  g.translate(x, y);
  // Lateral branches project across the light, height projects along it.
  // The ground bake fixes this footprint in the world through every camera turn.
  g.transform(SUN.shadow.y * spread, -SUN.shadow.x * spread,
    -SUN.shadow.x * cast, -SUN.shadow.y * cast, 0, 0);
  if (tree.flip) g.scale(-1, 1);
  g.globalAlpha *= tree.understory ? 0.24 : 0.37;
  g.drawImage(treeShadowMask(tree), -width * (tree.rootX ?? 0.5), foot - width, width, width);
  g.restore();
  contactShadow(g, x, y, tree.r * (tree.understory ? 0.95 : 0.58), 0, 1.04);
}

function drawTree(g, x, y, r, opts) {
  const o = opts || {};
  if (!foliagePal) buildFoliagePalettes();
  const species = o.species || (Math.random() < 0.13 ? 'conifer' : Math.random() < 0.07 ? 'bare' : Math.random() < 0.10 ? 'poplar' : 'broadleaf');
  const variant = o.variant !== undefined ? (o.variant & 15) : ((Math.random() * 16) | 0);
  const shadow = o.shadow !== undefined ? o.shadow : true;
  const trunkH = r * (species === 'poplar' ? 1.05 : species === 'conifer' ? 0.5 : 0.72);

  const productionTrees = getProductionArt('countryTrees');
  if (productionTrees && species !== 'bare') {
    const tree = { x, y, r, species };
    registerTreeArt(tree, productionTrees, variant);
    if (shadow) drawTreeShadow(g, tree);
    drawTerrainTree(g, tree, 0);
    return;
  }
  if (shadow) contactShadow(g, x, y, r, trunkH, 1);

  // ---- trunk ---------------------------------------------------------------
  const tw = Math.max(1.6, r * (species === 'poplar' ? 0.11 : 0.17));
  const trunk = ramp(T.TRUNK);
  g.fillStyle = trunk.line;
  g.fillRect(x - tw / 2 - 0.6, y - trunkH - 0.6, tw + 1.2, trunkH + 1.2);
  g.fillStyle = trunk.base;
  g.fillRect(x - tw / 2, y - trunkH, tw, trunkH);
  g.fillStyle = T.TRUNK_LIT;
  g.fillRect(x - tw / 2, y - trunkH, Math.max(0.7, tw * 0.34), trunkH);
  g.fillStyle = trunk.shade;
  g.fillRect(x + tw / 2 - Math.max(0.6, tw * 0.26), y - trunkH, Math.max(0.6, tw * 0.26), trunkH);
  // Root flare.
  g.fillStyle = trunk.shade;
  g.beginPath();
  g.moveTo(x - tw * 1.5, y + 1);
  g.lineTo(x - tw * 0.5, y - trunkH * 0.28);
  g.lineTo(x + tw * 0.5, y - trunkH * 0.28);
  g.lineTo(x + tw * 1.5, y + 1);
  g.closePath();
  g.fill();

  if (species === 'bare') {
    // Exposed winter wood tapers continuously into fine twigs; flat strokes
    // of equal width at every fork looked like fencing beside the live trees.
    const branch = (sx, sy, angle, length, radius, depth) => {
      const bend = rnd(-0.24, 0.24), turn = angle + bend;
      const mx = sx + Math.cos(angle) * length * 0.47, my = sy + Math.sin(angle) * length * 0.47;
      const ex = mx + Math.cos(turn) * length * 0.53, ey = my + Math.sin(turn) * length * 0.53;
      const nx = -Math.sin(angle), ny = Math.cos(angle);
      const tip = radius * (depth ? 0.44 : 0.10);
      g.fillStyle = depth > 2 ? '#564a3e' : '#62574a';
      g.beginPath();
      g.moveTo(sx + nx * radius, sy + ny * radius);
      g.quadraticCurveTo(mx + nx * radius * 0.73, my + ny * radius * 0.73, ex + nx * tip, ey + ny * tip);
      g.lineTo(ex - nx * tip, ey - ny * tip);
      g.quadraticCurveTo(mx - nx * radius * 0.73, my - ny * radius * 0.73, sx - nx * radius, sy - ny * radius);
      g.closePath(); g.fill();
      if (depth > 1) {
        g.strokeStyle = 'rgba(202,185,156,0.55)'; g.lineWidth = radius * 0.32;
        g.beginPath(); g.moveTo(sx - nx * radius * 0.57, sy - ny * radius * 0.57);
        g.quadraticCurveTo(mx - nx * radius * 0.39, my - ny * radius * 0.39, ex, ey); g.stroke();
      }
      if (depth === 0) return;
      branch(ex, ey, turn + rnd(-0.24, 0.26), length * rnd(0.61, 0.78), radius * 0.57, depth - 1);
      branch(mx, my, turn + (Math.random() < 0.5 ? -1 : 1) * rnd(0.39, 0.83),
        length * rnd(0.45, 0.65), radius * 0.44, depth - 1);
    };
    for (let i = 0; i < 5; i++) {
      const angle = -Math.PI * 0.84 + i * Math.PI * 0.17 + rnd(-0.13, 0.13);
      branch(x, y - trunkH * rnd(0.68, 0.98), angle, r * rnd(0.62, 0.91), tw * 0.34, 4);
    }
    return;
  }

  const isConifer = species === 'conifer';
  const set = (isConifer ? foliagePal.conifer : foliagePal.broadleaf)[variant];
  const deep = set.deep, body = set.body, lit = set.lit, edge = set.edge;

  const cy = y - trunkH - r * (isConifer ? 0.55 : 0.42);
  const squashX = species === 'poplar' ? 0.55 : 1;
  const squashY = species === 'poplar' ? 1.45 : isConifer ? 1.22 : 1;

  // Lobe layout: an irregular cluster, densest at the core.
  const lobeN = rndi(7, 11);
  const lobes = [];
  for (let i = 0; i < lobeN; i++) {
    const a = (i / lobeN) * Math.PI * 2 + rnd(-0.4, 0.4);
    const d = (i === 0 ? 0 : rnd(0.18, 0.62)) * r;
    lobes.push({
      x: cx_(x, a, d, squashX),
      y: cy + Math.sin(a) * d * squashY - (isConifer ? d * 0.3 : 0),
      r: (i === 0 ? rnd(0.62, 0.78) : rnd(0.34, 0.58)) * r,
    });
  }

  // 1. Underside / core mass.
  g.fillStyle = deep;
  for (const L of lobes) {
    g.beginPath();
    g.ellipse(L.x + r * 0.06, L.y + r * 0.09, L.r * squashX, L.r * squashY, 0, 0, 6.2831853);
    g.fill();
  }
  // 2. Body.
  g.fillStyle = body;
  for (const L of lobes) {
    g.beginPath();
    g.ellipse(L.x, L.y, L.r * 0.94 * squashX, L.r * 0.94 * squashY, 0, 0, 6.2831853);
    g.fill();
  }
  // 3. Sun-facing lobes only.
  g.fillStyle = lit;
  for (const L of lobes) {
    const rel = (L.x - x) * SUN.x + (L.y - cy) * SUN.y;
    if (rel < -r * 0.05) continue;
    g.beginPath();
    g.ellipse(L.x + SUN.x * L.r * 0.30, L.y + SUN.y * L.r * 0.30,
      L.r * 0.60 * squashX, L.r * 0.60 * squashY, 0, 0, 6.2831853);
    g.fill();
  }
  // 4. Edge light, up-left boundary only, 1px.
  g.strokeStyle = edge;
  g.lineWidth = 1.1;
  for (const L of lobes) {
    const rel = (L.x - x) * SUN.x + (L.y - cy) * SUN.y;
    if (rel < r * 0.08) continue;
    g.beginPath();
    g.ellipse(L.x + SUN.x * 0.9, L.y + SUN.y * 0.9,
      L.r * 0.92 * squashX, L.r * 0.92 * squashY,
      0, Math.PI * 0.72, Math.PI * 1.72);
    g.stroke();
  }
  // 5. Leaf-clump speckle so the canopy is not a set of smooth discs.
  const spec = makeDotBatch();
  const specN = Math.round(r * 2.6);
  for (let i = 0; i < specN; i++) {
    const L = lobes[(Math.random() * lobes.length) | 0];
    const a = Math.random() * 6.2831853;
    const d = Math.sqrt(Math.random()) * L.r * 0.92;
    const px = L.x + Math.cos(a) * d * squashX;
    const py = L.y + Math.sin(a) * d * squashY;
    const rel = (px - x) * SUN.x + (py - cy) * SUN.y;
    const col = rel > r * 0.2 ? edge : rel > -r * 0.1 ? lit : deep;
    batchDot(spec, rgba(col, rel > r * 0.2 ? 0.5 : 0.42), px, py, rnd(0.7, 1.9));
  }
  flushDotBatch(g, spec);

  // 6. Underside ambient occlusion, multiplied so it darkens rather than veils.
  g.save();
  g.globalCompositeOperation = 'multiply';
  const ug = g.createRadialGradient(
    x - SUN.x * r * 0.4, cy - SUN.y * r * 0.4, r * 0.1,
    x, cy + r * 0.35, r * 1.25);
  ug.addColorStop(0, 'rgba(255,255,255,0)');
  ug.addColorStop(0.55, 'rgba(210,214,226,0.10)');
  ug.addColorStop(1, 'rgba(120,128,152,0.42)');
  g.fillStyle = ug;
  g.beginPath();
  g.ellipse(x, cy, r * 1.3 * squashX, r * 1.3 * squashY, 0, 0, 6.2831853);
  g.fill();
  g.restore();
}

function cx_(x, a, d, sx) { return x + Math.cos(a) * d * sx; }

function drawBush(g, x, y, r) {
  contactShadow(g, x, y, r * 0.9, r * 1.4, 1);
  if (!foliagePal) buildFoliagePalettes();
  const set = foliagePal.broadleaf[(Math.random() * 16) | 0];
  const deep = set.deep, body = set.body, lit = set.lit;
  const n = rndi(4, 7);
  const lobes = [];
  for (let i = 0; i < n; i++) {
    lobes.push({
      x: x + rnd(-r * 0.6, r * 0.6),
      y: y + rnd(-r * 0.85, -r * 0.05),
      r: rnd(0.42, 0.72) * r,
    });
  }
  g.fillStyle = deep;
  for (const L of lobes) { g.beginPath(); g.arc(L.x + 0.8, L.y + 1.1, L.r, 0, 6.2831853); g.fill(); }
  g.fillStyle = body;
  for (const L of lobes) { g.beginPath(); g.arc(L.x, L.y, L.r * 0.92, 0, 6.2831853); g.fill(); }
  g.fillStyle = lit;
  for (const L of lobes) {
    if ((L.x - x) * SUN.x + (L.y - y) * SUN.y < 0) continue;
    g.beginPath(); g.arc(L.x + SUN.x * L.r * 0.28, L.y + SUN.y * L.r * 0.28, L.r * 0.55, 0, 6.2831853); g.fill();
  }
  g.strokeStyle = rgba(T.FOLIAGE_EDGE, 0.8);
  g.lineWidth = 1;
  for (const L of lobes) {
    if ((L.x - x) * SUN.x + (L.y - y) * SUN.y < r * 0.1) continue;
    g.beginPath();
    g.arc(L.x + SUN.x, L.y + SUN.y, L.r * 0.9, Math.PI * 0.72, Math.PI * 1.72);
    g.stroke();
  }
  // Bare twigs poking out of the mass.
  g.strokeStyle = rgba(T.TRUNK, 0.75);
  g.lineWidth = 0.9;
  for (let i = 0; i < 4; i++) {
    const a = rnd(-2.6, -0.5);
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * r * rnd(0.8, 1.15), y + Math.sin(a) * r * rnd(0.8, 1.15));
    g.stroke();
  }
}

let rockPal = null;

function drawRock(g, x, y, r) {
  const productionAccents = getProductionArt('landscapeAccents');

  // Weathering apron and embedded foot. Loose rocks previously began with a
  // shadow and then floated as isolated stamps; disturbed soil and scree make
  // each formation emerge from the same ground plane as the buildings.
  g.fillStyle = rgba(mixHex(T.EARTH_DARK, T.ROCK, 0.28), 0.28);
  smoothClosedPath(g, blobPoints(x, y + r * 0.42, r * 1.75, r * 0.60, 10, 0.32, 0));
  g.fill();
  contactShadow(g, x, y + r * 0.15, r * 1.35, r * 1.45, 1);

  // The large production outcrop is excellent at hero scale, but shrinking a
  // whole multi-boulder cluster into a 10px loose stone created the soft,
  // random-looking pebble seen in the screenshot. Reserve it for landmarks;
  // smaller stones use explicit fractured planes below.
  if (productionAccents && r >= 8.5) {
    drawCountryVegetation(
      g, productionAccents, 0, x, y + r * 0.84,
      r * 5.15, ((x + y) | 0) % 2 === 0,
    );
    // The production outcrop carries the broad silhouette; these scale-aware
    // marks restore crisp mineral planes after it has been reduced to board
    // size. They follow the global sun instead of outlining the whole sprite.
    g.strokeStyle = rgba(T.ROCK_DARK, 0.74);
    g.lineWidth = Math.max(0.7, r * 0.075);
    for (let i = 0; i < 3; i++) {
      const sx = x + rnd(-r * 0.82, r * 0.54);
      const sy = y + rnd(-r * 0.62, r * 0.25);
      g.beginPath(); g.moveTo(sx, sy);
      g.lineTo(sx + rnd(-r * 0.22, r * 0.18), sy + rnd(r * 0.20, r * 0.48));
      g.stroke();
    }
    g.strokeStyle = rgba(T.ROCK_LIGHT, 0.76);
    g.lineWidth = Math.max(0.65, r * 0.065);
    g.beginPath();
    g.moveTo(x - r * 1.28, y - r * 0.28);
    g.lineTo(x - r * 0.42, y - r * 0.86);
    g.lineTo(x + r * 0.54, y - r * 0.68);
    g.stroke();
    for (let i = 0; i < 10; i++) {
      const a = rnd(0.12, Math.PI - 0.12);
      drawTerrainPebble(g, x + Math.cos(a) * rnd(r * 0.75, r * 1.70),
        y + r * 0.58 + Math.sin(a) * r * 0.24, rnd(0.8, 2.2), rnd(-0.7, 0.7), false);
    }
    return;
  }
  if (!rockPal) {
    rockPal = [];
    for (let i = 0; i < 12; i++) {
      rockPal.push(ramp(shiftHSL(T.ROCK, rnd(-0.03, 0.03), rnd(-0.02, 0.02), rnd(-0.06, 0.06))));
    }
  }
  const R = rockPal[(Math.random() * 12) | 0];
  const n = rndi(5, 8);
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rnd(-0.18, 0.18);
    const d = r * rnd(0.72, 1.12);
    pts.push([x + Math.cos(a) * d, y + Math.sin(a) * d * 0.72]);
  }
  // Lining first, as a dilated silhouette.
  g.fillStyle = R.line;
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1] + 1);
  for (let i = 1; i < n; i++) g.lineTo(pts[i][0], pts[i][1] + 1);
  g.closePath();
  g.fill();
  // A raised crown fans into individually lit fracture planes. Hard shared
  // seams provide much stronger depth than clipping one bright half and one
  // dark half across the entire silhouette.
  const peak = [x + SUN.x * r * 0.20, y + SUN.y * r * 0.16 - r * 0.12];
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const mx = (a[0] + b[0]) * 0.5, my = (a[1] + b[1]) * 0.5;
    const rel = (mx - x) * SUN.x + (my - y) * SUN.y;
    g.fillStyle = rel > r * 0.18 ? R.lit : rel < -r * 0.14 ? R.shade : R.base;
    g.beginPath(); g.moveTo(peak[0], peak[1]); g.lineTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.closePath(); g.fill();
    g.strokeStyle = rgba(R.line, 0.38); g.lineWidth = 0.45;
    g.beginPath(); g.moveTo(peak[0], peak[1]); g.lineTo(a[0], a[1]); g.stroke();
  }
  // Extreme edge highlight on the up-left boundary only.
  g.strokeStyle = R.edge;
  g.lineWidth = 0.9;
  g.beginPath();
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const rel = (p[0] - x) * SUN.x + (p[1] - y) * SUN.y;
    if (rel > 0) {
      if (i === 0) g.moveTo(p[0], p[1]); else g.lineTo(p[0], p[1]);
    } else {
      g.moveTo(p[0], p[1]);
    }
  }
  g.stroke();
  // Hairline fissures depart from the crown along different fracture planes.
  g.strokeStyle = rgba(R.line, 0.62); g.lineWidth = 0.55;
  for (let i = 0; i < 3; i++) {
    const target = pts[(i * 2 + rndi(0, n - 1)) % n];
    g.beginPath(); g.moveTo(peak[0] + rnd(-1, 1), peak[1] + rnd(-1, 1));
    g.lineTo(lerp(peak[0], target[0], rnd(0.35, 0.60)), lerp(peak[1], target[1], rnd(0.35, 0.60)));
    g.lineTo(target[0], target[1]); g.stroke();
  }

  // Lichen appears in several natural mineral hues instead of one green dot
  // stamp, concentrating on the sunward upper faces.
  if (Math.random() < 0.82) {
    const dots = makeDotBatch();
    const lichen = [T.SCRUB_COOL, '#8A7E42', '#9B7441', '#6E7546'];
    for (let i = 0; i < 10; i++) {
      batchDot(dots, rgba(pick(lichen), rnd(0.34, 0.62)),
        x + rnd(-r * 0.65, r * 0.35), y + rnd(-r * 0.50, r * 0.12), rnd(0.45, 1.45));
    }
    flushDotBatch(g, dots);
  }

  for (let i = 0; i < 4; i++) {
    drawTerrainPebble(g, x + rnd(-r * 1.25, r * 1.25), y + rnd(r * 0.42, r * 0.76),
      rnd(0.6, 1.5), rnd(-0.8, 0.8), false);
  }
}

function drawScrub(g, x, y, r) {
  const b = makeBatch();
  const n = Math.round(r * 2.4);
  for (let i = 0; i < n; i++) {
    const a = Math.random() * 6.2831853;
    const d = Math.sqrt(Math.random()) * r;
    const px = x + Math.cos(a) * d, py = y + Math.sin(a) * d * 0.6;
    const ang = (-95 + rnd(-40, 40)) * Math.PI / 180;
    const L = rnd(3, 8);
    batchSeg(b, Math.random() < 0.4 ? T.SCRUB_COOL : T.FOLIAGE_BASE, 1,
      px, py, px + Math.cos(ang) * L, py + Math.sin(ang) * L);
  }
  flushBatch(g, b);
}

// Upright scenery shares the actor queue. Reuse the existing 512px art
// directly. Only bare trees and the no-art fallback need a small stamp cache.
function prepareTerrainTrees(trees) {
  const art = getProductionArt('countryTrees');
  const procedural = new Map();
  for (const tree of trees) {
    const { species, r } = tree;
    const variant = rndi(0, 7);
    tree.flip = (variant & 2) !== 0;
    if (art && species !== 'bare') {
      registerTreeArt(tree, art, variant);
    } else {
      const key = species + (variant & 3);
      let stamp = procedural.get(key);
      if (!stamp) {
        stamp = document.createElement('canvas');
        stamp.width = stamp.height = 512;
        drawTree(stamp.getContext('2d'), 256, 488, 120, { species, variant, shadow: false });
        procedural.set(key, stamp);
      }
      tree.image = stamp;
      tree.sourceSize = stamp.width; tree.sourceX = 0;
      tree.width = r * stamp.width / 120;
      tree.foot = r * (stamp.height - 488) / 120;
    }
    // The furthest corner of the sprite, allowing any camera angle and a
    // trunk outside the viewport whose crown still overhangs the screen.
    tree.reach = sceneryReach(tree);
  }
}

function sceneryReach(tree) {
  const rootX = tree.rootX ?? 0.5;
  return Math.hypot(tree.width * Math.max(rootX, 1 - rootX), tree.width - tree.foot);
}

function createTerrainTreeIndex(trees) {
  const size = 384, cols = Math.ceil(WORLD.w / size), rows = Math.ceil(WORLD.h / size);
  const cells = Array.from({ length: cols * rows }, () => []);
  let margin = 0;
  for (const tree of trees) {
    cells[Math.floor(tree.y / size) * cols + Math.floor(tree.x / size)].push(tree);
    margin = Math.max(margin, tree.reach);
  }
  return function visit(bounds, callback) {
    const x0 = Math.max(0, Math.floor((bounds.left - margin) / size));
    const x1 = Math.min(cols - 1, Math.floor((bounds.right + margin) / size));
    const y0 = Math.max(0, Math.floor((bounds.top - margin) / size));
    const y1 = Math.min(rows - 1, Math.floor((bounds.bottom + margin) / size));
    for (let row = y0; row <= y1; row++) {
      for (let col = x0; col <= x1; col++) {
        for (const tree of cells[row * cols + col]) {
          if (tree.x + tree.reach >= bounds.left && tree.x - tree.reach <= bounds.right
            && tree.y + tree.reach >= bounds.top && tree.y - tree.reach <= bounds.bottom) callback(tree);
        }
      }
    }
  };
}

function visitVisibleTerrainTrees(bounds, callback) {
  visibleTreeIndex?.(bounds, tree => { if (!clearedTrees.has(tree) && !wallClearedTrees.has(tree)) callback(tree); });
}

function drawTerrainTree(g, tree, rotation, marked = false) {
  g.save();
  g.translate(tree.x, tree.y);
  if (rotation) g.rotate(-rotation);
  if (tree.flip) g.scale(-1, 1);
  g.drawImage(marked ? redTreeArt(tree.image) : tree.image, tree.sourceX, 0, tree.sourceSize, tree.sourceSize,
    -tree.width * (tree.rootX ?? 0.5), tree.foot - tree.width, tree.width, tree.width);
  g.restore();
}

// ---- placement -------------------------------------------------------------

function withinCultivatedField(x, y, parcels) {
  for (const p of parcels) {
    const dx = x - p.cx, dy = y - p.cy;
    if (Math.abs(dx) > p.rx + p.ry || Math.abs(dy) > p.rx + p.ry) continue;
    const cos = Math.cos(p.ang), sin = Math.sin(p.ang);
    if (Math.abs(dx * cos + dy * sin) < p.rx * 0.93
      && Math.abs(dy * cos - dx * sin) < p.ry * 0.91) return true;
  }
  return false;
}

// A patch of exposed humus and broken leaf litter fades out into the grass.
// Stamp variants are generated independently of the map's layout seed.
function woodlandFloor(variant) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 128;
  const ctx = tile.getContext('2d');
  for (let lobe = 0; lobe < 6; lobe++) {
    const x = 64 + (ihash(variant, lobe, 10) - 0.5) * 45;
    const y = 64 + (ihash(variant, lobe, 11) - 0.5) * 40;
    const size = 24 + ihash(variant, lobe, 12) * 16;
    const tint = ctx.createRadialGradient(x, y, 2, x, y, size);
    tint.addColorStop(0, 'rgba(61,49,33,0.26)');
    tint.addColorStop(1, 'rgba(84,67,39,0)');
    ctx.fillStyle = tint;
    ctx.fillRect(x - size, y - size, size * 2, size * 2);
  }
  const leaves = ['#655b40', '#938361', '#aea275', '#544d37'];
  for (let i = 0; i < 105; i++) {
    const a = ihash(variant, i, 13) * Math.PI * 2;
    const d = Math.sqrt(ihash(variant, i, 14)) * 52;
    const x = 64 + Math.cos(a) * d, y = 64 + Math.sin(a) * d;
    ctx.globalAlpha = 0.5 * (1 - d / 66);
    ctx.fillStyle = leaves[i % leaves.length];
    ctx.beginPath();
    ctx.ellipse(x, y, 0.8 + ihash(variant, i, 15) * 1.45, 0.7, a, 0, Math.PI * 2);
    ctx.fill();
  }
  return tile;
}

function placeWoods(g, road, stream, parcels) {
  const trees = [];
  const forbid = function (x, y) {
    if (x < 10 || x > WORLD.w - 10 || y < 10 || y > WORLD.h - 10) return true;
    if (calmness(x, y) > 0.30) return true;
    if (withinCultivatedField(x, y, parcels)) return true;
    if (distToPolyline(road, x, y) < 60) return true;
    if (distToPolyline(stream, x, y) < 34) return true;
    return false;
  };

  const push = function (x, y, r, species) {
    if (forbid(x, y)) return;
    trees.push({ x: x, y: y, r: r, species: species });
  };

  // -- North and south treelines: dense, overlapping, irregular outer edge,
  //    darker interior, scrub at the margin. --------------------------------
  for (const edge of [0, 1]) {
    const baseY = edge === 0 ? 0 : WORLD.h;
    const dirY = edge === 0 ? 1 : -1;
    for (let x = -60; x < WORLD.w + 60; x += rnd(30, 62)) {
      // Depth of the belt wanders so the wood's edge is not a ruled line.
      const depth = 130 + n1(x * 0.0016, edge === 0 ? 31 : 61) * 82 + rnd(-24, 24);
      const rows = clamp(Math.round(depth / 48), 1, 4);
      for (let k = 0; k < rows; k++) {
        const y = baseY + dirY * (rnd(8, depth));
        const inner = k / rows;
        const r = rnd(26, 54) * (1 - inner * 0.22);
        const sp = Math.random() < 0.22 ? 'conifer' : Math.random() < 0.06 ? 'bare' : 'broadleaf';
        push(x + rnd(-24, 24), y, r, sp);
      }
    }
  }

  // -- A diagonal wood in the NE quadrant, the map's biggest landmark. ------
  {
    const ax = WORLD.w * 0.66, ay = WORLD.h * 0.10;
    const bx = WORLD.w * 0.90, by = WORLD.h * 0.40;
    for (let i = 0; i < 240; i++) {
      const t = Math.random();
      const jx = rnd(-150, 150), jy = rnd(-120, 120);
      const x = ax + (bx - ax) * t + jx;
      const y = ay + (by - ay) * t + jy;
      const edgeFade = 1 - Math.min(1, (Math.abs(jx) / 150 + Math.abs(jy) / 120) * 0.5);
      if (Math.random() > 0.35 + edgeFade * 0.6) continue;
      push(x, y, rnd(28, 58), Math.random() < 0.3 ? 'conifer' : 'broadleaf');
    }
  }

  // -- Scattered copses, avoiding the settlement footprints. ----------------
  for (let c = 0; c < 22; c++) {
    const cx = rnd(320, WORLD.w - 320);
    const cy = rnd(240, WORLD.h - 240);
    if (calmness(cx, cy) > 0.25) continue;
    const n = rndi(4, 12);
    const spread = rnd(50, 130);
    for (let i = 0; i < n; i++) {
      push(cx + rnd(-spread, spread), cy + rnd(-spread * 0.7, spread * 0.7),
        rnd(24, 46), Math.random() < 0.18 ? 'conifer' : 'broadleaf');
    }
  }

  // -- Isolated specimens as navigational landmarks. ------------------------
  for (let i = 0; i < 34; i++) {
    push(rnd(200, WORLD.w - 200), rnd(180, WORLD.h - 180),
      rnd(34, 62), Math.random() < 0.18 ? 'poplar' : Math.random() < 0.12 ? 'bare' : 'broadleaf');
  }

  prepareTerrainTrees(trees);
  const floor = Array.from({ length: 8 }, (_, i) => woodlandFloor(i));
  for (const tree of trees) {
    const size = tree.r * 3.8;
    const variant = Math.floor(ihash(tree.x, tree.y, 24) * floor.length);
    g.drawImage(floor[variant], tree.x - size * 0.5, tree.y - size * 0.38, size, size * 0.76);
  }
  return trees;
}

function placeUndergrowth(g, road, stream, trees, parcels, pathObjects) {
  const shrubs = [];
  const items = [];
  const productionVegetation = countryShrubArt();
  const productionAccents = getProductionArt('landscapeAccents');
  const ok = function (x, y) {
    return !(x < 12 || x > WORLD.w - 12 || y < 12 || y > WORLD.h - 12
      || calmness(x, y) > 0.5 || distToPolyline(road, x, y) < 38
      || distToPolyline(stream, x, y) < 48);
  };

  // Scrub crowding the margin of every wood.
  for (const t of trees) {
    if (Math.random() < 0.4) {
      const x = t.x + rnd(-t.r, t.r), y = t.y + rnd(2, t.r * 0.8);
      if (ok(x, y)) items.push({ k: 'scrub', x: x, y: y, r: rnd(8, 20) });
    }
  }
  // Free-standing bushes.
  for (let i = 0; i < 340; i++) {
    const x = rnd(40, WORLD.w - 40), y = rnd(40, WORLD.h - 40);
    if (!ok(x, y)) continue;
    items.push({ k: 'bush', x: x, y: y, r: rnd(7, 17) });
  }
  // Rocks and outcrops, clustered so they read as geology not confetti.
  for (let c = 0; c < 42; c++) {
    const cx = rnd(120, WORLD.w - 120), cy = rnd(120, WORLD.h - 120);
    if (!ok(cx, cy)) continue;
    const n = rndi(2, 7);
    for (let i = 0; i < n; i++) {
      const x = cx + rnd(-46, 46), y = cy + rnd(-28, 28);
      if (!ok(x, y)) continue;
      items.push({ k: 'rock', x: x, y: y, r: rnd(3.5, 13) });
    }
  }
  // Loose stones near the stream and along field edges.
  for (let i = 0; i < 260; i++) {
    const t = Math.random();
    const q = stream[(t * (stream.length - 1)) | 0];
    const x = q[0] + rnd(-70, 70), y = q[1] + rnd(-52, 52);
    if (!ok(x, y)) continue;
    items.push({ k: 'rock', x: x, y: y, r: rnd(2.5, 7) });
  }
  // Fallen timber gives woodland floors the same physical history and surface
  // detail as the mature canopies instead of leaving them as clean green mats.
  if (productionAccents && trees.length) {
    for (let i = 0; i < 54; i++) {
      const tree = trees[(Math.random() * trees.length) | 0];
      const x = tree.x + rnd(-tree.r * 1.5, tree.r * 1.5);
      const y = tree.y + rnd(tree.r * 0.3, tree.r * 1.4);
      if (ok(x, y)) items.push({ k: 'deadwood', x: x, y: y, r: rnd(19, 31) });
    }
  }

  items.sort(function (a, b) { return a.y - b.y; });
  for (const it of items) {
    if (it.k === 'rock' || it.k === 'deadwood') {
      pathObjects.push({ x: it.x, y: it.y, reach: it.r * (it.k === 'deadwood' ? 1.4 : 1) });
    }
    if (it.k === 'deadwood' && productionAccents) {
      contactShadow(g, it.x, it.y, it.r * 1.45, it.r * 0.55, 0.72);
      drawCountryVegetation(
        g, productionAccents, 3, it.x, it.y + it.r * 0.35,
        it.r * 2.8, ((it.x * 5 + it.y) | 0) % 2 === 0,
      );
    } else if ((it.k === 'bush' || it.k === 'scrub') && productionVegetation) {
      if (withinCultivatedField(it.x, it.y, parcels)) continue;
      const bush = it.k === 'bush';
      const frame = bush ? 2 : 1;
      const width = it.r * (bush ? 3.2 : 3.55);
      const shrub = {
        ...it, understory: true, image: productionVegetation,
        sourceSize: COUNTRY_VEGETATION_CELL, sourceX: frame * COUNTRY_VEGETATION_CELL,
        width, foot: width * (1 - (bush ? 397 : 390) / COUNTRY_VEGETATION_CELL),
        flip: ((it.x * 3 + it.y) | 0) % 2 === 0,
      };
      if (it.r >= (bush ? 12 : 15)) {
        shrub.reach = sceneryReach(shrub);
        shrubs.push(shrub);
      } else {
        // Prostrate scrub follows the ground even as the view turns.
        g.save();
        g.translate(it.x, it.y);
        g.scale(shrub.flip ? -1 : 1, 0.42);
        g.drawImage(shrub.image, shrub.sourceX, 0, shrub.sourceSize, shrub.sourceSize,
          -width / 2, shrub.foot - width, width, width);
        g.restore();
      }
    } else if (it.k === 'bush') drawBush(g, it.x, it.y, it.r);
    else if (it.k === 'rock') drawRock(g, it.x, it.y, it.r);
    else drawScrub(g, it.x, it.y, it.r);
  }
  return shrubs;
}

// ===========================================================================
//  L8A — BOARD AO: large-scale tonal variation with no analytic edges.
//  Light the low-frequency height field from the same sun as the foliage.
// ===========================================================================

function paintBoardAO(g, fw, fh, seed) {
  const relief = document.createElement('canvas');
  relief.width = fw; relief.height = fh;
  const rg = relief.getContext('2d');
  const img = rg.createImageData(fw, fh);
  const heights = new Float32Array(fw * fh);
  for (let y = 0; y < fh; y++) {
    for (let x = 0; x < fw; x++) {
      heights[y * fw + x] = fbm(x * WORLD.w / fw, y * WORLD.h / fh, seed, 3, 1150, 0.48);
    }
  }
  for (let y = 0; y < fh; y++) {
    for (let x = 0; x < fw; x++) {
      const i = y * fw + x;
      const dx = heights[y * fw + Math.min(fw - 1, x + 1)] - heights[y * fw + Math.max(0, x - 1)];
      const dy = heights[Math.min(fh - 1, y + 1) * fw + x] - heights[Math.max(0, y - 1) * fw + x];
      // Directional grazing light describes a hillside even when its meadow
      // and the next hillside are the same material. The valley side takes sky fill.
      const sun = clamp((dx * -SUN.x + dy * -SUN.y) * 7 + (heights[i] - 0.5) * 0.58, -1, 1);
      const lit = sun > 0;
      img.data[i * 4] = lit ? 251 : 53;
      img.data[i * 4 + 1] = lit ? 221 : 69;
      img.data[i * 4 + 2] = lit ? 168 : 82;
      img.data[i * 4 + 3] = Math.round(Math.abs(sun) * 132);
    }
  }
  rg.putImageData(img, 0, 0);
  g.save();
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'low';
  g.globalCompositeOperation = 'soft-light';
  g.drawImage(relief, 0, 0, WORLD.w, WORLD.h);
  g.restore();
  relief.width = relief.height = 1;
}

// ===========================================================================
//  L10 — TABLE-EDGE FALLOFF. The board falls away from the spotlight, which
//  turns the "canvas ran out" boundary into a diorama edge.
// ===========================================================================

function paintEdgeFalloff(g) {
  const D = 240;
  const STRENGTH = 0.82;   // blend toward BOARD_EDGE at the very border

  // ONE analytic mask, not four overlapping gradient rects.
  //
  // Four separate 'multiply' fills overlap in the corners, so each corner is
  // multiplied TWICE: the border factor of 35/255 = 0.137 becomes 0.019, i.e.
  // effectively black over a 240x240 block in all four corners. It also makes
  // the single-edge falloff about twice as strong as the art bible's 0.85
  // alpha specifies. Both matter here because the north and south treelines
  // are deliberately placed inside the top and bottom 250 world px — the
  // overlapping version crushes the entire treeline, which is one of the
  // board's headline features, into an unreadable black band.
  //
  // Computing k = min(distance to each edge) once and blitting a single
  // upscaled mask gives a falloff that is uniform along every edge and
  // correctly (not quadratically) deepened in the corners.
  const MW = 260, MH = 160;                      // 20 world px per mask texel,
                                                 // so the 240px ramp spans 12
                                                 // texels and cannot band
  const m = document.createElement('canvas');
  m.width = MW; m.height = MH;
  const mg = m.getContext('2d', { willReadFrequently: true });
  const img = mg.createImageData(MW, MH);
  const d = img.data;
  const e = toRGB(T.BOARD_EDGE);
  const sxw = WORLD.w / MW, syw = WORLD.h / MH;

  for (let j = 0, p = 0; j < MH; j++) {
    const wy = (j + 0.5) * syw;
    for (let i = 0; i < MW; i++, p += 4) {
      const wx = (i + 0.5) * sxw;
      const dist = Math.min(wx, WORLD.w - wx, wy, WORLD.h - wy);
      // 0 at the border, 1 once we are D world px in. smoothstep so the ramp
      // has no visible start/stop line.
      const k = smoothstep(0, D, dist);
      const t = (1 - k) * STRENGTH;              // how far toward BOARD_EDGE
      d[p] = lerp(255, e[0], t);
      d[p + 1] = lerp(255, e[1], t);
      d[p + 2] = lerp(255, e[2], t);
      d[p + 3] = 255;
    }
  }
  mg.putImageData(img, 0, 0);

  g.save();
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.globalCompositeOperation = 'multiply';
  g.drawImage(m, 0, 0, WORLD.w, WORLD.h);
  g.restore();

  m.width = 1; m.height = 1;
}

// ===========================================================================
//  L8B — 1:1 TACTILE GRAIN. This is what makes the ground feel like flocked
//  board rather than painted paper at the 2.4x zoom ceiling. Two instances at
//  different scales/rotations so the 256px repeat never reads.
// ===========================================================================

function makeGrainTile(size, seed, contrast) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const g = c.getContext('2d', { willReadFrequently: true });
  const img = g.createImageData(size, size);
  const d = img.data;
  // Both octaves use lattice-wrapped noise so the tile is EXACTLY seamless.
  // This matters more than it looks: the tile is repeated across the whole
  // 6600x4200 board under an 'overlay' blend, so any discontinuity at the
  // wrap reads as a regular grid over the entire diorama — precisely the
  // "generated" tell L11 exists to remove.
  // Frequencies are chosen so size * f is a whole number of lattice cells:
  // 256 * 0.5 = 128 and 256 * 0.125 = 32.
  const FA = 0.5, PA = Math.round(size * FA);
  const FB = 0.125, PB = Math.round(size * FB);
  for (let j = 0, p = 0; j < size; j++) {
    for (let i = 0; i < size; i++, p += 4) {
      const va = vnoiseTile(i * FA, j * FA, seed, PA, PA);
      const vb = vnoiseTile(i * FB, j * FB, seed + 71, PB, PB);
      let v = 0.5 + (va - 0.5) * 0.75 + (vb - 0.5) * 0.45;
      v = 0.5 + (v - 0.5) * contrast;
      const k = clamp(v, 0, 1) * 255;
      d[p] = k; d[p + 1] = k; d[p + 2] = k; d[p + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

function paintGrain(g, scale) {
  const tile = makeGrainTile(256, 9091, 1.0);
  const p1 = g.createPattern(tile, 'repeat');
  const p2 = g.createPattern(tile, 'repeat');
  // The canvas is under a scale(S) transform; undo it so the grain lands at
  // exactly one texel per pattern pixel.
  const inv = 1 / scale;
  try {
    p1.setTransform(new DOMMatrix().scaleSelf(inv, inv));
    p2.setTransform(new DOMMatrix().scaleSelf(inv * 2.7, inv * 2.7).rotateSelf(37));
  } catch (e) { /* pattern transforms unsupported: fall back to 1:1 repeat */ }

  g.save();
  g.globalCompositeOperation = 'overlay';
  g.globalAlpha = 0.10;
  g.fillStyle = p1;
  g.fillRect(0, 0, WORLD.w, WORLD.h);
  g.globalCompositeOperation = 'soft-light';
  g.globalAlpha = 0.06;
  g.fillStyle = p2;
  g.fillRect(0, 0, WORLD.w, WORLD.h);
  g.restore();

  tile.width = 1; tile.height = 1;
}

// ===========================================================================
//  BUILD
// ===========================================================================

function buildTerrain() {
  const S = TERRAIN_SCALE;
  const bigW = Math.round(WORLD.w * S);
  const bigH = Math.round(WORLD.h * S);

  const big = document.createElement('canvas');
  big.width = bigW;
  big.height = bigH;
  const g = big.getContext('2d', { alpha: false });
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.lineCap = 'round';
  g.lineJoin = 'round';
  // From here on, every painter works in WORLD coordinates.
  g.setTransform(S, 0, 0, S, 0, 0);

  const seed = (Math.random() * 100000) | 0;

  // ---- L0  PRIMED BOARD ---------------------------------------------------
  g.fillStyle = T.PRIME;
  g.fillRect(0, 0, WORLD.w, WORLD.h);

  // ---- L1  MATERIAL FIELD -------------------------------------------------
  terrainFieldStep = 4;
  terrainFieldW = Math.round(WORLD.w / terrainFieldStep);
  terrainFieldH = Math.round(WORLD.h / terrainFieldStep);
  terrainField = buildMaterialField(terrainFieldW, terrainFieldH, seed);
  paintMaterialField(g, terrainFieldW, terrainFieldH);
  paintMeadowTexture(g, S);
  paintGrassRelief(g, S);

  // ---- geometry that later layers need ------------------------------------
  const stream = buildStream();
  const road = buildRoadPath(stream);
  const parcels = generateParcels(road, stream);

  // ---- MEADOW FLOCK, TUFTS AND LITTER -------------------------------------------
  paintFlock(g);
  paintHeroTufts(g, 15000);
  paintGroundLitter(g, 8200);

  // ---- L2  PLOUGHED / CROPPED / FALLOW PARCELS ----------------------------
  for (const p of parcels) paintParcel(g, p);

  // ---- L3  DIRT AND MUD PATCHES -------------------------------------------
  paintDirtPatches(g, 130);

  // ---- L4  HEDGEROWS AND FIELD BOUNDARIES (under the road) ----------------
  const hedges = paintHedges(g, parcels, road, stream);

  // ---- L5  THE ROAD -------------------------------------------------------
  paintRoad(g, road, seed);

  // ---- L6  STREAM, FORD, BRIDGE -------------------------------------------
  paintStream(g, stream, seed + 5);
  const ford = findFord(road, stream);
  paintPuddles(g, road, seed, ford);
  paintBridge(g, ford, seed + 5);

  // ---- L8  GROUND LIGHTING AND TACTILE GRAIN ------------------------------
  // These passes belong to the ground plane. Keeping them before upright
  // scenery prevents terrain grain and broad AO from muddying tree canopies,
  // rock facets and the production landscape accents.
  paintBoardAO(g, 260, 160, seed + 17);
  paintGrain(g, S);

  // ---- L9  TREES, BUSHES, ROCKS, SCRUB ------------------------------------
  const trees = placeWoods(g, road, stream, parcels);
  const pathObjects = [];
  const shrubs = placeUndergrowth(g, road, stream, trees, parcels, pathObjects);
  const scenery = trees.concat(shrubs);
  wallClearedTrees.clear();
  processedCount = 0;
  visibleTreeIndex = createTerrainTreeIndex(scenery);
  for (const prop of scenery) pathObjects.push({ x: prop.x, y: prop.y, reach: prop.r, tree: prop });
  pathSceneryIndex = createTerrainTreeIndex(pathObjects);

  // ---- L10 TABLE-EDGE FALLOFF ---------------------------------------------
  paintEdgeFalloff(g);

  terrainFeatures = {
    road: road, stream: stream, parcels: parcels,
    hedges: hedges, trees: trees, ford: ford,
  };

  // ---- retain a small composite as `terrainCanvas` -------------------------
  // Feeds the minimap bake in startBattle() and is a safe whole-world blit.
  // Built BEFORE the tiles are allocated so the halving chain does not stack
  // on top of the big+tiles peak.
  terrainCanvas = document.createElement('canvas');
  terrainCanvas.width = Math.round(WORLD.w * 0.25);
  terrainCanvas.height = Math.round(WORLD.h * 0.25);
  const tg = terrainCanvas.getContext('2d', { alpha: false });
  tg.imageSmoothingEnabled = true;
  tg.imageSmoothingQuality = 'high';
  // Iterative halving is the correct box filter; a one-shot downscale is not.
  let src = big, sw = bigW, sh = bigH;
  while (sw > terrainCanvas.width * 2) {
    const half = document.createElement('canvas');
    half.width = Math.max(1, sw >> 1);
    half.height = Math.max(1, sh >> 1);
    const hg = half.getContext('2d', { alpha: false });
    hg.imageSmoothingEnabled = true;
    hg.imageSmoothingQuality = 'high';
    hg.drawImage(src, 0, 0, half.width, half.height);
    if (src !== big) { src.width = 1; src.height = 1; }
    src = half; sw = half.width; sh = half.height;
  }
  tg.drawImage(src, 0, 0, terrainCanvas.width, terrainCanvas.height);
  if (src !== big) { src.width = 1; src.height = 1; }

  // ---- slice into frustum-cullable tiles ----------------------------------
  sliceTerrain(big, bigW, bigH, S);

  // Release the 66 MB scratch immediately, before startBattle() allocates
  // decalCanvas and the two sprite atlases.
  big.width = 1;
  big.height = 1;
}

function sliceTerrain(big, bigW, bigH, S) {
  terrainCols = Math.ceil(WORLD.w / TILE_W);
  terrainRows = Math.ceil(WORLD.h / TILE_H);
  terrainTiles = [];

  // Tile boundaries are derived by ROUNDING CUMULATIVE WORLD COORDINATES, not
  // by multiplying a pre-rounded tile size by the column index. With
  // TERRAIN_SCALE = 1.5, round(660 * 1.5) = 990, and 10 * 990 = 9900 device
  // px against a bigW of round(6600 * 1.5) = 9900, but fractional future
  // scales would otherwise clamp the last column's
  // source rect gets clamped short while its declared world width does not,
  // leaving an ~8 world px strip of raw BOARD_EDGE fill INSIDE the right and
  // bottom map edges. Deriving each boundary independently makes the columns
  // partition bigW exactly at any scale.
  const colPx = [];
  for (let i = 0; i <= terrainCols; i++) {
    colPx.push(Math.min(bigW, Math.round(Math.min(WORLD.w, i * TILE_W) * S)));
  }
  const rowPx = [];
  for (let j = 0; j <= terrainRows; j++) {
    rowPx.push(Math.min(bigH, Math.round(Math.min(WORLD.h, j * TILE_H) * S)));
  }

  for (let j = 0; j < terrainRows; j++) {
    for (let i = 0; i < terrainCols; i++) {
      const px0 = colPx[i], px1 = colPx[i + 1];
      const py0 = rowPx[j], py1 = rowPx[j + 1];
      const cw2 = (px1 - px0) + TILE_BLEED * 2;
      const ch2 = (py1 - py0) + TILE_BLEED * 2;

      const c = document.createElement('canvas');
      c.width = cw2;
      c.height = ch2;
      const cg = c.getContext('2d', { alpha: false });
      cg.imageSmoothingEnabled = false;

      let sx = px0 - TILE_BLEED;
      let sy = py0 - TILE_BLEED;
      let sw = cw2, sh = ch2;
      let dx = 0, dy = 0;
      if (sx < 0) { dx = -sx; sw += sx; sx = 0; }
      if (sy < 0) { dy = -sy; sh += sy; sy = 0; }
      if (sx + sw > bigW) sw = bigW - sx;
      if (sy + sh > bigH) sh = bigH - sy;

      // Fill first so the bleed outside the world is board-edge, not black.
      cg.fillStyle = T.BOARD_EDGE;
      cg.fillRect(0, 0, c.width, c.height);
      if (sw > 0 && sh > 0) cg.drawImage(big, sx, sy, sw, sh, dx, dy, sw, sh);

      // World placement is derived from the SAME device-pixel boundaries, so
      // the blit is exactly 1 texel per (1/S) world px with no accumulated
      // rounding drift between the source rect and the destination rect.
      terrainTiles.push({
        c: c,
        wx: (px0 - TILE_BLEED) / S,
        wy: (py0 - TILE_BLEED) / S,
        ww: cw2 / S,
        wh: ch2 / S,
        x0: px0 / S, y0: py0 / S,
        x1: px1 / S, y1: py1 / S,
      });
    }
  }
}

// ===========================================================================
//  Ground tiles are independent of the depth-sorted canopy pass.
//  Typical visible tile count at zoom 0.45 with a
//  1920x1080 viewport is 12; at zoom 2.4 it is 2.
//  No state changes, no allocation, no gradients, no filters.
// ===========================================================================

function drawTerrain(g2, camX, camY, viewW, viewH) {
  const tiles = terrainTiles;
  if (tiles === null) return;            // one null check per FRAME, not per unit
  const l = camX - viewW / 2, r = camX + viewW / 2;
  const t = camY - viewH / 2, b = camY + viewH / 2;
  for (let i = 0; i < tiles.length; i++) {
    const tl = tiles[i];
    if (tl.x1 < l || tl.x0 > r || tl.y1 < t || tl.y0 > b) continue;
    g2.drawImage(tl.c, tl.wx, tl.wy, tl.ww, tl.wh);
  }
}

// ===========================================================================
//  MINIMAP BASE — a deliberate stylised tactical map baked from the same
//  geometry, not a photographic downscale. Optional; call from startBattle().
// ===========================================================================

function buildMinimapTerrain(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { alpha: false });
  const sx = w / WORLD.w, sy = h / WORLD.h;

  g.fillStyle = '#5E6A3C';
  g.fillRect(0, 0, w, h);

  if (terrainFeatures) {
    g.save();
    g.scale(sx, sy);
    g.lineJoin = 'round';
    g.lineCap = 'round';

    for (const p of terrainFeatures.parcels) {
      g.fillStyle = p.kind === 'plough' || p.kind === 'root' ? '#6B563A'
        : p.kind === 'wheat' ? '#8E8250'
          : p.kind === 'fallow' ? '#67693F' : '#66723F';
      smoothClosedPath(g, p.pts);
      g.fill();
    }

    g.strokeStyle = '#33422A';
    g.lineWidth = 46;
    for (const hd of terrainFeatures.hedges) {
      smoothOpenPath(g, hd.pts);
      g.stroke();
    }
    // Treelines as a band along the north and south edges plus the NE wood.
    g.fillStyle = '#33422A';
    g.globalAlpha = 0.9;
    for (const t of terrainFeatures.trees) {
      g.beginPath();
      g.arc(t.x, t.y, t.r * 1.5, 0, 6.2831853);
      g.fill();
    }
    g.globalAlpha = 1;

    g.strokeStyle = '#42525A';
    g.lineWidth = 34;
    smoothOpenPath(g, terrainFeatures.stream);
    g.stroke();

    g.strokeStyle = '#8A7350';
    g.lineWidth = 26;
    smoothOpenPath(g, terrainFeatures.road);
    g.stroke();
    g.restore();
  }

  // HUD-matching frame: 3px parchment-dark border with a 1px inner bevel.
  g.strokeStyle = '#4A4432';
  g.lineWidth = 3;
  g.strokeRect(1.5, 1.5, w - 3, h - 3);
  g.strokeStyle = '#8A8055';
  g.lineWidth = 1;
  g.strokeRect(3.5, 3.5, w - 7, h - 7);
  return c;
}
export { buildTerrain, drawTerrain, drawTree, buildMinimapTerrain, buildStream, buildRoadPath, findFord, createTerrainTreeIndex, visitVisibleTerrainTrees, drawTerrainTree };
export function minimapBoard(width, height) {
  const board = document.createElement('canvas');
  board.width = width;
  board.height = height;
  const g = board.getContext('2d');
  g.drawImage(terrainCanvas, 0, 0, width, height);
  g.scale(width / WORLD.w, height / WORLD.h);
  const scenery = [];
  visitVisibleTerrainTrees({ left: 0, right: WORLD.w, top: 0, bottom: WORLD.h }, tree => scenery.push(tree));
  scenery.sort((a, b) => a.y - b.y);
  for (const tree of scenery) drawTerrainTree(g, tree, 0);
  return board;
}
