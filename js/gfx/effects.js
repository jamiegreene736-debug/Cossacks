import { frontierProfile, collapseDrop, frontierExtent, assembly } from './frontier.js';
// Powder smoke, muzzle flash, projectiles, blood, dust.
import { WORLD, BUILDING_TYPES } from '../config.js';
import { witchScreenFacing, WITCH_WAND_REACH } from '../witch-flight.js';
import { fortificationAxis, isWallSegmentType, WALL_WALK_ELEVATION } from '../fortifications.js';
import { rotatedViewHalfExtents } from '../camera.js';
import { circusFirePoint, circusProfile } from './circus-buildings.js';
import { ottomanFacing, ottomanFall, ottomanBuildLine } from './ottoman-village.js';
import { facadeFacing, getOttomanFrame, bdFortViewAngle, englishCastleMuzzle, getBuildingPresentation, getHogwartsBuildingFacing, getFacadeDamageSprite } from './buildings.js';
import { fireSites, drawVillageFire, bakeVillageFlames } from './hogwarts-damage.js';
let camera = { x: 0, y: 0, zoom: 1 };
let cw = 0, ch = 0;
function setEffectsCamera(c) { camera = c; }
function setEffectsView(w, h) { cw = w; ch = h; }
// =============================================================================
//  EFFECTS  —  black-powder smoke, muzzle flash, shot, impact, blood, dust
// =============================================================================
//
//  Art Bible compliance
//  --------------------
//  * ONE sun for the whole game: FX_SUN below. Every puff has a warm-lit top-left
//    and a cool blue-violet shaded bottom-right. Every ground shadow falls
//    down-right. Nothing invents its own light.
//  * EVERYTHING expensive happens once, inside buildParticleTextures():
//    radial gradients, ctx.filter blurs, destination-out edge erosion,
//    rotation pre-baking, and pre-multiplied opacity variants.
//  * The per-particle hot loop is: a handful of integer/float ops, then ONE
//    9-argument ctx.drawImage from an already-bound atlas. No path building,
//    no gradients, no filter, no shadowBlur, no globalAlpha writes, no string
//    allocation (the old code built ~54,000 rgba() template literals a second).
//  * globalCompositeOperation is assigned exactly twice per frame ('lighter'
//    for the additive batch, then back to 'source-over'), regardless of how
//    many particles are alive.
//
//  Two persistent low-resolution fields carry what particles cannot:
//    smokeBank  (WORLD/8) — every shot stamps into it; it decays and drifts and
//                           is blitted twice per frame (once under the troops,
//                           once over them). This is the rolling powder bank
//                           that swallows a firing line — the signature image
//                           of black-powder warfare — and it costs O(1) per
//                           frame no matter how many muskets are firing.
//    spillField (WORLD/8) — additive warm light stamped per muzzle flash, so a
//                           volley visibly lights up the ground it stands on.
//
//  ---------------------------------------------------------------------------
//  ADAPTED for the settlement-economy render.js (buildings / resource nodes).
//  ---------------------------------------------------------------------------
//  The frame is no longer "terrain, decals, units". It is now:
//
//      terrain -> decals -> [GROUND PLANE] -> resource nodes -> buildings
//              -> units -> [AIR PLANE]
//
//  Anything that lies FLAT ON THE BOARD has to be drawn before the things that
//  STAND ON the board, or it paints over them. Two things moved down out of
//  drawEffects() into drawSmokeUnder() for exactly that reason:
//
//    * projectile ground shadows — a 24 lb roundshot passing over a town centre
//      used to drop its shadow ON THE ROOF. A town centre is 132x104 world px,
//      roughly seven times a soldier's footprint, so this was not a subtlety.
//    * blood and debris — ground litter. Same argument, and it also lets a
//      building's own footprint occlude the debris its collapse threw.
//
//  Everything airborne (smoke, dust, the dirt column, the rising powder bank,
//  the shot itself, muzzle flash, embers, tracers) stays ABOVE the buildings,
//  which is likewise correct: powder smoke drifts across a barracks, it does
//  not slide under it.
//
//  Two further adaptations, both of which make a shipped-but-invisible feature
//  visible without touching sim.js or economy.js:
//
//    * fxNoteDecal() — hook the existing pendingDecals flush. A destroyed
//      building currently pushes a 'ruin' decal and nothing else: 3,200 hp of
//      masonry vanishes in one frame with no dust, no debris, no sound cue for
//      the eye. fxNoteDecal turns each decal kind into the burst it deserves.
//    * tower muzzle fire — economy.js spawns a tower projectile with no flash
//      and no smoke at all, so a defended wall reads as inert. We detect a
//      projectile on the frame it first appears and give it its muzzle event.
//
//  The two persistent fields are now blitted through fxBlitField(), which uses
//  the 9-argument source-rect form clipped to the camera frustum. The old whole-
//  world blit asked Chrome to sample a 6600x4200 destination every frame and
//  threw away ~85% of it at typical zoom.
//
// =============================================================================

/* --------------------------------------------------------------------------
   Global lighting constant — the single sun. Nothing here may contradict it.
   -------------------------------------------------------------------------- */

const FX_SUN = {
  x: -0.64, y: -0.77,            // unit vector TOWARD the light (up-left)
  sx: 0.64, sy: 0.77,            // direction shadows fall (down-right)
  squash: 0.42,
  shadowRGB: '26,30,48',         // cool violet — never pure black
};

const FX_SIM_DT = 1 / 30;           // sim.js fixed step; used to back-extrapolate

const SPECIAL_PROJECTILE_VISUALS = Object.freeze({
  arcane: Object.freeze({ shape: 'bolt', core: '#eefcff', shell: '#5ab6ff', trail: 26 }),
  spectral: Object.freeze({ shape: 'bolt', core: '#e3ffff', shell: '#62e3e8', trail: 26 }),
  nightmare: Object.freeze({ shape: 'nightmare', core: '#ffd8c8', shell: '#7b1824', trail: 34 }),
  cotton_candy: Object.freeze({ shape: 'spun_sugar', core: '#fff8f1', shell: '#d88dae', trail: 34 }),
  plasma: Object.freeze({ shape: 'orb', core: '#f7ffff', shell: '#37caff', trail: 30 }),
  ion: Object.freeze({ shape: 'discharge', core: '#ffffff', shell: '#6e7dff', trail: 38 }),
});

export function getSpecialProjectileVisualProfile(kind) {
  return SPECIAL_PROJECTILE_VISUALS[kind] || null;
}

/* --------------------------------------------------------------------------
   Atlas geometry.  Shape/variant counts are powers of two so the hot loop can
   pick a variant with `p.v & MASK` instead of a modulo.
   -------------------------------------------------------------------------- */

const SMOKE_CELL = 128, SMOKE_SHAPES = 8, SMOKE_MASK = 7, SMOKE_ALPHAS = 10;
const CSMK_CELL = 192, CSMK_SHAPES = 4, CSMK_MASK = 3, CSMK_ALPHAS = 10;
const DUST_CELL = 96, DUST_SHAPES = 4, DUST_MASK = 3, DUST_ALPHAS = 8;
const BLOOD_CELL = 64, BLOOD_VARS = 4, BLOOD_MASK = 3, BLOOD_ALPHAS = 3;
const DIRT_CELL = 192, DIRT_VARS = 2, DIRT_MASK = 1, DIRT_ALPHAS = 8;
const DEBRIS_CELL = 32, DEBRIS_VARS = 8, DEBRIS_MASK = 7, DEBRIS_ALPHAS = 4;
const EMBER_CELL = 24, EMBER_VARS = 4, EMBER_MASK = 3, EMBER_ALPHAS = 5;
const BALL_CELL = 64, BALL_VARS = 2;
const TORCH_CELL = 64;
const FIRE_CELL = 96, FIRE_FRAMES = 8, FIRE_LEVELS = 3;
const BSHADOW_CELL = 40, BSHADOW_STEPS = 6;
const ROT = 16;                   // baked rotations for directional sprites
const ROT_MASK = 15;
const ROT_K = ROT / (Math.PI * 2); // radians -> rotation index scale

// Sprite-radius -> world-radius conversion factors. Each master is painted so
// its visible content reaches ~0.42 * cell from the sprite centre.
const SMOKE_K = 2.40;             // drawn diameter = p.size * SMOKE_K
const DUST_K = 2.40;
const BLOOD_K = 3.00;
const DEBRIS_K = 2.20;
const DIRT_K = 3.20;
const FLASH_K = 4.60;
const EMBER_K = 3.40;
const BALL_D = 22;                // constant world diameter for the shot sprite
const TOWER_BALL_D = 27;          // tower roundshot must remain readable above roofs
const TORCH_D = 28;
const BSHADOW_D = 15;

// Muzzle-flash size classes: 0 = musket, 1 = tower/impact, 2 = cannon.
const FLASH_CELLS = [72, 104, 160];
const FLASH_ALPHAS = 4;

/* --------------------------------------------------------------------------
   Deterministic RNG, so a rebuilt atlas looks identical between runs (makes
   visual regressions obvious instead of "maybe it was always like that").
   -------------------------------------------------------------------------- */

let fxSeed = 0x9e3779b9;
function fxRand() {
  fxSeed ^= fxSeed << 13; fxSeed |= 0;
  fxSeed ^= fxSeed >>> 17;
  fxSeed ^= fxSeed << 5; fxSeed |= 0;
  return (fxSeed >>> 0) / 4294967296;
}
function fxRnd(a, b) { return a + fxRand() * (b - a); }
function fxPick(arr) { return arr[(fxRand() * arr.length) | 0]; }

/* --------------------------------------------------------------------------
   Bake-time canvas helpers.  ctx.filter is used freely in here and NOWHERE
   below the "RUNTIME" banner.
   -------------------------------------------------------------------------- */

function fxCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, w | 0);
  c.height = Math.max(1, h | 0);
  return c;
}

function fxCtx(c) {
  const g = c.getContext('2d');
  g.lineCap = 'round';
  g.lineJoin = 'round';
  return g;
}

// Returns a NEW blurred copy. Bake-time only.
function fxBlur(src, radius) {
  const c = fxCanvas(src.width, src.height);
  const g = c.getContext('2d');
  g.filter = 'blur(' + radius.toFixed(2) + 'px)';
  g.drawImage(src, 0, 0);
  g.filter = 'none';
  return c;
}

// Soft-edged eraser used under gCO='destination-out' to destroy the perfectly
// circular silhouette a stack of radial gradients otherwise has. This single
// step is most of what makes a puff read as smoke rather than as a disc.
function fxErase(g, x, y, r, a) {
  const gr = g.createRadialGradient(x, y, 0, x, y, r);
  gr.addColorStop(0, 'rgba(0,0,0,' + a.toFixed(3) + ')');
  gr.addColorStop(0.5, 'rgba(0,0,0,' + (a * 0.62).toFixed(3) + ')');
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr;
  g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
}

// Soft additive/normal blob, clipped by the caller's gCO.
function fxBlob(g, x, y, r, c0, c1) {
  const gr = g.createRadialGradient(x, y, 0, x, y, r);
  gr.addColorStop(0, c0);
  gr.addColorStop(1, c1);
  g.fillStyle = gr;
  g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
}

// A flared powder-flame outline: narrow at the muzzle, widest near the tip,
// with a rounded outer lip. Path only — caller fills.
function fxConePath(g, x, y, len, half, baseW) {
  const wEnd = Math.tan(half) * len;
  g.beginPath();
  g.moveTo(x, y - baseW);
  g.quadraticCurveTo(x + len * 0.60, y - wEnd * 0.52, x + len, y - wEnd);
  g.quadraticCurveTo(x + len * 1.13, y, x + len, y + wEnd);
  g.quadraticCurveTo(x + len * 0.60, y + wEnd * 0.52, x, y + baseW);
  g.closePath();
}

/* --------------------------------------------------------------------------
   MASTER PAINTER — smoke / dust puff
   --------------------------------------------------------------------------
   Construction, in order:
     1. 7-11 overlapping radial-gradient lobes with the gradient origin pushed
        toward the sun, so each lobe is already a lit sphere rather than a flat
        disc.
     2. Interior creases — soft dark blobs at 'source-atop' that give the puff
        internal volume instead of a uniform interior.
     3. Cool underside at 'source-atop' offset along +FX_SUN.shadow.
     4. Warm key highlight at 'source-atop' offset along FX_SUN.
     5. Blur, to melt the lobes into one body.
     6. Rim erosion at 'destination-out' — 30-46 soft bites around and just
        inside the silhouette, plus a few interior holes.
     7. Final light blur to take the hard edges off the bites.
   -------------------------------------------------------------------------- */

function bakePuffMaster(S, cfg) {
  let c = fxCanvas(S, S);
  let g = fxCtx(c);
  const cx = S * 0.5, cy = S * 0.5;
  const R = S * cfg.r;

  // --- 1. body lobes -------------------------------------------------------
  const lobes = cfg.lobes[0] + ((fxRand() * (cfg.lobes[1] - cfg.lobes[0] + 1)) | 0);
  for (let i = 0; i < lobes; i++) {
    const a = fxRand() * 6.28318;
    const d = Math.sqrt(fxRand()) * R * cfg.spread;
    const lx = cx + Math.cos(a) * d * cfg.aspect;
    const ly = cy + Math.sin(a) * d;
    const lr = R * fxRnd(cfg.lobeMin, 1);
    const gr = g.createRadialGradient(
      lx + FX_SUN.x * lr * 0.36, ly + FX_SUN.y * lr * 0.36, lr * 0.04,
      lx, ly, lr);
    gr.addColorStop(0, cfg.core);
    gr.addColorStop(0.40, cfg.mid);
    gr.addColorStop(0.76, cfg.mid2);
    gr.addColorStop(1, cfg.edge);
    g.fillStyle = gr;
    g.beginPath(); g.arc(lx, ly, lr, 0, 7); g.fill();
  }

  // --- 2. interior creases -------------------------------------------------
  g.globalCompositeOperation = 'source-atop';
  for (let i = 0; i < cfg.creases; i++) {
    const a = fxRand() * 6.28318;
    const d = Math.sqrt(fxRand()) * R * 0.75;
    fxBlob(g, cx + Math.cos(a) * d, cy + Math.sin(a) * d, R * fxRnd(0.22, 0.5),
      cfg.crease, 'rgba(0,0,0,0)');
  }

  // --- 3. cool shaded underside (down-right) -------------------------------
  fxBlob(g,
    cx + FX_SUN.sx * R * 0.72, cy + FX_SUN.sy * R * 0.72, R * 1.30,
    cfg.under, 'rgba(0,0,0,0)');
  // a second, tighter pool right at the base so the puff sits on something
  fxBlob(g,
    cx + FX_SUN.sx * R * 1.02, cy + FX_SUN.sy * R * 1.02, R * 0.72,
    cfg.under2, 'rgba(0,0,0,0)');

  // --- 4. warm key highlight (up-left) -------------------------------------
  fxBlob(g,
    cx + FX_SUN.x * R * 0.62, cy + FX_SUN.y * R * 0.62, R * 0.98,
    cfg.top, 'rgba(0,0,0,0)');
  // tight specular crown on the very top lobe
  fxBlob(g,
    cx + FX_SUN.x * R * 0.92, cy + FX_SUN.y * R * 0.92, R * 0.42,
    cfg.top2, 'rgba(0,0,0,0)');
  g.globalCompositeOperation = 'source-over';

  // --- 5. melt the lobes together -----------------------------------------
  c = fxBlur(c, S * cfg.blur1);
  g = fxCtx(c);

  // --- 6. destroy the circular silhouette ---------------------------------
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < cfg.erode; i++) {
    const a = fxRand() * 6.28318;
    const rr = R * fxRnd(0.80, 1.28);
    fxErase(g, cx + Math.cos(a) * rr * cfg.aspect, cy + Math.sin(a) * rr,
      R * fxRnd(0.16, 0.44), fxRnd(0.40, 1.0));
  }
  // interior thin spots — light passes through real smoke
  for (let i = 0; i < cfg.holes; i++) {
    const a = fxRand() * 6.28318;
    const d = Math.sqrt(fxRand()) * R * 0.7;
    fxErase(g, cx + Math.cos(a) * d, cy + Math.sin(a) * d,
      R * fxRnd(0.10, 0.26), fxRnd(0.10, 0.34));
  }
  // shave the trailing (down-right) side harder: the sun side of a puff is
  // denser-looking because it is lit, the lee side dissolves into shade
  for (let i = 0; i < (cfg.erode >> 1); i++) {
    const a = fxRnd(-0.9, 0.9) + Math.atan2(FX_SUN.sy, FX_SUN.sx);
    const rr = R * fxRnd(0.86, 1.24);
    fxErase(g, cx + Math.cos(a) * rr, cy + Math.sin(a) * rr,
      R * fxRnd(0.18, 0.40), fxRnd(0.30, 0.80));
  }
  g.globalCompositeOperation = 'source-over';

  // --- 7. soften the bites -------------------------------------------------
  c = fxBlur(c, S * cfg.blur2);
  return c;
}

