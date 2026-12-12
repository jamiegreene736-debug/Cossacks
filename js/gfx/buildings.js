import { zoomStamp } from '../render-performance.js';
import { PIRATE_PORT, drawDockWisps, drawPirateLife } from './pirate-village.js';

import { FRONTIER, frontierFireSites, drawWelders, drawFrontierLife, drawImpactDust } from './frontier.js';
// Settlement art: buildings, foundations, farms and resource nodes as
// painted terrain pieces on the same board the troops stand on.
// Building stamps are baked once per (type|side|nation|variant) and then
// blitted, so the runtime cost is one drawImage per building. Foundations
// stay immediate-mode because construction progress is continuous and
// baking would quantise the one value the art exists to show.
import { CIRCUS_BUILDINGS, circusProfile, circusLift, drawCircusCollapse } from './circus-buildings.js';
import {
  TOWER_RISE, ottomanBase, ottomanFacing, ottomanWidth, drawOttomanTower, finishOttomanFacade,
  ottomanFireSites, drawOttomanSite, drawOttomanCollapse, ottomanBuildLine,
} from './ottoman-village.js';
import { britishLots, britishSites, towerRise, finishBritishArt, drawBritishLife, drawHoist } from './british-village.js';
import { drawVillageLife, drawRisingCourses, constructionHeight } from './hogwarts-village.js';
import { bakeScorch, drawFallingMasonry } from './hogwarts-damage.js';
import { drawHogwartsShadow, registerHogwartsShadow, resetHogwartsShadows } from './hogwarts-shadows.js';
import { GATE_ARCH, GATE_GALLERY, gateArchLip, gateGrilleBottom, gatehouseDrums } from './gatehouse-geometry.js';
import { BUILDING_TYPES, NATIONS } from '../config.js';
import {
  fortificationAxis, fortificationInteriorSide,
  gateDeckElevation, GATE_WALK_ELEVATION, getGateOpenProgress, isFortificationType,
  isWallSegmentType, normalizeFortificationOrientation, stairLandingLength, stairOpening, WALL_STAIR_GEOMETRY, WALL_WALK_ELEVATION, WALL_WALK_HALF_WIDTH,
} from '../fortifications.js';
import {
  classifyWallKitTopology, wallKitWorldUvOrigin, WALL_KIT_SEAM_OVERLAP,
} from '../wall-kit.js';
import { viewMirrorsHorizontalFacing } from '../camera.js';
import { redTreeArt } from './tree-preview.js';
import { resourceTreeLayout, getResourceVisualProfile } from '../resource-visuals.js';
import { COUNTRY_TREE_ROOT_X, COUNTRY_TREE_ROOT_Y, getProductionArt } from './art-assets.js';
import { drawDairyHerd } from './dairy-herd.js';
import { drawFieldBand, drawFieldConstruction, drawFieldSoil, getFieldCropBands, resetFieldArt } from './fields.js';
import { drawWallStairMasonry, STAIR_RAIL_HEIGHT, wallStairCoverBounds } from './wall-stairs.js';

function portModel(nation, type) {
  return nation === 'pirates' ? PIRATE_PORT[type] : nation === 'starwars' && FRONTIER[type];
}

let ctx = null;
let camera = { zoom: 1 };

function setBuildingRefs(refs) {
  if (refs.ctx) ctx = refs.ctx;
  if (refs.camera) camera = refs.camera;
}

/* ============================================================================
   COSSACKS: LINE OF FIRE  —  SETTLEMENT PAINTER
   Subsystem: drawResourceNode / drawFarm / drawFoundation /
              drawCompleteBuilding / drawBuilding
   Direction: KRIEGSSPIEL TABLE — painted terrain pieces on a modelled board
              under one warm gallery photoflood, up and to the left.

   THE ONE IDEA: a building is a scenery piece on the same diorama board the
   troops stand on. Same lamp, same acrylic ramp, same material-tinted lining,
   same cool-violet contact shadow. If the men are painted miniatures and the
   ground is flocked board, a town centre cannot be four flat fillRects.

   PERFORMANCE DECISION — BAKE, DO NOT DRAW LIVE. Reasoning in full at
   section 8; the short version is that these painters cost 400-900 canvas ops
   each and construct gradients, so running them per building per frame would
   put ~40,000 ops and hundreds of gradient allocations into draw(). Baking
   also buys the 8-way lining dilation and the whole-piece light passes, which
   are simply not expressible in immediate mode. Cache keys are exact, the
   caches are lazy, and the runtime path becomes ONE drawImage per building.

   All helpers are prefixed `bd` so this fragment can be spliced into
   render.js alongside the infantry / terrain painters without collision.
   ========================================================================== */


/* ---------------------------------------------------------------------------
   0. THE ONE SUN + THE PALETTE
   Values copied verbatim from terrain.js so a building is lit by exactly the
   lamp that lit the ground it stands on. Nothing here invents a light.
   ------------------------------------------------------------------------ */

// Bake oversampling. The settlement is the player's visual reward for growing
// an economy, so it gets the same 4x source density as the miniature atlas.
// At input.js's 2.5x zoom ceiling and a 2x display, this retains the 0.45-0.8
// world-pixel joints, nails, leadwork and patina marks instead of smearing them
// through a 2.5x bitmap upscale. A lazy cache keeps the practical footprint
// bounded: only placed building types are baked, while damage and mill frames
// appear on demand. A town-centre surface is about 3 MB and a normal settlement
// remains comfortably below a modern browser's graphics-memory budget.
// Resource nodes share that 4x density: oak/birch/pine frames and berry stamps
// must survive the same close inspection zoom as the town beside them.
const BD_SCALE     = 4;
const BD_RES_SCALE = 4;
const BD_MILL_FRAMES = 8;
let bdFortificationMaterialKey = 'englishFortificationMasonry';

const bdSUN = {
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

// THE PAINTED BASE RIM colours. A building does not stand on a base, so the
// side colour is carried on banners, pennants, door lintels and a side-tinted
// trodden apron at the footing instead. Same two hues as the unit bases, so
// field and minimap agree.
const BD_SIDE = [
  { rim: '#3E78B8', lit: '#6FA3DC' },   // side 0 — Prussian blue
  { rim: '#B8483E', lit: '#DC7A6F' },   // side 1 — oxide red
  { rim: '#4FAE8B', lit: '#7CD9B4' },   // side 2 — allied green
  { rim: '#C67A2F', lit: '#E5A35F' },   // side 3 — rival ochre
  { rim: '#7365D6', lit: '#A39BFF' },   // side 4 — allied violet
];

// Board palette, from terrain.js. PALETTE LAW: nothing painted onto the ground
// plane (aprons, spoil heaps, farm soil, scree) exceeds 27% HSL saturation.
const BT = {
  TURF_DEEP:    '#39422B',
  TURF_SHADE:   '#4B5535',
  TURF_MID:     '#77804A',
  TURF_LIT:     '#98A25C',
  STRAW:        '#BFA867',
  STRAW_LIGHT:  '#D6C48C',
  EARTH:        '#7A5F3E',
  EARTH_LIGHT:  '#A08059',
  EARTH_DARK:   '#4A3826',
  MUD:          '#634E33',
  ROAD_BED:     '#8A7350',
  SCRUB_COOL:   '#5E6E5C',
  ROCK:         '#8A8578',
  ROCK_LIGHT:   '#B5B0A0',
  ROCK_DARK:    '#57544B',
  FOLIAGE_DEEP: '#25331F',
  FOLIAGE_BASE: '#37492C',
  FOLIAGE_LIT:  '#576B37',
  FOLIAGE_EDGE: '#7E8F46',
  TRUNK:        '#4A3B2C',
  TRUNK_LIT:    '#6E5940',
  TRUNK_DARK:   '#2B2118',
};

// Building materials. Timber-framed plaster, thatch, tile, quarried stone —
// the vernacular a 1:72 European board is modelled in.
const BMAT = {
  PLASTER:     '#C6BCA2',   // limewashed daub panel
  PLASTER_WARM:'#CFC2A0',
  TIMBER:      '#5E4A34',   // oak framing, weathered
  TIMBER_DARK: '#3E3122',
  LOG:         '#7A6144',   // stacked-log walling (lumber camp)
  THATCH:      '#B39A5E',   // straw thatch
  THATCH_OLD:  '#8E7A4A',
  TILE:        '#8A5A46',   // clay pantile
  SLATE:       '#5A6068',   // slate / lead
  SHINGLE:     '#6B5942',   // split wooden shingle
  STONE:       '#9A9384',   // dressed ashlar
  STONE_ROUGH: '#867E70',   // rubble footing
  BRICK:       '#8C5642',   // chimney and furnace stack
  BRICK_RED:   '#9B5544',   // Georgian colonial red brick
  CLAPBOARD:   '#D2C8AE',   // painted colonial weatherboard
  LIMESTONE:   '#C0B9A8',   // columns, quoins, sills and civic trim
  DOOR:        '#4A3A28',
  GLASS:       '#3A4650',   // small leaded panes
  IRON:        '#4E535A',
  FORGE:       '#E07A2A',   // furnace glow — the one saturated non-team colour
  CANVAS:      '#C9BFA4',
};

const BD_TAU = 6.2831853;


/* ---------------------------------------------------------------------------
   1. COLOUR ARITHMETIC — the acrylic ramp, identical to terrain.js's
   ------------------------------------------------------------------------ */

function bdClamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

function bdRGB(hex) {
  const s = hex.charCodeAt(0) === 35 ? hex.slice(1) : hex;
  const n = parseInt(s, 16);
  if (s.length === 3) {
    return [((n >> 8) & 15) * 17, ((n >> 4) & 15) * 17, (n & 15) * 17];
  }
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function bdHex(r, g, b) {
  const ri = bdClamp(Math.round(r), 0, 255);
  const gi = bdClamp(Math.round(g), 0, 255);
  const bi = bdClamp(Math.round(b), 0, 255);
  return '#' + (0x1000000 + (ri << 16) + (gi << 8) + bi).toString(16).slice(1);
}

function bdMix(a, b, t) {
  const A = bdRGB(a), B = bdRGB(b);
  return bdHex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t);
}

function bdRgba(hex, a) {
  const c = bdRGB(hex);
  return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
}

function bdShadow(a) { return 'rgba(' + bdSUN.shadowRGB + ',' + a + ')'; }

function bdRelLum(hex) {
  const c = bdRGB(hex);
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

/**
 * Force-clamp the lining below relative luminance 58. A fixed blend fraction
 * gives a lining whose contrast varies with the input colour; the clamp is the
 * actual guarantee that ANY material — including a very dark slate roof or a
 * near-white limewash — still yields a legible painted outline.
 */
function bdClampDark(hex, maxLum) {
  const L = bdRelLum(hex);
  if (L <= maxLum) return hex;
  const c = bdRGB(hex), k = maxLum / Math.max(1, L);
  return bdHex(c[0] * k, c[1] * k, c[2] * k);
}

/** The five-value acrylic ramp expanded from a single basecoat. */
function bdRamp(base) {
  return {
    line:  bdClampDark(bdMix(base, '#14100C', 0.74), 58),
    shade: bdMix(base, '#1B2033', 0.42),
    base:  base,
    lit:   bdMix(base, '#FFE9BC', 0.30),
    edge:  bdMix(base, '#FFF6DE', 0.60),
  };
}

function bdRgbToHsl(r, g, b) {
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

function bdHue2rgb(p, q, t) {
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

function bdHslToHex(h, s, l) {
  h = ((h % 1) + 1) % 1;
  s = bdClamp(s, 0, 1); l = bdClamp(l, 0, 1);
  if (s === 0) return bdHex(l * 255, l * 255, l * 255);
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return bdHex(bdHue2rgb(p, q, h + 1 / 3) * 255, bdHue2rgb(p, q, h) * 255,
    bdHue2rgb(p, q, h - 1 / 3) * 255);
}

function bdShiftHSL(hex, dh, ds, dl) {
  const c = bdRGB(hex);
  const hsl = bdRgbToHsl(c[0], c[1], c[2]);
  return bdHslToHex(hsl[0] + dh, hsl[1] + ds, hsl[2] + dl);
}

/**
 * PALETTE LAW enforcement. Anything painted onto the ground plane — trodden
 * aprons, spoil heaps, farm soil, quarry scree — passes through this. Hue is
 * confined to the earth/straw/turf band and saturation capped at 27%, which is
 * what stops the settlement from competing with the figures for chroma.
 */
function bdLawful(hex) {
  const c = bdRGB(hex);
  const hsl = bdRgbToHsl(c[0], c[1], c[2]);
  const h = bdClamp(hsl[0], 24 / 360, 96 / 360);
  const s = Math.min(hsl[1], 0.27);
  return bdHslToHex(h, s, hsl[2]);
}

/**
 * DETERMINISTIC noise. Every mark on a building must be reproducible: the
 * sprite is baked once and blitted for the building's whole life, but it may
 * be RE-baked when a farm's crop stage or a resource node's depletion step
 * changes. If placement used Math.random() the stones and thatch would visibly
 * reshuffle at each step change. Seeded from the cache key, so they do not.
 */
function bdRnd(seed) {
  let s = (seed | 0) || 1;
  return function (a, b) {
    s = (s * 1664525 + 1013904223) | 0;
    return a + ((s >>> 8) / 16777216) * (b - a);
  };
}


/* ---------------------------------------------------------------------------
   2. LIT-FORM PRIMITIVES
   Every plane in a building obeys one rule: a material-tinted lining
   underneath, a flat BASE fill, a HARD-EDGED shade block occupying the
   down-right region, and a single-sided LIT band on the up-left boundary
   only. Hard edges, never gradients inside a material — graphic clarity is
   the direction, and a gradient inside a wall panel reads as airbrush, not as
   a painted scenery piece.
   ------------------------------------------------------------------------ */

/**
 * THE RIM CONSTRUCTION, borrowed exactly from infantry.js's litPath.
 * Clip to the form, then stroke the SAME outline with a fat pen whose centre
 * has been pushed along the shadow axis (AWAY from the light). On the up-left
 * boundary the displaced pen falls INSIDE the clip and survives; on the
 * down-right boundary it falls outside and is erased. A single-sided highlight
 * is what makes a plane read as lit; a two-sided one reads as an outline.
 */
function bdLitPath(g, pathFn, R, opts) {
  const o = opts || {};

  if (o.line !== false) {
    g.save();
    g.lineJoin = 'round'; g.lineCap = 'round';
    g.lineWidth = o.lineW || 1.2;
    g.strokeStyle = o.lineC || R.line;
    g.beginPath(); pathFn(g); g.stroke();
    g.restore();
  }

  g.beginPath(); pathFn(g);
  g.fillStyle = o.fill || R.base;
  g.fill();

  const b = o.bbox;
  if (b && o.shade !== false) {
    g.save();
    g.beginPath(); pathFn(g); g.clip();
    g.fillStyle = R.shade;
    if (o.shadeA != null) g.globalAlpha = o.shadeA;
    const fx = o.shadeX == null ? 0.66 : o.shadeX;
    const fy = o.shadeY == null ? 0.74 : o.shadeY;
    if (fx < 1) {
      const sx = b[0] + b[2] * fx;
      g.fillRect(sx, b[1] - 2, b[0] + b[2] - sx + 3, b[3] + 4);
    }
    if (fy < 1) {
      const sy = b[1] + b[3] * fy;
      g.fillRect(b[0] - 2, sy, b[2] + 4, b[1] + b[3] - sy + 3);
    }
    g.restore();
  }

  if (o.lit !== false) {
    const wdt = o.litW || 1.4;
    g.save();
    g.beginPath(); pathFn(g); g.clip();
    g.lineJoin = 'round'; g.lineCap = 'round';
    g.lineWidth = wdt * 2;
    g.strokeStyle = R.lit;
    g.globalAlpha = o.litA == null ? 1 : o.litA;
    g.translate(bdSUN.shadow.x * wdt, bdSUN.shadow.y * wdt);
    g.beginPath(); pathFn(g); g.stroke();
    g.restore();
  }

  if (o.edge) {
    const wdt = o.edgeW || 0.55;
    g.save();
    g.beginPath(); pathFn(g); g.clip();
    g.lineJoin = 'round'; g.lineCap = 'round';
    g.lineWidth = wdt * 2;
    g.strokeStyle = R.edge;
    g.globalAlpha = o.edgeA == null ? 0.9 : o.edgeA;
    g.translate(bdSUN.shadow.x * wdt, bdSUN.shadow.y * wdt);
    g.beginPath(); pathFn(g); g.stroke();
    g.restore();
  }
}

/** Rectangular plane. */
function bdRect(g, x, y, w, h, R, opts) {
  const o = opts || {};
  o.bbox = [x, y, w, h];
  bdLitPath(g, function (c) { c.rect(x, y, w, h); }, R, o);
}

/** Convex polygon plane from a flat [x,y,x,y,...] list. */
function bdPoly(g, pts, R, opts) {
  const o = opts || {};
  if (!o.bbox) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < pts.length; i += 2) {
      if (pts[i] < x0) x0 = pts[i];
      if (pts[i] > x1) x1 = pts[i];
      if (pts[i + 1] < y0) y0 = pts[i + 1];
      if (pts[i + 1] > y1) y1 = pts[i + 1];
    }
    o.bbox = [x0, y0, x1 - x0, y1 - y0];
  }
  bdLitPath(g, function (c) {
    c.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]);
    c.closePath();
  }, R, o);
}

/** Elliptical plane — domes, cart wheels, barrel ends, log end-grain. */
function bdEllipse(g, cx, cy, rx, ry, R, opts) {
  const o = opts || {};
  o.bbox = [cx - rx, cy - ry, rx * 2, ry * 2];
  bdLitPath(g, function (c) { c.ellipse(cx, cy, rx, ry, 0, 0, BD_TAU); }, R, o);
}

/**
 * A round-capped structural member — post, rafter, rail, scaffold pole. Takes
 * the sun gradient as a hard two-tone split across its width rather than a
 * true gradient: the sunward half is LIT, the lee half is SHADE.
 */
function bdBeam(g, R, x0, y0, x1, y1, w, opts) {
  const o = opts || {};
  const dx = x1 - x0, dy = y1 - y0;
  const L = Math.hypot(dx, dy) || 1;
  let nx = -dy / L, ny = dx / L;
  if (nx * bdSUN.x + ny * bdSUN.y < 0) { nx = -nx; ny = -ny; }  // sunward normal

  g.save();
  g.lineCap = o.cap || 'round';
  g.lineJoin = 'round';

  // lining
  g.lineWidth = w + 1.6;
  g.strokeStyle = R.line;
  g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();

  // body
  g.lineWidth = w;
  g.strokeStyle = R.base;
  g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();

  // lee half in shade
  g.lineWidth = w * 0.42;
  g.strokeStyle = R.shade;
  const so = w * 0.28;
  g.beginPath();
  g.moveTo(x0 - nx * so, y0 - ny * so);
  g.lineTo(x1 - nx * so, y1 - ny * so);
  g.stroke();

  // sunward edge light
  if (o.edge !== false) {
    g.lineWidth = Math.max(0.35, w * 0.26);
    g.strokeStyle = o.edgeC || R.lit;
    g.globalAlpha = o.edgeA == null ? 0.95 : o.edgeA;
    const eo = w * 0.5 - w * 0.15;
    g.beginPath();
    g.moveTo(x0 + nx * eo, y0 + ny * eo);
    g.lineTo(x1 + nx * eo, y1 + ny * eo);
    g.stroke();
  }
  g.restore();
}

/**
 * Contact shadow — the single construction used by every object on the board,
 * copied from terrain.js. Never a flat-alpha ellipse: always a radial gradient
 * offset along +SUN.shadow, in the cool violet shadow colour, squashed 0.42.
 */
function bdContactShadow(g, x, y, rx, height, strength) {
  const off = height * bdSUN.lenMul;
  const cx = x + bdSUN.shadow.x * off;
  const cy = y + bdSUN.shadow.y * off * 0.55;
  const R = rx * 1.5;
  const grad = g.createRadialGradient(cx, cy, 0, cx, cy, R);
  grad.addColorStop(0, bdShadow(0.46 * strength));
  grad.addColorStop(0.55, bdShadow(0.20 * strength));
  grad.addColorStop(1, bdShadow(0));
  g.save();
  g.translate(cx, cy);
  g.scale(1, bdSUN.squash);
  g.translate(-cx, -cy);
  g.fillStyle = grad;
  g.beginPath();
  g.arc(cx, cy, R, 0, BD_TAU);
  g.fill();
  g.restore();
}

/**
 * A HARD cast shadow — the shape of the building's own mass thrown down-right
 * onto the board. The soft radial contact shadow alone reads as a smudge under
 * a 132px object; what makes a building look like it is SITTING on the table
 * is a shadow with the silhouette's actual shape and a defined edge.
 * Skewed along +SUN.shadow and flattened by the 38-degree elevation.
 */
function bdCastShadow(g, pathFn, height) {
  const off = height * bdSUN.lenMul;
  g.save();
  g.globalAlpha = 0.42;
  g.fillStyle = bdShadow(1);
  g.transform(1, 0, bdSUN.shadow.x * 1.15, bdSUN.squash,
    bdSUN.shadow.x * off * 0.35, bdSUN.shadow.y * off * 0.30);
  g.beginPath(); pathFn(g); g.fill();
  g.restore();
}

/**
 * Local ambient occlusion pooled where two forms meet — under an eave, inside
 * a doorway reveal, where a wall meets its footing.
 *
 * NOTE the compositing mode: 'source-atop', not 'multiply'. On a mostly
 * transparent bake canvas a separable blend mode falls back to source-over
 * wherever the backdrop is transparent, so a multiply blob would paint solid
 * darkness into the empty air beside the building — and the lining pass would
 * then bake that darkness in as a permanent ghost halo.
 */
function bdAO(g, cx, cy, rx, ry, a) {
  g.save();
  g.globalCompositeOperation = 'source-atop';
  g.translate(cx, cy);
  g.scale(1, ry / rx);
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, rx);
  gr.addColorStop(0, 'rgba(30,26,34,' + a + ')');
  gr.addColorStop(0.55, 'rgba(30,26,34,' + (a * 0.45) + ')');
  gr.addColorStop(1, 'rgba(30,26,34,0)');
  g.fillStyle = gr;
  g.beginPath(); g.arc(0, 0, rx, 0, BD_TAU); g.fill();
  g.restore();
}


/* ---------------------------------------------------------------------------
   3. WHOLE-PIECE PASSES
   The three passes that make a stack of independently painted planes read as
   one physical object under one lamp, plus the lining that guarantees the
   piece survives against any board colour. Identical in construction to
   infantry.js's passes, retuned for objects 5-10x larger.
   ------------------------------------------------------------------------ */

function bdSilhouetteOf(src, fill) {
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  const s = c.getContext('2d');
  s.drawImage(src, 0, 0);
  s.globalCompositeOperation = 'source-in';
  s.fillStyle = fill;
  s.fillRect(0, 0, c.width, c.height);
  return c;
}

/** PASS A — unifying gallery light, clipped to painted pixels by source-atop. */
function bdPassGalleryLight(g, box) {
  const L = box[2] * Math.abs(bdSUN.shadow.x) + box[3] * Math.abs(bdSUN.shadow.y);
  g.save();
  g.globalCompositeOperation = 'source-atop';
  const gr = g.createLinearGradient(box[0], box[1],
    box[0] + L * bdSUN.shadow.x, box[1] + L * bdSUN.shadow.y);
  gr.addColorStop(0.00, 'rgba(255,236,190,0.24)');
  gr.addColorStop(0.42, 'rgba(255,236,190,0)');
  gr.addColorStop(0.62, 'rgba(24,20,42,0)');
  gr.addColorStop(1.00, 'rgba(24,20,42,0.30)');
  g.fillStyle = gr;
  g.fillRect(box[0] - 2, box[1] - 2, box[2] + 4, box[3] + 4);
  g.restore();
}

/**
 * PASS B — recess wash. Multiply the piece's own blurred silhouette back over
 * itself so darkness pools in interior crevices: under the eave, between the
 * chimney and the roof, inside the arch.
 *
 * The blur is masked back to the piece with 'destination-in' BEFORE it is
 * composited. Without that mask the blur halo extends past the silhouette, and
 * multiply-over-transparent degenerates to source-over, so the building would
 * acquire a dark smudge ring that the lining pass then bakes in permanently.
 */
function bdPassRecessWash(g, scale) {
  const src = g.canvas;
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  const s = c.getContext('2d');
  s.filter = 'blur(' + (scale * 1.1).toFixed(2) + 'px)';
  s.drawImage(bdSilhouetteOf(src, '#151322'), 0, 0);
  s.filter = 'none';
  s.globalCompositeOperation = 'destination-in';
  s.drawImage(src, 0, 0);

  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'multiply';
  g.globalAlpha = 0.24;
  g.drawImage(c, 0, 0);
  g.restore();
}

/** PASS C — matte varnish. Kills gloss, pulls every material into one family. */
function bdPassMatteVarnish(g, box) {
  g.save();
  g.globalCompositeOperation = 'source-atop';
  g.fillStyle = 'rgba(238,232,214,0.040)';
  g.fillRect(box[0] - 2, box[1] - 2, box[2] + 4, box[3] + 4);
  g.restore();
}

/**
 * PASS D — LINING. An 8-way dilation of the silhouette painted UNDERNEATH the
 * artwork via 'destination-over'. This is what keeps a settlement of eight
 * adjacent buildings reading as eight buildings rather than one beige mass,
 * and it is why baking is not optional — immediate mode cannot express it.
 */
function bdPassLining(g, scale, tintHex) {
  const sil = bdSilhouetteOf(g.canvas, tintHex || '#141118');
  const d = Math.max(1, Math.round(scale * 0.55));
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'destination-over';
  const ring = [
    [-d, 0], [d, 0], [0, -d], [0, d],
    [-d, -d], [d, -d], [-d, d], [d, d],
  ];
  for (let i = 0; i < ring.length; i++) g.drawImage(sil, ring[i][0], ring[i][1]);
  // asymmetric second ring along the shadow axis — reads as ambient occlusion
  g.globalAlpha = 0.34;
  const d2 = d * 2.2;
  g.drawImage(sil, Math.round(bdSUN.shadow.x * d2), Math.round(bdSUN.shadow.y * d2));
  g.restore();
}

/**
 * Generates one deterministic brick courtyard in an unsquashed ground plane.
 * Rendering later compresses Y to the building's isometric apron depth. A
 * zig-zag of alternating 45-degree pavers forms a true 90-degree herringbone
 * field, while tangent header pavers bind the whole perimeter.
 *
 * Keeping layout independent of Canvas makes the bond, weathering density and
 * full-circumference border regression-testable without a browser.
 */
function getBuildingPavingLayout(rx, ry, seed) {
  const safeRx = Math.max(16, Number.isFinite(rx) ? rx : 16);
  const safeRy = Math.max(8, Number.isFinite(ry) ? ry : safeRx * bdSUN.squash);
  const rr = bdRnd(seed || ((safeRx * 71 + safeRy * 131) | 0));
  const brickWidth = bdClamp(safeRx * 0.046, 3.55, 5.05);
  const brickLength = brickWidth * 2.08;
  const joint = bdClamp(brickWidth * 0.16, 0.54, 0.78);
  const borderRadius = safeRx * 0.940;
  const borderWidth = brickWidth * 1.18;
  const borderCount = Math.max(28, Math.round(BD_TAU * borderRadius / (brickLength * 0.92)));
  const borderLength = BD_TAU * borderRadius / borderCount - joint * 0.55;
  const innerBorderRadius = borderRadius - borderWidth * 1.18 - joint * 0.72;
  const innerBorderCount = Math.max(24, Math.round(BD_TAU * innerBorderRadius / (brickLength * 0.98)));
  const innerBorderLength = BD_TAU * innerBorderRadius / innerBorderCount - joint * 0.46;
  const fieldRadius = innerBorderRadius - borderWidth * 0.68 - joint;
  const pavers = [];

  function addPaver(kind, x, y, angle, length, width, ringIndex = 0) {
    const weather = rr(0, 1);
    pavers.push({
      kind,
      ringIndex,
      x,
      y,
      angle: angle + rr(-0.018, 0.018),
      length,
      width,
      settle: rr(-0.22, 0.34),
      height: rr(0.16, kind === 'field' ? 0.74 : 0.92),
      tone: Math.min(4, Math.floor(rr(0, 5))),
      chip: weather > 0.72 ? Math.floor(rr(0, 4)) : -1,
      moss: weather < (kind === 'border' ? 0.28 : 0.18),
      mossEdge: Math.floor(rr(0, 4)),
      patina: rr(0, 1) < 0.24,
      markX: rr(-0.28, 0.28),
      markY: rr(-0.22, 0.22),
    });
  }

  // Lay 2:1 bricks on a square lattice before rotating the bond 45 degrees.
  // Four diagonal bands form the repeat: the first two cells hold a stretcher
  // across X, the other two a stretcher across Y. Every interior cell is
  // occupied once, leaving only the thin mortar joint between neighbors.
  const module = brickWidth + joint;
  const limit = Math.ceil(fieldRadius / module) + 2;
  for (let row = -limit; row <= limit; row++) {
    for (let column = -limit; column <= limit; column++) {
      const band = (row + column + 4 * limit) % 4;
      if (band !== 0 && band !== 2) continue;
      const along = (column + (band === 0 ? 1 : 0.5)) * module;
      const across = (row + (band === 0 ? 0.5 : 1)) * module;
      const x = (along - across) / Math.SQRT2;
      const y = (along + across) / Math.SQRT2;
      if (Math.hypot(x, y) > fieldRadius) continue;
      addPaver('field', x, y, band === 0 ? Math.PI / 4 : -Math.PI / 4,
        2 * module - joint, brickWidth);
    }
  }

  // A continuous header course makes it unmistakable that the paving wraps
  // the entire building instead of being a decorative patch at the entrance.
  for (let index = 0; index < borderCount; index++) {
    const angle = index / borderCount * BD_TAU;
    addPaver('border', Math.cos(angle) * borderRadius, Math.sin(angle) * borderRadius,
      angle + Math.PI / 2, borderLength, borderWidth, 0);
  }

  // A second locked soldier course closes the visual seam between the tangent
  // header ring and herringbone field. Without it, shallow buildings could
  // show a crescent of mortar/earth where the field grid happened not to land.
  for (let index = 0; index < innerBorderCount; index++) {
    const angle = (index + 0.5) / innerBorderCount * BD_TAU;
    addPaver('border', Math.cos(angle) * innerBorderRadius, Math.sin(angle) * innerBorderRadius,
      angle + Math.PI / 2, innerBorderLength, borderWidth * 0.92, 1);
  }

  const perimeter = [];
  const perimeterPoints = 72;
  const waveA = rr(0, BD_TAU);
  const waveB = rr(0, BD_TAU);
  for (let index = 0; index < perimeterPoints; index++) {
    const angle = index / perimeterPoints * BD_TAU;
    const radius = safeRx * (0.978
      + Math.sin(angle * 3 + waveA) * 0.018
      + Math.sin(angle * 7 + waveB) * 0.011
      + rr(-0.007, 0.007));
    perimeter.push({ x: Math.cos(angle) * radius, y: Math.sin(angle) * radius });
  }

  return {
    rx: safeRx,
    ry: safeRy,
    yScale: safeRy / safeRx,
    brickLength,
    brickWidth,
    joint,
    fieldRadius,
    borderRadius,
    borderCount,
    innerBorderRadius,
    innerBorderCount,
    pavers,
    perimeter,
  };
}

function bdPavingPerimeterPath(g, points) {
  g.beginPath();
  for (let index = 0; index < points.length; index++) {
    const point = points[index];
    if (index === 0) g.moveTo(point.x, point.y);
    else g.lineTo(point.x, point.y);
  }
  g.closePath();
}

function bdPaverPath(g, paver, grow) {
  const extra = grow || 0;
  const halfLength = paver.length * 0.5 + extra;
  const halfWidth = paver.width * 0.5 + extra;
  const chamfer = Math.min(0.72, paver.width * 0.14 + extra * 0.18);
  g.beginPath();
  g.moveTo(-halfLength + chamfer, -halfWidth);
  g.lineTo(halfLength - chamfer, -halfWidth);
  g.lineTo(halfLength, -halfWidth + chamfer);
  g.lineTo(halfLength, halfWidth - chamfer);
  g.lineTo(halfLength - chamfer, halfWidth);
  g.lineTo(-halfLength + chamfer, halfWidth);
  g.lineTo(-halfLength, halfWidth - chamfer);
  g.lineTo(-halfLength, -halfWidth + chamfer);
  g.closePath();
}

function bdAtPaver(g, paver, paint) {
  g.save();
  g.translate(paver.x, paver.y + paver.settle);
  g.rotate(paver.angle);
  paint();
  g.restore();
}

const BD_PAVING_STYLES = Object.freeze({
  circus: {
    key: 'circus', wornMix: 0.09,
    mortar: () => '#37313a',
    palette: () => ({
      base: '#726065', sideTrace: '#b58240',
      pavers: ['#71636a', '#756562', '#846f65', '#60565c', '#8a776c'],
    }),
  },
  ottoman: {
    key: 'ottoman', wornMix: 0.12,
    mortar: () => '#735b45',
    palette: () => ({
      base: '#bf9e76', sideTrace: '#315960',
      pavers: ['#c2a67e', '#b69370', '#cba982', '#ad8963', '#d0b591'],
    }),
  },
  brick: Object.freeze({
    key: 'brick',
    wornMix: 0.10,
    mortar: () => bdLawful(bdMix(BT.ROCK_DARK, BT.EARTH, 0.54)),
    palette: sideHex => {
      const paverBase = bdLawful(bdMix(BMAT.BRICK_RED, BT.EARTH_LIGHT, 0.20));
      return {
        base: paverBase,
        sideTrace: sideHex,
        pavers: [
          paverBase,
          bdLawful(bdMix(BMAT.BRICK, BT.EARTH, 0.12)),
          bdLawful(bdMix(BMAT.BRICK_RED, BT.ROCK, 0.12)),
          bdLawful(bdMix(BMAT.BRICK, BT.EARTH_DARK, 0.28)),
          bdLawful(bdMix(BMAT.BRICK_RED, BT.STRAW, 0.18)),
        ],
      };
    },
  }),
  hogwarts: Object.freeze({
    key: 'hogwarts',
    wornMix: 0.13,
    mortar: () => bdLawful(bdMix('#4A3328', BT.EARTH, 0.48)),
    palette: sideHex => {
      const warmBrick = bdLawful(bdMix('#9B4D36', '#6B3D2F', 0.20));
      return {
        base: warmBrick,
        sideTrace: bdLawful(bdMix(sideHex || '#7A3E50', '#8C6F54', 0.68)),
        pavers: [
          warmBrick,
          bdLawful(bdMix('#7E3F31', BT.EARTH_LIGHT, 0.18)),
          bdLawful(bdMix('#AA6545', '#5C3228', 0.20)),
          bdLawful(bdMix('#6A3A2F', BT.EARTH_DARK, 0.18)),
          bdLawful(bdMix('#B2764C', BT.STRAW, 0.12)),
        ],
      };
    },
  }),
  starwars: Object.freeze({
    key: 'starwars',
    wornMix: 0.06,
    mortar: () => bdLawful(bdMix('#685544', BT.EARTH, 0.28)),
    palette: sideHex => ({
      base: '#8c7764',
      sideTrace: bdMix('#887765', sideHex || '#887765', 0.08),
      pavers: ['#907966', '#957e68', '#877362', '#897766', '#95816d'],
    }),
  }),
});

function bdPavingStyleForNation(nation) {
  if (nation === 'nightmare_circus') return BD_PAVING_STYLES.circus;
  if (nation === 'ottoman') return BD_PAVING_STYLES.ottoman;
  if (nation === 'hogwarts') return BD_PAVING_STYLES.hogwarts;
  return nation === 'starwars' ? BD_PAVING_STYLES.starwars : BD_PAVING_STYLES.brick;
}

export function getBuildingPavingStyle(nation = null) {
  return bdPavingStyleForNation(nation).key;
}

/**
 * PASS E — a complete, weathered brick courtyard and soft ground bed, painted
 * below the building with 'destination-over'. The stamp is still baked once,
 * so individual pavers add no per-frame rendering cost.
 *
 * Under destination-over, calls are deliberately made from visual foreground
 * to background: moss/chips/bevels, brick bodies, joint shadows, mortar, then
 * the earth feather. This preserves real recessed joints without ever drawing
 * paving over the building artwork.
 */
function bdPassGroundApron(g, cx, cy, rx, sideHex, options) {
  const o = options || {};
  const ry = o.ry || rx * bdSUN.squash;
  const seed = o.seed || ((rx * 71 + ry * 131) | 0);
  const layout = getBuildingPavingLayout(rx, ry, seed);
  const style = bdPavingStyleForNation(o.nation);
  const palette = style.palette(sideHex);
  const worn = bdLawful(bdMix(BT.EARTH, palette.sideTrace || sideHex || BT.EARTH, style.wornMix));
  const mortar = style.mortar();
  const paverBase = palette.base;
  const paverPalette = palette.pavers;
  const jointShadow = bdMix(mortar, '#171512', 0.38);
  const bevelLight = bdLawful(bdMix(paverBase, bdSUN.key, 0.34));
  const bevelShade = bdLawful(bdMix(paverBase, BT.EARTH_DARK, 0.42));
  const mossDeep = bdLawful(BT.FOLIAGE_DEEP);
  const mossBase = bdLawful(BT.FOLIAGE_BASE);
  const mossLit = bdLawful(BT.FOLIAGE_LIT);

  g.save();
  g.globalCompositeOperation = 'destination-over';
  g.translate(cx, cy);
  g.scale(1, layout.yScale);

  // Contact and edge shadows sit on top of the masonry, darkest down-right.
  const shadowX = layout.rx * 0.12;
  const shadowY = layout.rx * 0.10;
  const bed = g.createRadialGradient(shadowX, shadowY, layout.rx * 0.08,
    shadowX, shadowY, layout.rx * 1.10);
  bed.addColorStop(0.00, bdShadow(0.22));
  bed.addColorStop(0.58, bdShadow(0.06));
  bed.addColorStop(1.00, bdShadow(0));
  g.fillStyle = bed;
  g.beginPath(); g.arc(shadowX, shadowY, layout.rx * 1.10, 0, BD_TAU); g.fill();
  g.save();
  bdPavingPerimeterPath(g, layout.perimeter);
  g.clip();

  // Sparse moss occupies joints only. Small light flecks are painted first so
  // they remain above the broader green growth under destination-over.
  for (let index = 0; index < layout.pavers.length; index++) {
    const paver = layout.pavers[index];
    if (!paver.moss) continue;
    bdAtPaver(g, paver, function () {
      const horizontal = paver.mossEdge % 2 === 0;
      const positive = paver.mossEdge > 1;
      const edge = positive ? 1 : -1;
      const length = horizontal ? paver.length : paver.width;
      const offset = (horizontal ? paver.width : paver.length) * 0.5 * edge;
      g.fillStyle = bdRgba(mossLit, 0.72);
      for (let dot = -1; dot <= 1; dot++) {
        const along = length * (dot * 0.18 + paver.markX * 0.12);
        g.beginPath();
        if (horizontal) g.ellipse(along, offset, 0.54, 0.34, 0, 0, BD_TAU);
        else g.ellipse(offset, along, 0.34, 0.54, 0, 0, BD_TAU);
        g.fill();
      }
      g.strokeStyle = bdRgba(mossBase, 0.82);
      g.lineWidth = 0.90;
      g.beginPath();
      if (horizontal) {
        g.moveTo(-length * 0.31, offset);
        g.lineTo(length * 0.28, offset + paver.markY * 0.18);
      } else {
        g.moveTo(offset, -length * 0.31);
        g.lineTo(offset + paver.markX * 0.18, length * 0.28);
      }
      g.stroke();
      g.strokeStyle = bdRgba(mossDeep, 0.78);
      g.lineWidth = 1.32;
      g.stroke();
    });
  }

  // Chips, mineral speckle and opposing bevel lines model depth on every
  // paver. The dark bevel follows the same down-right light law as buildings.
  for (let index = 0; index < layout.pavers.length; index++) {
    const paver = layout.pavers[index];
    bdAtPaver(g, paver, function () {
      const halfLength = paver.length * 0.5;
      const halfWidth = paver.width * 0.5;
      if (paver.patina) {
        g.fillStyle = bdRgba(bdMix(paverPalette[paver.tone], BT.ROCK_LIGHT, 0.44), 0.40);
        g.beginPath();
        g.ellipse(paver.markX * paver.length, paver.markY * paver.width,
          0.58, 0.24, -0.3, 0, BD_TAU);
        g.fill();
      }
      if (paver.chip >= 0) {
        const right = paver.chip === 1 || paver.chip === 2;
        const bottom = paver.chip >= 2;
        const sx = right ? 1 : -1;
        const sy = bottom ? 1 : -1;
        g.fillStyle = bdRgba(bdMix(mortar, BT.EARTH_DARK, 0.34), 0.88);
        g.beginPath();
        g.moveTo(sx * halfLength, sy * (halfWidth - 0.20));
        g.lineTo(sx * (halfLength - 1.25), sy * halfWidth);
        g.lineTo(sx * (halfLength - 0.32), sy * (halfWidth - 0.92));
        g.closePath();
        g.fill();
      }
      const lift = paver.height || 0.3;
      g.strokeStyle = bdRgba(jointShadow, 0.38 + lift * 0.18);
      g.lineWidth = 0.32 + lift * 0.18;
      g.beginPath();
      g.moveTo(-halfLength + 0.78, halfWidth + lift * 0.55);
      g.lineTo(halfLength - 0.78, halfWidth + lift * 0.55);
      g.moveTo(halfLength + lift * 0.42, -halfWidth + 0.78);
      g.lineTo(halfLength + lift * 0.42, halfWidth - 0.78);
      g.stroke();
      g.strokeStyle = bdRgba(bevelLight, 0.62);
      g.lineWidth = 0.46;
      g.beginPath();
      g.moveTo(-halfLength + 0.72, -halfWidth + 0.25);
      g.lineTo(halfLength - 0.72, -halfWidth + 0.25);
      g.moveTo(-halfLength + 0.25, -halfWidth + 0.72);
      g.lineTo(-halfLength + 0.25, halfWidth - 0.72);
      g.stroke();
      g.strokeStyle = bdRgba(bevelShade, 0.72);
      g.lineWidth = 0.58;
      g.beginPath();
      g.moveTo(-halfLength + 0.72, halfWidth - 0.22);
      g.lineTo(halfLength - 0.72, halfWidth - 0.22);
      g.moveTo(halfLength - 0.22, -halfWidth + 0.72);
      g.lineTo(halfLength - 0.22, halfWidth - 0.72);
      g.stroke();
    });
  }

  // Individual clay bodies provide the muted red/brown variation seen in worn
  // historic paving. Only the border receives a tiny side-colour trace.
  for (let index = 0; index < layout.pavers.length; index++) {
    const paver = layout.pavers[index];
    bdAtPaver(g, paver, function () {
      const clay = style.key === 'circus' && paver.kind === 'border'
        ? paver.ringIndex ? '#775344' : index % 5 === 0 ? '#d3a253' : '#793a38'
        : style.key === 'ottoman' && paver.kind === 'border'
        ? paver.ringIndex ? '#bb784e' : index % 4 === 0 ? '#dfc58f' : '#39696b'
        : paver.kind === 'border'
        ? bdLawful(bdMix(paverPalette[paver.tone], palette.sideTrace || sideHex || paverBase, 0.10))
        : paverPalette[paver.tone];
      g.fillStyle = bdRgba(clay, 0.97);
      bdPaverPath(g, paver, 0);
      g.fill();
    });
  }

  // Slightly enlarged dark silhouettes form narrow, consistently recessed
  // joints. They are separate from the mortar bed so every brick has depth.
  for (let index = 0; index < layout.pavers.length; index++) {
    const paver = layout.pavers[index];
    bdAtPaver(g, paver, function () {
      g.fillStyle = bdRgba(jointShadow, paver.kind === 'border' ? 0.92 : 0.84);
      bdPaverPath(g, paver, layout.joint * 0.54);
      g.fill();
    });
  }

  // The compacted mortar bed only fills the hairline gaps left by pavers.
  g.fillStyle = bdRgba(mortar, 0.96);
  bdPavingPerimeterPath(g, layout.perimeter);
  g.fill();
  g.restore();

  // A narrow irregular soil feather seats the complete masonry field into the
  // terrain without washing translucent brown over its centre.
  const earthFeather = g.createRadialGradient(0, 0, layout.rx * 0.90,
    0, 0, layout.rx * 1.15);
  earthFeather.addColorStop(0.00, bdRgba(worn, 0.44));
  earthFeather.addColorStop(0.54, bdRgba(worn, 0.30));
  earthFeather.addColorStop(1.00, bdRgba(worn, 0));
  g.fillStyle = earthFeather;
  g.beginPath(); g.arc(0, 0, layout.rx * 1.15, 0, BD_TAU); g.fill();

  g.restore();
}


/* ---------------------------------------------------------------------------
   4. THE ARCHITECTURAL DETAIL KIT
   Courses, framing, openings and furniture. Every one of these obeys the sun
   the same way: a dark joint line on the down-right side of a raised element
   and a light one on the up-left, which is what turns a flat panel into a
   modelled surface without a single gradient.
   ------------------------------------------------------------------------ */

/**
 * Rubble / ashlar coursing clipped to an arbitrary region. Individual stones,
 * not a hatch: a stone wall reads as a stone wall because of the irregular
 * bond pattern, and that pattern is the whole point of the material.
 */
function bdStoneCourses(g, clipFn, x, y, w, h, R, seed, course, opts) {
  const o = opts || {};
  const rr = bdRnd(seed);
  g.save();
  g.beginPath(); clipFn(g); g.clip();
  const rows = Math.max(1, Math.round(h / course));
  for (let r = 0; r < rows; r++) {
    const ry = y + r * course;
    let sx = x - (r % 2 ? course * 0.55 : 0) - rr(0, course * 0.4);
    while (sx < x + w) {
      const sw = course * rr(1.0, 2.1);
      const sh = course * rr(0.78, 0.96);
      const tone = rr(0, 1);
      g.fillStyle = tone > 0.72 ? R.lit : tone > 0.34 ? R.base : R.shade;
      g.fillRect(sx, ry, sw - course * 0.16, sh - course * 0.16);
      // joint shadow on the down-right of each stone
      g.fillStyle = bdRgba(R.line, 0.55);
      g.fillRect(sx + sw - course * 0.16, ry, course * 0.16, sh);
      g.fillRect(sx, ry + sh - course * 0.16, sw, course * 0.16);
      // lit chamfer on the up-left
      if (tone > 0.5) {
        g.fillStyle = bdRgba(R.edge, 0.45);
        g.fillRect(sx, ry, sw - course * 0.16, course * 0.16);
      }
      sx += sw;
    }
  }
  if (o.ao !== false) {
    g.fillStyle = bdShadow(0.18);
    g.fillRect(x - 2, y + h * 0.72, w + 4, h * 0.28 + 2);
  }
  g.restore();
}

/**
 * Roof courses — the single most important detail on the whole settlement.
 * A roof without visible courses reads as a coloured triangle; with them it
 * reads as a made object. Each course gets a shadow line along its lower
 * (down-right) edge and a light line along its upper (up-left) edge, so the
 * courses themselves declare the light direction.
 *
 * kind: 'tile' adds staggered vertical joints, 'thatch' adds a scalloped
 * bottom edge and long straw combing, 'slate' uses tighter flatter courses,
 * 'shingle' splits each course into irregular tabs.
 */
function bdRoofCourses(g, clipFn, x, y, w, h, R, kind, seed, pitch) {
  const rr = bdRnd(seed);
  g.save();
  g.beginPath(); clipFn(g); g.clip();
  const step = pitch || (kind === 'slate' ? 3.4 : kind === 'tile' ? 4.6 : 5.6);
  for (let cy = y + h; cy > y - step; cy -= step) {
    if (kind === 'thatch') {
      // scalloped, irregular course line — thatch has no straight edges
      g.strokeStyle = bdRgba(R.shade, 0.68);
      g.lineWidth = 1.5;
      g.beginPath();
      let px = x - 4;
      g.moveTo(px, cy);
      while (px < x + w + 4) {
        const sw = rr(5, 11);
        g.quadraticCurveTo(px + sw * 0.5, cy + rr(1.0, 2.4), px + sw, cy + rr(-0.6, 0.6));
        px += sw;
      }
      g.stroke();
      g.strokeStyle = bdRgba(R.lit, 0.5);
      g.lineWidth = 0.9;
      g.beginPath();
      g.moveTo(x - 4, cy - 1.5);
      g.lineTo(x + w + 4, cy - 1.5 + rr(-1, 1));
      g.stroke();
    } else {
      g.fillStyle = bdRgba(R.line, kind === 'slate' ? 0.42 : 0.52);
      g.fillRect(x - 4, cy, w + 8, kind === 'slate' ? 0.8 : 1.2);
      g.fillStyle = bdRgba(R.lit, 0.42);
      g.fillRect(x - 4, cy - 1.1, w + 8, 0.9);
    }
    if (kind === 'tile' || kind === 'shingle') {
      // staggered vertical joints, offset per course so no column lines up
      const jw = kind === 'tile' ? 5.2 : rr(4, 9);
      let jx = x + rr(0, jw);
      g.fillStyle = bdRgba(R.line, 0.34);
      while (jx < x + w) {
        g.fillRect(jx, cy - step + 1, 0.8, step - 1.4);
        jx += kind === 'tile' ? jw : rr(4, 10);
      }
    }
  }
  if (kind === 'thatch') {
    // long combing strokes down the slope — the fibre direction
    g.strokeStyle = bdRgba(R.lit, 0.22);
    g.lineWidth = 0.7;
    for (let i = 0; i < 40; i++) {
      const sx = x + rr(0, w);
      const sy = y + rr(0, h * 0.9);
      g.beginPath();
      g.moveTo(sx, sy);
      g.lineTo(sx + rr(-1.5, 1.5), sy + rr(4, 9));
      g.stroke();
    }
  }
  g.restore();
}

/**
 * Timber framing over a plaster panel. Posts, rails and a brace, each with a
 * lit up-left edge and a shadow cast onto the plaster down-right — which is
 * what makes the frame sit PROUD of the panel rather than being painted on it.
 */
function bdTimberFrame(g, x, y, w, h, seed, bays) {
  const T = bdRamp(BMAT.TIMBER);
  const rr = bdRnd(seed);
  const n = bays || Math.max(2, Math.round(w / 16));
  const tw = Math.max(1.8, h * 0.075);

  // shadow the frame throws onto the panel, offset down-right
  g.fillStyle = bdShadow(0.22);
  for (let i = 0; i <= n; i++) {
    const px = x + (w / n) * i - tw * 0.5;
    g.fillRect(px + 1.4, y + 1.6, tw, h);
  }
  g.fillRect(x + 1.4, y + h * 0.52 + 1.6, w, tw);

  // sill and wall plate
  g.fillStyle = T.base; g.fillRect(x - 1, y + h - tw, w + 2, tw);
  g.fillStyle = T.lit;  g.fillRect(x - 1, y + h - tw, w + 2, tw * 0.34);
  g.fillStyle = T.base; g.fillRect(x - 1, y, w + 2, tw);
  g.fillStyle = T.lit;  g.fillRect(x - 1, y, w + 2, tw * 0.34);

  // studs
  for (let i = 0; i <= n; i++) {
    const px = x + (w / n) * i - tw * 0.5;
    g.fillStyle = T.base; g.fillRect(px, y, tw, h);
    g.fillStyle = T.lit;  g.fillRect(px, y, tw * 0.34, h);
    g.fillStyle = T.shade; g.fillRect(px + tw * 0.72, y, tw * 0.28, h);
  }
  // mid rail
  g.fillStyle = T.base; g.fillRect(x, y + h * 0.52, w, tw);
  g.fillStyle = T.lit;  g.fillRect(x, y + h * 0.52, w, tw * 0.34);

  // one diagonal brace in a random bay — asymmetry is what stops the frame
  // reading as a printed grid
  const bay = Math.floor(rr(0, n));
  const bx0 = x + (w / n) * bay + tw, bx1 = x + (w / n) * (bay + 1);
  bdBeam(g, T, bx0, y + h * 0.52, bx1, y + tw, tw * 0.85, { cap: 'butt' });
}

/** A plank / batten wall — vertical boards with shadowed gaps. */
function bdPlankWall(g, x, y, w, h, R, seed) {
  const rr = bdRnd(seed);
  let px = x;
  while (px < x + w) {
    const pw = rr(3.4, 6.2);
    const tone = rr(0, 1);
    g.fillStyle = tone > 0.66 ? R.lit : tone > 0.3 ? R.base : R.shade;
    g.fillRect(px, y, pw, h);
    g.fillStyle = bdRgba(R.line, 0.5);
    g.fillRect(px + pw - 0.7, y, 0.7, h);
    px += pw;
  }
}

/**
 * A doorway. Recessed reveal (dark), the door leaf itself, iron strap hinges,
 * and — on every building — a LINTEL painted in the owner's side colour. That
 * lintel is the guaranteed team read at close zoom; the banner is the read at
 * command altitude.
 */
function bdDoor(g, cx, yBot, w, h, sideHex, opts) {
  const o = opts || {};
  const D = bdRamp(BMAT.DOOR);
  const x = cx - w / 2, y = yBot - h;

  // reveal: the dark hole the door sits inside
  g.fillStyle = bdShadow(0.72);
  g.fillRect(x - 1.4, y - 1.4, w + 2.8, h + 1.4);

  if (o.arch) {
    bdLitPath(g, function (c) {
      c.moveTo(x, yBot);
      c.lineTo(x, y + w * 0.5);
      c.arc(cx, y + w * 0.5, w * 0.5, Math.PI, 0);
      c.lineTo(x + w, yBot);
      c.closePath();
    }, D, { bbox: [x, y, w, h], litW: 1.0 });
  } else {
    bdRect(g, x, y, w, h, D, { litW: 1.0 });
  }

  // vertical plank joints
  g.fillStyle = bdRgba(D.line, 0.62);
  for (let i = 1; i < 4; i++) g.fillRect(x + (w / 4) * i, y + 1, 0.8, h - 1.5);

  // iron strap hinges, catching the lamp on their upper edge
  const I = bdRamp(BMAT.IRON);
  g.fillStyle = I.base;
  g.fillRect(x + 0.5, y + h * 0.22, w * 0.62, 1.5);
  g.fillRect(x + 0.5, y + h * 0.68, w * 0.62, 1.5);
  g.fillStyle = I.lit;
  g.fillRect(x + 0.5, y + h * 0.22, w * 0.62, 0.6);
  g.fillRect(x + 0.5, y + h * 0.68, w * 0.62, 0.6);

  // THE SIDE-COLOUR LINTEL
  const S = bdRamp(sideHex);
  g.fillStyle = S.base;
  g.fillRect(x - 2.2, y - 3.0, w + 4.4, 3.0);
  g.fillStyle = S.lit;
  g.fillRect(x - 2.2, y - 3.0, w + 4.4, 1.0);
  g.fillStyle = bdRgba(S.line, 0.7);
  g.fillRect(x - 2.2, y - 0.5, w + 4.4, 0.5);

  // occlusion pooling in the doorway
  bdAO(g, cx, yBot - h * 0.2, w * 0.8, h * 0.5, 0.34);
}

/** A small leaded window with a stone surround and a lit sill. */
function bdWindow(g, cx, cy, w, h, opts) {
  const o = opts || {};
  const G = bdRamp(BMAT.GLASS);
  const S = bdRamp(BMAT.STONE);
  const x = cx - w / 2, y = cy - h / 2;

  // surround
  g.fillStyle = S.base; g.fillRect(x - 1.4, y - 1.4, w + 2.8, h + 2.8);
  g.fillStyle = S.lit;  g.fillRect(x - 1.4, y - 1.4, w + 2.8, 1.1);
  g.fillStyle = S.shade; g.fillRect(x + w + 0.3, y - 1.4, 1.1, h + 2.8);

  // glass: dark, with one bright specular streak on the up-left pane only
  g.fillStyle = G.shade; g.fillRect(x, y, w, h);
  g.fillStyle = bdRgba('#FFF1CE', 0.30);
  g.fillRect(x + 0.6, y + 0.6, w * 0.42, h * 0.38);

  // leading
  g.fillStyle = bdRgba(G.line, 0.85);
  g.fillRect(x + w * 0.5 - 0.4, y, 0.8, h);
  g.fillRect(x, y + h * 0.5 - 0.4, w, 0.8);

  // lit sill
  g.fillStyle = S.edge;
  g.fillRect(x - 2.0, y + h + 0.4, w + 4.0, 1.2);

  if (o.shutter) {
    const W = bdRamp(BMAT.SHINGLE);
    g.fillStyle = W.base;  g.fillRect(x - 3.6, y - 1, 2.4, h + 2);
    g.fillStyle = W.lit;   g.fillRect(x - 3.6, y - 1, 0.8, h + 2);
  }
}

/** A Georgian six-over-six sash with a projecting limestone surround. */
function bdSashWindow(g, cx, cy, w, h, opts) {
  const o = opts || {};
  const Glass = bdRamp(BMAT.GLASS);
  const Trim = bdRamp(o.trim || BMAT.LIMESTONE);
  const Frame = bdRamp(o.frame || '#E4DEC8');
  const x = cx - w / 2, y = cy - h / 2;

  // Architrave, keystone and projecting sill make the window legible even
  // after the baked sprite is reduced to command zoom.
  bdRect(g, x - 2.0, y - 2.1, w + 4.0, h + 4.2, Trim, { litW: 0.9, edge: true });
  g.fillStyle = Glass.shade;
  g.fillRect(x, y, w, h);
  g.fillStyle = bdRgba('#FFF1CE', 0.26);
  g.fillRect(x + 0.6, y + 0.6, w * 0.44, h * 0.28);

  // Twelve small panes: three across, two vertically in each sash.
  g.fillStyle = Frame.base;
  g.fillRect(x + w / 3 - 0.35, y, 0.7, h);
  g.fillRect(x + w * 2 / 3 - 0.35, y, 0.7, h);
  for (const fy of [0.25, 0.5, 0.75]) g.fillRect(x, y + h * fy - 0.35, w, 0.7);
  g.fillStyle = Frame.lit;
  g.fillRect(x, y, w, 0.7);
  g.fillRect(x, y, 0.7, h);
  bdRect(g, x - 2.8, y + h + 1.1, w + 5.6, 1.8, Trim, { litW: 0.7, edge: true });

  if (o.keystone !== false) {
    bdPoly(g, [cx - 1.7, y - 2.2, cx + 1.7, y - 2.2,
      cx + 2.3, y + 1.5, cx - 2.3, y + 1.5], Trim, { litW: 0.55, edge: true });
  }
}

/** A narrow Ottoman window with a pointed arch, stone hood and lattice. */
function bdArchedWindow(g, cx, cy, w, h) {
  const Trim = bdRamp(BMAT.LIMESTONE);
  const Glass = bdRamp(BMAT.GLASS);
  const x = cx - w / 2, y = cy - h / 2;
  const spring = y + w * 0.46;
  bdLitPath(g, function (c) {
    c.moveTo(x - 1.6, y + h + 1.6);
    c.lineTo(x - 1.6, spring);
    c.quadraticCurveTo(cx - w * 0.32, y + 1, cx, y - 2.2);
    c.quadraticCurveTo(cx + w * 0.32, y + 1, x + w + 1.6, spring);
    c.lineTo(x + w + 1.6, y + h + 1.6);
    c.closePath();
  }, Trim, { bbox: [x - 2, y - 3, w + 4, h + 5], litW: 0.9, edge: true });
  g.fillStyle = Glass.shade;
  g.beginPath();
  g.moveTo(x, y + h); g.lineTo(x, spring);
  g.quadraticCurveTo(cx - w * 0.25, y + 2, cx, y);
  g.quadraticCurveTo(cx + w * 0.25, y + 2, x + w, spring);
  g.lineTo(x + w, y + h); g.closePath(); g.fill();
  g.strokeStyle = bdRgba(Trim.shade, 0.78); g.lineWidth = 0.65;
  for (let i = 1; i < 3; i++) {
    g.beginPath(); g.moveTo(x + w * i / 3, spring - 1); g.lineTo(x + w * i / 3, y + h); g.stroke();
  }
  for (let fy = spring + 3; fy < y + h; fy += 3.2) {
    g.beginPath(); g.moveTo(x, fy); g.lineTo(x + w, fy); g.stroke();
  }
  bdRect(g, x - 2.2, y + h + 1.0, w + 4.4, 1.6, Trim, { litW: 0.6 });
}

/** Fine brick joints baked once into the façade. */
function bdBrickCourses(g, x, y, w, h, material, seed) {
  const rr = bdRnd(seed || 1);
  const course = Math.max(2.7, h * 0.085);
  g.save();
  g.beginPath(); g.rect(x, y, w, h); g.clip();
  g.strokeStyle = bdRgba(material.line, 0.45);
  g.lineWidth = 0.55;
  for (let row = 0, cy = y + course; cy < y + h; row++, cy += course) {
    g.beginPath(); g.moveTo(x, cy); g.lineTo(x + w, cy); g.stroke();
    const brickW = course * 2.15;
    const offset = row % 2 ? brickW * 0.5 : 0;
    for (let bx = x - offset; bx < x + w; bx += brickW) {
      const joint = bx + rr(-0.35, 0.35);
      g.beginPath(); g.moveTo(joint, cy - course); g.lineTo(joint, cy); g.stroke();
    }
  }
  g.strokeStyle = bdRgba(material.edge, 0.20);
  g.lineWidth = 0.45;
  for (let cy = y + 0.7; cy < y + h; cy += course) {
    g.beginPath(); g.moveTo(x, cy); g.lineTo(x + w, cy); g.stroke();
  }
  g.restore();
}

/** Fluted classical column with a tapered shaft, moulded base and Doric capital. */
function bdClassicalColumn(g, cx, yTop, yBot, width, material) {
  const M = material || bdRamp(BMAT.LIMESTONE);
  const shaftTop = yTop + width * 0.72;
  const shaftBot = yBot - width * 0.62;
  bdRect(g, cx - width * 0.72, yBot - width * 0.55, width * 1.44, width * 0.55, M,
    { litW: 0.65, edge: true });
  bdRect(g, cx - width * 0.58, yBot - width * 0.88, width * 1.16, width * 0.34, M,
    { litW: 0.6 });
  bdPoly(g, [cx - width * 0.42, shaftBot, cx - width * 0.33, shaftTop,
    cx + width * 0.33, shaftTop, cx + width * 0.42, shaftBot], M,
    { litW: 0.8, edge: true, shadeX: 0.69 });
  g.strokeStyle = bdRgba(M.shade, 0.56); g.lineWidth = 0.48;
  for (const k of [-0.22, 0, 0.22]) {
    g.beginPath();
    g.moveTo(cx + width * k * 0.78, shaftTop + 1);
    g.lineTo(cx + width * k, shaftBot - 1);
    g.stroke();
  }
  bdPoly(g, [cx - width * 0.36, shaftTop, cx - width * 0.58, yTop + width * 0.34,
    cx + width * 0.58, yTop + width * 0.34, cx + width * 0.36, shaftTop], M,
    { litW: 0.65, edge: true });
  bdRect(g, cx - width * 0.76, yTop, width * 1.52, width * 0.36, M,
    { litW: 0.7, edge: true });
}

function bdDentilCourse(g, x, y, w, material, count) {
  const M = material || bdRamp(BMAT.LIMESTONE);
  const n = count || 12;
  bdRect(g, x, y, w, 2.2, M, { litW: 0.65, edge: true });
  g.fillStyle = M.base;
  const step = w / n;
  for (let i = 0; i < n; i++) g.fillRect(x + i * step + step * 0.18, y + 2.0, step * 0.52, 1.8);
  g.fillStyle = M.lit;
  for (let i = 0; i < n; i++) g.fillRect(x + i * step + step * 0.18, y + 2.0, step * 0.52, 0.55);
}

/** Open stone balustrade used by the British civic roof and stair landings. */
function bdCivicBalustrade(g, x0, x1, yBase, h, material, count) {
  const M = material || bdRamp(BMAT.LIMESTONE);
  const n = Math.max(2, count || 8);
  bdRect(g, x0 - 1.2, yBase - h, x1 - x0 + 2.4, 2.0, M, { litW: 0.55, edge: true });
  bdRect(g, x0 - 1.5, yBase - 2.0, x1 - x0 + 3.0, 2.2, M, { litW: 0.60, edge: true });
  for (let i = 0; i <= n; i++) {
    const x = x0 + (x1 - x0) * i / n;
    bdRect(g, x - 0.75, yBase - h + 2.0, 1.5, h - 4.0, M, { litW: 0.38, lineW: 0.65 });
    bdEllipse(g, x, yBase - h * 0.52, 1.15, 1.55, M, { litW: 0.38, lineW: 0.6 });
  }
}

/** Balustrade receding across an isometric side plane. */
function bdCivicIsoBalustrade(g, x0, y0, x1, y1, h, material, count) {
  const M = material || bdRamp(BMAT.LIMESTONE);
  const n = Math.max(2, count || 4);
  bdBeam(g, M, x0, y0 - h, x1, y1 - h, 2.0, { cap: 'butt' });
  bdBeam(g, M, x0, y0, x1, y1, 2.2, { cap: 'butt' });
  for (let i = 0; i <= n; i++) {
    const t = i / n, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
    bdBeam(g, M, x, y - 1, x, y - h + 1, 1.45, { cap: 'butt' });
    bdEllipse(g, x, y - h * 0.50, 1.0, 1.35, M, { litW: 0.35, lineW: 0.55 });
  }
}

/** Dressed-stone urn and finial, deliberately oversized at command zoom. */
function bdCivicUrn(g, cx, yBase, material, scale) {
  const M = material || bdRamp(BMAT.LIMESTONE), k = scale || 1;
  bdRect(g, cx - 2.3 * k, yBase - 2.2 * k, 4.6 * k, 2.2 * k, M, { litW: 0.45 });
  bdLitPath(g, function (c) {
    c.moveTo(cx - 1.7 * k, yBase - 2.2 * k);
    c.quadraticCurveTo(cx - 3.0 * k, yBase - 5.4 * k, cx - 1.2 * k, yBase - 7.1 * k);
    c.lineTo(cx + 1.2 * k, yBase - 7.1 * k);
    c.quadraticCurveTo(cx + 3.0 * k, yBase - 5.4 * k, cx + 1.7 * k, yBase - 2.2 * k);
    c.closePath();
  }, M, { bbox: [cx - 3 * k, yBase - 7.1 * k, 6 * k, 5 * k], litW: 0.55, edge: true });
  bdEllipse(g, cx, yBase - 7.4 * k, 1.7 * k, 0.85 * k, M, { litW: 0.4 });
}

/** Small extruded block for the clock cupola's stacked masonry stages. */
function bdCivicIsoBlock(g, cx, yBot, w, h, depth, rise, material) {
  const M = material || bdRamp(BMAT.LIMESTONE), x0 = cx - w / 2, x1 = cx + w / 2;
  bdPoly(g, [x1, yBot - h, x1 + depth, yBot - h - rise,
    x1 + depth, yBot - rise, x1, yBot], M,
  { fill: M.shade, shade: false, litW: 0.55, edge: true });
  bdRect(g, x0, yBot - h, w, h, M, { litW: 0.9, edge: true });
  bdPoly(g, [x0, yBot - h, x1, yBot - h, x1 + depth, yBot - h - rise,
    x0 + depth, yBot - h - rise], M,
  { fill: M.lit, shade: false, litW: 0.5, edge: true });
}

/** Clock face with a raised bezel and readable hands at 2x zoom. */
function bdCivicClock(g, cx, cy, r, material) {
  const M = material || bdRamp(BMAT.LIMESTONE), I = bdRamp(BMAT.IRON);
  bdEllipse(g, cx, cy, r + 1.8, r + 1.8, M, { litW: 0.65, edge: true });
  bdEllipse(g, cx, cy, r, r, bdRamp('#E5DDC6'), { litW: 0.55, edge: true });
  g.strokeStyle = bdRgba(I.shade, 0.90); g.lineWidth = 0.7;
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * BD_TAU - Math.PI / 2;
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * r * 0.72, cy + Math.sin(a) * r * 0.72);
    g.lineTo(cx + Math.cos(a) * r * 0.90, cy + Math.sin(a) * r * 0.90);
    g.stroke();
  }
  g.strokeStyle = I.line; g.lineCap = 'round';
  g.lineWidth = 1.05; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx, cy - r * 0.60); g.stroke();
  g.lineWidth = 0.85; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + r * 0.48, cy + r * 0.17); g.stroke();
  g.fillStyle = I.lit; g.beginPath(); g.arc(cx, cy, 1.0, 0, BD_TAU); g.fill();
}

/** A brick chimney stack with a corbelled cap and a soot-darkened flue. */
function bdChimney(g, cx, yBot, w, h) {
  const B = bdRamp(BMAT.BRICK);
  bdRect(g, cx - w / 2, yBot - h, w, h, B, { litW: 1.1, edge: true });
  bdStoneCourses(g, function (c) { c.rect(cx - w / 2, yBot - h, w, h); },
    cx - w / 2, yBot - h, w, h, B, (cx * 31 + h) | 0, 2.6, { ao: false });
  // corbelled cap, oversailing the stack on both sides
  const C = bdRamp(bdMix(BMAT.BRICK, BMAT.STONE, 0.4));
  bdRect(g, cx - w * 0.72, yBot - h - 3.2, w * 1.44, 3.2, C, { litW: 1.0, edge: true });
  // flue mouth — a genuine hole, dark and slightly offset for perspective
  g.fillStyle = bdShadow(0.85);
  g.beginPath();
  g.ellipse(cx + 0.4, yBot - h - 3.0, w * 0.28, w * 0.13, 0, 0, BD_TAU);
  g.fill();
  g.strokeStyle = bdRgba('#1A1614', 0.7);
  g.lineWidth = 0.8;
  g.stroke();
}

/**
 * A pole with a side-colour banner. This is the read at command altitude:
 * a large block of pure team colour raised clear of the roofline where
 * nothing can occlude it.
 */
function bdBanner(g, x, yBase, poleH, side, opts) {
  const o = opts || {};
  const P = bdRamp(BMAT.TIMBER);
  const S = bdRamp(BD_SIDE[side].rim);
  const yTop = yBase - poleH;
  const dir = o.dir || 1;

  bdBeam(g, P, x, yBase, x, yTop, 2.0, { cap: 'butt' });
  // finial
  g.fillStyle = bdRamp(BMAT.IRON).lit;
  g.beginPath(); g.arc(x, yTop - 1.2, 1.5, 0, BD_TAU); g.fill();

  const fw = o.w || 15, fh = o.h || 11;
  // cloth: a swallow-tail pennant with a waved trailing edge, so it reads as
  // fabric rather than as a rectangle of colour
  bdLitPath(g, function (c) {
    c.moveTo(x, yTop + 1);
    c.lineTo(x + dir * fw, yTop + 1 + fh * 0.18);
    c.lineTo(x + dir * fw * 0.72, yTop + 1 + fh * 0.5);
    c.lineTo(x + dir * fw, yTop + 1 + fh * 0.86);
    c.lineTo(x, yTop + 1 + fh);
    c.closePath();
  }, S, {
    bbox: [Math.min(x, x + dir * fw), yTop + 1, fw, fh],
    litW: 1.2, edge: true, edgeA: 0.8,
  });
  // fold shadow so the cloth has volume
  g.strokeStyle = bdRgba(S.shade, 0.6);
  g.lineWidth = 1.1;
  g.beginPath();
  g.moveTo(x + dir * fw * 0.34, yTop + 1.6);
  g.quadraticCurveTo(x + dir * fw * 0.42, yTop + 1 + fh * 0.5, x + dir * fw * 0.30, yTop + fh);
  g.stroke();
  // side-lit edge on the hoist
  g.fillStyle = BD_SIDE[side].lit;
  g.fillRect(x - 0.4, yTop + 1, 1.4, fh);
}

/** A small roof-ridge pennant, for buildings too humble for a full banner. */
function bdRidgePennant(g, x, yRidge, side, dir) {
  const P = bdRamp(BMAT.TIMBER);
  const S = bdRamp(BD_SIDE[side].rim);
  bdBeam(g, P, x, yRidge + 1, x, yRidge - 11, 1.3, { cap: 'butt' });
  bdLitPath(g, function (c) {
    c.moveTo(x, yRidge - 11);
    c.lineTo(x + dir * 9, yRidge - 8.6);
    c.lineTo(x, yRidge - 5.6);
    c.closePath();
  }, S, { bbox: [Math.min(x, x + dir * 9), yRidge - 11, 9, 5.4], litW: 0.9, edge: true });
}

/** Fence / paddock rails on posts, with a cast shadow on the ground. */
function bdFence(g, x0, x1, y, h, seed, spacing) {
  const P = bdRamp(BT.TRUNK);
  const rr = bdRnd(seed);
  const step = spacing || 14;
  // ground shadow of the whole run
  g.fillStyle = bdShadow(0.22);
  g.fillRect(x0 + 2, y - 1, x1 - x0, 2.4);
  // rails
  for (let i = 0; i < 2; i++) {
    const ry = y - h * (0.42 + i * 0.38);
    g.fillStyle = P.base; g.fillRect(x0, ry, x1 - x0, 1.8);
    g.fillStyle = P.lit;  g.fillRect(x0, ry, x1 - x0, 0.7);
  }
  // posts
  for (let px = x0; px <= x1; px += step) {
    const ph = h * rr(0.9, 1.08);
    bdBeam(g, P, px, y, px, y - ph, 2.2, { cap: 'butt' });
  }
}

/** A stacked log pile — end-grain rings facing the viewer. */
function bdLogPile(g, cx, yBot, w, rows, seed) {
  const rr = bdRnd(seed);
  const L = bdRamp(BMAT.LOG);
  const r = w / 9;
  for (let row = 0; row < rows; row++) {
    const n = Math.floor(w / (r * 2)) - (row % 2);
    const y = yBot - r - row * r * 1.72;
    const x0 = cx - (n * r * 2) / 2 + r + (row % 2 ? r : 0);
    for (let i = 0; i < n; i++) {
      const x = x0 + i * r * 2 + rr(-0.5, 0.5);
      bdEllipse(g, x, y, r, r * 0.94, L, { litW: 0.7, edge: true, edgeA: 0.7 });
      // heartwood rings, offset up-left so the end grain catches the lamp
      g.strokeStyle = bdRgba(L.shade, 0.55);
      g.lineWidth = 0.7;
      for (let k = 1; k <= 2; k++) {
        g.beginPath();
        g.arc(x + bdSUN.x * r * 0.12, y + bdSUN.y * r * 0.12, r * (0.26 * k), 0, BD_TAU);
        g.stroke();
      }
      g.fillStyle = bdRgba(L.edge, 0.5);
      g.beginPath(); g.arc(x + bdSUN.x * r * 0.2, y + bdSUN.y * r * 0.2, r * 0.14, 0, BD_TAU); g.fill();
    }
  }
}

/**
 * A spoked wheel drawn as a RING — a genuine hole in the silhouette, which
 * nothing else in the settlement has. This is the mine's and the mill's
 * signature at the 8-pixel black-shape test.
 */
function bdWheelRing(g, cx, cy, r, R, spokes) {
  g.save();
  g.lineCap = 'butt';
  // lining
  g.strokeStyle = R.line; g.lineWidth = r * 0.42;
  g.beginPath(); g.arc(cx, cy, r, 0, BD_TAU); g.stroke();
  // rim
  g.strokeStyle = R.base; g.lineWidth = r * 0.28;
  g.beginPath(); g.arc(cx, cy, r, 0, BD_TAU); g.stroke();
  // sunward arc lit, lee arc shaded
  g.strokeStyle = R.lit; g.lineWidth = r * 0.18;
  g.beginPath(); g.arc(cx, cy, r, Math.PI * 0.72, Math.PI * 1.72); g.stroke();
  g.strokeStyle = R.shade; g.lineWidth = r * 0.16;
  g.beginPath(); g.arc(cx, cy, r, Math.PI * 1.78, Math.PI * 0.66); g.stroke();
  // spokes
  const n = spokes || 6;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * BD_TAU;
    const lit = (Math.cos(a) * bdSUN.x + Math.sin(a) * bdSUN.y) > 0;
    g.strokeStyle = lit ? R.lit : R.shade;
    g.lineWidth = r * 0.12;
    g.beginPath();
    g.moveTo(cx, cy);
    g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    g.stroke();
  }
  // hub
  g.fillStyle = R.base;
  g.beginPath(); g.arc(cx, cy, r * 0.2, 0, BD_TAU); g.fill();
  g.fillStyle = R.lit;
  g.beginPath(); g.arc(cx + bdSUN.x * r * 0.06, cy + bdSUN.y * r * 0.06, r * 0.1, 0, BD_TAU); g.fill();
  g.restore();
}

/** A coopered barrel with iron hoops and an end-grain ellipse. */
function bdBarrel(g, cx, yBot, w, h) {
  const W = bdRamp(BMAT.LOG), I = bdRamp(BMAT.IRON);
  bdContactShadow(g, cx, yBot + 1, w * 0.72, h * 0.8, 0.78);
  bdLitPath(g, function (c) {
    c.moveTo(cx - w * 0.42, yBot);
    c.quadraticCurveTo(cx - w * 0.58, yBot - h * 0.5, cx - w * 0.38, yBot - h);
    c.lineTo(cx + w * 0.38, yBot - h);
    c.quadraticCurveTo(cx + w * 0.58, yBot - h * 0.5, cx + w * 0.42, yBot);
    c.closePath();
  }, W, { bbox: [cx - w * 0.6, yBot - h, w * 1.2, h], litW: 0.8, edge: true });
  g.strokeStyle = I.base; g.lineWidth = 1.15;
  for (const fy of [0.20, 0.51, 0.82]) {
    g.beginPath();
    g.moveTo(cx - w * 0.47, yBot - h * fy);
    g.quadraticCurveTo(cx, yBot - h * fy + 1.0, cx + w * 0.47, yBot - h * fy);
    g.stroke();
  }
  g.strokeStyle = I.lit; g.lineWidth = 0.45;
  g.beginPath(); g.moveTo(cx - w * 0.43, yBot - h * 0.84);
  g.lineTo(cx + w * 0.34, yBot - h * 0.84); g.stroke();
  bdEllipse(g, cx, yBot - h, w * 0.38, w * 0.15, W, { litW: 0.55, edge: true });
}

/** A nailed packing crate. Cross-bracing prevents it reading as a plain box. */
function bdCrate(g, cx, yBot, w, h, seed) {
  const P = bdRamp(BMAT.SHINGLE), I = bdRamp(BMAT.IRON);
  bdContactShadow(g, cx, yBot + 1, w * 0.72, h * 0.68, 0.72);
  bdRect(g, cx - w / 2, yBot - h, w, h, P, { litW: 0.85, edge: true });
  g.strokeStyle = bdRgba(P.shade, 0.72); g.lineWidth = 1.05;
  g.beginPath(); g.moveTo(cx - w * 0.38, yBot - h * 0.84); g.lineTo(cx + w * 0.38, yBot - h * 0.16); g.stroke();
  g.beginPath(); g.moveTo(cx + w * 0.38, yBot - h * 0.84); g.lineTo(cx - w * 0.38, yBot - h * 0.16); g.stroke();
  g.fillStyle = P.lit;
  g.fillRect(cx - w / 2, yBot - h, w, 1.2);
  g.fillRect(cx - w / 2, yBot - h, 1.2, h);
  const rr = bdRnd(seed || 1);
  g.fillStyle = I.lit;
  for (let i = 0; i < 5; i++) {
    g.beginPath(); g.arc(cx + rr(-w * 0.36, w * 0.36), yBot - rr(h * 0.12, h * 0.88), 0.55, 0, BD_TAU); g.fill();
  }
}

/** A tied grain or powder sack, deliberately soft among all the hard joinery. */
function bdSack(g, cx, yBot, w, h, seed) {
  const C = bdRamp(BMAT.CANVAS), rr = bdRnd(seed || 1);
  bdContactShadow(g, cx, yBot + 1, w * 0.72, h * 0.65, 0.68);
  bdLitPath(g, function (c) {
    c.moveTo(cx - w * 0.48, yBot);
    c.quadraticCurveTo(cx - w * 0.66, yBot - h * 0.34, cx - w * 0.28, yBot - h * 0.84);
    c.lineTo(cx - w * 0.12, yBot - h);
    c.lineTo(cx + w * 0.12, yBot - h);
    c.lineTo(cx + w * 0.28, yBot - h * 0.84);
    c.quadraticCurveTo(cx + w * 0.66, yBot - h * 0.34, cx + w * 0.48, yBot);
    c.closePath();
  }, C, { bbox: [cx - w * 0.7, yBot - h, w * 1.4, h], litW: 0.75, edge: true });
  g.strokeStyle = bdRgba(C.shade, 0.55); g.lineWidth = 0.7;
  g.beginPath(); g.moveTo(cx - w * 0.22, yBot - h * 0.80); g.quadraticCurveTo(cx + rr(-1, 1), yBot - h * 0.52, cx + w * 0.20, yBot - h * 0.10); g.stroke();
  g.strokeStyle = bdRgba(BMAT.TIMBER_DARK, 0.75); g.lineWidth = 0.9;
  g.beginPath(); g.moveTo(cx - w * 0.24, yBot - h * 0.83); g.lineTo(cx + w * 0.24, yBot - h * 0.83); g.stroke();
}

/** A two-wheel utility cart. Its voids and diagonals remain legible at 8px. */
function bdCart(g, cx, yBot, scale, seed) {
  const k = scale || 1, P = bdRamp(BMAT.TIMBER), I = bdRamp(BMAT.IRON);
  bdContactShadow(g, cx, yBot + 2, 20 * k, 14 * k, 0.84);
  bdPoly(g, [cx - 14 * k, yBot - 15 * k, cx + 11 * k, yBot - 13 * k,
    cx + 8 * k, yBot - 4 * k, cx - 11 * k, yBot - 5 * k], P,
    { litW: 1.0, edge: true, shadeX: 0.70 });
  // separate plank lines and corner ironwork
  g.strokeStyle = bdRgba(P.shade, 0.64); g.lineWidth = 0.75 * k;
  for (let i = 1; i <= 3; i++) {
    const y = yBot - (5 + i * 2.25) * k;
    g.beginPath(); g.moveTo(cx - 11 * k, y); g.lineTo(cx + 8 * k, y - 0.8 * k); g.stroke();
  }
  bdWheelRing(g, cx - 8 * k, yBot - 2 * k, 6.6 * k, I, 8);
  bdWheelRing(g, cx + 7 * k, yBot - 2 * k, 6.6 * k, I, 8);
  bdBeam(g, P, cx + 10 * k, yBot - 8 * k, cx + 30 * k, yBot - 1 * k, 2.0 * k, { cap: 'butt' });
  bdBeam(g, P, cx + 10 * k, yBot - 11 * k, cx + 30 * k, yBot - 4 * k, 1.5 * k, { cap: 'butt' });
  const rr = bdRnd(seed || 1);
  g.fillStyle = I.lit;
  for (let i = 0; i < 4; i++) {
    g.beginPath(); g.arc(cx + rr(-10, 7) * k, yBot - rr(6, 13) * k, 0.55 * k, 0, BD_TAU); g.fill();
  }
}

/** Wall lantern with a small warm glass note and a wrought bracket. */
function bdLantern(g, cx, cy, side) {
  const I = bdRamp(BMAT.IRON), S = bdRamp(BD_SIDE[side].rim);
  bdBeam(g, I, cx - 6, cy - 7, cx, cy, 1.25, { cap: 'butt' });
  bdBeam(g, I, cx - 6, cy - 7, cx - 6, cy - 12, 1.25, { cap: 'butt' });
  bdPoly(g, [cx - 9, cy - 5, cx - 3, cy - 5, cx - 4, cy + 3, cx - 8, cy + 3],
    bdRamp('#C9A24E'), { litW: 0.65, edge: true });
  g.fillStyle = bdRgba('#FFE3A0', 0.78);
  g.fillRect(cx - 7.6, cy - 3.7, 2.6, 5.2);
  g.fillStyle = S.base;
  g.fillRect(cx - 9, cy - 6.2, 6, 1.2);
}

/** Stone trough used by stable yards and civic water points. */
function bdTrough(g, cx, yBot, w) {
  const S = bdRamp(BMAT.STONE), water = bdRamp('#667C82');
  bdContactShadow(g, cx, yBot + 1, w * 0.62, 10, 0.72);
  bdPoly(g, [cx - w / 2, yBot - 8, cx + w / 2, yBot - 8,
    cx + w * 0.42, yBot, cx - w * 0.42, yBot], S, { litW: 0.9, edge: true });
  bdEllipse(g, cx, yBot - 8, w * 0.43, 2.1, water, { litW: 0.55, edge: true });
  g.strokeStyle = bdRgba('#FFF1CE', 0.42); g.lineWidth = 0.55;
  g.beginPath(); g.moveTo(cx - w * 0.22, yBot - 8.5); g.lineTo(cx + w * 0.18, yBot - 8.2); g.stroke();
}

/** Low clipped planting bed, with flowers held away from team-colour hues. */
function bdGardenBed(g, cx, cy, w, seed) {
  const rr = bdRnd(seed || 1), S = bdRamp(BMAT.STONE_ROUGH);
  bdLitPath(g, function (c) {
    c.ellipse(cx, cy, w * 0.5, 7, 0, 0, BD_TAU);
  }, S, { bbox: [cx - w / 2, cy - 7, w, 14], litW: 0.65 });
  g.fillStyle = bdLawful(BT.EARTH_DARK);
  g.beginPath(); g.ellipse(cx, cy - 1, w * 0.42, 4.6, 0, 0, BD_TAU); g.fill();
  for (let i = 0; i < Math.round(w * 0.7); i++) {
    const x = cx + rr(-w * 0.38, w * 0.38), y = cy + rr(-3.2, 2.5);
    g.strokeStyle = bdRgba(BT.FOLIAGE_LIT, 0.75); g.lineWidth = 0.7;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + rr(-1, 1), y - rr(2.5, 6)); g.stroke();
    if (i % 4 === 0) {
      g.fillStyle = i % 8 ? '#D4B35C' : '#E6D9BA';
      g.beginPath(); g.arc(x, y - rr(3.8, 6.2), 0.85, 0, BD_TAU); g.fill();
    }
  }
}

/** Irregular dressed-stone apron / lane, painted behind the structure. */
function bdCobblePatch(g, cx, cy, rx, ry, seed, muddy) {
  const rr = bdRnd(seed || 1);
  const base = bdRamp(bdLawful(muddy ? bdMix(BT.ROAD_BED, BT.MUD, 0.48) : bdMix(BT.ROCK, BT.ROAD_BED, 0.34)));
  g.save();
  g.globalCompositeOperation = 'destination-over';
  // A scalloped, hand-laid perimeter. A perfect ellipse reads as a plastic
  // wargame base at close zoom; this irregular edge dissolves into the board.
  const edge = [];
  for (let i = 0; i < 28; i++) {
    const a = i / 28 * BD_TAU;
    const k = rr(0.92, 1.05);
    edge.push([cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k]);
  }
  g.beginPath();
  g.moveTo((edge[0][0] + edge[27][0]) / 2, (edge[0][1] + edge[27][1]) / 2);
  for (let i = 0; i < edge.length; i++) {
    const p = edge[i], q = edge[(i + 1) % edge.length];
    g.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
  }
  g.closePath();
  g.clip();
  g.fillStyle = bdRgba(base.shade, 0.76);
  g.fillRect(cx - rx, cy - ry, rx * 2, ry * 2);
  const rowH = muddy ? 5.2 : 4.2;
  for (let row = -Math.ceil(ry / rowH); row <= Math.ceil(ry / rowH); row++) {
    const y = cy + row * rowH + rr(-0.5, 0.5);
    let x = cx - rx - (row & 1 ? 5 : 0);
    while (x < cx + rx) {
      const w = rr(muddy ? 6 : 5, muddy ? 12 : 10), h = rowH - 1;
      const tone = rr(0, 1);
      g.fillStyle = bdRgba(tone > 0.72 ? base.lit : tone > 0.23 ? base.base : base.shade, muddy ? 0.52 : 0.84);
      g.fillRect(x + 0.7, y - h / 2, w - 1.1, h);
      g.fillStyle = bdRgba(base.edge, muddy ? 0.18 : 0.36);
      g.fillRect(x + 0.8, y - h / 2, w - 1.4, 0.55);
      x += w;
    }
  }
  if (muddy) {
    g.strokeStyle = bdRgba(BT.EARTH_DARK, 0.54); g.lineWidth = 1.5;
    for (const dx of [-rx * 0.24, rx * 0.24]) {
      g.beginPath(); g.moveTo(cx + dx - rx * 0.18, cy - ry); g.quadraticCurveTo(cx + dx + 2, cy, cx + dx + rx * 0.16, cy + ry); g.stroke();
    }
  }
  g.restore();
}

/** A compact blacksmith tool rack: tongs, hammers and a lit anvil edge. */
function bdToolRack(g, cx, yBot, scale) {
  const k = scale || 1, W = bdRamp(BMAT.TIMBER), I = bdRamp(BMAT.IRON);
  bdBeam(g, W, cx - 11 * k, yBot, cx - 11 * k, yBot - 20 * k, 2 * k, { cap: 'butt' });
  bdBeam(g, W, cx + 11 * k, yBot, cx + 11 * k, yBot - 20 * k, 2 * k, { cap: 'butt' });
  bdBeam(g, W, cx - 12 * k, yBot - 17 * k, cx + 12 * k, yBot - 17 * k, 2 * k, { cap: 'butt' });
  for (let i = -1; i <= 1; i++) {
    const x = cx + i * 7 * k;
    bdBeam(g, I, x, yBot - 16 * k, x + i * 1.5 * k, yBot - 4 * k, 1.1 * k, { cap: 'round' });
    g.strokeStyle = I.lit; g.lineWidth = 0.7 * k;
    g.beginPath(); g.arc(x, yBot - 3 * k, 2.2 * k, 0, BD_TAU); g.stroke();
  }
}

/**
 * Functional yard dressing. Every type gets a distinct foreground story and
 * a worked ground surface, but everything remains part of its once-baked
 * sprite. This is the visual-density pass that turns isolated icons into a
 * lived-in 18th-century settlement without touching the per-frame hot path.
 */
function bdPaintSceneDressing(g, G, o) {
  const w = o.def.w, h = o.def.h, y = G.yG + h * 0.10;
  const left = -w * 0.43, right = w * 0.43;
  const seed = o.seed ^ 0x51f15e;

  if (o.type === 'town_center') {
    bdCobblePatch(g, 0, y + 6, w * 0.62, h * 0.23, seed, false);
    bdLantern(g, -G.bw * 0.56, G.yG - h * 0.19, o.side);
    bdLantern(g, G.bw * 0.56, G.yG - h * 0.19, o.side);
    if (o.nation === 'england') {
      // A formal civic forecourt keeps the grand British hall uncluttered.
      bdGardenBed(g, left * 1.02, y + 5, w * 0.18, seed + 1);
      bdGardenBed(g, right * 1.02, y + 5, w * 0.18, seed + 2);
    } else {
      bdGardenBed(g, left * 0.92, y + 3, w * 0.24, seed + 1);
      bdGardenBed(g, right * 0.92, y + 3, w * 0.24, seed + 2);
      bdCrate(g, right + 2, y + 4, 13, 10, seed + 3);
      bdBarrel(g, right - 11, y + 5, 9, 13);
    }
  } else if (o.type === 'house') {
    bdCobblePatch(g, 0, y + 2, w * 0.54, h * 0.18, seed, false);
    bdGardenBed(g, right * 0.88, y + 3, w * 0.30, seed + 4);
    bdBarrel(g, left, y + 4, 9, 14);
    bdCrate(g, left + 10, y + 5, 10, 8, seed + 5);
    bdLantern(g, G.bw * 0.38, G.yG - h * 0.16, o.side);
  } else if (o.type === 'mill') {
    bdCobblePatch(g, 0, y + 4, w * 0.58, h * 0.22, seed, true);
    bdCart(g, right - 4, y + 4, 0.72, seed + 6);
    bdSack(g, left + 2, y + 4, 9, 13, seed + 7);
    bdSack(g, left + 11, y + 5, 10, 15, seed + 8);
    bdSack(g, left + 19, y + 4, 8, 11, seed + 9);
  } else if (o.type === 'lumber_camp') {
    bdCobblePatch(g, 0, y + 5, w * 0.62, h * 0.22, seed, true);
    bdCart(g, right - 16, y + 5, 0.66, seed + 10);
    bdToolRack(g, left + 4, y + 3, 0.72);
  } else if (o.type === 'mine') {
    bdCobblePatch(g, 0, y + 5, w * 0.62, h * 0.24, seed, true);
    const I = bdRamp(BMAT.IRON), T = bdRamp(BMAT.TIMBER);
    for (const dx of [-7, 7]) bdBeam(g, I, dx - 24, y + 5, dx + 30, y + 1, 1.25, { cap: 'butt' });
    for (let x = -22; x <= 28; x += 8) bdBeam(g, T, x, y + 8, x + 1, y - 1, 1.6, { cap: 'butt' });
    bdToolRack(g, left + 4, y + 3, 0.68);
    bdBarrel(g, right - 2, y + 5, 9, 12);
  } else if (o.type === 'barracks') {
    bdCobblePatch(g, 0, y + 4, w * 0.60, h * 0.20, seed, false);
    bdCrate(g, right - 5, y + 5, 15, 11, seed + 11);
    bdCrate(g, right - 18, y + 4, 12, 9, seed + 12);
    bdBarrel(g, left + 3, y + 5, 9, 13);
    bdLantern(g, G.bw * 0.36, G.yG - h * 0.18, o.side);
  } else if (o.type === 'stable') {
    bdCobblePatch(g, 0, y + 5, w * 0.62, h * 0.22, seed, true);
    bdTrough(g, left + 7, y + 5, 25);
    bdCart(g, right - 12, y + 5, 0.75, seed + 13);
    bdSack(g, right - 29, y + 5, 10, 14, seed + 14);
  } else if (o.type === 'foundry') {
    bdCobblePatch(g, 0, y + 5, w * 0.60, h * 0.22, seed, false);
    bdToolRack(g, right - 5, y + 4, 0.78);
    bdCrate(g, left + 2, y + 5, 14, 10, seed + 15);
    bdBarrel(g, left + 15, y + 4, 9, 13);
    const rr = bdRnd(seed + 16);
    for (let i = 0; i < 18; i++) {
      g.fillStyle = bdRgba(i % 3 ? '#292A2A' : '#4A4338', rr(0.55, 0.9));
      g.beginPath(); g.arc(right + rr(-13, 12), y + rr(-2, 5), rr(1.2, 3.2), 0, BD_TAU); g.fill();
    }
  } else if (o.type === 'tower') {
    bdCobblePatch(g, 0, y + 4, w * 0.58, h * 0.18, seed, false);
    bdBarrel(g, right - 3, y + 5, 9, 13);
    bdBarrel(g, right - 12, y + 4, 8, 11);
    bdCrate(g, left + 5, y + 5, 12, 9, seed + 17);
    bdLantern(g, G.bw * 0.52, G.yG - h * 0.16, o.side);
  }
}

/** Sub-pixel pigment, soot and rain marks, clipped to already-painted pixels. */
function bdPassSurfacePatina(g, box, seed) {
  const rr = bdRnd(seed ^ 0x6ac690c5);
  g.save();
  g.globalCompositeOperation = 'source-atop';
  for (let i = 0; i < 320; i++) {
    const x = rr(box[0], box[0] + box[2]), y = rr(box[1], box[1] + box[3]);
    const light = rr(0, 1) > 0.72;
    g.fillStyle = light ? 'rgba(255,241,206,0.055)' : 'rgba(38,35,38,0.045)';
    g.beginPath(); g.arc(x, y, rr(0.18, 0.72), 0, BD_TAU); g.fill();
  }
  // Vertical rain streaks are sparse and faint; repetition would look printed.
  g.strokeStyle = 'rgba(44,42,43,0.065)'; g.lineWidth = 0.42;
  for (let i = 0; i < 24; i++) {
    const x = rr(box[0], box[0] + box[2]), y = rr(box[1], box[1] + box[3] * 0.72);
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + rr(-0.3, 0.3), y + rr(3, 11)); g.stroke();
  }
  g.restore();
}

/** Cached structural damage: cracks, soot, broken glazing and foreground debris. */
function bdPaintDamage(g, G, o, stage) {
  if (!stage) return;
  const rr = bdRnd(o.seed ^ (stage * 0x45d9f3b));
  const yTop = G.yE + 4, yBot = G.yG - G.plinth;
  const cracks = stage === 1 ? 4 : 9;
  g.save();
  g.strokeStyle = bdShadow(stage === 1 ? 0.52 : 0.76);
  g.lineWidth = stage === 1 ? 0.8 : 1.15;
  for (let i = 0; i < cracks; i++) {
    const x = rr(-G.bw * 0.82, G.bw * 0.82), y = rr(yTop, yBot - 5);
    g.beginPath(); g.moveTo(x, y);
    let px = x, py = y;
    for (let k = 0; k < (stage === 1 ? 3 : 5); k++) {
      px += rr(-4.2, 4.2); py += rr(2.0, 5.8); g.lineTo(px, py);
    }
    g.stroke();
    if (stage === 2 && i % 2 === 0) {
      g.beginPath(); g.moveTo(px, py); g.lineTo(px + rr(-6, 6), py + rr(2, 5)); g.stroke();
    }
  }
  // smoke-blackened roof holes and shattered windows read clearly from above
  g.fillStyle = bdRgba('#1B181A', stage === 1 ? 0.28 : 0.58);
  for (let i = 0; i < stage + 1; i++) {
    g.beginPath();
    g.ellipse(rr(-G.rr * 0.62, G.rr * 0.62), rr(G.yR + 4, G.yE - 3), rr(3, 7), rr(1.8, 3.8), rr(-0.3, 0.3), 0, BD_TAU);
    g.fill();
  }
  if (stage === 2) {
    const P = bdRamp(BMAT.SHINGLE), stone = bdRamp(BMAT.STONE_ROUGH);
    // emergency boarding over one front opening
    const bx = rr(-G.bw * 0.55, G.bw * 0.55), by = yTop + (yBot - yTop) * 0.44;
    for (let i = -1; i <= 1; i++) bdBeam(g, P, bx - 8, by + i * 4, bx + 8, by + i * 2, 1.8, { cap: 'butt' });
    // masonry rubble accumulated on the near edge
    for (let i = 0; i < 18; i++) {
      const x = rr(-G.bw, G.bw), y = G.yG + rr(-1, 8), r = rr(1.1, 3.1);
      bdPoly(g, [x - r, y, x - r * 0.45, y - r, x + r * 0.7, y - r * 0.65, x + r, y],
        stone, { litW: 0.45, line: false });
    }
  }
  g.restore();
}


/* ---------------------------------------------------------------------------
   5. THE SHELL — walls and roof
   Local coordinates: origin at the building's centre (drawBuilding has already
   translated), +y down. Everything is derived from def.w / def.h so a type's
   proportions follow its footprint automatically.

   ROOF GEOMETRY. The ridge runs left-to-right and the roof is HIPPED, so the
   piece presents three planes at once: a left hip facing up-left (full LIT),
   the main slope (BASE, with the shade block over its down-right region), and
   a right hip facing down-right (SHADE). Plus a thin band of the back slope
   visible above the ridge, which faces up and therefore also catches the lamp.
   Four distinct values on one roof is what gives a building volume, and it is
   exactly the bible's per-shape application rule applied to a solid.
   ------------------------------------------------------------------------ */

function bdGeometry(o) {
  const w = o.w, h = o.h;
  const bw    = w * (o.bwK    == null ? 0.40 : o.bwK);      // wall half-width
  const yG    = h * (o.groundK == null ? 0.42 : o.groundK); // front ground line
  const wallH = h * (o.wallK  == null ? 0.52 : o.wallK);
  const yE    = yG - wallH;                                  // eave line
  const over  = w * (o.overK  == null ? 0.06 : o.overK);     // eave overhang
  const rw    = bw + over;                                   // roof half-width
  const roofH = h * (o.roofK  == null ? 0.46 : o.roofK);
  const yR    = yE - roofH;                                  // ridge
  const rr    = rw * (o.hipK  == null ? 0.55 : o.hipK);      // ridge half-length
  const plinth = h * (o.plinthK == null ? 0.11 : o.plinthK);
  // Every shell has a real down-right volume, projected obliquely into the
  // world. The older façade-only stamps had excellent surface painting but
  // still read as theatre flats; these two values expose a second wall and
  // roof face while keeping the simulation's top-down footprint unchanged.
  const depth = w * (o.depthK == null ? 0.165 : o.depthK);
  const rise = depth * (o.riseK == null ? 0.46 : o.riseK);
  return {
    w: w, h: h, bw: bw, yG: yG, wallH: wallH, yE: yE,
    over: over, rw: rw, roofH: roofH, yR: yR, rr: rr, plinth: plinth,
    depth: depth, rise: rise,
    height: yG - yR,                                          // for shadow length
  };
}

/**
 * The silhouette path of the whole shell, used for the hard cast shadow.
 */
function bdShellSilhouette(G) {
  return function (c) {
    c.moveTo(-G.bw, G.yG);
    c.lineTo(-G.bw, G.yE);
    c.lineTo(-G.rw, G.yE);
    c.lineTo(-G.rr, G.yR);
    c.lineTo(G.rr + G.depth, G.yR - G.rise);
    c.lineTo(G.rw + G.depth, G.yE - G.rise);
    c.lineTo(G.bw + G.depth, G.yG - G.rise);
    c.lineTo(G.bw, G.yG);
    c.closePath();
  };
}

/** Stone footing, wall body, framing or coursing, and the eave shadow. */
function bdWalls(g, G, o) {
  const wall = o.wall || bdRamp(BMAT.PLASTER);
  const seed = o.seed || 1;

  // --- footing / plinth: every building meets the board through stone. This
  // is what stops a wall looking like it was pushed into the grass.
  if (o.plinth !== false) {
    const F = bdRamp(BMAT.STONE_ROUGH);
    const px = -G.bw - 1.6, pw = G.bw * 2 + 3.2;
    bdPoly(g, [G.bw + 1.6, G.yG - G.plinth, G.bw + G.depth + 1.6, G.yG - G.plinth - G.rise,
      G.bw + G.depth + 1.6, G.yG - G.rise, G.bw + 1.6, G.yG], F,
    { fill: F.shade, shade: false, litW: 0.65, edge: true });
    bdRect(g, px, G.yG - G.plinth, pw, G.plinth, F, { litW: 1.1 });
    bdStoneCourses(g, function (c) { c.rect(px, G.yG - G.plinth, pw, G.plinth); },
      px, G.yG - G.plinth, pw, G.plinth, F, seed * 7 + 3, G.plinth * 0.52);
  }

  // --- wall body
  const wy = G.yE, wh = G.yG - G.plinth - G.yE;
  const sidePath = function (c) {
    c.moveTo(G.bw, wy);
    c.lineTo(G.bw + G.depth, wy - G.rise);
    c.lineTo(G.bw + G.depth, wy + wh - G.rise);
    c.lineTo(G.bw, wy + wh);
    c.closePath();
  };
  bdLitPath(g, sidePath, wall, {
    bbox: [G.bw, wy - G.rise, G.depth, wh + G.rise],
    fill: wall.shade, shade: false, litW: 0.7, edge: true, edgeA: 0.58,
  });
  // Perspective joints make the extra face read as masonry/timber instead of
  // a single darker polygon. They are clipped and baked once, so the added
  // architectural depth has no per-frame cost.
  g.save();
  g.beginPath(); sidePath(g); g.clip();
  g.strokeStyle = bdRgba(wall.line, 0.48);
  g.lineWidth = 0.65;
  const course = Math.max(3.2, wh * 0.13);
  for (let cy = wy + course; cy < wy + wh; cy += course) {
    const t = (cy - wy) / Math.max(1, wh);
    g.beginPath();
    g.moveTo(G.bw, cy);
    g.lineTo(G.bw + G.depth, cy - G.rise);
    g.stroke();
    if (o.material === 'stone' || o.material === 'log') {
      const jointT = ((Math.floor(t * 20) & 1) ? 0.35 : 0.68);
      const jx = G.bw + G.depth * jointT;
      const jy = cy - G.rise * jointT;
      g.beginPath(); g.moveTo(jx, jy - course); g.lineTo(jx, jy); g.stroke();
    }
  }
  for (let t = 0.32; t < 0.9; t += 0.32) {
    g.beginPath();
    g.moveTo(G.bw + G.depth * t, wy - G.rise * t);
    g.lineTo(G.bw + G.depth * t, wy + wh - G.rise * t);
    g.stroke();
  }
  g.restore();
  bdRect(g, -G.bw, wy, G.bw * 2, wh + 1, wall, { litW: 1.5, edge: true, edgeA: 0.75 });

  if (o.material === 'stone') {
    bdStoneCourses(g, function (c) { c.rect(-G.bw, wy, G.bw * 2, wh); },
      -G.bw, wy, G.bw * 2, wh, wall, seed * 13 + 1, Math.max(3, wh * 0.13));
  } else if (o.material === 'plank') {
    bdPlankWall(g, -G.bw, wy, G.bw * 2, wh, wall, seed * 17 + 5);
  } else if (o.material === 'log') {
    // horizontal log courses with cross-lapped corner notches
    const rr2 = bdRnd(seed * 19);
    const ch = Math.max(3.2, wh * 0.15);
    for (let cy = wy; cy < wy + wh; cy += ch) {
      const tone = rr2(0, 1);
      g.fillStyle = tone > 0.6 ? wall.lit : tone > 0.28 ? wall.base : wall.shade;
      g.fillRect(-G.bw, cy, G.bw * 2, ch - 0.9);
      g.fillStyle = bdRgba(wall.line, 0.6);
      g.fillRect(-G.bw, cy + ch - 1.2, G.bw * 2, 1.2);
      g.fillStyle = bdRgba(wall.edge, 0.35);
      g.fillRect(-G.bw, cy, G.bw * 2, 0.7);
    }
    // protruding notched log ends at both corners
    for (let cy = wy; cy < wy + wh; cy += ch * 2) {
      bdEllipse(g, -G.bw - 1.6, cy + ch * 0.5, 2.0, ch * 0.42, wall, { litW: 0.6 });
      bdEllipse(g, G.bw + 1.6, cy + ch * 0.5, 2.0, ch * 0.42, wall, { litW: 0.6 });
    }
  } else if (o.material !== 'plain') {
    bdTimberFrame(g, -G.bw + 1, wy + 1, G.bw * 2 - 2, wh - 2, seed * 23 + 9, o.bays);
  }

  // --- the eave shadow the roof overhang throws onto the wall. Offset
  // down-right and clipped to the wall, so it declares the sun on the one
  // surface the player looks at most.
  g.save();
  g.beginPath(); g.rect(-G.bw, wy, G.bw * 2, wh + 1); g.clip();
  const eg = g.createLinearGradient(0, wy, 0, wy + G.h * 0.16);
  eg.addColorStop(0, bdShadow(0.46));
  eg.addColorStop(1, bdShadow(0));
  g.fillStyle = eg;
  g.fillRect(-G.bw - 1, wy, G.bw * 2 + 2, G.h * 0.16);
  g.restore();

  // --- ground-line occlusion where wall meets board
  bdAO(g, 0, G.yG, G.bw * 1.05, G.h * 0.09, 0.30);
}

/** The hipped roof: four planes, visible courses, ridge cap and rake boards. */
function bdRoof(g, G, o) {
  const R = o.roof || bdRamp(BMAT.TILE);
  const kind = o.roofKind || 'tile';
  const seed = o.seed || 1;
  const rw = G.rw, rr = G.rr, yE = G.yE, yR = G.yR;
  const backH = (o.backK == null ? 0.17 : o.backK) * (yE - yR);

  // Down-right roof plane of the extruded shell. Its colder, darker value and
  // converging tile seams establish the same oblique volume as the side wall.
  const sideRoof = [rr, yR, rr + G.depth, yR - G.rise,
    rw + G.depth, yE - G.rise, rw, yE];
  bdPoly(g, sideRoof, R, {
    fill: R.shade, shade: false, litW: 0.65, edge: true, edgeA: 0.65,
  });
  g.save();
  g.beginPath();
  g.moveTo(sideRoof[0], sideRoof[1]);
  for (let i = 2; i < sideRoof.length; i += 2) g.lineTo(sideRoof[i], sideRoof[i + 1]);
  g.closePath(); g.clip();
  g.strokeStyle = bdRgba(R.line, 0.58); g.lineWidth = 0.65;
  for (let t = 0.18; t < 0.92; t += 0.18) {
    const ax = rr + (rw - rr) * t, ay = yR + (yE - yR) * t;
    g.beginPath(); g.moveTo(ax, ay); g.lineTo(ax + G.depth, ay - G.rise); g.stroke();
  }
  g.strokeStyle = bdRgba(R.edge, 0.38); g.lineWidth = 0.55;
  for (let t = 0.25; t < 0.9; t += 0.25) {
    g.beginPath();
    g.moveTo(rr + G.depth * t, yR - G.rise * t);
    g.lineTo(rw + G.depth * t, yE - G.rise * t);
    g.stroke();
  }
  g.restore();

  // --- back slope, visible as a band above the ridge. Faces up, so LIT.
  bdPoly(g, [-rr, yR, rr, yR, rr * 0.86, yR - backH, -rr * 0.86, yR - backH],
    R, { fill: R.lit, shade: false, litW: 1.0, edge: true, edgeA: 0.85 });

  // --- main slope as one solid, then the two hips carved out of it by tone
  const slope = function (c) {
    c.moveTo(-rw, yE);
    c.lineTo(rw, yE);
    c.lineTo(rr, yR);
    c.lineTo(-rr, yR);
    c.closePath();
  };
  bdLitPath(g, slope, R, {
    bbox: [-rw, yR, rw * 2, yE - yR],
    shadeX: 0.70, shadeY: 0.82, litW: 1.6, lineW: 1.4,
  });

  // left hip — faces up-left, full LIT
  g.save();
  g.beginPath(); slope(g); g.clip();
  g.fillStyle = R.lit;
  g.beginPath();
  g.moveTo(-rw - 2, yE + 2);
  g.lineTo(-rr, yR - 2);
  g.lineTo(-rr - (rw - rr) * 0.30, yR - 2);
  g.lineTo(-rw - 2, yE + 2);
  g.closePath();
  g.fill();
  // right hip — faces down-right, SHADE
  g.fillStyle = R.shade;
  g.beginPath();
  g.moveTo(rw + 2, yE + 2);
  g.lineTo(rr, yR - 2);
  g.lineTo(rr + (rw - rr) * 0.30, yR - 2);
  g.lineTo(rw + 2, yE + 2);
  g.closePath();
  g.fill();
  g.restore();

  // --- courses over everything, so the hip creases read as folds in one
  // continuous covering rather than as three separate panels
  bdRoofCourses(g, slope, -rw, yR, rw * 2, yE - yR, R, kind, seed * 29 + 11, o.pitch);

  // --- hip creases: a dark line with a lit lip on its sunward side
  g.save();
  g.beginPath(); slope(g); g.clip();
  g.lineCap = 'round';
  g.strokeStyle = bdRgba(R.line, 0.8); g.lineWidth = 1.6;
  g.beginPath(); g.moveTo(-rw, yE); g.lineTo(-rr, yR); g.stroke();
  g.beginPath(); g.moveTo(rw, yE); g.lineTo(rr, yR); g.stroke();
  g.strokeStyle = bdRgba(R.edge, 0.55); g.lineWidth = 0.8;
  g.beginPath(); g.moveTo(-rw + 1.2, yE); g.lineTo(-rr + 1.0, yR); g.stroke();
  g.restore();

  // --- ridge cap: a raised capping course, lit along its top edge
  const C = bdRamp(o.ridgeHex || bdMix(R.base, BMAT.STONE, 0.22));
  bdRect(g, -rr - 1.4, yR - 2.2, rr * 2 + 2.8, 2.8, C, { litW: 0.9, edge: true });

  // --- eave course: the thick bottom edge of the covering, plus the fascia
  // board beneath it and the shadow it throws
  g.fillStyle = bdRgba(R.shade, 0.85);
  g.fillRect(-rw, yE - 1.6, rw * 2, 2.4);
  const F = bdRamp(BMAT.TIMBER);
  g.fillStyle = F.base; g.fillRect(-rw, yE + 0.6, rw * 2, 1.9);
  g.fillStyle = F.lit;  g.fillRect(-rw, yE + 0.6, rw * 2, 0.7);
  g.fillStyle = bdRgba(R.edge, 0.5);
  g.fillRect(-rw, yE - 1.8, rw * 1.1, 0.8);

  // --- rafter feet showing under the overhang, at both ends only (cheap, and
  // it is the detail that reads as "built" at 2x zoom)
  g.fillStyle = bdRgba(F.shade, 0.9);
  for (let i = 0; i < 3; i++) {
    g.fillRect(-rw + 2 + i * 3.4, yE + 2.4, 1.6, 1.6);
    g.fillRect(rw - 5.6 - i * 3.4, yE + 2.4, 1.6, 1.6);
  }
}

/** Ottoman variant: a lead dome on a drum, in place of a hipped roof. */
function bdDome(g, G, o) {
  const R = o.roof || bdRamp(BMAT.SLATE);
  const cx = 0, base = G.yE + 1;
  const dr = G.rw * 0.82;

  // drum
  const D = bdRamp(bdMix(BMAT.STONE, R.base, 0.25));
  bdRect(g, -dr * 0.92, base - G.h * 0.10, dr * 1.84, G.h * 0.10 + 1, D, { litW: 1.2 });

  // dome as a half-ellipse: base fill, a hard shade crescent on the down-right,
  // and a lit crescent up-left. No gradient — hard-edged, like everything else.
  const dy = base - G.h * 0.10;
  const dh = G.roofH * 1.05;
  bdLitPath(g, function (c) {
    c.moveTo(-dr, dy);
    c.bezierCurveTo(-dr, dy - dh * 1.28, dr, dy - dh * 1.28, dr, dy);
    c.closePath();
  }, R, { bbox: [-dr, dy - dh, dr * 2, dh], shadeX: 0.64, shadeY: 1, litW: 1.8, edge: true });

  // ribbing — meridian lines, each with a lit lip on its sunward side
  g.save();
  g.beginPath();
  g.moveTo(-dr, dy);
  g.bezierCurveTo(-dr, dy - dh * 1.28, dr, dy - dh * 1.28, dr, dy);
  g.closePath();
  g.clip();
  for (let i = -3; i <= 3; i++) {
    const t = i / 3.4;
    g.strokeStyle = bdRgba(R.line, 0.45); g.lineWidth = 1.0;
    g.beginPath();
    g.moveTo(dr * t, dy);
    g.quadraticCurveTo(dr * t * 0.6, dy - dh * 0.75, 0, dy - dh * 0.96);
    g.stroke();
  }
  g.restore();

  // finial and crescent
  const M = bdRamp('#C9A24E');
  bdBeam(g, M, cx, dy - dh * 0.94, cx, dy - dh * 1.18, 1.6, { cap: 'butt' });
  g.strokeStyle = M.lit; g.lineWidth = 1.8;
  g.beginPath();
  g.arc(cx + 1.2, dy - dh * 1.30, 3.2, Math.PI * 0.42, Math.PI * 1.52);
  g.stroke();
  g.strokeStyle = M.edge; g.lineWidth = 0.7;
  g.beginPath();
  g.arc(cx + 1.0, dy - dh * 1.32, 3.2, Math.PI * 0.72, Math.PI * 1.42);
  g.stroke();
}


/* ---------------------------------------------------------------------------
   6. THE TEN BUILDING PAINTERS
   ACCEPTANCE TEST — the 8-pixel black-shape gate, applied to the building set
   as the bible requires. Rendered as pure black at 8px height these must all
   remain tellable apart, so each type is given ONE structural signature that
   lives in the outline, not in its colour:
     town_center  centered clock cupola over a flat balustraded civic roof
     house        small, plain, single gable + one chimney
     farm         flat — no vertical mass at all, the only such piece
     mill         a CROSS of four sails, unmistakable at any size
     lumber_camp  low mono-pitch lean-to + a stepped stack of log ends
     mine         A-frame headframe triangle with a RING (pulley) in it
     barracks     long low mass fronted by a row of sharpened stakes
     stable       long mass pierced by a large arched HOLE
     foundry      wide mass with a tall chimney hard against its right edge
     tower        narrow, tall, with a notched (crenellated) crown
   ------------------------------------------------------------------------ */

/** Shared: roof material tinted a few points toward the nation's roof colour,
 *  so a settlement reads as one nation without every roof being identical. */
function bdRoofMat(baseHex, natRoof, t) {
  return bdRamp(bdMix(baseHex, natRoof, t == null ? 0.22 : t));
}

function bdPaintEnglishTownCenter(g, o) {
  const def = o.def;
  const G = bdGeometry({
    w: def.w, h: def.h, bwK: 0.37, groundK: 0.42, wallK: 0.70,
    overK: 0.025, roofK: 0.06, hipK: 0.90, plinthK: 0.15,
    depthK: 0.18, riseK: 0.46,
  });
  const wall = bdRamp('#C7B58E');
  const panel = bdRamp('#D6C18F');
  const Q = bdRamp('#D9D3C3');
  const glass = bdRamp(BMAT.GLASS);
  const roof = bdRamp(bdMix(BMAT.SLATE, '#77756E', 0.48));

  bdWalls(g, G, { wall: wall, seed: o.seed, material: 'plain' });

  // Deep sash windows on the visible side elevation. Their skew follows the
  // same projection as the wall, so they remain embedded in the architecture.
  for (const t of [0.28, 0.73]) {
    const half = 0.13;
    const x0 = G.bw + G.depth * (t - half), x1 = G.bw + G.depth * (t + half);
    const y0 = G.yE + 12 - G.rise * (t - half), y1 = G.yE + 12 - G.rise * (t + half);
    bdPoly(g, [x0 - 1.2, y0 - 1.3, x1 + 1.2, y1 - 1.3,
      x1 + 1.2, y1 + 16.3, x0 - 1.2, y0 + 16.3], Q,
    { fill: Q.base, shade: false, litW: 0.5, edge: true });
    bdPoly(g, [x0, y0, x1, y1, x1, y1 + 14, x0, y0 + 14], glass,
      { fill: glass.shade, shade: false, litW: 0.35 });
    g.strokeStyle = bdRgba(Q.lit, 0.78); g.lineWidth = 0.55;
    g.beginPath(); g.moveTo((x0 + x1) / 2, (y0 + y1) / 2);
    g.lineTo((x0 + x1) / 2, (y0 + y1) / 2 + 14); g.stroke();
  }

  const facadeBottom = G.yG - G.plinth;
  const facadeH = facadeBottom - G.yE;
  const lowerTop = G.yE + facadeH * 0.66;

  // Warm recessed bays behind the pale monumental order reproduce the deep
  // gold-and-stone rhythm of the reference without flattening into stripes.
  for (const cx of [-G.bw * 0.62, 0, G.bw * 0.62]) {
    bdRect(g, cx - G.bw * 0.19, G.yE + 4.5, G.bw * 0.38, lowerTop - G.yE - 7,
      panel, { litW: 0.55, edge: true, edgeA: 0.45 });
    bdSashWindow(g, cx, G.yE + facadeH * 0.35, 10.5, 23, {
      trim: '#DED8C8', frame: '#E7E1D3', keystone: true,
    });
  }

  // Rusticated ground floor and a projecting string course support the tall
  // upper order. The reference building is visibly raised above the street.
  bdStoneCourses(g, function (c) { c.rect(-G.bw, lowerTop, G.bw * 2, facadeBottom - lowerTop); },
    -G.bw, lowerTop, G.bw * 2, facadeBottom - lowerTop, Q, o.seed * 17, 4.0, { ao: false });
  bdRect(g, -G.bw - 2.2, lowerTop - 1.2, G.bw * 2 + 4.4, 3.4, Q, { litW: 0.8, edge: true });
  bdSashWindow(g, -G.bw * 0.58, lowerTop + 8.0, 8.2, 9.0, { keystone: false });
  bdSashWindow(g, G.bw * 0.58, lowerTop + 8.0, 8.2, 9.0, { keystone: false });
  bdDoor(g, 0, facadeBottom, 12.5, facadeBottom - lowerTop - 1.5, BD_SIDE[o.side].rim, {});

  // Ashlar corners run the full height, alternating long and short blocks.
  const qh = facadeH / 9;
  for (let i = 0; i < 9; i++) {
    const inset = i % 2 ? 1.5 : 0;
    bdRect(g, -G.bw - 1.2, G.yE + i * qh, 8.0 - inset, qh - 0.45, Q, { litW: 0.6 });
    bdRect(g, G.bw - 6.8 + inset, G.yE + i * qh, 8.0 - inset, qh - 0.45, Q, { litW: 0.6 });
  }

  // Four colossal fluted columns carry a continuous entablature, matching the
  // reference's unmistakable three-bay neoclassical front.
  for (const cx of [-G.bw * 0.86, -G.bw * 0.29, G.bw * 0.29, G.bw * 0.86]) {
    bdClassicalColumn(g, cx, G.yE + 1.2, lowerTop + 2.2, 5.8, Q);
  }
  bdDentilCourse(g, -G.bw - 3.2, G.yE - 3.4, G.bw * 2 + 6.4, Q, 22);
  bdRect(g, -G.bw - 4, G.yE - 6.3, G.bw * 2 + 8, 3.1, Q, { litW: 0.8, edge: true });

  // Flat lead roof deck, then the full perimeter balustrade and urns. This is
  // the defining break from the previous pitched-roof Georgian model.
  const deckY = G.yE - 6.0;
  bdPoly(g, [-G.bw - 4, deckY, G.bw + 4, deckY,
    G.bw + G.depth + 4, deckY - G.rise, -G.bw + G.depth - 4, deckY - G.rise], roof,
  { fill: roof.lit, shade: false, litW: 0.8, edge: true });
  bdRect(g, -G.bw - 4.5, deckY - 0.5, G.bw * 2 + 9, 4.2, Q, { litW: 0.8, edge: true });
  bdCivicBalustrade(g, -G.bw + G.depth, G.bw + G.depth, deckY - G.rise, 8.0, Q, 12);
  bdCivicIsoBalustrade(g, G.bw, deckY, G.bw + G.depth, deckY - G.rise, 8.0, Q, 5);
  bdCivicBalustrade(g, -G.bw, G.bw, deckY, 8.5, Q, 13);
  for (const [x, y] of [[-G.bw, deckY], [G.bw, deckY],
    [-G.bw + G.depth, deckY - G.rise], [G.bw + G.depth, deckY - G.rise]]) {
    bdCivicUrn(g, x, y - 7.4, Q, 0.74);
  }

  // Broad ceremonial stair with stone cheek walls and open iron handrails.
  const St = bdRamp(bdMix(BMAT.STONE, BT.EARTH, 0.18));
  const stairTop = G.yG - 6.0;
  for (let i = 0; i < 6; i++) {
    const sw = 30 + i * 6.5, sy = stairTop + i * 3.0;
    bdRect(g, -sw / 2, sy, sw, 3.2, St, { litW: 0.75, edge: true, lineW: 0.75 });
  }
  const iron = bdRamp(BMAT.IRON);
  for (const side of [-1, 1]) {
    bdBeam(g, iron, side * 13.5, stairTop - 2.5, side * 31, stairTop + 15, 1.15, { cap: 'round' });
    for (let i = 0; i < 4; i++) {
      const t = i / 3, x = side * (13.5 + 17.5 * t), y = stairTop + 15 * t;
      bdBeam(g, iron, x, y + 2, x, y - 5.5, 0.9, { cap: 'butt' });
    }
  }

  // Centered square clock cupola: stepped base, clock stage, open bell lantern,
  // shallow lead cap and a final weather-vane needle.
  const bx = -6, baseBot = deckY - G.rise * 0.26;
  bdCivicIsoBlock(g, bx, baseBot, 26, 7, 6.0, 2.8, Q);
  const clockBot = baseBot - 6.0;
  bdCivicIsoBlock(g, bx, clockBot, 19, 22, 5.0, 2.3, Q);
  bdCivicClock(g, bx, clockBot - 11.5, 5.3, Q);
  bdDentilCourse(g, bx - 11.5, clockBot - 24.5, 23, Q, 8);
  const lanternBot = clockBot - 25.0, lanternH = 14.5;
  g.fillStyle = bdShadow(0.88);
  g.fillRect(bx - 7.0, lanternBot - lanternH, 14.0, lanternH);
  for (const cx of [bx - 6.0, bx + 6.0]) bdClassicalColumn(g, cx, lanternBot - lanternH, lanternBot, 2.4, Q);
  const bell = bdRamp('#A9893D');
  bdEllipse(g, bx, lanternBot - 5.4, 3.2, 3.6, bell, { litW: 0.55, edge: true });
  bdRect(g, bx - 9.0, lanternBot - lanternH - 2.5, 18.0, 3.0, Q, { litW: 0.7, edge: true });
  const capY = lanternBot - lanternH - 2.3;
  bdPoly(g, [bx - 10.5, capY, bx + 10.5, capY, bx + 6.8, capY - 5.2, bx - 6.8, capY - 5.2],
    roof, { litW: 0.8, edge: true, shadeX: 0.64 });
  bdCivicIsoBlock(g, bx, capY - 5.0, 6.2, 6.6, 2.0, 0.9, Q);
  bdPoly(g, [bx - 4.2, capY - 11.5, bx + 4.2, capY - 11.5, bx, capY - 16.0],
    roof, { litW: 0.7, edge: true });
  const finial = bdRamp('#A58942');
  bdBeam(g, finial, bx, capY - 15.2, bx, capY - 24.5, 1.1, { cap: 'butt' });
  bdEllipse(g, bx, capY - 17.2, 1.8, 1.8, finial, { litW: 0.4 });
  g.strokeStyle = finial.lit; g.lineWidth = 0.75;
  g.beginPath(); g.moveTo(bx - 4.5, capY - 22.5); g.lineTo(bx + 4.5, capY - 22.5); g.stroke();

  // A compact gameplay banner keeps faction ownership legible without
  // overwhelming the reference's restrained civic silhouette.
  bdBanner(g, G.bw + G.depth * 0.76, deckY - G.rise * 0.76, 24, o.side,
    { w: 13, h: 9, dir: o.side === 0 ? 1 : -1 });
  return G;
}

function bdPaintOttomanTownCenter(g, o) {
  const def = o.def;
  const G = bdGeometry({
    w: def.w, h: def.h, bwK: 0.40, groundK: 0.40, wallK: 0.50,
    overK: 0.055, roofK: 0.36, hipK: 0.58, plinthK: 0.13,
  });
  const wall = bdRamp(BMAT.PLASTER_WARM);
  const roof = bdRamp(bdMix(BMAT.SLATE, o.natRoof, 0.55));
  const Q = bdRamp(BMAT.LIMESTONE);

  bdWalls(g, G, { wall: wall, seed: o.seed, material: 'plain' });
  bdRect(g, -G.bw, G.yE + G.wallH * 0.45, G.bw * 2, 2.3, Q, { litW: 0.7, edge: true });
  const qh = (G.yG - G.plinth - G.yE) / 7;
  for (let i = 0; i < 7; i++) {
    const inset = i % 2 ? 1.5 : 0;
    bdRect(g, -G.bw - 1, G.yE + i * qh, 8.5 - inset, qh - 0.5, Q, { litW: 0.65 });
    bdRect(g, G.bw - 7.5 + inset, G.yE + i * qh, 8.5 - inset, qh - 0.5, Q, { litW: 0.65 });
  }
  for (let i = -2; i <= 2; i++) {
    if (i !== 0) bdArchedWindow(g, i * G.bw * 0.36, G.yE + G.h * 0.16, 8, 13);
  }

  const pW = G.bw * 0.62, pTop = G.yE + G.h * 0.30, pBot = G.yG - G.plinth * 0.4;
  g.fillStyle = bdShadow(0.34); g.fillRect(-pW + 2, pTop + 2, pW * 2, pBot - pTop);
  bdDoor(g, 0, pBot, 15, G.h * 0.22, BD_SIDE[o.side].rim, { arch: true });
  const archY = pTop + 5.5;
  g.strokeStyle = Q.base; g.lineWidth = 2.4;
  for (let bay = -1; bay <= 1; bay++) {
    const cx = bay * pW * 0.62;
    g.beginPath();
    g.moveTo(cx - pW * 0.28, pBot - 1); g.lineTo(cx - pW * 0.28, archY + 8);
    g.quadraticCurveTo(cx - pW * 0.16, archY, cx, archY - 4);
    g.quadraticCurveTo(cx + pW * 0.16, archY, cx + pW * 0.28, archY + 8);
    g.lineTo(cx + pW * 0.28, pBot - 1); g.stroke();
  }
  for (const cx of [-pW, -pW * 0.34, pW * 0.34, pW]) bdClassicalColumn(g, cx, pTop - 1, pBot, 5.4, Q);
  bdDentilCourse(g, -pW - 3, pTop - 4, pW * 2 + 6, Q, 15);

  const St = bdRamp(bdMix(BMAT.STONE, BT.EARTH, 0.18));
  for (let i = 0; i < 3; i++) {
    bdRect(g, -pW * 0.7 - i * 5, G.yG - 6 + i * 2.6, pW * 1.4 + i * 10, 3.0, St, { litW: 0.8 });
  }
  bdDome(g, G, { roof: roof });

  const bx = -G.rr * 0.52, bBot = G.yR + 3, bH = G.h * 0.30, bW = def.w * 0.11;
  bdRect(g, bx - bW, bBot - bH, bW * 2, bH, wall, { litW: 1.3, edge: true });
  bdStoneCourses(g, function (c) { c.rect(bx - bW, bBot - bH, bW * 2, bH); },
    bx - bW, bBot - bH, bW * 2, bH, wall, o.seed * 3 + 7, bH * 0.2);
  g.fillStyle = bdShadow(0.86);
  g.beginPath();
  g.moveTo(bx - bW * 0.46, bBot - bH * 0.28); g.lineTo(bx - bW * 0.46, bBot - bH * 0.68);
  g.quadraticCurveTo(bx, bBot - bH * 0.96, bx + bW * 0.46, bBot - bH * 0.68);
  g.lineTo(bx + bW * 0.46, bBot - bH * 0.28); g.closePath(); g.fill();
  const Bell = bdRamp('#AE8737');
  bdEllipse(g, bx, bBot - bH * 0.50, bW * 0.30, bW * 0.34, Bell, { litW: 0.6, edge: true });
  bdEllipse(g, bx, bBot - bH - 1, bW + 2, bW * 0.52, roof, { litW: 1.0, edge: true });
  const Gold = bdRamp('#C9A24E');
  bdBeam(g, Gold, bx, bBot - bH - 2, bx, bBot - bH - G.h * 0.13, 1.4, { cap: 'butt' });
  g.strokeStyle = Gold.lit; g.lineWidth = 1.5;
  g.beginPath(); g.arc(bx + 1, bBot - bH - G.h * 0.15, 3.0, Math.PI * 0.42, Math.PI * 1.5); g.stroke();
  bdBanner(g, G.rr * 0.66, G.yR + 2, G.h * 0.34, o.side,
    { w: 20, h: 14, dir: o.side === 0 ? 1 : -1 });
  return G;
}

function bdPaintTownCenter(g, o) {
  return o.nation === 'ottoman' ? bdPaintOttomanTownCenter(g, o) : bdPaintEnglishTownCenter(g, o);
}

function bdPaintHouse(g, o) {
  const def = o.def, s = bdRnd(o.seed);
  const ottoman = o.nation === 'ottoman';
  const namedFlavor = {
    english_cottage: 7,
    english_townhouse: 2,
    english_mansion: 5,
    spooky_house: 5,
  }[o.type];
  const flavor = namedFlavor ?? (o.variant % 8);
  const mansion = flavor === 5;
  const spooky = o.type === 'spooky_house';
  const estate = flavor === 3 || flavor === 4 || flavor === 6;
  const rowHouse = flavor === 2;
  const cottage = flavor === 7;
  const brickHouse = !ottoman && (rowHouse || estate || flavor % 2 === 0);
  const scaleW = mansion ? 1.58 : estate ? 1.46 : rowHouse ? 1.34 : cottage ? 1.18 : 1;
  const scaleH = mansion ? 1.62 : estate ? 1.46 : rowHouse ? 1.18 : cottage ? 1.12 : 1;
  const G = bdGeometry({
    w: def.w * scaleW, h: def.h * scaleH,
    bwK: mansion ? 0.42 : estate ? 0.43 : rowHouse ? 0.46 : 0.40,
    groundK: 0.42,
    wallK: mansion ? 0.60 : estate ? 0.58 : rowHouse ? 0.57 : 0.54,
    overK: mansion ? 0.08 : 0.07,
    roofK: mansion ? 0.34 : ottoman ? 0.42 : 0.38,
    hipK: mansion ? 0.50 : estate ? 0.62 : 0.68,
    plinthK: mansion ? 0.15 : 0.13,
    depthK: estate || mansion ? 0.19 : 0.165,
  });
  const sideRim = (BD_SIDE[o.side] || BD_SIDE[0]).rim;
  const wallHex = spooky ? '#39363F'
    : mansion ? '#4D4951'
    : ottoman ? BMAT.PLASTER_WARM
    : brickHouse ? bdShiftHSL(BMAT.BRICK_RED, s(-0.015, 0.015), 0, s(-0.05, 0.04))
      : bdShiftHSL(BMAT.CLAPBOARD, s(-0.01, 0.01), 0, s(-0.05, 0.03));
  const wall = bdRamp(wallHex);
  const roof = bdRoofMat(spooky ? '#262834' : mansion ? '#434650' : ottoman ? BMAT.TILE : BMAT.SLATE,
    o.natRoof, mansion ? 0.18 : ottoman ? 0.30 : 0.45);

  bdWalls(g, G, { wall: wall, seed: o.seed, material: mansion ? 'stone' : 'plain' });
  const facadeH = G.yG - G.plinth - G.yE;
  if (brickHouse) {
    bdBrickCourses(g, -G.bw, G.yE, G.bw * 2, facadeH, wall, o.seed * 13);
  } else if (!ottoman) {
    // Narrow lapped weatherboards with a bright upper lip.
    for (let y = G.yE + 3; y < G.yG - G.plinth; y += 3.4) {
      g.fillStyle = bdRgba(wall.shade, 0.45); g.fillRect(-G.bw, y, G.bw * 2, 0.7);
      g.fillStyle = bdRgba(wall.lit, 0.22); g.fillRect(-G.bw, y + 0.7, G.bw * 2, 0.45);
    }
  }

  if (estate || mansion) {
    const wing = bdRamp(mansion ? '#403D46' : wallHex);
    const yBot = G.yG - G.plinth + 0.5;
    const yTop = yBot - facadeH * (mansion ? 0.78 : 0.72);
    const wingW = G.bw * (mansion ? 0.46 : 0.38);
    const offset = G.bw * (mansion ? 0.76 : 0.72);
    for (const dir of [-1, 1]) {
      bdRect(g, dir * offset - wingW / 2, yTop, wingW, yBot - yTop, wing,
        { litW: 1.05, edge: true });
      if (mansion) {
        bdStoneCourses(g, function (c) {
          c.rect(dir * offset - wingW / 2, yTop, wingW, yBot - yTop);
        }, dir * offset - wingW / 2, yTop, wingW, yBot - yTop, wing, o.seed * 31 + dir, 4.2);
      } else {
        bdBrickCourses(g, dir * offset - wingW / 2, yTop, wingW, yBot - yTop, wing, o.seed * 29 + dir);
      }
      bdPoly(g, [
        dir * offset - wingW * 0.62, yTop + 2,
        dir * offset, yTop - G.h * 0.16,
        dir * offset + wingW * 0.62, yTop + 2,
      ], roof, { litW: 0.7, edge: true });
      if (mansion || dir === -1) {
        bdSashWindow(g, dir * offset, yTop + (yBot - yTop) * 0.42,
          wingW * 0.34, mansion ? 12 : 10, { trim: mansion ? '#7B7580' : BMAT.LIMESTONE });
      }
    }
  }

  const firstFloorY = G.yE + facadeH * 0.40;
  const secondFloorY = G.yE + facadeH * 0.70;
  const windowXs = estate || mansion || rowHouse
    ? [-G.bw * 0.66, -G.bw * 0.25, G.bw * 0.25, G.bw * 0.66]
    : [-G.bw * 0.52, G.bw * 0.52];
  const windowTrim = mansion ? '#7D7681' : BMAT.LIMESTONE;
  for (const wx of windowXs) {
    if (ottoman && !mansion) bdArchedWindow(g, wx, firstFloorY, 7.5, 11);
    else bdSashWindow(g, wx, firstFloorY, estate || mansion ? 7.2 : 8, estate || mansion ? 10.5 : 11,
      { trim: windowTrim, keystone: brickHouse || mansion });
  }
  if (estate || mansion || rowHouse) {
    for (const wx of mansion ? [-G.bw * 0.45, 0, G.bw * 0.45] : [-G.bw * 0.42, G.bw * 0.42]) {
      if (ottoman && !mansion) bdArchedWindow(g, wx, secondFloorY, 7.2, 10.5);
      else bdSashWindow(g, wx, secondFloorY, 7.0, 10,
        { trim: windowTrim, keystone: mansion });
      if (mansion && wx !== 0) {
        const P = bdRamp(BMAT.TIMBER_DARK);
        bdBeam(g, P, wx - 6, secondFloorY - 4, wx + 6, secondFloorY + 4, 1.5, { cap: 'butt' });
        bdBeam(g, P, wx + 6, secondFloorY - 4, wx - 6, secondFloorY + 4, 1.5, { cap: 'butt' });
      }
    }
  }

  if (mansion) {
    const tower = bdRamp('#3F3D47');
    const tw = G.bw * 0.26;
    const tBot = G.yG - G.plinth + 1;
    const tTop = G.yE - G.h * 0.36;
    const tx = -G.bw * 0.78;
    bdRect(g, tx - tw / 2, tTop, tw, tBot - tTop, tower, { litW: 1.0, edge: true });
    bdStoneCourses(g, function (c) { c.rect(tx - tw / 2, tTop, tw, tBot - tTop); },
      tx - tw / 2, tTop, tw, tBot - tTop, tower, o.seed * 41, 4.1);
    bdArchedWindow(g, tx, tTop + (tBot - tTop) * 0.35, tw * 0.36, 10);
    bdPoly(g, [tx - tw * 0.72, tTop + 2, tx, tTop - G.h * 0.22, tx + tw * 0.72, tTop + 2],
      roof, { litW: 0.85, edge: true });
  }

  if (mansion) {
    bdDoor(g, 0, G.yG - G.plinth, 12, G.h * 0.31, sideRim, { arch: true });
  } else {
    bdDoor(g, 0, G.yG - G.plinth, rowHouse || estate ? 11 : 10, G.h * 0.29, sideRim, { arch: ottoman });
  }

  if (!ottoman && !mansion) {
    // A tiny but complete columned doorcase: bases, fluted shafts, a dentil
    // cornice and shallow pediment. It makes even the humble house colonial.
    const P = bdRamp(BMAT.LIMESTONE);
    const porchTop = G.yG - G.plinth - G.h * 0.30;
    const porchBot = G.yG - G.plinth + 0.5;
    bdClassicalColumn(g, -8.2, porchTop, porchBot, 3.2, P);
    bdClassicalColumn(g, 8.2, porchTop, porchBot, 3.2, P);
    bdDentilCourse(g, -11.5, porchTop - 2.0, 23, P, 7);
    bdPoly(g, [-12, porchTop - 2, 0, porchTop - 8, 12, porchTop - 2], P,
      { litW: 0.65, edge: true });
  } else {
    const band = bdRamp(BMAT.LIMESTONE);
    bdDentilCourse(g, -G.bw * 0.62, G.yE - 1.5, G.bw * 1.24, band, 9);
  }

  bdRoof(g, G, { roof: roof, roofKind: ottoman ? 'tile' : 'slate', seed: o.seed, pitch: ottoman ? 4.1 : 3.3 });

  if (estate || mansion || rowHouse) {
    const dormers = mansion ? [-G.rr * 0.50, 0, G.rr * 0.50] : [-G.rr * 0.35, G.rr * 0.35];
    const D = bdRamp(mansion ? '#6F6973' : BMAT.CLAPBOARD);
    for (const dx of dormers) {
      const dw = mansion ? 11 : 10;
      const dh = mansion ? 13 : 11;
      const yBot = G.yE - G.roofH * 0.18;
      bdRect(g, dx - dw / 2, yBot - dh, dw, dh, D, { litW: 0.75, edge: true });
      bdPoly(g, [dx - dw * 0.62, yBot - dh + 1, dx, yBot - dh - 7, dx + dw * 0.62, yBot - dh + 1],
        roof, { litW: 0.65, edge: true });
      if (mansion) bdArchedWindow(g, dx, yBot - dh * 0.47, 4.2, 6.4);
      else bdSashWindow(g, dx, yBot - dh * 0.47, 4.2, 6.2, { keystone: false });
    }
  }

  bdChimney(g, G.bw * 0.62, G.yE + 2, estate || mansion ? 8.5 : 7.5, G.h * (mansion ? 0.44 : 0.38));
  if (estate || mansion) bdChimney(g, -G.bw * 0.52, G.yE + 5, 7.2, G.h * 0.34);
  bdRidgePennant(g, -G.rr * 0.5, G.yR - 1, o.side, o.side % 2 === 0 ? 1 : -1);

  // A woodpile and a water butt against the wall — lived-in, and they break
  // the rectangle of the footprint
  bdLogPile(g, -G.bw * 0.72, G.yG - 1, estate || mansion ? 23 : 16, estate || mansion ? 3 : 2, o.seed * 5);
  if (estate || mansion) {
    bdFence(g, -G.bw * 1.12, G.bw * 1.14, G.yG + 11, 13, o.seed * 7, mansion ? 11 : 14);
    bdCart(g, G.bw * 0.92, G.yG + 9, 0.56, o.seed * 9);
  }
  if (mansion) {
    const Dead = bdRamp(spooky ? '#18151B' : BMAT.TIMBER_DARK);
    const bx = -G.bw * 1.22, by = G.yG + 5;
    bdBeam(g, Dead, bx, by, bx + 7, G.yE - G.h * 0.24, 2.5, { cap: 'butt' });
    bdBeam(g, Dead, bx + 5, G.yE - G.h * 0.02, bx - 9, G.yE - G.h * 0.18, 1.5, { cap: 'butt' });
    bdBeam(g, Dead, bx + 6, G.yE - G.h * 0.10, bx + 20, G.yE - G.h * 0.24, 1.4, { cap: 'butt' });
    const moon = bdRamp('#B9B19C');
    bdEllipse(g, G.bw * 0.96, G.yR - G.h * 0.07, 3.5, 3.5, moon, { litW: 0.7, edge: true });
  }
  return G;
}

function bdPaintMill(g, o) {
  const def = o.def, s = bdRnd(o.seed);
  const ottoman = o.nation === 'ottoman';
  const G = bdGeometry({
    w: def.w, h: def.h, bwK: 0.26, groundK: 0.40, wallK: 0.76,
    overK: 0.05, roofK: 0.26, hipK: 0.30, plinthK: 0.14,
  });
  const wall = bdRamp(ottoman ? BMAT.STONE : BMAT.BRICK_RED);
  const roof = bdRoofMat(ottoman ? BMAT.TILE : BMAT.SLATE, o.natRoof, 0.38);

  // A tapered tower mill: the body narrows as it rises, which is both correct
  // and gives the silhouette a shape a plain box does not have.
  const yTop = G.yE, yBot = G.yG - G.plinth;
  const wTop = G.bw * 0.74, wBot = G.bw;
  bdWalls(g, G, { wall: wall, seed: o.seed, plinth: true, material: 'plain' });
  bdPoly(g, [-wBot, yBot, -wTop, yTop, wTop, yTop, wBot, yBot], wall,
    { litW: 1.6, edge: true, shadeX: 0.66, bbox: [-wBot, yTop, wBot * 2, yBot - yTop] });
  if (ottoman) {
    bdStoneCourses(g, function (c) {
      c.moveTo(-wBot, yBot); c.lineTo(-wTop, yTop); c.lineTo(wTop, yTop);
      c.lineTo(wBot, yBot); c.closePath();
    }, -wBot, yTop, wBot * 2, yBot - yTop, wall, o.seed * 11, (yBot - yTop) * 0.11);
    bdArchedWindow(g, -wBot * 0.3, yTop + (yBot - yTop) * 0.30, 6.5, 9);
    bdArchedWindow(g, wBot * 0.3, yTop + (yBot - yTop) * 0.62, 6.5, 9);
  } else {
    bdBrickCourses(g, -wBot, yTop, wBot * 2, yBot - yTop, wall, o.seed * 11);
    bdSashWindow(g, -wBot * 0.3, yTop + (yBot - yTop) * 0.30, 6.5, 8.5, { keystone: true });
    bdSashWindow(g, wBot * 0.3, yTop + (yBot - yTop) * 0.62, 6.5, 8.5, { keystone: true });
  }
  bdDoor(g, 0, yBot, 10, (yBot - yTop) * 0.34, BD_SIDE[o.side].rim, { arch: true });

  // Conical cap
  bdPoly(g, [-wTop - 3, yTop + 1, 0, G.yR - G.h * 0.10, wTop + 3, yTop + 1],
    roof, { litW: 1.4, edge: true, shadeX: 0.62 });
  bdRoofCourses(g, function (c) {
    c.moveTo(-wTop - 3, yTop + 1); c.lineTo(0, G.yR - G.h * 0.10);
    c.lineTo(wTop + 3, yTop + 1); c.closePath();
  }, -wTop - 3, G.yR - G.h * 0.10, wTop * 2 + 6, yTop - G.yR + G.h * 0.10,
    roof, ottoman ? 'tile' : 'slate', o.seed * 13, 3.6);

  // THE SAILS — the silhouette. Four lattice arms on a hub, set at an angle
  // so the cross is dynamic rather than a plus sign, with the two up-left arms
  // catching the lamp and the two down-right arms in shade.
  const hx = 0, hy = yTop + (yBot - yTop) * 0.14, armL = def.w * 0.52;
  const W = bdRamp(BMAT.TIMBER);
  const C = bdRamp(BMAT.CANVAS);
  // Only eight angles are needed for convincing motion because the four sails
  // are rotationally symmetric. The complete frame is baked lazily, so this
  // still costs exactly one drawImage at runtime.
  const tilt = 0.42 + ((o.animFrame || 0) / BD_MILL_FRAMES) * (Math.PI / 2);
  for (let i = 0; i < 4; i++) {
    const a = tilt + i * Math.PI / 2;
    const ex = hx + Math.cos(a) * armL, ey = hy + Math.sin(a) * armL;
    const lit = (Math.cos(a) * bdSUN.x + Math.sin(a) * bdSUN.y) > 0;
    // whip
    bdBeam(g, W, hx, hy, ex, ey, 2.4, { cap: 'butt', edgeA: lit ? 1 : 0.35 });
    // sail cloth on the trailing side of each whip, as a ladder of bars
    const nx = -Math.sin(a), ny = Math.cos(a);
    g.strokeStyle = lit ? C.lit : C.shade;
    g.lineWidth = 1.5;
    for (let k = 3; k <= 9; k++) {
      const t = k / 10;
      const bx0 = hx + Math.cos(a) * armL * t, by0 = hy + Math.sin(a) * armL * t;
      g.beginPath();
      g.moveTo(bx0, by0);
      g.lineTo(bx0 + nx * armL * 0.20, by0 + ny * armL * 0.20);
      g.stroke();
    }
    g.strokeStyle = lit ? C.edge : C.base;
    g.lineWidth = 0.9;
    g.beginPath();
    g.moveTo(hx + Math.cos(a) * armL * 0.28 + nx * armL * 0.20,
      hy + Math.sin(a) * armL * 0.28 + ny * armL * 0.20);
    g.lineTo(ex + nx * armL * 0.20, ey + ny * armL * 0.20);
    g.stroke();
  }
  // hub
  const I = bdRamp(BMAT.IRON);
  bdEllipse(g, hx, hy, 4.2, 4.2, I, { litW: 1.0, edge: true });

  bdRidgePennant(g, wTop * 0.9, yTop, o.side, o.side === 0 ? 1 : -1);
  return G;
}

function bdPaintLumberCamp(g, o) {
  const def = o.def, s = bdRnd(o.seed);
  const G = bdGeometry({
    w: def.w, h: def.h, bwK: 0.42, groundK: 0.44, wallK: 0.38,
    overK: 0.10, roofK: 0.30, hipK: 0.70, plinthK: 0.06,
  });
  const wall = bdRamp(BMAT.LOG);
  const roof = bdRamp(BMAT.SHINGLE);

  // An OPEN-SIDED lean-to: back wall only, four posts, and a single-pitch roof
  // whose high edge is up-LEFT so the whole plane faces the lamp.
  bdWalls(g, G, { wall: wall, seed: o.seed, material: 'log', plinth: false });

  const yHigh = G.yE - G.h * 0.16, yLow = G.yE + G.h * 0.10;
  // posts, drawn before the roof so the roof visibly rests on them
  const P = bdRamp(BT.TRUNK);
  bdBeam(g, P, -G.bw + 4, G.yG, -G.bw + 4, yHigh + 3, 3.4, { cap: 'butt' });
  bdBeam(g, P, G.bw - 4, G.yG, G.bw - 4, yLow + 3, 3.4, { cap: 'butt' });

  // mono-pitch roof plane
  const rw = G.rw;
  bdPoly(g, [-rw, yHigh, rw, yLow, rw, yLow + 4.5, -rw, yHigh + 4.5],
    roof, { litW: 1.6, edge: true, shadeX: 0.68, shadeY: 0.62 });
  bdRoofCourses(g, function (c) {
    c.moveTo(-rw, yHigh); c.lineTo(rw, yLow); c.lineTo(rw, yLow + 4.5);
    c.lineTo(-rw, yHigh + 4.5); c.closePath();
  }, -rw, yHigh, rw * 2, yLow - yHigh + 5, roof, 'shingle', o.seed * 7, 3.8);
  // deep shadow in the open bay under the roof
  g.fillStyle = bdShadow(0.50);
  g.fillRect(-G.bw + 5, yHigh + 5, G.bw * 2 - 10, G.h * 0.14);

  // THE LOG STACK — the second half of the silhouette, a stepped block of
  // circles that no other building has
  bdLogPile(g, -G.bw * 0.44, G.yG + 1, 30, 3, o.seed * 3);
  bdLogPile(g, G.bw * 0.60, G.yG - 1, 20, 2, o.seed * 5);

  // Chopping block with an axe buried in it, and a heap of chips
  const B = bdRamp(BMAT.LOG);
  bdEllipse(g, G.bw * 0.10, G.yG - 3, 6.5, 5.5, B, { litW: 0.9, edge: true });
  const St = bdRamp(BMAT.IRON), Hf = bdRamp(BMAT.TIMBER);
  bdBeam(g, Hf, G.bw * 0.10, G.yG - 7, G.bw * 0.10 + 8, G.yG - 17, 1.8, { cap: 'butt' });
  bdPoly(g, [G.bw * 0.10 + 7, G.yG - 16, G.bw * 0.10 + 13, G.yG - 20,
    G.bw * 0.10 + 14, G.yG - 15, G.bw * 0.10 + 9, G.yG - 13], St,
    { litW: 0.7, edge: true });
  const chips = bdRnd(o.seed * 9);
  for (let i = 0; i < 22; i++) {
    g.fillStyle = bdRgba(chips(0, 1) > 0.5 ? BT.STRAW : BT.EARTH_LIGHT, chips(0.3, 0.7));
    g.fillRect(G.bw * 0.10 + chips(-14, 14), G.yG + chips(-2, 5), chips(1, 3), 1.4);
  }

  bdRidgePennant(g, -G.bw * 0.72, yHigh, o.side, o.side === 0 ? 1 : -1);
  return G;
}

function bdPaintMine(g, o) {
  const def = o.def, s = bdRnd(o.seed);
  const G = bdGeometry({
    w: def.w, h: def.h, bwK: 0.30, groundK: 0.44, wallK: 0.30,
    overK: 0.08, roofK: 0.24, hipK: 0.60, plinthK: 0.10,
  });
  const rockR = bdRamp(BT.ROCK);

  // SPOIL HEAP behind the workings — irregular, palette-lawful, and it is what
  // makes the adit read as cut INTO something rather than stuck on the grass.
  const spoil = bdRamp(bdLawful(bdMix(BT.EARTH, BT.ROCK, 0.35)));
  bdLitPath(g, function (c) {
    c.moveTo(-G.w * 0.44, G.yG + 2);
    c.quadraticCurveTo(-G.w * 0.30, G.yG - G.h * 0.44, 0, G.yG - G.h * 0.40);
    c.quadraticCurveTo(G.w * 0.34, G.yG - G.h * 0.36, G.w * 0.46, G.yG + 3);
    c.closePath();
  }, spoil, {
    bbox: [-G.w * 0.44, G.yG - G.h * 0.44, G.w * 0.9, G.h * 0.44],
    litW: 1.6, shadeX: 0.62,
  });
  const rr2 = bdRnd(o.seed * 3);
  for (let i = 0; i < 30; i++) {
    const px = rr2(-G.w * 0.4, G.w * 0.42), py = G.yG - rr2(0, G.h * 0.34);
    const lit = px < 0;
    g.fillStyle = bdRgba(lit ? BT.ROCK_LIGHT : BT.ROCK_DARK, rr2(0.3, 0.7));
    g.beginPath(); g.arc(px, py, rr2(0.8, 2.4), 0, BD_TAU); g.fill();
  }

  // THE ADIT — a shored tunnel mouth. A true black hole in the silhouette.
  const aw = G.w * 0.17, ah = G.h * 0.30, ay = G.yG - G.h * 0.04;
  g.fillStyle = '#0E0C10';
  g.beginPath();
  g.moveTo(-aw, ay);
  g.lineTo(-aw, ay - ah * 0.6);
  g.quadraticCurveTo(0, ay - ah * 1.25, aw, ay - ah * 0.6);
  g.lineTo(aw, ay);
  g.closePath();
  g.fill();
  // shoring timbers framing the mouth
  const T = bdRamp(BMAT.TIMBER);
  bdBeam(g, T, -aw - 2, ay + 2, -aw - 2, ay - ah * 0.72, 3.6, { cap: 'butt' });
  bdBeam(g, T, aw + 2, ay + 2, aw + 2, ay - ah * 0.72, 3.6, { cap: 'butt' });
  bdBeam(g, T, -aw - 4, ay - ah * 0.72, aw + 4, ay - ah * 0.72, 3.6, { cap: 'butt' });

  // HEADFRAME — an A-frame of timbers carrying a pulley RING. Triangle plus
  // hole: the strongest possible small silhouette, and unique in the set.
  const hy = G.yG - G.h * 0.86, hw = G.w * 0.22;
  bdBeam(g, T, -hw, G.yG - 2, 0, hy, 3.4, { cap: 'butt' });
  bdBeam(g, T, hw, G.yG - 2, 0, hy, 3.4, { cap: 'butt' });
  bdBeam(g, T, -hw * 0.55, G.yG - G.h * 0.42, hw * 0.55, G.yG - G.h * 0.42, 2.6, { cap: 'butt' });
  bdWheelRing(g, 0, hy + 2, G.w * 0.085, bdRamp(BMAT.IRON), 6);
  // hoist rope down into the adit
  g.strokeStyle = bdRgba('#3A3128', 0.9); g.lineWidth = 1.0;
  g.beginPath(); g.moveTo(1.5, hy + 2); g.lineTo(1.5, ay - ah * 0.5); g.stroke();

  // An ore tub on rails at the mouth
  const I = bdRamp(BMAT.IRON);
  bdRect(g, aw + 6, G.yG - 11, 15, 8, bdRamp(BMAT.TIMBER), { litW: 0.9, edge: true });
  bdWheelRing(g, aw + 10, G.yG - 2.5, 3.2, I, 4);
  bdWheelRing(g, aw + 18, G.yG - 2.5, 3.2, I, 4);
  // ore spilling out, warm against the cool rock
  const oreR = bdRnd(o.seed * 7);
  for (let i = 0; i < 12; i++) {
    g.fillStyle = bdRgba(oreR(0, 1) > 0.5 ? '#B99535' : '#8A7A52', oreR(0.5, 0.9));
    g.beginPath();
    g.arc(aw + oreR(6, 22), G.yG - oreR(6, 10), oreR(0.9, 2.0), 0, BD_TAU);
    g.fill();
  }

  bdBanner(g, -hw - 5, G.yG - 2, G.h * 0.62, o.side,
    { w: 13, h: 10, dir: o.side === 0 ? -1 : 1 });
  return G;
}

function bdPaintBarracks(g, o) {
  const def = o.def, s = bdRnd(o.seed);
  const ottoman = o.nation === 'ottoman';
  const G = bdGeometry({
    w: def.w, h: def.h, bwK: 0.44, groundK: 0.40, wallK: 0.44,
    overK: 0.05, roofK: 0.34, hipK: 0.68, plinthK: 0.12,
  });
  const wall = bdRamp(ottoman ? BMAT.PLASTER_WARM : BMAT.BRICK_RED);
  const roof = bdRoofMat(ottoman ? BMAT.TILE : BMAT.SLATE, o.natRoof, 0.44);

  bdWalls(g, G, { wall: wall, seed: o.seed, material: 'plain' });
  if (ottoman) {
    const band = bdRamp(BMAT.LIMESTONE);
    bdRect(g, -G.bw, G.yE + G.wallH * 0.49, G.bw * 2, 2.0, band, { litW: 0.6, edge: true });
  } else {
    bdBrickCourses(g, -G.bw, G.yE, G.bw * 2, G.yG - G.plinth - G.yE, wall, o.seed * 19);
  }

  // A long regular range of shuttered barrack windows — repetition IS the
  // character of a barracks, exactly as irregularity is the character of a
  // cottage. The rhythm is the read.
  for (let i = -3; i <= 3; i++) {
    if (ottoman) bdArchedWindow(g, i * G.bw * 0.27, G.yE + G.h * 0.19, 7, 11);
    else bdSashWindow(g, i * G.bw * 0.27, G.yE + G.h * 0.19, 7, 10.5, { keystone: true });
  }
  bdDoor(g, 0, G.yG - G.plinth, 16, G.h * 0.26, BD_SIDE[o.side].rim, { arch: ottoman });

  if (!ottoman) {
    // Regimental entrance portico with paired Doric columns and a pediment.
    const P = bdRamp(BMAT.LIMESTONE);
    const top = G.yG - G.plinth - G.h * 0.29;
    const bot = G.yG - G.plinth + 1;
    bdClassicalColumn(g, -13, top, bot, 4.5, P);
    bdClassicalColumn(g, 13, top, bot, 4.5, P);
    bdDentilCourse(g, -18, top - 2.5, 36, P, 9);
    bdPoly(g, [-19, top - 2.5, 0, top - 12, 19, top - 2.5], P,
      { litW: 0.85, edge: true });
    bdEllipse(g, 0, top - 6.5, 2.3, 2.3, bdRamp(BD_SIDE[o.side].rim), { litW: 0.5, edge: true });
  }

  bdRoof(g, G, { roof: roof, roofKind: ottoman ? 'tile' : 'slate', seed: o.seed, pitch: ottoman ? 4.2 : 3.3 });

  // Two dormer windows breaking the roofline — cheap, and they stop a long
  // roof reading as one dead slab
  for (const dx of [-G.rr * 0.55, G.rr * 0.55]) {
    const dy = G.yR + (G.yE - G.yR) * 0.42;
    bdPoly(g, [dx - 6, dy + 6, dx - 6, dy - 1, dx, dy - 6, dx + 6, dy - 1, dx + 6, dy + 6],
      roof, { litW: 1.0, edge: true });
    if (ottoman) bdArchedWindow(g, dx, dy + 1, 5.5, 6.5);
    else bdSashWindow(g, dx, dy + 1, 5.5, 6.5, { keystone: false });
  }

  // PALISADE — a row of sharpened stakes across the front. This is the
  // silhouette signature: a saw-tooth fringe at the base that only the
  // barracks has.
  const P = bdRamp(BT.TRUNK);
  const py = G.yG + G.h * 0.10;
  for (let i = -6; i <= 6; i++) {
    const px = i * def.w * 0.075 + s(-1.2, 1.2);
    const ph = def.h * 0.20 * s(0.88, 1.1);
    bdBeam(g, P, px, py, px, py - ph, 3.6, { cap: 'butt' });
    // sharpened tip
    bdPoly(g, [px - 1.8, py - ph, px, py - ph - 3.4, px + 1.8, py - ph], P,
      { litW: 0.6, line: false });
  }
  // horizontal binding rail across the stakes
  g.fillStyle = P.shade; g.fillRect(-def.w * 0.47, py - def.h * 0.10, def.w * 0.94, 2.2);
  g.fillStyle = P.lit;   g.fillRect(-def.w * 0.47, py - def.h * 0.10, def.w * 0.94, 0.8);

  // A rack of muskets leaning in a tripod beside the door
  const W = bdRamp('#6B4A28'), Stl = bdRamp('#8A9099');
  for (let i = 0; i < 3; i++) {
    const bx = G.bw * 0.62 + i * 2.4;
    bdBeam(g, W, bx - 4 + i * 3, G.yG - 1, bx + 1, G.yG - 22, 1.5, { cap: 'butt' });
    g.fillStyle = Stl.lit;
    g.fillRect(bx + 0.4, G.yG - 24, 1.1, 3);
  }

  bdBanner(g, -G.rr * 0.72, G.yR + 1, G.h * 0.40, o.side,
    { w: 18, h: 13, dir: o.side === 0 ? -1 : 1 });
  return G;
}

function bdPaintStable(g, o) {
  const def = o.def, s = bdRnd(o.seed);
  const ottoman = o.nation === 'ottoman';
  const G = bdGeometry({
    w: def.w, h: def.h, bwK: 0.44, groundK: 0.40, wallK: 0.46,
    overK: 0.06, roofK: 0.36, hipK: 0.60, plinthK: 0.10,
  });
  const wall = bdRamp(ottoman ? BMAT.PLASTER_WARM : bdMix(BMAT.BRICK_RED, BMAT.STONE, 0.08));
  const roof = bdRoofMat(ottoman ? BMAT.TILE : BMAT.SLATE, o.natRoof, 0.38);

  bdWalls(g, G, { wall: wall, seed: o.seed, material: 'plain' });
  if (!ottoman) {
    bdBrickCourses(g, -G.bw, G.yE, G.bw * 2, G.yG - G.plinth - G.yE, wall, o.seed * 23);
  }

  // THE ARCH — a big carriage opening, genuinely void. A hole this size in a
  // long low mass is the stable's signature and nothing else in the set has it.
  const aw = G.bw * 0.42, ay = G.yG - G.plinth;
  const ah = (ay - G.yE) * 0.92;
  g.fillStyle = '#100E12';
  g.beginPath();
  g.moveTo(-aw, ay);
  g.lineTo(-aw, ay - ah + aw);
  g.arc(0, ay - ah + aw, aw, Math.PI, 0);
  g.lineTo(aw, ay);
  g.closePath();
  g.fill();
  // voussoir arch ring in dressed stone
  const Q = bdRamp(BMAT.STONE);
  g.save();
  g.lineCap = 'butt';
  g.strokeStyle = Q.base; g.lineWidth = 4.4;
  g.beginPath();
  g.moveTo(-aw, ay); g.lineTo(-aw, ay - ah + aw);
  g.arc(0, ay - ah + aw, aw, Math.PI, 0);
  g.lineTo(aw, ay);
  g.stroke();
  g.strokeStyle = Q.lit; g.lineWidth = 1.5;
  g.beginPath();
  g.arc(0, ay - ah + aw, aw + 1.4, Math.PI * 0.98, Math.PI * 1.55);
  g.stroke();
  g.restore();
  bdAO(g, 0, ay - ah * 0.4, aw * 1.2, ah * 0.5, 0.40);
  // side-colour lintel keystone
  const S = bdRamp(BD_SIDE[o.side].rim);
  bdPoly(g, [-4.2, ay - ah + aw - aw * 0.98, 4.2, ay - ah + aw - aw * 0.98,
    3.0, ay - ah + aw - aw * 0.72, -3.0, ay - ah + aw - aw * 0.72], S,
    { litW: 0.8, edge: true });

  // Dutch (split) stall doors either side, top halves open onto darkness
  for (const dx of [-G.bw * 0.66, G.bw * 0.66]) {
    g.fillStyle = bdShadow(0.80);
    g.fillRect(dx - 6, G.yE + G.h * 0.10, 12, G.h * 0.14);
    bdRect(g, dx - 6, G.yE + G.h * 0.24, 12, G.h * 0.16, bdRamp(BMAT.DOOR),
      { litW: 0.9, edge: true });
    if (ottoman) bdArchedWindow(g, dx, G.yE + G.h * 0.12, 7, 9);
    else bdSashWindow(g, dx, G.yE + G.h * 0.12, 7, 8, { keystone: true });
  }

  bdRoof(g, G, { roof: roof, roofKind: ottoman ? 'tile' : 'slate', seed: o.seed, pitch: ottoman ? 4.2 : 3.4 });

  // HAY LOFT: a gable door high in the roof with a projecting hoist beam and a
  // dangling block — the detail that says "horses live here"
  const T = bdRamp(BMAT.TIMBER);
  const ly = G.yR + (G.yE - G.yR) * 0.34;
  g.fillStyle = bdShadow(0.82);
  g.fillRect(-7, ly, 14, 12);
  bdBeam(g, T, 0, ly - 1, 0, ly - 12, 2.6, { cap: 'butt' });
  bdBeam(g, T, -1, ly - 11, 14, ly - 13, 2.6, { cap: 'butt' });
  g.strokeStyle = bdRgba('#3A3128', 0.9); g.lineWidth = 1.0;
  g.beginPath(); g.moveTo(13, ly - 12.7); g.lineTo(13, ly - 4); g.stroke();
  const H = bdRamp(BT.STRAW);
  bdEllipse(g, 13, ly - 1.5, 3.4, 2.8, H, { litW: 0.7, edge: true });
  // loose hay spilling from the loft door
  const hay = bdRnd(o.seed * 11);
  g.strokeStyle = bdRgba(BT.STRAW_LIGHT, 0.7); g.lineWidth = 0.8;
  for (let i = 0; i < 14; i++) {
    const hx0 = hay(-6, 6);
    g.beginPath();
    g.moveTo(hx0, ly + hay(0, 11));
    g.lineTo(hx0 + hay(-2, 2), ly + hay(2, 13));
    g.stroke();
  }

  // Paddock rail running off the up-left corner onto the board
  bdFence(g, -def.w * 0.52, -G.bw * 0.5, G.yG + G.h * 0.14, 12, o.seed * 3, 15);

  bdBanner(g, G.rr * 0.70, G.yR + 1, G.h * 0.36, o.side,
    { w: 17, h: 12, dir: o.side === 0 ? 1 : -1 });
  return G;
}

function bdPaintFoundry(g, o) {
  const def = o.def, s = bdRnd(o.seed);
  const ottoman = o.nation === 'ottoman';
  const G = bdGeometry({
    w: def.w, h: def.h, bwK: 0.40, groundK: 0.40, wallK: 0.50,
    overK: 0.05, roofK: 0.30, hipK: 0.66, plinthK: 0.14,
  });
  const wall = bdRamp(ottoman ? BMAT.STONE_ROUGH : bdMix(BMAT.BRICK_RED, '#744234', 0.18));
  const roof = bdRoofMat(BMAT.SLATE, o.natRoof, 0.45);

  // English foundries use fire-resistant Georgian brick; the Ottoman works
  // retain massive coursed stone. Both read as industrial mass.
  bdWalls(g, G, { wall: wall, seed: o.seed, material: ottoman ? 'stone' : 'plain' });
  if (!ottoman) {
    bdBrickCourses(g, -G.bw, G.yE, G.bw * 2, G.yG - G.plinth - G.yE, wall, o.seed * 29);
  }

  // Buttresses either side, battered (wider at the base)
  const Q = bdRamp(BMAT.STONE);
  for (const bx of [-G.bw * 0.74, G.bw * 0.30]) {
    bdPoly(g, [bx - 5, G.yG - G.plinth, bx - 3.2, G.yE + 3,
      bx + 3.2, G.yE + 3, bx + 5, G.yG - G.plinth], Q,
      { litW: 1.1, edge: true, shadeX: 0.62 });
  }

  for (const wx of [-G.bw * 0.58, G.bw * 0.56]) {
    if (ottoman) bdArchedWindow(g, wx, G.yE + G.h * 0.18, 8, 12);
    else bdSashWindow(g, wx, G.yE + G.h * 0.18, 8, 12, { keystone: true });
  }

  // THE FURNACE MOUTH — the one saturated non-team colour in the settlement,
  // and the only light source on the board that is not the sun. Kept small and
  // deep inside an arch so it reads as heat rather than as a decal.
  const fw = G.bw * 0.28, fy = G.yG - G.plinth;
  const fh = G.h * 0.26;
  g.fillStyle = '#120C0A';
  g.beginPath();
  g.moveTo(-fw, fy); g.lineTo(-fw, fy - fh + fw);
  g.arc(0, fy - fh + fw, fw, Math.PI, 0);
  g.lineTo(fw, fy); g.closePath();
  g.fill();
  const glow = g.createRadialGradient(0, fy - fh * 0.42, 0, 0, fy - fh * 0.42, fw * 1.5);
  glow.addColorStop(0, bdRgba('#FFD98A', 0.95));
  glow.addColorStop(0.35, bdRgba(BMAT.FORGE, 0.80));
  glow.addColorStop(1, bdRgba('#7A2A08', 0));
  g.fillStyle = glow;
  g.beginPath();
  g.moveTo(-fw, fy); g.lineTo(-fw, fy - fh + fw);
  g.arc(0, fy - fh + fw, fw, Math.PI, 0);
  g.lineTo(fw, fy); g.closePath();
  g.fill();
  // warm spill licking out onto the ground and up the arch stones
  g.save();
  g.globalCompositeOperation = 'source-atop';
  const spill = g.createRadialGradient(0, fy, 0, 0, fy, fw * 3.2);
  spill.addColorStop(0, bdRgba(BMAT.FORGE, 0.34));
  spill.addColorStop(1, bdRgba(BMAT.FORGE, 0));
  g.fillStyle = spill;
  g.fillRect(-fw * 3.2, fy - fw * 3.2, fw * 6.4, fw * 4.0);
  g.restore();

  bdRoof(g, G, { roof: roof, roofKind: 'slate', seed: o.seed, pitch: 3.4 });

  // THE STACK — a tall brick chimney hard against the right edge of the mass.
  // Offset, not centred: an asymmetric spike is far more identifiable at 8px
  // than a symmetric one.
  bdChimney(g, G.bw * 0.78, G.yE + 4, 13, G.h * 0.86);
  // soot staining the roof beside the stack
  g.fillStyle = bdRgba('#241E1A', 0.34);
  g.beginPath();
  g.ellipse(G.bw * 0.78, G.yE - 2, 13, 5, 0, 0, BD_TAU);
  g.fill();

  // A finished cannon barrel on a trestle outside — the product on display
  const I = bdRamp('#3C4148'), T = bdRamp(BMAT.TIMBER);
  bdBeam(g, T, -G.bw * 0.90, G.yG + 6, -G.bw * 0.90, G.yG - 4, 2.4, { cap: 'butt' });
  bdBeam(g, T, -G.bw * 0.44, G.yG + 6, -G.bw * 0.44, G.yG - 4, 2.4, { cap: 'butt' });
  bdBeam(g, I, -G.bw * 1.00, G.yG - 5, -G.bw * 0.34, G.yG - 8, 6.4, { cap: 'butt' });
  bdEllipse(g, -G.bw * 1.00, G.yG - 5, 2.0, 3.4, I, { litW: 0.7, edge: true });
  // cast-iron pigs stacked by the door
  const P = bdRamp(BMAT.IRON);
  for (let i = 0; i < 4; i++) {
    bdRect(g, G.bw * 0.20 + (i % 2) * 3, G.yG - 3 - Math.floor(i / 2) * 4.2, 13, 4.0, P,
      { litW: 0.7, edge: true });
  }

  bdBanner(g, -G.rr * 0.66, G.yR + 1, G.h * 0.34, o.side,
    { w: 17, h: 12, dir: o.side === 0 ? -1 : 1 });
  return G;
}

function bdPaintTower(g, o) {
  const def = o.def, s = bdRnd(o.seed);
  // A tower is all vertical: the footprint is small but the mass rises far
  // above it, so the geometry is driven off w rather than h.
  const G = bdGeometry({
    w: def.w, h: def.h, bwK: 0.36, groundK: 0.42, wallK: 1.42,
    overK: 0.14, roofK: 0.22, hipK: 0.40, plinthK: 0.16,
  });
  const wall = bdRamp(BMAT.STONE);
  const roof = bdRoofMat(BMAT.SLATE, o.natRoof, 0.40);

  // Battered base — the wall flares out where it meets the board
  const yBot = G.yG - G.plinth;
  bdPoly(g, [-G.bw * 1.22, G.yG, -G.bw, yBot - G.h * 0.20,
    G.bw, yBot - G.h * 0.20, G.bw * 1.22, G.yG], wall,
    { litW: 1.4, edge: true, shadeX: 0.64 });

  bdWalls(g, G, { wall: wall, seed: o.seed, material: 'stone' });

  // Arrow slits — tall thin voids, and their verticality reinforces the mass
  for (let i = 0; i < 3; i++) {
    const sy = G.yE + G.h * (0.22 + i * 0.34);
    g.fillStyle = '#0F0D11';
    g.fillRect(-2.0, sy, 4.0, G.h * 0.18);
    g.fillStyle = bdRgba(wall.edge, 0.5);
    g.fillRect(-2.6, sy - 0.8, 5.2, 0.9);
    g.fillStyle = bdRgba(wall.shade, 0.8);
    g.fillRect(2.0, sy, 1.0, G.h * 0.18);
  }
  bdDoor(g, 0, G.yG - G.plinth, 10, G.h * 0.26, BD_SIDE[o.side].rim, { arch: true });

  // MACHICOLATION — corbels carrying an oversailing fighting platform. The
  // outward step is what makes a tower read as a tower and not as a chimney.
  const my = G.yE + 2;
  const mw = G.bw * 1.30;
  const C = bdRamp(bdMix(BMAT.STONE, BMAT.STONE_ROUGH, 0.4));
  for (let i = -4; i <= 4; i++) {
    bdPoly(g, [i * mw * 0.22 - 2.4, my, i * mw * 0.22 + 2.4, my,
      i * mw * 0.22 + 1.4, my + 4.6, i * mw * 0.22 - 1.4, my + 4.6], C,
      { litW: 0.6, edge: true });
  }
  bdRect(g, -mw, my - 6.0, mw * 2, 6.4, C, { litW: 1.3, edge: true });

  // CRENELLATIONS — the notched crown, this piece's silhouette signature.
  // Real gaps, drawn as separate merlons with a shadowed embrasure between.
  const cy = my - 6.0;
  const merlonW = mw * 0.30, gap = mw * 0.14;
  for (let i = -2; i <= 2; i++) {
    const mx = i * (merlonW + gap);
    bdRect(g, mx - merlonW * 0.5, cy - 9, merlonW, 9.4, wall,
      { litW: 1.0, edge: true, shadeX: 0.64 });
  }
  // shadow inside the embrasures, so the notches read as depth not as paint
  g.fillStyle = bdShadow(0.44);
  for (let i = -2; i < 2; i++) {
    const mx = (i + 0.5) * (merlonW + gap);
    g.fillRect(mx - gap * 0.5, cy - 3.4, gap, 3.6);
  }

  // A small conical cap set back behind the crenellations
  bdPoly(g, [-mw * 0.52, cy - 8, 0, cy - G.h * 0.36, mw * 0.52, cy - 8],
    roof, { litW: 1.2, edge: true, shadeX: 0.60 });

  bdBanner(g, mw * 0.62, cy - 6, G.h * 0.44, o.side,
    { w: 14, h: 10, dir: o.side === 0 ? 1 : -1 });
  return G;
}

function bdCastleBastion(g, cx, yBase, width, height, stone, seed) {
  const top = yBase - height;
  const rr = bdRnd(seed);
  const outline = [
    cx - width * 0.58, yBase,
    cx - width * 0.52, top + height * 0.22,
    cx - width * 0.34, top,
    cx + width * 0.34, top,
    cx + width * 0.52, top + height * 0.22,
    cx + width * 0.58, yBase,
  ];
  bdPoly(g, outline, stone, { litW: 1.1, edge: true, shadeX: 0.64 });

  // A separate down-light face makes every bastion project from the curtain
  // wall instead of reading as a flat badge pasted onto it.
  bdPoly(g, [
    cx + width * 0.14, top,
    cx + width * 0.34, top,
    cx + width * 0.52, top + height * 0.22,
    cx + width * 0.58, yBase,
    cx + width * 0.12, yBase,
  ], stone, { fill: stone.shade, shade: false, litW: 0.55, edge: true });

  g.save();
  g.beginPath();
  g.moveTo(outline[0], outline[1]);
  for (let index = 2; index < outline.length; index += 2) {
    g.lineTo(outline[index], outline[index + 1]);
  }
  g.closePath();
  g.clip();
  g.strokeStyle = bdRgba(stone.line, 0.48);
  g.lineWidth = 0.62;
  const course = Math.max(4, height / 7);
  for (let y = top + course; y < yBase; y += course) {
    g.beginPath();
    g.moveTo(cx - width * 0.6, y + rr(-0.3, 0.3));
    g.lineTo(cx + width * 0.6, y + rr(-0.3, 0.3));
    g.stroke();
  }
  g.restore();

  const deck = bdRamp(bdMix(BMAT.STONE, BMAT.LIMESTONE, 0.18));
  bdPoly(g, [
    cx - width * 0.34, top,
    cx - width * 0.16, top - height * 0.11,
    cx + width * 0.33, top - height * 0.08,
    cx + width * 0.34, top,
  ], deck, { fill: deck.lit, shade: false, litW: 0.6, edge: true });

  // Merlons and true dark embrasures form the stepped artillery silhouette.
  const merlonWidth = width * 0.13;
  for (let index = -2; index <= 2; index++) {
    const x = cx + index * width * 0.17;
    bdRect(g, x - merlonWidth * 0.5, top - 8.5, merlonWidth, 9,
      stone, { litW: 0.65, edge: true, lineW: 0.72 });
  }
  g.fillStyle = bdShadow(0.74);
  for (let index = -2; index < 2; index++) {
    const x = cx + (index + 0.5) * width * 0.17;
    g.fillRect(x - width * 0.025, top - 4.2, width * 0.05, 4.4);
  }
  return { top, width };
}

function bdCastleCannon(g, x, y, direction, scale) {
  const k = scale || 1;
  const dir = direction < 0 ? -1 : 1;
  const iron = bdRamp('#343941');
  const timber = bdRamp(BMAT.TIMBER);
  const bronze = bdRamp('#665238');

  bdBeam(g, timber, x - dir * 3 * k, y + 5 * k, x + dir * 11 * k, y + 1.5 * k,
    3.8 * k, { cap: 'butt' });
  bdEllipse(g, x - dir * 1.5 * k, y + 6.3 * k, 4.5 * k, 4.5 * k,
    timber, { litW: 0.65, edge: true });
  bdEllipse(g, x - dir * 1.5 * k, y + 6.3 * k, 1.4 * k, 1.4 * k,
    iron, { litW: 0.35, edge: true });
  bdBeam(g, bronze, x, y, x + dir * 22 * k, y - 5.2 * k,
    5.2 * k, { cap: 'butt' });
  bdEllipse(g, x + dir * 22 * k, y - 5.2 * k, 2.2 * k, 3.2 * k,
    iron, { litW: 0.6, edge: true });
  bdEllipse(g, x - dir * 1.5 * k, y + 0.4 * k, 3.3 * k, 3.8 * k,
    bronze, { litW: 0.55, edge: true });
}

function bdCastleCurtain(g, x, yTop, width, height, stone, seed) {
  bdRect(g, x, yTop, width, height, stone, { litW: 1.0, edge: true });
  bdStoneCourses(g, function (path) { path.rect(x, yTop, width, height); },
    x, yTop, width, height, stone, seed, Math.max(4, height / 7), { ao: false });

  const count = Math.max(5, Math.floor(width / 18));
  const step = width / count;
  for (let index = 0; index < count; index++) {
    const mx = x + step * index + step * 0.12;
    bdRect(g, mx, yTop - 8, step * 0.58, 8.5, stone,
      { litW: 0.58, edge: true, lineW: 0.68 });
  }
  g.fillStyle = bdShadow(0.76);
  for (let index = 0; index < count - 1; index++) {
    const ex = x + step * (index + 0.78);
    g.fillRect(ex - step * 0.09, yTop - 3.7, step * 0.18, 3.9);
  }
}

function bdPaintCastle(g, o) {
  const def = o.def;
  const G = bdGeometry({
    w: def.w, h: def.h, bwK: 0.47, groundK: 0.42, wallK: 0.52,
    overK: 0.01, roofK: 0.34, hipK: 0.62, plinthK: 0.12,
  });
  const ottoman = o.nation === 'ottoman';
  const stone = bdRamp(ottoman ? bdMix(BMAT.STONE_ROUGH, '#AD9873', 0.20) : BMAT.STONE_ROUGH);
  const dressed = bdRamp(ottoman ? bdMix(BMAT.LIMESTONE, '#C6A873', 0.18) : BMAT.LIMESTONE);
  const roof = bdRoofMat(ottoman ? BMAT.TILE : BMAT.SLATE, o.natRoof, 0.46);
  const iron = bdRamp(BMAT.IRON);

  // A broad dry ditch and revetted glacis frame the fortress before any wall
  // rises. The broken double ellipse gives the mass a deep defensive shelf.
  g.save();
  g.strokeStyle = bdRgba(BT.EARTH_DARK, 0.72);
  g.lineWidth = 14;
  g.beginPath();
  g.ellipse(0, G.yG + 7, def.w * 0.55, def.h * 0.31, 0, Math.PI * 1.03, Math.PI * 1.97);
  g.stroke();
  g.strokeStyle = bdRgba(dressed.base, 0.62);
  g.lineWidth = 3.2;
  g.beginPath();
  g.ellipse(0, G.yG + 4, def.w * 0.54, def.h * 0.29, 0, Math.PI * 1.02, Math.PI * 1.98);
  g.stroke();
  g.restore();

  // Rear works are painted first; their upper decks remain visible through
  // the central courtyard, establishing three distinct depth layers.
  bdCastleCurtain(g, -78, -10, 156, 34, stone, o.seed * 7 + 1);
  const rearLeft = bdCastleBastion(g, -79, 22, 62, 39, stone, o.seed * 11 + 3);
  const rearRight = bdCastleBastion(g, 79, 22, 62, 39, stone, o.seed * 13 + 5);

  // Barracks and arsenal blocks form the inner ward. The courtyard gap stays
  // genuinely open between their side wings instead of becoming a flat wall.
  const keep = bdGeometry({
    w: def.w * 0.54, h: def.h * 0.82, bwK: 0.39, groundK: 0.13,
    wallK: 0.43, overK: 0.04, roofK: ottoman ? 0.31 : 0.23,
    hipK: 0.64, plinthK: 0.12, depthK: 0.14,
  });
  const keepWall = bdRamp(ottoman ? BMAT.PLASTER_WARM : bdMix(BMAT.BRICK_RED, BMAT.STONE, 0.42));
  bdWalls(g, keep, { wall: keepWall, seed: o.seed * 17, material: ottoman ? 'plain' : 'stone' });
  for (const x of [-keep.bw * 0.58, keep.bw * 0.58]) {
    if (ottoman) bdArchedWindow(g, x, keep.yE + keep.wallH * 0.36, 8.5, 14);
    else bdSashWindow(g, x, keep.yE + keep.wallH * 0.36, 8.5, 14, { keystone: true });
  }
  bdDoor(g, 0, keep.yG - keep.plinth, 15, keep.wallH * 0.44, BD_SIDE[o.side].rim, { arch: true });
  if (ottoman) bdDome(g, keep, { roof });
  else bdRoof(g, keep, { roof, roofKind: 'slate', seed: o.seed * 19, pitch: 3.6 });

  // Twin powder-magazine wings step forward from the keep and expose their
  // shaded side planes. Their roofs sit below the command block's ridge.
  for (const side of [-1, 1]) {
    const cx = side * 61;
    bdCivicIsoBlock(g, cx, 24, 43, 31, side < 0 ? -9 : 9, side < 0 ? 4 : -4, stone);
    bdPoly(g, [cx - 25, -7, cx + 25, -7, cx + 18, -21, cx - 18, -21],
      roof, { litW: 0.75, edge: true, shadeX: side < 0 ? 0.76 : 0.58 });
    g.fillStyle = bdShadow(0.83);
    g.fillRect(cx - 3.4, 4, 6.8, 12);
    bdRect(g, cx - 5.3, 2.3, 10.6, 2.2, dressed, { litW: 0.5, edge: true });
  }

  // Side curtains enclose the ward before the nearer gatehouse is layered in.
  bdCastleCurtain(g, -99, 16, 34, 43, stone, o.seed * 23 + 7);
  bdCastleCurtain(g, 65, 16, 34, 43, stone, o.seed * 29 + 11);
  bdCastleCurtain(g, -70, 25, 140, 43, stone, o.seed * 31 + 13);

  // A deep arched gate, portcullis, voussoirs and drawbridge occupy the front
  // curtain. The layered dark reveal is intentionally the focal depth cue.
  const gateY = 68;
  const gateW = 28;
  const gateH = 36;
  g.fillStyle = bdShadow(0.92);
  g.beginPath();
  g.moveTo(-gateW / 2, gateY);
  g.lineTo(-gateW / 2, gateY - gateH + gateW * 0.5);
  g.arc(0, gateY - gateH + gateW * 0.5, gateW * 0.5, Math.PI, 0);
  g.lineTo(gateW / 2, gateY);
  g.closePath();
  g.fill();
  g.strokeStyle = dressed.lit;
  g.lineWidth = 2.5;
  g.stroke();
  g.strokeStyle = bdRgba(iron.lit, 0.84);
  g.lineWidth = 1;
  for (let x = -10; x <= 10; x += 5) {
    g.beginPath(); g.moveTo(x, gateY - 25); g.lineTo(x, gateY); g.stroke();
  }
  for (let y = gateY - 20; y <= gateY - 5; y += 5) {
    g.beginPath(); g.moveTo(-12, y); g.lineTo(12, y); g.stroke();
  }
  const bridge = bdRamp(BMAT.TIMBER);
  bdPoly(g, [-15, gateY - 1, 15, gateY - 1, 28, gateY + 24, -28, gateY + 24],
    bridge, { litW: 0.85, edge: true, shadeY: 0.68 });
  g.strokeStyle = bdRgba(bridge.line, 0.72);
  g.lineWidth = 0.8;
  for (let y = gateY + 3; y < gateY + 23; y += 4) {
    g.beginPath(); g.moveTo(-18 - (y - gateY) * 0.4, y); g.lineTo(18 + (y - gateY) * 0.4, y); g.stroke();
  }

  const frontLeft = bdCastleBastion(g, -88, 72, 70, 50, stone, o.seed * 37 + 17);
  const frontRight = bdCastleBastion(g, 88, 72, 70, 50, stone, o.seed * 41 + 19);

  // The actual ordnance is visible on every projecting work: bronze barrels,
  // trucks, wheels and dark muzzles aimed across overlapping approaches.
  bdCastleCannon(g, -82, rearLeft.top - 5, -1, 0.82);
  bdCastleCannon(g, 82, rearRight.top - 5, 1, 0.82);
  bdCastleCannon(g, -91, frontLeft.top - 5, -1, 0.96);
  bdCastleCannon(g, 91, frontRight.top - 5, 1, 0.96);
  bdCastleCannon(g, -29, 20, -1, 0.72);
  bdCastleCannon(g, 29, 20, 1, 0.72);

  // Powder barrels, shot pyramids, sentry lamps and two standards make the
  // fortress feel occupied while preserving clear faction recognition.
  bdBarrel(g, -52, 59, 10, 15);
  bdBarrel(g, -42, 61, 9, 13);
  for (const baseX of [43, 51]) {
    for (let row = 0; row < 3; row++) {
      for (let ball = 0; ball < 3 - row; ball++) {
        bdEllipse(g, baseX + ball * 3 + row * 1.5, 60 - row * 2.6,
          1.6, 1.6, iron, { litW: 0.3, edge: true, lineW: 0.4 });
      }
    }
  }
  bdLantern(g, -19, 48, o.side);
  bdLantern(g, 19, 48, o.side);
  bdBanner(g, -62, -12, 62, o.side, { w: 23, h: 16, dir: -1 });
  bdBanner(g, 62, -12, 62, o.side, { w: 23, h: 16, dir: 1 });
  bdBanner(g, 0, keep.yR - 2, 58, o.side, { w: 28, h: 19, dir: o.side === 0 ? 1 : -1 });

  return G;
}

/* ---------------------------------------------------------------------------
   7. RESOURCE-NODE PROPS
   These are TERRAIN, not architecture, so they are painted in terrain.js's
   language exactly: the same foliage palette construction, the same lobe
   layout, the same "sun-facing lobes only" rule, the same 1px up-left edge
   light, the same speckle pass and the same multiply underside AO. A gatherable
   wood must be indistinguishable in handling from the woods on the board edge —
   if the player can tell which trees are harvestable by their paint job, the
   illusion of one modelled board is gone.
   ------------------------------------------------------------------------ */

let bdFoliagePal = null;

function bdBuildFoliagePalettes() {
  const rr = bdRnd(0x0F01A6E);
  const mk = function (deepC, baseC, litC) {
    const out = [];
    for (let i = 0; i < 16; i++) {
      const h = rr(-0.022, 0.022), sat = rr(-0.04, 0.04), l = rr(-0.05, 0.05);
      out.push({
        deep: bdShiftHSL(deepC, h, sat, l * 0.5),
        body: bdShiftHSL(baseC, h, sat, l),
        lit:  bdShiftHSL(litC, h, sat, l),
        edge: bdShiftHSL(BT.FOLIAGE_EDGE, h, sat, l),
      });
    }
    return out;
  };
  bdFoliagePal = {
    broadleaf: mk(BT.FOLIAGE_DEEP, BT.FOLIAGE_BASE, BT.FOLIAGE_LIT),
    conifer:   mk('#1E2B22', '#2C3F30', '#44573A'),
  };
}

/**
 * A tree, painted exactly as terrain.js paints one. `rr` is a seeded random so
 * a given node's trees never move between re-bakes at different depletion
 * steps — only their COUNT changes, so a wood visibly thins rather than
 * reshuffling.
 */
function bdTree(g, x, y, r, rr, species) {
  if (!bdFoliagePal) bdBuildFoliagePalettes();
  const sp = species || (rr(0, 1) < 0.14 ? 'conifer' : 'broadleaf');
  const variant = (rr(0, 16) | 0) & 15;
  const trunkH = r * (sp === 'conifer' ? 0.5 : 0.72);
  const height = r * 2.1;

  // cast shadow, obeying the one sun
  const off = height * bdSUN.lenMul;
  const sx = x + bdSUN.shadow.x * off;
  const sy = y + bdSUN.shadow.y * off * 0.62;
  const SR = r * 1.35;
  const grad = g.createRadialGradient(sx, sy, r * 0.15, sx, sy, SR);
  grad.addColorStop(0, bdShadow(0.50));
  grad.addColorStop(0.55, bdShadow(0.26));
  grad.addColorStop(1, bdShadow(0));
  g.save();
  g.translate(sx, sy); g.scale(1, bdSUN.squash + 0.08); g.translate(-sx, -sy);
  g.fillStyle = grad;
  g.beginPath(); g.arc(sx, sy, SR, 0, BD_TAU); g.fill();
  g.restore();

  // contact / AO pool at the base
  const ao = g.createRadialGradient(x, y, 0, x, y, r * 0.62);
  ao.addColorStop(0, bdShadow(0.42));
  ao.addColorStop(1, bdShadow(0));
  g.save();
  g.translate(x, y); g.scale(1, 0.46); g.translate(-x, -y);
  g.fillStyle = ao;
  g.beginPath(); g.arc(x, y, r * 0.62, 0, BD_TAU); g.fill();
  g.restore();

  // trunk, with a lit up-left band, a shaded lee band and a root flare
  const tw = Math.max(1.6, r * 0.17);
  const trunk = bdRamp(BT.TRUNK);
  g.fillStyle = trunk.line;
  g.fillRect(x - tw / 2 - 0.6, y - trunkH - 0.6, tw + 1.2, trunkH + 1.2);
  g.fillStyle = trunk.base;
  g.fillRect(x - tw / 2, y - trunkH, tw, trunkH);
  g.fillStyle = BT.TRUNK_LIT;
  g.fillRect(x - tw / 2, y - trunkH, Math.max(0.7, tw * 0.34), trunkH);
  g.fillStyle = trunk.shade;
  g.fillRect(x + tw / 2 - Math.max(0.6, tw * 0.26), y - trunkH, Math.max(0.6, tw * 0.26), trunkH);
  g.fillStyle = trunk.shade;
  g.beginPath();
  g.moveTo(x - tw * 1.5, y + 1);
  g.lineTo(x - tw * 0.5, y - trunkH * 0.28);
  g.lineTo(x + tw * 0.5, y - trunkH * 0.28);
  g.lineTo(x + tw * 1.5, y + 1);
  g.closePath(); g.fill();

  const isConifer = sp === 'conifer';
  const set = (isConifer ? bdFoliagePal.conifer : bdFoliagePal.broadleaf)[variant];
  const deep = set.deep, body = set.body, lit = set.lit, edge = set.edge;
  const cy = y - trunkH - r * (isConifer ? 0.55 : 0.42);
  const sqY = isConifer ? 1.22 : 1;

  const lobeN = (rr(7, 11.99)) | 0;
  const lobes = [];
  for (let i = 0; i < lobeN; i++) {
    const a = (i / lobeN) * BD_TAU + rr(-0.4, 0.4);
    const d = (i === 0 ? 0 : rr(0.18, 0.62)) * r;
    lobes.push({
      x: x + Math.cos(a) * d,
      y: cy + Math.sin(a) * d * sqY - (isConifer ? d * 0.3 : 0),
      r: (i === 0 ? rr(0.62, 0.78) : rr(0.34, 0.58)) * r,
    });
  }

  g.fillStyle = deep;
  for (const L of lobes) {
    g.beginPath(); g.ellipse(L.x + r * 0.06, L.y + r * 0.09, L.r, L.r * sqY, 0, 0, BD_TAU); g.fill();
  }
  g.fillStyle = body;
  for (const L of lobes) {
    g.beginPath(); g.ellipse(L.x, L.y, L.r * 0.94, L.r * 0.94 * sqY, 0, 0, BD_TAU); g.fill();
  }
  g.fillStyle = lit;
  for (const L of lobes) {
    if ((L.x - x) * bdSUN.x + (L.y - cy) * bdSUN.y < -r * 0.05) continue;
    g.beginPath();
    g.ellipse(L.x + bdSUN.x * L.r * 0.30, L.y + bdSUN.y * L.r * 0.30,
      L.r * 0.60, L.r * 0.60 * sqY, 0, 0, BD_TAU);
    g.fill();
  }
  g.strokeStyle = edge; g.lineWidth = 1.1;
  for (const L of lobes) {
    if ((L.x - x) * bdSUN.x + (L.y - cy) * bdSUN.y < r * 0.08) continue;
    g.beginPath();
    g.ellipse(L.x + bdSUN.x * 0.9, L.y + bdSUN.y * 0.9,
      L.r * 0.92, L.r * 0.92 * sqY, 0, Math.PI * 0.72, Math.PI * 1.72);
    g.stroke();
  }
  // leaf-clump speckle so the canopy is not a set of smooth discs
  const specN = Math.round(r * 2.6);
  for (let i = 0; i < specN; i++) {
    const L = lobes[(rr(0, lobes.length)) | 0];
    if (!L) continue;
    const a = rr(0, BD_TAU), d = Math.sqrt(rr(0, 1)) * L.r * 0.92;
    const px = L.x + Math.cos(a) * d, py = L.y + Math.sin(a) * d * sqY;
    const rel = (px - x) * bdSUN.x + (py - cy) * bdSUN.y;
    const col = rel > r * 0.2 ? edge : rel > -r * 0.1 ? lit : deep;
    g.fillStyle = bdRgba(col, rel > r * 0.2 ? 0.5 : 0.42);
    g.beginPath(); g.arc(px, py, rr(0.7, 1.9), 0, BD_TAU); g.fill();
  }
  // underside AO, multiplied so it darkens rather than veils
  g.save();
  g.globalCompositeOperation = 'multiply';
  const ug = g.createRadialGradient(
    x - bdSUN.x * r * 0.4, cy - bdSUN.y * r * 0.4, r * 0.1, x, cy + r * 0.35, r * 1.25);
  ug.addColorStop(0, 'rgba(255,255,255,0)');
  ug.addColorStop(0.55, 'rgba(210,214,226,0.10)');
  ug.addColorStop(1, 'rgba(120,128,152,0.42)');
  g.fillStyle = ug;
  g.beginPath(); g.ellipse(x, cy, r * 1.3, r * 1.3 * sqY, 0, 0, BD_TAU); g.fill();
  g.restore();
}

/** A berry bush, in terrain.js's drawBush language plus fruit. */
function bdBush(g, x, y, r, rr, berry) {
  bdContactShadow(g, x, y, r * 0.9, r * 1.4, 1);
  if (!bdFoliagePal) bdBuildFoliagePalettes();
  const set = bdFoliagePal.broadleaf[(rr(0, 16) | 0) & 15];
  const deep = set.deep, body = set.body, lit = set.lit;
  const n = (rr(4, 7.99)) | 0;
  const lobes = [];
  for (let i = 0; i < n; i++) {
    lobes.push({ x: x + rr(-r * 0.6, r * 0.6), y: y + rr(-r * 0.85, -r * 0.05), r: rr(0.42, 0.72) * r });
  }
  g.fillStyle = deep;
  for (const L of lobes) { g.beginPath(); g.arc(L.x + 0.8, L.y + 1.1, L.r, 0, BD_TAU); g.fill(); }
  g.fillStyle = body;
  for (const L of lobes) { g.beginPath(); g.arc(L.x, L.y, L.r * 0.92, 0, BD_TAU); g.fill(); }
  g.fillStyle = lit;
  for (const L of lobes) {
    if ((L.x - x) * bdSUN.x + (L.y - y) * bdSUN.y < 0) continue;
    g.beginPath();
    g.arc(L.x + bdSUN.x * L.r * 0.28, L.y + bdSUN.y * L.r * 0.28, L.r * 0.55, 0, BD_TAU);
    g.fill();
  }
  g.strokeStyle = bdRgba(BT.FOLIAGE_EDGE, 0.8); g.lineWidth = 1;
  for (const L of lobes) {
    if ((L.x - x) * bdSUN.x + (L.y - y) * bdSUN.y < r * 0.1) continue;
    g.beginPath();
    g.arc(L.x + bdSUN.x, L.y + bdSUN.y, L.r * 0.9, Math.PI * 0.72, Math.PI * 1.72);
    g.stroke();
  }
  // fruit: a dark base dot with a tiny specular pip on its up-left shoulder,
  // which is what makes a 2px dot read as a round berry rather than a speck
  if (berry) {
    const B = bdRamp(berry);
    for (let i = 0; i < 11; i++) {
      const L = lobes[(rr(0, lobes.length)) | 0];
      if (!L) continue;
      const a = rr(0, BD_TAU), d = Math.sqrt(rr(0, 1)) * L.r * 0.8;
      const px = L.x + Math.cos(a) * d, py = L.y + Math.sin(a) * d;
      g.fillStyle = B.shade;
      g.beginPath(); g.arc(px, py, rr(1.2, 2.0), 0, BD_TAU); g.fill();
      g.fillStyle = B.base;
      g.beginPath(); g.arc(px + bdSUN.x * 0.4, py + bdSUN.y * 0.4, rr(0.8, 1.3), 0, BD_TAU); g.fill();
      g.fillStyle = B.edge;
      g.beginPath(); g.arc(px + bdSUN.x * 0.8, py + bdSUN.y * 0.8, 0.45, 0, BD_TAU); g.fill();
    }
  }
}

/** A boulder, in terrain.js's drawRock language. `vein` adds ore. */
function bdRock(g, x, y, r, rr, baseHex, vein) {
  bdContactShadow(g, x, y, r * 1.05, r * 1.1, 1);
  const R = bdRamp(bdShiftHSL(baseHex, rr(-0.03, 0.03), rr(-0.02, 0.02), rr(-0.06, 0.06)));
  const n = (rr(5, 8.99)) | 0;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * BD_TAU + rr(-0.18, 0.18);
    const d = r * rr(0.72, 1.12);
    pts.push([x + Math.cos(a) * d, y + Math.sin(a) * d * 0.72]);
  }
  const facet = function (c) {
    c.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < n; i++) c.lineTo(pts[i][0], pts[i][1]);
    c.closePath();
  };
  // lining first, as a dilated silhouette
  g.fillStyle = R.line;
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1] + 1);
  for (let i = 1; i < n; i++) g.lineTo(pts[i][0], pts[i][1] + 1);
  g.closePath(); g.fill();
  g.fillStyle = R.base;
  g.beginPath(); facet(g); g.fill();
  // lit facet up-left, shade facet down-right — hard-edged, no gradient
  g.save();
  g.beginPath(); facet(g); g.clip();
  g.fillStyle = R.lit;
  g.beginPath();
  g.moveTo(x - r * 1.4, y - r * 1.4); g.lineTo(x + r * 1.4, y - r * 1.4);
  g.lineTo(x + r * 1.4, y - r * 0.05); g.lineTo(x - r * 1.4, y - r * 0.45);
  g.closePath(); g.fill();
  g.fillStyle = R.shade;
  g.beginPath();
  g.moveTo(x - r * 1.4, y + r * 0.35); g.lineTo(x + r * 1.4, y + r * 0.15);
  g.lineTo(x + r * 1.4, y + r * 1.4); g.lineTo(x - r * 1.4, y + r * 1.4);
  g.closePath(); g.fill();
  // ore veins, drawn INSIDE the clip so they follow the facet planes and only
  // glint where the lamp actually reaches
  if (vein) {
    const V = bdRamp(vein);
    for (let i = 0; i < 5; i++) {
      const vy = y + rr(-r * 0.6, r * 0.4);
      g.strokeStyle = bdRgba(V.base, 0.85);
      g.lineWidth = rr(0.9, 2.0);
      g.beginPath();
      g.moveTo(x - r, vy);
      g.quadraticCurveTo(x + rr(-r * 0.4, r * 0.4), vy + rr(-r * 0.3, r * 0.3), x + r, vy + rr(-2, 2));
      g.stroke();
      g.strokeStyle = bdRgba(V.edge, 0.7);
      g.lineWidth = 0.6;
      g.beginPath();
      g.moveTo(x - r, vy - 0.9);
      g.quadraticCurveTo(x + rr(-r * 0.4, r * 0.4), vy - 0.9 + rr(-r * 0.3, r * 0.3), x + r, vy - 0.9);
      g.stroke();
    }
  }
  g.restore();
  // Extreme edge highlight on the up-left boundary ONLY. `run` tracks whether
  // the previous vertex was also sunward: without it the first sunward vertex
  // after a shaded one issued a lineTo from the shaded vertex, drawing a
  // highlight segment across the lee side — a two-sided edge light, which is
  // precisely what the single-sided rule exists to avoid.
  g.strokeStyle = R.edge; g.lineWidth = 0.9;
  g.beginPath();
  let run = false;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const sunward = (p[0] - x) * bdSUN.x + (p[1] - y) * bdSUN.y > 0;
    if (sunward) {
      if (run) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]);
    }
    run = sunward;
  }
  g.stroke();
  // lichen
  if (rr(0, 1) < 0.6) {
    for (let i = 0; i < 6; i++) {
      g.fillStyle = bdRgba(BT.SCRUB_COOL, 0.5);
      g.beginPath();
      g.arc(x + rr(-r * 0.7, r * 0.7), y + rr(-r * 0.5, r * 0.4), rr(0.7, 2), 0, BD_TAU);
      g.fill();
    }
  }
}

/** A cut stump with a bright sawn face — the record of harvesting. */
function bdStump(g, x, y, r, rr) {
  bdContactShadow(g, x, y, r * 1.1, r * 0.9, 0.8);
  const T = bdRamp(BT.TRUNK);
  bdRect(g, x - r, y - r * 0.9, r * 2, r * 0.9, T, { litW: 0.7 });
  // sawn top: pale heartwood, the brightest note in a depleted wood
  const S = bdRamp(bdMix(BT.TRUNK_LIT, BT.STRAW_LIGHT, 0.45));
  bdEllipse(g, x, y - r * 0.9, r, r * 0.44, S, { litW: 0.6, edge: true });
  g.strokeStyle = bdRgba(T.shade, 0.5); g.lineWidth = 0.6;
  for (let k = 1; k <= 2; k++) {
    g.beginPath();
    g.ellipse(x + bdSUN.x * 0.5, y - r * 0.9 + bdSUN.y * 0.3, r * 0.3 * k, r * 0.13 * k, 0, 0, BD_TAU);
    g.stroke();
  }
  // chips around the base
  for (let i = 0; i < 5; i++) {
    g.fillStyle = bdRgba(BT.STRAW, rr(0.35, 0.7));
    g.fillRect(x + rr(-r * 1.8, r * 1.8), y + rr(-1, 3), rr(1, 3), 1.2);
  }
}

/* ---------------------------------------------------------------------------
   8B. STONE FORTIFICATIONS

   Walls and gates are long, oriented terrain pieces rather than house shells.
   Their painter therefore builds every visible plane from the same axis used
   by placement and collision. Stone courses, merlons and gate ironwork remain
   individually modelled at close zoom instead of being stamped-on texture.
   ------------------------------------------------------------------------ */

function bdFortPoint(axis, normal, along, across, elevation) {
  return {
    x: axis.x * along + normal.x * across,
    y: axis.y * along + normal.y * across - (elevation || 0),
  };
}

function bdFortFlat(points) {
  const flat = [];
  for (const point of points) flat.push(point.x, point.y);
  return flat;
}

/**
 * View-space wall angle. The battlefield canvas is rotated by the camera and
 * every building stamp is then drawn billboarded (counter-rotated), so a
 * fortification must be PAINTED along its world axis as currently seen:
 * world angle plus camera rotation, with elevation staying screen-vertical.
 * Painting the raw world axis is exactly the bug that made a connected wall
 * fall apart into screen-facing cards at East / North / West.
 */
function bdFortViewAngle(orientation) {
  const axis = fortificationAxis(orientation);
  const world = Math.atan2(axis.y, axis.x);
  return quantizeFortificationVisualOrientation(
    normalizeFortificationOrientation(world + (camera.rotation || 0)),
  );
}

function bdFortBlock(g, axis, normal, along, across, halfLength, halfThickness,
  height, baseElevation, material, options) {
  const o = options || {};
  const R = material;
  const l = along - halfLength, r = along + halfLength;
  const back = across - halfThickness, front = across + halfThickness;
  const bottom = baseElevation || 0, top = bottom + Math.max(0.5, height);
  const bl = bdFortPoint(axis, normal, l, back, bottom);
  const br = bdFortPoint(axis, normal, r, back, bottom);
  const fr = bdFortPoint(axis, normal, r, front, bottom);
  const fl = bdFortPoint(axis, normal, l, front, bottom);
  const tbl = bdFortPoint(axis, normal, l, back, top);
  const tbr = bdFortPoint(axis, normal, r, back, top);
  const tfr = bdFortPoint(axis, normal, r, front, top);
  const tfl = bdFortPoint(axis, normal, l, front, top);

  // A vertical face is visible only when its outward direction carries a
  // downward screen component. The old painter hardcoded the +normal face and
  // the +axis end, which is only right at the default South camera with a
  // west-to-east wall; any other view angle painted the far side of the box
  // over its own silhouette.
  const showNegEnd = (o.endPlanes ? o.endPlanes[0] : o.endPlane !== false)
    && -axis.y > 0.03;
  const showPosEnd = (o.endPlanes ? o.endPlanes[1] : o.endPlane !== false)
    && axis.y > 0.03;
  const endStyle = {
    litW: o.litW || 0.65, edge: true, edgeW: 0.32, lineW: o.lineW || 0.8,
  };
  if (showNegEnd) bdPoly(g, bdFortFlat([bl, fl, tfl, tbl]), bdRamp(R.shade), endStyle);
  if (showPosEnd) bdPoly(g, bdFortFlat([br, fr, tfr, tbr]), bdRamp(R.shade), endStyle);
  const faceStyle = {
    litW: o.litW || 0.75, edge: true, edgeW: 0.38, lineW: o.lineW || 0.9,
    shadeY: 0.82,
  };
  if (normal.y > 0.03) bdPoly(g, bdFortFlat([fl, fr, tfr, tfl]), R, faceStyle);
  else if (normal.y < -0.03) bdPoly(g, bdFortFlat([bl, br, tbr, tbl]), R, faceStyle);
  bdPoly(g, bdFortFlat([tbl, tbr, tfr, tfl]), o.topMaterial || bdRamp(R.lit), {
    litW: o.litW || 0.65, edge: true, edgeW: 0.34, lineW: o.lineW || 0.8,
    shade: false,
  });
  return { l, r, back, front, bottom, top, fl, fr, tfl, tfr };
}

/**
 * Skyline-packed random rubble for 18th-century Eastern/Central European
 * curtain walls. Stones sit on a broken elevation skyline so horizontal joints
 * never run the full face — the opposite of brick coursing.
 *
 * `options.lite` keeps the irregular read while capping stone count so live
 * construction frames (and first bakes) cannot stall the main thread.
 */
function bdFortStoneFace(g, axis, normal, along, across, halfLength,
  baseElevation, height, seed, coarse, options) {
  const o = options || {};
  if (!(height > 0.8) || !(halfLength > 0.4)) return;
  // Outward direction of the painted face along the across axis. All small
  // relief offsets push out of the wall on this side so the detail lands on
  // the camera-facing plane in every view rotation.
  const out = o.outSign === -1 ? -1 : 1;
  const rr = bdRnd(seed || 1);
  const left = along - halfLength;
  const right = along + halfLength;
  const top = baseElevation + height;
  const faceWidth = Math.max(1, right - left);
  const lite = Boolean(o.lite);
  const ottoman = bdFortificationMaterialKey === 'ottomanFortificationMasonry';
  const mortarFill = bdRgba(ottoman ? '#9B9587' : '#96816a', ottoman ? 0.66 : 0.62);
  const darkMortar = bdRgba(ottoman ? '#29271F' : '#534635', 0.78);
  const limeMortar = bdRgba(ottoman ? '#D3CAB5' : '#d3bd98', 0.34);
  const dampJoint = bdRgba(ottoman ? '#373B2C' : '#33352C', 0.36);
  // English curtain stone stays in the warm grey-buff limestone family of the
  // regenerated masonry sheet — variety by value, never by hue swings.
  const stones = (ottoman
    ? ['#847E70', '#6A655A', '#988F7D', '#5A574D', '#776F61', '#625D52', '#514F47', '#8C836F', '#A39B8A']
    : ['#b79d79', '#ad9272', '#c6ab85', '#a28b6e', '#b8a080', '#b69b77', '#998269', '#c2a781', '#ceb592'])
    .map(colour => bdRamp(colour));

  // Recessed lime bed — visible thick mortar between every irregular stone.
  const bed = [
    bdFortPoint(axis, normal, left, across + 0.02 * out, baseElevation),
    bdFortPoint(axis, normal, right, across + 0.02 * out, baseElevation),
    bdFortPoint(axis, normal, right, across + 0.02 * out, top),
    bdFortPoint(axis, normal, left, across + 0.02 * out, top),
  ];
  g.fillStyle = mortarFill;
  g.beginPath();
  g.moveTo(bed[0].x, bed[0].y);
  for (let i = 1; i < bed.length; i++) g.lineTo(bed[i].x, bed[i].y);
  g.closePath();
  g.fill();

  // Discretized skyline: each column stores how high it is already filled.
  const colStep = lite ? (coarse ? 3.2 : 2.4) : (coarse ? 2.0 : 1.55);
  const cols = Math.max(8, Math.min(64, Math.round(faceWidth / colStep)));
  const colW = faceWidth / cols;
  const skyline = new Float32Array(cols);
  for (let i = 0; i < cols; i++) skyline[i] = baseElevation + rr(0, 0.35);

  const minStoneW = coarse || lite ? 2 : 2;
  const maxStoneW = coarse || lite ? 5 : 7;
  const minStoneH = coarse || lite ? 2.8 : 2.0;
  const maxStoneH = coarse || lite ? 8.4 : 6.3;
  let placed = 0;
  // Hard cap — construction paints this path every frame until cached.
  const maxStones = Math.min(
    lite ? 56 : 110,
    Math.round(cols * (height / (lite ? 5.5 : 4.0)) * (coarse ? 0.75 : 0.95)),
  );

  while (placed < maxStones) {
    // Find the lowest span on the skyline — stones grow from the hollows.
    let minCol = 0;
    for (let i = 1; i < cols; i++) {
      if (skyline[i] < skyline[minCol]) minCol = i;
    }
    if (skyline[minCol] >= top - 1.15) break;

    let span = 1;
    const targetSpan = Math.floor(rr(minStoneW, maxStoneW + 0.99));
    while (span < targetSpan && minCol + span < cols) {
      if (Math.abs(skyline[minCol + span] - skyline[minCol]) > 1.8) break;
      span++;
    }
    // Occasionally drop a tall "header" stone that breaks the skyline harder.
    const header = placed % 7 === 0;
    const stoneH = Math.min(
      top - skyline[minCol] - 0.15,
      rr(minStoneH, maxStoneH) * (header ? 1.35 : 1),
    );
    if (!(stoneH >= 1.15)) {
      skyline[minCol] = top;
      placed++;
      continue;
    }

    const lo = left + minCol * colW + rr(0.15, 0.55);
    const hi = left + (minCol + span) * colW - rr(0.15, 0.55);
    if (!(hi - lo >= 1.2)) {
      skyline[minCol] = Math.min(top, skyline[minCol] + stoneH);
      placed++;
      continue;
    }
    const e0 = skyline[minCol] + rr(0.08, 0.32);
    const e1 = e0 + stoneH;
    const overhang = rr(-0.15, 0.55);
    const material = stones[Math.floor(rr(0, stones.length)) % stones.length];
    const sunLift = rr(0.0, 0.18);
    // Irregular quad — no shared horizontal edge with neighbours.
    const p0 = bdFortPoint(axis, normal, lo + rr(0, 0.35), across + 0.10 * out, e0 + rr(0, 0.35));
    const p1 = bdFortPoint(axis, normal, hi - rr(0, 0.35), across + (0.10 + overhang * 0.05) * out, e0);
    const p2 = bdFortPoint(axis, normal, hi - rr(0, 0.55), across + (0.16 + overhang) * out, e1 - rr(0, 0.4));
    const p3 = bdFortPoint(axis, normal, lo + rr(0, 0.55), across + (0.16 + overhang) * out, e1);
    bdPoly(g, bdFortFlat([p0, p1, p2, p3]), material, {
      line: false, lit: false, shade: false,
    });
    // Simulated normal map: bright upper-left arris, dark lower bed joint and
    // short side occlusion. The wall remains a canvas sprite, but the eye gets
    // the same cues as albedo + normal + AO + roughness in a PBR material.
    g.strokeStyle = bdRgba(material.lit, rr(0.22 + sunLift, 0.40 + sunLift));
    g.lineWidth = rr(0.32, 0.58);
    g.beginPath(); g.moveTo(p3.x, p3.y); g.lineTo(p2.x, p2.y); g.stroke();
    g.strokeStyle = darkMortar;
    g.lineWidth = rr(0.56, 1.02);
    g.beginPath(); g.moveTo(p0.x, p0.y); g.lineTo(p1.x, p1.y); g.stroke();
    if (!lite) {
      g.strokeStyle = placed % 3 ? darkMortar : limeMortar;
      g.lineWidth = rr(0.52, 1.05);
      g.beginPath(); g.moveTo(p0.x, p0.y); g.lineTo(p3.x, p3.y); g.stroke();
      g.beginPath(); g.moveTo(p1.x, p1.y); g.lineTo(p2.x, p2.y); g.stroke();
      if (placed % 4 === 0) {
        g.strokeStyle = dampJoint;
        g.lineWidth = rr(0.45, 0.80);
        g.beginPath(); g.moveTo(p0.x, p0.y); g.lineTo(p3.x, p3.y); g.stroke();
      }
    }

    if (!lite && placed % 3 === 0) {
      const chip = bdFortPoint(axis, normal,
        (lo + hi) * 0.5 + rr(-1.8, 1.8), across + (0.24 + overhang) * out,
        (e0 + e1) * 0.5 + rr(-1.0, 1.0));
      g.strokeStyle = bdRgba(ottoman ? '#3F3D36' : '#121612', 0.42);
      g.lineWidth = 0.4;
      g.beginPath();
      g.moveTo(chip.x - axis.x * 1.2, chip.y - axis.y * 1.2);
      g.lineTo(chip.x + axis.x * 1.0, chip.y + axis.y * 1.0);
      g.stroke();
    }
    if (!lite && placed % 5 === 1) {
      const grit = bdFortPoint(axis, normal,
        lo + rr(0.5, Math.max(0.6, hi - lo - 0.5)), across + (0.34 + overhang) * out,
        e0 + rr(0.5, Math.max(0.6, stoneH - 0.5)));
      g.fillStyle = bdRgba(material.edge, rr(0.20, 0.34));
      g.beginPath();
      g.ellipse(grit.x, grit.y, rr(0.18, 0.45), rr(0.12, 0.32), rr(0, BD_TAU), 0, BD_TAU);
      g.fill();
    }

    const lift = stoneH + rr(0.45, 1.15);
    for (let c = minCol; c < minCol + span; c++) {
      skyline[c] = Math.min(top, skyline[c] + lift * rr(0.92, 1.08));
    }
    placed++;
  }

  if (!lite) {
    const shadeA = bdFortPoint(axis, normal, left, across + 0.55 * out, baseElevation + 0.8);
    const shadeB = bdFortPoint(axis, normal, right, across + 0.55 * out, baseElevation + 0.8);
    g.strokeStyle = bdRgba('#161A16', 0.24);
    g.lineWidth = 1.35;
    g.beginPath(); g.moveTo(shadeA.x, shadeA.y); g.lineTo(shadeB.x, shadeB.y); g.stroke();

    const roughRnd = bdRnd((seed || 1) ^ 0x3a7f21);
    for (let i = 0; i < 16; i++) {
      const point = bdFortPoint(axis, normal,
        roughRnd(left, right), across + 0.46 * out,
        roughRnd(baseElevation + height * 0.16, top - 0.8));
      g.fillStyle = bdRgba(roughRnd(0, 1) > 0.45 ? '#B7B9AE' : '#111512',
        roughRnd(0.06, 0.14));
      g.beginPath();
      g.ellipse(point.x, point.y, roughRnd(0.45, 1.2), roughRnd(0.18, 0.62),
        roughRnd(-0.8, 0.8), 0, BD_TAU);
      g.fill();
    }
  }

  // Dressed quoins only on truly exposed ends / corner topology.
  if (o.dressedQuoins && !lite) {
    const limestone = bdRamp(ottoman ? '#8F897B' : '#6F746C');
    for (const edge of [-1, 1]) {
      if (o.exposedEnds && !o.exposedEnds[edge < 0 ? 0 : 1]) continue;
      const quoinAlong = along + edge * (halfLength - 1.7);
      for (let step = 0; step < Math.max(2, Math.floor(height / 5.5)); step++) {
        const e0 = baseElevation + step * 5.5 + 0.2;
        const e1 = Math.min(top - 0.3, e0 + 4.6);
        bdFortBlock(g, axis, normal, quoinAlong, across - 0.4 * out,
          1.7 + (step & 1 ? 0.25 : -0.1), 1.1, Math.max(0.8, e1 - e0), e0,
          limestone, { lineW: 0.4, litW: 0.36, endPlane: false });
      }
    }
  }
}

export function getFortificationMasonryDetailProfile(type = 'wall', joinedEnds = [false, false], topology = null) {
  const gate = type === 'gate';
  const shortWall = type === 'wall_short';
  return Object.freeze({
    faceCourses: gate ? 8 : shortWall ? 6 : 7,
    plinthCourses: gate ? 3 : 2,
    capSpacing: gate ? 8.5 : shortWall ? 8 : 9,
    reliefBlocks: gate ? 24 : shortWall ? 14 : 22,
    exposedEnds: joinedEnds.map(joined => !joined),
    gateJoinedEnds: topology?.gateJoinedEnds || [false, false],
    hasBatteredPlinth: !gate,
    supportsCurvedRuns: true,
    supportsGateAttachment: true,
    supportsStairAttachment: isWallSegmentType(type),
    hasPbrLayering: true,
    jointOcclusion: gate ? 0.82 : 0.94,
    stoneVariation: gate ? 0.78 : 1,
    pieceId: topology?.pieceId || (gate ? 'gate' : shortWall ? 'straight_2m' : 'straight_4m'),
    isOuterCorner: Boolean(topology?.isOuterCorner),
    isInnerCorner: Boolean(topology?.isInnerCorner),
    isTJunction: Boolean(topology?.isTJunction),
    mossBias: topology?.isInnerCorner ? 1.30 : topology?.isTerminal ? 0.90 : 1.08,
  });
}

// Two repeats per 88-unit curtain keep courses in scale with the gate jambs
// and preserve the existing cache phase at module boundaries.
const BD_CURTAIN_STONE_TILE = 44;

function bdFortTexturedStoneFace(
  g,
  axis,
  normal,
  along,
  across,
  halfLength,
  fullHalfLength,
  baseElevation,
  height,
  seed,
  worldUvAlong = null,
  outSign = 1,
  topAcross = across,
) {
  const out = outSign === -1 ? -1 : 1;
  const image = getProductionArt(bdFortificationMaterialKey)
    || getProductionArt('fortificationMasonry');
  // Unloaded / zero-size sheets must never reach drawImage — Safari throws
  // IndexSizeError on an empty source rect and that exception froze the battle.
  const imgW = image?.naturalWidth || image?.width || 0;
  const imgH = image?.naturalHeight || image?.height || 0;
  if (!image || imgW < 8 || imgH < 8 || height <= 0.5 || halfLength <= 0.5) return;

  const left = along - halfLength;
  const right = along + halfLength;
  // Continuous world-space UVs: adjacent modules sample a strip that abuts
  // exactly, so rubble cells never jump or repeat at the snap socket.
  const texelsPerWorld = imgW / BD_CURTAIN_STONE_TILE;
  const sourceHeight = height * texelsPerWorld;
  const worldOrigin = Number.isFinite(worldUvAlong)
    ? worldUvAlong + fullHalfLength + along - halfLength
    : (Math.abs(seed | 0) % 997);
  let sourceX = worldOrigin * texelsPerWorld;
  sourceX = ((sourceX % imgW) + imgW) % imgW;
  // Keep the source rect fully inside the bitmap — out-of-bounds source
  // rectangles throw in Safari and abort the fortification bake.
  // Register beds to ground elevation across plinths, gate piers and steps.
  const topY = -(baseElevation + height) * texelsPerWorld;
  const sourceY = ((topY % imgH) + imgH) % imgH;

  function blitStrip(srcX, srcW, destLeft, destRight) {
    const safeW = Math.min(srcW, imgW - srcX);
    if (!(safeW > 0) || !(destRight > destLeft)) return;
    const dLeft = bdFortPoint(axis, normal, destLeft, topAcross + 0.18 * out, baseElevation + height);
    const dRight = bdFortPoint(axis, normal, destRight, topAcross + 0.18 * out, baseElevation + height);
    const dBottomLeft = bdFortPoint(axis, normal, destLeft, across + 0.18 * out, baseElevation);
    g.save();
    g.beginPath();
    g.moveTo(dBottomLeft.x, dBottomLeft.y);
    g.lineTo(
      bdFortPoint(axis, normal, destRight, across + 0.18 * out, baseElevation).x,
      bdFortPoint(axis, normal, destRight, across + 0.18 * out, baseElevation).y,
    );
    g.lineTo(dRight.x, dRight.y);
    g.lineTo(dLeft.x, dLeft.y);
    g.closePath();
    g.clip();
    g.transform(
      (dRight.x - dLeft.x) / safeW,
      (dRight.y - dLeft.y) / safeW,
      (dBottomLeft.x - dLeft.x) / sourceHeight,
      (dBottomLeft.y - dLeft.y) / sourceHeight,
      dLeft.x,
      dLeft.y,
    );
    try {
      // The scan already contains directional stone relief. A nearly opaque
      // albedo coat prevents the fallback mortar pattern doubling every joint.
      g.globalAlpha = 1;
      let sy = sourceY;
      for (let y = 0; y < sourceHeight;) {
        const stripH = Math.min(imgH - sy, sourceHeight - y);
        g.drawImage(image, srcX, sy, safeW, stripH, 0, y, safeW, stripH);
        y += stripH;
        sy = 0;
      }
      // The scanned stone supplies local relief. Light the whole plane as it
      // turns away from the screen's upper-left sunlight at corners.
      const sideShade = Math.max(0, normal.x * out) * 0.30;
      if (sideShade > 0.01) {
        g.fillStyle = bdRgba('#272b32', sideShade);
        g.fillRect(0, 0, safeW, sourceHeight);
      }
      const shade = g.createLinearGradient(0, 0, 0, sourceHeight);
      shade.addColorStop(0, 'rgba(34,30,23,0.16)');
      shade.addColorStop(0.13, 'rgba(34,30,23,0)');
      shade.addColorStop(0.78, 'rgba(34,30,23,0.02)');
      shade.addColorStop(1, 'rgba(31,31,24,0.25)');
      g.fillStyle = shade;
      g.fillRect(0, 0, safeW, sourceHeight);
    } catch (_) {
      // Ignore a single failed strip rather than aborting the whole wall bake.
    }
    g.restore();
  }

  for (let start = left; start < right - 0.001;) {
    const width = Math.min(imgW - sourceX, (right - start) * texelsPerWorld);
    const next = start + width / texelsPerWorld;
    blitStrip(sourceX, width, start, next);
    start = next;
    sourceX = 0;
  }
}

function bdFortDressedEndCap(g, axis, normal, along, halfThickness, height, seed, outSign = 1) {
  if (height <= 8) return;
  const out = outSign === -1 ? -1 : 1;
  const rr = bdRnd(seed || 1);
  const limestone = bdRamp(bdCrownPalette().lit);
  const darkJoint = bdRgba('#262824', 0.78);
  const courses = Math.max(3, Math.floor(height / 7.2));
  for (let row = 0; row < courses; row++) {
    const e0 = row * height / courses;
    const e1 = (row + 1) * height / courses;
    const inset = row & 1 ? 0.35 : -0.15;
    bdFortBlock(g, axis, normal, along + inset, (halfThickness - 0.25) * out,
      1.95 + rr(-0.18, 0.18), 2.65, Math.max(0.8, e1 - e0 - 0.25), e0 + 0.1,
      limestone, { lineW: 0.44, litW: 0.38, endPlane: false });
    const jointA = bdFortPoint(axis, normal, along + inset - 2.2, (halfThickness + 2.58) * out, e1);
    const jointB = bdFortPoint(axis, normal, along + inset + 2.2, (halfThickness + 2.58) * out, e1);
    g.strokeStyle = darkJoint;
    g.lineWidth = 0.46;
    g.beginPath(); g.moveTo(jointA.x, jointA.y); g.lineTo(jointB.x, jointB.y); g.stroke();
  }
}

function bdFortGateSocketSleeve(g, axis, normal, endSign, halfLength, halfThickness, height, seed, outSign = 1) {
  if (height <= 10) return;
  const out = outSign === -1 ? -1 : 1;
  const along = endSign * (halfLength - 1.35);
  const rr = bdRnd(seed ^ (endSign < 0 ? 0x7429 : 0x29b7));
  const palette = bdCrownPalette();
  const sleeve = bdRamp(palette.bed);
  const cap = bdRamp(palette.coping);
  const shadow = bdRamp(palette.shaded);
  const sleeveHeight = Math.min(38, Math.max(18, height + 6));

  // The sleeve is the visual socket: it occupies the exact wall endpoint and
  // rises toward the gate post height, hiding grass slivers without changing
  // collision or snap coordinates.
  bdFortBlock(g, axis, normal, along, 0,
    2.7, halfThickness + 2.1, sleeveHeight, 0, sleeve, {
      lineW: 0.52, litW: 0.44, endPlane: false, topMaterial: cap,
    });
  bdFortBlock(g, axis, normal, along - endSign * 1.4, (halfThickness + 1.85) * out,
    1.25, 2.6, Math.max(12, sleeveHeight - 3), 0, shadow, {
      lineW: 0.28, litW: 0.22, endPlane: false, topMaterial: sleeve,
    });

  const rows = Math.max(4, Math.round(sleeveHeight / 4.4));
  for (let row = 0; row < rows; row++) {
    const e0 = row * sleeveHeight / rows + 0.15;
    const e1 = Math.min(sleeveHeight - 0.3, (row + 1) * sleeveHeight / rows - 0.2);
    // Alternating headers tie the gate pier into the curtain courses.
    const width = (row & 1 ? 2.0 : 3.1) + rr(-0.18, 0.26);
    const across = (halfThickness + 3.0 + rr(-0.08, 0.16)) * out;
    bdFortBlock(g, axis, normal, along + endSign * rr(-0.18, 0.28), across,
      width, 0.92, Math.max(0.8, e1 - e0), e0,
      bdRamp(row & 1 ? palette.lit : palette.top), {
        lineW: 0.34, litW: 0.30, endPlane: false,
      });
  }

  const lintelA = bdFortPoint(axis, normal, along - endSign * 3.2, (halfThickness + 3.75) * out, sleeveHeight - 1);
  const lintelB = bdFortPoint(axis, normal, along + endSign * 2.8, (halfThickness + 3.75) * out, sleeveHeight - 1);
  g.strokeStyle = bdRgba('#BBBBAF', 0.26);
  g.lineWidth = 0.72;
  g.beginPath(); g.moveTo(lintelA.x, lintelA.y); g.lineTo(lintelB.x, lintelB.y); g.stroke();
}

function bdFortMasonryRelief(g, axis, normal, halfLength, halfThickness, height, seed, detail, outSign = 1) {
  if (height <= 7 || halfLength <= 5) return;
  const out = outSign === -1 ? -1 : 1;
  const rr = bdRnd(seed ^ 0x5f3759df);
  const count = Math.max(6, Math.round(detail.reliefBlocks * bdClamp(halfLength / 44, 0.38, 1.25)));
  const faceAcross = (halfThickness + 0.48) * out;
  for (let index = 0; index < count; index++) {
    const along = rr(-halfLength * 0.90, halfLength * 0.90);
    const elevation = rr(height * 0.12, height * 0.86);
    const width = rr(2.4, 6.8);
    const blockHeight = rr(1.1, 2.4);
    const litA = bdFortPoint(axis, normal, along - width * 0.5, faceAcross, elevation + blockHeight);
    const litB = bdFortPoint(axis, normal, along + width * 0.5, faceAcross, elevation + blockHeight);
    const shadeA = bdFortPoint(axis, normal, along - width * 0.5, faceAcross + 0.12 * out, elevation);
    const shadeB = bdFortPoint(axis, normal, along + width * 0.5, faceAcross + 0.12 * out, elevation);

    g.strokeStyle = bdRgba(index % 4 ? '#B9BAB1' : '#8E9087', rr(0.16, 0.30));
    g.lineWidth = rr(0.32, 0.58);
    g.beginPath(); g.moveTo(litA.x, litA.y); g.lineTo(litB.x, litB.y); g.stroke();
    g.strokeStyle = bdRgba('#2E2D2A', rr(0.16, 0.32));
    g.lineWidth = rr(0.44, 0.78);
    g.beginPath(); g.moveTo(shadeA.x, shadeA.y); g.lineTo(shadeB.x, shadeB.y); g.stroke();
  }

  // Broad damp seams and lime streaks break the flat rectangular read without
  // changing the fortification frame used by placement, pathing or collision.
  for (let index = 0; index < 5; index++) {
    const along = rr(-halfLength * 0.84, halfLength * 0.84);
    const top = rr(height * 0.45, height * 0.94);
    const bottom = rr(2.6, Math.min(height * 0.36, 10));
    const a = bdFortPoint(axis, normal, along, faceAcross + 0.2 * out, top);
    const b = bdFortPoint(axis, normal, along + rr(-1.2, 1.2), faceAcross + 0.2 * out, bottom);
    g.strokeStyle = index % 2
      ? bdRgba('#AFB1AA', rr(0.10, 0.20))
      : bdRgba('#252925', rr(0.22, 0.34));
    g.lineWidth = rr(0.42, 0.78);
    g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
  }
}

// Cut stone at the foot flares out into the turf. Project the same masonry
// onto that incline so it reads as a foundation, including on oblique runs.
function bdFortBatteredPlinth(g, axis, normal, halfLength, halfThickness, height,
  seed, out, worldUvAlong, nominalHalfLength) {
  const foot = (halfThickness + 3.0) * out;
  const shoulder = (halfThickness - 1.5) * out;
  const rise = Math.min(9.4, height * 0.32);
  const left = -halfLength, right = halfLength;
  function point(u, v, z) { return bdFortPoint(axis, normal, u, v, z); }
  const footprint = [point(left, foot, 0), point(right, foot, 0),
    point(right, shoulder, rise), point(left, shoulder, rise)];
  g.fillStyle = '#655f51';
  g.beginPath();
  footprint.forEach((p, i) => i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y));
  g.closePath(); g.fill();
  bdFortTexturedStoneFace(g, axis, normal, 0, foot, halfLength, nominalHalfLength,
    0, rise, seed, worldUvAlong, out, shoulder);
}

// Each buttress is bonded in courses and stepped back under a sloping
// weathering stone. Give the returning face its own light and stone joints.
function bdFortCurtainButtress(g, axis, normal, along, halfThickness, height, out, seed, inner) {
  const rr = bdRnd(seed);
  const wall = halfThickness - 1.65;
  const deep = inner ? 5.5 : 8.8;
  const maxZ = height * (inner ? 0.66 : 0.88);
  function point(u, depth, z) {
    return bdFortPoint(axis, normal, along + u, out * (wall + depth), z);
  }
  function face(points, color, grain = 0.50) {
    bdCrownPlane(g, points, color, grain, Math.floor(rr(1, 65535)));
  }
  const returnSide = axis.y >= 0 ? 1 : -1;
  const faceLight = Math.round(-normal.x * out * 13);
  const returnLight = Math.round(-axis.x * returnSide * 22);
  const palette = bdCrownPalette();
  function stone(tone) {
    return bdMix(palette.shaded, palette.coping, bdClamp((tone - 81) / 94, 0, 1));
  }
  const shoulder = maxZ * 0.54;
  // The shallow diagonal umbra behind the pier is clipped to the wall face.
  if (Math.abs(axis.x) > 0.22) {
    const shift = 5.5 * Math.sign(axis.x);
    face([point(-4, 0, 0), point(4, 0, 0), point(4 + shift, 0, 2),
      point(4 + shift, 0, shoulder - 3), point(3 + shift, 0, maxZ - 3),
      point(3, 0, maxZ), point(-3, 0, maxZ)], 'rgba(40,36,36,0.19)', 0);
  }
  function course(z, top, w0, w1, d0, d1, divided) {
    const s = returnSide;
    const tone = Math.round(rr(123, 140));
    const a = point(-w0, d0, z), b = point(w0, d0, z);
    const c = point(w1, d1, top), d = point(-w1, d1, top);
    face([point(s*w0, 0, z), point(s*w0, d0, z), point(s*w1, d1, top),
      point(s*w1, 0, top)], stone(tone - 13 + returnLight));
    face([a,b,c,d], stone(tone + faceLight));
    if (divided) {
      const split = rr(-1.5,1.5);
      face([point(split, d0, z), b, c, point(split + 0.1, d1, top)],
        stone(tone + faceLight - 8));
    }
    g.strokeStyle = 'rgba(57,51,42,0.39)'; g.lineWidth = 0.48;
    g.beginPath(); g.moveTo(a.x,a.y); g.lineTo(b.x,b.y);
    const e = point(s*w0, 0, z), v = s > 0 ? b : a;
    g.moveTo(v.x,v.y); g.lineTo(e.x,e.y); g.stroke();
  }
  const lowerWidth = inner ? 4.1 : 5.6;
  const upperWidth = lowerWidth - 1.1;
  for (let i = 0; i < 3; i++) {
    course(shoulder*i/3, shoulder*(i+1)/3, lowerWidth, lowerWidth,
      deep, deep, i % 2 === 0);
  }
  course(shoulder, shoulder+3, lowerWidth, upperWidth, deep, deep*0.61, false);
  for (let i = 0; i < 2; i++) {
    const step = (maxZ - shoulder - 5)/2;
    course(shoulder+3+i*step, shoulder+3+(i+1)*step, upperWidth, upperWidth,
      deep*0.61, deep*0.61, i === 1);
  }
  course(maxZ-2,maxZ,upperWidth+0.4,upperWidth+0.4,deep*0.67,deep*0.67,false);
  face([point(-upperWidth-0.4, deep*0.67, maxZ),point(upperWidth+0.4, deep*0.67, maxZ),
    point(upperWidth, 0, maxZ+2.7),point(-upperWidth, 0, maxZ+2.7)],stone(157+faceLight));
}

function bdFortFacePatina(
  g, axis, normal, halfLength, across, baseElevation, height, seed,
  mossBias = 1, outSign = 1,
) {
  if (halfLength <= 2 || height <= 5) return;
  const out = outSign === -1 ? -1 : 1;
  const rr = bdRnd(seed ^ 0x6d2b79f5);
  const mossCount = Math.round(16 * bdClamp(mossBias, 0.55, 1.7));

  g.save();
  // Sparse damp weathering only — bright lime ellipses read as neon patches on
  // the finished curtain, so stay in muted olive at low alpha.
  for (let index = 0; index < Math.max(4, Math.round(mossCount * 0.55)); index++) {
    const along = rr(-halfLength * 0.94, halfLength * 0.94);
    const elevation = rr(0.4, Math.min(7.5, height * (0.18 + mossBias * 0.06)));
    const point = bdFortPoint(axis, normal, along, across + 0.34 * out, elevation);
    g.fillStyle = index % 3 === 0
      ? bdRgba('#5A5E48', rr(0.10, 0.20) * Math.min(1.1, mossBias))
      : bdRgba('#3E4338', rr(0.08, 0.16) * Math.min(1.05, mossBias));
    g.beginPath();
    g.ellipse(point.x, point.y, rr(1.0, 3.2), rr(0.35, 1.05),
      Math.atan2(axis.y, axis.x) + rr(-0.4, 0.4), 0, BD_TAU);
    g.fill();
  }

  const lichen = Math.round(8 * mossBias);
  for (let index = 0; index < lichen; index++) {
    const along = rr(-halfLength * 0.9, halfLength * 0.9);
    const elevation = rr(height * 0.22, height * 0.94);
    const point = bdFortPoint(axis, normal, along, across + 0.40 * out, elevation);
    g.fillStyle = bdRgba(index & 1 ? '#7A7E68' : '#555A4C', rr(0.08, 0.16));
    g.beginPath();
    g.ellipse(point.x, point.y, rr(0.45, 1.4), rr(0.25, 0.7), rr(0, BD_TAU), 0, BD_TAU);
    g.fill();
  }

  g.strokeStyle = bdRgba('#2E2B26', 0.46);
  g.lineWidth = 0.48;
  for (let index = 0; index < 6; index++) {
    const along = rr(-halfLength * 0.8, halfLength * 0.8);
    const elevation = rr(height * 0.18, height * 0.84);
    let point = bdFortPoint(axis, normal, along, across + 0.42 * out, elevation);
    g.beginPath(); g.moveTo(point.x, point.y);
    for (let branch = 1; branch <= 4; branch++) {
      point = bdFortPoint(axis, normal,
        along + rr(-1.6, 1.6) * branch, across + 0.42 * out,
        elevation - branch * rr(1.0, 2.0));
      g.lineTo(point.x, point.y);
    }
    g.stroke();
  }

  for (let index = 0; index < 6; index++) {
    const along = rr(-halfLength * 0.78, halfLength * 0.78);
    const a = bdFortPoint(axis, normal, along, across + 0.38 * out, baseElevation + height * 0.95);
    const b = bdFortPoint(axis, normal, along + rr(-1.2, 1.2), across + 0.38 * out,
      baseElevation + rr(1.8, height * 0.48));
    g.strokeStyle = bdRgba('#1E221E', rr(0.20, 0.36));
    g.lineWidth = rr(0.7, 1.4);
    g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
  }

  // Mineral bloom / lime wash patches break uniform grey.
  for (let index = 0; index < 5; index++) {
    const along = rr(-halfLength * 0.7, halfLength * 0.7);
    const elevation = rr(height * 0.35, height * 0.8);
    const point = bdFortPoint(axis, normal, along, across + 0.36 * out, elevation);
    g.fillStyle = bdRgba('#B8B9B0', rr(0.08, 0.18));
    g.beginPath();
    g.ellipse(point.x, point.y, rr(1.5, 3.8), rr(0.7, 1.6), rr(0, 1), 0, BD_TAU);
    g.fill();
  }

  const footA = bdFortPoint(axis, normal, -halfLength, across + 0.43 * out, baseElevation + 0.5);
  const footB = bdFortPoint(axis, normal, halfLength, across + 0.43 * out, baseElevation + 0.5);
  g.strokeStyle = bdRgba('#262824', 0.58);
  g.lineWidth = 1.05;
  g.beginPath(); g.moveTo(footA.x, footA.y); g.lineTo(footB.x, footB.y); g.stroke();
  const lipA = bdFortPoint(axis, normal, -halfLength, across + 0.43 * out, baseElevation + height - 0.45);
  const lipB = bdFortPoint(axis, normal, halfLength, across + 0.43 * out, baseElevation + height - 0.45);
  g.strokeStyle = bdRgba('#C2C3B9', 0.28);
  g.lineWidth = 0.55;
  g.beginPath(); g.moveTo(lipA.x, lipA.y); g.lineTo(lipB.x, lipB.y); g.stroke();
  g.restore();
}

function bdFortTexturedStoneTop(
  g, axis, normal, halfLength, halfThickness, elevation, seed,
) {
  const image = getProductionArt(bdFortificationMaterialKey)
    || getProductionArt('fortificationMasonry');
  const imgW = image?.naturalWidth || image?.width || 0;
  const imgH = image?.naturalHeight || image?.height || 0;
  if (!image || imgW < 8 || imgH < 8 || halfLength <= 0.5 || halfThickness <= 0.5) return;
  const left = -halfLength;
  const right = halfLength;
  const back = -halfThickness;
  const front = halfThickness;
  const topLeft = bdFortPoint(axis, normal, left, back, elevation);
  const topRight = bdFortPoint(axis, normal, right, back, elevation);
  const bottomRight = bdFortPoint(axis, normal, right, front, elevation);
  const bottomLeft = bdFortPoint(axis, normal, left, front, elevation);
  const sourceWidth = imgW;
  const sourceHeight = Math.min(imgH, Math.max(64, imgH * 0.42));
  const sourceY = Math.min(
    Math.max(0, imgH - sourceHeight),
    (Math.abs(seed | 0) % 2) * Math.max(0, imgH - sourceHeight),
  );

  g.save();
  g.beginPath();
  g.moveTo(topLeft.x, topLeft.y);
  g.lineTo(topRight.x, topRight.y);
  g.lineTo(bottomRight.x, bottomRight.y);
  g.lineTo(bottomLeft.x, bottomLeft.y);
  g.closePath();
  g.clip();
  g.transform(
    (topRight.x - topLeft.x) / sourceWidth,
    (topRight.y - topLeft.y) / sourceWidth,
    (bottomLeft.x - topLeft.x) / sourceHeight,
    (bottomLeft.y - topLeft.y) / sourceHeight,
    topLeft.x,
    topLeft.y,
  );
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 0.90;
  try {
    g.drawImage(image, 0, sourceY, sourceWidth, sourceHeight,
      0, 0, sourceWidth, sourceHeight);
  } catch (_) { /* keep procedural crown fill */ }
  g.restore();
}

function bdFortTexturedTopSurface(
  g, axis, normal, along, across, halfLength, halfThickness,
  elevation, sourceYFraction, sourceHeightFraction,
) {
  const image = getProductionArt('fortificationWalkway');
  const imgW = image?.naturalWidth || image?.width || 0;
  const imgH = image?.naturalHeight || image?.height || 0;
  if (!image || imgW < 8 || imgH < 8 || halfLength <= 0.5 || halfThickness <= 0.35) return;
  const topLeft = bdFortPoint(axis, normal,
    along - halfLength, across - halfThickness, elevation);
  const topRight = bdFortPoint(axis, normal,
    along + halfLength, across - halfThickness, elevation);
  const bottomRight = bdFortPoint(axis, normal,
    along + halfLength, across + halfThickness, elevation);
  const bottomLeft = bdFortPoint(axis, normal,
    along - halfLength, across + halfThickness, elevation);
  const sourceWidth = imgW;
  const sourceHeight = Math.max(8, Math.min(imgH, imgH * sourceHeightFraction));
  const sourceY = Math.min(
    Math.max(0, imgH - sourceHeight),
    Math.max(0, imgH * sourceYFraction),
  );

  g.save();
  g.beginPath();
  g.moveTo(topLeft.x, topLeft.y);
  g.lineTo(topRight.x, topRight.y);
  g.lineTo(bottomRight.x, bottomRight.y);
  g.lineTo(bottomLeft.x, bottomLeft.y);
  g.closePath();
  g.clip();
  g.transform(
    (topRight.x - topLeft.x) / sourceWidth,
    (topRight.y - topLeft.y) / sourceWidth,
    (bottomLeft.x - topLeft.x) / sourceHeight,
    (bottomLeft.y - topLeft.y) / sourceHeight,
    topLeft.x,
    topLeft.y,
  );
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 0.96;
  try {
    g.drawImage(image, 0, sourceY, sourceWidth, sourceHeight,
      0, 0, sourceWidth, sourceHeight);
  } catch (_) { /* keep procedural walk fill */ }
  g.restore();
}

// Camera-facing parapet polygons are recorded in the baked canvas's pixel space.
// A defender can then be occluded by the exact stones at their feet, including
// the changing outline across an embrasure or around a bend.
const bdCrownMasks = new WeakMap();
const bdGateTowerMasks = new WeakMap();

function bdRegisterGateTowerCover(g, foot, radius, outline) {
  if (typeof Path2D !== 'function' || !g.getTransform || outline.length < 3) return;
  const local = new Path2D(), mask = new Path2D();
  bdCrownTrace(local, outline);
  const transform = g.getTransform();
  mask.addPath(local, transform);
  const covers = bdGateTowerMasks.get(g.canvas) || [];
  covers.push({ mask, x: transform.a * foot.x + transform.c * foot.y + transform.e,
    y: transform.b * foot.x + transform.d * foot.y + transform.f,
    radius: radius * Math.hypot(transform.a, transform.b) });
  bdGateTowerMasks.set(g.canvas, covers);
}

const bdCrownStone = {
  english: { shaded: '#806b54', lit: '#bea480', top: '#cbb593', coping: '#d6c2a0', bed: '#93806a' },
  ottoman: { shaded: '#675d4f', lit: '#a59982', top: '#b9ac91', coping: '#c3b79f', bed: '#726a59' },
};

function bdCrownPalette() {
  return bdFortificationMaterialKey === 'ottomanFortificationMasonry'
    ? bdCrownStone.ottoman : bdCrownStone.english;
}

function bdCrownTrace(path, points) {
  path.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) path.lineTo(points[i].x, points[i].y);
  path.closePath();
}

function bdCrownMaskPlane(g, points) {
  if (typeof Path2D !== 'function' || !g.getTransform) return;
  let mask = bdCrownMasks.get(g.canvas);
  if (!mask) { mask = new Path2D(); bdCrownMasks.set(g.canvas, mask); }
  const path = new Path2D();
  // Give every face the same winding. Overlapping faces then form a union.
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    area += a.x * b.y - a.y * b.x;
  }
  bdCrownTrace(path, area < 0 ? points.slice().reverse() : points);
  mask.addPath(path, g.getTransform());
}

function bdCrownPlane(g, points, color, grain, seed) {
  g.fillStyle = color;
  g.beginPath(); bdCrownTrace(g, points); g.fill();
  const image = grain && getProductionArt(bdFortificationMaterialKey);
  if (!image) return;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
    y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
  }
  if (x1 - x0 < 0.35 || y1 - y0 < 0.35) return;
  // A small crop of the actual stone scan supplies mineral grain at this
  // scale. The silhouette, sill and joints are independently authored geometry.
  const w = image.naturalWidth || image.width, h = image.naturalHeight || image.height;
  const size = Math.min(w, h) * 0.085;
  const sx = ((Math.imul(seed | 0, 97) >>> 0) % 557) / 557 * (w - size);
  const sy = ((Math.imul(seed | 0, 113) >>> 0) % 577) / 577 * (h - size);
  g.save(); g.clip(); g.globalAlpha *= grain;
  g.drawImage(image, sx, sy, size, size, x0, y0, x1 - x0, y1 - y0);
  g.restore();
}

function bdCrownLine(g, a, b, colour, width) {
  g.strokeStyle = colour; g.lineWidth = width;
  g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
}

// Map the scan in the masonry plane. A long breastwork must show a full run
// of blocks; stretching a single patch of grain over its length flattens it.
function bdCrownFaceMaterial(g, face, length, rise, seed, opacity) {
  const image = getProductionArt(bdFortificationMaterialKey);
  if (!image || opacity < 0.04 || rise < 0.6) return;
  const w = image.naturalWidth || image.width, h = image.naturalHeight || image.height;
  const [bottomLeft, , topRight, topLeft] = face;
  const dw = length * w / BD_CURTAIN_STONE_TILE, dh = Math.min(h, rise * w / BD_CURTAIN_STONE_TILE);
  const sx = (Math.imul(seed | 0, 29) >>> 0) % w;
  const sy = ((Math.imul(seed | 0, 41) >>> 0) % 8 + 0.15) / 9 * (h - dh);
  g.save();
  g.beginPath(); bdCrownTrace(g, face); g.clip();
  g.transform((topRight.x - topLeft.x) / dw, (topRight.y - topLeft.y) / dw,
    (bottomLeft.x - topLeft.x) / dh, (bottomLeft.y - topLeft.y) / dh, topLeft.x, topLeft.y);
  g.globalAlpha *= opacity;
  // Rounded caps and angled shots can span part of a second tile.
  for (let offset = 0; offset < dw - 0.001;) {
    const sourceX = offset === 0 ? sx : 0;
    const strip = Math.min(w - sourceX, dw - offset);
    g.drawImage(image, sourceX, sy, strip, dh, offset, 0, strip, dh);
    offset += strip;
  }
  g.restore();
}

function bdCrownPrism(g, axis, normal, base, lid, z0, z1, palette, options) {
  const toScreen = ([x, y], z) => bdFortPoint(axis, normal, x, y, z);
  const bottom = base.map(v => toScreen(v, z0)), top = lid.map(v => toScreen(v, z1));
  for (let i = 0; i < base.length; i++) {
    const j = (i + 1) % base.length;
    const edgeX = bottom[j].x - bottom[i].x, edgeY = bottom[j].y - bottom[i].y;
    const length = Math.hypot(edgeX, edgeY);
    if (edgeX >= -0.001 || length < 0.02) continue;
    const face = [bottom[i], bottom[j], top[j], top[i]];
    // The same upper-left light falls on the exterior, battery cheeks and
    // terminal returns. The return planes stay darker than their coping tops.
    const tone = bdMix(palette.shaded, palette.lit, 0.51 - 0.34 * edgeY / length);
    bdCrownPlane(g, face, tone, 0, options.seed + i);
    bdCrownFaceMaterial(g, face, length, z1 - z0, options.seed + i,
      Math.min(0.87, options.grain * (options.joints ? 1.10 : 1.28)));
    // A shadow under each overhanging cap and a shaded return separate the
    // stone planes at playing distance without a bright perimeter stroke.
    if (z1 - z0 > 2.2) {
      bdCrownLine(g, top[i], top[j], 'rgba(40,40,34,.48)', 0.8);
      bdCrownLine(g, bottom[i], bottom[j], 'rgba(47,45,38,.40)', 0.57);
    }
    if (edgeY / length > 0.64) {
      bdCrownPlane(g, face, 'rgba(35,36,31,.21)', 0, 0);
    }
    if (options.joints) {
      bdCrownLine(g, top[i], top[j], 'rgba(54,43,35,.60)', 1.2);
    }
    if (options.cover) bdCrownMaskPlane(g, face);
    if (options.joints && length > 5.2) {
      const at = (t, z) => ({
        x: bottom[i].x + t * edgeX + z * ((1 - t) * (top[i].x - bottom[i].x) + t * (top[j].x - bottom[j].x)),
        y: bottom[i].y + t * edgeY + z * ((1 - t) * (top[i].y - bottom[i].y) + t * (top[j].y - bottom[j].y)),
      });
      bdCrownLine(g, at(0, 0.46), at(1, 0.46), 'rgba(49,48,40,.50)', 0.47);
      bdCrownLine(g, at(0.58, 0.47), at(0.56, 1), 'rgba(49,48,40,.40)', 0.42);
      bdCrownLine(g, at(0.26, 0), at(0.28, 0.46), 'rgba(54,54,44,.28)', 0.39);
    }
  }
  bdCrownPlane(g, top, options.top, options.grain * 0.72, options.seed);
  if (options.cover) bdCrownMaskPlane(g, top);
}

function bdCrownRect(left, right, back, front) {
  return [[left, back], [right, back], [right, front], [left, front]];
}

// Cross-section of a gun embrasure. The splay widens the opening on the
// settlement side. The broad merlon shoulders are undercut by a drip course.
function bdFortCrenels(g, axis, normal, centers, edge, thickness, sill, palette, cover, seed) {
  const outer = edge * (thickness - 0.35), inner = edge * (Math.min(WALL_WALK_HALF_WIDTH, thickness - 3.0));
  const outline = (x, inset, spread) => {
    const a = 7.20 + spread, b = 4.65 + spread;
    const o = outer - edge * inset, n = inner + edge * inset;
    const points = [[x - a + 0.62, o], [x + a - 0.62, o], [x + a, o - edge * 0.7],
      [x + b, n], [x - b, n], [x - a, o - edge * 0.7]];
    return edge > 0 ? points.reverse() : points;
  };
  for (const center of centers) {
    const at = seed + Math.round(center * 11);
    const base = outline(center, 0, 0), shoulder = outline(center, 0.22, -0.25);
    bdCrownPrism(g, axis, normal, base, shoulder, sill - 0.15, sill + 17.05, palette,
      { top: palette.top, grain: 0.69, seed: at, joints: true, cover });
    const overhang = outline(center, -0.28, 0.25), bevel = outline(center, 0.12, -0.30);
    bdCrownPrism(g, axis, normal, overhang, bevel, sill + 17.0, sill + 19.2, palette,
      { top: palette.coping, grain: 0.5, seed: at + 23, cover });
  }
}

// Trim the inner kerb to the intersection of adjoining walks. At a three-
// way junction a spur can open either or both sides of its receiving curtain.
export function getCurtainParapetRuns(edge, extent, thickness, topology, centerOffset = 0) {
  let left = -extent, right = extent;
  for (let end = 0; end < 2; end++) {
    const turns = topology?.turnsByEnd?.[end] || [];
    const sign = end ? 1 : -1;
    for (const turn of turns) {
      if (Math.sign(turn) !== edge || Math.abs(turn) < 0.02) continue;
      const cut = Math.min(extent, thickness * Math.tan(Math.min(2.4, Math.abs(turn)) / 2));
      if (sign > 0) right = Math.min(right, extent - cut);
      else left = Math.max(left, -extent + cut);
    }
  }
  let runs = right - left > 0.12 ? [[left, right]] : [];
  for (const gap of topology?.stairOpenings || []) {
    if (gap.side !== edge) continue;
    const a = gap.along - centerOffset - gap.halfWidth, b = a + 2 * gap.halfWidth;
    runs = runs.flatMap(([l, r]) => [[l, Math.min(r, a)], [Math.max(l, b), r]])
      .filter(([l, r]) => r - l > 0.12);
  }
  return runs;
}

// World-registered paving follows the geometry of the fighting platform.
// Course spacing stays constant through a short filler or a narrow gate tread.
function bdFortPavedWalk(g, axis, normal, left, right, thickness, deck, uv, interior) {
  const halfWalk = Math.min(WALL_WALK_HALF_WIDTH, thickness - 2.25);
  g.save();
  g.transform(axis.x, axis.y, normal.x, normal.y, 0, -deck);
  g.fillStyle = '#77766b'; g.fillRect(left, -thickness, right - left, 2 * thickness);
  g.beginPath(); g.rect(left, -thickness, right - left, 2 * thickness); g.clip();
  const material = getProductionArt('fortificationWalkway');
  const tile = 176, start = left - (((uv % tile) + tile) % tile);
  if (material && (material.naturalWidth || material.width)) {
    for (let x = start; x < right; x += tile) {
      g.drawImage(material, x, -tile * 0.25, tile, tile * 0.52);
    }
  } else {
    const row = 9, stride = 15;
    for (let v = -thickness, i = 0; v < thickness; v += row, i++) {
      const offset = ((uv + i * stride * 0.5) % stride + stride) % stride;
      for (let x = left - offset; x < right; x += stride) {
        g.fillStyle = bdMix('#817f70', '#bab6a4', (i % 3 + 1) * 0.16);
        g.fillRect(x + 0.32, v + 0.3, stride - 0.54, row - 0.55);
      }
    }
  }
  if (bdCrownPalette() === bdCrownStone.english) {
    g.fillStyle = 'rgba(209,172,124,.29)';
    g.fillRect(left, -thickness, right - left, 2 * thickness);
  }
  // Pale wheel-worn middle stones and wet dark edges distinguish the tread
  // from the vertical fieldstone. Keep the exact soldier lanes clear.
  const wash = g.createLinearGradient(0, -halfWalk, 0, halfWalk);
  wash.addColorStop(0, 'rgba(53,50,40,.26)');
  wash.addColorStop(0.23, 'rgba(205,192,166,.11)');
  wash.addColorStop(0.5, 'rgba(235,219,188,.38)');
  wash.addColorStop(0.77, 'rgba(205,192,166,.11)');
  wash.addColorStop(1, 'rgba(62,57,46,.27)');
  g.fillStyle = wash; g.fillRect(left, -halfWalk, right - left, 2 * halfWalk);
  const gutter = -interior * (halfWalk + 0.5);
  g.fillStyle = '#625e51'; g.fillRect(left, gutter - 0.52, right - left, 1.04);
  g.fillStyle = '#b1a990'; g.fillRect(left, gutter - interior * 0.92, right - left, 0.32);
  g.restore();
}

// A covered lookout occupies only the gate's outer parapet. Its open arcade
// leaves daylight between the piers; each solid registers its own defender mask.
function bdGateWatchGallery(g, axis, normal, edge, depth, sill, palette, cover, seed, open) {
  const roof = GATE_GALLERY;
  const center = edge * (depth + roof.outset);
  const point = (x, y, z) => bdFortPoint(axis, normal, x, center + y, sill + z);
  const course = (x, span, thickness, base, top, colour) => {
    const rect = bdCrownRect(x - span, x + span, center - thickness, center + thickness);
    bdCrownPrism(g, axis, normal, rect, rect, sill + base, sill + top, palette,
      { top: colour, grain: 0.46, seed: seed + Math.round(x + top), cover });
  };
  course(0, 28.5, 7.5, -1.6, 0.4, palette.top);
  course(0, 29, 7.8, 0.4, 2, palette.coping);
  const piers = [-24, -12, 0, 12, 24];
  if (axis.y < 0) piers.reverse();
  for (const x of piers) {
    course(x, 2.3, 3.4, 2, 3.5, palette.coping);
    course(x, 1.6, 2.8, 3.5, 10, palette.top);
    course(x, 2.45, 3.4, 10, 12, palette.coping);
  }
  course(0, 27, 3.8, 12, 14.6, palette.coping);

  // Dress the lookout with the slate and embroidered standard of the village
  // center. Both details are sampled from its already-loaded 899 x 970 art.
  const town = getProductionArt('hogwartsTownCenter');
  const facing = normal.y >= 0 ? 1 : -1;
  if (town && palette === bdCrownStone.english && Math.abs(normal.y) > 0.12) {
    const bracket = point(0, facing * 4.1, 13.5);
    const banner = [[-5,0],[5,0],[4.7,18],[2.4,15.4],[0,19.5],[-2.3,15.4],[-4.7,18]];
    g.save();
    g.transform(axis.x, axis.y, 0, 1, bracket.x, bracket.y);
    g.beginPath();
    for (const [i, [x, y]] of banner.entries()) {
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.closePath(); g.clip();
    g.drawImage(town, 365, 577, 60, 132, -5, 0, 10, 19.5);
    g.restore();
    if (cover) bdCrownMaskPlane(g, banner.map(([x,y]) => ({
      x: bracket.x + x * axis.x, y: bracket.y + x * axis.y + y,
    })));
  }

  if (facing !== edge) bdGateWinchLanding(g, axis, normal, edge, depth, sill - 6.3, palette, open);
  const eaves = bdCrownRect(-roof.halfLength, roof.halfLength, -roof.halfDepth, roof.halfDepth);
  const planes = eaves.map(([x, y], i) => {
    const [nextX, nextY] = eaves[(i + 1) % eaves.length];
    return {
      a: point(x, y, roof.eave), b: point(nextX, nextY, roof.eave),
      c: point(Math.sign(nextX) * roof.ridgeHalfLength, 0, roof.ridge),
      d: point(Math.sign(x) * roof.ridgeHalfLength, 0, roof.ridge),
      light: (x + nextX) * axis.x / (2 * roof.halfLength)
        + (y + nextY) * normal.x / (2 * roof.halfDepth),
    };
  }).sort((left, right) => left.a.y + left.b.y - right.a.y - right.b.y);
  for (const { a, b, c, d, light } of planes) {
    const dx = b.x - a.x, dy = b.y - a.y;
    if (dx * (d.y - a.y) - dy * (d.x - a.x) <= 0) continue;
    const face = [a, b, c, d];
    bdCrownPlane(g, face, bdMix('#313a45', '#667078', 0.52 - light * 0.28), 0, seed);
    if (town) {
      g.save(); g.beginPath(); bdCrownTrace(g, face); g.clip();
      const riseX = (c.x + d.x - a.x - b.x) * 0.5;
      const riseY = (c.y + d.y - a.y - b.y) * 0.5;
      g.transform(dx, dy, -riseX, -riseY, a.x + riseX, a.y + riseY);
      g.globalAlpha *= 0.82;
      // Four bays of shingles on a long face, one on each hip.
      const repeats = Math.abs(dx * axis.x + dy * axis.y) > 30 ? 4 : 1;
      for (let tile = 0; tile < repeats; tile++) {
        g.drawImage(town, 640, 501, 74, 42, tile / repeats, 0, 1 / repeats, 1);
      }
      g.restore();
    }
    bdCrownLine(g, a, d, '#868273', 0.62);
    if (cover) bdCrownMaskPlane(g, face);
  }
  bdCrownLine(g, point(-roof.ridgeHalfLength, 0, roof.ridge),
    point(roof.ridgeHalfLength, 0, roof.ridge), '#a79472', 0.9);
}

// The hoist is fixed to the village-facing side of the outer gallery.
function bdGateWinchLanding(g, axis, normal, edge, depth, deck, palette, open) {
  const across = edge * (depth + 0.2);
  const pt = (x, d, z) => bdFortPoint(axis, normal, x, across + edge * d, deck + z);
  // A timber hoarding carries the spindle. The troop lane passes just
  // behind its projecting plank nosings, clear through both gate sockets.
  for (let i = 0; i < 3; i++) {
    const d = -7.4 + i * 2.9;
    const top = [pt(-31, d, .7), pt(31, d, .7), pt(31, d + 2.85, .7), pt(-31, d + 2.85, .7)];
    bdCrownPlane(g, top, ['#a08360', '#917554', '#a18968'][i], 0, i);
    bdCrownLine(g, top[0], top[1], '#715a40', .55);
  }
  const art = getProductionArt('gatehouseWatchtower');
  // Dressed posterns on the inside flanks of the two towers. Project the
  // pointed arch onto each stone face so it foreshortens with the gallery.
  for (const sign of [-1, 1]) {
    const x = sign * 30;
    const p = pt(x, .8, .8);
    g.save(); g.transform(axis.x, axis.y, 0, 1, p.x, p.y);
    g.beginPath(); g.moveTo(-7.4, 0); g.lineTo(-7.4, -21.8);
    g.quadraticCurveTo(-6.8, -28, 0, -32); g.quadraticCurveTo(6.8, -28, 7.4, -21.8);
    g.lineTo(7.4, 0); g.closePath(); g.fillStyle = palette.shaded; g.fill(); g.clip();
    if (art) g.drawImage(art, 145, 742, 151, 264, -7.8, -32.6, 15.6, 33);
    else { g.fillStyle = '#464135'; g.fillRect(-5.2, -25, 10.4, 25); }
    g.restore();
  }

  // Two hemp falls wind onto separate halves of a single oak windlass.
  // Angle zero is outboard. At PI the rope leaves the drum vertically
  // on the village side and drops straight through its slot in the floor.
  g.save();
  const radius = 3.9, axleHeight = 9.7;
  const ropeRadius = radius + .55;
  const barrel = (x, angle, r = radius) =>
    pt(x, -2 + r * Math.cos(angle), axleHeight + r * Math.sin(angle));
  const axle = x => pt(x, -2, axleHeight);
  const travel = gateGrilleBottom(open) - gateGrilleBottom(0);
  const turning = travel / ropeRadius;
  const groundDepth = normal.y * edge;
  const facesViewer = angle => Math.cos(angle) * groundDepth + Math.sin(angle) > 0;
  const wood = ['#7f5c3a', '#96704a', '#886440', '#755436'];
  const stroke = (a, b, color, width) => bdCrownLine(g, a, b, color, width);
  function cheek(sign) {
    const x = sign * 12;
    stroke(pt(x, -5.8, 1.3), pt(x, 1.4, 1.3), '#65503a', 3.3);
    for (const d of [-5.3, 1]) {
      stroke(pt(x, d, 1.7), axle(x), '#654a32', 2.8);
      stroke(pt(x - .25, d, 1.9), pt(x - .25, -2, 9.4), '#a1845c', .65);
    }
    stroke(axle(x - .9), axle(x + .9), '#51483b', 3.8);
  }
  const near = axis.y >= 0 ? 1 : -1;
  function handspikes() {
    for (const offset of [0, Math.PI / 2]) {
      // The crossed timber levers rotate with the barrel.
      const a = turning + offset, x = 15;
      stroke(barrel(x, a, 6.7), barrel(x, a + Math.PI, 6.7), '#604630', 1.85);
      stroke(barrel(x, a, 6.4), barrel(x, a + Math.PI, 6.4), '#af8960', .7);
    }
  }
  const turns = 3.1 + turning / BD_TAU;
  const falls = [-1, 1].map(sign => {
    const x = sign * (2.3 + turns * 1.52);
    // The rope travels across a fixed slot as another turn spools on.
    const slot = sign * 8.25;
    const hole = [pt(slot - 2.5, -7.3, .77), pt(slot + 2.5, -7.3, .77),
      pt(slot + 2.5, -4.6, .77), pt(slot - 2.5, -4.6, .77)];
    bdCrownPlane(g, hole, '#493c30', 0, 0);
    return { sign, x };
  });
  cheek(-near);
  if (near < 0) handspikes();
  stroke(axle(-14), axle(15), '#59473a', 2.4);
  const segments = 16;
  for (let i = 0; i < segments; i++) {
    const a = i * BD_TAU / segments + turning, b = a + BD_TAU / segments;
    if (!facesViewer((a + b) / 2)) continue;
    bdCrownPlane(g, [barrel(-10, a), barrel(10, a), barrel(10, b), barrel(-10, b)],
      wood[i % wood.length], 0, i);
  }
  const cap = Array.from({ length: segments }, (_, i) => barrel(near * 10, i * BD_TAU / segments));
  bdCrownPlane(g, cap, '#806347', 0, 0);
  // Draw only the visible arc of each helical turn. The dark bed and
  // sunlit crown give the laid rope a round silhouette even at play zoom.
  for (const { sign, x } of falls) {
    const sample = t => barrel(x - sign * t * 1.52, Math.PI + t * BD_TAU, ropeRadius);
    for (const [colour, width] of [['#74583b', 1.87], ['#c09b66', 1.39], ['#dfbf86', .49]]) {
      g.strokeStyle = colour; g.lineWidth = width; g.lineJoin = 'round'; g.lineCap = 'round';
      g.beginPath();
      let connected = false;
      const n = Math.ceil(turns * 16);
      for (let i = 0; i < n; i++) {
        const t = i / 16, end = Math.min(turns, (i + 1) / 16);
        if (!facesViewer(Math.PI + (t + end) * Math.PI)) { connected = false; continue; }
        const p = sample(t), q = sample(end);
        if (!connected) g.moveTo(p.x, p.y);
        g.lineTo(q.x, q.y); connected = true;
      }
      g.stroke();
    }
    // Short diagonal ridges follow the tangent of the winding. Keep them
    // broad on the lit shoulder and let them disappear under the drum.
    for (let t = 0; t < turns; t += .085) {
      const angle = Math.PI + t * BD_TAU;
      if (!facesViewer(angle)) continue;
      const a = sample(t), b = sample(t + .012);
      const dx = b.x - a.x, dy = b.y - a.y;
      const length = Math.hypot(dx, dy);
      if (length < .1) continue;
      const nx = -dy / length * .46, ny = dx / length * .46;
      stroke({ x: a.x - nx, y: a.y - ny }, { x: b.x + nx, y: b.y + ny },
        Math.sin(angle) > .35 ? '#f1d9a7' : '#98764d', .38);
    }
    const d = -2 - ropeRadius;
    const start = sample(0), end = pt(x, d, .9);
    stroke(start, end, '#74583b', 1.72);
    stroke(start, end, '#c5a16b', 1.19);
    // The slant of the strands travels with the rope as the grille rises.
    for (let z = 1.35 + (travel % 1.8); z < axleHeight - .65; z += 1.8) {
      stroke(pt(x - .36, d, z), pt(x + .36, d, z + .61), '#e1c392', .39);
    }
  }
  cheek(near);
  if (near > 0) handspikes();
  g.restore();
}

function bdFortWallCrown(g, axis, normal, halfLength, halfThickness, elevation, completion,
  side, seed, interiorSide = 1, worldUvAlong = 0, options = null) {
  const built = bdClamp(completion, 0, 1);
  if (built <= 0) return;
  const extent = Math.max(1.5, halfLength * built), deck = elevation + 1.1;
  const facing = normal.y >= 0 ? 1 : -1;
  const palette = bdCrownPalette();
  const grain = options?.lite ? 0 : 0.6;
  const nominal = options?.nominalHalfLength ?? halfLength;
  const centerOffset = options?.crownCenter ?? 0;
  const toScreen = (x, y, z) => bdFortPoint(axis, normal, x, y, z);
  const capWidth = 11;
  const foot = options?.exposedEnds || [false, false];
  const leftEdge = -extent, rightEdge = extent;

  function merlonCenters(l, r) {
    const count = Math.max(1, Math.round(nominal * 2 / 22)), stride = nominal * 2 / count;
    const centers = [];
    for (let n = 0; n < count; n++) {
      const x = -nominal + stride * (n + 0.5) - centerOffset;
      if (x - 7.55 >= l && x + 7.55 <= r) centers.push(x);
    }
    return centers;
  }

  // Cast the actual embrasure rhythm onto the tread, including the low strip
  // at its foot. Elevation is screen vertical; sunlight is fixed to the map.
  function castParapet(edge, l, r) {
    const outer = edge !== interiorSide;
    const inner = edge * (outer ? Math.min(WALL_WALK_HALF_WIDTH, halfThickness - 3) : halfThickness - 3.5);
    const view = camera.rotation || 0, c = Math.cos(view), sn = Math.sin(view);
    const sx = c * 0.352 - sn * 0.318, sy = sn * 0.352 + c * 0.318;
    const da = sx * axis.x + sy * axis.y, db = sx * normal.x + sy * normal.y;
    if (db * edge >= 0) return;
    g.save();
    g.transform(axis.x, axis.y, normal.x, normal.y, 0, -deck);
    g.beginPath(); g.rect(leftEdge, -halfThickness, rightEdge - leftEdge, halfThickness * 2); g.clip();
    function silhouette(left, right, height) {
      g.beginPath(); g.moveTo(left, inner); g.lineTo(right, inner);
      g.lineTo(right + da * height, inner + db * height);
      g.lineTo(left + da * height, inner + db * height); g.closePath(); g.fill();
    }
    g.fillStyle = 'rgba(34,39,45,.20)';
    silhouette(l, r, outer ? 6.3 : 3.1);
    if (outer && built >= 0.82) {
      g.fillStyle = 'rgba(38,43,47,.18)';
      for (const x of merlonCenters(l, r)) silhouette(x - 5.1, x + 5.1, 26);
    }
    g.restore();
  }

  function paintParapet(edge, leftEdge, rightEdge) {
    const outer = edge !== interiorSide;
    const acrossOut = edge * (halfThickness + 0.15);
    const acrossIn = edge * (outer ? Math.min(WALL_WALK_HALF_WIDTH, halfThickness - 3) : halfThickness - 3.5);
    const height = outer ? 6.3 : 3.1;
    const mask = !options?.lite && (edge === facing || Math.abs(normal.y) < 0.04);
    const back = Math.min(acrossOut, acrossIn), front = Math.max(acrossOut, acrossIn);
    const body = bdCrownRect(leftEdge, rightEdge, back, front);
    const shoulder = bdCrownRect(leftEdge, rightEdge, back + 0.22, front - 0.22);
    bdCrownPrism(g, axis, normal, body, shoulder, deck - 1.35, deck + height - 0.65,
      palette, { top: palette.top, grain, seed, cover: mask });
    const plate = bdCrownRect(leftEdge, rightEdge, back - 0.18, front + 0.18);
    bdCrownPrism(g, axis, normal, plate, shoulder, deck + height - 0.7, deck + height + 0.5,
      palette, { top: palette.coping, grain, seed: seed + 5, cover: mask });
    for (let joint = leftEdge + capWidth * 0.5; joint < rightEdge - 0.7; joint += capWidth) {
      bdCrownLine(g, toScreen(joint, back + 0.16, deck + height + 0.54),
        toScreen(joint + 0.2, front - 0.16, deck + height + 0.54), 'rgba(55,53,45,.47)', 0.52);
    }
    if (mask) {
      // Stone below the near sill hides the parts of a boot that project
      // below the walking surface. The floor behind it remains visible.
      bdCrownMaskPlane(g, [toScreen(leftEdge, acrossOut, 0), toScreen(rightEdge, acrossOut, 0),
        toScreen(rightEdge, acrossOut, deck), toScreen(leftEdge, acrossOut, deck)]);
    }
    if (!outer || built < 0.82) return;
    if (options?.gallery) {
      bdGateWatchGallery(g, axis, normal, edge, halfThickness, deck + height, palette, mask, seed, options.gateOpen ?? 0);
      return;
    }
    const centers = merlonCenters(leftEdge, rightEdge);
    if (axis.y < 0) centers.reverse();
    bdFortCrenels(g, axis, normal, centers, edge, halfThickness,
      deck + height + 0.5, palette, mask, seed);
  }

  function paintTerminal(which) {
    const pos = which * (extent - 1.1);
    const plan = bdCrownRect(pos - 1.15, pos + 1.15, -halfThickness + 1.9, halfThickness - 1.9);
    bdCrownPrism(g, axis, normal, plan, plan, deck - 0.3, deck + 2.65, palette,
      { top: palette.coping, grain, seed: seed + which * 3, cover: !options?.lite && which * axis.y > 0 });
  }

  const runs = edge => getCurtainParapetRuns(edge, extent, halfThickness, options?.topology, centerOffset);
  bdFortPavedWalk(g, axis, normal, leftEdge, rightEdge, halfThickness, deck,
    worldUvAlong + centerOffset + nominal - extent, interiorSide);
  for (const edge of [-1, 1]) for (const [l, r] of runs(edge)) castParapet(edge, l, r);
  for (const [l, r] of runs(-facing)) paintParapet(-facing, l, r);
  if (foot[axis.y >= 0 ? 0 : 1]) paintTerminal(axis.y >= 0 ? -1 : 1);
  if (foot[axis.y >= 0 ? 1 : 0]) paintTerminal(axis.y >= 0 ? 1 : -1);
  for (const [l, r] of runs(facing)) paintParapet(facing, l, r);
}

export function getFortificationConstructionStage(progress) {
  const p = bdClamp(progress == null ? 0 : progress, 0, 1);
  return {
    length: bdClamp((p - 0.015) / 0.19, 0, 1),
    height: bdClamp((p - 0.10) / 0.72, 0, 1),
    scaffold: bdClamp((p - 0.07) / 0.30, 0, 1),
    crown: bdClamp((p - 0.82) / 0.18, 0, 1),
  };
}

function bdFortArrowSlit(g, axis, normal, along, across, elevation, height, outSign = 1) {
  const out = outSign === -1 ? -1 : 1;
  const top = bdFortPoint(axis, normal, along, across + 0.25 * out, elevation + height * 0.5);
  const bottom = bdFortPoint(axis, normal, along, across + 0.25 * out, elevation - height * 0.5);
  g.strokeStyle = bdShadow(0.88);
  g.lineWidth = 2.25;
  g.beginPath(); g.moveTo(top.x, top.y); g.lineTo(bottom.x, bottom.y); g.stroke();
  g.strokeStyle = bdRgba('#EEE5CF', 0.42);
  g.lineWidth = 0.48;
  g.beginPath(); g.moveTo(top.x - 0.6, top.y); g.lineTo(bottom.x - 0.6, bottom.y); g.stroke();
  const sillLeft = bdFortPoint(axis, normal, along - 2.2, across + 0.34 * out,
    elevation - height * 0.5 - 0.7);
  const sillRight = bdFortPoint(axis, normal, along + 2.2, across + 0.34 * out,
    elevation - height * 0.5 - 0.7);
  g.strokeStyle = bdRgba('#3A3935', 0.66);
  g.lineWidth = 1.15;
  g.beginPath(); g.moveTo(sillLeft.x, sillLeft.y); g.lineTo(sillRight.x, sillRight.y); g.stroke();
  g.strokeStyle = bdRgba('#E9D7B9', 0.60);
  g.lineWidth = 0.55;
  g.beginPath(); g.moveTo(sillLeft.x, sillLeft.y - 0.9);
  g.lineTo(sillRight.x, sillRight.y - 0.9); g.stroke();
}

/**
 * Separate timber gate leaf. `openProgress` 0 = barred, 1 = fully open.
 * Leaves swing about their outer hinge so they can be re-skinned or driven by
 * a future skeletal animation without touching the stone gatehouse.
 */
function bdFortGateLeaf(g, axis, normal, sign, hingeAcross, open, inward) {
  const iron = bdRamp('#45443d');
  const { clear } = GATE_ARCH;
  const turn = open * Math.PI / 2;
  // Hinges stay at the jamb. Each board swings in depth around the same pin.
  const leaf = (u, z) => bdFortPoint(axis, normal, sign * (clear - Math.cos(turn) * u),
    hingeAcross + inward * Math.sin(turn) * u, z);
  const top = u => gateArchLip(clear - u) - 0.65;
  for (let plank = 0; plank < 6; plank++) {
    const a = plank * clear / 6, b = (plank + 1) * clear / 6;
    const timber = bdRamp(['#75543a', '#856247', '#74563e', '#806047'][plank % 4]);
    bdPoly(g, bdFortFlat([leaf(a, 0.5), leaf(b, 0.5), leaf(b, top(b)), leaf(a, top(a))]),
      timber, { litW: 0.56, edge: true, edgeW: 0.25, lineW: 0.36 });
    const lower = leaf(a + 0.45, 1.1), upper = leaf(a + 0.45, top(a) - 1.1);
    bdCrownLine(g, lower, upper, 'rgba(234,189,125,.30)', 0.36);
  }
  const braceFoot = leaf(1.1, 5.25), braceHead = leaf(clear - 1, 21.35);
  bdBeam(g, bdRamp('#836347'), braceFoot.x, braceFoot.y, braceHead.x, braceHead.y, 1.65, { cap: 'butt' });
  for (const z of [5.4, 20.8]) {
    const a = leaf(0.3, z), b = leaf(clear - 1.1, z);
    bdBeam(g, iron, a.x, a.y, b.x, b.y, 1.05, { cap: 'butt' });
    for (const u of [1, 7, 13]) {
      const stud = leaf(u, z);
      g.fillStyle = '#ada18a';
      g.beginPath(); g.arc(stud.x, stud.y - 0.14, 0.36, 0, BD_TAU); g.fill();
    }
  }
  for (const z of [5.3, 18.6]) {
    const strap = [leaf(0.4, z - 0.73), leaf(clear * 0.70, z - 0.48),
      leaf(clear * 0.84, z), leaf(clear * 0.70, z + 0.52), leaf(0.4, z + 0.88)];
    bdPoly(g, bdFortFlat(strap), iron, { lineW: 0.35, litW: 0.25 });
  }
  const ring = leaf(clear - 2.7, 12.8);
  g.strokeStyle = '#393126'; g.lineWidth = 0.68;
  g.beginPath(); g.ellipse(ring.x, ring.y, 0.7, 1.1, 0, 0, BD_TAU); g.stroke();
}

// Round guard towers project beyond the exterior face, leaving the same open
// wall walk between the gate sockets. Their centres turn with the masonry.
// The circular artwork keeps a consistent sun direction at every camera angle.
function bdGateDrums(axis, normal, halfLength, depth, interiorSide) {
  return gatehouseDrums(halfLength, depth, interiorSide).map(drum => ({
    ...drum, ...bdFortPoint(axis, normal, drum.along, drum.across, 0),
  })).sort((a, b) => a.y - b.y);
}

// Silhouette of the cropped watchtower, from finial through the projecting
// window bay to the foot. Values are fractions of the rendered sprite.
const BD_GATE_DRUM_OUTLINE = [
  [0.056, 0.022], [0.106, 0.045], [0.189, 0.339], [0.294, 0.452],
  [0.311, 0.455], [0.327, 0.439], [0.346, 0.428], [0.367, 0.428],
  [0.476, 0.440], [0.498, 0.423], [0.530, 0.354], [0.570, 0.299],
  [0.594, 0.293], [0.709, 0.308], [0.725, 0.300], [0.749, 0.303],
  [0.855, 0.330], [0.938, 0.367], [0.947, 0.355], [0.974, 0.284],
  [0.992, 0.211],
];

function bdDrawGateDrum(g, drum, image, completion = 1) {
  const { width, height } = drum;
  const foot = drum.y + drum.footOffset;
  const top = foot - height;
  const left = drum.x - width / 2;
  // Keep the pointed wicket approximately the height of a pedestrian even
  // on a narrow refitted gate. Only the plain shaft above its arch compresses.
  const portalTop = Math.max(0.59, 1 - 42 / height);
  const heightFraction = t => {
    if (t <= 0.56) return t;
    if (t <= 0.72) return 0.56 + (t - 0.56) * (portalTop - 0.56) / 0.16;
    return portalTop + (t - 0.72) * (1 - portalTop) / 0.28;
  };
  g.save();
  if (completion < 1) {
    g.beginPath(); g.rect(left - 1, foot - height * completion, width + 2, height * completion + 1);
    g.clip();
  }
  if (image) {
    // Rebalance just the stone shaft around a human-height wicket. The
    // watch chamber, slate roof and the footing keep their original anchors.
    const w = image.naturalWidth || image.width, h = image.naturalHeight || image.height;
    for (const [a, b] of [[0, 0.56], [0.56, 0.72], [0.72, 1]]) {
      const start = heightFraction(a), end = heightFraction(b);
      g.drawImage(image, 0, h * a, w, h * (b - a), left, top + height * start, width, height * (end - start));
    }
  } else {
    // The roof and drum remain legible while a browser is still decoding art.
    const roofH = drum.roofHeight, eave = top + roofH;
    const stone = g.createLinearGradient(left, 0, left + width, 0);
    stone.addColorStop(0, '#7b7465'); stone.addColorStop(0.27, '#b1a693');
    stone.addColorStop(0.66, '#928978'); stone.addColorStop(1, '#58584f');
    g.fillStyle = stone;
    g.beginPath(); g.moveTo(left + width * 0.08, eave);
    g.lineTo(left + width * 0.92, eave); g.lineTo(left + width, foot - 2);
    g.quadraticCurveTo(drum.x, foot + 3, left, foot - 2); g.closePath(); g.fill();
    const slate = g.createLinearGradient(left, 0, left + width, 0);
    slate.addColorStop(0, '#39444b'); slate.addColorStop(0.36, '#697078'); slate.addColorStop(1, '#293038');
    g.fillStyle = slate;
    g.beginPath(); g.moveTo(drum.x, top); g.lineTo(left + width, eave);
    g.quadraticCurveTo(drum.x, eave + 5, left, eave); g.closePath(); g.fill();
    for (const y of [eave + 5, eave + 18, foot - 10]) {
      g.strokeStyle = '#6c665b'; g.lineWidth = 1.4;
      g.beginPath(); g.moveTo(left + 2, y); g.quadraticCurveTo(drum.x, y + 4, left + width - 2, y); g.stroke();
    }
    for (const z of [eave + 9, foot - 23]) {
      g.fillStyle = '#3e3b35'; g.fillRect(drum.x - 2, z, 2.6, 5.1);
    }
  }
  if (completion === 1) {
    const edge = sign => BD_GATE_DRUM_OUTLINE.map(([t, radius]) => ({
      x: drum.x + sign * radius * width,
      y: top + heightFraction(t) * height,
    }));
    bdRegisterGateTowerCover(g, drum, width / 2, [...edge(-1), ...edge(1).reverse()]);
  }
  g.restore();
}

function bdFortPortcullis(g, axis, normal, across, open) {
  const { clear, spring, rise } = GATE_ARCH;
  const bottom = gateGrilleBottom(open);
  const point = (x, z) => bdFortPoint(axis, normal, x, across, z);
  const iron = bdRamp('#444740');
  for (let x = -15; x <= 15; x += 3.75) {
    const z = gateArchLip(x);
    if (z <= bottom) continue;
    const a = point(x, bottom + Math.min(1.4, (z - bottom) * 0.35)), b = point(x, z);
    bdBeam(g, iron, a.x, a.y, b.x, b.y, 1.03, { cap: 'butt' });
    bdPoly(g, bdFortFlat([point(x - 0.52, bottom + 1.55), point(x, bottom),
      point(x + 0.52, bottom + 1.55)]), iron, { lineW: 0.2, shade: false });
  }
  for (let z = bottom + 4.2; z < spring + rise; z += 6.5) {
    const extent = clear * Math.sqrt(Math.max(0, 1 - (Math.max(0, z - spring) / rise) ** 2));
    const a = point(-extent, z), b = point(extent, z);
    bdBeam(g, iron, a.x, a.y, b.x, b.y, 0.84, { cap: 'butt' });
  }
}

function bdFortGatePassage(g, axis, normal, depth, facing, interiorSide, open, stone) {
  const { clear, spring, rise, ring } = GATE_ARCH;
  const vault = (angle, across) => bdFortPoint(axis, normal, clear * Math.cos(angle),
    across, spring + rise * Math.sin(angle));
  for (let index = 0; index < 16; index++) {
    const a = index * Math.PI / 16, b = (index + 1) * Math.PI / 16;
    const tint = bdRamp(bdMix('#504f47', '#807c6d', 0.26 + 0.38 * Math.sin(a)));
    bdPoly(g, bdFortFlat([vault(a, -facing * depth), vault(b, -facing * depth),
      vault(b, facing * depth), vault(a, facing * depth)]), tint,
    { litW: 0.28, edge: true, edgeW: 0.17, lineW: 0.28 });
  }
  // Through a deep gatehouse the soffit cuts off the far part of each leaf.
  // Clip the moving parts to the mouth, with both pairs permanently hinged at
  // their own jambs. Only the outside entrance has a portcullis.
  g.save();
  g.beginPath();
  const mouth = facing * (depth + 0.4);
  const foot = bdFortPoint(axis, normal, clear, mouth, -0.35);
  g.moveTo(foot.x, foot.y);
  for (let i = 0; i <= 24; i++) {
    const p = vault(i * Math.PI / 24, mouth);
    g.lineTo(p.x, p.y);
  }
  const last = bdFortPoint(axis, normal, -clear, mouth, -0.35);
  g.lineTo(last.x, last.y); g.closePath(); g.clip();
  for (const end of [-facing, facing]) {
    const exterior = end !== interiorSide;
    const track = end * (depth - 4.2);
    const hinge = end * (depth - (exterior ? 6.1 : 2.6));
    if (exterior) {
      for (const sign of [-1, 1]) {
        const jamb = (d, z) => bdFortPoint(axis, normal, sign * clear, track + end * d, z);
        const lip = (d, z) => bdFortPoint(axis, normal, sign * (clear - .8), track + end*d, z);
        bdCrownPlane(g, [jamb(-1,0), jamb(3.9,0), jamb(3.9,spring), jamb(-1,spring)],
          '#756954', .42, sign + 43);
        bdCrownLine(g, lip(0, .4), lip(0, spring), '#413e36', 1.65);
        bdCrownLine(g, lip(1, .4), lip(1, spring), '#ad9b7e', .72);
      }
      if (end !== facing) bdFortPortcullis(g, axis, normal, track, open);
    }
    for (const sign of [-1, 1]) bdFortGateLeaf(g, axis, normal, sign, hinge, open, -end);
    if (exterior && end === facing) bdFortPortcullis(g, axis, normal, track, open);
  }
  g.restore();
  // Spandrels meet the arched voussoirs and fill the space to the bridge.
  for (let index = 0; index < 12; index++) {
    const a = index * Math.PI / 12, b = (index + 1) * Math.PI / 12;
    const alongA = (clear + ring) * Math.cos(a), alongB = (clear + ring) * Math.cos(b);
    const front = facing * depth;
    bdPoly(g, bdFortFlat([
      bdFortPoint(axis, normal, alongA, front, spring + rise + ring + 0.45),
      bdFortPoint(axis, normal, alongB, front, spring + rise + ring + 0.45),
      bdFortPoint(axis, normal, alongB, front, spring + (rise + ring) * Math.sin(b)),
      bdFortPoint(axis, normal, alongA, front, spring + (rise + ring) * Math.sin(a)),
    ]), stone, { edge: false, shade: false, litW: 0.22, lineW: 0.3 });
  }
  bdFortArch(g, axis, normal, facing * depth, 0, facing);
}

function bdFortArch(g, axis, normal, front, seed, outSign = 1) {
  const out = outSign === -1 ? -1 : 1;
  const { clear: innerX, rise: innerY, spring, ring } = GATE_ARCH;
  const outerX = innerX + ring, outerY = innerY + ring;
  const stone = bdRamp(BMAT.LIMESTONE);
  const segments = 11;
  for (let index = 0; index < segments; index++) {
    const a0 = index / segments * Math.PI;
    const a1 = (index + 1) / segments * Math.PI;
    const key = index === (segments >> 1);
    const projection = key ? 1.1 : 0.38, crest = key ? 1.4 : 0;
    const points = [
      bdFortPoint(axis, normal, Math.cos(a0) * outerX, front + projection * out, spring + Math.sin(a0) * outerY + crest),
      bdFortPoint(axis, normal, Math.cos(a1) * outerX, front + projection * out, spring + Math.sin(a1) * outerY + crest),
      bdFortPoint(axis, normal, Math.cos(a1) * innerX, front + 0.45 * out, spring + Math.sin(a1) * innerY),
      bdFortPoint(axis, normal, Math.cos(a0) * innerX, front + 0.45 * out, spring + Math.sin(a0) * innerY),
    ];
    const tone = ['#aea48e', '#b7ab93', '#9f9989', '#b0a997'][index % 4];
    bdCrownPlane(g, points, key ? '#bab099' : tone, 0.44, seed + index * 31);
    bdCrownLine(g, points[2], points[3], 'rgba(62,59,49,.85)', 0.68);
    bdCrownLine(g, points[0], points[3], 'rgba(85,78,63,.70)', 0.48);
    bdCrownLine(g, points[1], points[2], 'rgba(222,211,180,.62)', 0.44);

  }
  // Recessed archivolt and springer imposts. The opening below the soffit is
  // transparent even where the limestone bands project toward the viewer.
  for (const [offset, tint, weight] of [[0.6, '#685d4e', 1.3], [1.5, '#b3a891', 1.15]]) {
    g.strokeStyle = tint;
    g.lineWidth = weight;
    g.beginPath();
    for (let i = 0; i <= 24; i++) {
      const a = i * Math.PI / 24;
      const p = bdFortPoint(axis, normal, (outerX + offset) * Math.cos(a),
        front + out * (0.7 + offset * 0.3), spring + (outerY + offset) * Math.sin(a));
      if (i) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y);
    }
    g.stroke();
  }
  for (const sign of [-1, 1]) {
    bdFortBlock(g, axis, normal, sign * 19.5, front + out * 0.4, 3.1, 1.50,
      2.1, spring - 1.1, stone, { lineW: 0.32, litW: 0.25 });
  }
  const inner = [];
  for (let index = 0; index <= 20; index++) {
    const a = index / 20 * Math.PI;
    inner.push(bdFortPoint(axis, normal, Math.cos(a) * innerX, front + 0.7 * out,
      spring + Math.sin(a) * innerY));
  }
  g.strokeStyle = bdShadow(0.78); g.lineWidth = 1.05;
  g.beginPath(); g.moveTo(inner[0].x, inner[0].y);
  for (let index = 1; index < inner.length; index++) g.lineTo(inner[index].x, inner[index].y);
  g.stroke();
}

function bdFortConstructionDressing(g, axis, normal, type, halfLength,
  halfThickness, builtHeight, progress, side, seed, outSign = 1) {
  const out = outSign === -1 ? -1 : 1;
  const stage = getFortificationConstructionStage(progress);
  const timber = bdRamp(BMAT.TIMBER), stone = bdRamp(BMAT.STONE_ROUGH);
  const front = (halfThickness + 7) * out;

  // Stone waits beside a surveyed trench before the scaffold is erected. A
  // queued wall therefore reads as a real masonry worksite instead of a fully
  // formed pale roof with a decorative ladder attached to it.
  const remaining = 1 - progress;
  const pieces = Math.max(2, Math.round(remaining * 15));
  for (let index = 0; index < pieces; index++) {
    const along = -Math.min(halfLength * 0.72, 18) + (index % 5) * 5.8;
    const across = (halfThickness + 17 + Math.floor(index / 5) * 4.1) * out;
    bdFortBlock(g, axis, normal, along, across, 2.6, 1.9,
      2.2 + (index % 3) * 0.55, Math.floor(index / 5) * 1.6,
      index % 4 === 0 ? bdRamp(BMAT.STONE) : stone,
      { lineW: 0.42, litW: 0.35 });
  }
  const mortarTub = bdFortPoint(axis, normal,
    Math.min(Math.max(halfLength * 0.36, 7), 19), (halfThickness + 19) * out, 0);
  bdEllipse(g, mortarTub.x, mortarTub.y, 4.8, 2.7, bdRamp('#77634A'),
    { litW: 0.45, edge: true });

  if (stage.scaffold <= 0.02) return;

  const scaffoldHalfLength = Math.max(type === 'gate' ? 40 : 7, halfLength - 2);
  const poles = type === 'gate'
    ? [-scaffoldHalfLength, -scaffoldHalfLength * 0.45,
      scaffoldHalfLength * 0.45, scaffoldHalfLength]
    : [-scaffoldHalfLength, 0, scaffoldHalfLength];
  const scaffoldTop = Math.max(8, builtHeight + 4 + stage.scaffold * 4);
  for (const along of poles) {
    const foot = bdFortPoint(axis, normal, along, front, -1);
    const top = bdFortPoint(axis, normal, along, front, scaffoldTop);
    bdBeam(g, timber, foot.x, foot.y, top.x, top.y, 1.8, { cap: 'butt' });
  }
  const levels = Math.max(1, Math.ceil(scaffoldTop / 15));
  for (let level = 1; level <= levels; level++) {
    const elevation = Math.min(scaffoldTop - 2, level * scaffoldTop / (levels + 0.25));
    const left = bdFortPoint(axis, normal, -scaffoldHalfLength - 3, front, elevation);
    const right = bdFortPoint(axis, normal, scaffoldHalfLength + 3, front, elevation);
    bdBeam(g, timber, left.x, left.y, right.x, right.y, 2.1, { cap: 'butt' });

    // Broad plank decks expose a lit upper plane, a dark outer edge and a
    // second receding edge. Those three planes retain depth at gameplay zoom.
    const farLeft = bdFortPoint(axis, normal, -scaffoldHalfLength - 2, front - 3.6 * out, elevation + 0.7);
    const farRight = bdFortPoint(axis, normal, scaffoldHalfLength + 2, front - 3.6 * out, elevation + 0.7);
    bdPoly(g, bdFortFlat([left, right, farRight, farLeft]), bdRamp(BMAT.SHINGLE), {
      litW: 0.48, edge: true, edgeW: 0.32, lineW: 0.52, shadeY: 0.62,
    });
    const grainA = bdFortPoint(axis, normal, -scaffoldHalfLength * 0.72, front - 1.6 * out, elevation + 0.95);
    const grainB = bdFortPoint(axis, normal, scaffoldHalfLength * 0.76, front - 1.6 * out, elevation + 0.95);
    g.strokeStyle = bdRgba(timber.lit, 0.36); g.lineWidth = 0.42;
    g.beginPath(); g.moveTo(grainA.x, grainA.y); g.lineTo(grainB.x, grainB.y); g.stroke();
  }
  for (let index = 0; index < poles.length - 1; index++) {
    const low = bdFortPoint(axis, normal, poles[index] + 2, front + 0.3 * out, 2);
    const high = bdFortPoint(axis, normal, poles[index + 1] - 2, front + 0.3 * out, scaffoldTop - 3);
    bdBeam(g, timber, low.x, low.y, high.x, high.y, 1.25, { cap: 'butt' });
  }

  // Stable rope lashings, ladder rungs and the shrinking dressed-stone stack.
  g.strokeStyle = bdRgba(BT.STRAW_LIGHT, 0.74); g.lineWidth = 0.65;
  for (const along of poles) {
    for (let level = 1; level <= levels; level++) {
      const knot = bdFortPoint(axis, normal, along, front + 0.5 * out,
        level * scaffoldTop / (levels + 0.25));
      g.beginPath(); g.ellipse(knot.x, knot.y, 2.0, 0.9, -0.3, 0, BD_TAU); g.stroke();
    }
  }
  if (stage.scaffold > 0.28) {
    const ladderA = bdFortPoint(axis, normal, -scaffoldHalfLength * 0.46, front + 1 * out, 0);
    const ladderB = bdFortPoint(axis, normal, -scaffoldHalfLength * 0.24, front + 1 * out, scaffoldTop - 1);
    const lx = ladderB.x - ladderA.x, ly = ladderB.y - ladderA.y;
    const ll = Math.hypot(lx, ly) || 1, nx = -ly / ll * 2.2, ny = lx / ll * 2.2;
    bdBeam(g, timber, ladderA.x + nx, ladderA.y + ny,
      ladderB.x + nx, ladderB.y + ny, 1.15, { cap: 'butt' });
    bdBeam(g, timber, ladderA.x - nx, ladderA.y - ny,
      ladderB.x - nx, ladderB.y - ny, 1.15, { cap: 'butt' });
    for (let rung = 1; rung < 7; rung++) {
      const t = rung / 7;
      const x = ladderA.x + lx * t, y = ladderA.y + ly * t;
      bdBeam(g, timber, x - nx, y - ny, x + nx, y + ny, 0.8, { cap: 'butt' });
    }
  }

  const flag = bdFortPoint(axis, normal, poles[0], front, scaffoldTop);
  bdBanner(g, flag.x, flag.y + 2, 16, side, { w: 10, h: 7, dir: side === 0 ? -1 : 1 });

  if (type === 'gate' && progress > 0.25 && progress < 0.92) {
    // Timber centering holds the arch ring while the voussoirs are laid.
    const spring = GATE_ARCH.spring - 1.0;
    const arch = [];
    for (let index = 0; index <= 14; index++) {
      const a = index / 14 * Math.PI;
      arch.push(bdFortPoint(axis, normal, Math.cos(a) * (GATE_ARCH.clear - 1), front - 5 * out,
        spring + Math.sin(a) * GATE_ARCH.rise));
    }
    g.strokeStyle = timber.lit; g.lineWidth = 2.0;
    g.beginPath(); g.moveTo(arch[0].x, arch[0].y);
    for (let index = 1; index < arch.length; index++) g.lineTo(arch[index].x, arch[index].y);
    g.stroke();
    for (const along of [-14, 0, 14]) {
      const foot = bdFortPoint(axis, normal, along, front - 5 * out, 0);
      const head = bdFortPoint(axis, normal, along, front - 5 * out, gateArchLip(along) - 1.0);
      bdBeam(g, timber, foot.x, foot.y, head.x, head.y, 1.5, { cap: 'butt' });
    }
    // Small masonry hoist with a visible rope and suspended stone bucket.
    const mastFoot = bdFortPoint(axis, normal, 32, front + 1 * out, 0);
    const mastTop = bdFortPoint(axis, normal, 32, front + 1 * out, scaffoldTop + 13);
    const boom = bdFortPoint(axis, normal, 14, front + 1 * out, scaffoldTop + 13);
    bdBeam(g, timber, mastFoot.x, mastFoot.y, mastTop.x, mastTop.y, 2.1, { cap: 'butt' });
    bdBeam(g, timber, mastTop.x, mastTop.y, boom.x, boom.y, 2.0, { cap: 'butt' });
    const bucket = bdFortPoint(axis, normal, 14, front + 1 * out, scaffoldTop * 0.58);
    g.strokeStyle = bdRgba(BT.STRAW_LIGHT, 0.78); g.lineWidth = 0.72;
    g.beginPath(); g.moveTo(boom.x, boom.y); g.lineTo(bucket.x, bucket.y); g.stroke();
    bdRect(g, bucket.x - 3.5, bucket.y, 7, 5, bdRamp(BMAT.IRON), { litW: 0.4, edge: true, lineW: 0.5 });
  }
}

function bdPaintWallStairs(g, building, progress, construction) {
  const axis = fortificationAxis(bdFortViewAngle(building.orientation));
  const sideSign = building.stairSide === -1 ? -1 : 1;
  const normal = { x: -axis.y * sideSign, y: axis.x * sideSign };
  const p = bdClamp(progress ?? 1, 0, 1);
  const built = construction ? bdClamp((p - 0.04) / 0.82, 0, 1) : 1;
  const { width, run } = WALL_STAIR_GEOMETRY;
  const halfWidth = width / 2;
  drawWallStairMasonry(g, axis, normal, building.nation, built, null, stairLandingLength(building));
  if (!construction) return { axis, normal, halfWidth, run };

  const timber = bdRamp(BMAT.TIMBER), rough = bdRamp('#827d6d'), limestone = bdRamp('#b6ac97');
  // Construction is an active masonry site: braced scaffold, lashed rails,
  // survey cord, a block hoist, wet mortar tub and a shrinking stone stock.
  const scaffoldHeight = Math.max(8, WALL_WALK_ELEVATION * built + 7);
  for (const edge of [-1, 1]) {
    for (const across of [-run * 0.38, run * 0.38]) {
      const foot = bdFortPoint(axis, normal, edge * (halfWidth + 7), across, -1);
      const top = bdFortPoint(axis, normal, edge * (halfWidth + 7), across, scaffoldHeight);
      bdBeam(g, timber, foot.x, foot.y, top.x, top.y, 1.65, { cap: 'butt' });
    }
    const low = bdFortPoint(axis, normal, edge * (halfWidth + 7), run * 0.38, 3);
    const high = bdFortPoint(axis, normal, edge * (halfWidth + 7), -run * 0.38, scaffoldHeight - 2);
    bdBeam(g, timber, low.x, low.y, high.x, high.y, 1.12, { cap: 'butt' });
  }
  for (const level of [scaffoldHeight * 0.42, scaffoldHeight * 0.82]) {
    const left = bdFortPoint(axis, normal, -halfWidth - 8, 0, level);
    const right = bdFortPoint(axis, normal, halfWidth + 8, 0, level);
    bdBeam(g, timber, left.x, left.y, right.x, right.y, 1.9, { cap: 'butt' });
  }
  g.strokeStyle = bdRgba(BT.STRAW_LIGHT, 0.74);
  g.lineWidth = 0.62;
  g.setLineDash([3, 2]);
  const cordA = bdFortPoint(axis, normal, -halfWidth - 2, run * 0.48, 2);
  const cordB = bdFortPoint(axis, normal, halfWidth + 2, -run * 0.48, WALL_WALK_ELEVATION + 1);
  g.beginPath(); g.moveTo(cordA.x, cordA.y); g.lineTo(cordB.x, cordB.y); g.stroke();
  g.setLineDash([]);

  const mastFoot = bdFortPoint(axis, normal, halfWidth + 8, -run * 0.25, 0);
  const mastTop = bdFortPoint(axis, normal, halfWidth + 8, -run * 0.25, scaffoldHeight + 9);
  const boom = bdFortPoint(axis, normal, 2, -run * 0.25, scaffoldHeight + 9);
  bdBeam(g, timber, mastFoot.x, mastFoot.y, mastTop.x, mastTop.y, 1.9, { cap: 'butt' });
  bdBeam(g, timber, mastTop.x, mastTop.y, boom.x, boom.y, 1.7, { cap: 'butt' });
  const load = bdFortPoint(axis, normal, 2, -run * 0.25, scaffoldHeight * 0.56);
  g.strokeStyle = bdRgba(BT.STRAW_LIGHT, 0.78); g.lineWidth = 0.65;
  g.beginPath(); g.moveTo(boom.x, boom.y); g.lineTo(load.x, load.y); g.stroke();
  bdRect(g, load.x - 3.1, load.y - 1.4, 6.2, 4.8, rough,
    { litW: 0.42, edge: true, lineW: 0.5 });

  const remaining = Math.max(2, Math.round((1 - p) * 13));
  for (let index = 0; index < remaining; index++) {
    bdFortBlock(g, axis, normal, -halfWidth + (index % 4) * 6.2,
      run * 0.72 + Math.floor(index / 4) * 4.2, 2.5, 1.8,
      2 + index % 3 * 0.55, Math.floor(index / 4) * 1.2,
      index % 4 ? rough : limestone, { lineW: 0.4, litW: 0.34 });
  }
  const tub = bdFortPoint(axis, normal, halfWidth + 10, run * 0.55, 0);
  bdEllipse(g, tub.x, tub.y, 5.2, 3.0, bdRamp('#7E6848'), { litW: 0.55, edge: true });
  bdBanner(g, mastTop.x, mastTop.y + 2, 14, building.side,
    { w: 9, h: 6, dir: building.side === 0 ? -1 : 1 });
  return { axis, normal, halfWidth, run };
}

// A bend has an exposed wedge between the two square-cut curtain ends. Build
// one bevel from the physical outgoing directions, with the same stone floor
// and cap as the adjoining wall walks. Collinear runs and tees need no bevel.
// Dressed weathering projects beyond the rubble instead of reading as an ink
// line on it. It sheds rain and makes the edge under a soldier's boots visible
// from both the courtyard and the fields.
function bdFortCordon(g, axis, normal, length, thickness, height, side, seed, uv) {
  if (length < 2 || height < 10) return;
  const palette = bdCrownPalette();
  const section = spread => bdCrownRect(-length, length,
    Math.min(side * (thickness - 2), side * (thickness + spread)),
    Math.max(side * (thickness - 2), side * (thickness + spread)));
  const toe = section(-0.4), roll = section(1.5), fillet = section(0.7);
  bdCrownPrism(g, axis, normal, toe, roll, height - 4.8, height - 3.5, palette,
    { top: palette.shaded, grain: 0.52, seed });
  bdCrownPrism(g, axis, normal, roll, fillet, height - 3.5, height - 1.8, palette,
    { top: palette.coping, grain: 0.59, seed: seed + 1 });
  if (bdFortificationMaterialKey === 'ottomanFortificationMasonry') {
    for (const [z,colour,width] of [[6.5,'#28575b',2.9],[8.1,'#cd995e',.6],[5.1,'#e8ce93',.6]]) {
      bdCrownLine(g, bdFortPoint(axis, normal, -length, side*thickness, height-z),
        bdFortPoint(axis, normal, length, side*thickness, height-z), colour, width);
    }
  }
  const step = 14.67, phase = ((uv % step) + step) % step;
  for (let x = -length + step - phase; x < length; x += step) {
    bdCrownLine(g, bdFortPoint(axis, normal, x, side * (thickness + 1.51), height - 3.5),
      bdFortPoint(axis, normal, x, side * (thickness + 0.71), height - 1.78),
      'rgba(43,43,38,.42)', 0.43);
  }
}

function bdFortCorner(g, axis, normal, sign, turn, halfLength, thickness, height, interiorSide, seed, uv) {
  const origin = { x: sign * axis.x * halfLength, y: sign * axis.y * halfLength };
  const outside = -Math.sign(turn) * sign;
  const n0 = { x: normal.x * outside, y: normal.y * outside };
  const n1 = { x: n0.x * Math.cos(turn) - n0.y * Math.sin(turn),
    y: n0.x * Math.sin(turn) + n0.y * Math.cos(turn) };
  const a = { x: n0.x * thickness, y: n0.y * thickness };
  const b = { x: n1.x * thickness, y: n1.y * thickness };
  const width = Math.hypot(b.x - a.x, b.y - a.y);
  if (width < 0.5) return;
  const edge = { x: (b.x - a.x) / width, y: (b.y - a.y) / width };
  const across = { x: -edge.y, y: edge.x };
  const outward = Math.sign((a.x + b.x) * across.x + (a.y + b.y) * across.y);
  g.save();
  g.translate(origin.x, origin.y);
  if (outward * across.y > 0) {
    g.save();
    g.translate((a.x + b.x) / 2, (a.y + b.y) / 2);
    bdFortBlock(g, edge, across, 0, -outward * 0.5, width / 2, 0.5, height, 0,
      bdRamp('#757263'), { endPlane: false });
    bdFortTexturedStoneFace(g, edge, across, 0, 0, width / 2, width / 2,
      0, height, seed, uv, outward);
    // The outside of the bend is a bonded quoin. Alternate the joint from
    // one return to the other, using the same bed elevation as the curtain.
    const palette = bdCrownPalette();
    const point = (x, z) => bdFortPoint(edge, across, x, outward * 0.34, z);
    for (let row = 0; row * 4.7 < height - 4.8; row++) {
      const base = row * 4.7, top = Math.min(base + 4.7, height - 4.8);
      const seam = width * (row % 2 ? 0.18 : -0.18);
      for (const [l, r] of [[-width / 2, seam], [seam, width / 2]]) {
        const face = [point(l, base), point(r, base), point(r, top), point(l, top)];
        bdCrownPlane(g, face, bdMix(palette.shaded, palette.coping,
          0.64 + 0.1 * Math.sin(row * 9 + l)), 0.56, seed + row);
        bdCrownLine(g, face[0], face[1], 'rgba(74,61,47,.50)', .57);
        bdCrownLine(g, face[3], face[2], 'rgba(240,220,183,.56)', .47);
        bdCrownLine(g, face[0], face[3], 'rgba(71,58,46,.42)', .42);
      }
    }
    bdFortCordon(g, edge, across, width / 2, 0, height - 1.1, outward, seed, uv);
    g.restore();
  }
  const palette = bdCrownPalette();
  const wedge = [{ x: 0, y: -height }, { x: a.x, y: a.y - height },
    { x: b.x, y: b.y - height }];
  g.save();
  g.beginPath(); bdCrownTrace(g, wedge); g.clip();
  bdFortPavedWalk(g, axis, normal, -thickness * 2, thickness * 2,
    thickness * 1.1, height, uv - thickness * 2, interiorSide);
  g.restore();
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2);
  const outer = outside !== interiorSide;
  // At a bevel, offsets along each arm meet closer to the corner than the
  // straight face. Project both the breastwork and its coping onto that face.
  const kerb = outer ? thickness - Math.min(WALL_WALK_HALF_WIDTH, thickness - 3) : 3.5;
  const inset = kerb * Math.cos(turn * 0.5);
  const cut = kerb * Math.abs(Math.sin(turn * 0.5));
  const limit = width / 2, inner = Math.max(0.05, limit - cut);
  const plan = [[-limit, 0], [limit, 0], [inner, -outward * inset], [-inner, -outward * inset]];
  if (outward > 0) plan.reverse();
  const mask = outward * across.y > -0.02;
  const sill = height + (outer ? 6.3 : 3.1);
  bdCrownPrism(g, edge, across, plan, plan, height - 1.35, sill - 0.6,
    palette, { top: palette.top, grain: 0.60, seed, cover: mask });
  bdCrownPrism(g, edge, across, plan, plan, sill - 0.65, sill + 0.5,
    palette, { top: palette.coping, grain: 0.3, seed: seed + 1, cover: mask });
  if (outer && width > 19) {
    g.translate(-across.x * outward * thickness, -across.y * outward * thickness);
    bdFortCrenels(g, edge, across, [0], outward, thickness, sill + 0.5, palette, mask, seed + 47);
  }
  g.restore();
}

function bdPaintFortification(
  g, type, side, orientation, progress, seed, construction, joinedEnds = [false, false],
  interiorSide = 1, gateOpenProgress = 1, nation = 'england', topology = null,
  worldUvAlong = 0,
) {
  bdFortificationMaterialKey = nation === 'ottoman'
    ? 'ottomanFortificationMasonry'
    : 'englishFortificationMasonry';
  const axis = fortificationAxis(orientation);
  const normal = { x: -axis.y, y: axis.x };
  // The across side whose outward normal carries a downward screen component —
  // the plane the camera actually sees. Every dressed face, texture pass and
  // relief mark lands on this side so the wall reads correctly from all four
  // camera directions instead of only from the default South view.
  const facing = normal.y >= 0 ? 1 : -1;
  const isGate = type === 'gate';
  const nominalHalfLength = (topology?.width ?? BUILDING_TYPES[type].w) * 0.5;
  const connectedWall = !isGate && joinedEnds.some(Boolean);
  const stampLayers = getFortificationStampLayerProfile(type, joinedEnds);
  const detail = getFortificationMasonryDetailProfile(type, joinedEnds, topology);
  // Keep the solid curtain at the true module length. Extending the whole body
  // by WALL_KIT_SEAM_OVERLAP painted two opaque curtains into every joint and
  // read as cascading card-deck segments. Faces get a thin splice; crowns mitre.
  const halfLength = nominalHalfLength;
  const faceSeam = (!isGate && connectedWall) ? 0.6 : 0;
  // Bevels fill the entire turn. The crown only overlaps enough to hide
  // raster antialiasing at the joint, keeping its kerbs out of the next walk.
  const crownOffsets = joinedEnds.map(joined => joined && !construction ? 0.45 : 0);
  const crownSeam = (crownOffsets[0] + crownOffsets[1]) * 0.5;
  const halfThickness = BUILDING_TYPES[type].h * 0.5;
  const p = bdClamp(progress == null ? 1 : progress, 0, 1);
  const ottoman = nation === 'ottoman';
  const stone = bdRamp(ottoman ? '#6A675D' : '#a08a6b');
  const rough = bdRamp(ottoman ? '#48473F' : '#87745d');
  const unfinishedCrown = bdRamp(ottoman ? '#3A3933' : '#3A3934');
  // Damp / moss intensifies on the settlement-facing side and at inner corners.
  const faceMossBias = detail.mossBias * (interiorSide === 1 ? 1.15 : 0.8);

  // Completed pieces share a map-ground shadow pass. Only the unfinished
  // construction footprint needs a baked contact patch here.
  if (construction && stampLayers.drawGrounding) {
    // The trodden apron is an axis-aligned screen ellipse, so its radii must
    // come from the wall's PROJECTED extents — a fixed world-length radius
    // painted a broad sideways smear across walls seen end-on.
    const apronRx = Math.abs(axis.x) * halfLength * 1.14
      + Math.abs(normal.x) * halfThickness * 1.4;
    const apronRy = Math.abs(axis.y) * halfLength * 0.62
      + Math.abs(normal.y) * halfThickness * (isGate ? 0.95 : 0.78);
    bdCobblePatch(g, 0, normal.y * 3, Math.max(halfThickness, apronRx),
      Math.max(halfThickness * 0.55, apronRy), seed ^ 0x7712, construction);
    bdContactShadow(g, 0, normal.y * halfThickness + 4,
      Math.max(halfThickness, Math.abs(axis.x) * halfLength * 0.92
        + Math.abs(normal.x) * halfThickness), isGate ? 58 : 42, 0.96);
  }
  // Loose footings / fallen chips along the base break the laser-cut silhouette.
  if (!construction && isGate) {
    const footing = bdRamp(ottoman ? '#5A564C' : '#4B4A43');
    const footRnd = bdRnd(seed ^ 0x51f1);
    for (let index = 0; index < 7; index++) {
      const along = footRnd(-halfLength * 0.9, halfLength * 0.9);
      if (isGate && Math.abs(along) < 20) continue;
      bdFortBlock(g, axis, normal, along,
        facing * (halfThickness + footRnd(2.5, 6.5)),
        footRnd(1.1, 2.4), footRnd(0.8, 1.5), footRnd(0.55, 1.2),
        0, footing, { lineW: 0.28, litW: 0.22, endPlane: false });
    }
  }

  if (!isGate) {
    const stage = construction
      ? getFortificationConstructionStage(p)
      : { length: 1, height: 1, scaffold: 1, crown: 1 };
    const masonryHalfLength = halfLength * stage.length;
    const builtHeight = masonryHalfLength > 0.5 ? 2.2 + (WALL_WALK_ELEVATION - 3.3) * stage.height : 0;
    // Suppress end planes at every occupied socket so mitred joins never flash
    // a bright vertical cut through the curtain.
    const endPlanes = [!joinedEnds[0], !joinedEnds[1]];
    if (masonryHalfLength > 0.5) {
      if (!construction) {
        for (let i = 0; i < 2; i++) {
          if (!topology?.cornerOwners?.[i]) continue;
          const sign = i ? 1 : -1;
          bdFortCorner(g, axis, normal, sign, sign * topology.bendRadians[i], halfLength,
            halfThickness, WALL_WALK_ELEVATION, interiorSide, seed, worldUvAlong + (i ? halfLength * 2 : 0));
        }
      }
      bdFortBlock(g, axis, normal, 0, 0, masonryHalfLength, halfThickness,
        Math.min(5.5, builtHeight), 0, rough, {
          endPlanes,
          topMaterial: construction && stage.crown < 0.96 ? unfinishedCrown : undefined,
        });
      if (builtHeight > 4) {
        bdFortBlock(g, axis, normal, 0, facing * -0.6,
          Math.max(0.8, masonryHalfLength - 1.2), halfThickness - 1.4,
          builtHeight - 4, 4, stone, {
            endPlanes,
            topMaterial: construction && stage.crown < 0.96 ? unfinishedCrown : undefined,
          });
      }
      // Face paint uses world-UV seed only (not module id) so neighbours share
      // the same rubble pattern across the overlapped splice zone. Construction
      // uses the lite packer — full dual-face + texture work only on completed
      // bakes, otherwise every unfinished wall stalls the frame.
      const faceSeed = Math.round(worldUvAlong * 13) ^ 0x35a9;
      const lite = Boolean(construction);
      const faceHalfLength = Math.max(0.8, masonryHalfLength - 0.4 + faceSeam);
      bdFortStoneFace(g, axis, normal, 0, facing * (halfThickness - 1.8),
        faceHalfLength, 0, builtHeight,
        faceSeed, false, {
          lite,
          outSign: facing,
          dressedQuoins: !lite && (detail.exposedEnds.some(Boolean)
            || detail.isOuterCorner || detail.isTJunction),
          exposedEnds: detail.exposedEnds,
        });
      if (!lite) {
        bdFortTexturedStoneFace(g, axis, normal, 0, facing * (halfThickness - 1.65),
          faceHalfLength, halfLength,
          0, builtHeight, faceSeed ^ 0x2947, worldUvAlong, facing);
        bdFortFacePatina(g, axis, normal,
          faceHalfLength, facing * (halfThickness - 1.52),
          0, builtHeight, faceSeed ^ 0x19f3, faceMossBias, facing);
        if (detail.hasBatteredPlinth) {
          bdFortBatteredPlinth(g, axis, normal,
            Math.max(0.8, masonryHalfLength - 0.5 + faceSeam * 0.5),
            halfThickness, builtHeight, faceSeed ^ 0x684f, facing, worldUvAlong, halfLength);
        }
        if (!getProductionArt(bdFortificationMaterialKey)) {
          bdFortMasonryRelief(g, axis, normal, Math.max(0.8, masonryHalfLength - 0.5),
            halfThickness, builtHeight, faceSeed ^ 0x13579, detail, facing);
        }
      }
      // Lite construction frames skip patina — the bright moss ellipses read as
      // neon patches when the rubble face is still sparse.
      // A wall seen end-on otherwise reads as one smooth poured slab: give a
      // camera-facing end plane the same coursed rubble as the long faces,
      // painted in a swapped basis that runs across the wall thickness.
      const endFaceSign = axis.y > 0.3 ? 1 : axis.y < -0.3 ? -1 : 0;
      if (endFaceSign && builtHeight > 6
        && detail.exposedEnds[endFaceSign > 0 ? 1 : 0]) {
        bdFortStoneFace(g, normal, axis, 0,
          endFaceSign * (masonryHalfLength - 0.35), halfThickness - 0.6,
          0, builtHeight, faceSeed ^ 0x77aa, false, { outSign: endFaceSign, lite });
      }
      // End quoins and gate jamb sleeves decorate the SIDE face near an end.
      // Seen down the wall axis that face is edge-on, and the stacked blocks
      // degenerated into antenna slivers poking above the crown — the
      // swapped-basis end masonry covers those views instead.
      const sideFaceVisible = Math.abs(normal.y) >= 0.35;
      if (detail.exposedEnds[0] && sideFaceVisible) {
        bdFortDressedEndCap(g, axis, normal, -masonryHalfLength + 0.4,
          halfThickness, builtHeight, seed ^ 0x5129, facing);
      }
      if (detail.exposedEnds[1] && sideFaceVisible) {
        bdFortDressedEndCap(g, axis, normal, masonryHalfLength - 0.4,
          halfThickness, builtHeight, seed ^ 0x9ad3, facing);
      }
      if (!construction && builtHeight > 12 && sideFaceVisible) {
        if (detail.gateJoinedEnds[0]) {
          bdFortGateSocketSleeve(g, axis, normal, -1,
            nominalHalfLength, halfThickness, builtHeight, seed ^ 0x5e17, facing);
        }
        if (detail.gateJoinedEnds[1]) {
          bdFortGateSocketSleeve(g, axis, normal, 1,
            nominalHalfLength, halfThickness, builtHeight, seed ^ 0x17e5, facing);
        }
      }
      // The unfinished crown exposes a dark rubble core and irregular loose
      // stones instead of one unbroken cream top plane.
      if (construction && stage.crown < 0.96) {
        const coreHalfLength = Math.max(0.5, masonryHalfLength - 1.8);
        bdFortBlock(g, axis, normal, 0, -0.2, coreHalfLength,
          halfThickness * 0.82, 0.9, Math.max(0, builtHeight - 0.35), rough,
          {
            lineW: 0.42, litW: 0.32, endPlane: false,
            topMaterial: bdRamp('#3F403B'),
          });
        // Keep unfinished tops procedural during live construction frames.
        const looseStone = bdRamp('#716D65');
        const rubbleRnd = bdRnd(seed ^ 0x71a3);
        const looseCount = 3 + Math.floor(stage.height * 3);
        for (let index = 0; index < looseCount; index++) {
          bdFortBlock(g, axis, normal,
            rubbleRnd(coreHalfLength * 0.38, coreHalfLength * 0.88),
            rubbleRnd(-halfThickness * 0.38, halfThickness * 0.38),
            rubbleRnd(1.25, 2.1), rubbleRnd(0.75, 1.15), rubbleRnd(0.65, 1.1),
            builtHeight + 0.55 + rubbleRnd(-0.08, 0.12), looseStone, {
              lineW: 0.28, litW: 0.22, topMaterial: looseStone,
            });
        }
      }
    }
    if (!construction && !detail.isTJunction && masonryHalfLength > 25) {
      bdFortCurtainButtress(g, axis, normal, 0, halfThickness, builtHeight,
        facing, seed ^ 0x591b, facing === interiorSide);
    }
    if (!construction && Math.abs(axis.y) > 0.03) {
      const end = axis.y > 0 ? 1 : -1;
      if (!joinedEnds[end > 0 ? 1 : 0]) {
        bdFortTexturedStoneFace(g, normal, axis, 0, end * (masonryHalfLength + 0.3),
          halfThickness, halfThickness, 0, builtHeight, seed, worldUvAlong, end);
      }
    }
    if (!construction) bdFortCordon(g, axis, normal, masonryHalfLength, halfThickness,
      builtHeight, facing, seed, worldUvAlong);
    const crownCenter = (crownOffsets[1] - crownOffsets[0]) * 0.5;
    g.save();
    g.translate(axis.x * crownCenter, axis.y * crownCenter);
    bdFortWallCrown(g, axis, normal, masonryHalfLength + crownSeam, halfThickness,
      builtHeight, stage.crown, side, seed, interiorSide, worldUvAlong, {
        lite: Boolean(construction), exposedEnds: detail.exposedEnds, nominalHalfLength, crownCenter, topology,
      });
    g.restore();
    if (builtHeight > 25 && Math.abs(axis.x) > 0.28) {
      for (const along of masonryHalfLength > 25 ? [-24, 24] : [0]) {
        if (Math.abs(along) < masonryHalfLength - 3) {
          bdFortArrowSlit(g, axis, normal, along,
            facing * (halfThickness + 0.4), Math.min(builtHeight - 6, 23), 4.9, facing);
        }
      }
    }
    if (construction) {
      bdFortConstructionDressing(g, axis, normal, type, masonryHalfLength, halfThickness,
        builtHeight, p, side, seed, facing);
    }
    return { axis, normal, height: builtHeight, halfLength, halfThickness };
  }

  const rise = construction ? bdClamp((p - 0.04) / 0.78, 0, 1) : 1;
  const towerHeight = 3 + (GATE_WALK_ELEVATION - 4.1) * rise;
  const bridgeBase = GATE_ARCH.spring + GATE_ARCH.rise + GATE_ARCH.ring - 0.3;
  const wingLength = halfLength - 32;
  const archReady = construction ? bdClamp((p - 0.55) / 0.30, 0, 1) : 1;
  const face = facing * halfThickness;

  function paintWing(sign) {
    // Each wing has a single bonded masonry base. Only the five worn treads
    // rise above it, so the outside face has no floor-to-ground seams.
    const steps = 5, tread = wingLength / steps;
    const curtainDepth = BUILDING_TYPES.wall.h * 0.5;
    const bodyHeight = (WALL_WALK_ELEVATION - 1.1) * rise;
    if (bodyHeight < 1 || tread < 0.25) return;
    const wingCenter = sign * (32 + wingLength / 2);
    bdFortBlock(g, axis, normal, wingCenter, 0, wingLength / 2, curtainDepth,
      bodyHeight, 0, stone, { endPlane: false, lineW: 0.42 });
    bdFortTexturedStoneFace(g, axis, normal, wingCenter, facing * curtainDepth,
      wingLength / 2, halfLength, 0, bodyHeight, seed, worldUvAlong, facing);
    for (let i = 0; i < steps; i++) {
      const index = sign * axis.y > 0 ? i : steps - 1 - i;
      const t = index / (steps - 1);
      const depth = halfThickness + (curtainDepth - halfThickness) * t;
      const along = sign * (32 + (index + 0.5) * tread);
      const deck = (gateDeckElevation(halfLength, 32 + t * wingLength) - 1.1) * rise;
      if (deck > bodyHeight + 0.2) {
        bdFortBlock(g, axis, normal, along, 0, tread / 2 + 0.08, depth,
          deck - bodyHeight + 0.2, bodyHeight - 0.2, stone, { lineW: 0.3 });
        bdFortTexturedStoneFace(g, axis, normal, along, facing * depth, tread / 2,
          halfLength, bodyHeight, deck - bodyHeight, seed, worldUvAlong, facing);
      }
      const at = bdFortPoint(axis, normal, along, 0, 0);
      g.save(); g.translate(at.x, at.y);
      bdFortWallCrown(g, axis, normal, tread / 2 + 0.08, depth, deck, 1,
        side, seed + index, interiorSide, worldUvAlong + along, { lite: construction });
      g.restore();
    }
  }
  function paintPier(sign) {
    const width = (32 - GATE_ARCH.clear) / 2, along = sign * (GATE_ARCH.clear + width);
    bdFortBlock(g, axis, normal, along, 0, width, halfThickness, towerHeight, 0, stone,
      { topMaterial: bdRamp('#8c8a7b'), lineW: 0.52 });
    bdFortStoneFace(g, axis, normal, along, face, width, 0, towerHeight,
      seed ^ (sign < 0 ? 0x9421 : 0x4291), true, { outSign: facing, lite: construction });
    bdFortTexturedStoneFace(g, axis, normal, along, face, width, halfLength,
      0, towerHeight, seed, worldUvAlong, facing);
    const end = axis.y >= 0 ? 1 : -1;
    if (Math.abs(axis.y) > 0.25) {
      bdFortStoneFace(g, normal, axis, 0, along + end * width, halfThickness,
        0, towerHeight, seed ^ sign, true, { outSign: end, lite: construction });
    }
    for (let course = 0; course * 4.4 < Math.min(GATE_ARCH.spring, towerHeight); course++) {
      bdFortBlock(g, axis, normal, sign * 18.8, face, course % 2 ? 2.35 : 2.75, 1.1,
        Math.min(4.1, towerHeight - course * 4.4), course * 4.4, bdRamp(bdCrownPalette().lit),
        { lineW: 0.35, litW: 0.35 });
    }
    if (towerHeight > 32) bdFortArrowSlit(g, axis, normal, along + sign * 2,
      face + facing * 0.3, 27, 7, facing);
  }
  const drums = bdGateDrums(axis, normal, halfLength, halfThickness, interiorSide);
  const drumArt = getProductionArt('gatehouseWatchtower');
  const drumProgress = construction ? bdClamp((p - 0.10) / 0.89, 0, 1) : 1;
  for (const drum of drums) {
    if (drum.y < 0 && drumProgress > 0) bdDrawGateDrum(g, drum, drumArt, drumProgress);
  }
  const far = axis.y >= 0 ? -1 : 1;
  paintWing(far);
  paintPier(far);
  if (archReady > 0) {
    const bridgeHeight = (GATE_WALK_ELEVATION - 1.1 - bridgeBase) * archReady;
    bdFortBlock(g, axis, normal, 0, 0, GATE_ARCH.clear + 0.05, halfThickness,
      bridgeHeight, bridgeBase, stone, { lineW: 0.52, litW: 0.46 });
    bdFortTexturedStoneFace(g, axis, normal, 0, face, GATE_ARCH.clear + 0.05, halfLength,
      bridgeBase, bridgeHeight, seed ^ 0x2017, worldUvAlong, facing);
    bdFortGatePassage(g, axis, normal, halfThickness, facing, interiorSide,
      construction ? 1 : bdClamp(gateOpenProgress, 0, 1), stone);
  }
  paintPier(-far);
  if (archReady >= 0.98 && Math.abs(normal.y) > 0.16) {
    const trim = bdRamp(ottoman ? '#afa28c' : '#a79f89');
    // Only the shallow stringcourse crosses the crown of the arch. The heraldic
    // carving sits on the two piers, beside the clear headroom for foot traffic.
    const capZ = GATE_ARCH.spring + GATE_ARCH.rise + GATE_ARCH.ring + 2.1;
    bdFortBlock(g, axis, normal, 0, face, 23, 0.85, 1.6, capZ, trim,
      { lineW: 0.32, litW: 0.32 });
    for (const sign of [-1, 1]) {
      const center = sign * (GATE_ARCH.clear + 8.0);
      const panel = (outline, paint) => bdPoly(g, bdFortFlat(outline.map(([x, z]) =>
        bdFortPoint(axis, normal, center + x, face + facing * 1.2, z))), paint,
        { lineW: 0.37, litW: 0.32 });
      panel([[-2.9,48.5],[2.9,48.5],[2.55,44.6],[0,42.7],[-2.55,44.6]], trim);
      panel([[-2.05,47.7],[2.05,47.7],[1.82,45.1],[0,43.7],[-1.82,45.1]],
        bdRamp(ottoman ? '#205a61' : '#837c69'));
      panel([[-1.45,45.8],[0,47.1],[1.45,45.8],[1.36,45.26],[0,46.25],[-1.36,45.26]],
        bdRamp(ottoman ? '#e4b86c' : '#b1a891'));
    }
  }
  if (!construction || p > 0.90) {
    bdFortWallCrown(g, axis, normal, 32, halfThickness, towerHeight, 1,
      side, seed ^ 0x7a51, interiorSide, worldUvAlong + wingLength, { lite: construction, gallery: true, gateOpen: gateOpenProgress });
  }
  paintWing(-far);
  for (const drum of drums) {
    if (drum.y >= 0 && drumProgress > 0) bdDrawGateDrum(g, drum, drumArt, drumProgress);
  }

  if (construction) {
    bdFortConstructionDressing(g, axis, normal, type, halfLength, halfThickness,
      towerHeight, p, side, seed, facing);
  }
  return { axis, normal, height: towerHeight + 8, halfLength, halfThickness };
}

/* ---------------------------------------------------------------------------
   9. BAKE AND CACHE
   ------------------------------------------------------------------------ */

/**
 * Local-space box each type's art occupies, as [ox, oy, ow, oh] relative to
 * the building centre. Roofs, belfries, chimneys, sails and banners all rise
 * well above the nominal footprint, and the cast shadow runs down-right past
 * it, so the box is NOT def.w x def.h.
 *
 * The bible documents a live clipping bug — every idle pikeman's spearhead is
 * cut off because the painter draws outside the frame. These boxes are sized
 * from the tallest thing each painter actually draws (measured, not guessed),
 * plus 26 units of margin for the lining dilation, the soft contact shadow and
 * the hard cast shadow's down-right throw. Nothing here clips.
 */
const BD_TOP_EXTRA = {
  town_center: 112, house: 118, english_cottage: 108, english_townhouse: 116,
  english_mansion: 148, spooky_house: 146, farm: 30, mill: 104, lumber_camp: 54,
  mine: 74, barracks: 78, stable: 72, foundry: 108, tower: 106,
  marketplace: 162, printer_shop: 150, castle: 162,
  wall: 72, wall_short: 72, gate: 94, wall_stairs: 92,
};

function bdBoxFor(type, def) {
  const topExtra = BD_TOP_EXTRA[type] == null ? 60 : BD_TOP_EXTRA[type];
  const presentation = getBuildingPresentation(type, def);
  // Free-rotated fortifications need a near-circular stamp. An axis-aligned
  // footprint box clipped diagonal curtains into staggered "card deck" ends.
  if (isFortificationType(type) || type === 'wall_stairs') {
    const reach = Math.hypot(def.w * 0.5, def.h * 0.5) + WALL_KIT_SEAM_OVERLAP + 40;
    const top = Math.max(topExtra, type === 'gate' ? 176 : 96);
    const bot = Math.max(64, def.h * 0.5 + 52);
    return [-reach, -top, reach * 2, top + bot];
  }
  // The side and bottom margins are sized off def.w rather than being a flat 26
  // because the trodden apron and its soft ground bed scale with the footprint:
  // at a flat margin the bed's outer falloff ran past the stamp edge on the four
  // largest types and the blit cut a dead-straight line through a soft shadow.
  // The current paving reach comes directly from the shared presentation
  // profile so a wider yard can never outgrow the cached procedural stamp.
  const sideExtra = Math.max(
    28,
    presentation.apronRx * 1.18 - def.w * 0.5 + 4,
    type === 'mill' ? def.w * 0.34 : 0,
  );
  const botExtra = Math.max(42, presentation.apronRy * 1.20 + def.h * 0.08);
  const ox = -(def.w * 0.5 + sideExtra);
  const ow = def.w + sideExtra * 2;
  const oy = -(def.h * 0.5 + topExtra);
  const oh = (def.h * 0.5 + topExtra) + (def.h * 0.5 + botExtra);
  return [ox, oy, ow, oh];
}

/**
 * Bake a painter into an offscreen canvas and return a blit record.
 * The whole-piece passes run here and only here, which is the entire argument
 * for baking: the 8-way lining dilation, the source-atop gallery light, the
 * blurred recess wash and the hard cast shadow are all multi-canvas or
 * filter-based operations that cannot legally appear in draw().
 */
function bdBake(box, scale, paint) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(box[2] * scale));
  c.height = Math.max(1, Math.ceil(box[3] * scale));
  const g = c.getContext('2d');
  g.scale(scale, scale);
  g.translate(-box[0], -box[1]);
  g.lineJoin = 'round';
  g.lineCap = 'round';
  paint(g, scale);
  return { c: c, x: box[0], y: box[1], w: box[2], h: box[3] };
}

const bdBuildingCache = new Map();
const bdCourtyardCache = new Map();
const bdResourceCache = new Map();
const bdFortFoundationCache = new Map();

/** Called from startBattle(). Frees every baked surface between battles. */
function bdResetCaches() {
  bdBuildingCache.clear();
  resetHogwartsShadows();
  bdCourtyardCache.clear();
  resetFieldArt();
  bdResourceCache.clear();
  bdFortFoundationCache.clear();
  bdFoliagePal = null;
}

const BD_VARIANTS = {
  town_center: 1, tower: 2, castle: 2, farm: 1, house: 1,
  english_cottage: 1, english_townhouse: 1, english_mansion: 1, spooky_house: 1,
  mill: 2, lumber_camp: 2, mine: 2, barracks: 2, stable: 2, foundry: 2,
  marketplace: 1, printer_shop: 1, school: 1, pool: 1, beach: 1, park: 5, playground: 1,
  wall: 3, wall_short: 3, gate: 3, wall_stairs: 3,
};

const BD_PAINTERS = {
  town_center: bdPaintTownCenter, house: bdPaintHouse, english_cottage: bdPaintHouse,
  english_townhouse: bdPaintHouse, english_mansion: bdPaintHouse,
  spooky_house: bdPaintHouse, mill: bdPaintMill,
  lumber_camp: bdPaintLumberCamp, mine: bdPaintMine, barracks: bdPaintBarracks,
  marketplace: bdPaintTownCenter, dairy_barn: bdPaintStable, stable: bdPaintStable, foundry: bdPaintFoundry,
  printer_shop: bdPaintFoundry, tower: bdPaintTower,
  castle: bdPaintCastle, school: bdPaintBarracks, pool: bdPaintMill,
  beach: bdPaintLumberCamp, park: bdPaintHouse, playground: bdPaintHouse,
};

const BD_ENGLISH_BUILDING_ART = Object.freeze({
  town_center: { key: 'englishTownCenter' },
  house: { key: 'englishHouse' },
  english_cottage: { key: 'englishCottage' },
  english_townhouse: { key: 'englishTownhouse' },
  english_mansion: { key: 'englishMansion' },
  spooky_house: { key: 'englishSpookyHouse' },
  mill: { key: 'englishMill' },
  lumber_camp: { key: 'englishLumberCamp' },
  mine: { key: 'englishMine' },
  dairy_barn: { key: 'englishDairyBarn' },
  marketplace: { key: 'englishMarketplace' },
  barracks: { key: 'englishBarracks' },
  stable: { key: 'englishStable' },
  foundry: { key: 'englishFoundry' },
  tower: { key: 'englishTower' },
  castle: { key: 'englishCastle' },
});

const BD_OTTOMAN_BUILDING_ART = Object.freeze({
  town_center: { key: 'ottomanTownCenter' },
  house: { key: 'ottomanHouse' },
  mill: { key: 'ottomanMill' },
  lumber_camp: { key: 'ottomanLumberCamp' },
  mine: { key: 'ottomanMine' },
  barracks: { key: 'ottomanBarracks' },
  stable: { key: 'ottomanStable' },
  foundry: { key: 'ottomanFoundry' },
  tower: { key: 'ottomanTower' },
  castle: { key: 'ottomanCastle' },
  school: { key: 'ottomanSchool' },
  pool: { key: 'ottomanBath' },
  beach: { key: 'ottomanLanding' },
});

const BD_HOGWARTS_BUILDING_ART = Object.freeze({
  town_center: { key: 'hogwartsTownCenter' },
  house: { key: 'hogwartsHouse' }, mill: { key: 'hogwartsMill' },
  lumber_camp: { key: 'hogwartsLumberCamp' }, mine: { key: 'hogwartsMine' },
  barracks: { key: 'hogwartsBarracks' }, stable: { key: 'hogwartsStable' },
  foundry: { key: 'hogwartsFoundry' }, tower: { key: 'hogwartsTower' },
  castle: { key: 'hogwartsCastle' }, school: { key: 'hogwartsGreatHall' },
  pool: { key: 'hogwartsPool' }, beach: { key: 'hogwartsBeach' },
});

const BD_STARWARS_BUILDING_ART = Object.freeze({
  town_center: { key: 'starwarsTownCenter' },
  house: { key: 'starwarsHouse' },
  mill: { key: 'starwarsMill' },
  lumber_camp: { key: 'starwarsLumberCamp' },
  mine: { key: 'starwarsMine' },
  barracks: { key: 'starwarsBarracks' },
  stable: { key: 'starwarsStable' },
  foundry: { key: 'starwarsFoundry' },
  tower: { key: 'starwarsTower' },
  castle: { key: 'starwarsCastle' },
  school: { key: 'starwarsSchool' },
  pool: { key: 'starwarsPool' },
  beach: { key: 'starwarsBeach' },
  printer_shop: { key: 'starwarsPrinterShop' },
});



const BD_BUILDING_SOURCE_RECT_BY_NATION = Object.freeze({
  ottoman: Object.freeze({
    // Exclude the empty margin below the gate and on either side of the watchtower.
    castle: [15, 42, 1338, 1011],
    tower: [74, 33, 818, 1583],
  }),
  hogwarts: Object.freeze({
    tower: [5, 8, 265, 450],
  }),
});

const BD_WORLD_PARK_ART = Object.freeze([
  { key: 'parkEnglish' }, { key: 'parkEastAsian' }, { key: 'parkTropical' },
  { key: 'parkOasis' }, { key: 'parkAlpine' },
]);

const BD_HOGWARTS_PARK_ART = Object.freeze([
  { key: 'hogwartsParkEnglish' }, { key: 'hogwartsParkEastAsian' }, { key: 'hogwartsParkTropical' },
  { key: 'hogwartsParkOasis' }, { key: 'hogwartsParkAlpine' },
]);

const BD_BUILDING_ART_BY_NATION = Object.freeze({
  england: BD_ENGLISH_BUILDING_ART,
  ottoman: BD_OTTOMAN_BUILDING_ART,
  hogwarts: BD_HOGWARTS_BUILDING_ART,
  starwars: BD_STARWARS_BUILDING_ART,
});

const BD_HOUSE_ART = {
  hogwarts: [BD_HOGWARTS_BUILDING_ART.house, { key: 'hogwartsGabledApothecary' }, { key: 'hogwartsTurretHouse' }],
  england: [BD_ENGLISH_BUILDING_ART.house, { key: 'englishGabledHouse' }, { key: 'englishAshlarHouse' }],
  ottoman: [BD_OTTOMAN_BUILDING_ART.house, { key: 'ottomanOrielHouse' }, { key: 'ottomanMerchantHouse' }],
};

function bdVisualVariant(building, nation) {
  const count = building.type === 'house'
    ? BD_HOUSE_ART[nation]?.length || 1
    : BD_VARIANTS[building.type] || 1;
  const source = Number.isInteger(building.visualVariant) ? building.visualVariant : building.id;
  return ((source % count) + count) % count;
}

export function getBuildingProductionArtSpec(nation, type, variant = 0) {
  if (nation === 'nightmare_circus' && CIRCUS_BUILDINGS[type]) return CIRCUS_BUILDINGS[type].art;
  if (nation === 'pirates' && PIRATE_PORT[type]) return PIRATE_PORT[type];
  if (nation === 'starwars' && FRONTIER[type]) return BD_STARWARS_BUILDING_ART[type];
  if (type === 'house' && BD_HOUSE_ART[nation]) {
    const houses = BD_HOUSE_ART[nation];
    return houses[variant % houses.length] || houses[0];
  }
  if (type === 'park') {
    const parks = nation === 'hogwarts' ? BD_HOGWARTS_PARK_ART : BD_WORLD_PARK_ART;
    return parks[variant % parks.length];
  }
  if (type === 'playground') return { key: nation === 'hogwarts' ? 'hogwartsPlayground' : 'worldPlayground' };
  if (type === 'printer_shop') return { key: (nation === 'hogwarts' || nation === 'england') ? 'hogwartsPrinterShop' : 'universalPrinterShop' };
  if (type === 'school' || type === 'pool' || type === 'beach') {
    return nation === 'ottoman' ? BD_OTTOMAN_BUILDING_ART[type] : BD_HOGWARTS_BUILDING_ART[type];
  }
  return BD_BUILDING_ART_BY_NATION[nation]?.[type] || null;
}

const BD_ARCHITECTURE_SUPPORT_ART_BY_NATION = Object.freeze({
  england: Object.freeze({
    construction: 'englishConstruction',
    fortifications: 'englishFortifications',
    fortificationConstruction: 'englishFortificationConstruction',
    gateClosed: 'englishGateClosed',
  }),
  ottoman: Object.freeze({
    construction: 'ottomanConstruction',
    fortifications: 'ottomanFortifications',
    fortificationConstruction: 'ottomanFortificationConstruction',
    gateClosed: 'ottomanGateClosed',
  }),
  hogwarts: Object.freeze({
    construction: 'englishConstruction', fortifications: 'englishFortifications',
    fortificationConstruction: 'englishFortificationConstruction', gateClosed: 'englishGateClosed',
  }),
  starwars: Object.freeze({
    construction: 'englishConstruction', fortifications: 'englishFortifications',
    fortificationConstruction: 'englishFortificationConstruction', gateClosed: 'englishGateClosed',
  }),
  nightmare_circus: Object.freeze({
    construction: null, fortifications: 'ottomanFortifications',
    fortificationConstruction: 'ottomanFortificationConstruction', gateClosed: 'ottomanGateClosed',
  }),
});

export function getArchitectureProductionArtSpec(nation) {
  return BD_ARCHITECTURE_SUPPORT_ART_BY_NATION[nation] || null;
}

// Production sprites previously used unrelated hard-coded heights. Since the
// sources have very different aspect ratios, that made the narrow mill and
// tower nearly as wide as the stable. These profiles derive visible width and
// paving from the gameplay footprint, preserving the intended hierarchy for
// every building type while still allowing roof overhang and vertical mass.
// The tallest ordinary infantry frame is the shared yardstick: architecture
// must read as usable space around people, regardless of the source-art canvas.
export const BUILDING_HUMAN_REFERENCE_HEIGHT = 50;

const BD_BUILDING_PRESENTATION = Object.freeze({
  town_center: { artWidthScale: 1.48, apronWidthScale: 0.98, apronDepthScale: 0.62 },
  house: { artWidthScale: 1.36, apronWidthScale: 1.12, apronDepthScale: 0.66 },
  english_cottage: { artWidthScale: 1.42, apronWidthScale: 1.12, apronDepthScale: 0.66 },
  english_townhouse: { artWidthScale: 1.46, apronWidthScale: 1.10, apronDepthScale: 0.66 },
  english_mansion: { artWidthScale: 1.58, apronWidthScale: 1.02, apronDepthScale: 0.64 },
  spooky_house: { artWidthScale: 1.54, apronWidthScale: 1.06, apronDepthScale: 0.66 },
  mill: { artWidthScale: 1.42, apronWidthScale: 0.86, apronDepthScale: 0.58 },
  lumber_camp: { artWidthScale: 1.44, apronWidthScale: 0.86, apronDepthScale: 0.58 },
  mine: { artWidthScale: 1.42, apronWidthScale: 0.86, apronDepthScale: 0.58 },
  marketplace: { artWidthScale: 2.12, apronWidthScale: 1.18, apronDepthScale: 0.72 },
  barracks: { artWidthScale: 1.44, apronWidthScale: 0.90, apronDepthScale: 0.60 },
  dairy_barn: { artWidthScale: 1.56, apronWidthScale: 0.94, apronDepthScale: 0.62 },
  stable: { artWidthScale: 1.48, apronWidthScale: 0.94, apronDepthScale: 0.62 },
  foundry: { artWidthScale: 1.40, apronWidthScale: 0.92, apronDepthScale: 0.60 },
  printer_shop: { artWidthScale: 1.70, apronWidthScale: 1.04, apronDepthScale: 0.70 },
  // A watch tower has a compact collision footprint but a tall architectural
  // silhouette. Its art width is deliberately broader than its pathing width
  // so naturally proportioned source art rises above housing without being
  // stretched vertically.
  tower: { artWidthScale: 1.84, apronWidthScale: 0.80, apronDepthScale: 0.56 },
  castle: { artWidthScale: 1.58, apronWidthScale: 0.80, apronDepthScale: 0.58 },
  school: { artWidthScale: 1.48, apronWidthScale: 0.88, apronDepthScale: 0.58 },
  pool: { artWidthScale: 1.48, apronWidthScale: 0.92, apronDepthScale: 0.62 },
  beach: { artWidthScale: 1.50, apronWidthScale: 0.94, apronDepthScale: 0.64 },
  park: { artWidthScale: 1.44, apronWidthScale: 0.96, apronDepthScale: 0.66 },
  playground: { artWidthScale: 1.44, apronWidthScale: 0.96, apronDepthScale: 0.66 },
  wall_stairs: { artWidthScale: 1.58, apronWidthScale: 0.94, apronDepthScale: 0.62 },
});

const BD_MINIMUM_HUMAN_HEIGHTS = Object.freeze({
  town_center: 3.25,
  house: 2.35,
  english_cottage: 2.35,
  english_townhouse: 2.75,
  english_mansion: 3,
  spooky_house: 3,
  mill: 2.35,
  lumber_camp: 2.35,
  mine: 2.35,
  marketplace: 3,
  barracks: 2.8,
  dairy_barn: 2.35,
  stable: 2.8,
  foundry: 2.8,
  tower: 4,
  castle: 5,
  school: 3.5,
  pool: 0.8,
  beach: 1.5,
  park: 1.8,
  playground: 1.5,
  wall_stairs: 1.4,
});

const BD_NATION_MINIMUM_HUMAN_HEIGHTS = Object.freeze({
  // Keep the single-storey stable level with the barracks roofline.
  england: Object.freeze({ castle: 8.3, stable: 3.1, barracks: 2.9 }),
  starwars: Object.freeze({
    // The StarWars village uses broad cinematic silhouettes with very small
    // painted doors and vents. Give that faction a taller human yardstick so
    // soldiers read as people standing beside real structures, not peers of
    // the buildings themselves.
    town_center: 5.55,
    house: 3.45,
    mill: 3.55,
    lumber_camp: 3.55,
    mine: 3.55,
    barracks: 4.15,
    stable: 4.15,
    foundry: 4.25,
    tower: 5.15,
    castle: 8.60,
  }),
});

const BD_NATION_PRESENTATION_SCALE = Object.freeze({
  // Themed architecture used to receive one blanket reduction. That flattened
  // its hierarchy: a cottage, utility shed and tower all lost the same share
  // of their stature even though only the monumental pieces needed restraint.
  // Role-specific factors keep allied settlements readable beside normal-size
  // workers while preventing the castle and Town Center from swallowing the
  // battlefield.
  // Retain the original English housing lot for pathfinding and placement.
  england: Object.freeze({ house: 1.42 }),
  hogwarts: Object.freeze({
    default: 0.90,
    town_center: 0.86,
    house: 0.92,
    mill: 0.92,
    lumber_camp: 0.92,
    mine: 0.92,
    barracks: 0.90,
    stable: 0.90,
    foundry: 0.90,
    tower: 1,
    castle: 0.86,
    school: 0.86,
    pool: 0.90,
    beach: 0.90,
  }),
  starwars: Object.freeze({
    default: 0.92,
    town_center: 0.88,
    house: 0.94,
    mill: 0.94,
    lumber_camp: 0.94,
    mine: 0.94,
    barracks: 0.92,
    stable: 0.92,
    foundry: 0.92,
    tower: 1,
    castle: 0.88,
  }),
});

// Ground registration for the English fortress master. The side bastions
// reach the canvas edges. Their contact lines span the bottom quarter.
const ENGLISH_CASTLE_ART = Object.freeze({ width: 1327, height: 1185, baseV: britishLots.castle[1] });

function getBuildingPresentation(type, def = BUILDING_TYPES[type], nation = null) {
  if (!def) return null;
  const profile = BD_BUILDING_PRESENTATION[type] || {
    artWidthScale: 1.4, apronWidthScale: 0.76, apronDepthScale: 0.48,
  };
  const nationProfile = BD_NATION_PRESENTATION_SCALE[nation];
  const nationScale = nationProfile?.[type] ?? nationProfile?.default ?? 1;
  // Sockets, stairs and defending troops all use these modules in world units.
  const visualScale = def.fortification || def.wallAttachment
    ? 1 : Math.max(1, (def.visualScale || 1) * nationScale);
  const circus = nation === 'nightmare_circus' && CIRCUS_BUILDINGS[type];
  const frontier = portModel(nation, type);
  const british = nation === 'england' && britishLots[type];
  const villageWidth = british?.[0] || circus?.width || frontier?.width || (nation === 'ottoman' && ottomanWidth(type));
  const artWidth = villageWidth ? villageWidth / visualScale : def.w * profile.artWidthScale;
  const minimumHumanHeights = BD_NATION_MINIMUM_HUMAN_HEIGHTS[nation]?.[type]
    ?? BD_MINIMUM_HUMAN_HEIGHTS[type] ?? 0;
  const minimumDisplayHeight = minimumHumanHeights * BUILDING_HUMAN_REFERENCE_HEIGHT;
  const englishCastle = nation === 'england' && type === 'castle';
  const aspect = englishCastle ? ENGLISH_CASTLE_ART.width / ENGLISH_CASTLE_ART.height
    : frontier ? frontier.w / frontier.h : 0;
  const scaledArtWidth = Math.max(artWidth * visualScale, minimumDisplayHeight * aspect);
  // The facade faces the camera. A round, map-fixed footprint contains its
  // masonry at every bearing without changing simulation geometry on a turn.
  const registeredCastle = englishCastle || (nation === 'ottoman' && type === 'castle');
  const groundRadius = frontier || registeredCastle ? scaledArtWidth * 0.5 : 0;
  const plazaProfile = {
    radiusW: nation === 'starwars' ? 0.585 : nation === 'hogwarts' ? 0.60 : 0.56,
    radiusH: nation === 'starwars' ? 0.36 : nation === 'hogwarts' ? 0.39 : 0.36,
    footprintW: nation === 'hogwarts' ? 1.28 : 1.20,
    footprintH: nation === 'hogwarts' ? 0.82 : 0.76,
  };
  const apronRx = Math.max(
    def.w * profile.apronWidthScale,
    def.w * plazaProfile.footprintW,
    scaledArtWidth * (registeredCastle ? 0.63 : plazaProfile.radiusW),
  );
  const apronRy = Math.max(
    def.h * profile.apronDepthScale,
    def.h * plazaProfile.footprintH,
    scaledArtWidth * plazaProfile.radiusH,
  );
  return {
    visualScale,
    nation,
    artWidth,
    displayArtWidth: artWidth * visualScale,
    // Preserve existing worker access when a painted facade changes width.
    footprintWidth: circus || british ? def.w * profile.artWidthScale * visualScale : artWidth * visualScale,
    groundRadius,
    minimumHumanHeights,
    minimumDisplayHeight,
    apronRx,
    apronRy,
    // The selection footprint is the shared visual centre of the structure
    // and its courtyard. Keeping this in the presentation contract prevents
    // production sprites and procedural painters from independently anchoring
    // paving to their front wall, which leaves most bricks below the building.
    pavingCenterY: groundRadius || villageWidth ? 0 : def.h * 0.22,
  };
}

function bdBuildingGroundProfile(building, nation, presentation) {
  const circus = circusProfile(building, nation);
  if (circus) return circus;
  if (nation === 'england' && britishLots[building.type]) {
    const sprite = getFacadeDamageSprite(building, nation);
    if (!sprite?.facade) return null;
    const { top, h, w } = sprite.facade;
    const scale = presentation.visualScale;
    return { top: top * scale, depth: (top + h) * 2 * scale, width: w * scale, centerX: 0, centerY: 0 };
  }
  const model = portModel(nation, building.type);
  if (model) {
    const height = presentation.groundRadius * 2 * model.h / model.w;
    return { top: -model.base * height, depth: (1 - model.base) * height * 2 };
  }
  if (nation === 'hogwarts') return getHogwartsBuildingGroundProfile(building);
  if (nation !== 'ottoman' || !ottomanBase(building.type)) return null;
  const frame = getOttomanFrame(building);
  if (!frame) return null;
  const scale = presentation.visualScale;
  return {
    top: frame.top * scale, depth: (frame.top + frame.h) * 2 * scale,
    centerX: 0, centerY: 0, width: frame.w * scale,
  };
}

// A billboard can present its long side in any world direction. Reserve the
// swept courtyard radius for scenery even before its masonry is complete.
export function castleCourtRadius(building, sides) {
  const nation = building.nation || sides?.[building.side]?.nation;
  if (building.type !== 'castle' || (nation !== 'england' && nation !== 'ottoman')) return 0;
  return getBuildingPresentation('castle', BUILDING_TYPES.castle, nation).apronRx;
}

function bdProductionSourceRect(nation, type, naturalWidth, naturalHeight) {
  // The restored observatory uses the same registration canvas at double
  // resolution. Keep its crop in design pixels for either source density.
  if (nation === 'hogwarts' && type === 'tower') {
    const [x, y, w, h] = BD_BUILDING_SOURCE_RECT_BY_NATION.hogwarts.tower;
    return { x: x * naturalWidth / 378, y: y * naturalHeight / 465,
      width: w * naturalWidth / 378, height: h * naturalHeight / 465 };
  }
  const requested = BD_BUILDING_SOURCE_RECT_BY_NATION[nation]?.[type]
    || [0, 0, naturalWidth, naturalHeight];
  const x = bdClamp(requested[0], 0, naturalWidth);
  const y = bdClamp(requested[1], 0, naturalHeight);
  const width = bdClamp(requested[2], 1, naturalWidth - x);
  const height = bdClamp(requested[3], 1, naturalHeight - y);
  return { x, y, width, height };
}

/**
 * Visible painted size after transparent-canvas trimming and role scaling.
 * Keeping this calculation public gives tests and future asset passes the
 * exact same contract as the renderer instead of comparing gameplay radii to
 * image files by eye.
 */
function getProductionBuildingVisibleSize(type, nation, naturalWidth, naturalHeight) {
  const def = BUILDING_TYPES[type];
  if (!def || !(naturalWidth > 0) || !(naturalHeight > 0)) return null;
  const source = bdProductionSourceRect(nation, type, naturalWidth, naturalHeight);
  const presentation = getBuildingPresentation(type, def, nation);
  const model = portModel(nation, type);
  const aspect = model ? model.h / model.w : source.height / source.width
    + (type === 'tower' ? nation === 'england' ? towerRise : nation === 'ottoman' ? TOWER_RISE : 0 : 0);
  // The maker shop is a square cutout. Keep its original wide lot for
  // placement and route finding, with room for the outdoor display.
  const displayWidth = Math.max(
    nation === 'hogwarts' && type === 'printer_shop' ? presentation.displayArtWidth * .70 : presentation.displayArtWidth,
    presentation.minimumDisplayHeight / aspect,
  );
  return {
    width: displayWidth,
    height: displayWidth * aspect,
    unscaledWidth: displayWidth / presentation.visualScale,
    unscaledHeight: displayWidth * aspect / presentation.visualScale,
    minimumDisplayHeight: presentation.minimumDisplayHeight,
    humanHeightRatio: displayWidth * aspect / BUILDING_HUMAN_REFERENCE_HEIGHT,
    sourceRect: source,
  };
}

// The base of a painted building occupies only part of its image. The first
// pair records the authored canvas size. The next three values describe the
// back, front and width of the masonry at ground level, in the cropped image.
// The final pair marks the road end at the outer sill, gate, or dock.
const BD_HOGWARTS_GROUND = Object.freeze({
  town_center: [899, 970, 0.820, 0.984, 0.98, 0.429, 0.984],
  house:       [670, 848, 0.759, 0.941, 0.70, 0.445, 0.928],
  hogwartsGabledApothecary: [670, 848, 0.774, 0.943, 0.66, 0.669, 0.922],
  hogwartsTurretHouse:      [670, 848, 0.771, 0.958, 0.66, 0.601, 0.945],
  mill:        [512, 512, 0.683, 0.951, 0.88, 0.222, 0.912],
  lumber_camp: [512, 512, 0.691, 0.950, 0.91, 0.497, 0.936],
  mine:        [512, 512, 0.690, 0.947, 0.94, 0.594, 0.928],
  // The street meets the gap between the training-yard piers, in front of the hall.
  barracks:    [1536, 1024, 0.604, 0.998, 0.985, 0.181, 0.886],
  stable:      [512, 512, 0.735, 0.966, 0.92, 0.425, 0.924],
  foundry:     [512, 512, 0.732, 0.969, 0.91, 0.492, 0.961],
  tower:       [756, 930, 0.912, 0.984, 0.54, 0.473, 0.968],
  // The street lands at the centre of the gatehouse's lowest stair.
  castle:     [1448, 1086, 0.595, 0.995, 0.994, 414 / 1448, 1039 / 1086],
  school:     [1152, 635, 0.660, 0.989, 0.98, 0.130, 0.965],
  // The path meets the lowest tread on the near-right side of the bathhouse.
  pool:        [1414, 1134, 0.550, 0.993, 0.986, 0.748, 0.915],
  // The shore path meets the lowest land-side stair, to the right of the slip.
  beach:       [1434, 1154, 0.584, 0.979, 0.90, 1089 / 1434, 858 / 1154],
  park:        [512, 490, 0.416, 0.937, 0.91, 0.425, 0.926],
  hogwartsParkOasis: [512, 490, 0.440, 0.962, 0.91, 0.425, 0.949],
  hogwartsParkAlpine: [512, 490, 0.440, 0.972, 0.91, 0.445, 0.963],
  // The courtyard opens between the two limestone piers at the near right.
  playground:  [1448, 1086, 0.475, 0.962, 0.985, 0.692, 0.928],
  printer_shop:[512, 512, 0.720, 0.964, 0.85, 0.713, 0.944],
});

const bdHogwartsGroundProfiles = new Map();
export function getHogwartsBuildingGroundProfile(buildingOrType, artKey) {
  const building = typeof buildingOrType === 'object' ? buildingOrType : null;
  const type = building ? building.type : buildingOrType;
  if (building && (type === 'house' || type === 'park')) {
    artKey = getBuildingProductionArtSpec('hogwarts', type, bdVisualVariant(building, 'hogwarts'))?.key;
  }
  const key = BD_HOGWARTS_GROUND[artKey] ? artKey : type;
  if (bdHogwartsGroundProfiles.has(key)) return bdHogwartsGroundProfiles.get(key);
  const registration = BD_HOGWARTS_GROUND[key];
  if (!registration) return null;
  const [canvasW, canvasH, back, front, baseWidth, doorU, doorV] = registration;
  const visible = getProductionBuildingVisibleSize(type, 'hogwarts', canvasW, canvasH);
  const baseV = (back + front) * 0.5;
  const profile = Object.freeze({
    centerX: 0, centerY: 0,
    width: visible.width * baseWidth, depth: visible.height * (front - back),
    doorX: visible.width * (doorU - 0.5), doorY: visible.height * (doorV - baseV),
    top: -visible.height * baseV, baseV,
  });
  bdHogwartsGroundProfiles.set(key, profile);
  return profile;
}

export function getHogwartsBuildingFacing(type, placementRotation = 0, cameraRotation = 0) {
  if (!BD_HOGWARTS_GROUND[type]) return 1;
  // A single painted three-quarter elevation has two usable facings. Change
  // its handedness as the camera crosses the diagonal, keeping its roof upright.
  const angle = (placementRotation || 0) + (cameraRotation || 0);
  return Math.cos(angle) - Math.sin(angle) < 0 ? -1 : 1;
}

export function getFacadeDamageSprite(building, nation) {
  if (!(nation === 'england' && britishLots[building.type])
    && !portModel(nation, building.type)
    && !(nation === 'hogwarts' && BD_HOGWARTS_GROUND[building.type])) return null;
  const variant = bdVisualVariant(building, nation);
  const hp = building.complete === false ? 1 : building.hp / Math.max(1, building.maxHp);
  return bdBuildingSprite(building.type, BUILDING_TYPES[building.type], building.side,
    nation, NATIONS[nation].roof, variant, hp < 0.30 ? 2 : hp < 0.66 ? 1 : 0, 0);
}

export function facadeFacing(rotation, cameraRotation) {
  return Math.cos((rotation || 0) + (cameraRotation || 0)) < -0.001 ? -1 : 1;
}

// Painted muzzle centres in the original 1327 × 1185 English castle image.
// Each flank has two bastion ports and one high gun beside the royal crest.
const ENGLISH_CASTLE_GUNS = [
  [[234, 958], [599, 333], [395, 965]],
  [[1151, 871], [894, 300], [1002, 1016]],
];
const castleArtSize = getProductionBuildingVisibleSize('castle', 'england',
  ENGLISH_CASTLE_ART.width, ENGLISH_CASTLE_ART.height);

export function englishCastleMuzzle(shot, rotation) {
  const cos = Math.cos(rotation), sin = Math.sin(rotation);
  const facing = facadeFacing(shot.castleRotation, rotation);
  const across = (shot.tx - shot.sx) * cos - (shot.ty - shot.sy) * sin;
  const guns = ENGLISH_CASTLE_GUNS[across * facing >= 0 ? 1 : 0];
  const [u, v] = guns[shot.englishPort % guns.length];
  const x = (u / ENGLISH_CASTLE_ART.width - 0.5) * castleArtSize.width * facing;
  const y = (v / ENGLISH_CASTLE_ART.height - ENGLISH_CASTLE_ART.baseV) * castleArtSize.height;
  // Invert the camera turn, just as drawBuilding does for the facade.
  return { x: shot.sx + cos * x + sin * y, y: shot.sy - sin * x + cos * y };
}

function bdApplyBuildingArtTransform(g, building, nation, presentation, cameraRotation) {
  const scale = presentation?.visualScale || 1;
  if (nation === 'ottoman' && ottomanBase(building.type)) {
    g.scale(ottomanFacing(building.rotation, cameraRotation) * scale, scale);
    return;
  }
  if (presentation?.groundRadius || circusProfile(building, nation) || (nation === 'england' && britishLots[building.type])) {
    const facing = facadeFacing(building.rotation, cameraRotation);
    g.scale(facing * scale, scale);
    return;
  }
  if (nation === 'hogwarts' && BD_HOGWARTS_GROUND[building.type]) {
    g.scale(getHogwartsBuildingFacing(building.type, building.rotation, cameraRotation) * scale, scale);
    return;
  }
  if (!isFortificationType(building.type) && building.type !== 'wall_stairs' && building.rotation) {
    g.rotate(building.rotation);
  }
  if (scale !== 1) {
    const ground = bdVisualGroundY(building);
    g.translate(0, ground);
    g.scale(scale, scale);
    g.translate(0, -ground);
  }
}

function getBuildingConstructionArtWidth(type, nation, naturalWidth, naturalHeight) {
  const def = BUILDING_TYPES[type];
  if (!def) return 0;
  const visible = getProductionBuildingVisibleSize(type, nation, naturalWidth, naturalHeight);
  const targetWidth = visible?.unscaledWidth || getBuildingPresentation(type, def, nation).artWidth;
  return Math.max(def.w * 1.12, targetWidth * 1.04);
}

function bdVisualGroundY(building) {
  if (building.type === 'gate') return building.h * 0.52 + 11;
  if (isWallSegmentType(building.type)) return building.h * 0.52 + 8;
  return building.h * 0.48 + 8;
}

const BD_ARCHITECTURE_SHEET_COLUMNS = 2;
const BD_ARCHITECTURE_SHEET_ROWS = 2;

function bdArchitectureSheetCell(image, index) {
  const width = image.naturalWidth / BD_ARCHITECTURE_SHEET_COLUMNS;
  const height = image.naturalHeight / BD_ARCHITECTURE_SHEET_ROWS;
  return {
    sx: (index % BD_ARCHITECTURE_SHEET_COLUMNS) * width,
    sy: Math.floor(index / BD_ARCHITECTURE_SHEET_COLUMNS) * height,
    sw: width,
    sh: height,
  };
}

function bdConstructionArtFrame(progress) {
  const position = bdClamp(progress, 0, 1) * 4;
  const from = Math.min(3, Math.floor(position));
  const to = Math.min(3, from + 1);
  // Keep one physical site fully opaque for most of each quarter. The short
  // handoff at its end prevents a pop without creating a ghosted double
  // building from two structurally different stages.
  const rawMix = bdClamp(((position - Math.floor(position)) - 0.74) / 0.26, 0, 1);
  const mix = rawMix * rawMix * (3 - 2 * rawMix);
  return { from, to, mix };
}

function bdDrawArchitectureCell(g, image, index, x, y, width, height, alpha, mirror) {
  const cell = bdArchitectureSheetCell(image, index);
  g.save();
  g.globalAlpha *= alpha == null ? 1 : alpha;
  if (mirror) {
    g.translate(x + width, 0);
    g.scale(-1, 1);
    g.drawImage(image, cell.sx, cell.sy, cell.sw, cell.sh, 0, y, width, height);
  } else {
    g.drawImage(image, cell.sx, cell.sy, cell.sw, cell.sh, x, y, width, height);
  }
  g.restore();
}

function bdDrawHorizontalSheetCell(g, image, index, x, y, width, height, alpha, mirror) {
  const cellWidth = image.naturalWidth / 2;
  g.save();
  g.globalAlpha *= alpha == null ? 1 : alpha;
  if (mirror) {
    g.translate(x + width, 0);
    g.scale(-1, 1);
    g.drawImage(image, index * cellWidth, 0, cellWidth, image.naturalHeight,
      0, y, width, height);
  } else {
    g.drawImage(image, index * cellWidth, 0, cellWidth, image.naturalHeight,
      x, y, width, height);
  }
  g.restore();
}

function bdTargetConstructionArtWidth(building, nation) {
  const variant = bdVisualVariant(building, nation);
  const completedSpec = getBuildingProductionArtSpec(nation, building.type, variant);
  const completedImage = completedSpec ? getProductionArt(completedSpec.key) : null;
  return getBuildingConstructionArtWidth(
    building.type,
    nation,
    completedImage?.naturalWidth || 0,
    completedImage?.naturalHeight || 0,
  );
}

function bdConstructionSheetLayout(building, nation) {
  const artWidth = bdTargetConstructionArtWidth(building, nation);
  return { artWidth, top: bdConstructionSheetTop(building, nation, artWidth) };
}

function bdDrawConstructionSheet(g, image, building, nation, alpha) {
  const { artWidth, top } = bdConstructionSheetLayout(building, nation);
  const frame = bdConstructionArtFrame(building.progress);
  const opacity = alpha == null ? 1 : alpha;
  bdDrawArchitectureCell(g, image, frame.from, -artWidth / 2, top,
    artWidth, artWidth, (1 - frame.mix) * opacity, false);
  if (frame.to !== frame.from && frame.mix > 0.001) {
    bdDrawArchitectureCell(g, image, frame.to, -artWidth / 2, top,
      artWidth, artWidth, frame.mix * opacity, false);
  }
}

function bdConstructionSheetTop(building, nation, artWidth) {
  const presentation = getBuildingPresentation(building.type, undefined, nation);
  const profile = bdBuildingGroundProfile(building, nation, presentation);
  const ground = profile
    ? profile.depth * 0.5 / presentation.visualScale
    : building.h * 0.46 + 15;
  return ground - artWidth * 0.89;
}

export function usesFixedFortificationFrameArt(building) {
  return !Number.isFinite(normalizeFortificationOrientation(building?.orientation));
}

const fortificationProfiles = new WeakMap();

export function getFortificationRenderProfile(building, world, includeIncomplete = false) {
  // Real battles increment the scene revision on construction, conversion,
  // completion and destruction. A preview without a version is cheap to compute
  // directly and can mutate freely while the pointer is moving.
  let cache;
  if (world && Number.isFinite(world.navigationVersion) && building?.id != null) {
    let entry = fortificationProfiles.get(world);
    if (!entry || entry.version !== world.navigationVersion
      || entry.buildings !== world.buildings || entry.count !== world.buildings.length) {
      entry = { version: world.navigationVersion, buildings: world.buildings,
        count: world.buildings.length, complete: new WeakMap(), foundations: new WeakMap() };
      fortificationProfiles.set(world, entry);
    }
    cache = includeIncomplete ? entry.foundations : entry.complete;
    const existing = cache.get(building);
    if (existing) return existing;
  }
  const topology = classifyWallKitTopology(building, world, { includeIncomplete });
  if (topology && isWallSegmentType(building.type)) {
    // Only the near parapet is removed at each real stair head. The building
    // revision invalidates this profile when a landing opens or disappears.
    topology.stairOpenings = (world?.buildings || []).filter(stair =>
      stair.alive && stair.complete && stair.type === 'wall_stairs' && stair.wallId === building.id)
      .map(stairOpening);
  }
  const joinedEnds = topology?.joinedEnds || [false, false];
  const nation = world?.sides?.[building?.side]?.nation;
  const connectedWall = isWallSegmentType(building?.type) && joinedEnds.some(Boolean);
  const uv = wallKitWorldUvOrigin(building);
  const profile = {
    joinedEnds,
    topology,
    worldUvAlong: uv.along,
    // Every faction and every orientation now uses the connected renderer.
    // A fixed sheet cannot preserve physical inside/outside faces through a
    // bend, gate or camera turn, and was the reason old saved Ottoman walls
    // could visibly fall back to the previous pale/cartoonish art.
    useProductionFrame: false,
    interiorSide: fortificationInteriorSide(world, building),
    nation: nation === 'ottoman' ? 'ottoman' : 'england',
    connectedWall,
    pieceId: topology?.pieceId || null,
  };
  cache?.set(building, profile);
  return profile;
}

export function quantizeFortificationVisualOrientation(orientation) {
  const normalized = normalizeFortificationOrientation(orientation);
  if (!Number.isFinite(normalized)) return normalized;
  // A connected curtain must paint on the exact axis used by its gameplay
  // sockets. Even fine angle bins move the two rendered ends to opposite sides
  // of their shared endpoint, which becomes a bright slit at close zoom.
  // Six decimals keeps cache keys stable while limiting endpoint drift to far
  // below one source pixel at the longest fortification module length.
  return Math.round(normalized * 1e6) / 1e6;
}

export function getFortificationStampLayerProfile(type, joinedEnds = [false, false]) {
  const connectedWall = isFortificationType(type) && joinedEnds.some(Boolean);
  return {
    drawGrounding: !connectedWall,
    drawSilhouetteLining: !connectedWall,
  };
}

/**
 * Production buildings use pre-rendered sources rather than the general
 * material-lining pipeline. Passing this art through bdPassLining or the hard
 * gallery-light bands would destroy the sub-pixel masonry, glazing and carved
 * stone detail that the authored assets supply.
 */
function bdPaintProductionDamage(g, left, top, imageW, imageH, damageStage, seed) {
  if (!damageStage) return;
  const rr = bdRnd(seed ^ (damageStage * 0x45d9f3b));
  g.save();
  g.globalCompositeOperation = 'source-atop';
  for (let i = 0; i < damageStage + 1; i++) {
    const x = rr(left + imageW * 0.14, left + imageW * 0.86);
    const y = rr(top + imageH * 0.22, top + imageH * 0.76);
    const radius = rr(9, 18) * damageStage;
    const soot = g.createRadialGradient(x, y, 0, x, y, radius);
    soot.addColorStop(0, `rgba(27,24,26,${damageStage === 1 ? 0.24 : 0.42})`);
    soot.addColorStop(1, 'rgba(27,24,26,0)');
    g.fillStyle = soot;
    g.beginPath();
    g.ellipse(x, y, radius, radius * 0.62, rr(-0.35, 0.35), 0, BD_TAU);
    g.fill();
  }
  g.strokeStyle = bdShadow(damageStage === 1 ? 0.48 : 0.68);
  g.lineWidth = damageStage === 1 ? 0.48 : 0.72;
  for (let i = 0; i < damageStage * 3; i++) {
    let x = rr(left + imageW * 0.20, left + imageW * 0.80);
    let y = rr(top + imageH * 0.48, top + imageH * 0.82);
    g.beginPath();
    g.moveTo(x, y);
    for (let k = 0; k < 4; k++) {
      x += rr(-3.2, 3.2);
      y += rr(2.0, 5.0);
      g.lineTo(x, y);
    }
    g.stroke();
  }
  g.restore();
}

/** Courtyards share their world-space footprint with road endpoints. They are
 * drawn below every standing object, independent of a building's art scale. */
export function drawBuildingCourtyard(g, node) {
  const key = [node.type, node.nation, node.side, node.rx, node.ry].join('|');
  let sprite = bdCourtyardCache.get(key);
  if (!sprite) {
    const width = Math.ceil(node.rx * 2.55);
    const height = Math.ceil(node.ry * 2.55);
    const box = [-width / 2, -height / 2, width, height];
    const seed = 1 + Math.round(node.rx * 71 + node.ry * 131);
    sprite = bdBake(box, 2, ctx => {
      bdPassGroundApron(ctx, 0, 0, node.rx, (BD_SIDE[node.side] || BD_SIDE[0]).rim, {
        ry: node.ry, seed, nation: node.nation,
      });
    });
    bdCourtyardCache.set(key, sprite);
  }
  g.save();
  g.translate(node.x, node.y);
  if (node.pavingAngle) g.rotate(node.pavingAngle);
  g.drawImage(sprite.c, sprite.x, sprite.y, sprite.w, sprite.h);
  g.restore();
}

// Project the painted roofline onto the ground. Work on a small alpha mask
// once per bake so fine spires and chimneys cast the same light as the facade.
function bdProductionShadow(g, image, source, width, height, bottom) {
  const mask = document.createElement('canvas');
  mask.width = Math.max(1, Math.ceil(width));
  mask.height = Math.max(1, Math.ceil(height));
  const m = mask.getContext('2d');
  m.drawImage(image, source.x, source.y, source.width, source.height,
    0, 0, mask.width, mask.height);
  m.globalCompositeOperation = 'source-in';
  m.fillStyle = '#272a31';
  m.fillRect(0, 0, mask.width, mask.height);

  g.save();
  g.translate(0, bottom - height * 0.065);
  g.transform(0.91, 0, -0.38, -0.16, 0, 0);
  g.globalAlpha = 0.24;
  g.drawImage(mask, -width / 2, -height, width, height);
  g.restore();
}

// Small rectangular kitchen plots sit in the same three-quarter perspective
// as the houses. Earth shows between herbs, flowers and the timber edging.
function bdKitchenGarden(g, cx, y, width, seed) {
  const rr = bdRnd(seed);
  const depth = width * 0.28;
  const skew = depth * 0.88;
  g.save();
  g.translate(cx, y);
  g.transform(1, 0.15, -skew / depth, 0.62, 0, 0);
  g.fillStyle = '#453e32';
  g.fillRect(-width / 2 + 0.7, -depth / 2 + 1.6, width, depth);
  g.fillStyle = '#8b7760';
  g.fillRect(-width / 2, -depth / 2, width, depth);
  g.fillStyle = '#43392e';
  g.fillRect(-width / 2 + 0.85, -depth / 2 + 0.8, width - 1.7, depth - 1.6);
  const leaves = ['#59633c', '#687442', '#7b854e', '#86905d', '#485836'];
  for (let row = 0; row < 2; row++) {
    for (let x = -width * 0.40; x <= width * 0.42; x += 2.25) {
      const bedY = (row - 0.5) * depth * 0.40 + rr(-0.42, 0.42);
      g.fillStyle = leaves[Math.floor(rr(0, leaves.length))];
      g.beginPath();
      g.ellipse(x, bedY, rr(1.05, 1.55), rr(1.45, 2.25), rr(-0.95, 0.95), 0, BD_TAU);
      g.fill();
      if (rr(0, 1) > 0.34) {
        g.fillStyle = rr(0, 1) > 0.5 ? '#c2ae73' : '#c4c0a3';
        g.beginPath(); g.arc(x - 0.22, bedY - 1.12, 0.50, 0, BD_TAU); g.fill();
      }
    }
  }
  g.restore();
}

function bdMarketStall(g, cx, y, seed) {
  const rr = bdRnd(seed);
  const timber = bdRamp('#6d543a');
  const linen = ['#bcaa8a', '#8b5946', '#c1b296', '#925f4c', '#c7ba9c', '#8c5949'];
  g.save(); g.translate(cx, y);
  bdContactShadow(g, 0, 0, 14, 12, 0.70);
  bdBeam(g, timber, -11, -3, -11, -16, 1.1);
  bdBeam(g, timber, 10, -1, 10, -14, 1.1);
  bdPoly(g, [-12, -7, 8, -5, 14, -9, -6, -11], timber, { litW: 0.5 });
  bdPoly(g, [-12, -7, 8, -5, 8, 0, -12, -2], timber, { litW: 0.5 });
  bdPoly(g, [8, -5, 14, -9, 14, -4, 8, 0], bdRamp('#584733'), { litW: 0.4 });
  for (let i = 0; i < 22; i++) {
    const t = rr(0, 1), depth = rr(0, 1);
    const x = -10 + 17 * t + 4 * depth, yy = -7.4 + 2 * t - 3.4 * depth;
    g.fillStyle = t < 0.33 ? '#a7794c' : t < 0.65 ? '#939254' : '#8c5440';
    g.beginPath(); g.ellipse(x, yy, 0.83, 0.70, 0, 0, BD_TAU); g.fill();
  }
  // The valance follows the front beam, with a slight sag between uprights.
  for (let i = 0; i < linen.length; i++) {
    const x = -14 + i * 3.8, dy = i * 0.34;
    g.fillStyle = linen[i];
    g.beginPath(); g.moveTo(x + 7, -21 + dy); g.lineTo(x + 10.9, -20.65 + dy);
    g.lineTo(x + 3.9, -15.6 + dy); g.lineTo(x + 3.8, -13.5 + dy);
    g.quadraticCurveTo(x + 1.6, -12.7 + dy, x, -14 + dy);
    g.lineTo(x, -16 + dy); g.closePath(); g.fill();
  }
  bdBeam(g, timber, -12, -15.4, -12, 0.2, 0.85);
  bdBeam(g, timber, 8.1, -13.6, 8.1, 2.1, 0.85);
  g.restore();
}

// Leave the centre of the forecourt unobstructed. At the scale of these
// miniatures a trough, flowerbed or cart gives the doorway a human measure.
function bdProductionYard(g, type, nation, width, bottom, seed) {
  if (nation !== 'england' && nation !== 'ottoman') return;
  const left = -width * 0.38, right = width * 0.36;
  const y = bottom + 2;
  switch (type) {
    case 'town_center':
    case 'english_mansion':
      bdKitchenGarden(g, left, y, 23, seed);
      bdKitchenGarden(g, right, y, 23, seed + 17);
      break;
    case 'house':
    case 'english_townhouse':
    case 'english_cottage':
      bdKitchenGarden(g, right, y + 1, 19, seed);
      bdBarrel(g, left, y - 2, 4.4, 6.6);
      break;
    case 'mill':
      bdSack(g, right, y, 6, 8, seed);
      bdSack(g, right + 4.5, y + 1, 5.5, 6, seed + 1);
      break;
    case 'lumber_camp':
      bdLogPile(g, right, y, 15, 3, seed);
      break;
    case 'stable':
      // The English stable has a stone trough built into its front wall.
      if (nation === 'ottoman') bdTrough(g, left + 12, y + 1, 15);
      break;
    case 'marketplace':
      bdMarketStall(g, left, y + 1, seed);
      bdCart(g, right - 12, y + 3, 0.42, seed);
      bdCrate(g, right, y, 8, 6, seed + 1);
      bdBarrel(g, right + 7, y + 1, 6, 9);
      break;
    case 'foundry':
      bdToolRack(g, right, y, 0.47);
      break;
  }
}

// Flue centres measured in the source artwork. Smoke comes from the same roof
// even when the rendering scale changes between building types.
const BD_FLUES = {
  starwarsHouse: [.668, .147], starwarsFoundry: [.72, .008],
  circusHouse: [0.67, 0.024], circusFoundry: [0.59, 0.014],
  hogwartsHouse: [0.253, 0.073], hogwartsGabledApothecary: [0.740, 0.055],
  hogwartsTurretHouse: [0.731, 0.073], hogwartsTownCenter: [0.845, 0.430],
  hogwartsLumberCamp: [0.234, 0.061], hogwartsFoundry: [0.225, 0.021],
  hogwartsPrinterShop: [0.221, 0.043], hogwartsBarracks: [0.230, 0.020],
  hogwartsBeach: [0.764, 0.187],
  englishMansion: [.742,.116], englishSpookyHouse: [.592,.154], englishLumberCamp: [.867,.202],
  englishMarketplace: [.769,.206], englishBarracks: [.235,.031],
  englishHouse: [0.833, 0.029], englishCottage: [0.182, 0.052],
  englishTownhouse: [0.300, 0.013], englishFoundry: [0.572, 0.017],
  englishGabledHouse: [0.651, 0.031], englishAshlarHouse: [0.723, 0.030],
  ottomanHouse: [0.247, 0.047], ottomanFoundry: [0.544, 0.036],
  ottomanMerchantHouse: [0.773, 0.036], ottomanMine: [0.332, 0.057], ottomanBath: [0.807, 0.15],
};

let hearthSmoke = null;
function bdDrawHearthSmoke(g, flue, time, id) {
  if (!hearthSmoke) {
    hearthSmoke = bdBake([-1, -1, 2, 2], 24, c => {
      const cloud = c.createRadialGradient(-0.14, -0.18, 0.05, 0, 0, 1);
      cloud.addColorStop(0, 'rgba(193,187,172,0.88)');
      cloud.addColorStop(0.42, 'rgba(152,151,142,0.64)');
      cloud.addColorStop(1, 'rgba(129,133,130,0)');
      c.fillStyle = cloud;
      c.fillRect(-1, -1, 2, 2);
    }).c;
  }
  g.save();
  const phase = time * 0.38 + id * 0.287;
  for (let i = 0; i < 7; i++) {
    const age = (phase + i / 7) % 1;
    const width = flue.size * (0.07 + age * 0.25);
    const drift = age * age * flue.size * 0.81 + age * Math.sin(phase * 3 + age * 4);
    const x = flue.x + drift;
    const y = flue.y - age * flue.size;
    g.globalAlpha = 0.34 * Math.sin(Math.PI * age);
    g.drawImage(hearthSmoke, x - width, y - width * 0.78, 2 * width, width * 1.56);
  }
  g.restore();
}

function bdProductionBuildingSprite(type, def, image, artKey, nation, damageStage, seed) {
  const visible = getProductionBuildingVisibleSize(
    type,
    nation,
    image.naturalWidth,
    image.naturalHeight,
  );
  const source = visible.sourceRect;
  const imageW = visible.unscaledWidth;
  const imageH = visible.unscaledHeight;
  const circus = nation === 'nightmare_circus' && CIRCUS_BUILDINGS[type];
  const british = nation === 'england' && britishLots[type];
  const registration = british ? { baseV: british[1] }
    : nation === 'hogwarts' && getHogwartsBuildingGroundProfile(type, artKey);
  const baseV = circus?.baseV || registration?.baseV
    || (nation === 'ottoman' && ottomanBase(type))
    || (portModel(nation, type)?.base);
  const frontier = portModel(nation, type);
  const projected = british || circus || nation === 'hogwarts' || frontier;
  const bottom = baseV ? (1 - baseV) * imageH : def.h * 0.48 + 8;
  const left = -imageW / 2;
  const top = bottom - imageH;
  const boxLeft = left - 18;
  const boxRight = imageW * 0.5 + imageH * 0.38 + 10;
  const boxBottom = bottom + Math.max(24, imageH * 0.17);
  // Projected casts are separate terrain stamps. The facade atlas only needs
  // its antialiased fringe, even when a narrow tower casts a long shadow.
  const yard = british && ['town_center', 'english_mansion', 'house', 'english_townhouse',
    'english_cottage', 'mill', 'lumber_camp', 'marketplace', 'foundry'].includes(type);
  const box = projected ? [left - 2, top - 2, imageW + 4, imageH + (yard ? 15 : 4)]
    : [boxLeft, top - 18, boxRight - boxLeft, boxBottom - (top - 18)];

  const frame = nation === 'ottoman' && baseV ? {left, top, w:imageW, h:imageH} : null;
  const facade = (registration || frontier) && { artKey, left, top, w: imageW, h: imageH,
    sites: british ? britishSites[artKey] : frontier?.sites || frontierFireSites[artKey] };
  const sprite = bdBake(box, BD_SCALE, function (g) {
    if (british) {
      finishBritishArt(g, image, facade);
    } else if (frame && type === 'tower') {
      drawOttomanTower(g, image, source, left, top, imageW, imageH, bdRnd(seed));
    } else g.drawImage(
      image,
      source.x, source.y, source.width, source.height,
      left, top, imageW, imageH,
    );

    if (frame) {
      finishOttomanFacade(g, type, artKey, left, top, imageW, imageH, damageStage, bdRnd(seed));
      frame.sites = ottomanFireSites(g, box, BD_SCALE, frame);
    }

    // Damage remains cached with the sprite. Low-opacity soot and hairline
    // fractures preserve the pre-rendered material response instead of
    // replacing it with the procedural renderer's broad damage marks.
    bdPaintProductionDamage(g, left, top, imageW, imageH, damageStage, seed);
    if (nation === 'nightmare_circus' && damageStage) {
      g.save();
      g.globalCompositeOperation = 'source-atop';
      const char = g.createLinearGradient(0, top, 0, bottom);
      char.addColorStop(0, 'rgba(21,14,23,' + damageStage * 0.42 + ')');
      char.addColorStop(1, 'rgba(38,19,18,' + damageStage * 0.1 + ')');
      g.fillStyle = char;
      g.fillRect(left, top, imageW, imageH);
      g.restore();
    }
    if (facade && damageStage) bakeScorch(g, facade, damageStage);

    if (!projected) {
      g.save();
      g.globalCompositeOperation = 'destination-over';
      if (frame) bdContactShadow(g, 0, 0, imageW * .50, bottom * 1.48, .80);
      else bdContactShadow(g, 0, bottom - 8, def.w * 0.58, def.h * 0.54, 0.74);
      bdProductionShadow(g, image, source, imageW, imageH, bottom);
      g.restore();
    }

    if (!british || yard) bdProductionYard(g, type, nation, imageW, frame ? bottom * .77 : bottom, seed);
  });
  if (frame) sprite.ottoman = frame;
  if (projected) {
    if (facade) sprite.facade = facade;
    // Measure the finished profile when the top storeys or sails differ from the master.
    sprite.groundShadow = british && (type === 'tower' || type === 'mill')
      ? registerHogwartsShadow(sprite.c, { x: 0, y: 0, width: sprite.c.width, height: sprite.c.height },
        sprite.x, sprite.y, sprite.w, sprite.h, type)
      : registerHogwartsShadow(image, source, left, top, imageW, imageH, type, !!frontier);
    if (frontier) facade.courses = sprite.groundShadow.courses;
    if (artKey === 'hogwartsPlayground') sprite.playCourt = { left, top, width: imageW };
  }
  if (artKey === 'englishDairyBarn') {
    sprite.dairyPen = { x: left, y: top, w: imageW, h: imageH };
  }
  if (artKey === 'englishTownCenter') {
    // Foot of the mast sits on the masonry of the right-hand roof parapet.
    // Keep its socket in sprite coordinates for every scale and view transform.
    sprite.flag = { x: left + imageW * 0.838, y: top + imageH * 0.356, scale: imageW * 0.0043 };
  }
  const flue = BD_FLUES[artKey];
  if (flue) {
    sprite.flue = {
      x: left + imageW * flue[0], y: top + imageH * flue[1],
      size: imageH * (type === 'foundry' ? 0.29 : 0.25),
    };
  }
  return sprite;
}

function bdLoop(value) {
  return ((value % 1) + 1) % 1;
}

function bdLerp(a, b, t) {
  return a + (b - a) * t;
}

function bdEaseInOut(t) {
  return t * t * (3 - 2 * t);
}

function bdPlayPathPoint(points, progress) {
  const wrapped = bdLoop(progress);
  const scaled = wrapped * points.length;
  const index = Math.floor(scaled);
  const next = (index + 1) % points.length;
  const mix = bdEaseInOut(scaled - index);
  const a = points[index], b = points[next];
  return {
    x: bdLerp(a[0], b[0], mix),
    y: bdLerp(a[1], b[1], mix),
    facing: b[0] >= a[0] ? 1 : -1,
  };
}

export function getWizardPlaygroundChildLayout(worldTime = 0, buildingId = 0) {
  const t = Number(worldTime) || 0;
  const seed = (Number(buildingId) || 0) * 0.173;
  const chaseA = bdPlayPathPoint([
    [-44, 18], [-18, 5], [8, 15], [-3, 35], [-36, 34],
  ], t * 0.080 + seed);
  const chaseB = bdPlayPathPoint([
    [30, 8], [52, 20], [35, 40], [9, 32], [18, 12],
  ], t * 0.092 + seed + 0.42);
  const bridge = bdPlayPathPoint([
    [-14, -25], [14, -28], [38, -20], [7, -18],
  ], t * 0.052 + seed + 0.18);
  const sandbox = bdPlayPathPoint([
    [-8, 32], [8, 36], [19, 28], [4, 24],
  ], t * 0.060 + seed + 0.62);
  const slide = bdLoop(t * 0.105 + seed + 0.27);
  const slideEase = slide < 0.46
    ? slide / 0.46
    : bdEaseInOut((slide - 0.46) / 0.54);
  const slider = slide < 0.46
    ? { x: 43 - slideEase * 14, y: -18 + slideEase * 18, facing: -1 }
    : { x: 29 + slideEase * 23, y: 0 + slideEase * 24, facing: 1 };
  const swingPhase = Math.sin(t * 2.6 + seed * 11);
  const spinnerPhase = t * 1.8 + seed * 7;
  return [
    {
      id: 'chaser-girl', gender: 'girl', play: 'wand-chase',
      x: chaseA.x, y: chaseA.y, facing: chaseA.facing,
      robe: '#4a315f', trim: '#d8b457', hat: '#251c35',
      hair: '#6d4425', skin: '#c9936f', scale: 1.00,
      bob: Math.sin(t * 8.2 + seed) * 1.5, wandAngle: -0.65,
      sparkle: bdLoop(t * 0.9 + 0.10),
    },
    {
      id: 'chaser-boy', gender: 'boy', play: 'wand-chase',
      x: chaseB.x, y: chaseB.y, facing: chaseB.facing,
      robe: '#273f62', trim: '#bfcfe2', hat: '#1f2a3a',
      hair: '#2f2117', skin: '#d6a67e', scale: 0.98,
      bob: Math.sin(t * 8.8 + 1.7 + seed) * 1.45, wandAngle: -0.40,
      sparkle: bdLoop(t * 0.85 + 0.34),
    },
    {
      id: 'bridge-girl', gender: 'girl', play: 'rope-bridge',
      x: bridge.x, y: bridge.y, facing: bridge.facing,
      robe: '#31583f', trim: '#d8c96a', hat: '#223528',
      hair: '#8a6039', skin: '#b77b57', scale: 0.94,
      bob: Math.sin(t * 6.5 + 0.8) * 0.9, wandAngle: -0.95,
      sparkle: bdLoop(t * 0.72 + 0.56),
    },
    {
      id: 'slide-boy', gender: 'boy', play: 'slide',
      x: slider.x, y: slider.y, facing: slider.facing,
      robe: '#6a3b2b', trim: '#f0c878', hat: '#3b231f',
      hair: '#583823', skin: '#c68663', scale: 0.96,
      bob: slide < 0.46 ? Math.sin(slideEase * Math.PI) * 0.7
        : -Math.sin(slideEase * Math.PI) * 1.7,
      wandAngle: slide < 0.46 ? -1.0 : 0.35,
      sparkle: bdLoop(t * 1.12 + 0.72),
    },
    {
      id: 'swing-girl', gender: 'girl', play: 'swing',
      x: -54 + swingPhase * 2.2, y: 9 + Math.abs(swingPhase) * 6.8,
      facing: swingPhase >= 0 ? 1 : -1,
      robe: '#5f3147', trim: '#f0d6df', hat: '#332030',
      hair: '#3d271a', skin: '#a96f52', scale: 0.92,
      bob: -Math.abs(swingPhase) * 2.4, wandAngle: swingPhase * 0.55,
      swing: swingPhase, sparkle: bdLoop(t * 0.78 + 0.22),
    },
    {
      id: 'sandbox-boy', gender: 'boy', play: 'sandbox-spell',
      x: sandbox.x, y: sandbox.y, facing: sandbox.facing,
      robe: '#3c4758', trim: '#d0b679', hat: '#202736',
      hair: '#17120e', skin: '#7f513d', scale: 0.90,
      bob: Math.sin(t * 5.0 + 1.1) * 0.45, wandAngle: -1.2,
      sparkle: bdLoop(t * 1.05 + 0.48),
    },
    {
      id: 'spinner-girl', gender: 'girl', play: 'spell-circle',
      x: 56 + Math.cos(spinnerPhase) * 7.4,
      y: -8 + Math.sin(spinnerPhase) * 4.5,
      facing: Math.cos(spinnerPhase) >= 0 ? 1 : -1,
      robe: '#654778', trim: '#ddd0ff', hat: '#352543',
      hair: '#c08a44', skin: '#d2a174', scale: 0.86,
      bob: Math.sin(t * 7.2) * 1.0, wandAngle: -0.7 + Math.sin(spinnerPhase) * 0.55,
      sparkle: bdLoop(t * 1.35 + 0.05),
    },
    {
      id: 'lookout-boy', gender: 'boy', play: 'tower-lookout',
      x: 57 + Math.sin(t * 1.4 + seed) * 4.8,
      y: -31 + Math.sin(t * 3.2 + 0.6) * 1.2,
      facing: Math.sin(t * 1.4 + seed) >= 0 ? 1 : -1,
      robe: '#2f4f59', trim: '#a7e1d7', hat: '#21333a',
      hair: '#5b3b22', skin: '#c79268', scale: 0.76,
      bob: Math.sin(t * 5.2 + 0.3) * 0.6, wandAngle: -0.25,
      sparkle: bdLoop(t * 0.95 + 0.81),
    },
  ].sort((a, b) => a.y - b.y);
}

function bdWizardChildShadow(g, child) {
  g.fillStyle = bdShadow(0.30);
  g.beginPath();
  g.ellipse(child.x + 1.0, child.y + 2.4, 4.9 * child.scale, 1.8 * child.scale, 0, 0, BD_TAU);
  g.fill();
}

// Ground shadows are drawn after paving, before scenery, so they cannot
// darken a neighbour's walls or pass across a soldier standing on the road.
export function drawHogwartsGroundShadows(g, buildings, world, cameraRotation) {
  for (const building of buildings) {
    const type = building.type;
    const nation = building.nation || world.sides[building.side]?.nation;
    const circus = circusProfile(building, nation);
    const frontier = portModel(nation, type);
    const british = nation === 'england' && britishLots[type];
    if ((!circus && !frontier && !british && nation !== 'hogwarts') || !building.alive || isFortificationType(type) || type === 'wall_stairs' || type === 'farm') continue;
    const def = BUILDING_TYPES[type];
    if (!def) continue;
    const hp = building.hp / Math.max(1, building.maxHp);
    const variant = bdVisualVariant(building, nation);
    const sprite = bdBuildingSprite(type, def, building.side, nation, NATIONS[nation].roof, variant,
      building.complete ? hp < 0.30 ? 2 : hp < 0.66 ? 1 : 0 : 0, 0);
    if (!sprite?.groundShadow) continue;
    const presentation = getBuildingPresentation(type, def, nation);
    const registered = british || circus || frontier || getHogwartsBuildingGroundProfile(building);
    const facing = british || circus || frontier ? facadeFacing(building.rotation, cameraRotation)
      : getHogwartsBuildingFacing(type, building.rotation, cameraRotation);
    const lightRotation = registered ? cameraRotation : cameraRotation - (building.rotation || 0);
    g.save();
    g.translate(building.x, building.y);
    g.rotate(-cameraRotation);
    bdApplyBuildingArtTransform(g, building, nation, presentation, cameraRotation);
    drawHogwartsShadow(g, sprite.groundShadow, lightRotation, facing,
      building.complete ? 1 : circus ? circusLift(building.progress).shell : constructionHeight(building.progress));
    g.restore();
  }
}

function bdWizardSpark(g, child, worldTime) {
  const pulse = Math.sin((worldTime || 0) * 8 + child.sparkle * BD_TAU) * 0.5 + 0.5;
  const facing = child.facing >= 0 ? 1 : -1;
  const sx = child.x + facing * (5.2 + Math.cos(child.wandAngle) * 3.2) * child.scale;
  const sy = child.y - (12.5 + Math.sin(child.wandAngle) * 2.8) * child.scale + child.bob;
  g.save();
  g.globalCompositeOperation = 'lighter';
  g.strokeStyle = bdRgba(child.trim, 0.28 + pulse * 0.34);
  g.lineWidth = 0.55 * child.scale;
  for (let index = 0; index < 3; index++) {
    const a = child.sparkle * BD_TAU + index * 2.1 + worldTime * 1.7;
    const r = (2.1 + index * 0.8 + pulse * 1.2) * child.scale;
    g.beginPath();
    g.moveTo(sx + Math.cos(a) * r * 0.35, sy + Math.sin(a) * r * 0.35);
    g.lineTo(sx + Math.cos(a) * r, sy + Math.sin(a) * r);
    g.stroke();
  }
  g.fillStyle = bdRgba('#fff6d8', 0.72 + pulse * 0.22);
  g.beginPath();
  g.arc(sx, sy, (0.9 + pulse * 0.6) * child.scale, 0, BD_TAU);
  g.fill();
  g.restore();
}

function bdDrawWizardChild(g, child, side, worldTime) {
  const s = child.scale;
  const facing = child.facing >= 0 ? 1 : -1;
  const robe = bdRamp(child.robe);
  const trim = bdRamp(child.trim);
  const skin = bdRamp(child.skin);
  const hair = bdRamp(child.hair);
  const hat = bdRamp(child.hat);
  const stride = Math.sin((worldTime || 0) * 8.4 + child.x * 0.07);
  const bob = child.bob || 0;
  const baseX = child.x;
  const baseY = child.y + bob;

  bdWizardChildShadow(g, child);
  if (child.play === 'swing') {
    g.save();
    g.strokeStyle = bdRgba(BMAT.TIMBER_DARK, 0.65);
    g.lineWidth = 0.55;
    g.beginPath();
    g.moveTo(-58, -29);
    g.lineTo(baseX - 2, baseY - 7);
    g.moveTo(-48, -29);
    g.lineTo(baseX + 2, baseY - 7);
    g.stroke();
    g.restore();
  }

  g.save();
  g.translate(baseX, baseY);
  g.scale(facing * s, s);
  g.lineJoin = 'round';
  g.lineCap = 'round';

  g.strokeStyle = robe.line;
  g.lineWidth = 1.6;
  g.beginPath();
  g.moveTo(-2.6, -7.0);
  g.lineTo(-4.2 - stride * 0.8, 0.2);
  g.moveTo(2.5, -7.0);
  g.lineTo(4.0 + stride * 0.8, 0.2);
  g.stroke();
  g.strokeStyle = bdMix(robe.base, BMAT.TIMBER_DARK, 0.16);
  g.lineWidth = 0.9;
  g.stroke();

  g.fillStyle = robe.shade;
  g.strokeStyle = robe.line;
  g.lineWidth = 0.85;
  g.beginPath();
  if (child.gender === 'girl') {
    g.moveTo(-4.8, -13.2);
    g.lineTo(4.4, -13.2);
    g.lineTo(6.1, -2.4);
    g.lineTo(-6.0, -2.4);
  } else {
    g.moveTo(-4.3, -13.1);
    g.lineTo(4.3, -13.1);
    g.lineTo(4.7, -2.7);
    g.lineTo(-4.8, -2.7);
  }
  g.closePath();
  g.fill();
  g.stroke();
  g.fillStyle = robe.base;
  g.beginPath();
  g.moveTo(-3.1, -12.2);
  g.lineTo(3.4, -12.4);
  g.lineTo(3.2, -3.6);
  g.lineTo(-3.8, -3.8);
  g.closePath();
  g.fill();
  g.fillStyle = bdRgba(trim.base, 0.88);
  g.fillRect(-4.4, -8.1, 8.8, 1.05);
  g.strokeStyle = bdRgba(trim.edge, 0.82);
  g.lineWidth = 0.42;
  g.beginPath();
  g.moveTo(0, -12.5);
  g.lineTo(0, -3.8);
  g.stroke();

  const wandAngle = child.wandAngle || -0.5;
  const wandHandX = 4.0;
  const wandHandY = -10.8;
  g.strokeStyle = skin.line;
  g.lineWidth = 1.45;
  g.beginPath();
  g.moveTo(-3.8, -11.2);
  g.lineTo(-6.1, -7.9 + stride * 0.35);
  g.moveTo(3.8, -11.2);
  g.lineTo(wandHandX, wandHandY);
  g.stroke();
  g.strokeStyle = skin.base;
  g.lineWidth = 0.82;
  g.stroke();
  g.strokeStyle = '#2c2117';
  g.lineWidth = 0.58;
  g.beginPath();
  g.moveTo(wandHandX, wandHandY);
  g.lineTo(wandHandX + Math.cos(wandAngle) * 8.0, wandHandY + Math.sin(wandAngle) * 8.0);
  g.stroke();

  g.fillStyle = skin.base;
  g.strokeStyle = skin.line;
  g.lineWidth = 0.72;
  g.beginPath();
  g.ellipse(0.15, -17.1, 3.2, 3.45, 0, 0, BD_TAU);
  g.fill();
  g.stroke();
  g.fillStyle = hair.shade;
  if (child.gender === 'girl') {
    g.beginPath();
    g.ellipse(-2.9, -15.6, 1.2, 3.9, -0.25, 0, BD_TAU);
    g.ellipse(2.8, -15.7, 1.0, 3.4, 0.22, 0, BD_TAU);
    g.fill();
  } else {
    g.beginPath();
    g.arc(0, -18.2, 3.1, Math.PI * 1.03, Math.PI * 1.95);
    g.lineTo(2.9, -16.5);
    g.quadraticCurveTo(0, -15.4, -3.0, -16.5);
    g.closePath();
    g.fill();
  }
  g.fillStyle = '#201712';
  g.beginPath(); g.arc(-1.1, -17.0, 0.34, 0, BD_TAU); g.fill();
  g.beginPath(); g.arc(1.3, -17.0, 0.34, 0, BD_TAU); g.fill();
  g.strokeStyle = bdRgba(skin.shade, 0.72);
  g.lineWidth = 0.35;
  g.beginPath();
  g.arc(0.2, -15.8, 1.2, 0.2, Math.PI - 0.2);
  g.stroke();

  g.fillStyle = hat.shade;
  g.strokeStyle = hat.line;
  g.lineWidth = 0.8;
  g.beginPath();
  g.ellipse(0.1, -20.1, 5.5, 1.25, 0.03, 0, BD_TAU);
  g.fill();
  g.stroke();
  g.beginPath();
  g.moveTo(-3.3, -20.4);
  g.quadraticCurveTo(-1.3, -26.6, 1.8, -29.9);
  g.quadraticCurveTo(3.8, -25.0, 2.6, -20.4);
  g.closePath();
  g.fill();
  g.stroke();
  g.fillStyle = hat.lit;
  g.beginPath();
  g.moveTo(-1.6, -21.0);
  g.quadraticCurveTo(-0.6, -25.1, 1.1, -27.5);
  g.quadraticCurveTo(1.7, -24.2, 1.2, -20.9);
  g.closePath();
  g.fill();
  g.fillStyle = BD_SIDE[side]?.lit || '#e8dca8';
  g.globalAlpha = 0.82;
  g.fillRect(-3.2, -20.4, 6.2, 0.72);
  g.globalAlpha = 1;
  g.restore();

  bdWizardSpark(g, child, worldTime || 0);
}

// Paths use a 200 by 150 drawing of the court so the children follow the
// equipment through the same scale and facing changes as the painted sprite.
const BD_PLAY_COURT_RESIDENTS = [
  { frame: 0, seconds: 11, height: 16, path: [[57, 93], [79, 80], [97, 84], [87, 97], [68, 97]] },
  { frame: 1, seconds: 10, height: 16, path: [[93, 98], [81, 91], [90, 86], [103, 89]] },
  { frame: 2, seconds: 9, height: 14, path: [[84, 62], [93, 66], [102, 67], [113, 64], [102, 67], [93, 66]] },
  // Down the brass slide, round the level entrance and back up the ramp.
  { frame: 3, seconds: 18, height: 15, path: [[133, 65], [126, 82], [115, 95], [132, 100],
    [151, 108], [175, 105], [183, 92], [178, 79], [162, 70], [143, 64]] },
  { frame: 0, seconds: 4, height: 15, path: [[36, 92], [37, 92.5]] },
  { frame: 1, seconds: 12, height: 15, path: [[62, 113], [74, 108], [89, 113], [73, 117]] },
  { frame: 2, seconds: 8, height: 16, path: [[137, 98], [144, 93], [149, 97], [143, 102]] },
  { frame: 3, seconds: 14, height: 14, path: [[56, 61], [65, 60], [67, 61]] },
];

function bdDrawPlayCourtResidents(g, court, sheet, time, id) {
  g.save();
  g.translate(court.left, court.top);
  g.scale(court.width / 200, court.width / 200);
  const residents = BD_PLAY_COURT_RESIDENTS.map((resident, index) => {
    const phase = time / resident.seconds + id * 0.173 + index * 0.37;
    return { ...resident, ...bdPlayPathPoint(resident.path, phase), phase };
  }).sort((a, b) => a.y - b.y);
  const sw = sheet.naturalWidth / 4;
  const sh = sheet.naturalHeight;
  for (const child of residents) {
    const step = Math.sin(time * 6 + child.phase * BD_TAU);
    const width = child.height * sw / sh;
    g.save();
    g.translate(child.x, child.y);
    g.fillStyle = 'rgba(59,40,28,0.24)';
    g.beginPath();
    g.ellipse(0.5, 0, width * 0.28, width * 0.09, 0, 0, BD_TAU);
    g.fill();
    g.scale(child.facing, 1);
    g.rotate(step * 0.024);
    g.drawImage(sheet, child.frame * sw, 0, sw, sh,
      -width / 2, -child.height - Math.abs(step) * 0.35, width, child.height);
    g.restore();
  }
  g.restore();
}

function bdDrawWizardPlaygroundChildren(g, building, worldTime, court) {
  if (building.type !== 'playground' || !building.complete) return;
  if (court) {
    const sheet = getProductionArt('hogwartsPlaygroundChildren');
    if (sheet) bdDrawPlayCourtResidents(g, court, sheet, worldTime, building.id);
    return;
  }
  const children = getWizardPlaygroundChildLayout(worldTime, building.id);
  g.save();
  g.globalAlpha = 0.98;
  for (const child of children) bdDrawWizardChild(g, child, building.side, worldTime);
  g.restore();
}

function bdBuildingSprite(type, def, side, nation, natRoof, variant, damageStage, animFrame) {
  const art = getBuildingProductionArtSpec(nation, type, variant);
  const image = art ? getProductionArt(art.key) : null;
  const frame = type === 'mill' && !image ? (animFrame || 0) : 0;
  const damage = damageStage || 0;
  const key = type + '|' + side + '|' + nation + '|' + variant + '|' + damage + '|' + frame + '|' + (image ? art.key : 'paint');
  let s = bdBuildingCache.get(key);
  if (s) return s;

  if (image) {
    const seed = variant * 7919 + side * 104729 + 1;
    s = bdProductionBuildingSprite(type, def, image, art.key, nation, damage, seed);
    bdBuildingCache.set(key, s);
    return s;
  }

  const painter = BD_PAINTERS[type];
  if (!painter) return null;
  const box = bdBoxFor(type, def);
  // Seed from the key so a re-bake is byte-identical, and so the house
  // variants differ in their timber bracing, thatch and stonework rather than
  // being the same house over and over.
  let seed = variant * 7919 + side * 104729 + 1;
  for (let i = 0; i < type.length; i++) seed = (seed * 31 + type.charCodeAt(i)) | 0;

  s = bdBake(box, BD_SCALE, function (g, scale) {
    const opts = {
      def: def, type: type, side: side, nation: nation,
      natRoof: natRoof, variant: variant, seed: seed, animFrame: frame,
    };
    const G = painter(g, opts);
    bdPaintSceneDressing(g, G, opts);
    bdPaintDamage(g, G, opts, damage);
    bdPassSurfacePatina(g, box, seed + damage * 101 + frame * 17);
    bdPassRecessWash(g, scale);
    if (!isWallSegmentType(type)) {
      bdPassGalleryLight(g, box);
      bdPassMatteVarnish(g, box);
    }
    // lining: material-tinted, luminance-clamped, dilated 8 ways
    bdPassLining(g, scale, bdRamp(BMAT.TIMBER).line);
    // the hard, shaped cast shadow — destination-over so the lining pass has
    // already finished and will not outline the shadow itself
    if (nation !== 'hogwarts') {
      g.save();
      g.globalCompositeOperation = 'destination-over';
      bdCastShadow(g, bdShellSilhouette(G), G.height);
      g.restore();
    }
  });
  if (nation === 'hogwarts') {
    s.groundShadow = registerHogwartsShadow(s.c, { x: 0, y: 0, width: s.c.width, height: s.c.height },
      s.x, s.y, s.w, s.h, type);
  }
  bdBuildingCache.set(key, s);
  return s;
}

function bdFortificationDamage(g, structure, stage, seed) {
  if (!stage) return;
  const rr = bdRnd(seed ^ (stage * 0x45d9f3b));
  const { axis, normal, halfLength, halfThickness, height } = structure;
  const front = (normal.y < 0 ? -1 : 1) * (halfThickness + 0.9);
  g.save();
  g.globalCompositeOperation = 'source-atop';
  g.strokeStyle = bdShadow(stage === 1 ? 0.62 : 0.82);
  g.lineWidth = stage === 1 ? 0.72 : 1.05;
  const cracks = stage === 1 ? 3 : 7;
  for (let index = 0; index < cracks; index++) {
    const along = rr(-halfLength * 0.82, halfLength * 0.82);
    const elevation = rr(8, Math.max(10, height - 8));
    let point = bdFortPoint(axis, normal, along, front, elevation);
    g.beginPath(); g.moveTo(point.x, point.y);
    for (let branch = 0; branch < (stage === 1 ? 3 : 5); branch++) {
      point = bdFortPoint(axis, normal, along + rr(-3.5, 3.5), front,
        elevation - branch * rr(2.0, 3.8));
      g.lineTo(point.x, point.y);
    }
    g.stroke();
  }
  g.restore();
  if (stage === 2) {
    const rubble = bdRamp(BMAT.STONE_ROUGH);
    for (let index = 0; index < 14; index++) {
      bdFortBlock(g, axis, normal, rr(-halfLength, halfLength),
        halfThickness + rr(4, 13), rr(1.5, 3.4), rr(1.2, 2.4), rr(1.5, 4.0),
        0, rubble, { lineW: 0.4, litW: 0.32 });
    }
  }
}

function bdFortificationSprite(
  building, damageStage, joinedEnds = [false, false], interiorSide = 1,
  gateOpenProgress = 1, nation = 'england', topology = null, worldUvAlong = 0,
) {
  const type = building.type;
  const def = BUILDING_TYPES[type];
  // Bake in view space: the stamp is painted along the wall's world axis as
  // rotated by the current camera, so every module keeps meeting its
  // neighbours after a view turn instead of billboarding into loose cards.
  const orientation = bdFortViewAngle(building.orientation);
  const stampLayers = getFortificationStampLayerProfile(type, joinedEnds);
  const variant = ((building.id % 3) + 3) % 3;
  const joinMask = joinedEnds.map((joined, i) => joined
    ? [topology?.gateJoinedEnds?.[i] ? 'g' : 'w', Math.round((topology?.bendRadians?.[i] || 0) * 100), topology?.cornerOwners?.[i] ? 'c' : ''].join('')
    : '-').join('/');
  const gateFrame = type === 'gate' ? Math.round(bdClamp(gateOpenProgress, 0, 1) * 10) : 10;
  const pieceId = topology?.pieceId || 'straight';
  // Quantize world UV so the cache stays bounded while neighbouring modules
  // that share an endpoint still sample continuous rubble texture.
  const uvBin = Math.round(((worldUvAlong % 88) + 88) % 88 / 2);
  const artState = type === 'gate'
    ? [Boolean(getProductionArt('gatehouseWatchtower')), Boolean(getProductionArt('hogwartsTownCenter'))].join('/')
    : 'wall';
  const openings = (topology?.stairOpenings || []).map(gap =>
    gap.side + ':' + gap.along + ':' + gap.halfWidth).join(',');
  const turns = (topology?.turnsByEnd || []).map(list => list.map(n => Math.round(n * 1000)).join(',')).join('/');
  const walkPhase = Math.round(((worldUvAlong % 176) + 176) % 176 / 2);
  const key = `fort-v13|${walkPhase}|${turns}|${openings}|${camera.rotation || 0}|${nation}|${type}|${building.w}|${pieceId}|${building.side}|${orientation}|${variant}|${damageStage}|${joinMask}|${interiorSide}|${gateFrame}|${uvBin}|${artState}`;
  let sprite = bdBuildingCache.get(key);
  if (sprite) return sprite;
  const box = bdBoxFor(type, def);
  const seed = variant * 7919 + building.side * 104729 + (type === 'gate' ? 9109 : 3011)
    + uvBin * 17;
  try {
    sprite = bdBake(box, BD_SCALE, function (g, scale) {
      const structure = bdPaintFortification(
        g, type, building.side, orientation, 1, seed, false, joinedEnds,
        interiorSide, gateFrame / 10, nation, topology, worldUvAlong,
      );
      bdFortificationDamage(g, structure, damageStage, seed);
      bdPassSurfacePatina(g, box, seed + damageStage * 101);
      // The projected masonry already contains its own directional light,
      // recess shading and matte stone response. Whole-stamp gallery/varnish
      // passes averaged that authored microcontrast back into a flat beige card.
      // Retain the source relief and add only the silhouette lining below.
      if (stampLayers.drawSilhouetteLining) {
        bdPassLining(g, scale, bdRamp(BMAT.STONE_ROUGH).line);
      }


    });
  } catch (error) {
    // A failed bake must not kill the frame loop — leave a null cache miss so
    // the next frame can retry once art is ready.
    console.warn('Fortification bake failed', type, error);
    return null;
  }
  bdBuildingCache.set(key, sprite);
  return sprite;
}

function bdWallStairSprite(building, damageStage, nation = 'england') {
  const variant = ((building.id % 3) + 3) % 3;
  const orientation = bdFortViewAngle(building.orientation);
  const sideSign = building.stairSide === -1 ? -1 : 1;
  const key = `stairs-v7|${stairLandingLength(building)}|${nation}|${building.side}|${orientation}|${sideSign}|${variant}|${damageStage}`;
  let sprite = bdBuildingCache.get(key);
  if (sprite) return sprite;
  const def = BUILDING_TYPES.wall_stairs;
  const box = bdBoxFor('wall_stairs', def);
  const model = { ...building, nation, id: variant + 1, orientation: building.orientation, stairSide: sideSign };
  sprite = bdBake(box, BD_SCALE, function (g) {
    bdFortificationMaterialKey = nation === 'ottoman'
      ? 'ottomanFortificationMasonry'
      : 'englishFortificationMasonry';
    bdPaintWallStairs(g, model, 1, false);
    if (damageStage) {
      g.save();
      g.globalCompositeOperation = 'source-atop';
      const rr = bdRnd(variant * 7919 + damageStage * 131);
      g.strokeStyle = bdShadow(damageStage === 1 ? 0.50 : 0.72);
      g.lineWidth = damageStage === 1 ? 0.65 : 1.0;
      for (let crack = 0; crack < damageStage * 3; crack++) {
        let x = rr(-13, 13), y = rr(-32, 8);
        g.beginPath(); g.moveTo(x, y);
        for (let branch = 0; branch < 4; branch++) {
          x += rr(-2.4, 2.4); y += rr(2.2, 4.8); g.lineTo(x, y);
        }
        g.stroke();
      }
      g.restore();
    }
    // The scanned stone already contains joint occlusion and directional
    // relief. Preserve these values through the final transparent blit.
  });
  bdBuildingCache.set(key, sprite);
  return sprite;
}

// The complete flight shares its bitmap with every instance at this heading.
// Bake the two rail silhouettes and the rear landing only when a soldier is on
// the stairs. Copying these narrow layers preserves the open spaces between
// the timber uprights and the diagonal knee braces.
export function drawWallStairCover(unit, stair, alpha = 1) {
  if (!stair?.complete || stair.type !== 'wall_stairs') return;
  const nation = stair.nation || 'england';
  const fraction = stair.hp / Math.max(1, stair.maxHp);
  const stage = fraction < .30 ? 2 : fraction < .66 ? 1 : 0;
  const sprite = bdWallStairSprite(stair, stage, nation);
  const axis = fortificationAxis(bdFortViewAngle(stair.orientation));
  const sign = stair.stairSide === -1 ? -1 : 1;
  const normal = { x: -axis.y * sign, y: axis.x * sign };
  if (!sprite.covers) {
    sprite.covers = new Map();
    for (const layer of [-1, 1, 'head']) {
      const box = wallStairCoverBounds(axis, normal, layer, stairLandingLength(stair));
      sprite.covers.set(layer, bdBake(box, BD_SCALE, g => drawWallStairMasonry(g, axis, normal, nation, 1, layer, stairLandingLength(stair))));
    }
  }
  const rotation = camera.rotation || 0;
  const dx = (unit.px ?? unit.x) * (1 - alpha) + unit.x * alpha - stair.x;
  const dy = (unit.py ?? unit.y) * (1 - alpha) + unit.y * alpha - stair.y;
  const x = dx * Math.cos(rotation) - dy * Math.sin(rotation);
  const groundY = dx * Math.sin(rotation) + dy * Math.cos(rotation);
  const y = groundY - (unit.wallElevation || 0);
  const { run, clearHalfWidth } = WALL_STAIR_GEOMETRY;
  const landingInset = stairLandingLength(stair);
  ctx.save();
  ctx.translate(stair.x, stair.y);
  ctx.rotate(-rotation);
  ctx.beginPath();
  ctx.rect(x - 20, y - 48, 40, 55);
  ctx.clip();
  const paint = layer => {
    const cover = sprite.covers.get(layer);
    ctx.drawImage(cover.c, cover.x, cover.y, cover.w, cover.h);
  };
  if (normal.y < -.02 && groundY < normal.y * (-run / 2) + Math.abs(axis.y) * clearHalfWidth) {
    // Every block in the abutment is at or below deck level. Pixels above
    // this horizon therefore lie behind the climber, including the receding
    // half of the horizontal landing when their feet reach the upper floor.
    ctx.save();
    ctx.beginPath();
    ctx.rect(-160, groundY - WALL_WALK_ELEVATION, 320, 220);
    ctx.clip();
    paint('head');
    ctx.restore();
  }
  for (const side of (axis.y >= 0 ? [-1, 1] : [1, -1])) {
    const railX = side * (clearHalfWidth + 1.85);
    const d0 = run / 2, d1 = -run / 2 + landingInset;
    const depthA = axis.y * railX + normal.y * d0;
    const depthB = axis.y * railX + normal.y * d1;
    if (Math.max(depthA, depthB) < groundY - .4) continue;
    ctx.save();
    if (Math.min(depthA, depthB) < groundY && Math.abs(normal.y) > .001) {
      const d = (groundY - axis.y * railX) / normal.y;
      const screenX = axis.x * railX + normal.x * d;
      const screenY = groundY - WALL_WALK_ELEVATION * bdClamp((d0 - d) / (run - landingInset), 0, 1) - STAIR_RAIL_HEIGHT / 2;
      ctx.beginPath();
      if (Math.abs(normal.x) > .15) {
        const right = normal.x * normal.y > 0;
        ctx.rect(right ? screenX - 1 : screenX - 201, -190, 202, 380);
      } else {
        // In an end-on view the rail projects vertically; its near half runs
        // toward the bottom of the screen on either side of the flight.
        ctx.rect(-190, screenY, 380, 220);
      }
      ctx.clip();
    }
    paint(side);
    ctx.restore();
  }
  ctx.restore();
}

/**
 * Resource clusters. Baked per node and per DEPLETION STEP, so a wood
 * physically thins as it is felled — trees are replaced by stumps rather than
 * the whole cluster simply fading, which is what the current painter does and
 * why gathering currently has no visual consequence.
 */
const BD_RES_STEPS = 5;

const BD_RESOURCE_ART = Object.freeze({
  stone: { key: 'stoneOutcrop', widthK: 2.24 },
  gold: { key: 'goldOutcrop', widthK: 2.24 },
});

const BD_VEGETATION_CELL = 512;

function bdDrawSoftSourceRect(g, image, sx, sy, sw, sh, dx, dy, dw, dh, insetK = 0.055, fadeK = 0.10) {
  // Resource stamps are painted inside bdBake()'s scaled CTM. Size the soft
  // edge scratch to that bake density (capped at the source texels) so a 4x
  // wood/food bake does not upsample a 1:1 intermediate into blocky foliage.
  const transform = typeof g.getTransform === 'function' ? g.getTransform() : null;
  const scaleX = transform ? Math.hypot(transform.a, transform.b) : 1;
  const scaleY = transform ? Math.hypot(transform.c, transform.d) : 1;
  const bakeScale = Math.max(1, scaleX, scaleY);
  const canvasWidth = Math.max(1, Math.ceil(Math.min(dw * bakeScale, sw)));
  const canvasHeight = Math.max(1, Math.ceil(Math.min(dh * bakeScale, sh)));
  const c = document.createElement('canvas');
  c.width = canvasWidth;
  c.height = canvasHeight;
  const s = c.getContext('2d');
  s.imageSmoothingEnabled = true;
  if ('imageSmoothingQuality' in s) s.imageSmoothingQuality = 'high';
  const insetX = Math.round(sw * insetK);
  const sourceWidth = Math.max(1, sw - insetX * 2);
  s.drawImage(
    image,
    sx + insetX, sy, sourceWidth, sh,
    0, 0, canvasWidth, canvasHeight,
  );

  const fade = Math.max(10, canvasWidth * fadeK);
  const mask = s.createLinearGradient(0, 0, canvasWidth, 0);
  mask.addColorStop(0, 'rgba(0,0,0,0)');
  mask.addColorStop(Math.min(0.5, fade / canvasWidth), 'rgba(0,0,0,1)');
  mask.addColorStop(Math.max(0.5, 1 - fade / canvasWidth), 'rgba(0,0,0,1)');
  mask.addColorStop(1, 'rgba(0,0,0,0)');
  s.globalCompositeOperation = 'destination-in';
  s.fillStyle = mask;
  s.fillRect(0, 0, canvasWidth, canvasHeight);
  g.drawImage(c, dx, dy, dw, dh);
}

function bdDrawVegetationFrame(g, image, frame, x, baseY, width, flip, alpha = 1) {
  if (!image) return false;
  // Country-tree cells already carry transparent padding. A teardrop clip plus
  // soft side-fade was cropping broad canopies; at 4x bake that read as a hard
  // cut-off. Blit the authored alpha silhouette at bake density instead.
  const trunkX = COUNTRY_TREE_ROOT_X[frame];
  const scale = width / BD_VEGETATION_CELL;
  g.save();
  g.globalAlpha *= alpha;
  g.imageSmoothingEnabled = true;
  if ('imageSmoothingQuality' in g) g.imageSmoothingQuality = 'high';
  g.translate(x, baseY);
  if (flip) g.scale(-1, 1);
  // Register the bottom of the actual trunk, including the transparent margin.
  g.drawImage(image, frame * BD_VEGETATION_CELL, 0, BD_VEGETATION_CELL, BD_VEGETATION_CELL,
    -trunkX * scale, -COUNTRY_TREE_ROOT_Y * scale, width, width);
  g.restore();
  return true;
}

function bdDrawSoftOrganicStamp(g, image, x, y, width, height) {
  bdDrawSoftSourceRect(
    g, image, 0, 0, image.naturalWidth, image.naturalHeight,
    x, y, width, height, 0.065, 0.12,
  );
}

function bdPaintResourceFloor(g, res, profile, rr) {
  const radius = res.radius;
  const isWood = profile.type === 'wood';
  const floor = profile.floor;
  const earth = floor === 'needle_litter'
    ? bdMix(BT.EARTH_DARK, BT.TRUNK_DARK, 0.36)
    : floor === 'light_litter'
      ? bdMix(BT.EARTH, BT.STRAW, 0.26)
      : bdMix(BT.EARTH_DARK, BT.TRUNK_LIT, 0.24);
  const ground = bdLawful(isWood ? earth : bdMix(BT.EARTH, BT.TURF_MID, 0.34));
  const rx = radius * (isWood ? 0.96 : profile.crop === 'orchard' ? 1.32 : 0.90);
  const ry = radius * (isWood ? 0.52 : 0.46);

  // Small overlapping patches leave the meadow visible between trunks.
  // Leave the floor unoutlined so irregular litter can thin out into grass.
  const soil = bdRnd((res.seed * 1000 + 1701) | 0);
  for (let i = 0; i < 12; i++) {
    const angle = soil(0, BD_TAU), distance = Math.sqrt(soil(0, 1));
    const x = Math.cos(angle) * distance * rx * 0.8;
    const y = radius * 0.12 + Math.sin(angle) * distance * ry * 0.78;
    g.save();
    g.translate(x, y);
    g.scale(rx * soil(0.24, 0.60), ry * soil(0.25, 0.61));
    const dirt = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    dirt.addColorStop(0, bdRgba(ground, 0.29));
    dirt.addColorStop(0.62, bdRgba(ground, 0.12));
    dirt.addColorStop(1, bdRgba(ground, 0));
    g.fillStyle = dirt;
    g.fillRect(-1, -1, 2, 2);
    g.restore();
  }

  const marks = isWood ? 76 : 42;
  for (let index = 0; index < marks; index++) {
    const angle = rr(0, BD_TAU);
    const distance = Math.sqrt(rr(0, 1));
    const x = Math.cos(angle) * distance * rx * 0.92;
    const y = radius * 0.12 + Math.sin(angle) * distance * ry * 0.84;
    const pine = floor === 'needle_litter';
    g.strokeStyle = bdRgba(
      pine ? BT.TRUNK_LIT : index % 3 ? BT.STRAW : BT.SCRUB_COOL,
      rr(0.22, 0.52),
    );
    g.lineWidth = rr(0.45, 0.9);
    g.beginPath();
    g.moveTo(x - rr(0.8, 2.4), y - rr(0.2, 0.8));
    g.lineTo(x + rr(1.0, pine ? 4.6 : 2.8), y + rr(-0.4, 1.0));
    g.stroke();
  }

  if (profile.crop === 'orchard') {
    g.save();
    g.strokeStyle = bdRgba(BT.EARTH_LIGHT, 0.48);
    g.lineWidth = 1.2;
    g.setLineDash([3.5, 3]);
    for (const y of [-radius * 0.24, radius * 0.20]) {
      g.beginPath();
      g.moveTo(-radius * 0.68, y);
      g.quadraticCurveTo(0, y + radius * 0.08, radius * 0.68, y);
      g.stroke();
    }
    g.restore();
  }
}

function projectedResourceTrees(res, rotation) {
  const cos = Math.cos(rotation), sin = Math.sin(rotation);
  return resourceTreeLayout(res).map(tree => ({
    ...tree, x: cos * tree.x - sin * (tree.y + 5),
    y: sin * tree.x + cos * (tree.y + 5) - 5,
  })).sort((a, b) => a.y - b.y);
}

function bdDrawDetailedWoodNode(g, res, profile, frac, rr, rotation) {
  const trees = getProductionArt('countryTrees');
  const layout = projectedResourceTrees(res, rotation);
  bdPaintResourceFloor(g, res, profile, rr);
  for (const item of layout) {
    if (!item.standing) continue;
    const width = res.radius * profile.treeWidth * item.scale;
    bdContactShadow(g, item.x, item.y + 3, width * 0.31, width * 0.39, 0.55);
  }

  for (const item of layout) {
    const local = bdRnd(((res.seed * 1000 + item.x * 41 + item.y * 67) | 0));
    if (!item.standing) {
      bdStump(g, item.x, item.y + 3, res.radius * (0.045 + item.scale * 0.018), local);
      continue;
    }
    const width = res.radius * profile.treeWidth * item.scale;
    if (!bdDrawVegetationFrame(
      g, trees, profile.treeFrame, item.x, item.y + 5, width, item.flip,
    )) {
      bdTree(
        g, item.x, item.y + 3, width * 0.31, local,
        profile.treeFrame === 2 ? 'conifer' : 'broadleaf',
      );
    }
  }

  // The cut ends stay attached to their trunks. Stack timber on the clearing
  // only after harvesting begins, when gaps appear in the stand.
  const stump = layout.findLast(item => !item.standing);
  if (stump) {
    const r = res.radius, x = stump.x - r * 0.24, y = stump.y + r * 0.12;
    const timber = bdRamp(BMAT.LOG);
    bdContactShadow(g, x + r * 0.15, y, r * 0.25, 1.5, 0.75);
    for (let row = 0; row < 3; row++) {
      const x1 = x + (row % 2) * r * 0.083, y1 = y - row * r * 0.037;
      const x2 = x1 + r * 0.30, y2 = y1 - r * 0.11;
      const thickness = r * 0.060;
      bdBeam(g, timber, x1, y1, x2, y2, thickness, { cap: 'round' });
      bdEllipse(g, x1, y1, thickness * 0.43, thickness * 0.53,
        bdRamp(BT.TRUNK_LIT), { litW: 0.38, edge: true });
    }
  }
}

function bdDrawBerryGarden(g, res, frac, rr) {
  const image = getProductionArt('berryBushes');
  const bottom = res.radius * 0.54 + 10;
  const maxWidth = res.radius * 3.15;
  const scale = 0.84 + frac * 0.16;
  const width = maxWidth * scale;
  if (image) {
    const height = width * image.naturalHeight / image.naturalWidth;
    bdContactShadow(g, 0, bottom - 5, width * 0.39, height * 0.38, 0.72);
    g.save();
    g.globalAlpha = 0.68 + frac * 0.32;
    bdDrawSoftOrganicStamp(g, image, -width / 2, bottom - height, width, height);
    g.restore();
  } else {
    for (let index = 0; index < 9; index++) {
      const row = Math.floor(index / 3), column = index % 3;
      bdBush(
        g,
        (column - 1) * res.radius * 0.42,
        (row - 1) * res.radius * 0.24,
        res.radius * 0.19,
        bdRnd((res.id * 97 + index * 311) | 0),
        frac > index / 12 ? '#8E2F33' : null,
      );
    }
  }
  if (frac > 0.18) {
    bdProduceBasket(g, -res.radius * 0.42, bottom + 4, 12 + res.radius * 0.07, '#8E2F33', rr);
  }
}

function bdDrawAppleOrchard(g, res, profile, frac, rr, rotation) {
  const trees = getProductionArt('countryTrees');
  const layout = projectedResourceTrees(res, rotation);
  for (const item of layout) {
    const width = res.radius * profile.treeWidth * item.scale;
    bdContactShadow(g, item.x, item.y + 4, width * 0.30, width * 0.38, 0.51);
  }
  for (let index = 0; index < layout.length; index++) {
    const item = layout[index];
    const local = bdRnd((res.id * 193 + item.index * 997) | 0);
    const width = res.radius * profile.treeWidth * item.scale;
    if (!bdDrawVegetationFrame(
      g, trees, profile.treeFrame, item.x, item.y + 5, width, item.flip,
    )) {
      bdTree(g, item.x, item.y + 3, width * 0.31, local, 'broadleaf');
    }
    const fruitCount = Math.round(10 * frac);
    const apples = bdRamp(item.index % 2 ? '#A84434' : '#C18A34');
    for (let fruit = 0; fruit < fruitCount; fruit++) {
      const x = item.x + local(-width * 0.28, width * 0.28);
      const y = item.y - local(width * 0.28, width * 0.68);
      g.fillStyle = apples.shade;
      g.beginPath(); g.arc(x, y, local(1.55, 2.35), 0, BD_TAU); g.fill();
      g.fillStyle = apples.edge;
      g.beginPath(); g.arc(x - 0.55, y - 0.55, 0.52, 0, BD_TAU); g.fill();
    }
  }
  if (frac > 0.12) {
    bdProduceBasket(
      g, res.radius * 0.40, res.radius * 0.62 + 11,
      12 + res.radius * 0.08, '#A84434', rr,
    );
  }
}

function bdDetailedOrganicResourceSprite(res, step, rotation) {
  const profile = getResourceVisualProfile(res);
  if (!profile) return null;
  const frac = step / (BD_RES_STEPS - 1);
  const radius = res.radius;
  // Full tree frames are wider than the old teardrop clip. Keep extra bake
  // margin so outer oaks/pines are not cropped by the stamp canvas.
  const box = [
    -(radius * 2.15 + 64),
    -(radius * 1.95 + 96),
    (radius * 2.15 + 64) * 2,
    radius * 3.35 + 170,
  ];
  const rr = bdRnd((res.seed * 1000) | 0);
  return bdBake(box, BD_RES_SCALE, function (g) {
    if (profile.type === 'wood') {
      bdDrawDetailedWoodNode(g, res, profile, frac, rr, rotation);
    } else {
      bdPaintResourceFloor(g, res, profile, rr);
      if (profile.crop === 'orchard') bdDrawAppleOrchard(g, res, profile, frac, rr, rotation);
      else bdDrawBerryGarden(g, res, frac, rr);
    }
    bdPassSurfacePatina(g, box, (res.seed * 97 + step * 13) | 0);
  });
}

function bdProduceBasket(g, cx, yBot, w, fruitHex, rr) {
  const B = bdRamp(BMAT.SHINGLE);
  const F = bdRamp(fruitHex);
  bdContactShadow(g, cx, yBot + 1, w * 0.65, w * 0.30, 0.55);
  bdPoly(g, [
    cx - w * 0.50, yBot - w * 0.12,
    cx - w * 0.34, yBot - w * 0.44,
    cx + w * 0.34, yBot - w * 0.44,
    cx + w * 0.50, yBot - w * 0.12,
    cx + w * 0.38, yBot,
    cx - w * 0.38, yBot,
  ], B, { litW: 0.7, edge: true });
  g.strokeStyle = bdRgba(B.shade, 0.70);
  g.lineWidth = 0.85;
  g.beginPath();
  g.arc(cx, yBot - w * 0.43, w * 0.36, Math.PI * 1.05, Math.PI * 1.95);
  g.stroke();
  for (let i = 0; i < 8; i++) {
    const x = cx + rr(-w * 0.30, w * 0.30);
    const y = yBot - rr(w * 0.20, w * 0.43);
    g.fillStyle = F.shade;
    g.beginPath(); g.arc(x, y, rr(1.0, 1.8), 0, BD_TAU); g.fill();
    g.fillStyle = F.edge;
    g.beginPath(); g.arc(x + bdSUN.x * 0.5, y + bdSUN.y * 0.5, 0.45, 0, BD_TAU); g.fill();
  }
}

function bdProductionResourceSprite(res, step, image, art) {
  const frac = step / (BD_RES_STEPS - 1);
  const maxW = res.radius * art.widthK;
  const maxH = maxW * image.naturalHeight / image.naturalWidth;
  const bottom = res.radius * 0.62 + 12;
  const box = [-maxW / 2 - 34, bottom - maxH - 36, maxW + 68, maxH + 104];
  const scale = 0.58 + frac * 0.42;
  const width = maxW * scale;
  const height = maxH * scale;
  const left = -width / 2;
  const top = bottom - height;
  const rr = bdRnd((res.seed * 1000) | 0);

  return bdBake(box, BD_RES_SCALE, function (g) {
    g.save();
    g.globalAlpha = 0.76 + frac * 0.24;
    if ((((res.seed * 17) | 0) & 1) === 1) {
      g.translate(width / 2, 0);
      g.scale(-1, 1);
      g.drawImage(image, 0, top, width, height);
    } else {
      g.drawImage(image, left, top, width, height);
    }
    g.restore();

    // The cluster contracts as it is gathered. Persistent stumps and quarry
    // scars keep depletion physical rather than turning it into transparency.
    const removed = Math.round((1 - frac) * 8);
    for (let i = 0; i < removed; i++) {
      const x = rr(-maxW * 0.36, maxW * 0.36);
      const y = bottom + rr(-8, 6);
      g.fillStyle = bdRgba(BT.EARTH_DARK, 0.30 + (1 - frac) * 0.24);
      g.beginPath();
      g.ellipse(x, y, rr(5, 11), rr(2.2, 4.8), rr(-0.3, 0.3), 0, BD_TAU);
      g.fill();
    }

    g.save();
    g.globalCompositeOperation = 'destination-over';
    bdContactShadow(g, 0, bottom - 5, maxW * 0.38, maxH * 0.24, 0.62);
    g.restore();
  });
}

function bdResourceSprite(res) {
  const step = Math.max(0, Math.min(BD_RES_STEPS - 1,
    Math.round((res.amount / Math.max(1, res.maxAmount)) * (BD_RES_STEPS - 1))));
  // Keyed by node id, NOT by id|step: a node only ever depletes, so the
  // previous step's stamp is dead the moment a new one is baked. Keying on
  // id|step kept all five alive for the node's whole life, and the two central
  // r=95 woods alone are ~0.9 MB per step, so the settlement's resource stamps
  // held roughly 40 MB of surfaces that could never be drawn again.
  const prev = bdResourceCache.get(res.id);
  const treeNode = getResourceVisualProfile(res)?.treeCount;
  const rotation = treeNode ? camera.rotation || 0 : 0;
  const layout = treeNode ? resourceTreeLayout(res) : null;
  if (prev && prev.step === step && (!treeNode || (prev.rotation === rotation && prev.layout === layout))) return prev.s;

  if (res.type === 'wood' || res.type === 'food') {
    const organic = bdDetailedOrganicResourceSprite(res, step, rotation);
    bdResourceCache.set(res.id, { step, rotation, layout, s: organic });
    return organic;
  }

  const art = BD_RESOURCE_ART[res.type];
  const image = art ? getProductionArt(art.key) : null;
  if (image) {
    const production = bdProductionResourceSprite(res, step, image, art);
    bdResourceCache.set(res.id, { step: step, s: production });
    return production;
  }

  const r = res.radius;
  const box = [-(r * 0.86 + 42), -(r * 0.52 + 76), (r * 0.86 + 42) * 2, r * 1.04 + 76 + 46];
  const frac = step / (BD_RES_STEPS - 1);

  const s = bdBake(box, BD_RES_SCALE, function (g) {
    // Seeded from the node's own seed, so props keep their positions across
    // every depletion step and only their COUNT changes.
    const rr = bdRnd((res.seed * 1000) | 0);
    const full = 15;
    const props = [];
    for (let i = 0; i < full; i++) {
      const a = rr(0, BD_TAU);
      const d = Math.sqrt(rr(0, 1)) * r * 0.74;
      props.push({
        x: Math.cos(a) * d,
        y: Math.sin(a) * d * 0.62,
        s: rr(0, 1),
      });
    }
    // paint back-to-front so nearer props overlap farther ones correctly
    props.sort(function (a, b) { return a.y - b.y; });
    const live = Math.max(1, Math.round(full * (0.28 + 0.72 * frac)));

    for (let i = 0; i < props.length; i++) {
      const p = props[i];
      const alive = i >= props.length - live;
      const pr = bdRnd(((res.seed * 100 + i * 37) | 0));
      const gold = res.type === 'gold';
      if (alive) {
        bdRock(g, p.x, p.y, 9 + p.s * 9, pr,
          gold ? bdMix(BT.ROCK, '#8A7038', 0.32) : BT.ROCK,
          gold ? '#C9A24E' : null);
      } else {
        // Worked out: a shallow scar and loose scree where the rock was.
        g.fillStyle = bdRgba(bdLawful(bdMix(BT.EARTH_DARK, BT.ROCK, 0.3)), 0.55);
        g.beginPath();
        g.ellipse(p.x, p.y, 9 + p.s * 5, (9 + p.s * 5) * 0.42, 0, 0, BD_TAU);
        g.fill();
        for (let k = 0; k < 6; k++) {
          g.fillStyle = bdRgba(BT.ROCK_DARK, pr(0.35, 0.7));
          g.beginPath();
          g.arc(p.x + pr(-9, 9), p.y + pr(-4, 4), pr(0.8, 2.2), 0, BD_TAU);
          g.fill();
        }
      }
    }
    // Human-scale clues on the near edge communicate both use and scale. They
    // are sparse enough that an untouched resource still reads as landscape.
    const I = bdRamp(BMAT.IRON), timber = bdRamp(BMAT.TIMBER);
    bdBeam(g, timber, -r * 0.52, r * 0.40, -r * 0.37, r * 0.18, 2.0, { cap: 'butt' });
    bdPoly(g, [-r * 0.41, r * 0.17, -r * 0.31, r * 0.19,
      -r * 0.33, r * 0.24, -r * 0.43, r * 0.22], I, { litW: 0.55, edge: true });
    bdCrate(g, r * 0.40, r * 0.43, 12, 9, (res.seed * 59) | 0);
    // A quarry face / cut bank for the mineral nodes, so stone and gold sit IN
    // the board rather than on it.
    if (res.type === 'gold' || res.type === 'stone') {
      const scree = bdRnd(((res.seed * 3) | 0));
      for (let i = 0; i < 26; i++) {
        const a = scree(0, BD_TAU), d = Math.sqrt(scree(0, 1)) * r * 0.95;
        g.fillStyle = bdRgba(scree(0, 1) > 0.5 ? BT.ROCK_LIGHT : BT.ROCK_DARK, scree(0.25, 0.55));
        g.beginPath();
        g.arc(Math.cos(a) * d, Math.sin(a) * d * 0.6, scree(0.8, 2.6), 0, BD_TAU);
        g.fill();
      }
    }
    bdPassSurfacePatina(g, box, (res.seed * 97 + step * 13) | 0);
  });
  bdResourceCache.set(res.id, { step: step, s: s });
  return s;
}


/* ---------------------------------------------------------------------------
   10. THE FIVE ENTRY POINTS
   Call signatures preserved exactly as render.js has them today. `ctx` and
   `camera` are render.js module state; BUILDING_TYPES and NATIONS are already
   imported there.
   ------------------------------------------------------------------------ */

/**
 * Construction stays immediate-mode around one cached building blit. The
 * finished sprite is revealed from the footing upward, so every site inherits
 * the real building's silhouette, masonry, glazing and nation-specific depth
 * instead of temporarily becoming the same generic timber hut. Scaffolding,
 * survey work and material piles remain live because their height and volume
 * communicate continuous progress without creating a cache per percentage.
 */
function ottomanSprite(building) {
  const hp = building.complete === false ? 1 : building.hp / Math.max(1, building.maxHp);
  return bdBuildingSprite(building.type, BUILDING_TYPES[building.type], building.side, 'ottoman',
    NATIONS.ottoman.roof, bdVisualVariant(building, 'ottoman'),
    !building.complete ? 0 : hp < .30 ? 2 : hp < .66 ? 1 : 0, 0);
}

export function getOttomanFrame(building) {
  return ottomanBase(building.type) && ottomanSprite(building)?.ottoman;
}

function bdConstructionSprite(building, nation, worldTime) {
  const def = BUILDING_TYPES[building.type];
  if (!def) return null;


  const nat = NATIONS[nation] || NATIONS.england;
  const variant = bdVisualVariant(building, nation);
  const animFrame = building.type === 'mill'
    ? Math.floor(((worldTime || 0) * 0.18 + building.id * 0.17) * BD_MILL_FRAMES) % BD_MILL_FRAMES
    : 0;
  return bdBuildingSprite(
    building.type, def, building.side, nation, nat.roof, variant, 0, animFrame,
  );
}

function bdDrawConstructionReveal(g, building, sprite, structureTop, structureBottom) {
  if (!sprite) return;
  const p = bdClamp(building.progress, 0, 1);
  const shellProgress = bdClamp((p - 0.08) / 0.86, 0, 1);
  if (shellProgress <= 0) return;

  const eased = Math.pow(shellProgress, 0.82);
  const revealTop = structureBottom - (structureBottom - structureTop) * eased;
  g.save();
  g.beginPath();
  g.rect(sprite.x, revealTop, sprite.w, structureBottom - revealTop + 2.5);
  g.clip();
  g.globalAlpha = 0.82 + shellProgress * 0.18;
  g.drawImage(sprite.c, sprite.x, sprite.y, sprite.w, sprite.h);
  g.restore();

  // The active lift line hides the hard reveal edge and reads as a wall plate
  // or masonry working course rather than a sprite wipe.
  if (shellProgress < 0.985) {
    const course = bdRamp(
      building.type === 'tower' || building.type === 'castle'
        || building.type === 'mine' || building.type === 'foundry'
        ? BMAT.STONE_ROUGH
        : BMAT.TIMBER,
    );
    const half = building.w * (0.28 + shellProgress * 0.13);
    bdBeam(g, course, -half, revealTop + 0.8, half, revealTop + 0.8, 2.1, { cap: 'butt' });
  }
}

function bdDrawConstructionScaffold(g, building, structureTop, structureBottom, progress = building.progress, w = building.w) {
  const p = bdClamp(progress, 0, 1);
  const targetH = Math.max(24, structureBottom - structureTop);
  const scaffoldFraction = bdClamp(0.20 + p * 1.08, 0.20, 1);
  const top = structureBottom - targetH * scaffoldFraction;
  const frontL = -w * 0.46 - 6;
  const frontR = w * 0.46 + 6;
  const depth = Math.max(8, w * 0.13);
  const rise = depth * 0.46;
  const rearR = frontR + depth;
  const rearBase = structureBottom - rise;
  const rearTop = top - rise;
  const S = bdRamp(bdMix(BT.TRUNK, BMAT.TIMBER, 0.38));
  const Pl = bdRamp(BMAT.SHINGLE);

  // The receding right-hand scaffold plane gives the site the same oblique
  // volume as the finished architecture instead of a flat ladder silhouette.
  bdBeam(g, S, rearR, rearBase + 4, rearR, rearTop, 2.35, { cap: 'butt' });
  bdBeam(g, S, frontR, structureBottom + 4, rearR, rearBase + 4, 2.0, { cap: 'butt' });
  bdBeam(g, S, frontR, top, rearR, rearTop, 2.0, { cap: 'butt' });
  bdBeam(g, S, frontR, structureBottom, rearR, rearTop, 1.65, { cap: 'butt' });

  for (const x of [frontL, frontR]) {
    bdBeam(g, S, x, structureBottom + 5, x, top, 2.65, { cap: 'butt' });
  }

  const levels = targetH > 155 ? 4 : targetH > 92 ? 3 : 2;
  for (let i = 1; i <= levels; i++) {
    const t = i / (levels + 0.35);
    const y = structureBottom - (structureBottom - top) * t;
    const sy = y - rise * t;
    bdBeam(g, S, frontL - 1, y, frontR + 1, y, 2.05, { cap: 'butt' });
    bdBeam(g, S, frontR, y, rearR, sy, 1.8, { cap: 'butt' });

    // Planks have a visible upper plane and a dark outer edge. Alternating
    // widths prevent the repeated horizontal bars from reading as an icon.
    if (i > 1 || levels === 2) {
      const inset = i % 2 ? 7 : 13;
      bdPoly(g, [frontL + inset, y - 2.7, frontR - 2, y - 2.7,
        rearR - 3, sy - 2.7, frontL + inset + depth * 0.35, y - 2.7 - rise * 0.35],
      Pl, { litW: 0.65, edge: true, edgeW: 0.38, shadeY: 0.58 });
      g.fillStyle = Pl.shade;
      g.fillRect(frontL + inset, y - 0.8, frontR - frontL - inset - 2, 1.35);
    }
  }

  // Crossing braces and a working ladder break the boxy grid and provide a
  // human scale beside tall civic and defensive construction.
  bdBeam(g, S, frontL, structureBottom - 1, frontR, top + (structureBottom - top) * 0.15,
    1.75, { cap: 'butt' });
  if (targetH > 76) {
    const ladderL = frontL + 8;
    const ladderR = ladderL + 7;
    const ladderTop = Math.max(top + 5, structureBottom - Math.min(targetH * 0.72, 82));
    bdBeam(g, S, ladderL, structureBottom + 2, ladderL + 4, ladderTop, 1.25, { cap: 'butt' });
    bdBeam(g, S, ladderR, structureBottom + 2, ladderR + 4, ladderTop, 1.25, { cap: 'butt' });
    const rungs = Math.max(3, Math.floor((structureBottom - ladderTop) / 7));
    for (let i = 1; i < rungs; i++) {
      const t = i / rungs;
      const y = structureBottom + 2 + (ladderTop - structureBottom - 2) * t;
      bdBeam(g, S, ladderL + 4 * t, y, ladderR + 4 * t, y, 0.9, { cap: 'butt' });
    }
  }

  // Rope lashings make the joins read as assembled timber, not clean vector
  // intersections. They use the canvas stroke rather than more filled boxes.
  g.save();
  g.strokeStyle = bdRgba(BT.STRAW_LIGHT, 0.72);
  g.lineWidth = 0.72;
  for (const x of [frontL, frontR]) {
    for (let i = 1; i <= levels; i++) {
      const t = i / (levels + 0.35);
      const y = structureBottom - (structureBottom - top) * t;
      g.beginPath();
      g.ellipse(x, y, 2.15, 1.05, -0.28, 0, BD_TAU);
      g.stroke();
    }
  }
  g.restore();
}

function bdDrawRepairOverlay(building, worldTime, ground, visualScale) {
  if (!building.repairing || building.repairProgress >= 1) return;
  const p = bdClamp(building.repairProgress || 0, 0, 1);
  const structureBottom = ground ? ground.depth * 0.5 / visualScale : building.h * 0.40 + 3;
  const structureTop = ground ? ground.top * 0.82 / visualScale
    : -(building.h * 0.5 + (BD_TOP_EXTRA[building.type] || building.h * 0.75)) + 18;
  const height = Math.max(24, structureBottom - structureTop);
  const workingY = structureBottom - height * (0.14 + p * 0.80);
  const masonry = building.type === 'tower' || building.type === 'castle' || building.type === 'mine'
    || building.type === 'foundry' || building.type === 'town_center'
    || isFortificationType(building.type) || building.type === 'wall_stairs';
  const course = bdRamp(masonry ? BMAT.STONE_ROUGH : BMAT.TIMBER);

  ctx.save();
  ctx.globalAlpha = 0.92 - p * 0.46;
  bdDrawConstructionScaffold(ctx, building, structureTop, structureBottom, 1);
  bdBeam(
    ctx,
    course,
    -building.w * 0.43,
    workingY,
    building.w * 0.43,
    workingY,
    2.5,
    { cap: 'butt' },
  );

  // Small lime-and-dust motes climb with the active course. The intact sprite
  // underneath changes damage stages as HP returns, so the building visibly
  // closes up while this temporary worksite fades away.
  const phase = (worldTime || 0) * 2.2 + building.id * 0.17;
  ctx.fillStyle = bdRgba(masonry ? BT.ROCK_LIGHT : BT.STRAW_LIGHT, 0.58);
  for (let index = 0; index < 3; index++) {
    const x = Math.sin(phase + index * 2.1) * building.w * (0.16 + index * 0.04);
    const y = workingY - 4 - ((phase * 5 + index * 9) % 14);
    ctx.beginPath();
    ctx.arc(x, y, 1.2 + index * 0.28, 0, BD_TAU);
    ctx.fill();
  }
  ctx.restore();
}


function bdDrawFortificationFoundation(g, building, world) {
  const def = BUILDING_TYPES[building.type];
  const axis = fortificationAxis(bdFortViewAngle(building.orientation));
  const normal = { x: -axis.y, y: axis.x };
  const halfLength = (building.w ?? def.w) * 0.5, halfThickness = def.h * 0.5;
  const earth = bdRamp(bdLawful(BT.EARTH));
  const timber = bdRamp(BMAT.TIMBER);
  const corners = [
    bdFortPoint(axis, normal, -halfLength - 3, -halfThickness - 2, 0),
    bdFortPoint(axis, normal, halfLength + 3, -halfThickness - 2, 0),
    bdFortPoint(axis, normal, halfLength + 3, halfThickness + 3, 0),
    bdFortPoint(axis, normal, -halfLength - 3, halfThickness + 3, 0),
  ];

  bdPoly(g, bdFortFlat(corners), earth, {
    fill: bdLawful(BT.EARTH_DARK), lineW: 1.1, litW: 0.8, edge: true,
  });
  g.save();
  g.strokeStyle = bdRgba(BT.STRAW_LIGHT, 0.76);
  g.lineWidth = 0.62;
  g.setLineDash([3, 2]);
  g.beginPath(); g.moveTo(corners[0].x, corners[0].y);
  for (let index = 1; index < corners.length; index++) g.lineTo(corners[index].x, corners[index].y);
  g.closePath(); g.stroke();
  g.restore();
  for (const corner of corners) {
    bdBeam(g, timber, corner.x, corner.y + 2, corner.x, corner.y - 6, 1.25, { cap: 'butt' });
  }

  // Quantize progress and topology so rising walls share cached sprites instead
  // of re-running the rubble packer on every animation frame.
  const { topology: constructionTopology, worldUvAlong, joinedEnds, interiorSide, nation }
    = getFortificationRenderProfile(building, world, true);
  const progressBin = Math.round(bdClamp(building.progress, 0, 1) * 20);
  const orientation = bdFortViewAngle(building.orientation);
  const joinMask = joinedEnds.map(joined => Number(Boolean(joined))).join('');
  const pieceId = constructionTopology?.pieceId || 'straight';
  const uvBin = Math.round(worldUvAlong / 4);
  const turns = (constructionTopology?.turnsByEnd || []).map(list => list.map(n => Math.round(n * 1000)).join(',')).join('/');
  const cacheKey = `ff-v6|${turns}|${camera.rotation || 0}|${nation}|${building.type}|${building.w}|${pieceId}|${building.side}|${orientation}|${interiorSide}|${progressBin}|${joinMask}|${uvBin}`;
  let sprite = bdFortFoundationCache.get(cacheKey);
  if (!sprite) {
    const box = bdBoxFor(building.type, def);
    try {
      sprite = bdBake(box, BD_SCALE, function (paintG) {
        bdPaintFortification(
          paintG,
          building.type,
          building.side,
          orientation,
          progressBin / 20,
          (building.id * 2654435761) | 0,
          true,
          joinedEnds,
          interiorSide,
          1,
          nation,
          constructionTopology,
          worldUvAlong,
        );
      });
    } catch (error) {
      console.warn('Fortification foundation bake failed', building.type, error);
      sprite = null;
    }
    if (sprite) {
      if (bdFortFoundationCache.size > 96) bdFortFoundationCache.clear();
      bdFortFoundationCache.set(cacheKey, sprite);
    }
  }
  if (sprite) {
    g.drawImage(sprite.c, sprite.x, sprite.y, sprite.w, sprite.h);
    return;
  }
  // Last-resort immediate paint if baking is unavailable in this environment.
  try {
    bdPaintFortification(
      g,
      building.type,
      building.side,
      orientation,
      building.progress,
      (building.id * 2654435761) | 0,
      true,
      joinedEnds,
      interiorSide,
      1,
      nation,
      constructionTopology,
      worldUvAlong,
    );
  } catch (error) {
    console.warn('Fortification foundation paint failed', building.type, error);
  }
}

// Canvas and timber rise on the actual sill. The rig and hoist move only
// when work advances, and clear the completed roof before the last tick.
function bdCircusSite(g, building, sprite, profile) {
  const scale = BUILDING_TYPES[building.type].visualScale;
  const width = profile.width / scale, height = profile.height / scale;
  const bottom = profile.depth / (2 * scale), top = bottom - height;
  const { shell, scaffold, rigging, rise } = circusLift(building.progress);
  const deck = bottom - height * scaffold;
  const span = width * 0.91;
  g.save();
  g.globalAlpha *= rigging;
  bdContactShadow(g, 0, 0, width * 0.56, bottom + 8, 0.86);
  bdLogPile(g, -span * 0.32, bottom + 5, 22, 3, building.id);
  g.restore();

  g.save();
  g.beginPath();
  g.rect(sprite.x, bottom - height * shell - 1, sprite.w, height * shell + 3);
  g.clip();
  g.drawImage(sprite.c, sprite.x, sprite.y, sprite.w, sprite.h);
  g.restore();
  if (!rigging) return;
  g.save();
  g.globalAlpha *= rigging;
  bdDrawConstructionScaffold(g, building, top, bottom, rise, span);
  const x = span * 0.46 + 6;
  const timber = bdRamp(BMAT.TIMBER);
  if (shell > 0 && shell < 1) {
    const course = bottom - height * shell;
    bdBeam(g, timber, -x, course, x, course, 2.6);
  }
  bdBeam(g, timber, -x, deck, x + 11, deck, 2.7);
  bdBeam(g, timber, x, deck + 10, x + 9, deck, 1.8);
  const lift = (1 - Math.cos(building.progress * BD_TAU * 4)) / 2;
  const load = bottom - Math.max(0, bottom - deck - 13) * lift;
  bdBeam(g, bdRamp(BT.STRAW_LIGHT), x + 10, deck, x + 10, load - 6, 1);
  bdCrate(g, x + 10, load, 10, 8, building.id);
  for (let i = 0; i < 12; i++) {
    const a = x * (i / 6 - 1);
    g.fillStyle = i % 2 ? '#ecd398' : '#9d2226';
    g.beginPath();
    g.moveTo(a, deck + 1); g.lineTo(a + x / 6, deck + 1);
    g.lineTo(a + x / 12, deck + 7); g.fill();
  }
  g.restore();
}

function drawFoundation(building, nation, worldTime, world, fieldMill = null, g = ctx) {
  const w = building.w, h = building.h;
  const p = Math.max(0, Math.min(1, building.progress));
  const hw = w * 0.44, hh = h * 0.40;
  const yG = h * 0.40;
  // ONE STREAM PER SECTION, NOT ONE PER FOUNDATION. This is immediate-mode code
  // re-run every frame, and the number of rr() calls the footing loop consumes
  // depends on `progress` (it breaks early, and its colour ternary draws either
  // one or two samples). A single shared stream therefore hands the studs and
  // the material pile a different sequence every time a stone is added, so
  // their heights and positions visibly pop at each of the 26 footing
  // thresholds. Independent streams keyed off the building id are stable for
  // the object's whole life.
  const base = (building.id * 2654435761) | 0;
  const rr = bdRnd(base);                    // the earth pad and spoil only
  const rrFoot = bdRnd(base ^ 0x5bf03635);   // footing stones
  const rrPile = bdRnd(base ^ 0x165667b1);   // material pile
  if (building.type === 'wall_stairs') {
    bdPaintWallStairs(g, building, building.progress, true);
    return;
  }
  if (isFortificationType(building.type)) {
    bdDrawFortificationFoundation(g, building, world);
    return;
  }
  if (building.type === 'farm') {
    drawFieldConstruction(g, building, fieldMill, camera.rotation || 0);
    return;
  }
  const sprite = bdConstructionSprite(building, nation, worldTime);
  const circus = circusProfile(building, nation);
  if (circus && sprite) return bdCircusSite(g, building, sprite, circus);
  if (sprite?.ottoman) {
    drawOttomanSite(g, building, sprite, worldTime, bdDrawConstructionScaffold);
    return;
  }

  const artSpec = getArchitectureProductionArtSpec(nation);
  const constructionArt = artSpec ? getProductionArt(artSpec.construction) : null;
  if (sprite?.facade) {
    const { top, h } = sprite.facade;
    const timberHoist = nation === 'england' || nation === 'pirates';
    // Retain the dug site and supply piles only until the first courses set.
    const footing = p < .30 && getProductionArt('hogwartsFoundation');
    if (footing) {
      const width = sprite.facade.w;
      g.save();
      g.globalAlpha *= bdClamp((.30 - p) * 6, 0, 1);
      if (timberHoist) {
        const depth = Math.min(width * .62, (top + h) * 2.6);
        g.drawImage(footing, -width / 2, -depth / 2, width, depth);
      } else g.drawImage(footing, -width / 2, top + h - width * .86, width, width * 490 / 512);
      g.restore();
    }
    const welding = nation === 'starwars';
    drawRisingCourses(g, sprite, p, worldTime || 0, building.id, !welding && !timberHoist);
    if (welding) {
      drawWelders(g, sprite, p, worldTime || 0, building.id);
      return;
    }
    if (p < .97) {
      g.save();
      g.globalAlpha *= bdClamp((.97 - p) * 8, 0, 1);
      g.save();
      if (timberHoist) g.globalAlpha *= .83;
      bdDrawConstructionScaffold(g, building, top, top + h - 4, p,
        timberHoist ? sprite.facade.w * .81 : building.w);
      g.restore();
      if (timberHoist) drawHoist(g, sprite.facade, p, worldTime || 0, building.id);
      if (nation === 'pirates') drawDockWisps(g, sprite.facade, p, worldTime || 0, building.id);
      g.restore();
    }
    return;
  }
  if (constructionArt) {
    const finish = sprite && p > 0.84 ? bdClamp((p - 0.84) / 0.16, 0, 1) : 0;
    const { artWidth, top } = bdConstructionSheetLayout(building, nation);
    bdDrawConstructionSheet(g, constructionArt, building, nation, 1 - finish);
    if (finish > 0) {
      g.save();
      g.globalAlpha *= finish;
      g.drawImage(sprite.c, sprite.x, sprite.y, sprite.w, sprite.h);
      g.restore();
    }
    const bannerTop = top + artWidth * 0.07;
    bdBanner(g, -artWidth * 0.39, bannerTop, Math.max(16, building.h * 0.18), building.side,
      { w: 11, h: 8, dir: building.side === 0 ? -1 : 1 });
    return;
  }

  const structureBottom = yG + 3;
  const fallbackTop = -(h * 0.5 + (BD_TOP_EXTRA[building.type] || h * 0.75)) + 18;
  const structureTop = sprite ? Math.min(structureBottom - h * 0.72, sprite.y + 18) : fallbackTop;

  // The shadow and excavation belong below every other form. Drawing the old
  // contact bed last washed a translucent violet haze over the scaffold and
  // made the whole site look like a flat cartoon decal.
  bdContactShadow(g, 0, yG + 3, hw * 1.24, h * 0.34, 0.92);

  // --- levelled and pegged-out ground: a shallow, lit excavation rather than
  // a single brown fill. The same irregular path is reused for fill and edge.
  const padPts = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14 * BD_TAU;
    const ex = Math.cos(t), ey = Math.sin(t);
    const m = Math.max(Math.abs(ex), Math.abs(ey)) || 1;
    const k = 1 + rr(-0.07, 0.07);
    const px = ex / m * hw * 1.10 * k, py = ey / m * hh * 1.10 * k + yG * 0.18;
    padPts.push([px, py]);
  }
  const padPath = function (c) {
    c.moveTo(padPts[0][0], padPts[0][1]);
    for (let i = 1; i < padPts.length; i++) c.lineTo(padPts[i][0], padPts[i][1]);
    c.closePath();
  };
  bdLitPath(g, padPath, bdRamp(bdLawful(BT.EARTH)), {
    bbox: [-hw * 1.14, -hh + yG * 0.18, hw * 2.28, hh * 2.18],
    fill: bdLawful(BT.EARTH), lineW: 1.55, litW: 1.1, shadeX: 0.72, shadeY: 0.72,
  });
  for (let i = 0; i < 22; i++) {
    const x = rr(-hw * 1.02, hw * 1.02);
    const y = rr(yG - hh * 0.72, yG + hh * 0.88);
    const r = rr(0.65, 1.85);
    g.fillStyle = bdRgba(i % 3 ? BT.EARTH_DARK : BT.ROCK_LIGHT, rr(0.28, 0.52));
    g.beginPath();
    g.ellipse(x, y, r, r * rr(0.42, 0.72), rr(-0.35, 0.35), 0, BD_TAU);
    g.fill();
  }

  // The detailed real structure rises behind the working course and scaffold.
  bdDrawConstructionReveal(g, building, sprite, structureTop, structureBottom);

  // --- 1. STONE FOOTING, laid progressively clockwise from the up-left corner
  const F = bdRamp(BMAT.STONE_ROUGH);
  const laid = Math.min(1, p * 2.4);
  const perim = [];
  const steps = 26;
  for (let i = 0; i < steps; i++) {
    const t = i / steps;
    // walk the rectangle: top, right, bottom, left
    let px, py;
    if (t < 0.28) { px = -hw + (t / 0.28) * hw * 2; py = yG - hh * 1.55; }
    else if (t < 0.5) { px = hw; py = yG - hh * 1.55 + ((t - 0.28) / 0.22) * hh * 1.55; }
    else if (t < 0.78) { px = hw - ((t - 0.5) / 0.28) * hw * 2; py = yG; }
    else { px = -hw; py = yG - ((t - 0.78) / 0.22) * hh * 1.55; }
    perim.push([px, py]);
  }
  for (let i = 0; i < steps; i++) {
    if (i / steps > laid) break;
    const q = perim[i];
    const sw = rrFoot(5, 8), sh = rrFoot(3.4, 5);
    const tone = rrFoot(0, 1);
    const stone = tone > 0.6 ? bdRamp(F.lit) : tone > 0.3 ? F : bdRamp(F.shade);
    bdRect(g, q[0] - sw / 2, q[1] - sh / 2, sw, sh, stone,
      { litW: 0.55, edge: true, edgeW: 0.32, lineW: 0.55, shadeX: 0.68 });
  }

  bdDrawConstructionScaffold(g, building, structureTop, structureBottom);

  // --- MATERIAL PILE beside the site, shrinking as the work is consumed
  const remain = 1 - p;
  if (remain > 0.08) {
    const px = -hw - 20, py = yG + 6;
    const rows = Math.max(1, Math.round(remain * 3));
    bdLogPile(g, px, py, 16 * (0.5 + remain * 0.5), rows, building.id * 13);
    const masonry = building.type === 'tower' || building.type === 'castle' || building.type === 'mine'
      || building.type === 'foundry' || building.type === 'town_center';
    const pieces = Math.max(1, Math.round(remain * (masonry ? 9 : 5)));
    for (let i = 0; i < pieces; i++) {
      const x = px + 13 + (i % 3) * 5.2 + rrPile(-1.2, 1.2);
      const y = py - 2 - Math.floor(i / 3) * 4.0 + rrPile(-0.5, 0.5);
      if (masonry) {
        bdRect(g, x, y, rrPile(5.2, 7.2), rrPile(3.1, 4.4), F,
          { litW: 0.45, edge: true, edgeW: 0.3, lineW: 0.5 });
      } else {
        bdBeam(g, bdRamp(BMAT.SHINGLE), x, y, x + rrPile(9, 14), y - rrPile(0, 1.5),
          2.4, { cap: 'butt' });
      }
    }
  }

  // --- SIDE-COLOUR RIBBON on the up-left scaffold pole. A site under
  // construction is at its most vulnerable, so whose it is must be unmissable.
  const bannerTop = Math.max(structureTop, structureBottom - (structureBottom - structureTop) * bdClamp(0.20 + p * 1.08, 0.20, 1));
  bdBanner(g, -w * 0.46 - 6, bannerTop, h * 0.16, building.side,
    { w: 11, h: 8, dir: building.side === 0 ? -1 : 1 });
}

function drawFarm(building, mill = null) {
  drawFieldSoil(ctx, building, mill);
}

function drawFarmForeground(building, band = null) {
  if (!building?.alive || !building.complete || building.type !== 'farm') return;
  const rotation = camera.rotation || 0;
  if (band) drawFieldBand(ctx, building, band, rotation);
  else for (const layer of getFieldCropBands(building, rotation)) drawFieldBand(ctx, building, layer, rotation);
}

/** COMPLETED BUILDINGS — one blit, plus the two live overlays. */
function bdDrawWavingBritishFlag(g, worldTime, socket) {
  const poleX = 0;
  const poleBaseY = 0;
  const poleTopY = -56;
  const clothX = poleX + 1;
  const clothY = poleTopY + 5;
  const clothW = 32;
  const clothH = 18;
  const phase = worldTime * 2.7;
  const crest = Math.sin(phase) * 2.1;
  const tail = Math.sin(phase + 1.35) * 3.2;
  const tipX = clothX + clothW - 1.2 + Math.sin(phase * 0.73) * 1.4;

  g.save();
  g.translate(socket.x, socket.y);
  g.scale(socket.scale, socket.scale);
  const pole = g.createLinearGradient(poleX - 2, 0, poleX + 2, 0);
  pole.addColorStop(0, '#574527');
  pole.addColorStop(0.42, '#C4A664');
  pole.addColorStop(1, '#4A3822');
  g.strokeStyle = pole;
  g.lineWidth = 1.8;
  g.beginPath();
  g.moveTo(poleX, poleBaseY);
  g.lineTo(poleX, poleTopY);
  g.stroke();
  g.fillStyle = '#C6A763';
  g.beginPath();
  g.arc(poleX, poleTopY - 1.5, 2.1, 0, BD_TAU);
  g.fill();

  const cloth = new Path2D();
  cloth.moveTo(clothX, clothY);
  cloth.bezierCurveTo(
    clothX + clothW * 0.30, clothY + crest,
    clothX + clothW * 0.64, clothY - crest * 0.45,
    tipX, clothY + tail,
  );
  cloth.lineTo(tipX - 0.6, clothY + clothH + tail * 0.48);
  cloth.bezierCurveTo(
    clothX + clothW * 0.66, clothY + clothH - crest * 0.25,
    clothX + clothW * 0.30, clothY + clothH + crest * 0.55,
    clothX, clothY + clothH,
  );
  cloth.closePath();

  // A restrained Union flag rendered inside the moving cloth silhouette. The
  // soft edge and internal value variation keep it fabric rather than a UI icon.
  g.save();
  g.clip(cloth);
  const blue = g.createLinearGradient(clothX, clothY, tipX, clothY + clothH);
  blue.addColorStop(0, '#28395C');
  blue.addColorStop(0.55, '#314970');
  blue.addColorStop(1, '#1E2D4A');
  g.fillStyle = blue;
  g.fillRect(clothX - 2, clothY - 5, clothW + 8, clothH + 12);

  g.lineCap = 'butt';
  g.strokeStyle = 'rgba(238,232,210,0.92)';
  g.lineWidth = 4.8;
  g.beginPath();
  g.moveTo(clothX - 2, clothY - 2);
  g.lineTo(tipX + 3, clothY + clothH + 4);
  g.moveTo(clothX - 2, clothY + clothH + 3);
  g.lineTo(tipX + 3, clothY - 3);
  g.stroke();
  g.strokeStyle = '#A63A36';
  g.lineWidth = 1.7;
  g.stroke();

  g.strokeStyle = 'rgba(242,236,216,0.96)';
  g.lineWidth = 5.4;
  g.beginPath();
  g.moveTo(clothX - 2, clothY + clothH * 0.50);
  g.lineTo(tipX + 3, clothY + clothH * 0.50 + tail * 0.25);
  g.moveTo(clothX + clothW * 0.43, clothY - 3);
  g.lineTo(clothX + clothW * 0.43, clothY + clothH + 4);
  g.stroke();
  g.strokeStyle = '#A92F31';
  g.lineWidth = 2.6;
  g.stroke();

  const fold = g.createLinearGradient(clothX, 0, tipX, 0);
  fold.addColorStop(0, 'rgba(255,255,255,0.10)');
  fold.addColorStop(0.38, 'rgba(255,255,255,0.20)');
  fold.addColorStop(0.68, 'rgba(15,20,31,0.18)');
  fold.addColorStop(1, 'rgba(255,255,255,0.08)');
  g.fillStyle = fold;
  g.fillRect(clothX, clothY - 4, clothW + 4, clothH + 10);
  g.restore();

  g.strokeStyle = 'rgba(235,224,193,0.48)';
  g.lineWidth = 0.6;
  g.stroke(cloth);
  g.restore();
}

const visibleRampartStamps = new WeakMap();

// Trace the painted silhouette, excluding translucent contact shadows.
// Reuse the mask while the pointer moves across the same building or deposit.
const wallBlockerMasks = new WeakMap();
function drawWallBlockerRim({ c, x, y, w, h }) {
  let mask = wallBlockerMasks.get(c);
  if (!mask) {
    mask = document.createElement('canvas');
    mask.width = Math.ceil(w);
    mask.height = Math.ceil(h);
    const g = mask.getContext('2d');
    g.drawImage(c, 0, 0, mask.width, mask.height);
    const pixels = g.getImageData(0, 0, mask.width, mask.height);
    const data = pixels.data;
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 255;
      data[i + 1] = 54;
      data[i + 2] = 38;
      data[i + 3] = data[i + 3] > 125 ? 255 : 0;
    }
    g.putImageData(pixels, 0, 0);
    wallBlockerMasks.set(c, mask);
  }
  const radius = 3 / camera.zoom;
  for (let i = 0; i < 12; i++) {
    const angle = i * BD_TAU / 12;
    ctx.drawImage(mask, x + Math.cos(angle) * radius, y + Math.sin(angle) * radius, w, h);
  }
}

function drawOccludingStamp(stamp, outlines, marked) {
  if (!stamp) return;
  const { c, x, y, w, h } = stamp;
  if (marked) drawWallBlockerRim(stamp);
  const image = zoomStamp(ctx, c, w);
  ctx.drawImage(image, x, y, w, h);
  outlines?.cover(ctx, x, y, w, h, mask => mask.drawImage(image, x, y, w, h));
}

function drawCompleteBuilding(building, nation, worldTime, world = null, fieldMill = null, outlines = null, marked = false) {
  const def = BUILDING_TYPES[building.type];
  if (building.type === 'farm') { drawFarm(building, fieldMill); return; }

  const hpFraction = building.hp / Math.max(1, building.maxHp);
  const damageStage = hpFraction < 0.30 ? 2 : hpFraction < 0.66 ? 1 : 0;
  if (building.type === 'wall_stairs') {
    const stairs = bdWallStairSprite(building, damageStage, nation);
    drawOccludingStamp(stairs, outlines, marked);
    return;
  }
  if (isFortificationType(building.type)) {
    const renderProfile = getFortificationRenderProfile(building, world);
    const gateOpenProgress = building.type === 'gate'
      ? getGateOpenProgress(building, worldTime)
      : 1;
    const fortification = bdFortificationSprite(
      building,
      damageStage,
      renderProfile.joinedEnds,
      renderProfile.interiorSide,
      gateOpenProgress,
      renderProfile.nation,
      renderProfile.topology,
      renderProfile.worldUvAlong,
    );
    if (fortification) {
      if (visibleRampartStamps.get(building)?.sprite !== fortification) {
        visibleRampartStamps.set(building, { sprite: fortification, interiorSide: renderProfile.interiorSide });
      }
      drawOccludingStamp(fortification, outlines, marked);
    } else {
      // Keep a solid curtain if the full bake is still warming up / failed.
      // Never use the construction/lite path here — that sparse face + moss
      // read as neon green paper cards and made the regression look worse.
      try {
        const orientation = bdFortViewAngle(building.orientation);
        const axis = fortificationAxis(orientation);
        const normal = { x: -axis.y, y: axis.x };
        const halfLength = (building.w ?? BUILDING_TYPES[building.type]?.w) * 0.5;
        const halfThickness = (BUILDING_TYPES[building.type]?.h || building.h) * 0.5;
        const stone = bdRamp('#5D5C52');
        bdFortBlock(ctx, axis, normal, 0, 0, halfLength, halfThickness, WALL_WALK_ELEVATION - 1, 0, stone, {
          endPlanes: [!renderProfile.joinedEnds[0], !renderProfile.joinedEnds[1]],
          topMaterial: bdRamp('#6E6C61'),
        });
        bdFortBlock(ctx, axis, normal, 0, 0, halfLength, halfThickness - 3.2, 1.2, WALL_WALK_ELEVATION - 1,
          bdRamp('#43423B'), { endPlane: false, topMaterial: bdRamp('#4C4B44') });
      } catch (_) { /* never freeze the frame on a missing stamp */ }
    }
    return;
  }

  const nat = NATIONS[nation];
  const variant = bdVisualVariant(building, nation);
  const animFrame = building.type === 'mill'
    ? Math.floor(((worldTime || 0) * 0.42 + building.id * 0.17) * BD_MILL_FRAMES) % BD_MILL_FRAMES
    : 0;
  const s = bdBuildingSprite(building.type, def, building.side, nation,
    (nat && nat.roof) || BMAT.SLATE, variant, damageStage, animFrame);
  drawOccludingStamp(s, outlines, marked);

  if (s?.dairyPen && building.alive && !building.ignited) drawDairyHerd(ctx, s.dairyPen, building.id, worldTime);

  if (s?.facade && building.alive && !building.ignited && damageStage < 2) {
    if (nation === 'england' && s.facade.artKey.startsWith('english')) {
      drawBritishLife(ctx, s.facade, building.id, worldTime || 0, camera.zoom,
        facadeFacing(building.rotation, camera.rotation));
    } else if (nation === 'pirates') {
      drawPirateLife(ctx, s.facade, building, worldTime || 0);
    } else if (nation === 'starwars') {
      drawFrontierLife(ctx, s.facade, building.id, worldTime || 0, camera.zoom);
    } else {
      drawVillageLife(ctx, s.facade, building.id, worldTime || 0, camera.zoom,
        getHogwartsBuildingFacing(building.type, building.rotation, camera.rotation));
    }
  }

  if (s?.flue && building.alive && damageStage < 2 && !((s.facade || nation === 'nightmare_circus') && building.ignited)) {
    bdDrawHearthSmoke(ctx, s.flue, worldTime || 0, building.id);
  }

  bdDrawWizardPlaygroundChildren(ctx, building, worldTime || 0, s?.playCourt);

  if (s?.flag && !building.ignited) bdDrawWavingBritishFlag(ctx, worldTime || 0, s.flag);

  // Live overlay: the training queue. Kept OUT of the bake because it changes
  // every tick. Drawn in the reserved UI parchment/gold family so it never
  // competes with the side colours.
  if (def.trains && building.queue.length) {
    const progress = 1 - building.queue[0].remaining / building.queue[0].total;
    const bw = Math.min(90, building.w * 0.76);
    ctx.fillStyle = 'rgba(74,68,50,0.78)';
    ctx.fillRect(-bw / 2, building.h * 0.30, bw, 4.5);
    ctx.fillStyle = bdBarColour(BD_PROG_BAR, progress);
    ctx.fillRect(-bw / 2, building.h * 0.30, bw * progress, 4.5);
    ctx.fillStyle = 'rgba(240,233,207,0.5)';
    ctx.fillRect(-bw / 2, building.h * 0.30, bw * progress, 1.2);
  }
}

// Restore the camera-facing parapet over a defender's boots. Reuse the stamp
// already drawn for this exact wall this frame, including its damage and gate state.
export function drawRampartCover(unit, building, alpha) {
  const cover = visibleRampartStamps.get(building);
  if (!cover || !unit.wallElevation) return;
  const rotation = camera.rotation || 0;
  const axis = fortificationAxis(bdFortViewAngle(building.orientation));
  const normal = { x: -axis.y, y: axis.x };
  const facing = normal.y >= 0 ? 1 : -1;
  const dx = (unit.px + (unit.x - unit.px) * alpha) - building.x;
  const dy = (unit.py + (unit.y - unit.py) * alpha) - building.y;
  const x = Math.cos(rotation) * dx - Math.sin(rotation) * dy;
  const y = Math.sin(rotation) * dx + Math.cos(rotation) * dy - unit.wallElevation;
  const { c, x: sx, y: sy, w, h } = cover.sprite;
  const silhouette = bdCrownMasks.get(c);
  const gate = building.type === 'gate';
  ctx.save();
  ctx.translate(building.x, building.y);
  ctx.rotate(-rotation);
  if (gate) {
    const towers = bdGateTowerMasks.get(c);
    if (towers) {
      const unitX = (x - sx) * c.width / w;
      const unitGroundY = (y + unit.wallElevation - sy) * c.height / h;
      ctx.save();
      ctx.beginPath(); ctx.rect(x - 27, y - 66, 54, 77); ctx.clip();
      ctx.translate(sx, sy); ctx.scale(w / c.width, h / c.height);
      for (const tower of towers) {
        const offset = unitX - tower.x;
        const front = tower.y + Math.sqrt(Math.max(0, tower.radius ** 2 - offset ** 2));
        if (unitGroundY > front) continue;
        ctx.save(); ctx.clip(tower.mask); ctx.drawImage(c, 0, 0); ctx.restore();
      }
      ctx.restore();
    }
  }
  ctx.beginPath(); ctx.rect(x - 15, y - 25, 30, 31); ctx.clip();
  if (silhouette) {
    ctx.save();
    ctx.translate(sx, sy); ctx.scale(w / c.width, h / c.height);
    ctx.clip(silhouette); ctx.drawImage(c, 0, 0);
    ctx.restore();
  }
  // Gate wings step down to ordinary curtains. Their outer kerb is outside
  // the central crown's silhouette, so include each approach independently.
  if (gate || !silhouette) {
    const length = building.w * 0.5, thickness = building.h * 0.5;
    const ranges = gate ? [[-length, -32], [32, length]] : [[-length, length]];
    ctx.beginPath();
    for (const [a, b] of ranges) {
      const za = gate ? gateDeckElevation(length, a) : WALL_WALK_ELEVATION;
      const zb = gate ? gateDeckElevation(length, b) : WALL_WALK_ELEVATION;
      const lip = cover.interiorSide === facing ? 2.5 : 5.2;
      const topA = bdFortPoint(axis, normal, a, facing * (thickness - 3.4), za + lip);
      const topB = bdFortPoint(axis, normal, b, facing * (thickness - 3.4), zb + lip);
      bdCrownTrace(ctx, [topA, topB, bdFortPoint(axis, normal, b, facing * thickness, 0),
        bdFortPoint(axis, normal, a, facing * thickness, 0)]);
    }
    ctx.clip(); ctx.drawImage(c, sx, sy, w, h);
  }
  ctx.restore();
}

/**
 * RESOURCE NODES — one blit of the cluster at its current depletion step.
 *
 * NOTE the coordinate contract, which differs from drawFarm /
 * drawCompleteBuilding: those two are called from drawBuilding(), which has
 * already translated to the building anchor, so they blit at the stamp's
 * anchor-relative offset directly. draw() calls drawResourceNode() with NO
 * transform applied, so the node's world position has to be added here. Doing
 * it by addition rather than by save/translate/restore keeps this to exactly
 * one canvas call per node with zero state changes.
 */
function drawResourceNode(resource, markedTrees, marked = false) {
  const s = bdResourceSprite(resource);
  if (!s) return;
  ctx.save();
  ctx.translate(resource.x, resource.y);
  ctx.rotate(-(camera.rotation || 0));
  if (marked) drawWallBlockerRim(s);
  ctx.drawImage(zoomStamp(ctx, s.c, s.w), s.x, s.y, s.w, s.h);
  if (markedTrees?.size) {
    const profile = getResourceVisualProfile(resource);
    const art = redTreeArt(getProductionArt('countryTrees'));
    for (const tree of projectedResourceTrees(resource, camera.rotation || 0)) {
      if (!markedTrees.has(tree.index)) continue;
      const width = resource.radius * profile.treeWidth * tree.scale;
      if (!tree.standing || !bdDrawVegetationFrame(ctx, art, profile.treeFrame, tree.x, tree.y + 5, width, tree.flip)) {
        ctx.fillStyle = '#ff3830';
        ctx.beginPath();
        ctx.ellipse(tree.x, tree.y + 5, tree.standing ? width * 0.25 : 5, tree.standing ? 9 : 3, 0, 0, BD_TAU);
        ctx.fill();
      }
    }
  }
  ctx.restore();
}

/**
 * BAR RAMPS. These are value-identical to composite.js's cHealthRamp and
 * cProgressRamp, deliberately: composite.js paints the UNIT bars and this file
 * paints the BUILDING bars, and a bar must mean the same thing wherever it
 * appears. The previous three-stop set here (#D4B860 / #C0692E / #A03028) was
 * a second, unrelated ramp, and its low-health red sat 11 RGB points from
 * england's coat #b33a38 and 22 from the side-1 rim #B8483E — exactly the
 * team-colour collision the bible's reserved-hue rule exists to prevent.
 *
 * Baked into 17-entry tables at module load so the runtime path is an array
 * index: no bdMix, no hex parsing and no string allocation per frame.
 */
function bdHealthRamp(frac) {
  if (frac > 0.55) return bdMix('#C9AE4A', '#7FB259', (frac - 0.55) / 0.45);
  if (frac > 0.28) return bdMix('#C4653C', '#C9AE4A', (frac - 0.28) / 0.27);
  return bdMix('#A6362C', '#C4653C', frac / 0.28);
}

const BD_BAR_STEPS = 16;
const BD_HP_BAR = [];
const BD_PROG_BAR = [];
for (let i = 0; i <= BD_BAR_STEPS; i++) {
  const f = i / BD_BAR_STEPS;
  BD_HP_BAR.push(bdHealthRamp(f));
  // construction and training are never danger, so they stay inside the
  // parchment/gold family and only gain warmth and value as they fill
  BD_PROG_BAR.push(bdMix('#A89A68', '#F4EAC4', f * 0.85 + 0.15));
}

function bdBarColour(table, frac) {
  const i = (frac * BD_BAR_STEPS + 0.5) | 0;
  return table[i < 0 ? 0 : i > BD_BAR_STEPS ? BD_BAR_STEPS : i];
}

// Sample the same cached sprite and transform used to paint the facade.
// Avoid selecting a tower through the transparent corners or cast shadow.
export function paintedBuildingHit(b, nation, across, down, rotation) {
  if (Math.abs(across) > 650 || Math.abs(down) > 700 || !b.complete) return false;
  const def = BUILDING_TYPES[b.type];
  const variant = bdVisualVariant(b, nation);
  const art = getBuildingProductionArtSpec(nation, b.type, variant);
  if (!art || !getProductionArt(art.key)) return false;
  const presentation = getBuildingPresentation(b.type, def, nation);
  const hp = b.hp / Math.max(1, b.maxHp);
  const sprite = bdBuildingSprite(b.type, def, b.side, nation, NATIONS[nation].roof,
    variant, hp < .30 ? 2 : hp < .66 ? 1 : 0, 0);
  if (!sprite) return false;
  const g = sprite.c.getContext('2d');
  g.save();
  g.resetTransform();
  bdApplyBuildingArtTransform(g, b, nation, presentation, rotation);
  const inverse = g.getTransform().inverse();
  g.restore();
  const x = inverse.a * across + inverse.c * down + inverse.e;
  const y = inverse.b * across + inverse.d * down + inverse.f;
  if (x < sprite.x || x >= sprite.x + sprite.w || y < sprite.y || y >= sprite.y + sprite.h) return false;
  return g.getImageData(
    Math.floor((x - sprite.x) * sprite.c.width / sprite.w),
    Math.floor((y - sprite.y) * sprite.c.height / sprite.h), 1, 1).data[3] > 148;
}

/**
 * The per-building entry point. One blit for the piece, plus selection and
 * health, both in the reserved UI hue family.
 */
function drawBuilding(building, world, fieldMill = null, outlines = null, marked = false) {
  ctx.save();
  ctx.translate(building.x, building.y);
  const nation = building.nation || world.sides[building.side].nation;
  const presentation = getBuildingPresentation(building.type, BUILDING_TYPES[building.type], nation);
  const ground = bdBuildingGroundProfile(building, nation, presentation);
  if (building.selected) {
    ctx.strokeStyle = '#E8DCA8';
    ctx.lineWidth = 2 / camera.zoom;
    if (isFortificationType(building.type)) {
      const axis = fortificationAxis(building.orientation);
      const normal = { x: -axis.y, y: axis.x };
      const corners = [
        bdFortPoint(axis, normal, -building.w * 0.5, -building.h * 0.5, 0),
        bdFortPoint(axis, normal, building.w * 0.5, -building.h * 0.5, 0),
        bdFortPoint(axis, normal, building.w * 0.5, building.h * 0.5, 0),
        bdFortPoint(axis, normal, -building.w * 0.5, building.h * 0.5, 0),
      ];
      ctx.beginPath(); ctx.moveTo(corners[0].x, corners[0].y);
      for (let index = 1; index < corners.length; index++) ctx.lineTo(corners[index].x, corners[index].y);
      ctx.closePath(); ctx.stroke();
    } else if (presentation?.groundRadius || circusProfile(building, nation)) {
      ctx.save();
      ctx.rotate(-(camera.rotation || 0));
      ctx.beginPath();
      ctx.ellipse(0, 0, presentation.apronRx, presentation.apronRy, 0, 0, BD_TAU);
      ctx.stroke();
      ctx.restore();
    } else if (ground) {
      ctx.save();
      ctx.rotate(-(camera.rotation || 0));
      ctx.beginPath();
      ctx.ellipse(ground.centerX, ground.centerY, ground.width * 0.53, ground.depth * 0.54, 0, 0, BD_TAU);
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.save();
      if (building.type !== 'farm' && !BUILDING_TYPES[building.type]?.rail && !BUILDING_TYPES[building.type]?.wallAttachment) {
        ctx.rotate(-(camera.rotation || 0));
      }
      ctx.beginPath();
      ctx.ellipse(0, presentation?.pavingCenterY ?? building.h * 0.22, building.radius, building.radius * 0.48, 0, 0, BD_TAU);
      ctx.stroke();
      ctx.restore();
    }
  }

  const baseRotation = building.type !== 'farm' ? -(camera.rotation || 0) : 0;
  if (baseRotation) ctx.rotate(baseRotation);

  // Gameplay footprints stay compact enough for mass-army pathfinding, while
  // the painted architecture is enlarged around its contact line. Scaling
  // from the origin would push the whole building down the board; this pivot
  // keeps foundations planted and sends the added mass upward into the roof,
  // tower and rampart where it belongs.
  const visualScale = presentation?.visualScale || 1;
  const visualGroundY = bdVisualGroundY(building);
  ctx.save();
  bdApplyBuildingArtTransform(ctx, building, nation, presentation, camera.rotation);
  if (building.complete) drawCompleteBuilding(building, nation, world.time, world, fieldMill, outlines, marked);
  else {
    drawFoundation(building, nation, world.time, world, fieldMill);
    if (outlines?.count) {
      // Construction sheets and scaffolds cross-fade. Replay that same paint
      // into the small overlap mask so gaps between the beams stay open.
      const [x, y, w, h] = bdBoxFor(building.type, BUILDING_TYPES[building.type]);
      const { artWidth, top } = bdConstructionSheetLayout(building, nation);
      const margin = circusProfile(building, nation) ? 24 : 0;
      const left = Math.min(x, -artWidth / 2 - margin);
      const upper = Math.min(y, top, ground ? ground.top / visualScale - 18 : y);
      outlines.cover(ctx, left, upper, Math.max(x + w, artWidth / 2 + margin) - left,
        Math.max(y + h, top + artWidth) - upper,
        mask => drawFoundation(building, nation, world.time, world, fieldMill, mask));
    }
  }
  if (building.complete && building.repairing) {
    const sprite = nation === 'starwars' && ground && bdConstructionSprite(building, nation, world.time);
    if (sprite?.groundShadow) drawWelders(ctx, sprite, building.repairProgress || 0, world.time, building.id);
    else bdDrawRepairOverlay(building, world.time, ground, visualScale);
  }
  ctx.restore();

  if (building.selected || building.hp < building.maxHp || !building.complete) {
    const width = Math.min(110, building.w * 0.75 * visualScale);
    const unscaledY = isFortificationType(building.type)
      ? (building.type === 'gate' ? -76 : -57)
      : building.type === 'wall_stairs' ? -68
      : -building.h * 0.82 - 10;
    const circus = circusProfile(building, nation);
    const y = circus && !building.complete
      ? circus.depth / 2 - circus.height * circusLift(building.progress).scaffold - 17
      : ground && nation === 'england'
      ? ground.top - 12 + (building.complete ? 0 : (ground.depth / 2 - ground.top)
        * Math.max(0, .8 - 1.08 * building.progress) - (15 + ground.width * .05)
        * bdClamp((1 - building.progress) * 8, 0, 1))
      : ground && nation === 'ottoman'
      ? ground.top - 11 + (building.complete ? 0 : Math.max(0,
        (ground.depth * .5 - ground.top) * (ottomanBuildLine(building.progress) - .22) - 20))
      : ground && (nation === 'starwars' || nation === 'pirates')
      ? Math.min(0, ground.top + (1 - constructionHeight(building.progress ?? 1)) * (ground.depth / 2 - ground.top)) - (building.complete ? 19 : 47)
      : ground
      ? (building.complete || nation === 'hogwarts' ? ground.top : bdConstructionSheetTop(building, nation,
        bdTargetConstructionArtWidth(building, nation)) * visualScale) - 7
      : visualGroundY + (unscaledY - visualGroundY) * visualScale;
    const fraction = building.complete ? building.hp / building.maxHp : building.progress;
    ctx.fillStyle = 'rgba(26,23,15,0.72)';
    ctx.fillRect(-width / 2, y, width, 5);
    ctx.fillStyle = building.complete
      ? bdBarColour(BD_HP_BAR, fraction)
      : bdBarColour(BD_PROG_BAR, fraction);
    ctx.fillRect(-width / 2, y, width * Math.max(0, fraction), 5);
    ctx.strokeStyle = 'rgba(74,68,50,0.9)';
    ctx.lineWidth = 0.8;
    ctx.strokeRect(-width / 2, y, width, 5);
  }

  ctx.restore();
}

function drawBuildingCollapse(destruction, worldTime) {
  if (!destruction || destruction.duration <= 0) return;
  const progress = Math.max(0, Math.min(1, destruction.age / destruction.duration));
  const fall = Math.max(0, (progress - 0.12) / 0.88);
  const shake = Math.sin(progress * Math.PI * 16 + destruction.id) * (1 - progress) * 2.8;
  const squash = Math.max(0.18, 1 - fall * 0.82);
  const fade = progress < 0.58 ? 1 : 1 - (progress - 0.58) / 0.42;

  ctx.save();
  const presentation = getBuildingPresentation(
    destruction.type,
    BUILDING_TYPES[destruction.type],
    destruction.nation,
  );
  const visualScale = presentation?.visualScale || 1;
  ctx.translate(destruction.x, destruction.y);
  if (destruction.type !== 'farm') ctx.rotate(-(camera.rotation || 0));
  const circus = circusProfile(destruction);
  if (circus) {
    const sprite = bdBuildingSprite(destruction.type, BUILDING_TYPES[destruction.type], destruction.side,
      destruction.nation, NATIONS[destruction.nation].roof, bdVisualVariant(destruction, destruction.nation), 2, 0);
    bdApplyBuildingArtTransform(ctx, destruction, destruction.nation, presentation, camera.rotation);
    if (sprite) drawCircusCollapse(ctx, sprite, circus, visualScale, destruction);
    ctx.restore();
    return;
  }
  if (destruction.nation === 'ottoman' && ottomanBase(destruction.type)) {
    const sprite = ottomanSprite(destruction);
    if (sprite?.ottoman) {
      bdApplyBuildingArtTransform(ctx, destruction, destruction.nation, presentation, camera.rotation);
      drawOttomanCollapse(ctx, destruction, sprite, progress);
      ctx.restore();
      return;
    }
  }
  const ruin = getFacadeDamageSprite(destruction, destruction.nation);
  if (ruin?.facade) {
    bdApplyBuildingArtTransform(ctx, destruction, destruction.nation, presentation, camera.rotation);
    drawFallingMasonry(ctx, ruin, progress, destruction.builtFraction);
    if (destruction.nation === 'starwars') drawImpactDust(ctx, ruin.facade, progress);
    ctx.restore();
    return;
  }
  ctx.translate(shake, fall * destruction.h * 0.12 * visualScale);
  ctx.globalAlpha = Math.max(0, fade);
  ctx.transform(1 + fall * 0.05, 0, -fall * 0.08, squash, 0,
    destruction.h * fall * 0.2 * visualScale);
  bdApplyBuildingArtTransform(ctx, destruction, destruction.nation, presentation, camera.rotation);
  drawCompleteBuilding(destruction, destruction.nation, worldTime);
  ctx.restore();
}


/* ---------------------------------------------------------------------------
   11. MODULE WRAPPER  (see the report — the integration target moved)
   The brief asked for a self-contained fragment to splice into render.js, and
   everything above is exactly that. But render.js was refactored into real ES
   modules mid-task: it is now 517 lines and imports terrain / infantry /
   decals / effects / mounted / villager / composite from ./gfx/*.js. buildings
   is the only subsystem still inlined.

   To land this as js/gfx/buildings.js instead of a splice, add the four lines
   marked ADD below and delete nothing else. `ctx` and `camera` are injected
   the same way decals.js takes setDecalCtx and composite.js takes
   setCompositeRefs, so the five call signatures stay byte-identical.

   ADD at the top of the file:
     import { BUILDING_TYPES, NATIONS } from '../config.js';
     let ctx = null;
     let camera = { zoom: 1 };
     function setBuildingRefs(refs) {
       if (refs.ctx) ctx = refs.ctx;
       if (refs.camera) camera = refs.camera;
     }

   ADD at the bottom:
     export {
       setBuildingRefs, bdResetCaches,
       drawResourceNode, drawFarm, drawFoundation,
       drawCompleteBuilding, drawBuilding,
     };

   THEN in render.js:
     import { setBuildingRefs, bdResetCaches, drawResourceNode, drawFarm,
              drawFoundation, drawCompleteBuilding, drawBuilding }
       from './gfx/buildings.js';
     - delete the five inline painters (currently at ~183, 237, 257, 272, 398)
       and the now-unused `seeded()` helper above them
     - in initRender(): setBuildingRefs({ ctx, camera });
     - in startBattle(): bdResetCaches();   // frees baked stamps between battles
   ------------------------------------------------------------------------ */

export {
  setBuildingRefs, bdResetCaches, getBuildingPresentation, getBuildingPavingLayout,
  getProductionBuildingVisibleSize, getBuildingConstructionArtWidth,
  bdConstructionArtFrame, bdFortViewAngle,
  drawResourceNode, drawFarm, drawFarmForeground, drawFoundation,
  drawCompleteBuilding, drawBuilding, drawBuildingCollapse,
};