const MUSKET_SMOKE_CFG = {
  r: 0.255, lobes: [7, 10], spread: 0.62, aspect: 1.14, lobeMin: 0.50,
  core: 'rgba(250,247,238,0.50)',
  mid: 'rgba(232,228,216,0.30)',
  mid2: 'rgba(206,203,192,0.11)',
  edge: 'rgba(196,193,182,0)',
  crease: 'rgba(120,124,138,0.16)',
  under: 'rgba(104,114,142,0.34)',
  under2: 'rgba(78,86,112,0.30)',
  top: 'rgba(255,242,206,0.30)',
  top2: 'rgba(255,250,228,0.26)',
  creases: 5, erode: 34, holes: 10, blur1: 0.030, blur2: 0.014,
};

const CANNON_SMOKE_CFG = {
  r: 0.250, lobes: [9, 12], spread: 0.66, aspect: 1.06, lobeMin: 0.55,
  core: 'rgba(242,236,222,0.60)',
  mid: 'rgba(214,206,188,0.38)',
  mid2: 'rgba(178,170,152,0.16)',
  edge: 'rgba(162,155,138,0)',
  crease: 'rgba(96,98,110,0.20)',
  under: 'rgba(86,96,126,0.40)',
  under2: 'rgba(62,70,98,0.34)',
  top: 'rgba(255,238,198,0.34)',
  top2: 'rgba(255,248,222,0.30)',
  creases: 7, erode: 44, holes: 14, blur1: 0.026, blur2: 0.011,
};

const DUST_CFG = {
  r: 0.250, lobes: [6, 9], spread: 0.70, aspect: 1.34, lobeMin: 0.46,
  core: 'rgba(198,180,140,0.52)',
  mid: 'rgba(170,152,112,0.30)',
  mid2: 'rgba(140,124,92,0.12)',
  edge: 'rgba(132,116,86,0)',
  crease: 'rgba(104,92,68,0.20)',
  under: 'rgba(92,92,96,0.34)',
  under2: 'rgba(70,70,78,0.28)',
  top: 'rgba(232,214,168,0.34)',
  top2: 'rgba(244,230,192,0.24)',
  creases: 4, erode: 30, holes: 12, blur1: 0.024, blur2: 0.012,
};

// Dust gets a scatter of coarse grains that smoke does not have — it is
// suspended dirt, not vapour, and the grain is what tells them apart.
function bakeDustMaster(S) {
  const c = bakePuffMaster(S, DUST_CFG);
  const g = fxCtx(c);
  g.globalCompositeOperation = 'source-atop';
  for (let i = 0; i < 70; i++) {
    const a = fxRand() * 6.28318;
    const d = Math.sqrt(fxRand()) * S * 0.30;
    const x = S * 0.5 + Math.cos(a) * d * 1.3;
    const y = S * 0.5 + Math.sin(a) * d;
    g.fillStyle = fxRand() < 0.55 ? 'rgba(112,96,68,0.34)' : 'rgba(226,210,170,0.30)';
    g.beginPath();
    g.ellipse(x, y, fxRnd(0.6, 2.0), fxRnd(0.5, 1.3), fxRand() * 3, 0, 7);
    g.fill();
  }
  g.globalCompositeOperation = 'source-over';
  return c;
}

/* --------------------------------------------------------------------------
   MASTER PAINTER — muzzle flash
   --------------------------------------------------------------------------
   Muzzle at the CELL CENTRE, flame pointing +X, so a rotation about the cell
   centre is all that is needed to aim it and the runtime just centres the
   sprite on the muzzle point.
   -------------------------------------------------------------------------- */

function bakeFlashMaster(S, cfg) {
  const c = fxCanvas(S, S);
  const g = fxCtx(c);
  const cx = S * 0.5, cy = S * 0.5;
  const L = S * 0.42;

  // --- outer glow, blurred, laid down first so everything else sits in it ---
  const glow = fxCanvas(S, S);
  const gg = fxCtx(glow);
  fxConePath(gg, cx, cy, L * 1.02, cfg.spread * 1.55, S * 0.030);
  const glowGrad = gg.createLinearGradient(cx, cy, cx + L, cy);
  glowGrad.addColorStop(0, 'rgba(255,226,150,0.55)');
  glowGrad.addColorStop(0.45, 'rgba(255,158,52,0.30)');
  glowGrad.addColorStop(1, 'rgba(178,60,10,0)');
  gg.fillStyle = glowGrad;
  gg.fill();
  fxBlob(gg, cx, cy, L * 0.55, 'rgba(255,196,96,0.42)', 'rgba(255,140,30,0)');
  g.drawImage(fxBlur(glow, S * 0.070), 0, 0);

  g.globalCompositeOperation = 'lighter';

  // --- three overlapping flame lobes at slightly different angles ----------
  for (let i = 0; i < 3; i++) {
    const ang = (i - 1) * cfg.spread * 0.55;
    const len = L * (i === 1 ? 1.0 : fxRnd(0.62, 0.86));
    g.save();
    g.translate(cx, cy);
    g.rotate(ang);
    fxConePath(g, 0, 0, len, cfg.spread * (i === 1 ? 1 : 0.72), S * 0.022);
    const lg = g.createLinearGradient(0, 0, len, 0);
    lg.addColorStop(0, '#FFFDF2');
    lg.addColorStop(0.30, '#FFD57A');
    lg.addColorStop(0.62, '#FF8A22');
    lg.addColorStop(1, 'rgba(180,60,10,0)');
    g.fillStyle = lg;
    g.fill();
    g.restore();
  }

  // --- white-hot inner jet -------------------------------------------------
  fxConePath(g, cx, cy, L * 0.60, cfg.spread * 0.40, S * 0.016);
  const jet = g.createLinearGradient(cx, cy, cx + L * 0.60, cy);
  jet.addColorStop(0, '#FFFFFF');
  jet.addColorStop(0.45, 'rgba(255,248,220,0.90)');
  jet.addColorStop(1, 'rgba(255,214,140,0)');
  g.fillStyle = jet;
  g.fill();

  // --- muzzle hot spot -----------------------------------------------------
  fxBlob(g, cx, cy, L * 0.22, '#FFFFFF', 'rgba(255,176,56,0)');
  fxBlob(g, cx + L * 0.10, cy, L * 0.13, '#FFFFFF', 'rgba(255,236,180,0)');

  // --- four-point star: this is what makes a 3-screen-pixel flash read as a
  //     flash instead of a yellow dot at 0.6x zoom -------------------------
  const rays = [
    [1, 0, L * 1.02, S * 0.030],
    [-1, 0, L * 0.34, S * 0.020],
    [0, -1, L * 0.46, S * 0.020],
    [0, 1, L * 0.46, S * 0.020],
  ];
  for (const [rx, ry, rl, rw] of rays) {
    const px = -ry, py = rx;                     // perpendicular
    g.beginPath();
    g.moveTo(cx + px * rw, cy + py * rw);
    g.lineTo(cx + rx * rl, cy + ry * rl);
    g.lineTo(cx - px * rw, cy - py * rw);
    g.closePath();
    const rg = g.createLinearGradient(cx, cy, cx + rx * rl, cy + ry * rl);
    rg.addColorStop(0, 'rgba(255,246,208,0.85)');
    rg.addColorStop(1, 'rgba(255,180,70,0)');
    g.fillStyle = rg;
    g.fill();
  }

  // --- burning-powder sparks ----------------------------------------------
  for (let i = 0; i < cfg.sparks; i++) {
    const a = fxRnd(-1, 1) * cfg.spread * 1.9;
    const d0 = L * fxRnd(0.10, 0.32);
    const d1 = d0 + L * fxRnd(0.20, 0.62);
    g.strokeStyle = fxRand() < 0.4 ? '#FFFFFF' : '#FFE2A0';
    g.lineWidth = S * fxRnd(0.008, 0.020);
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * d0, cy + Math.sin(a) * d0);
    g.lineTo(cx + Math.cos(a) * d1, cy + Math.sin(a) * d1);
    g.stroke();
  }
  // a couple of detached embers at the tip
  for (let i = 0; i < (cfg.sparks >> 1); i++) {
    const a = fxRnd(-1, 1) * cfg.spread * 2.2;
    const d = L * fxRnd(0.55, 1.05);
    fxBlob(g, cx + Math.cos(a) * d, cy + Math.sin(a) * d, S * fxRnd(0.012, 0.028),
      'rgba(255,238,180,0.9)', 'rgba(255,140,40,0)');
  }

  g.globalCompositeOperation = 'source-over';
  return c;
}

/* --------------------------------------------------------------------------
   MASTER PAINTER — blood spray (directional fan, +X)
   -------------------------------------------------------------------------- */

function bakeBloodMaster(S) {
  const c = fxCanvas(S, S);
  const g = fxCtx(c);
  const cx = S * 0.5, cy = S * 0.5;
  const L = S * 0.42;

  // soft stain under the fan, so it reads as wet rather than as confetti
  const halo = g.createRadialGradient(cx + L * 0.26, cy, 0, cx + L * 0.26, cy, L * 0.66);
  halo.addColorStop(0, 'rgba(102,26,20,0.40)');
  halo.addColorStop(0.6, 'rgba(84,20,16,0.18)');
  halo.addColorStop(1, 'rgba(74,18,16,0)');
  g.fillStyle = halo;
  g.beginPath(); g.ellipse(cx + L * 0.26, cy, L * 0.66, L * 0.44, 0, 0, 7); g.fill();

  // core splash right at the impact
  g.fillStyle = '#5E1512';
  g.beginPath(); g.ellipse(cx + L * 0.06, cy, L * 0.21, L * 0.14, 0, 0, 7); g.fill();
  g.fillStyle = '#7A1E18';
  g.beginPath(); g.ellipse(cx + L * 0.02, cy - L * 0.03, L * 0.13, L * 0.08, 0, 0, 7); g.fill();

  // ballistic droplets — denser and larger near the wound, sparser and finer
  // toward the tip, exactly the way a spatter pattern actually distributes
  const n = 18 + ((fxRand() * 8) | 0);
  const px = S / 64;
  for (let i = 0; i < n; i++) {
    const a = fxRnd(-0.48, 0.48);
    const t = Math.pow(fxRand(), 0.62);
    const d = t * L;
    const x = cx + Math.cos(a) * d;
    const y = cy + Math.sin(a) * d;
    const r = fxRnd(0.7, 2.7) * px * (1 - t * 0.45);
    g.fillStyle = t < 0.45 ? '#7A1E18' : t < 0.78 ? '#661A16' : '#4A1210';
    g.beginPath();
    g.ellipse(x, y, r * fxRnd(1.0, 2.1), r, a, 0, 7);
    g.fill();
  }

  // a few fast streaks that outrun the droplets
  for (let i = 0; i < 5; i++) {
    const a = fxRnd(-0.40, 0.40);
    const d0 = L * fxRnd(0.15, 0.45);
    const d1 = d0 + L * fxRnd(0.18, 0.50);
    g.strokeStyle = fxRand() < 0.5 ? 'rgba(122,30,24,0.88)' : 'rgba(90,22,18,0.80)';
    g.lineWidth = px * fxRnd(0.9, 2.0);
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * d0, cy + Math.sin(a) * d0);
    g.lineTo(cx + Math.cos(a) * d1, cy + Math.sin(a) * d1);
    g.stroke();
  }

  // one specular glint on the up-left of the core so it reads as liquid
  g.globalCompositeOperation = 'source-atop';
  fxBlob(g, cx + FX_SUN.x * L * 0.10, cy + FX_SUN.y * L * 0.10, L * 0.14,
    'rgba(214,120,96,0.30)', 'rgba(214,120,96,0)');
  g.globalCompositeOperation = 'source-over';
  return c;
}

/* --------------------------------------------------------------------------
   MASTER PAINTER — dirt column (shell impact plume). Base at bottom centre.
   -------------------------------------------------------------------------- */

function bakeDirtColumnMaster(S) {
  let c = fxCanvas(S, S);
  let g = fxCtx(c);
  const cx = S * 0.5;
  const baseY = S * 0.93;
  const H = S * 0.80;

  // --- wide, low skirt of thrown earth at the base ------------------------
  for (let i = 0; i < 12; i++) {
    const x = cx + fxRnd(-1, 1) * S * 0.30;
    const y = baseY - fxRnd(0, 1) * S * 0.06;
    const r = S * fxRnd(0.05, 0.12);
    const gr = g.createRadialGradient(x + FX_SUN.x * r * 0.4, y + FX_SUN.y * r * 0.4, r * 0.05, x, y, r);
    gr.addColorStop(0, 'rgba(150,120,80,0.62)');
    gr.addColorStop(0.45, 'rgba(102,80,52,0.44)');
    gr.addColorStop(1, 'rgba(62,48,32,0)');
    g.fillStyle = gr;
    g.beginPath(); g.ellipse(x, y, r * 1.4, r * 0.8, 0, 0, 7); g.fill();
  }

  // --- the column itself: lobes stacked up a slightly leaning axis ---------
  const steps = 16;
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    const y = baseY - H * Math.pow(t, 0.86);
    const lean = Math.sin(t * 2.3) * S * 0.030 + t * t * S * 0.055 * FX_SUN.x;
    const w = S * (0.060
      + 0.130 * Math.sin(Math.PI * Math.min(1, t * 1.28))
      + 0.055 * (1 - t));
    const lit = 1 - t * 0.30;
    for (let j = 0; j < 3; j++) {
      const jx = cx + lean + fxRnd(-w * 0.65, w * 0.65);
      const jy = y + fxRnd(-w * 0.38, w * 0.38);
      const r = w * fxRnd(0.55, 1.05);
      const gr = g.createRadialGradient(
        jx + FX_SUN.x * r * 0.38, jy + FX_SUN.y * r * 0.38, r * 0.05, jx, jy, r);
      gr.addColorStop(0, 'rgba(152,122,80,' + (0.60 * lit).toFixed(3) + ')');
      gr.addColorStop(0.42, 'rgba(104,82,54,' + (0.44 * lit).toFixed(3) + ')');
      gr.addColorStop(0.80, 'rgba(72,56,38,' + (0.16 * lit).toFixed(3) + ')');
      gr.addColorStop(1, 'rgba(62,48,32,0)');
      g.fillStyle = gr;
      g.beginPath(); g.arc(jx, jy, r, 0, 7); g.fill();
    }
  }

  // --- directional shading over the whole plume ---------------------------
  g.globalCompositeOperation = 'source-atop';
  const shade = g.createLinearGradient(
    cx - S * 0.22, baseY - H * 0.9, cx + S * 0.26, baseY);
  shade.addColorStop(0, 'rgba(255,238,196,0.26)');
  shade.addColorStop(0.42, 'rgba(255,238,196,0)');
  shade.addColorStop(0.62, 'rgba(30,26,44,0)');
  shade.addColorStop(1, 'rgba(30,26,44,0.40)');
  g.fillStyle = shade;
  g.fillRect(0, 0, S, S);
  g.globalCompositeOperation = 'source-over';

  // --- ballistic grit and clods thrown clear of the column ----------------
  for (let i = 0; i < 30; i++) {
    const a = fxRnd(-2.55, -0.60);              // upward fan
    const d = S * fxRnd(0.16, 0.46);
    const x = cx + Math.cos(a) * d * 1.25;
    const y = baseY - H * 0.18 + Math.sin(a) * d;
    const r = S * fxRnd(0.006, 0.020);
    g.fillStyle = fxRand() < 0.6 ? 'rgba(58,45,30,0.85)' : 'rgba(126,100,66,0.80)';
    g.beginPath(); g.ellipse(x, y, r * fxRnd(1, 2.2), r, a, 0, 7); g.fill();
    if (fxRand() < 0.45) {
      g.strokeStyle = 'rgba(94,74,50,0.45)';
      g.lineWidth = r * 0.9;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x - Math.cos(a) * S * 0.045, y - Math.sin(a) * S * 0.045);
      g.stroke();
    }
  }

  c = fxBlur(c, S * 0.010);
  g = fxCtx(c);

  // --- erode the silhouette so it is not a smooth airbrushed cone ---------
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 40; i++) {
    const t = fxRand();
    const y = baseY - H * t;
    const w = S * (0.075 + 0.14 * Math.sin(Math.PI * Math.min(1, t * 1.28)));
    const side = fxRand() < 0.5 ? -1 : 1;
    fxErase(g, cx + side * w * fxRnd(0.75, 1.30), y,
      S * fxRnd(0.020, 0.065), fxRnd(0.35, 1.0));
  }
  for (let i = 0; i < 10; i++) {
    fxErase(g, cx + fxRnd(-1, 1) * S * 0.09, baseY - H * fxRand(),
      S * fxRnd(0.014, 0.036), fxRnd(0.10, 0.34));
  }
  g.globalCompositeOperation = 'source-over';

  return fxBlur(c, S * 0.006);
}

/* --------------------------------------------------------------------------
   MASTER PAINTER — debris chip (splintered wood / earth clod / stone flake)
   -------------------------------------------------------------------------- */

function bakeDebrisMaster(S) {
  const c = fxCanvas(S, S);
  const g = fxCtx(c);
  const cx = S * 0.5, cy = S * 0.5;
  const R = S * 0.30;
  const pts = 4 + ((fxRand() * 3) | 0);
  const path = [];
  for (let i = 0; i < pts; i++) {
    const a = (i / pts) * 6.28318 + fxRnd(-0.25, 0.25);
    const r = R * fxRnd(0.45, 1.0);
    path.push([cx + Math.cos(a) * r * 1.25, cy + Math.sin(a) * r]);
  }
  const body = fxPick(['#2B261E', '#3A3126', '#4A3B2C', '#2F2A22']);

  // cast shadow first, offset along +FX_SUN.shadow
  g.fillStyle = 'rgba(' + FX_SUN.shadowRGB + ',0.30)';
  g.beginPath();
  g.moveTo(path[0][0] + FX_SUN.sx * S * 0.06, path[0][1] + FX_SUN.sy * S * 0.06);
  for (let i = 1; i < path.length; i++) {
    g.lineTo(path[i][0] + FX_SUN.sx * S * 0.06, path[i][1] + FX_SUN.sy * S * 0.06);
  }
  g.closePath(); g.fill();

  // body
  g.fillStyle = body;
  g.beginPath();
  g.moveTo(path[0][0], path[0][1]);
  for (let i = 1; i < path.length; i++) g.lineTo(path[i][0], path[i][1]);
  g.closePath(); g.fill();

  // lit facet on the sun side + a hard lining so it survives minification
  g.globalCompositeOperation = 'source-atop';
  const lit = g.createLinearGradient(
    cx + FX_SUN.x * R, cy + FX_SUN.y * R, cx + FX_SUN.sx * R, cy + FX_SUN.sy * R);
  lit.addColorStop(0, 'rgba(255,233,188,0.55)');
  lit.addColorStop(0.5, 'rgba(255,233,188,0)');
  lit.addColorStop(1, 'rgba(' + FX_SUN.shadowRGB + ',0.45)');
  g.fillStyle = lit;
  g.fillRect(0, 0, S, S);
  g.globalCompositeOperation = 'source-over';

  g.strokeStyle = 'rgba(16,13,10,0.85)';
  g.lineWidth = Math.max(1, S * 0.035);
  g.beginPath();
  g.moveTo(path[0][0], path[0][1]);
  for (let i = 1; i < path.length; i++) g.lineTo(path[i][0], path[i][1]);
  g.closePath(); g.stroke();
  return c;
}

/* --------------------------------------------------------------------------
   MASTER PAINTER — ember / spark (drawn additively)
   -------------------------------------------------------------------------- */

function bakeEmberMaster(S) {
  const c = fxCanvas(S, S);
  const g = fxCtx(c);
  const cx = S * 0.5, cy = S * 0.5;
  g.globalCompositeOperation = 'lighter';
  fxBlob(g, cx, cy, S * 0.42, 'rgba(255,150,44,0.55)', 'rgba(190,60,10,0)');
  fxBlob(g, cx, cy, S * 0.20, 'rgba(255,226,150,0.95)', 'rgba(255,150,44,0)');
  fxBlob(g, cx, cy, S * 0.085, '#FFFFFF', 'rgba(255,244,206,0)');
  // a short tail, so a spark reads as moving
  const a = fxRand() * 6.28318;
  const rg = g.createLinearGradient(cx, cy, cx + Math.cos(a) * S * 0.4, cy + Math.sin(a) * S * 0.4);
  rg.addColorStop(0, 'rgba(255,206,120,0.70)');
  rg.addColorStop(1, 'rgba(255,140,40,0)');
  g.strokeStyle = rg;
  g.lineWidth = S * 0.075;
  g.beginPath();
  g.moveTo(cx, cy);
  g.lineTo(cx + Math.cos(a) * S * 0.4, cy + Math.sin(a) * S * 0.4);
  g.stroke();
  g.globalCompositeOperation = 'source-over';
  return c;
}

/* --------------------------------------------------------------------------
   MASTER PAINTER — cannonball with motion tail (ball centred, tail toward -X)
   -------------------------------------------------------------------------- */

function bakeBallMaster(S, cfg) {
  const c = fxCanvas(S, S);
  const g = fxCtx(c);
  const cx = S * 0.5, cy = S * 0.5;
  const R = S * 0.115;

  // --- motion streak: at ~320 world px/s the ball covers roughly its own
  //     diameter per frame, so without this it strobes as discrete dots ----
  const tail = g.createLinearGradient(cx - S * 0.42, cy, cx, cy);
  tail.addColorStop(0, cfg.tail0);
  tail.addColorStop(0.55, cfg.tail1);
  tail.addColorStop(1, cfg.tail2);
  g.strokeStyle = tail;
  g.lineWidth = R * 1.55;
  g.beginPath();
  g.moveTo(cx - S * 0.42, cy);
  g.lineTo(cx - R * 0.2, cy);
  g.stroke();
  // a fainter, wider wake around the streak
  g.strokeStyle = cfg.wake;
  g.lineWidth = R * 2.6;
  g.beginPath();
  g.moveTo(cx - S * 0.30, cy);
  g.lineTo(cx - R * 0.4, cy);
  g.stroke();

  // --- the ball: lit up-left, dark lower-right, hard lining ---------------
  const rg = g.createRadialGradient(
    cx + FX_SUN.x * R * 0.46, cy + FX_SUN.y * R * 0.46, R * 0.06, cx, cy, R * 1.02);
  rg.addColorStop(0, cfg.hi);
  rg.addColorStop(0.44, cfg.body);
  rg.addColorStop(1, cfg.lo);
  g.fillStyle = rg;
  g.beginPath(); g.arc(cx, cy, R, 0, 7); g.fill();

  // lower-right terminator crescent
  g.globalCompositeOperation = 'source-atop';
  fxBlob(g, cx + FX_SUN.sx * R * 0.75, cy + FX_SUN.sy * R * 0.75, R * 0.95,
    'rgba(' + FX_SUN.shadowRGB + ',0.55)', 'rgba(' + FX_SUN.shadowRGB + ',0)');
  g.globalCompositeOperation = 'source-over';

  // specular
  g.fillStyle = cfg.spec;
  g.beginPath();
  g.ellipse(cx + FX_SUN.x * R * 0.44, cy + FX_SUN.y * R * 0.44, R * 0.32, R * 0.20, -0.88, 0, 7);
  g.fill();

  // lining
  g.strokeStyle = cfg.line;
  g.lineWidth = Math.max(1, S * 0.020);
  g.beginPath(); g.arc(cx, cy, R, 0, 7); g.stroke();
  return c;
}

function bakeTorchMaster(S) {
  const canvas = fxCanvas(S, S);
  const g = fxCtx(canvas);
  const cx = S * 0.5;
  const cy = S * 0.5;
  const glow = g.createRadialGradient(cx + S * 0.15, cy, 0, cx + S * 0.15, cy, S * 0.24);
  glow.addColorStop(0, 'rgba(255,214,102,0.62)');
  glow.addColorStop(1, 'rgba(255,92,18,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, S, S);
  g.lineCap = 'round';
  g.strokeStyle = '#3A2415';
  g.lineWidth = S * 0.075;
  g.beginPath(); g.moveTo(S * 0.18, cy); g.lineTo(S * 0.68, cy); g.stroke();
  g.strokeStyle = '#8B5C2E';
  g.lineWidth = S * 0.026;
  g.beginPath(); g.moveTo(S * 0.2, cy - S * 0.018); g.lineTo(S * 0.64, cy - S * 0.018); g.stroke();
  g.strokeStyle = '#1A1410';
  g.lineWidth = S * 0.14;
  g.beginPath(); g.moveTo(S * 0.63, cy); g.lineTo(S * 0.74, cy); g.stroke();
  g.fillStyle = '#E34A18';
  g.beginPath();
  g.moveTo(S * 0.69, cy); g.quadraticCurveTo(S * 0.77, cy - S * 0.25, S * 0.84, cy - S * 0.08);
  g.quadraticCurveTo(S * 0.92, cy, S * 0.78, cy + S * 0.12);
  g.quadraticCurveTo(S * 0.72, cy + S * 0.08, S * 0.69, cy); g.fill();
  g.fillStyle = '#FFD67A';
  g.beginPath();
  g.moveTo(S * 0.72, cy); g.quadraticCurveTo(S * 0.79, cy - S * 0.13, S * 0.83, cy - S * 0.03);
  g.quadraticCurveTo(S * 0.86, cy + S * 0.03, S * 0.75, cy + S * 0.07); g.fill();
  return canvas;
}

// Transparent layers of wind-bent flame. Each tongue uses a periodic phase so
// the last frame flows into the first without a jump or a dark baseline.
function bakeWallFireAtlas() {
  const cell = FIRE_CELL, frames = 20;
  const tex = fxCanvas(cell * frames, cell * FIRE_LEVELS);
  const g = fxCtx(tex);
  for (let level = 0; level < FIRE_LEVELS; level++) {
    for (let frame = 0; frame < frames; frame++) {
      const phase = frame * Math.PI * 2 / frames;
      g.save();
      g.translate(frame * cell + cell / 2, level * cell + cell * 0.84);
      const glow = g.createRadialGradient(0, -9, 1, 0, -9, 31);
      glow.addColorStop(0, 'rgba(255,162,54,0.48)');
      glow.addColorStop(1, 'rgba(255,88,12,0)');
      g.fillStyle = glow;
      g.fillRect(-35, -42, 70, 53);
      g.globalCompositeOperation = 'lighter';
      for (let tongue = 0; tongue < 9; tongue++) {
        const offset = tongue * 2.39996;
        const flicker = Math.sin(phase + offset);
        const base = Math.sin(offset) * (9 + level * 1.6);
        const width = 3 + 3.7 * (0.5 + 0.5 * Math.cos(offset));
        const height = (22 + level * 8) * (0.78 + 0.42 * Math.cos(offset + phase));
        const bend = 3 + 5 * flicker;
        const tip = base + bend + 4 * Math.sin(2 * phase - offset);
        const gradient = g.createLinearGradient(base, 1, tip, -height);
        gradient.addColorStop(0, 'rgba(255,199,72,0.68)');
        gradient.addColorStop(0.29, 'rgba(255,149,30,0.79)');
        gradient.addColorStop(0.68, 'rgba(227,76,12,0.74)');
        gradient.addColorStop(1, 'rgba(168,54,13,0.08)');
        g.fillStyle = gradient;
        g.beginPath();
        g.moveTo(base - width, 0);
        g.bezierCurveTo(base - width * 1.5, -height * 0.25, tip + width, -height * 0.64, tip, -height);
        g.bezierCurveTo(tip + width * 1.7, -height * 0.72, base + width * 0.4, -height * 0.31, base + width, -2);
        g.quadraticCurveTo(base + width * 0.3, 3, base - width, 0);
        g.fill();
      }
      g.restore();
    }
  }
  return { tex, cell, frames };
}

function bakeFireAtlas() {
  const texture = fxCanvas(FIRE_CELL * FIRE_FRAMES, FIRE_CELL * FIRE_LEVELS);
  const g = fxCtx(texture);
  for (let level = 0; level < FIRE_LEVELS; level++) {
    for (let frame = 0; frame < FIRE_FRAMES; frame++) {
      const ox = frame * FIRE_CELL;
      const oy = level * FIRE_CELL;
      const cx = ox + FIRE_CELL * 0.5;
      const base = oy + FIRE_CELL * 0.84;
      const height = FIRE_CELL * (0.38 + level * 0.1);
      const width = FIRE_CELL * (0.18 + level * 0.035);
      const sway = Math.sin(frame / FIRE_FRAMES * Math.PI * 2 + level) * FIRE_CELL * 0.045;
      const glow = g.createRadialGradient(cx, base - height * 0.34, 0,
        cx, base - height * 0.34, FIRE_CELL * 0.38);
      glow.addColorStop(0, 'rgba(255,158,48,0.38)');
      glow.addColorStop(1, 'rgba(255,70,12,0)');
      g.fillStyle = glow;
      g.fillRect(ox, oy, FIRE_CELL, FIRE_CELL);
      g.fillStyle = 'rgba(38,34,31,0.34)';
      g.beginPath();
      g.moveTo(cx - width * 0.4, base - height * 0.45);
      g.bezierCurveTo(cx - width, base - height * 0.68,
        cx + sway + width * 0.75, base - height * 0.82,
        cx + sway * 1.5, base - height * 1.16);
      g.bezierCurveTo(cx + sway + width * 0.22, base - height * 0.84,
        cx + width * 0.48, base - height * 0.64, cx + width * 0.2, base - height * 0.44);
      g.closePath(); g.fill();
      const outer = g.createLinearGradient(cx, base, cx + sway, base - height);
      outer.addColorStop(0, '#6E1C12');
      outer.addColorStop(0.5, '#B52D13');
      outer.addColorStop(1, 'rgba(108,24,15,0.8)');
      g.fillStyle = outer;
      g.beginPath();
      g.moveTo(cx - width, base);
      g.bezierCurveTo(cx - width * 1.15, base - height * 0.38,
        cx + sway - width * 0.15, base - height * 0.76, cx + sway, base - height);
      g.bezierCurveTo(cx + width * 0.25, base - height * 0.68,
        cx + width * 1.2, base - height * 0.42, cx + width, base);
      g.closePath(); g.fill();
      g.fillStyle = '#D74317';
      g.beginPath();
      g.moveTo(cx - width * 1.08, base);
      g.quadraticCurveTo(cx - width * 1.35, base - height * 0.33,
        cx - width * 0.72 - sway * 0.2, base - height * 0.58);
      g.quadraticCurveTo(cx - width * 0.52, base - height * 0.28,
        cx - width * 0.25, base); g.closePath(); g.fill();
      g.beginPath();
      g.moveTo(cx + width * 0.35, base);
      g.quadraticCurveTo(cx + width * 1.12, base - height * 0.3,
        cx + width * 0.7 + sway * 0.25, base - height * 0.55);
      g.quadraticCurveTo(cx + width * 0.9, base - height * 0.22,
        cx + width * 1.06, base); g.closePath(); g.fill();
      g.fillStyle = '#F0641D';
      g.beginPath();
      g.moveTo(cx - width * 0.66, base);
      g.bezierCurveTo(cx - width * 0.58, base - height * 0.42,
        cx + sway * 0.72, base - height * 0.63, cx + sway * 0.65, base - height * 0.82);
      g.bezierCurveTo(cx + width * 0.2, base - height * 0.52,
        cx + width * 0.72, base - height * 0.3, cx + width * 0.7, base);
      g.closePath(); g.fill();
      g.fillStyle = '#FFD36A';
      g.beginPath();
      g.moveTo(cx - width * 0.35, base);
      g.quadraticCurveTo(cx - width * 0.2, base - height * 0.43,
        cx + sway * 0.34, base - height * 0.58);
      g.quadraticCurveTo(cx + width * 0.38, base - height * 0.25,
        cx + width * 0.38, base); g.closePath(); g.fill();
      g.fillStyle = 'rgba(255,249,204,0.88)';
      g.beginPath(); g.ellipse(cx, base - height * 0.12, width * 0.17, height * 0.18, 0, 0, 7); g.fill();
      g.fillStyle = 'rgba(255,188,65,0.9)';
      for (let spark = 0; spark < 4 + level; spark++) {
        const sparkX = cx + fxRnd(-width * 1.3, width * 1.3);
        const sparkY = base - height * fxRnd(0.45, 1.18);
        const sparkR = FIRE_CELL * fxRnd(0.008, 0.016);
        g.beginPath(); g.arc(sparkX, sparkY, sparkR, 0, 7); g.fill();
      }
      g.fillStyle = 'rgba(34,24,17,0.72)';
      g.beginPath(); g.ellipse(cx, base + 1, width * 0.82, height * 0.055, 0, 0, 7); g.fill();
    }
  }
  return { tex: texture, cell: FIRE_CELL };
}

const BALL_CFGS = [
  { // iron roundshot
    hi: '#6E6E78', body: '#2B2B31', lo: '#0E0E12', spec: 'rgba(196,198,210,0.55)',
    line: 'rgba(8,8,12,0.95)',
    tail0: 'rgba(44,44,52,0)', tail1: 'rgba(44,44,52,0.28)', tail2: 'rgba(52,52,60,0.55)',
    wake: 'rgba(120,122,134,0.10)',
  },
  { // stone shot from towers
    hi: '#DAD2BA', body: '#A79E86', lo: '#5E5748', spec: 'rgba(255,250,232,0.6)',
    line: 'rgba(38,32,24,0.9)',
    tail0: 'rgba(150,142,122,0)', tail1: 'rgba(150,142,122,0.22)', tail2: 'rgba(164,156,134,0.48)',
    wake: 'rgba(196,190,170,0.10)',
  },
];

/* --------------------------------------------------------------------------
   Powder-bank / light-spill stamp sprites
   -------------------------------------------------------------------------- */

function bakeBankStamp(S, tint, peak) {
  const c = fxCanvas(S, S);
  const g = fxCtx(c);
  const cx = S * 0.5, cy = S * 0.5;
  const gr = g.createRadialGradient(cx, cy, 0, cx, cy, S * 0.5);
  gr.addColorStop(0, 'rgba(' + tint + ',' + peak.toFixed(3) + ')');
  gr.addColorStop(0.42, 'rgba(' + tint + ',' + (peak * 0.52).toFixed(3) + ')');
  gr.addColorStop(1, 'rgba(' + tint + ',0)');
  g.fillStyle = gr;
  g.beginPath(); g.arc(cx, cy, S * 0.5, 0, 7); g.fill();
  // warm top / cool bottom, so both blit passes read as correctly lit
  g.globalCompositeOperation = 'source-atop';
  const vg = g.createLinearGradient(cx + FX_SUN.x * S * 0.4, cy + FX_SUN.y * S * 0.4,
    cx + FX_SUN.sx * S * 0.4, cy + FX_SUN.sy * S * 0.4);
  vg.addColorStop(0, 'rgba(255,242,208,0.34)');
  vg.addColorStop(0.5, 'rgba(255,242,208,0)');
  vg.addColorStop(1, 'rgba(120,130,158,0.34)');
  g.fillStyle = vg;
  g.fillRect(0, 0, S, S);
  g.globalCompositeOperation = 'source-over';
  // break the perfect circle a little
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 12; i++) {
    const a = fxRand() * 6.28318;
    fxErase(g, cx + Math.cos(a) * S * fxRnd(0.30, 0.48),
      cy + Math.sin(a) * S * fxRnd(0.30, 0.48),
      S * fxRnd(0.08, 0.18), fxRnd(0.2, 0.6));
  }
  g.globalCompositeOperation = 'source-over';
  return c;
}

function bakeSpillStamp(S) {
  const c = fxCanvas(S, S);
  const g = fxCtx(c);
  const cx = S * 0.5;
  const gr = g.createRadialGradient(cx, cx, 0, cx, cx, S * 0.5);
  gr.addColorStop(0, 'rgba(255,214,140,0.80)');
  gr.addColorStop(0.35, 'rgba(255,166,64,0.34)');
  gr.addColorStop(1, 'rgba(255,120,24,0)');
  g.fillStyle = gr;
  g.beginPath(); g.arc(cx, cx, S * 0.5, 0, 7); g.fill();
  return c;
}

/* --------------------------------------------------------------------------
   SET BAKERS — pack masters into atlases with pre-multiplied opacity so the
   runtime never assigns globalAlpha.
   -------------------------------------------------------------------------- */

// layout: col = alpha index, row = shape index
function bakeAlphaSet(cell, shapes, alphas, aMin, aMax, gamma, makeMaster) {
  const tex = fxCanvas(cell * alphas, cell * shapes);
  const g = tex.getContext('2d');
  for (let s = 0; s < shapes; s++) {
    const m = makeMaster();
    for (let a = 0; a < alphas; a++) {
      const t = alphas === 1 ? 1 : a / (alphas - 1);
      g.globalAlpha = aMin + (aMax - aMin) * Math.pow(t, gamma);
      g.drawImage(m, a * cell, s * cell);
    }
  }
  g.globalAlpha = 1;
  return { tex, cell, alphas, shapes };
}

// layout: col = rotation index, row = alpha index (single master)
function bakeRotAlphaSet(cell, rots, alphas, aMin, aMax, master) {
  const tex = fxCanvas(cell * rots, cell * alphas);
  const g = tex.getContext('2d');
  const h = cell * 0.5;
  for (let a = 0; a < alphas; a++) {
    const t = alphas === 1 ? 1 : a / (alphas - 1);
    g.globalAlpha = aMin + (aMax - aMin) * t;
    for (let r = 0; r < rots; r++) {
      g.save();
      g.translate(r * cell + h, a * cell + h);
      g.rotate(r * 6.283185307179586 / rots);
      g.drawImage(master, -h, -h);
      g.restore();
    }
  }
  g.globalAlpha = 1;
  return { tex, cell, rots, alphas };
}

// layout: col = rotation index, row = variant*alphas + alpha index
function bakeVarRotAlphaSet(cell, vars, rots, alphas, aMin, aMax, makeMaster) {
  const tex = fxCanvas(cell * rots, cell * vars * alphas);
  const g = tex.getContext('2d');
  const h = cell * 0.5;
  for (let v = 0; v < vars; v++) {
    const master = makeMaster();
    for (let a = 0; a < alphas; a++) {
      const t = alphas === 1 ? 1 : a / (alphas - 1);
      g.globalAlpha = aMin + (aMax - aMin) * t;
      const row = v * alphas + a;
      for (let r = 0; r < rots; r++) {
        g.save();
        g.translate(r * cell + h, row * cell + h);
        g.rotate(r * 6.283185307179586 / rots);
        g.drawImage(master, -h, -h);
        g.restore();
      }
    }
  }
  g.globalAlpha = 1;
  return { tex, cell, vars, rots, alphas };
}

/* =============================================================================
   PUBLIC BAKE ENTRY POINT
   ============================================================================= */

let fxTex = null;                    // all baked texture sets
let smokeBank = null, smokeBankCtx = null;
let bankScratch = null, bankScratchCtx = null;
let spillField = null, spillCtx = null;
let bankW = 0, bankH = 0;
let bankDriftX = 0, bankDriftY = 0;
let fxFrame = 0;
let spillHot = 0;                 // frames of spill decay still worth running
let bankHot = 0;                  // frames since the bank last received powder
let fxVarCtr = 0;                 // per-particle variant/rotation dealer

// VERIFIED against the live sim.js: smokePuff() and flash() take a `big`
// argument but do NOT store it on the particle, and neither writes `v`
// (shape variant), `a` (angle) or `cls` (flash size class). Reading `p.big`
// therefore yields undefined forever, and `p.v & MASK` yields 0 forever.
// Left uncorrected that means: the cannon smoke atlas and the large flash
// atlas (~13 MB of bake) NEVER draw, every cannon shot looks like a musket
// shot, and every puff/dust/ember on screen is the byte-identical shape 0.
// fxClassify() below recovers all three from fields the sim DOES set, and
// is a no-op the moment sim starts writing them properly.
const SMOKE_BIG_MAX = 1.2;        // sim: big 1.6s vs small 0.9s
const FLASH_BIG_SIZE = 6.5;       // sim: big 9 vs small 4
const GOLDEN_ANGLE = 2.399963229728653;

function fxClassify(p) {
  p.st = 1;
  // Bounded so `p.v * GOLDEN_ANGLE` stays small enough that the later
  // `| 0` rotation index never runs into ToInt32 wrapping.
  if (p.v === undefined) p.v = (fxVarCtr = (fxVarCtr + 1) & 0xffff);
  const k = p.kind;
  if (k === 'smoke') {
    if (p.big === undefined) p.big = p.max > SMOKE_BIG_MAX;
  } else if (k === 'flash') {
    if (p.big === undefined) p.big = p.size >= FLASH_BIG_SIZE;
    if (p.cls === undefined) p.cls = p.big ? 2 : 0;
    // The sim discards the shot vector it already computes, so the true
    // muzzle angle is unrecoverable here. A fixed fallback would point every
    // flash in an army due east — a far louder artifact over 400 simultaneous
    // flashes than an individually wrong 0.1s cone. Deal golden-angle
    // rotations so the volley reads as scattered fire, and delete this the
    // moment sim.js passes the (nx,ny) it already has.
    if (p.a === undefined) p.a = (p.v * GOLDEN_ANGLE) % 6.283185307179586;
  }
}

const BANK_DIV = 8;               // powder bank resolution = WORLD / 8
// 8-bit decay note: a per-frame multiplicative decay on an 8-bit surface stalls
// once dst*(1-k) rounds back to dst, i.e. below 0.5/k. A gentle per-frame decay
// therefore never dissipates at all (k=0.0012 stalls at 416/255 — nothing ever
// fades). Applying a LARGER decay LESS often decouples half-life from the
// residue floor: k=0.06 every 16 frames gives a ~3.0 s half-life with a floor
// of 8/255, which blitted at 0.50 alpha is ~1.5% screen opacity — below
// perceptual threshold, and what little remains reads as ground scorch exactly
// where the fighting was. Both constants are inlined as literal rgba strings at
// the use site so the runtime allocates no strings.
const BANK_DECAY_EVERY = 16;      // decay alpha 0.06, see fillStyle below
                                  // spill decay alpha 0.10 per frame

function buildParticleTextures() {
  if (fxTex) return fxTex;
  fxSeed = 0x9e3779b9;

  fxTex = {};

  // ---- smoke ------------------------------------------------------------
  fxTex.smoke = bakeAlphaSet(SMOKE_CELL, SMOKE_SHAPES, SMOKE_ALPHAS, 0.05, 0.60, 0.88,
    () => bakePuffMaster(SMOKE_CELL, MUSKET_SMOKE_CFG));
  fxTex.csmoke = bakeAlphaSet(CSMK_CELL, CSMK_SHAPES, CSMK_ALPHAS, 0.06, 0.76, 0.85,
    () => bakePuffMaster(CSMK_CELL, CANNON_SMOKE_CFG));

  // ---- dust -------------------------------------------------------------
  fxTex.dust = bakeAlphaSet(DUST_CELL, DUST_SHAPES, DUST_ALPHAS, 0.06, 0.62, 0.90,
    () => bakeDustMaster(DUST_CELL));

  // ---- muzzle flash, three size classes ---------------------------------
  fxTex.flash = [
    bakeRotAlphaSet(FLASH_CELLS[0], ROT, FLASH_ALPHAS, 0.24, 1.0,
      bakeFlashMaster(FLASH_CELLS[0], { spread: 0.30, sparks: 8 })),
    bakeRotAlphaSet(FLASH_CELLS[1], ROT, FLASH_ALPHAS, 0.24, 1.0,
      bakeFlashMaster(FLASH_CELLS[1], { spread: 0.34, sparks: 10 })),
    bakeRotAlphaSet(FLASH_CELLS[2], ROT, FLASH_ALPHAS, 0.24, 1.0,
      bakeFlashMaster(FLASH_CELLS[2], { spread: 0.40, sparks: 14 })),
  ];

  // ---- blood ------------------------------------------------------------
  fxTex.blood = bakeVarRotAlphaSet(BLOOD_CELL, BLOOD_VARS, ROT, BLOOD_ALPHAS, 0.30, 1.0,
    () => bakeBloodMaster(BLOOD_CELL));

  // ---- impact plume -----------------------------------------------------
  fxTex.dirt = bakeAlphaSet(DIRT_CELL, DIRT_VARS, DIRT_ALPHAS, 0.08, 0.95, 0.9,
    () => bakeDirtColumnMaster(DIRT_CELL));

  // ---- debris chips -----------------------------------------------------
  fxTex.debris = bakeAlphaSet(DEBRIS_CELL, DEBRIS_VARS, DEBRIS_ALPHAS, 0.25, 1.0, 1.0,
    () => bakeDebrisMaster(DEBRIS_CELL));

  // ---- embers -----------------------------------------------------------
  fxTex.ember = bakeAlphaSet(EMBER_CELL, EMBER_VARS, EMBER_ALPHAS, 0.15, 1.0, 1.0,
    () => bakeEmberMaster(EMBER_CELL));

  // ---- projectiles ------------------------------------------------------
  {
    const tex = fxCanvas(BALL_CELL * ROT, BALL_CELL * BALL_VARS);
    const g = tex.getContext('2d');
    const h = BALL_CELL * 0.5;
    for (let v = 0; v < BALL_VARS; v++) {
      const m = bakeBallMaster(BALL_CELL, BALL_CFGS[v]);
      for (let r = 0; r < ROT; r++) {
        g.save();
        g.translate(r * BALL_CELL + h, v * BALL_CELL + h);
        g.rotate(r * 6.283185307179586 / ROT);
        g.drawImage(m, -h, -h);
        g.restore();
      }
    }
    fxTex.ball = { tex, cell: BALL_CELL };
  }
  {
    const tex = fxCanvas(TORCH_CELL * ROT, TORCH_CELL);
    const g = tex.getContext('2d');
    const master = bakeTorchMaster(TORCH_CELL);
    for (let rotation = 0; rotation < ROT; rotation++) {
      g.save();
      g.translate(rotation * TORCH_CELL + TORCH_CELL * 0.5, TORCH_CELL * 0.5);
      g.rotate(rotation * Math.PI * 2 / ROT);
      g.drawImage(master, -TORCH_CELL * 0.5, -TORCH_CELL * 0.5);
      g.restore();
    }
    fxTex.torch = { tex, cell: TORCH_CELL };
  }
  fxTex.fire = bakeFireAtlas();
  fxTex.wallFire = bakeWallFireAtlas();
  // The stone parapet hides the base of a flame. On fabric and pitched
  // roofs feather that edge into the canvas once, at atlas resolution.
  const { tex, cell } = fxTex.wallFire;
  const veil = fxCanvas(tex.width, tex.height);
  const vg = fxCtx(veil);
  vg.drawImage(tex, 0, 0);
  vg.globalCompositeOperation = 'destination-in';
  const mask = vg.createLinearGradient(0, 0, 0, tex.height);
  for (let row = 0; row < FIRE_LEVELS; row++) {
    mask.addColorStop(row / FIRE_LEVELS, '#fff');
    mask.addColorStop((row + 0.71) / FIRE_LEVELS, '#fff');
    mask.addColorStop((row + 0.87) / FIRE_LEVELS, 'transparent');
  }
  vg.fillStyle = mask;
  vg.fillRect(0, 0, tex.width, tex.height);
  fxTex.circusFire = { tex: veil, cell, frames: fxTex.wallFire.frames };
  fxTex.villageFire = bakeVillageFlames();
  // Reuse the smoke erosion masks, with a charcoal tint for burning timber.
  const smoke = fxTex.csmoke;
  const soot = fxCanvas(smoke.tex.width, smoke.tex.height);
  const ink = fxCtx(soot);
  ink.drawImage(smoke.tex, 0, 0);
  ink.globalCompositeOperation = 'source-atop';
  ink.fillStyle = 'rgba(31,23,27,.79)';
  ink.fillRect(0, 0, soot.width, soot.height);
  fxTex.villageSmoke = { ...smoke, tex: soot };

  // ---- projectile ground shadow, indexed by arc height -------------------
  {
    const S = BSHADOW_CELL;
    const tex = fxCanvas(S * BSHADOW_STEPS, S);
    const g = tex.getContext('2d');
    for (let i = 0; i < BSHADOW_STEPS; i++) {
      const hgt = i / (BSHADOW_STEPS - 1);        // 0 = on the ground, 1 = apex
      const a = 0.36 * (1 - 0.55 * hgt);
      const rx = S * 0.42 * (1 - 0.40 * hgt);
      const cx = i * S + S * 0.5, cy = S * 0.5;
      const gr = g.createRadialGradient(cx, cy, 0, cx, cy, rx);
      gr.addColorStop(0, 'rgba(' + FX_SUN.shadowRGB + ',' + a.toFixed(3) + ')');
      gr.addColorStop(0.55, 'rgba(' + FX_SUN.shadowRGB + ',' + (a * 0.44).toFixed(3) + ')');
      gr.addColorStop(1, 'rgba(' + FX_SUN.shadowRGB + ',0)');
      g.fillStyle = gr;
      g.beginPath(); g.ellipse(cx, cy, rx, rx * FX_SUN.squash, 0, 0, 7); g.fill();
    }
    fxTex.ballShadow = { tex, cell: S, steps: BSHADOW_STEPS };
  }

  // ---- persistent-field stamps ------------------------------------------
  // Peak alphas are deliberately low: the bank must build over a sustained
  // firing line, not saturate off three shots. source-over accumulation means
  // n overlapping small stamps reach 1-(1-0.10)^n, so ~20 shots in one place
  // approaches an opaque bank, which is about one musket volley cycle.
  fxTex.bankStampSmall = bakeBankStamp(48, '236,232,220', 0.10);
  fxTex.bankStampBig = bakeBankStamp(64, '224,218,202', 0.24);
  fxTex.spillStamp = bakeSpillStamp(64);

  // ---- persistent fields ------------------------------------------------
  bankW = Math.ceil(WORLD.w / BANK_DIV);
  bankH = Math.ceil(WORLD.h / BANK_DIV);
  smokeBank = fxCanvas(bankW, bankH);
  smokeBankCtx = smokeBank.getContext('2d');
  smokeBankCtx.imageSmoothingQuality = 'high';
  bankScratch = fxCanvas(bankW, bankH);
  bankScratchCtx = bankScratch.getContext('2d');
  spillField = fxCanvas(bankW, bankH);
  spillCtx = spillField.getContext('2d');

  return fxTex;
}

// Call at the start of every battle so a rematch does not inherit last game's
// powder. Cheap: two clears of a 650x400 surface.
function resetEffectFields() {
  if (!smokeBank) return;
  smokeBankCtx.setTransform(1, 0, 0, 1, 0, 0);
  smokeBankCtx.globalCompositeOperation = 'source-over';
  smokeBankCtx.clearRect(0, 0, bankW, bankH);
  spillCtx.setTransform(1, 0, 0, 1, 0, 0);
  spillCtx.globalCompositeOperation = 'source-over';
  spillCtx.clearRect(0, 0, bankW, bankH);
  bankScratchCtx.setTransform(1, 0, 0, 1, 0, 0);
  bankScratchCtx.globalCompositeOperation = 'source-over';
  bankScratchCtx.clearRect(0, 0, bankW, bankH);
  bankDriftX = 0; bankDriftY = 0;
  fxFrame = 0;
  spillHot = 0;
  bankHot = 0;
  fxVarCtr = 0;
}

/* =============================================================================
   ==============================  RUNTIME  ====================================
   No ctx.filter, no ctx.shadowBlur, no gradient construction, no template
   literals, no per-particle globalAlpha below this line.
   ============================================================================= */

function stampBank(x, y, r, big) {
  const s = big ? fxTex.bankStampBig : fxTex.bankStampSmall;
  const d = r * 2 / BANK_DIV;
  smokeBankCtx.drawImage(s, x / BANK_DIV - d * 0.5, y / BANK_DIV - d * 0.5, d, d);
  // ~15s of decay after the last shot: five half-lives, which takes a fully
  // saturated bank below the 8-bit residue floor before the hard clear lands.
  bankHot = 900;
}

function stampSpill(x, y, r) {
  const d = r * 2 / BANK_DIV;
  spillCtx.drawImage(fxTex.spillStamp, x / BANK_DIV - d * 0.5, y / BANK_DIV - d * 0.5, d, d);
  spillHot = 40;
}

/*  fxBlitField — draw one of the WORLD/8 persistent fields, clipped to the
 *  camera frustum with a 9-argument source-rect drawImage.
 *
 *  The field is conceptually pinned to the destination rect
 *  (dx0, dy0, dw, dh) in WORLD space — normally (0, 0, WORLD.w, WORLD.h), but
 *  the rising pass deliberately offsets and oversizes it so the high smoke
 *  parallaxes against the ground-hugging copy.
 *
 *  Blitting the whole 6600x4200 destination and letting the canvas clip is
 *  correct but wasteful: Chrome still sets up the full sampling transform, and
 *  at zoom 0.9 on a 1920x1080 viewport the visible world rect is ~2133x1200,
 *  i.e. 15% of the field. Clipping the SOURCE as well means the upscale filter
 *  only ever touches texels that can reach the screen.
 */
function fxBlitField(ctx, field, a, dx0, dy0, dw, dh) {
  const m = BANK_DIV * 3;                 // ~3 field texels of slack
  const extents = rotatedViewHalfExtents(camera, cw, ch);
  let x0 = camera.x - extents.x - m;
  let x1 = camera.x + extents.x + m;
  let y0 = camera.y - extents.y - m;
  let y1 = camera.y + extents.y + m;
  const dx1 = dx0 + dw, dy1 = dy0 + dh;
  if (x0 < dx0) x0 = dx0;
  if (y0 < dy0) y0 = dy0;
  if (x1 > dx1) x1 = dx1;
  if (y1 > dy1) y1 = dy1;
  if (x1 - x0 < 1 || y1 - y0 < 1) return;
  const kx = bankW / dw, ky = bankH / dh;
  ctx.globalAlpha = a;
  ctx.drawImage(field,
    (x0 - dx0) * kx, (y0 - dy0) * ky, (x1 - x0) * kx, (y1 - y0) * ky,
    x0, y0, x1 - x0, y1 - y0);
  ctx.globalAlpha = 1;
}

/* --------------------------------------------------------------------------
   Renderer-side particle injection.

   sim.js only ever spawns 'smoke' and 'flash', and its integrator only grows
   'smoke'. Everything below therefore (a) marks itself `st: 1` so
   updateEffectFields does not re-seed the persistent fields from it, (b) deals
   its own `v` / `a` / `cls` so no atlas index is ever undefined, and (c) carries
   `grow` which the DRAW code applies for 'dust' and 'dirt' (see the air layer),
   because sim will not.

   These are one-shot bursts triggered by an event that already exists in the
   codebase, so the steady-state particle budget is unchanged.
   -------------------------------------------------------------------------- */

const FX_PART_CAP = 900;                  // mirror of sim.js PARTICLE_CAP

function fxPush(world, p) {
  const arr = world.particles;
  if (arr.length >= FX_PART_CAP) return;
  p.st = 1;
  p.v = (fxVarCtr = (fxVarCtr + 1) & 0x3fffffff);
  p.life = 0;
  arr.push(p);
}

function fxBurstDebris(world, x, y, n, spd, life, size) {
  for (let i = 0; i < n; i++) {
    const a = fxRand() * 6.283185307179586;
    const v = spd * (0.35 + fxRand() * 0.65);
    fxPush(world, {
      kind: 'debris', x, y,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.62 - v * 0.35,
      max: life * (0.7 + fxRand() * 0.6), size: size * (0.6 + fxRand() * 0.8), grow: 0,
    });
  }
}

/*  fxNoteDecal — call once per entry while render.js is draining
 *  world.pendingDecals, alongside paintDecal(d).
 *
 *  The decal list is the only place in the codebase where "something just died"
 *  is reported to the renderer, and it is currently used for one flat stamp and
 *  nothing else. Every kind here already exists in sim.js; none of this needs a
 *  sim change.
 */
function fxNoteDecal(world, d) {
  if (!fxTex) return;
  const x = d.x, y = d.y;
  switch (d.kind) {
    case 'ruin': {
      // A building coming down. This is the largest single visual event in the
      // game and it currently has no visual at all beyond a rubble stamp.
      // Scale the burst by footprint so a watch tower is not a town centre.
      const def = d.type ? BUILDING_TYPES[d.type] : null;
      const w = d.w || (def ? def.w : 80);
      const k = w / 100;
      stampBank(x, y, 40 * k, true);
      stampBank(x - w * 0.22, y + 6, 26 * k, true);
      stampBank(x + w * 0.22, y + 2, 26 * k, true);
      // a low ring of dust rolling outward from the footprint
      for (let i = 0; i < 7; i++) {
        const a = fxRand() * 6.283185307179586;
        const r = w * (0.10 + fxRand() * 0.34);
        fxPush(world, {
          kind: 'dust', x: x + Math.cos(a) * r, y: y + Math.sin(a) * r * 0.55 + 4,
          vx: Math.cos(a) * 26, vy: Math.sin(a) * 13 - 9,
          max: 1.9 + fxRand() * 1.1, size: 12 * k + fxRand() * 9, grow: 1.5,
        });
      }
      // the column of dust punched straight up out of the collapse
      fxPush(world, {
        kind: 'dirt', x, y: y + 4, vx: 0, vy: -14,
        max: 1.15, size: 20 * k, grow: 0.55,
      });
      fxBurstDebris(world, x, y, 9, 86, 1.0, 3.4 * k);
      if (typeof mmNoteEvent === 'function') mmNoteEvent(x, y, 2);
      break;
    }
    case 'crater': {
      // Roundshot striking the earth. explodeShell already spawns two puffs and
      // a flash; what it never had was the thrown earth that makes an impact
      // read as an impact rather than as a bloom.
      fxPush(world, {
        kind: 'dirt', x, y, vx: 0, vy: -6,
        max: 0.72, size: 15, grow: 0.75,
      });
      fxBurstDebris(world, x, y, 7, 120, 0.62, 2.4);
      for (let i = 0; i < 3; i++) {
        const a = fxRand() * 6.283185307179586;
        fxPush(world, {
          kind: 'ember', x, y,
          vx: Math.cos(a) * 70, vy: Math.sin(a) * 42 - 34,
          max: 0.34 + fxRand() * 0.22, size: 2.0 + fxRand() * 1.4, grow: 0,
        });
      }
      if (typeof mmNoteEvent === 'function') mmNoteEvent(x, y, 1);
      break;
    }
    case 'wreck': {
      // A gun going over: splintered carriage, no fireball.
      stampBank(x, y, 16, false);
      fxBurstDebris(world, x, y, 6, 72, 0.85, 2.8);
      fxPush(world, {
        kind: 'dust', x, y: y + 2, vx: 4, vy: -11,
        max: 1.3, size: 13, grow: 1.1,
      });
      if (typeof mmNoteEvent === 'function') mmNoteEvent(x, y, 0);
      break;
    }
    default: {
      // A man falling. The blood is baked into the corpse stamp itself, so all
      // that is wanted here is the minimap ping — the cheapest possible way to
      // answer "where is the fighting" without looking away from the field.
      if (typeof mmNoteEvent === 'function') mmNoteEvent(x, y, 0);
      break;
    }
  }
}

/*  updateEffectFields — O(1) in unit count.
 *  Decay, wind-drift, then drain the frame's stamp queue.
 */
function updateEffectFields(world) {
  fxFrame++;

  // --- decay -------------------------------------------------------------
  // Multiplicative destination-out decay on an 8-bit surface has a hard floor:
  // once dst*(1-k) rounds back to dst it stops decaying entirely, so BOTH
  // fields would otherwise keep a permanent residue everywhere anything ever
  // fired. The floor is faint, but on the additive spill field it is a warm
  // glow that never leaves, and on the bank it is haze that outlives the
  // battle. Each field therefore also gets a hard clear once it has gone
  // quiet long enough that nothing above the floor can still be present.
  if (bankHot > 0) {
    bankHot--;
    if ((fxFrame % BANK_DECAY_EVERY) === 0) {
      smokeBankCtx.globalCompositeOperation = 'destination-out';
      smokeBankCtx.fillStyle = 'rgba(0,0,0,0.06)';
      smokeBankCtx.fillRect(0, 0, bankW, bankH);
      smokeBankCtx.globalCompositeOperation = 'source-over';
    }
    if (bankHot === 0) smokeBankCtx.clearRect(0, 0, bankW, bankH);
  }
  if (spillHot > 0) {
    spillHot--;
    spillCtx.globalCompositeOperation = 'destination-out';
    spillCtx.fillStyle = 'rgba(0,0,0,0.1)';
    spillCtx.fillRect(0, 0, bankW, bankH);
    spillCtx.globalCompositeOperation = 'source-over';
    if (spillHot === 0) spillCtx.clearRect(0, 0, bankW, bankH);
  }

  // --- wind drift: whole-pixel self-blit, ~1 shift every 7 frames ---------
  bankDriftX += 0.145;
  bankDriftY -= 0.052;
  const dx = bankDriftX | 0;
  const dy = bankDriftY < 0 ? -((-bankDriftY) | 0) : (bankDriftY | 0);
  if (dx !== 0 || dy !== 0) {
    // Always consume the accumulator, even when the bank is cold, or it grows
    // without bound across a battle and the truncation stops producing 1px
    // steps.
    bankDriftX -= dx; bankDriftY -= dy;
  }
  if (bankHot > 0 && (dx !== 0 || dy !== 0)) {
    bankScratchCtx.clearRect(0, 0, bankW, bankH);
    bankScratchCtx.drawImage(smokeBank, 0, 0);
    smokeBankCtx.clearRect(0, 0, bankW, bankH);
    smokeBankCtx.drawImage(bankScratch, dx, dy);
  }

  // --- muzzle events for defensive-building projectiles ------------------
  // Economy-owned emplacements cannot call the simulator's private particle
  // helpers. Catch each new projectile here and give towers a compact powder
  // flash while the castle's embrasures receive full cannon smoke and light.
  // Mobile cannon are already served by fireCannon's smokePuff + flash.
  {
    const projs = world.projectiles;
    for (let i = 0; i < projs.length; i++) {
      const p = projs[i];
      if (p.fxSeen === 1) continue;
      p.fxSeen = 1;
      if (p.kind !== 'tower' && p.kind !== 'castle') continue;
      if (p.englishPort !== undefined) {
        const rotation = camera.rotation || 0;
        const muzzle = englishCastleMuzzle(p, rotation);
        const angle = castleShotAngle(p, muzzle, rotation, 0);
        // The cloud detaches and drifts after ignition. Keep the flash and
        // recoiling barrel on the facade itself, even during camera turns.
        for (let j = -1; j <= 1; j++) {
          const speed = j ? 24 : 42;
          fxPush(world, {
            kind: 'smoke', big: true, x: muzzle.x, y: muzzle.y,
            vx: Math.cos(angle + j * 0.48) * speed - Math.sin(rotation) * 16,
            vy: Math.sin(angle + j * 0.48) * speed - Math.cos(rotation) * 16,
            max: j ? 1.15 : 1.6, size: j ? 10 : 14, grow: j ? 15 : 20,
          });
        }
        continue;
      }
      const dx = p.tx - p.sx, dy = p.ty - p.sy;
      const castle = p.kind === 'castle';
      const distance = Math.max(1, Math.hypot(dx, dy));
      const nx = dx / distance, ny = dy / distance;
      stampSpill(p.sx, p.sy, castle ? 34 : 30);
      stampBank(p.sx, p.sy, castle ? 24 : 18, true);
      fxPush(world, {
        kind: 'flash', cls: 2, big: true,
        a: Math.atan2(dy, dx),
        x: p.sx, y: p.sy, vx: 0, vy: 0,
        max: castle ? 0.18 : 0.15, size: castle ? 9.4 : 7.4, grow: 0,
      });
      fxPush(world, {
        kind: 'smoke', big: true,
        x: p.sx, y: p.sy, vx: nx * 18, vy: ny * 8 - 11,
        max: castle ? 1.45 : 1.35, size: castle ? 6.0 : 5.3, grow: castle ? 11 : 10,
      });
      fxPush(world, {
        kind: 'smoke', big: false,
        x: p.sx - nx * 4, y: p.sy - ny * 4,
        vx: nx * 8 - ny * 4, vy: ny * 5 - 9,
        max: 0.92, size: 3.4, grow: 6.4,
      });
    }
  }

  // --- drain the queue sim pushed this tick ------------------------------
  const q = world.smokeStamps;
  if (q !== undefined && q.length) {
    for (let i = 0; i < q.length; i++) {
      const s = q[i];
      stampBank(s.x, s.y, s.r, s.big === true);
    }
    q.length = 0;
  }

  // --- Every particle is examined exactly ONCE in its lifetime: the first
  //     frame it is seen. Smoke seeds the powder bank, a flash seeds the light
  //     spill. Particles that sim already queued a stamp for carry nostamp.
  //     (Spec: sim initialises `st: 0` in the particle literal so this write
  //     never triggers a hidden-class transition.)
  const parts = world.particles;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.st) continue;
    fxClassify(p);
    if (p.nostamp === true) continue;
    const k = p.kind;
    if (k === 'smoke') {
      stampBank(p.x, p.y, p.big === true ? 34 : 15, p.big === true);
    } else if (k === 'flash') {
      stampSpill(p.x, p.y, p.cls === 2 ? 46 : p.cls === 1 ? 30 : 20);
    }
  }
}

/* -----------------------------------------------------------------------------
   drawSmokeUnder — THE GROUND PLANE.

   Call inside the world transform, AFTER the decal blit and BEFORE resource
   nodes and buildings. Everything drawn here lies flat on the board, so every
   object that stands on the board must be able to occlude it.

     1. field maintenance (decay, drift, stamp queue, muzzle events)
     2. ground litter          blood, debris          source-over
     3. projectile ground shadows                     source-over
     4. ground-hugging powder bank                    source-over (1 drawImage)

   Three fixed-size fills plus one clipped blit, plus one pass over the particle
   array. Cost is independent of unit count and of building count.
   -------------------------------------------------------------------------- */

function drawSmokeUnder(ctx, world, alpha) {
  if (!fxTex) return;
  updateEffectFields(world);

  const parts = world.particles;
  const np = parts.length;
  // Particles integrate at 30 Hz; back-extrapolate toward the previous sim
  // position so they do not judder against 60 Hz interpolated units.
  const back = (1 - (alpha === undefined ? 1 : alpha)) * FX_SIM_DT;

  // ---------------- 2. ground litter: blood + debris ----------------------
  {
    const bloodTex = fxTex.blood.tex, bc = fxTex.blood.cell;
    const debTex = fxTex.debris.tex, dc = fxTex.debris.cell;
    for (let i = 0; i < np; i++) {
      const p = parts[i];
      // Defensive: updateEffectFields classifies every particle on its first
      // frame, but a particle injected THIS frame by fxNoteDecal arrives with
      // st already set, and a caller could in principle skip the field pass.
      if (!p.st) fxClassify(p);
      const k = p.kind;
      if (k === 'blood') {
        const t = p.life / p.max;
        // hold full for the first 45% of life, then fall away
        let o = t < 0.45 ? 1 : 1 - (t - 0.45) * 1.8181818;
        if (o < 0) o = 0;
        let ai = (o * BLOOD_ALPHAS) | 0;
        if (ai >= BLOOD_ALPHAS) ai = BLOOD_ALPHAS - 1; else if (ai < 0) continue;
        // p.a may be absent (sim does not spawn blood yet); NaN|0 is 0, which
        // would point every spray the same way. Deal a varied angle instead.
        const ang = p.a !== undefined ? p.a : (p.v * GOLDEN_ANGLE) % 6.283185307179586;
        const r = ((ang * ROT_K + 16.5) | 0) & ROT_MASK;
        const row = (p.v & BLOOD_MASK) * BLOOD_ALPHAS + ai;
        const d = p.size * BLOOD_K;
        const x = p.x - p.vx * back, y = p.y - p.vy * back;
        ctx.drawImage(bloodTex, r * bc, row * bc, bc, bc,
          x - d * 0.5, y - d * 0.5, d, d);
      } else if (k === 'debris') {
        const t = p.life / p.max;
        let o = t < 0.7 ? 1 : 1 - (t - 0.7) * 3.3333333;
        if (o <= 0) continue;
        let ai = (o * DEBRIS_ALPHAS) | 0;
        if (ai >= DEBRIS_ALPHAS) ai = DEBRIS_ALPHAS - 1; else if (ai < 0) continue;
        const d = p.size * DEBRIS_K;
        const x = p.x - p.vx * back, y = p.y - p.vy * back;
        ctx.drawImage(debTex, ai * dc, (p.v & DEBRIS_MASK) * dc, dc, dc,
          x - d * 0.5, y - d * 0.5, d, d);
      }
    }
  }

  // ---------------- 3. projectile ground shadows --------------------------
  // MOVED here from drawEffects. These are cast ON THE GROUND, so they belong
  // under everything that stands on the ground — most visibly a building, whose
  // roof a passing roundshot's shadow used to slide straight across.
  {
    const projs = world.projectiles;
    const shTex = fxTex.ballShadow.tex, sc = fxTex.ballShadow.cell;
    for (let i = 0; i < projs.length; i++) {
      const p = projs[i];
      const kk = p.t / p.dur;
      const k = kk > 1 ? 1 : kk;
      const gx = p.sx + (p.tx - p.sx) * k;
      const gy = p.sy + (p.ty - p.sy) * k;
      // sim already computes the arc height; it used to throw it away, so the
      // shadow was a fixed ellipse and the whole two-second arc read as flat
      const hgt = Math.sin(Math.PI * k);
      let si = (hgt * BSHADOW_STEPS) | 0;
      if (si >= BSHADOW_STEPS) si = BSHADOW_STEPS - 1;
      const d = p.kind === 'tower' ? BSHADOW_D * 1.18 : BSHADOW_D;
      ctx.drawImage(shTex, si * sc, 0, sc, sc, gx - d * 0.5, gy - d * 0.5, d, d);
    }
  }

  // ---------------- 4. ground-hugging half of the powder bank -------------
  // Troops, farms and palisades wade INTO their own smoke rather than floating
  // on top of it. Skipped entirely once the field is provably clear.
  if (bankHot > 0) fxBlitField(ctx, smokeBank, 0.50, 0, 0, WORLD.w, WORLD.h);
}

function fireAnchor(seed, index) {
  let value = (seed + Math.imul(index + 1, 0x9e3779b1)) >>> 0;
  value ^= value >>> 16;
  value = Math.imul(value, 0x7feb352d) >>> 0;
  value ^= value >>> 15;
  return (value >>> 0) / 0xffffffff;
}

// Project the debris from the parapet into the same camera-facing frame as
// the masonry. The bounce starts exactly when the first arc meets the ground.
function drawWallRubble(ctx, wall, axis, seed, intensity, collapse, age) {
  if (!(age >= 0) || age > (collapse ? wall.duration : 0.84)) return;
  const count = collapse ? 26 : 4 + Math.floor(intensity * 6);
  const face = axis.x >= 0 ? 1 : -1;
  for (let i = 0; i < count; i++) {
    const offset = i * 7;
    const along = (fireAnchor(seed, offset) - 0.5) * wall.w * 0.94;
    const t = age - fireAnchor(seed, offset + 1) * (collapse ? 0.42 : 0.10);
    if (t < 0) continue;
    const height = WALL_WALK_ELEVATION * (0.65 + 0.38 * fireAnchor(seed, offset + 2));
    const lift = 7 + fireAnchor(seed, offset + 3) * 29;
    const gravity = 290;
    const impact = (lift + Math.sqrt(lift * lift + 2 * gravity * height)) / gravity;
    const landed = Math.max(0, t - impact);
    const elevation = t <= impact ? height + lift * t - gravity * t * t / 2
      : Math.max(0, 25 * landed - gravity * landed * landed / 2);
    const travel = Math.min(t, impact) + Math.min(0.21, landed) * 0.4;
    const across = face * (wall.h * 0.43 + travel * (8 + 35 * fireAnchor(seed, offset + 4)));
    const slide = along + (fireAnchor(seed, offset + 5) - 0.5) * 38 * travel;
    const x = axis.x * slide - axis.y * across;
    const y = axis.y * slide + axis.x * across;
    const size = (collapse ? 3.5 : 1.8) + fireAnchor(seed, offset + 6) * (collapse ? 6 : 3);
    ctx.save();
    ctx.globalAlpha *= Math.min(1, Math.max(0, ((collapse ? wall.duration : 0.84) - age) * 5));
    if (landed > 0 && landed < 0.45 && i % 2 === 0) {
      const dust = fxTex.dust, d = size * 3 + landed * 52;
      const alpha = Math.floor((1 - landed / 0.45) * (dust.alphas - 1));
      ctx.drawImage(dust.tex, alpha * dust.cell, i % dust.shapes * dust.cell, dust.cell, dust.cell,
        x - d / 2, y - d * 0.65, d, d * 0.75);
    }
    ctx.translate(x, y - elevation);
    ctx.rotate((i % 2 ? -1 : 1) * (0.24 + travel * (3 + i % 6)));
    ctx.fillStyle = '#514b41';
    ctx.fillRect(-size / 2, -size * 0.3, size, size * 0.65);
    ctx.fillStyle = '#a49a82';
    ctx.fillRect(-size / 2, -size * 0.3, size * 0.83, size * 0.23);
    ctx.fillStyle = '#716b5e';
    ctx.fillRect(-size / 2, -size * 0.07, size * 0.76, size * 0.34);
    ctx.restore();
  }
}

function drawCircusFire(ctx, world, building, profile, intensity) {
  const p = building.duration ? building.age / building.duration : 0;
  const completion = building.builtFraction ?? (building.complete ? 1 : building.progress);
  const facing = facadeFacing(building.rotation, camera.rotation);
  const level = Math.min(FIRE_LEVELS - 1, Math.floor(intensity * FIRE_LEVELS));
  const size = Math.min(95, 32 + profile.width * 0.16) * (0.58 + intensity * 0.74);
  ctx.save();
  ctx.translate(building.x, building.y);
  ctx.rotate(-(camera.rotation || 0));
  ctx.globalAlpha *= Math.max(0, Math.min(1, (1 - p) * 3.5, intensity * 3));
  const count = Math.ceil(intensity * profile.sockets.length);
  for (let i = 0; i < count; i++) {
    const point = circusFirePoint(profile, profile.sockets[i], p, completion);
    const phase = fireAnchor(building.fireSeed ?? building.id, i + 37);
    const clock = world.time * (0.82 + phase * 0.25) + phase * 8;
    const diameter = size * (0.78 + phase * 0.36);
    drawSiegeFlame(ctx, fxTex.circusFire, point.x * facing, point.y, diameter, level, phase, clock, i);
  }
  if (p > 0) {
    drawWallRubble(ctx, { w: profile.width, h: profile.depth * 0.48, duration: building.duration },
      { x: facing, y: 0 }, building.fireSeed ?? building.id, intensity, true, building.age);
  }
  // A low, spreading dust front at the moment the outer spans land.
  if (p > 0.42) {
    const dust = fxTex.dust;
    const t = (p - 0.42) / 0.58;
    const opacity = Math.floor(Math.sin(t * Math.PI) * (dust.alphas - 1));
    for (let i = -3; i <= 3; i++) {
      const d = size * (0.7 + t);
      ctx.drawImage(dust.tex, opacity * dust.cell, (i + 3) % dust.shapes * dust.cell,
        dust.cell, dust.cell, i * profile.width * (0.105 + t * 0.09) - d / 2, -d * 0.66, d, d);
    }
  }
  ctx.restore();
}

function drawWallSiege(ctx, world, fire, wall, intensity) {
  const axis = fortificationAxis(bdFortViewAngle(wall.orientation));
  const seed = wall.fireSeed ?? wall.id;
  const collapse = wall.duration > 0;
  const progress = collapse ? wall.age / wall.duration : 0;
  const fall = Math.max(0, (progress - 0.12) / 0.88);
  const level = Math.min(FIRE_LEVELS - 1, Math.floor(intensity * FIRE_LEVELS));
  const sites = wall.w < 60 ? 3 : 5;
  const count = Math.max(1, Math.ceil(sites * intensity));
  ctx.save();
  ctx.translate(wall.x, wall.y);
  ctx.rotate(-(camera.rotation || 0));
  ctx.save();
  ctx.globalAlpha *= Math.min(1, (1 - progress) * 4);
  for (let i = 0; i < count; i++) {
    // Visit separated positions first, then fill the gaps as damage spreads.
    const slot = (i * 2 + Math.floor(fireAnchor(seed, 12) * sites)) % sites;
    const along = ((slot + 0.3 + 0.4 * fireAnchor(seed, i)) / sites - 0.5) * wall.w;
    const across = wall.h * (fireAnchor(seed, i + 19) - 0.5) * 0.66;
    const x = axis.x * along - axis.y * across;
    const y = (axis.y * along + axis.x * across - WALL_WALK_ELEVATION) * (1 - 0.82 * fall)
      + wall.h * 0.32 * fall;
    const phase = fireAnchor(seed, i + 37);
    const clock = world.time * (0.82 + phase * 0.25) + phase * 8;
    const size = (24 + intensity * 24) * (0.78 + phase * 0.36);
    drawSiegeFlame(ctx, fire, x, y, size, level, phase, clock, i);
  }
  ctx.restore();
  const age = collapse ? wall.age : world.time - wall.wallChipAt;
  drawWallRubble(ctx, wall, axis, collapse ? seed : seed ^ Math.floor(wall.wallChipAt * 30),
    intensity, collapse, age);
  ctx.restore();
}

function drawSiegeFlame(ctx, fire, x, y, size, level, phase, clock, i) {
  const smoke = fxTex.csmoke;
  for (let k = 0; k < 2; k++) {
    const rise = (clock * 0.56 + k / 2) % 1;
    const d = size * (0.4 + rise * 0.95);
    const opacity = Math.floor(Math.sin(rise * Math.PI) * (smoke.alphas - 1) * 0.85);
    ctx.drawImage(smoke.tex, opacity * smoke.cell, (i + k) % smoke.shapes * smoke.cell,
      smoke.cell, smoke.cell, x - d / 2 + rise * 13, y - size * 0.22 - rise * 42 - d / 2, d, d);
  }
  for (let spark = 0; spark < 2; spark++) {
    const rise = (clock * 0.8 + spark * 0.51) % 1;
    ctx.fillStyle = rise < 0.5 ? '#ffcb74' : '#d97d43';
    const sparkX = x + rise * (9 + phase * 7) + Math.sin(rise * 9 + i + spark) * 2.8;
    ctx.fillRect(sparkX, y - size * 0.22 - rise * 33, 1.2 - rise * 0.7, 1.7 - rise);
  }
  const frame = Math.floor(clock * 20) % fire.frames;
  ctx.drawImage(fire.tex, frame * fire.cell, level * fire.cell, fire.cell, fire.cell,
    x - size / 2, y - size * 0.84, size, size);
}

function drawOttomanFire(ctx, world, building, frame, intensity, seed, level, scale) {
  const {sites, left, top, w, h} = frame;
  const progress = building.duration ? building.age/building.duration : 0;
  const facing = ottomanFacing(building.rotation, camera.rotation);
  const line = ottomanBuildLine(building.builtFraction ?? (building.complete ? 1 : building.progress));
  const count = Math.ceil(sites.length*intensity);
  ctx.save();
  ctx.translate(building.x, building.y);
  ctx.rotate(-(camera.rotation || 0));
  ctx.globalAlpha *= Math.min(1, (1-progress)*5, intensity*3);
  for (let i=0; i<count; i++) {
    const {u,v} = sites[i];
    const y = Math.max(line,v);
    const {drop,drift} = ottomanFall(progress,u,y,building.id);
    const phase = fireAnchor(seed, i+37);
    const clock = world.time*(.82+phase*.25)+phase*8;
    const size = (24+intensity*38)*(.8+phase*.4)*Math.min(1.6,w/230+.62);
    const px = (left+(u+drift)*w)*scale*facing, py = (top+(y+drop)*h)*scale;
    drawSiegeFlame(ctx, fxTex.wallFire, px, py, size, level, phase, clock, i);
    const smoke = fxTex.csmoke;
    const rise = (clock*.58)%1;
    const span = size*(.8+rise);
    const opacity = Math.floor(Math.sin(rise*Math.PI)*(smoke.alphas-1));
    ctx.drawImage(smoke.tex,opacity*smoke.cell,i%smoke.shapes*smoke.cell,smoke.cell,smoke.cell,
      px-span/2+rise*22,py-size*(.31+rise)-span*.5,span,span);
    if (intensity>.55) drawSiegeFlame(ctx,fxTex.wallFire,px-size*.126,py+size*.05,
      size*(.54+.26*phase),level,phase,clock*1.38,i);
  }
  if (progress) {
    drawWallRubble(ctx, {...building,w:w*scale,h:(top+h)*scale}, {x:1,y:0},
      seed, intensity, true, building.age);
  }
  ctx.restore();
}

function drawBuildingFireSprite(ctx, world, fire, building, intensity) {
  if (isWallSegmentType(building.type)) {
    drawWallSiege(ctx, world, fxTex.wallFire, building, intensity);
    return;
  }
  const level = Math.min(FIRE_LEVELS - 1, Math.floor(intensity * FIRE_LEVELS));
  const count = Math.max(2, Math.min(6, 2 + Math.floor(intensity * 5)));
  const seed = building.fireSeed || ((building.id || 1) * 2654435761) >>> 0;
  const visualScale = BUILDING_TYPES[building.type]?.visualScale || 1;
  const nation = building.nation || world.sides?.[building.side]?.nation;
  const circus = circusProfile(building, nation);
  if (circus) return drawCircusFire(ctx, world, building, circus, intensity);
  const frame = nation === 'ottoman' && getOttomanFrame(building);
  if (frame?.sites?.length) {
    drawOttomanFire(ctx, world, building, frame, intensity, seed, level, visualScale);
    return;
  }
  const sprite = getFacadeDamageSprite(building, nation);
  const facade = sprite?.facade;
  if (facade && (facade.sites || fireSites[facade.artKey])) {
    const scale = getBuildingPresentation(building.type, undefined, nation).visualScale;
    const facing = nation === 'england' ? facadeFacing(building.rotation, camera.rotation)
      : getHogwartsBuildingFacing(building.type, building.rotation, camera.rotation);
    ctx.save();
    ctx.translate(building.x, building.y);
    ctx.rotate(-(camera.rotation || 0));
    ctx.scale(scale * facing, scale);
    drawVillageFire(ctx, facade, building, world.time, intensity, fxTex.villageFire, fxTex.villageSmoke);
    ctx.restore();
    return;
  }
  const model = frontierProfile(building);
  const columns = sprite?.groundShadow?.columns;
  const scale = columns ? getBuildingPresentation(building.type, undefined, nation).visualScale : visualScale;
  const facing = model ? facadeFacing(building.rotation, camera.rotation)
    : columns ? getHogwartsBuildingFacing(building.type, building.rotation, camera.rotation) : 1;
  const fall = building.duration > 0 ? Math.max(0, (building.age / building.duration - 0.12) / 0.88) : 0;
  ctx.save();
  ctx.translate(building.x, building.y);
  ctx.rotate(-(camera.rotation || 0));
  for (let index = 0; index < count; index++) {
    const horizontal = model ? ((index * 0.618 + 0.5) % 1) - 0.5 : fireAnchor(seed, index * 3) - 0.5;
    const height = 0.22 + fireAnchor(seed, index * 3 + 1) * 0.92;
    const phase = fireAnchor(seed, index * 3 + 2) * FIRE_FRAMES;
    const frame = Math.floor(world.time * (8.2 + index * 0.37) + phase) % FIRE_FRAMES;
    const size = (model ? Math.min(2.1, 1 + model.width / 410) : 1) * (21 + level * 6) * (0.78 + fireAnchor(seed ^ 0xa5a5a5a5, index) * 0.42);
    const fraction = 0.5 + horizontal * (model ? 0.82 : 0.56);
    const column = columns && columns[Math.floor(fraction * columns.length)];
    if (model && columns && !column) continue;
    const x = column ? column.x * scale * facing : horizontal * building.w * 0.62 * scale;
    const sill = model ? column?.sill : column?.foot;
    const roof = model ? column?.lintel : column?.roof;
    const elevation = column
      ? (sill + (roof - sill) * (0.25 + height * 0.53)) * scale
      : -building.h * height * scale;
    let y = elevation * (1 - fall * 0.82) + building.h * fall * scale * 0.32;
    if (model && (building.duration || !building.complete)) {
      const height = model.width * model.h / model.w;
      const floor = height * (1 - model.base);
      const built = assembly(building.builtFraction ?? building.progress ?? 1);
      if (!built) continue;
      const v = Math.max(1 - built, model.base + elevation / height);
      const drop = building.duration ? collapseDrop(building.age / building.duration, fraction, v) : 0;
      y = Math.min(floor * (1 - Math.abs(fraction - 0.5)), (v + drop - model.base) * height);
    }
    if (model) {
      ctx.globalAlpha = Math.min(1, intensity * 3, building.duration ? 4 * (1 - building.age / building.duration) : 1);
      drawSiegeFlame(ctx, fxTex.wallFire, x, y, size * 1.28, level, phase / FIRE_FRAMES,
        world.time * (0.84 + index * 0.04) + phase, index);
      continue;
    }
    ctx.drawImage(fire.tex, frame * fire.cell, level * fire.cell, fire.cell, fire.cell,
      x - size * 0.5, y - size * 0.78, size, size);
  }
  ctx.restore();
}

function drawBuildingFires(ctx, world) {
  if (!fxTex?.fire) return;
  const fire = fxTex.fire;
  const extent = rotatedViewHalfExtents(camera, cw, ch);
  const visible = b => {
    const nation = b.nation || world.sides?.[b.side]?.nation;
    const pad = nation === 'england' || nation === 'ottoman' || nation === 'hogwarts' ? 440 : frontierProfile(b) ? frontierExtent(b) : 160;
    const reach = circusProfile(b, nation)?.height || 0;
    return Math.abs(b.x - camera.x) <= extent.x + Math.max(b.w, reach) + pad
      && Math.abs(b.y - camera.y) <= extent.y + Math.max(b.h, reach) + pad;
  };
  for (const building of world.buildings) {
    if (!building.alive || !building.ignited || !visible(building)) continue;
    if (!building.complete) {
      const nation = building.nation || world.sides?.[building.side]?.nation;
      if (!frontierProfile(building) && !circusProfile(building, nation) && !(nation === 'ottoman' && getOttomanFrame(building))
        && !getFacadeDamageSprite(building, nation)?.facade) continue;
    }
    const health = Math.max(0, building.hp / Math.max(1, building.maxHp));
    const suppression = building.repairing ? Math.min(0.9, (building.repairProgress || 0) * 0.9) : 0;
    drawBuildingFireSprite(ctx, world, fire, building, Math.min(1, 0.3 + (1 - health) * 0.9) * (1 - suppression));
  }
  for (const destruction of world.destructions || []) {
    if (!visible(destruction)) continue;
    drawBuildingFireSprite(ctx, world, fire, destruction,
      Math.max(0.35, 1 - destruction.age / destruction.duration * 0.65));
  }
}

/* -----------------------------------------------------------------------------
   drawEffects — THE AIR PLANE.

   Call inside the world transform, AFTER the unit pass. Everything here is
   above head height, so it correctly passes IN FRONT of buildings: powder smoke
   drifts across a barracks roof, it does not slide underneath the wall.

     1. air layer         dust, dirt plume, smoke    source-over
     2. rising powder bank                           source-over (1 drawImage)
     3. projectiles in flight                        source-over
     4. additive batch    spill field, flashes,      lighter
                          embers, tracers

   The ground half of the system now lives in drawSmokeUnder(); see the header.
   Exactly two globalCompositeOperation assignments per frame, regardless of how
   many particles are alive.
   -------------------------------------------------------------------------- */

// Tangent of the same screen-vertical arc used for the moving roundshot.
function castleShotAngle(p, muzzle, rotation, progress) {
  const slope = Math.PI * p.arc * Math.cos(Math.PI * progress);
  return Math.atan2(p.ty - muzzle.y - Math.cos(rotation) * slope,
    p.tx - muzzle.x - Math.sin(rotation) * slope);
}

function drawCastleDischarge(ctx, p, muzzle, rotation, age) {
  const angle = castleShotAngle(p, muzzle, rotation, 0);
  ctx.save();
  ctx.translate(muzzle.x, muzzle.y);
  ctx.rotate(angle);
  // Short brass-banded sleeve kicks back into the dark port and runs out.
  const kick = Math.min(1, age / 0.08) * Math.max(0, 1 - age / 0.42) ** 2;
  const tip = 12 - kick * 12;
  ctx.globalAlpha = Math.min(1, (0.46 - age) * 8);
  ctx.fillStyle = '#211c18';
  ctx.fillRect(-2, -3.8, tip + 3, 7.6);
  ctx.fillStyle = '#796552';
  ctx.fillRect(-2, -2.5, tip + 2, 2);
  ctx.fillStyle = '#bd9457';
  ctx.fillRect(tip - 2, -4, 2, 8);
  ctx.fillStyle = '#110e0b';
  ctx.beginPath(); ctx.ellipse(tip + 1, 0, 1.4, 3.5, 0, 0, 7); ctx.fill();
  if (age < 0.22) {
    const { tex, cell } = fxTex.flash[2];
    const fade = 1 - age / 0.22;
    const row = Math.min(FLASH_ALPHAS - 1, Math.floor(Math.sqrt(fade) * FLASH_ALPHAS));
    const size = 90 + 42 * fade;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = Math.min(1, fade * 3);
    ctx.drawImage(tex, 0, row * cell, cell, cell, 13 - size / 2, -size / 2, size, size);
  }
  ctx.restore();
}

function drawEffects(ctx, world, alpha) {
  if (!fxTex) return;
  const rotation = camera.rotation || 0, sin = Math.sin(rotation), cos = Math.cos(rotation);

  const parts = world.particles;
  const np = parts.length;
  // Particles are integrated at 30 Hz; back-extrapolate toward the previous
  // sim position so they do not judder against 60 Hz interpolated units.
  const back = (1 - alpha) * FX_SIM_DT;

  // ========================== 1. air layer ================================
  {
    const smTex = fxTex.smoke.tex, smc = fxTex.smoke.cell;
    const csTex = fxTex.csmoke.tex, csc = fxTex.csmoke.cell;
    const duTex = fxTex.dust.tex, duc = fxTex.dust.cell;
    const diTex = fxTex.dirt.tex, dic = fxTex.dirt.cell;
    for (let i = 0; i < np; i++) {
      const p = parts[i];
      const k = p.kind;
      if (k === 'smoke') {
        const t = p.life / p.max;
        const s = 1 - t;
        if (s <= 0) continue;
        // birth ramp over the first 12% of life so puffs do not pop in at full
        // opacity, then a slow square-root falloff so the bank lingers
        let birth = t * 8.3333333;
        if (birth > 1) birth = 1;
        const o = birth * Math.sqrt(s);
        const d = p.size * SMOKE_K;
        const x = p.x - p.vx * back, y = p.y - p.vy * back;
        if (p.big === true) {
          let ai = (o * CSMK_ALPHAS) | 0;
          if (ai >= CSMK_ALPHAS) ai = CSMK_ALPHAS - 1; else if (ai < 0) continue;
          ctx.drawImage(csTex, ai * csc, (p.v & CSMK_MASK) * csc, csc, csc,
            x - d * 0.5, y - d * 0.5, d, d);
        } else {
          let ai = (o * SMOKE_ALPHAS) | 0;
          if (ai >= SMOKE_ALPHAS) ai = SMOKE_ALPHAS - 1; else if (ai < 0) continue;
          ctx.drawImage(smTex, ai * smc, (p.v & SMOKE_MASK) * smc, smc, smc,
            x - d * 0.5, y - d * 0.5, d, d);
        }
      } else if (k === 'dust') {
        const t = p.life / p.max;
        const s = 1 - t;
        if (s <= 0) continue;
        let birth = t * 10;
        if (birth > 1) birth = 1;
        const o = birth * s * (0.55 + 0.45 * s);
        let ai = (o * DUST_ALPHAS) | 0;
        if (ai >= DUST_ALPHAS) ai = DUST_ALPHAS - 1; else if (ai < 0) continue;
        // sim.js's integrator only grows 'smoke', so dust would otherwise hang
        // at a constant radius and read as a decal rather than as an expanding
        // cloud. Apply the growth in the draw, where it costs one multiply.
        const d = p.size * DUST_K * (1 + (p.grow !== undefined ? p.grow : 0) * t);
        const x = p.x - p.vx * back, y = p.y - p.vy * back;
        ctx.drawImage(duTex, ai * duc, (p.v & DUST_MASK) * duc, duc, duc,
          x - d * 0.5, y - d * 0.5, d, d);
      } else if (k === 'dirt') {
        const t = p.life / p.max;
        const s = 1 - t;
        if (s <= 0) continue;
        let birth = t * 12;
        if (birth > 1) birth = 1;
        const o = birth * Math.sqrt(s) * s;
        let ai = (o * DIRT_ALPHAS) | 0;
        if (ai >= DIRT_ALPHAS) ai = DIRT_ALPHAS - 1; else if (ai < 0) continue;
        const d = p.size * DIRT_K * (1 + (p.grow !== undefined ? p.grow : 0) * t);
        const x = p.x - p.vx * back, y = p.y - p.vy * back;
        // anchored at the base: the column grows upward out of the impact
        ctx.drawImage(diTex, ai * dic, (p.v & DIRT_MASK) * dic, dic, dic,
          x - d * 0.5, y - d * 0.93, d, d);
      }
    }
  }

  // ================= 2. the rising half of the powder bank ================
  // Slightly larger and offset up-screen, so it parallaxes against the ground-
  // hugging copy drawSmokeUnder already laid behind the troops. The offset is
  // baked into the destination rect and fxBlitField maps the source through it,
  // so the frustum clip stays exact.
  if (bankHot > 0) {
    fxBlitField(ctx, smokeBank, 0.44, -7, -16, WORLD.w + 14, WORLD.h + 32);
  }

  // ================= 3. projectiles in flight =============================
  {
    const projs = world.projectiles;
    const bTex = fxTex.ball.tex, bc = fxTex.ball.cell;
    const tTex = fxTex.torch.tex, tc = fxTex.torch.cell;
    for (let i = 0; i < projs.length; i++) {
      const p = projs[i];
      let ix = p.px + (p.x - p.px) * alpha;
      let iy = p.py + (p.y - p.py) * alpha;
      // heading from the last sim position gives the motion-streak angle
      let vx = p.x - p.px, vy = p.y - p.py;
      if (vx === 0 && vy === 0) { vx = p.tx - p.sx; vy = p.ty - p.sy; }
      if (p.sourceElevation !== undefined) {
        const dz = p.elevation - p.previousElevation;
        const lift = p.previousElevation + alpha * dz;
        const k = Math.min(1, p.t / p.dur);
        const dk = k - p.previousProgress;
        const wand = p.wandHeading === undefined ? 0 : WITCH_WAND_REACH * witchScreenFacing(
          Math.cos(p.wandHeading + rotation), Math.sin(p.wandHeading + rotation));
        const side = wand * (1 - p.previousProgress - alpha * dk);
        ix += cos * side - sin * lift;
        iy -= sin * side + cos * lift;
        vx -= cos * wand * dk + sin * dz;
        vy += sin * wand * dk - cos * dz;
      }
      if (p.englishPort !== undefined) {
        const muzzle = englishCastleMuzzle(p, rotation);
        const prev = p.previousProgress || 0;
        const k = prev + (p.t / p.dur - prev) * Math.max(0, alpha);
        const age = k * p.dur;
        if (age < 0.46) drawCastleDischarge(ctx, p, muzzle, rotation, age);
        const lift = Math.sin(Math.PI * k) * p.arc;
        const x = muzzle.x + (p.tx - muzzle.x) * k - sin * lift;
        const y = muzzle.y + (p.ty - muzzle.y) * k - cos * lift;
        const heading = castleShotAngle(p, muzzle, rotation, k);
        const frame = ((heading * ROT_K + 16.5) | 0) & ROT_MASK;
        const size = 42;
        ctx.drawImage(bTex, frame * bc, 0, bc, bc, x - size / 2, y - size / 2, size, size);
        continue;
      }
      const r = ((Math.atan2(vy, vx) * ROT_K + 16.5) | 0) & ROT_MASK;
      if (p.kind === 'arcane' || p.kind === 'spectral'
          || p.kind === 'nightmare' || p.kind === 'cotton_candy'
          || p.kind === 'plasma' || p.kind === 'ion') {
        const distance = Math.max(1, Math.hypot(vx, vy));
        const nx = vx / distance, ny = vy / distance;
        const visual = SPECIAL_PROJECTILE_VISUALS[p.kind];
        ctx.save();
        ctx.globalCompositeOperation = visual.shape === 'nightmare' ? 'source-over' : 'lighter';
        ctx.strokeStyle = visual.shell;
        ctx.lineWidth = visual.shape === 'spun_sugar' ? 5.2
          : visual.shape === 'nightmare' ? 4.8 : visual.shape === 'discharge' ? 7 : 3.6;
        ctx.globalAlpha = 0.72;
        ctx.beginPath();
        ctx.moveTo(ix - nx * visual.trail, iy - ny * visual.trail);
        ctx.lineTo(ix, iy);
        ctx.stroke();
        ctx.strokeStyle = visual.core;
        ctx.lineWidth = visual.shape === 'spun_sugar' ? 1.8
          : visual.shape === 'nightmare' ? 1.35 : visual.shape === 'discharge' ? 2.1 : 1.45;
        ctx.globalAlpha = 0.94;
        ctx.beginPath();
        ctx.moveTo(ix - nx * (visual.trail * 0.72), iy - ny * (visual.trail * 0.72));
        ctx.lineTo(ix, iy);
        ctx.stroke();
        ctx.fillStyle = visual.shell;
        ctx.globalAlpha = 0.58;
        const radius = visual.shape === 'spun_sugar' ? 8 : visual.shape === 'nightmare' ? 6.5
          : visual.shape === 'discharge' ? 7.5
          : p.kind === 'spectral' ? 5.5 : 4.5;
        ctx.beginPath(); ctx.arc(ix, iy, radius, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = visual.core;
        ctx.globalAlpha = 0.94;
        ctx.beginPath(); ctx.arc(ix - nx * 1.5, iy - ny * 1.5, radius * 0.42, 0, Math.PI * 2); ctx.fill();
        if (visual.shape === 'orb') {
          const px = -ny, py = nx;
          for (let bead = 1; bead <= 3; bead++) {
            const back = bead * 7;
            ctx.globalAlpha = 0.34 / bead;
            ctx.fillStyle = visual.shell;
            ctx.beginPath();
            ctx.ellipse(ix - nx * back, iy - ny * back, 4.2 / bead, 2.5 / bead,
              Math.atan2(ny, nx), 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.globalAlpha = 0.72;
          ctx.strokeStyle = '#9eeeff';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.ellipse(ix, iy, 7.5, 4.6, Math.atan2(ny, nx), 0, Math.PI * 2);
          ctx.stroke();
          ctx.globalAlpha = 0.3;
          ctx.strokeStyle = '#4ad5ff';
          ctx.beginPath();
          ctx.moveTo(ix - nx * 12 + px * 4, iy - ny * 12 + py * 4);
          ctx.lineTo(ix - nx * 4 - px * 3, iy - ny * 4 - py * 3);
          ctx.stroke();
        } else if (visual.shape === 'discharge') {
          const px = -ny, py = nx;
          ctx.lineWidth = 1.35;
          ctx.strokeStyle = '#a9c4ff';
          for (const side of [-1, 1]) {
            ctx.globalAlpha = 0.7;
            ctx.beginPath();
            ctx.moveTo(ix - nx * 34, iy - ny * 34);
            ctx.lineTo(ix - nx * 24 + px * 4 * side, iy - ny * 24 + py * 4 * side);
            ctx.lineTo(ix - nx * 13 - px * 3 * side, iy - ny * 13 - py * 3 * side);
            ctx.lineTo(ix, iy);
            ctx.stroke();
          }
          for (const ring of [8, 12]) {
            ctx.globalAlpha = ring === 8 ? 0.78 : 0.38;
            ctx.strokeStyle = ring === 8 ? '#d6e5ff' : '#6d83ff';
            ctx.lineWidth = ring === 8 ? 1.4 : 2.2;
            ctx.beginPath();
            ctx.ellipse(ix - nx * 3, iy - ny * 3, ring * 0.45, ring,
              Math.atan2(ny, nx), 0, Math.PI * 2);
            ctx.stroke();
          }
        } else if (visual.shape === 'nightmare') {
          const px = -ny, py = nx;
          ctx.fillStyle = '#24171c';
          for (let lobe = 1; lobe <= 5; lobe++) {
            const back = lobe * 6.2;
            const sway = Math.sin((p.x + p.y) * 0.025 + lobe * 2.1) * (2 + lobe * 0.45);
            ctx.globalAlpha = 0.26 - lobe * 0.025;
            ctx.beginPath();
            ctx.ellipse(ix - nx * back + px * sway, iy - ny * back + py * sway,
              5.8 + lobe * 0.7, 3.2 + lobe * 0.5, Math.atan2(ny, nx), 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = '#c33a3f';
          ctx.lineWidth = 0.9;
          for (const side of [-1, 1]) {
            ctx.globalAlpha = 0.55;
            ctx.beginPath();
            ctx.moveTo(ix - nx * 29, iy - ny * 29);
            ctx.lineTo(ix - nx * 19 + px * 3 * side, iy - ny * 19 + py * 3 * side);
            ctx.lineTo(ix - nx * 9 - px * 2 * side, iy - ny * 9 - py * 2 * side);
            ctx.lineTo(ix, iy);
            ctx.stroke();
          }
          ctx.globalAlpha = 0.48;
          ctx.strokeStyle = '#64101d';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.ellipse(ix - nx * 2, iy - ny * 2, 8.2, 5.1,
            Math.atan2(ny, nx), 0, Math.PI * 2);
          ctx.stroke();
        } else if (visual.shape === 'spun_sugar') {
          const px = -ny, py = nx;
          ctx.strokeStyle = '#f7c8d9';
          ctx.lineWidth = 0.85;
          for (let strand = 0; strand < 4; strand++) {
            const back = 5 + strand * 7;
            const side = strand % 2 === 0 ? 1 : -1;
            ctx.globalAlpha = 0.72 - strand * 0.1;
            ctx.beginPath();
            ctx.ellipse(ix - nx * back + px * side * 1.8, iy - ny * back + py * side * 1.8,
              5.5 + strand, 2.4 + strand * 0.55, Math.atan2(ny, nx) + strand * 0.18,
              0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.fillStyle = '#efd2dc';
          for (let wisp = 1; wisp <= 4; wisp++) {
            const back = wisp * 6.5;
            const sway = Math.cos((p.x - p.y) * 0.02 + wisp * 1.7) * 3;
            ctx.globalAlpha = 0.18;
            ctx.beginPath();
            ctx.arc(ix - nx * back + px * sway, iy - ny * back + py * sway,
              3.5 + wisp * 0.65, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        if (p.kind === 'spectral') {
          ctx.strokeStyle = '#9ff7ff';
          ctx.globalAlpha = 0.68;
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.arc(ix - nx * 5, iy - ny * 5, 8, -1.2, 2.2);
          ctx.stroke();
        }
        ctx.restore();
        continue;
      }
      if (p.kind === 'torch') {
        ctx.drawImage(tTex, r * tc, 0, tc, tc,
          ix - TORCH_D * 0.5, iy - TORCH_D * 0.5, TORCH_D, TORCH_D);
        continue;
      }
      const row = p.kind === 'tower' ? 1 : 0;
      const diameter = p.kind === 'tower' ? TOWER_BALL_D : BALL_D;
      ctx.drawImage(bTex, r * bc, row * bc, bc, bc,
        ix - diameter * 0.5, iy - diameter * 0.5, diameter, diameter);
    }
  }

  // ==================== 4. additive batch =================================
  ctx.globalCompositeOperation = 'lighter';

  // muzzle-flash light spilling onto the ground — one drawImage buys
  // "the volley line lights up the field it is standing on"
  if (spillHot > 0) fxBlitField(ctx, spillField, 0.32, 0, 0, WORLD.w, WORLD.h);

  const flashSets = fxTex.flash;
  const emTex = fxTex.ember.tex, emc = fxTex.ember.cell;
  let tracers = 0;
  for (let i = 0; i < np; i++) {
    const p = parts[i];
    const k = p.kind;
    if (k === 'flash') {
      const s = 1 - p.life / p.max;
      if (s <= 0) continue;
      const o = Math.sqrt(s);
      let ai = (o * FLASH_ALPHAS) | 0;
      if (ai >= FLASH_ALPHAS) ai = FLASH_ALPHAS - 1; else if (ai < 0) continue;
      const cls = p.cls !== undefined ? p.cls : (p.big === true ? 2 : 0);
      const set = flashSets[cls];
      const c = set.cell;
      const r = p.a !== undefined ? ((p.a * ROT_K + 16.5) | 0) & ROT_MASK : 0;
      const d = p.size * FLASH_K;
      const side = p.wandHeading === undefined ? 0 : WITCH_WAND_REACH * witchScreenFacing(
        Math.cos(p.wandHeading + rotation), Math.sin(p.wandHeading + rotation));
      const lift = p.elevation || 0;
      ctx.drawImage(set.tex, r * c, ai * c, c, c,
        p.x + cos * side - sin * lift - d * 0.5, p.y - sin * side - cos * lift - d * 0.5, d, d);
    } else if (k === 'ember') {
      const s = 1 - p.life / p.max;
      if (s <= 0) continue;
      const o = s * s;
      let ai = (o * EMBER_ALPHAS) | 0;
      if (ai >= EMBER_ALPHAS) ai = EMBER_ALPHAS - 1; else if (ai < 0) continue;
      const d = p.size * EMBER_K;
      const x = p.x - p.vx * back, y = p.y - p.vy * back;
      ctx.drawImage(emTex, ai * emc, (p.v & EMBER_MASK) * emc, emc, emc,
        x - d * 0.5, y - d * 0.5, d, d);
    } else if (k === 'tracer') {
      tracers++;
    }
  }

  // Tracers: one batched path, one stroke, regardless of how many are alive.
  // Cheaper than a sprite per streak and the geometry stays exact.
  if (tracers > 0) {
    ctx.strokeStyle = 'rgba(255,246,214,0.45)';
    ctx.lineWidth = 1.1 / camera.zoom;
    ctx.beginPath();
    for (let i = 0; i < np; i++) {
      const p = parts[i];
      if (p.kind !== 'tracer') continue;
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.ex, p.ey);
    }
    ctx.stroke();
  }

  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
}
export { setEffectsCamera, setEffectsView, buildParticleTextures,
         resetEffectFields, fxNoteDecal, drawSmokeUnder, drawBuildingFires, drawEffects };
