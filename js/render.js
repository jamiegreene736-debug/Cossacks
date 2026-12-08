// Rendering: procedural sprite atlases plus selected production building art,
// terrain and corpse-decal canvases, camera transform, effects, and minimap.

import { WORLD, NATIONS, UNIT_TYPES, BUILDING_TYPES } from './config.js';
import { buildTerrain, drawTerrain, drawTree, buildMinimapTerrain, visitVisibleTerrainTrees, drawTerrainTree } from './gfx/terrain.js';
import { characterBakeBox, getRegisteredCharacterPose } from './gfx/character-registration.js';
import { drawSoldier, INF_W, INF_H, INF_AX, INF_AY } from './gfx/infantry.js';
import {
  setDecalCtx, buildDecalStamps, paintDecal, decalOpacity, isDecalExpired,
} from './gfx/decals.js';
import { setEffectsCamera, setEffectsView, buildParticleTextures,
         resetEffectFields, fxNoteDecal, drawSmokeUnder, drawBuildingFires,
         drawEffects } from './gfx/effects.js';
import { getTerrainCanvas } from './gfx/terrain.js';
import { getTrampleCanvas } from './gfx/decals.js';
import { drawCavalry, drawCannon, paintArtilleryWheelPhase } from './gfx/mounted.js';
import { drawWorker, VL_W, VL_H, VL_AX, VL_AY } from './gfx/villager.js';
import {
  MILITARY_ART_ROWS,
  MILITARY_ART_SPECS,
  VILLAGER_COMBAT_ART_SPEC,
  VILLAGER_CARRY_ART_SPECS,
  WOMAN_VILLAGER_ART_SPECS,
  WOMAN_VILLAGER_CANNON_ART_SPEC,
  FACTION_CHARACTER_ART_SPECS,
  WITCH_BROOM_ART_SPEC,
  getProductionArt,
  getProductionFrameSlice,
} from './gfx/art-assets.js';
import { fortificationCorners, isFortificationType } from './fortifications.js';
import { getWomanVillagerFrame, getWorkerFrame } from './worker-animation.js';
import { ARTILLERY_ROLL_FRAMES, getMilitaryFrame } from './military-animation.js';
import { getCharacterMotion } from './character-animation.js';
import { drawPrintedModel } from './gfx/printed-models.js';
import { drawFortificationGroundShadows } from './gfx/fortification-shadows.js';
import { drawHogwartsTrain, drawRailwayEntity } from './gfx/railways.js';
import {
  getVisibleSettlementLanterns, drawSettlementLantern, drawSettlementPaths, resetSettlementPathCache,
} from './gfx/settlement-paths.js';
import {
  getWitchFlightFrame, getWitchFlightVisual, isBroomWitch,
} from './witch-flight.js';
import { STATION_CONSTRUCTOR_TYPE, STATION_TYPE, TRACK_TYPE } from './railways.js';
import {
  chooseRenderDpr, circleIntersectsBounds, getVisibleWorldBounds,
} from './render-performance.js';
import {
  clampCameraZoom, normalizeViewRotation, rotatedViewHalfExtents, screenPointToWorld,
  screenVectorToWorld, stepCameraZoom, turnView as nextViewRotation,
  viewMirrorsHorizontalFacing,
} from './camera.js';
import { playerTeam } from './teams.js';
import { setBuildingRefs, bdResetCaches, drawResourceNode, drawFarm,
         drawFarmForeground, drawFoundation, drawCompleteBuilding, drawBuilding,
         drawBuildingCollapse, drawRampartCover, getFortificationRenderProfile } from './gfx/buildings.js';
import { setCompositeRefs, setCompositeView, setCompositeTrampleLayer,
         buildCompositeTextures, buildMinimapBase, drawLightingPass,
         drawTowerAttackRanges, drawSelection, drawHealthBars, drawOrderFlags, drawDragRect,
         drawMinimap } from './gfx/composite.js';

const SCALE = 4; // sprite atlas oversampling — 4 keeps figures crisp at 2.4x zoom

// Reserved side colours. These appear nowhere else in the world, so side
// identity survives even a mirror matchup (England vs England).
const SIDE_RIM = ['#3E78B8', '#B8483E', '#4FAE8B', '#C67A2F', '#7365D6'];
const PRODUCTION_WORKER = Object.freeze({
  w: 38, h: 44, ax: 19, ay: 36.5, sourceW: 384, sourceH: 448,
});
export const CHARACTER_SCALE_TIERS = Object.freeze({
  worker: Object.freeze({ width: PRODUCTION_WORKER.w, height: PRODUCTION_WORKER.h }),
  infantry: Object.freeze({
    width: MILITARY_ART_SPECS.musk.w,
    height: MILITARY_ART_SPECS.musk.h,
  }),
  mounted: Object.freeze({
    width: MILITARY_ART_SPECS.cav.w,
    height: MILITARY_ART_SPECS.cav.h,
  }),
  equipment: Object.freeze({
    width: MILITARY_ART_SPECS.gun.w,
    height: MILITARY_ART_SPECS.gun.h,
  }),
});
const PRODUCTION_WORKER_ART = Object.freeze({
  england: 'englishVillager',
  ottoman: 'ottomanVillager',
});
const RAILWAY_BUILDING_TYPES = new Set([STATION_CONSTRUCTOR_TYPE, STATION_TYPE, TRACK_TYPE]);

export const camera = { x: 660, y: WORLD.h / 2, zoom: 0.9, rotation: 0 };

let canvas, ctx, mmCanvas, mmCtx;
let cw = 0, ch = 0, dpr = 1;
let decalCanvas = null, decalCtx = null;
let nextDecalFadeRepaintAt = 0;
let mmTerrain = null;
let sprites = null; // sprites[side][type] = {frames: [dir][frame], w,h,ax,ay}
const visibleBuildings = [];
const sceneItems = [];
const scenePool = [];
const visibleSupports = new Map();
const raisedSelection = [null];
let victoryRainbowKey = '';
let victoryRainbowStartedAt = 0;

function drawVictoryRainbow(world) {
  const active = world?.state === 'ended' && world.winner === playerTeam(world);
  if (!active) {
    victoryRainbowKey = '';
    victoryRainbowStartedAt = 0;
    return;
  }
  const key = `${world.winner}:${Math.round(world.time * 10)}`;
  if (victoryRainbowKey !== key) {
    victoryRainbowKey = key;
    victoryRainbowStartedAt = performance.now();
  }
  const age = (performance.now() - victoryRainbowStartedAt) / 1000;
  const appear = Math.min(1, age / 0.38);
  const ease = 1 - Math.pow(1 - appear, 3);
  const shimmer = 0.5 + Math.sin(age * 4.7) * 0.5;
  const cx = cw * 0.50;
  const cy = ch * 1.10;
  const baseRadius = Math.max(cw * 0.42, Math.min(cw * 0.78, ch * 0.96));
  const bands = [
    ['#e74d4d', 0],
    ['#f28b2f', 1],
    ['#f4d553', 2],
    ['#6dcf67', 3],
    ['#54a8f0', 4],
    ['#7057d8', 5],
  ];

  ctx.save();
  ctx.globalAlpha = 0.18 * ease;
  ctx.globalCompositeOperation = 'lighter';
  const sky = ctx.createLinearGradient(0, 0, 0, ch);
  sky.addColorStop(0, 'rgba(107,153,211,0.30)');
  sky.addColorStop(0.42, 'rgba(255,234,174,0.18)');
  sky.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, cw, ch);

  ctx.lineCap = 'round';
  ctx.shadowColor = 'rgba(255,255,255,0.55)';
  ctx.shadowBlur = 18 + shimmer * 10;
  for (const [color, index] of bands) {
    ctx.strokeStyle = color;
    ctx.globalAlpha = (0.72 - index * 0.035) * ease;
    ctx.lineWidth = Math.max(10, Math.min(26, cw * 0.014));
    ctx.beginPath();
    ctx.arc(cx, cy, baseRadius - index * ctx.lineWidth * 1.08, Math.PI + 0.05, Math.PI * 2 - 0.05);
    ctx.stroke();
  }

  ctx.shadowBlur = 0;
  ctx.globalAlpha = 0.56 * ease;
  ctx.strokeStyle = 'rgba(255,247,214,0.62)';
  ctx.lineWidth = 1.3;
  for (let i = 0; i < 18; i++) {
    const a = Math.PI + 0.18 + i / 17 * (Math.PI - 0.36);
    const r0 = baseRadius * 0.60;
    const r1 = baseRadius * (0.92 + 0.04 * Math.sin(age * 2 + i));
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.stroke();
  }

  const cloud = (x, y, scale) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.globalAlpha = 0.86 * ease;
    ctx.fillStyle = 'rgba(255,248,223,0.90)';
    ctx.strokeStyle = 'rgba(181,197,213,0.42)';
    ctx.lineWidth = 1.2;
    for (const [px, py, rx, ry] of [
      [-42, 10, 34, 19], [-18, -3, 37, 25], [18, -8, 42, 28], [50, 7, 34, 19],
      [3, 12, 68, 22],
    ]) {
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  };
  cloud(cx - baseRadius * 0.97, cy - 16, Math.max(0.62, Math.min(1.1, cw / 1450)));
  cloud(cx + baseRadius * 0.97, cy - 16, Math.max(0.62, Math.min(1.1, cw / 1450)));

  ctx.globalAlpha = 0.74 * ease;
  for (let i = 0; i < 34; i++) {
    const a = Math.PI + 0.10 + ((i * 0.618) % 1) * (Math.PI - 0.20);
    const r = baseRadius * (0.58 + ((i * 37) % 31) / 100);
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r + Math.sin(age * 3 + i) * 6;
    const size = 1.6 + ((i * 11) % 5) * 0.38;
    ctx.fillStyle = i % 3 === 0 ? '#fff7ce' : i % 3 === 1 ? '#cbeeff' : '#ffe2f1';
    ctx.beginPath();
    ctx.moveTo(x, y - size * 2);
    ctx.lineTo(x + size, y);
    ctx.lineTo(x, y + size * 2);
    ctx.lineTo(x - size, y);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawThrowingTorch(unit, x, y, visualFacing = unit.facing) {
  if (!(unit.torchT > 0)) return;
  const facing = visualFacing >= 0 ? 1 : -1;
  const progress = Math.max(0, Math.min(1, 1 - unit.torchT / 0.48));
  const mounted = unit.type === 'cav';
  const shoulderX = x + facing * (mounted ? 3 : 1);
  const shoulderY = y - (mounted ? 20 : 18);
  const reach = 7 + Math.sin(progress * Math.PI) * 8;
  const handX = shoulderX + facing * reach;
  const handY = shoulderY - 5 - Math.sin(progress * Math.PI) * 6;
  const headX = handX + facing * 8;
  const headY = handY - 7;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = SIDE_RIM[unit.side] || '#873936';
  ctx.lineWidth = 3.2;
  ctx.beginPath(); ctx.moveTo(shoulderX, shoulderY); ctx.lineTo(handX, handY); ctx.stroke();
  ctx.strokeStyle = '#8B5A2B';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(handX - facing * 3, handY + 3); ctx.lineTo(headX, headY); ctx.stroke();
  ctx.strokeStyle = '#241711';
  ctx.lineWidth = 4.4;
  ctx.beginPath(); ctx.moveTo(headX - facing * 2.5, headY + 2); ctx.lineTo(headX + facing * 2.5, headY - 2); ctx.stroke();
  ctx.globalCompositeOperation = 'lighter';
  ctx.shadowColor = '#FF7A20';
  ctx.shadowBlur = 8;
  ctx.fillStyle = '#E64A16';
  ctx.beginPath();
  ctx.moveTo(headX - 4, headY); ctx.quadraticCurveTo(headX, headY - 12, headX + 4, headY - 2);
  ctx.quadraticCurveTo(headX + 5, headY + 4, headX, headY + 5);
  ctx.quadraticCurveTo(headX - 5, headY + 3, headX - 4, headY); ctx.fill();
  ctx.fillStyle = '#FFE08A';
  ctx.beginPath(); ctx.ellipse(headX, headY, 2.1, 4.2, 0.3 * facing, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function drawStarWarsEnergyBlade(unit, visualFacing = unit.facing) {
  if (unit.unitType !== 'starwars_blade_guard' || !(unit.fireT > 0)) return;
  const facing = visualFacing >= 0 ? 1 : -1;
  const attack = Math.max(0, Math.min(1, 1 - unit.fireT / 0.12));
  const pivotX = facing * 2;
  const pivotY = -23;
  const startAngle = facing > 0 ? -2.35 : Math.PI + 2.35;
  const endAngle = facing > 0 ? 0.32 : Math.PI - 0.32;
  const currentAngle = startAngle + (endAngle - startAngle) * attack;
  const bladeLength = 31;
  const tipX = pivotX + Math.cos(currentAngle) * bladeLength;
  const tipY = pivotY + Math.sin(currentAngle) * bladeLength;
  const fade = 0.68 + Math.sin(attack * Math.PI) * 0.32;

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  ctx.globalAlpha = 0.17 * fade;
  ctx.strokeStyle = '#278dff';
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.arc(pivotX, pivotY, bladeLength, startAngle, currentAngle, facing < 0);
  ctx.stroke();
  ctx.globalAlpha = 0.5 * fade;
  ctx.strokeStyle = '#4ed8ff';
  ctx.lineWidth = 3.8;
  ctx.stroke();
  ctx.globalAlpha = 0.92 * fade;
  ctx.strokeStyle = '#f6ffff';
  ctx.lineWidth = 1.25;
  ctx.stroke();

  ctx.globalAlpha = 0.34 * fade;
  ctx.strokeStyle = '#2da8ff';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(pivotX, pivotY);
  ctx.lineTo(tipX, tipY);
  ctx.stroke();
  ctx.globalAlpha = 0.98 * fade;
  ctx.strokeStyle = '#f8ffff';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

// ---------- Setup ----------

export function initRender(gameCanvas, minimapCanvas) {
  canvas = gameCanvas;
  ctx = canvas.getContext('2d', { alpha: false });
  mmCanvas = minimapCanvas;
  mmCtx = mmCanvas.getContext('2d');
  setEffectsCamera(camera);
  setCompositeRefs({ camera, mmCanvas, mmCtx });
  setBuildingRefs({ ctx, camera });
  resize();
  window.addEventListener('resize', resize);
}

function resize() {
  dpr = chooseRenderDpr(window.devicePixelRatio);
  cw = window.innerWidth;
  ch = window.innerHeight;
  canvas.width = Math.round(cw * dpr);
  canvas.height = Math.round(ch * dpr);
  canvas.style.width = cw + 'px';
  canvas.style.height = ch + 'px';
  canvas.dataset.renderScale = String(dpr);
  setEffectsView(cw, ch);
  setCompositeView(cw, ch, dpr);
  buildCompositeTextures();   // grade/vignette gradients are viewport-sized
}

export function getViewSize() { return { w: cw, h: ch }; }

export function screenToWorld(sx, sy) {
  return screenPointToWorld(camera, cw, ch, sx, sy);
}

export function screenPanToWorld(dx, dy) {
  return screenVectorToWorld(camera, dx, dy);
}

export function rotateView(direction) {
  camera.rotation = nextViewRotation(camera.rotation, direction);
  clampCamera();
  return camera.rotation;
}

export function zoomView(direction) {
  camera.zoom = stepCameraZoom(camera.zoom, direction);
  clampCamera();
  return camera.zoom;
}

export function clampCamera() {
  camera.zoom = clampCameraZoom(camera.zoom);
  const extents = rotatedViewHalfExtents(camera, cw, ch);
  const halfW = extents.x, halfH = extents.y;
  const m = 0;
  camera.x = Math.max(halfW - m, Math.min(WORLD.w - halfW + m, camera.x));
  camera.y = Math.max(halfH - m, Math.min(WORLD.h - halfH + m, camera.y));
  if (WORLD.w + 2 * m < 2 * halfW) camera.x = WORLD.w / 2;
  if (WORLD.h + 2 * m < 2 * halfH) camera.y = WORLD.h / 2;
}

export function minimapToWorld(mx, my) {
  return { x: mx / mmCanvas.width * WORLD.w, y: my / mmCanvas.height * WORLD.h };
}

// ---------- Battle setup ----------

export function startBattle(world) {
  bdResetCaches();   // drop baked building stamps from the previous battle
  resetSettlementPathCache();
  buildTerrain();
  decalCanvas = document.createElement('canvas');
  decalCanvas.width = WORLD.w;
  decalCanvas.height = WORLD.h;
  decalCtx = decalCanvas.getContext('2d');
  setDecalCtx(decalCtx);
  buildDecalStamps(world);
  nextDecalFadeRepaintAt = 0;
  redrawDecalCanvas(world);
  buildParticleTextures();
  resetEffectFields();   // so a rematch does not inherit last game's powder
  sprites = world.sides.map((side, sideIndex) => buildNationSprites(side.nation, sideIndex));
  mmTerrain = buildMinimapTerrain(mmCanvas.width, mmCanvas.height);
  setCompositeRefs({ mmTerrain });
  setCompositeTrampleLayer(getTrampleCanvas());
  buildMinimapBase(getTerrainCanvas());
  const townCenter = world.buildings.find(building => building.side === 0 && building.type === 'town_center');
  camera.x = townCenter?.x || 660;
  camera.y = townCenter?.y || WORLD.h / 2;
  camera.zoom = Math.max(0.62, Math.min(1.15, ch / 1050));
  camera.rotation = 0;
  clampCamera();
}

function redrawDecalCanvas(world) {
  if (!decalCtx) return;
  decalCtx.clearRect(0, 0, WORLD.w, WORLD.h);
  for (const decal of world.decals || []) {
    paintDecal(decal, { opacity: decalOpacity(decal, world.time), stampWear: false });
  }
}

function updateTimedDecals(world) {
  if (!world?.decals?.length) return;
  const now = Number.isFinite(world.time) ? world.time : 0;
  let removed = false;
  let fading = false;
  const kept = [];
  for (const decal of world.decals) {
    if (isDecalExpired(decal, now)) {
      removed = true;
      continue;
    }
    if (decalOpacity(decal, now) < 1) fading = true;
    kept.push(decal);
  }
  if (removed) world.decals = kept;
  if (removed || (fading && now >= nextDecalFadeRepaintAt)) {
    redrawDecalCanvas(world);
    nextDecalFadeRepaintAt = now + 1;
  } else if (!fading) {
    nextDecalFadeRepaintAt = now + 1;
  }
}


// ---------- Sprite atlases ----------

function frameCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w * SCALE; c.height = h * SCALE;
  const g = c.getContext('2d');
  g.scale(SCALE, SCALE);
  g.lineCap = 'round';
  return [c, g];
}

function mirror(c) {
  const m = document.createElement('canvas');
  m.width = c.width; m.height = c.height;
  const g = m.getContext('2d');
  g.translate(c.width, 0);
  g.scale(-1, 1);
  g.drawImage(c, 0, 0);
  return m;
}

// Measured on the authored raised/low work poses in the 38×44 worker frame.
// Keep each replacement implement in both hands as the worker changes pose.
const WORKER_TOOL_SOCKETS = {
  england: [
    { grip: [16.7, 9.4], head: [13.9, 5.4], clear: [12.6, 2.3, 3.6, 5.1] },
    { grip: [25.8, 21.9], head: [28.5, 22.1], clear: [27.1, 20.6, 3.3, 4.7] },
  ],
  ottoman: [
    { grip: [16.5, 9.1], head: [13.1, 7.2], clear: [11.5, 4, 4.1, 4.1] },
    { grip: [16.8, 22.6], head: [15.1, 23.8], clear: [14.2, 23.8, 3.6, 3.2] },
  ],
};

function paintProductionToolHead(g, action, grip, head) {
  const angle = Math.atan2(head[1] - grip[1], head[0] - grip[0]);
  const steel = '#9da49e';
  const steelEdge = '#e8e0c7';
  const steelLine = '#292b29';

  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = '#2b2117';
  g.lineWidth = 1.45;
  g.beginPath();
  g.moveTo(grip[0], grip[1]);
  g.lineTo(head[0], head[1]);
  g.stroke();
  g.strokeStyle = '#8a5b30';
  g.lineWidth = 0.8;
  g.stroke();

  g.translate(head[0], head[1]);
  g.rotate(angle);
  g.strokeStyle = steelLine;
  g.fillStyle = steel;

  if (action === 'mine') {
    g.lineWidth = 1.65;
    g.beginPath();
    g.moveTo(-0.35, -3.5);
    g.quadraticCurveTo(0.75, 0, -0.05, 3.5);
    g.stroke();
    g.strokeStyle = steelEdge;
    g.lineWidth = 0.45;
    g.stroke();
  } else if (action === 'farm') {
    g.lineWidth = 0.8;
    g.strokeRect(-0.35, 0.1, 2.6, 3.15);
    g.fillRect(-0.35, 0.1, 2.6, 3.15);
    g.strokeStyle = steelEdge;
    g.lineWidth = 0.35;
    g.beginPath();
    g.moveTo(1.95, 0.45);
    g.lineTo(1.95, 2.9);
    g.stroke();
  } else if (action === 'forage') {
    g.lineWidth = 1.55;
    g.beginPath();
    g.moveTo(0, 0.1);
    g.quadraticCurveTo(3.6, 2.6, 0.5, 3.8);
    g.stroke();
    g.strokeStyle = steelEdge;
    g.lineWidth = 0.45;
    g.stroke();
  } else if (action === 'build') {
    g.lineWidth = 0.8;
    g.strokeRect(-0.7, -2.8, 3.2, 5.6);
    g.fillStyle = '#745137';
    g.fillRect(-0.7, -2.8, 3.2, 5.6);
    g.strokeStyle = steelEdge;
    g.lineWidth = 0.35;
    g.beginPath();
    g.moveTo(0, -2.5);
    g.lineTo(0, 2.5);
    g.stroke();
  } else {
    g.lineWidth = 0.85;
    g.beginPath();
    g.moveTo(-0.25, -0.55);
    g.lineTo(2.9, -2.25);
    g.quadraticCurveTo(3.75, 0.3, 2.2, 2.85);
    g.lineTo(-0.2, 0.8);
    g.closePath();
    g.fill();
    g.stroke();
    g.strokeStyle = steelEdge;
    g.lineWidth = 0.35;
    g.beginPath();
    g.moveTo(2.65, -1.9);
    g.quadraticCurveTo(3.45, 0.3, 2.05, 2.45);
    g.stroke();
  }
  g.restore();
}

function paintProductionFooting(g, def, side) {
  // Bake contact and the team marker underneath the figure. A tight, graduated
  // footprint keeps grass and the stone walk visible beneath a crowded rank.
  const radius = def.baseRadiusX || 8;
  const depth = def.baseRadiusY || 2;
  g.save();
  g.translate(def.ax, def.ay);
  g.scale(radius, depth);
  const shadow = g.createRadialGradient(0, 0, 0, 0, 0, 1);
  shadow.addColorStop(0, 'rgba(23,25,35,0.48)');
  shadow.addColorStop(0.56, 'rgba(30,31,40,0.26)');
  shadow.addColorStop(1, 'rgba(32,34,43,0)');
  g.fillStyle = shadow;
  g.fillRect(-1, -1, 2, 2);
  g.restore();
  if (!def.military) return;
  g.save();
  g.strokeStyle = SIDE_RIM[side];
  g.globalAlpha = 0.83;
  g.lineWidth = 1;
  g.beginPath();
  g.ellipse(def.ax, def.ay - 0.3, radius * 0.86, depth * 0.82, 0, 0.12, Math.PI - 0.12);
  g.stroke();
  g.restore();
}

function withProductionMilitaryArt(type, nationKey, fallback) {
  const spec = MILITARY_ART_SPECS[type];
  const image = spec ? getProductionArt(spec.key) : null;
  const walkImage = spec?.walk ? getProductionArt(spec.walk.key) : null;
  const sourceRow = MILITARY_ART_ROWS[nationKey] ?? 0;
  if (!spec || !image || sourceRow === undefined) return fallback;

  return {
    ...fallback,
    w: spec.w,
    h: spec.h,
    ax: spec.ax,
    ay: spec.ay,
    baseRadiusX: spec.baseRadiusX,
    baseRadiusY: spec.baseRadiusY,
    military: true,
    production: {
      key: spec.key, image,
      sourceW: spec.sourceW,
      sourceH: spec.sourceH,
      sourceRow,
      frameXBounds: spec.frameXBounds?.[nationKey],
    },
    walkProduction: walkImage ? {
      key: spec.walk.key, image: walkImage,
      sourceW: spec.walk.sourceW,
      sourceH: spec.walk.sourceH,
      sourceRow,
    } : null,
  };
}

function paintProductionWorkerTool(g, nationKey, action, phase) {
  const socket = WORKER_TOOL_SOCKETS[nationKey]?.[phase];
  if (!socket || action === 'chop') return; // the painting already carries an axe
  g.clearRect(...socket.clear);
  paintProductionToolHead(g, action, socket.grip, socket.head);
}

function paintFallbackWorkerMusket(g, phase, w, h) {
  const aim = phase === 'fire';
  const reload = phase === 'reload';
  const y = aim ? h * 0.39 : reload ? h * 0.45 : h * 0.57;
  const x0 = reload ? w * 0.41 : w * 0.18;
  const x1 = reload ? w * 0.73 : w * 0.91;
  g.save();
  g.lineCap = 'round';
  g.strokeStyle = '#211810';
  g.lineWidth = 2.4;
  g.beginPath();
  g.moveTo(x0, y + (reload ? 5 : 1.4));
  g.lineTo(x1, y - (reload ? 12 : 1.4));
  g.stroke();
  g.strokeStyle = '#795331';
  g.lineWidth = 1.35;
  g.stroke();
  g.strokeStyle = '#b7b9b1';
  g.lineWidth = 0.65;
  g.beginPath();
  g.moveTo(reload ? w * 0.5 : w * 0.46, y - (reload ? 2 : 0.3));
  g.lineTo(x1 + (reload ? 0 : 2), y - (reload ? 14 : 1.8));
  g.stroke();
  g.restore();
}

function paintFallbackWomanWorker(g, nat, pose, leg, action) {
  drawWorker(g, nat, pose, leg, action);
}

function paintFallbackWomanCannon(g, nat, pose, side) {
  g.save();
  g.translate(3, 20);
  drawWorker(g, nat, pose === 'deploy' ? 'idle' : 'work', pose === 'fire' ? 1 : 0, 'build');
  g.restore();
  g.save();
  g.translate(34, 24);
  drawCannon(g, nat, pose === 'fire' ? 'fire' : 'idle', side);
  g.restore();
}

function buildFactionCharacterDefs(nationKey, side, nat) {
  const spec = FACTION_CHARACTER_ART_SPECS[nationKey];
  const image = spec ? getProductionArt(spec.key) : null;
  const broomImage = getProductionArt(WITCH_BROOM_ART_SPEC.key);
  if (!spec || !image) return {};
  const defs = {};
  for (const [unitType, sourceRow] of Object.entries(spec.unitRows)) {
    const presentation = getFactionCharacterPresentation(unitType);
    const {
      worker, broomWitch, frame, w, h, ax, ay,
      productionDestW, productionDestH,
    } = presentation;
    const sourceFrames = getFactionCharacterFrameSources(unitType, worker);
    const flightFrameStart = broomWitch && broomImage ? sourceFrames.length : null;
    const frames = sourceFrames.map(sourceFrame => ['idle', 0, null, sourceFrame]);
    if (flightFrameStart !== null) {
      for (let sourceFrame = 0; sourceFrame < WITCH_BROOM_ART_SPEC.columns; sourceFrame++) {
        frames.push(['idle', 0, null, sourceFrame, 'witch-flight']);
      }
    }
    defs[unitType] = {
      w, h, ax, ay,
      flightFrameStart,
      military: !worker,
      baseRadiusX: frame.baseRadiusX,
      baseRadiusY: frame.baseRadiusY,
      production: {
        image, sourceW: spec.sourceW, sourceH: spec.sourceH, sourceRow,
        destW: productionDestW,
        destH: productionDestH,
      },
      flightProduction: flightFrameStart !== null ? {
        image: broomImage,
        sourceW: WITCH_BROOM_ART_SPEC.sourceW,
        sourceH: WITCH_BROOM_ART_SPEC.sourceH,
        sourceRow: 0,
        destW: 96,
        destH: 72,
      } : null,
      frames,
      painter: worker
        ? (g, pose, leg, action) => drawWorker(g, nat, pose, leg, action)
        : (g, pose, leg) => drawSoldier(g, nat, pose, leg, 'musk'),
    };
  }
  return defs;
}

export function getFactionCharacterPresentation(unitType) {
  const worker = Boolean(UNIT_TYPES[unitType]?.worker);
  const broomWitch = unitType === 'witch_worker' || unitType === 'witch_duelist'
    || unitType === 'broom_rider';
  const equipment = unitType === 'killer_klown' || unitType === 'starwars_pulse_cannon';
  const mounted = unitType === 'starwars_skiff_rider' || unitType === 'broom_rider';
  const frame = worker ? {
    ...PRODUCTION_WORKER,
    baseRadiusX: 12,
    baseRadiusY: 2.8,
  } : equipment ? MILITARY_ART_SPECS.gun
    : mounted ? MILITARY_ART_SPECS.cav
      : MILITARY_ART_SPECS.musk;
  const w = broomWitch ? 96 : frame.w;
  const h = broomWitch ? 72 : frame.h;
  const ax = broomWitch ? 48 : frame.ax;
  const ay = broomWitch ? 65 : frame.ay;

  return {
    worker,
    broomWitch,
    equipment,
    mounted,
    frame,
    w,
    h,
    ax,
    ay,
    productionDestW: broomWitch ? frame.w : undefined,
    productionDestH: broomWitch ? frame.h : undefined,
    standingWidth: frame.w,
    standingHeight: frame.h,
  };
}

export function getFactionCharacterFrameSources(unitType, worker = Boolean(UNIT_TYPES[unitType]?.worker)) {
  if (worker) {
    return [
      0,
      1, 0, 3, 1, 0, 3,
      3, 0, 3, 0, 3, 0, 3, 0, 3, 0,
      0, 1, 2, 3,
      1, 0, 3, 1, 1, 0, 3, 1,
    ];
  }
  // Artillery uses a two-frame runtime contract. Its second runtime frame must
  // address the authored firing column rather than the locomotion column.
  if (unitType === 'starwars_pulse_cannon') return [0, 2];
  return [0, 1, 0, 3, 1, 0, 3, 2];
}





function buildNationSprites(nationKey, side = 0) {
  // The painters read an optional `rim` (side colour) and `headgear` off nat.
  const nat = { ...NATIONS[nationKey], rim: SIDE_RIM[side] };
  const out = {};
  const productionWorker = getProductionArt(PRODUCTION_WORKER_ART[nationKey]);
  const productionWorkerCombat = getProductionArt(VILLAGER_COMBAT_ART_SPEC.key);
  const carryArtSpec = VILLAGER_CARRY_ART_SPECS[nationKey];
  const productionWorkerCarry = carryArtSpec ? getProductionArt(carryArtSpec.key) : null;
  const womanArtSpec = WOMAN_VILLAGER_ART_SPECS[nationKey];
  const productionWomanWorker = womanArtSpec ? getProductionArt(womanArtSpec.key) : null;
  const productionWomanCannon = getProductionArt(WOMAN_VILLAGER_CANNON_ART_SPEC.key);
  const workerFrames = [
    ['idle', 0, null, 0],
    ['idle', 1, null, 1], ['idle', 0, null, 0], ['idle', 2, null, 2],
    ['idle', 2, null, 2], ['idle', 0, null, 0], ['idle', 1, null, 1],
    ['build', 0, 'build', 3], ['build', 1, 'build', 0],
    ['work', 0, 'chop', 3], ['work', 1, 'chop', 0],
    ['work', 0, 'mine', 3], ['work', 1, 'mine', 0],
    ['work', 0, 'farm', 3], ['work', 1, 'farm', 0],
    ['work', 0, 'forage', 3], ['work', 1, 'forage', 0],
    ['combat', 0, 'ready', 0, 'combat'],
    ['combat', 1, 'advance', 1, 'combat'],
    ['combat', 0, 'fire', 2, 'combat'],
    ['combat', 0, 'reload', 3, 'combat'],
    ['carry', 1, null, 0, 'carry', 0],
    ['carry', 2, null, 1, 'carry', 0],
    ['carry', 1, null, 2, 'carry', 0],
    ['carry', 2, null, 3, 'carry', 0],
    ['carry', 1, null, 0, 'carry', 1],
    ['carry', 2, null, 1, 'carry', 1],
    ['carry', 1, null, 2, 'carry', 1],
    ['carry', 2, null, 3, 'carry', 1],
  ];
  const workerDefBase = productionWorker ? {
    w: PRODUCTION_WORKER.w,
    h: PRODUCTION_WORKER.h,
    ax: PRODUCTION_WORKER.ax,
    ay: PRODUCTION_WORKER.ay,
    production: {
      key: PRODUCTION_WORKER_ART[nationKey], image: productionWorker,
      sourceW: PRODUCTION_WORKER.sourceW,
      sourceH: PRODUCTION_WORKER.sourceH,
      sourceRow: 0,
    },
    frames: workerFrames,
    painter: (g, pose, leg, action) => drawWorker(g, nat, pose, leg, action),
  } : {
    w: VL_W,
    h: VL_H,
    ax: VL_AX,
    ay: VL_AY,
    frames: workerFrames,
    painter: (g, pose, leg, action) => drawWorker(g, nat, pose, leg, action),
  };
  const workerDef = {
    ...workerDefBase,
    carryProduction: productionWorkerCarry ? {
      key: carryArtSpec.key, image: productionWorkerCarry,
      sourceW: carryArtSpec.sourceW,
      sourceH: carryArtSpec.sourceH,
      sourceRow: 0,
    } : null,
    combatProduction: productionWorkerCombat ? {
      key: VILLAGER_COMBAT_ART_SPEC.key, image: productionWorkerCombat,
      sourceW: VILLAGER_COMBAT_ART_SPEC.sourceW,
      sourceH: VILLAGER_COMBAT_ART_SPEC.sourceH,
      sourceRow: MILITARY_ART_ROWS[nationKey] ?? 0,
    } : null,
  };
  const womanWorkerFrames = [
    ['idle', 0, null, 0],
    ['idle', 1, null, 1], ['idle', 0, null, 0], ['idle', 2, null, 2],
    ['idle', 2, null, 2], ['idle', 0, null, 0], ['idle', 1, null, 1],
    ['build', 0, 'build', 3],
    ['deploy', 0, null, 0, 'combat'],
    ['aim', 0, null, 1, 'combat'],
    ['fire', 0, null, 2, 'combat'],
    ['reload', 0, null, 3, 'combat'],
  ];
  const womanWorkerDef = {
    w: workerDefBase.w, h: workerDefBase.h, ax: workerDefBase.ax, ay: workerDefBase.ay,
    frames: womanWorkerFrames,
    cannonWorker: true,
    production: productionWomanWorker && womanArtSpec ? {
      key: womanArtSpec.key, image: productionWomanWorker,
      sourceW: womanArtSpec.sourceW,
      sourceH: womanArtSpec.sourceH,
      sourceRow: 0,
    } : null,
    combatProduction: productionWomanCannon ? {
      key: WOMAN_VILLAGER_CANNON_ART_SPEC.key, image: productionWomanCannon,
      sourceW: WOMAN_VILLAGER_CANNON_ART_SPEC.sourceW,
      sourceH: WOMAN_VILLAGER_CANNON_ART_SPEC.sourceH,
      sourceRow: MILITARY_ART_ROWS[nationKey] ?? 0,
    } : null,
    painter: (g, pose, leg, action) => paintFallbackWomanWorker(g, nat, pose, leg, action),
    combatPainter: (g, pose) => paintFallbackWomanCannon(g, nat, pose, side),
  };

  const proceduralDefs = {
    villager: workerDef,
    woman_villager: womanWorkerDef,
    musk: { w: INF_W, h: INF_H, ax: INF_AX, ay: INF_AY, frames: [
      ['idle', 0],
      ['idle', 0, null, 0, 'walk'], ['idle', 1, null, 1, 'walk'],
      ['idle', 2, null, 2, 'walk'], ['idle', 0, null, 3, 'walk'],
      ['idle', 1, null, 4, 'walk'], ['idle', 2, null, 5, 'walk'],
      ['fire', 0, null, 3],
    ], painter: (g, pose, leg) => drawSoldier(g, nat, pose, leg, 'musk') },
    pike: { w: INF_W, h: INF_H, ax: INF_AX, ay: INF_AY, frames: [
      ['idle', 0],
      ['idle', 0, null, 0, 'walk'], ['idle', 1, null, 1, 'walk'],
      ['idle', 2, null, 2, 'walk'], ['idle', 0, null, 3, 'walk'],
      ['idle', 1, null, 4, 'walk'], ['idle', 2, null, 5, 'walk'],
      ['attack', 0, null, 3],
    ], painter: (g, pose, leg) => drawSoldier(g, nat, pose, leg, 'pike') },
    // Boxes come from the mounted bounds audit: the painted geometry reaches
    // x=30.19 and x=39.54, so the old 23/27-wide boxes clipped the horse's
    // head and the gun's far crewman outright. Anchor is exactly w/2 so the
    // mirrored facing lines up.
    cav: { w: 33, h: 29, ax: 16.5, ay: 23.4, frames: [
      ['idle', 0],
      ['idle', 0, null, 0, 'walk'], ['idle', 1, null, 1, 'walk'],
      ['idle', 2, null, 2, 'walk'], ['idle', 0, null, 3, 'walk'],
      ['idle', 1, null, 4, 'walk'], ['idle', 2, null, 5, 'walk'],
      ['attack', 0, null, 3],
    ], painter: (g, pose, leg) => drawCavalry(g, nat, pose, leg, side) },
    gun: { w: 41, h: 29, ax: 20.5, ay: 23.4, frames: [
      ['idle', 0], ['fire', 0],
      ...Array.from({ length: ARTILLERY_ROLL_FRAMES }, (_, phase) => ['roll', phase, null, 0]),
    ], painter: (g, pose) => drawCannon(g, nat, pose, side) },
  };
  const defs = {
    ...proceduralDefs,
    musk: withProductionMilitaryArt('musk', nationKey, proceduralDefs.musk),
    pike: withProductionMilitaryArt('pike', nationKey, proceduralDefs.pike),
    cav: withProductionMilitaryArt('cav', nationKey, proceduralDefs.cav),
    gun: withProductionMilitaryArt('gun', nationKey, proceduralDefs.gun),
    ...buildFactionCharacterDefs(nationKey, side, nat),
  };

  for (const [type, def] of Object.entries(defs)) {
    const right = [], left = [];
    const bakedPoses = new Map();
    for (let frameIndex = 0; frameIndex < def.frames.length; frameIndex++) {
      const [
        pose, leg, action = null, sourceFrame = frameIndex, sourceKind = 'default',
        sourceRowOffset = 0,
      ] = def.frames[frameIndex];
      let resolvedSourceFrame = sourceFrame;
      let resolvedSourceRowOffset = sourceRowOffset;
      let production = sourceKind === 'procedural' ? null : sourceKind === 'combat'
        ? def.combatProduction
        : sourceKind === 'witch-flight' ? def.flightProduction
        : sourceKind === 'walk' ? def.walkProduction
          : sourceKind === 'carry' ? def.carryProduction : def.production;
      // Carry art is an enhancement over the base detailed villager. If its
      // file fails independently, keep the production character and reuse the
      // two walking poses instead of changing style to the procedural body.
      if ((sourceKind === 'carry' || sourceKind === 'walk') && !production && def.production) {
        production = def.production;
        resolvedSourceFrame = 1 + (sourceFrame % 2);
        resolvedSourceRowOffset = 0;
      }
      // Several logical frames intentionally refer to the same painting,
      // including civilian strides and themed characters. Share both facings.
      const bakeKey = production
        ? [sourceKind, resolvedSourceFrame, resolvedSourceRowOffset, action, pose === 'roll' ? leg : 0].join('/')
        : null;
      const cached = bakedPoses.get(bakeKey);
      if (cached) {
        right.push(cached[0]);
        left.push(cached[1]);
        continue;
      }
      const row = (production?.sourceRow ?? 0) + resolvedSourceRowOffset;
      const poseBounds = getRegisteredCharacterPose(production?.key, row, resolvedSourceFrame, def.ax, def.ay);
      const workerTool = type === 'villager' && action && sourceKind === 'default';
      const box = characterBakeBox(def, poseBounds, workerTool);
      const [c, g] = frameCanvas(box.w, box.h);
      g.translate(-box.x, -box.y);
      if (production) {
        if (sourceKind !== 'witch-flight') paintProductionFooting(g, def, side);
        g.imageSmoothingEnabled = true;
        g.imageSmoothingQuality = 'high';
        if (poseBounds) {
          const p = poseBounds;
          g.drawImage(production.image, p.sourceX, p.sourceY, p.sourceW, p.sourceH,
            p.destX, p.destY, p.destW, p.destH);
          if (type === 'gun' && pose === 'roll') {
            paintArtilleryWheelPhase(g, production.image, row, p, leg, ARTILLERY_ROLL_FRAMES);
          }
          if (workerTool) {
            // Tool sockets were authored in the old cell coordinate system.
            // Carry them through the same source-to-world transform as the hand.
            g.save();
            g.translate(
              p.destX + (resolvedSourceFrame * production.sourceW - p.sourceX) * p.scale,
              p.destY + (row * production.sourceH - p.sourceY) * p.scale,
            );
            g.scale(production.sourceW * p.scale / def.w, production.sourceH * p.scale / def.h);
            paintProductionWorkerTool(g, nationKey, action, leg);
            g.restore();
          }
        } else {
          const destW = production.destW ?? def.w;
          const destH = production.destH ?? def.h;
          const slice = getProductionFrameSlice(
            production.sourceW, resolvedSourceFrame, production.frameXBounds, destW,
          );
          g.drawImage(production.image,
            slice.sourceX, row * production.sourceH, slice.sourceW, production.sourceH,
            (def.w - destW) / 2 + slice.destX, def.h - destH, slice.destW, destH);
        }
      } else if (sourceKind === 'combat' && def.cannonWorker) {
        def.combatPainter(g, pose);
      } else if (sourceKind === 'combat' && def.production) {
        g.drawImage(
          def.production.image,
          0, def.production.sourceRow * def.production.sourceH,
          def.production.sourceW, def.production.sourceH,
          0, 0, def.w, def.h,
        );
        paintFallbackWorkerMusket(g, action, def.w, def.h);
      } else {
        def.painter(g, pose, leg, action);
        if (sourceKind === 'combat') paintFallbackWorkerMusket(g, action, def.w, def.h);
      }
      right.push(c);
      const reflected = mirror(c);
      left.push(reflected);
      if (poseBounds) {
        c.worldLeft = box.x - def.ax;
        reflected.worldLeft = -c.worldLeft - box.w;
        c.worldTop = reflected.worldTop = box.y - def.ay;
      }
      if (bakeKey) bakedPoses.set(bakeKey, [c, reflected]);
    }
    out[type] = {
      w: def.w, h: def.h, ax: def.ax, ay: def.ay,
      flightFrameStart: def.flightFrameStart,
      paintedPoses: Boolean(def.production),
      frames: [right, left],
    };
  }
  return out;
}

// ---------- Decals ----------


// ---------- Settlement art ----------







// ---------- Frame draw ----------

const sortBuf = [];
const groundSelection = [];

function drawAnimatedCharacterFrame(context, image, sprite, motion) {
  const left = -sprite.ax;
  const top = -sprite.ay;
  context.save();
  context.translate(motion.shiftX, motion.shiftY);
  context.rotate(motion.rotation);
  context.scale(motion.scaleX, motion.scaleY);

  // An authored pose already contains the complete articulated figure.
  // Slicing it at the neck also slices bayonets, pikes and raised tools.
  if (sprite.paintedPoses || !motion.articulateHead) {
    context.drawImage(image, image.worldLeft ?? left, image.worldTop ?? top,
      image.width / SCALE, image.height / SCALE);
    context.restore();
    return;
  }

  const neckY = top + sprite.h * 0.31;
  context.save();
  context.beginPath();
  context.rect(left - 2, neckY - 1, sprite.w + 4, sprite.h - (neckY - top) + 3);
  context.clip();
  context.drawImage(image, left, top, sprite.w, sprite.h);
  context.restore();

  context.save();
  context.beginPath();
  context.rect(left - 3, top - 3, sprite.w + 6, neckY - top + 5);
  context.clip();
  context.translate(motion.headShiftX, neckY + motion.headShiftY);
  context.rotate(motion.headRotation);
  context.translate(0, -neckY);
  context.drawImage(image, left, top, sprite.w, sprite.h);
  context.restore();
  context.restore();
}

function drawWitchFlightShadow(context, unit, alpha, viewRotation) {
  if (!isBroomWitch(unit)) return;
  const visual = getWitchFlightVisual(unit, alpha);
  if (visual.height <= 0.12) return;
  const x = unit.px + (unit.x - unit.px) * alpha;
  const y = unit.py + (unit.y - unit.py) * alpha;
  const heightRatio = Math.max(0, Math.min(1, visual.height / 26));
  context.save();
  context.translate(x + 4.5 + heightRatio * 3.2, y + 2.8 + heightRatio * 2.4);
  context.rotate(-viewRotation);
  context.scale(1 - heightRatio * 0.18, 1 - heightRatio * 0.10);
  const shadow = context.createRadialGradient(0, 0, 1, 0, 0, 32);
  shadow.addColorStop(0, `rgba(16,18,28,${0.36 - heightRatio * 0.12})`);
  shadow.addColorStop(0.45, `rgba(24,28,40,${0.20 - heightRatio * 0.07})`);
  shadow.addColorStop(1, 'rgba(24,28,40,0)');
  context.fillStyle = shadow;
  context.beginPath();
  context.ellipse(0, 0, 31, 6.4, 0.08, 0, Math.PI * 2);
  context.fill();
  context.globalAlpha = 0.36 + visual.speedRatio * 0.16;
  context.strokeStyle = 'rgba(83, 68, 115, 0.42)';
  context.lineWidth = 0.8;
  context.beginPath();
  context.ellipse(0, 0.2, 23, 4.4, 0.08, 0, Math.PI * 2);
  context.stroke();
  context.restore();
}

function drawWitchFlightAtmospherics(context, sprite, visual, visualFacing) {
  if (!visual || visual.airborne <= 0.05) return;
  const facing = visualFacing >= 0 ? 1 : -1;
  const wakeAlpha = Math.max(0, Math.min(0.72, visual.trailAlpha || 0));
  const wakeLength = Math.max(0, visual.trailLength || 0);
  const wakeCurl = Math.max(-0.65, Math.min(0.65, visual.motion?.wakeCurl || 0));
  const broomY = -sprite.ay + sprite.h * 0.66;
  const trailX = -facing * (sprite.w * 0.28);
  const glowX = facing * (sprite.w * 0.12);
  context.save();
  context.globalCompositeOperation = 'lighter';

  if (wakeLength > 2 && wakeAlpha > 0.02) {
    for (let band = 0; band < 3; band++) {
      const t = band / 2;
      const bandY = broomY + (band - 1) * 2.2;
      const grad = context.createLinearGradient(
        trailX - facing * wakeLength,
        bandY,
        trailX + facing * 12,
        bandY,
      );
      grad.addColorStop(0, `rgba(67, 255, 214, 0)`);
      grad.addColorStop(0.35, `rgba(80, 236, 223, ${wakeAlpha * (0.24 - t * 0.045)})`);
      grad.addColorStop(0.72, `rgba(180, 90, 238, ${wakeAlpha * (0.18 - t * 0.03)})`);
      grad.addColorStop(1, 'rgba(255, 248, 190, 0)');
      context.strokeStyle = grad;
      context.lineWidth = 1.15 - band * 0.18;
      context.beginPath();
      context.moveTo(trailX - facing * wakeLength, bandY + Math.sin(band) * 1.3);
      context.bezierCurveTo(
        trailX - facing * wakeLength * 0.56,
        bandY - 4 + band * 1.8 + wakeCurl * 11,
        trailX - facing * wakeLength * 0.18,
        bandY + 3 - band - wakeCurl * 8,
        trailX + facing * 9,
        bandY,
      );
      context.stroke();
    }
  }

  const glowRadius = 18 + visual.airborne * 7 + visual.castGlow * 10;
  const glow = context.createRadialGradient(glowX, broomY - 1, 1, glowX, broomY - 1, glowRadius);
  glow.addColorStop(0, `rgba(255, 246, 177, ${0.16 + visual.castGlow * 0.2})`);
  glow.addColorStop(0.38, `rgba(92, 234, 205, ${0.09 + visual.speedRatio * 0.08})`);
  glow.addColorStop(0.72, `rgba(132, 78, 188, ${0.06 + visual.castGlow * 0.08})`);
  glow.addColorStop(1, 'rgba(132, 78, 188, 0)');
  context.fillStyle = glow;
  context.beginPath();
  context.ellipse(glowX, broomY - 1, glowRadius * 1.2, glowRadius * 0.42, -facing * 0.12, 0, Math.PI * 2);
  context.fill();

  context.fillStyle = `rgba(240, 246, 176, ${0.18 + visual.castGlow * 0.24})`;
  const moteCount = 4 + Math.round(visual.speedRatio * 3);
  for (let index = 0; index < moteCount; index++) {
    const seed = (index * 1.618 + visual.airborne * 3.1) % 1;
    const mx = trailX - facing * (5 + seed * Math.max(8, wakeLength));
    const my = broomY - 7 + Math.sin(seed * Math.PI * 2) * 8;
    const radius = 0.45 + (index % 3) * 0.16;
    context.beginPath();
    context.arc(mx, my, radius, 0, Math.PI * 2);
    context.fill();
  }
  context.restore();
}

function drawWitchFlightDetailOverlay(context, sprite, visual, visualFacing) {
  if (!visual || visual.airborne <= 0.08) return;
  const facing = visualFacing >= 0 ? 1 : -1;
  const alpha = Math.max(0, Math.min(0.98, visual.silhouetteAlpha || 0));
  if (alpha <= 0.03) return;
  const broomY = -sprite.ay + sprite.h * 0.66;
  const motion = visual.motion;
  const pitch = Math.max(-0.22, Math.min(0.24, motion.broomPitch || 0));
  const flutter = Math.max(-1, Math.min(1, motion.robeFlutter || 0));
  const noseLift = pitch * 16;

  context.save();
  context.translate(motion.shiftX, motion.shiftY);
  context.rotate(motion.rotation);
  context.scale(motion.scaleX, motion.scaleY);
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.scale(1.22, 1.22);

  context.globalAlpha = alpha * 0.96;
  context.strokeStyle = 'rgba(12, 10, 16, 0.92)';
  context.lineWidth = 7.8;
  context.beginPath();
  context.moveTo(-facing * 35, broomY + 2 + noseLift * 0.35);
  context.bezierCurveTo(
    -facing * 13, broomY - 3 + noseLift * 0.1,
    facing * 11, broomY - 4 - noseLift * 0.22,
    facing * 35, broomY - 8 - noseLift,
  );
  context.stroke();

  const broomGlow = context.createLinearGradient(-facing * 34, broomY, facing * 36, broomY - 9);
  broomGlow.addColorStop(0, `rgba(88, 54, 31, ${0.42 * alpha})`);
  broomGlow.addColorStop(0.55, `rgba(188, 138, 65, ${0.78 * alpha})`);
  broomGlow.addColorStop(1, `rgba(248, 213, 119, ${0.68 * alpha})`);
  context.globalAlpha = 1;
  context.strokeStyle = broomGlow;
  context.lineWidth = 2.65;
  context.beginPath();
  context.moveTo(-facing * 35, broomY + 2 + noseLift * 0.35);
  context.bezierCurveTo(
    -facing * 13, broomY - 3 + noseLift * 0.1,
    facing * 11, broomY - 4 - noseLift * 0.22,
    facing * 35, broomY - 8 - noseLift,
  );
  context.stroke();

  context.globalAlpha = alpha;
  context.strokeStyle = 'rgba(116, 78, 42, 0.75)';
  context.lineWidth = 1.15;
  for (let strand = -2; strand <= 2; strand++) {
    context.beginPath();
    context.moveTo(-facing * (35 + Math.abs(strand) * 1.4), broomY + strand * 1.7 + noseLift * 0.35);
    context.lineTo(-facing * (47 + Math.abs(strand) * 1.8), broomY + 2 + strand * 2.9 + flutter * 2.1);
    context.stroke();
  }

  const cloak = context.createLinearGradient(-facing * 18, broomY - 32, facing * 23, broomY - 5);
  cloak.addColorStop(0, `rgba(10, 10, 16, ${alpha})`);
  cloak.addColorStop(0.55, `rgba(26, 22, 42, ${alpha})`);
  cloak.addColorStop(1, `rgba(76, 35, 91, ${0.9 * alpha})`);
  context.fillStyle = cloak;
  context.strokeStyle = `rgba(219, 198, 139, ${0.28 * alpha})`;
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(facing * 14, broomY - 34 - pitch * 5);
  context.bezierCurveTo(
    facing * 5, broomY - 37 - pitch * 4,
    -facing * (11 + flutter * 1.4), broomY - 31 + flutter * 2,
    -facing * (25 + flutter * 4.5), broomY - 17 + flutter * 3.2,
  );
  context.bezierCurveTo(
    -facing * (13 + flutter * 2), broomY - 9 + flutter * 1.7,
    facing * 7, broomY - 8 - pitch * 2,
    facing * 22, broomY - 15 - pitch * 5,
  );
  context.bezierCurveTo(facing * 25, broomY - 24 - pitch * 6, facing * 21, broomY - 31 - pitch * 6, facing * 14, broomY - 34 - pitch * 5);
  context.fill();
  context.stroke();

  context.fillStyle = `rgba(20, 18, 25, ${alpha})`;
  context.strokeStyle = `rgba(202, 176, 116, ${0.36 * alpha})`;
  context.beginPath();
  context.ellipse(facing * 12, broomY - 31, 7.2, 8.6, -facing * 0.14, 0, Math.PI * 2);
  context.fill();
  context.stroke();

  context.fillStyle = `rgba(22, 19, 31, ${alpha})`;
  context.strokeStyle = `rgba(187, 156, 94, ${0.34 * alpha})`;
  context.beginPath();
  context.moveTo(facing * 4, broomY - 38);
  context.lineTo(facing * 13, broomY - 56);
  context.lineTo(facing * 22, broomY - 38);
  context.quadraticCurveTo(facing * 13, broomY - 34, facing * 4, broomY - 38);
  context.fill();
  context.stroke();

  context.fillStyle = `rgba(245, 220, 138, ${0.58 * alpha})`;
  context.beginPath();
  context.ellipse(facing * 17.5, broomY - 33.5, 1.55, 1.1, -facing * 0.2, 0, Math.PI * 2);
  context.fill();

  context.strokeStyle = `rgba(101, 234, 210, ${0.22 * alpha + visual.castGlow * 0.24})`;
  context.lineWidth = 0.9;
  context.beginPath();
  context.moveTo(-facing * 15, broomY - 14);
  context.bezierCurveTo(-facing * 7, broomY - 19, facing * 10, broomY - 19, facing * 25, broomY - 26);
  context.stroke();

  context.restore();
}

function drawResourceHover(target, zoom, kind = 'resource') {
  if (!target?.alive) return;
  const construction = target.entityKind === 'building' && !target.complete;
  const repair = kind === 'repair';
  if (kind !== 'attack' && !repair && !construction && target.amount <= 0) return;
  const colors = {
    food: ['#f4d58a', '#9fc96b'],
    wood: ['#d7e8a8', '#6fa455'],
    gold: ['#fff0a4', '#d0a23d'],
    stone: ['#e5e7df', '#9fa8a6'],
    construction: ['#fff0bb', '#d2a34d'],
    repair: ['#fff0bd', '#d1a83f'],
    attack: ['#ffd1c7', '#b74336'],
  };
  const [light, base] = kind === 'attack' ? colors.attack
    : repair ? colors.repair
      : construction ? colors.construction : colors[target.resourceType] || colors.food;
  const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.006);
  const rx = target.radius + 11 + pulse * 3;
  const ry = Math.max(15, target.radius * 0.48 + pulse * 2);
  ctx.save();
  ctx.strokeStyle = 'rgba(16, 20, 12, 0.72)';
  ctx.lineWidth = 5 / zoom;
  ctx.beginPath();
  ctx.ellipse(target.x, target.y + target.radius * 0.28, rx, ry, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = light;
  ctx.lineWidth = 2 / zoom;
  ctx.setLineDash([8 / zoom, 5 / zoom]);
  ctx.lineDashOffset = -performance.now() * 0.012 / zoom;
  ctx.beginPath();
  ctx.ellipse(target.x, target.y + target.radius * 0.28, rx, ry, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  if (kind === 'attack') {
    const cy = target.y + target.radius * 0.28;
    ctx.lineWidth = 2.4 / zoom;
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const x = target.x + sx * (rx + 5 / zoom);
        const y = cy + sy * (ry + 4 / zoom);
        ctx.beginPath();
        ctx.moveTo(x - sx * 8 / zoom, y);
        ctx.lineTo(x, y);
        ctx.lineTo(x, y - sy * 6 / zoom);
        ctx.stroke();
      }
    }
  } else if (repair) {
    const iconX = target.x + rx * 0.62;
    const iconY = target.y - ry * 0.76;
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(22, 18, 12, 0.88)';
    ctx.lineWidth = 5.5 / zoom;
    ctx.beginPath();
    ctx.moveTo(iconX - 6 / zoom, iconY + 7 / zoom);
    ctx.lineTo(iconX + 5 / zoom, iconY - 4 / zoom);
    ctx.stroke();
    ctx.strokeStyle = '#d5a54a';
    ctx.lineWidth = 2.4 / zoom;
    ctx.stroke();
    ctx.fillStyle = light;
    ctx.strokeStyle = 'rgba(22, 18, 12, 0.9)';
    ctx.lineWidth = 1.5 / zoom;
    ctx.beginPath();
    ctx.moveTo(iconX + 1 / zoom, iconY - 8 / zoom);
    ctx.lineTo(iconX + 7 / zoom, iconY - 10 / zoom);
    ctx.lineTo(iconX + 12 / zoom, iconY - 5 / zoom);
    ctx.lineTo(iconX + 9 / zoom, iconY + 1 / zoom);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.fillStyle = base;
  ctx.strokeStyle = light;
  ctx.lineWidth = 1.2 / zoom;
  ctx.beginPath();
  ctx.moveTo(target.x, target.y - target.radius - 13 - pulse * 3);
  ctx.lineTo(target.x - 6, target.y - target.radius - 22 - pulse * 3);
  ctx.lineTo(target.x + 6, target.y - target.radius - 22 - pulse * 3);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawMovePreview(preview, zoom, time) {
  if (!preview) return;
  const s = 1 / Math.max(0.62, Math.min(1.45, zoom));
  const pulse = 0.5 + Math.sin(time * 5.5) * 0.5;
  const attack = preview.kind === 'attack';
  ctx.save();
  ctx.translate(preview.x, preview.y);
  ctx.scale(s, s);
  ctx.globalAlpha = 0.58 + pulse * 0.18;
  ctx.strokeStyle = attack ? '#ffd5c7' : '#f0e9cf';
  ctx.lineWidth = 1.4;
  ctx.setLineDash([4, 4]);
  ctx.lineDashOffset = -time * 11;
  ctx.beginPath();
  const targetRadius = attack ? Math.min(64, Math.max(17, (preview.radius || 0) / s + 7)) : 17;
  ctx.ellipse(0, 0, targetRadius + pulse * 2, targetRadius * 0.46 + pulse, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.strokeStyle = attack ? '#d7664f' : '#d4b860';
  ctx.lineWidth = 1.8;
  if (attack) {
    const arm = Math.min(18, targetRadius * 0.62);
    ctx.beginPath();
    ctx.moveTo(-arm, -arm * 0.46);
    ctx.lineTo(arm, arm * 0.46);
    ctx.moveTo(arm, -arm * 0.46);
    ctx.lineTo(-arm, arm * 0.46);
    ctx.stroke();
  } else {
    for (let i = -1; i <= 1; i++) {
      const x = i * 7;
      ctx.beginPath();
      ctx.moveTo(x - 3.5, 1.5);
      ctx.lineTo(x, -2);
      ctx.lineTo(x + 3.5, 1.5);
      ctx.stroke();
    }
  }
  ctx.restore();
}

// Reuse entries across frames. Depth uses the screen projection of each
// contact point, so turning the camera also turns the occlusion order.
function queueSceneItem(kind, entity, depth, support = null) {
  const index = sceneItems.length;
  const item = scenePool[index] || (scenePool[index] = {});
  item.kind = kind;
  item.support = support;
  item.entity = entity;
  item.depth = Math.round(depth);
  sceneItems.push(item);
}

function drawUnit(u, alpha, rotation, hoverKind) {
  const unitType = u.unitType || u.type;
  const sp = sprites[u.side][unitType];
  const wallElevation = u.wallElevation || 0;
  // Elevation is screen-vertical, not map-north. Counter-rotate the lift into
  // world space so troops remain on the firing walk in every camera view.
  const ix = u.px + (u.x - u.px) * alpha - Math.sin(rotation) * wallElevation;
  const witchVisual = isBroomWitch(u) ? getWitchFlightVisual(u, alpha) : null;
  const iy = u.py + (u.y - u.py) * alpha
    - Math.cos(rotation) * wallElevation - (witchVisual?.height || 0);
  let frame;
  if (witchVisual && sp.flightFrameStart !== null) {
    frame = sp.flightFrameStart + getWitchFlightFrame(u);
  } else if (unitType === 'woman_villager') {
    frame = getWomanVillagerFrame(u, hoverKind === 'attack' && u.selected);
  } else if (u.type === 'villager') {
    frame = getWorkerFrame(u, hoverKind === 'attack' && u.selected);
  } else {
    frame = getMilitaryFrame(u);
  }
  const rearView = viewMirrorsHorizontalFacing(rotation);
  const facingValue = u.moving && Number.isFinite(u.visualFacing) ? u.visualFacing : u.facing;
  const dir = (facingValue >= 0) !== rearView ? 0 : 1;
  const visualFacing = dir === 0 ? 1 : -1;
  ctx.save();
  ctx.translate(ix, iy);
  ctx.rotate(-rotation);
  if (witchVisual) drawWitchFlightAtmospherics(ctx, sp, witchVisual, visualFacing);
  if (witchVisual && witchVisual.airborne > 0.12) {
    ctx.save();
    ctx.globalAlpha = 0.16 + witchVisual.speedRatio * 0.05;
    drawAnimatedCharacterFrame(ctx, sp.frames[dir][frame], sp, witchVisual.motion);
    ctx.restore();
    drawWitchFlightDetailOverlay(ctx, sp, witchVisual, visualFacing);
  } else {
    drawAnimatedCharacterFrame(
      ctx,
      sp.frames[dir][frame],
      sp,
      witchVisual?.motion || getCharacterMotion(u, visualFacing),
    );
  }
  drawThrowingTorch(u, 0, 0, visualFacing);
  drawStarWarsEnergyBlade(u, visualFacing);
  ctx.restore();
}

export function draw(
  world, alpha, dragRect, placementPreview = null, resourceHover = null, movePreview = null,
  hoverKind = null,
) {
  // margins outside the world
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#1a2112';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const z = camera.zoom;
  const rotation = normalizeViewRotation(camera.rotation);
  const cos = Math.cos(rotation), sin = Math.sin(rotation);
  ctx.setTransform(
    dpr * z * cos,
    dpr * z * sin,
    -dpr * z * sin,
    dpr * z * cos,
    dpr * (cw / 2 - z * (cos * camera.x - sin * camera.y)),
    dpr * (ch / 2 - z * (sin * camera.x + cos * camera.y)),
  );

  const viewExtents = rotatedViewHalfExtents(camera, cw, ch);
  drawTerrain(ctx, camera.x, camera.y, viewExtents.x * 2, viewExtents.y * 2);

  const visibleWorld = getVisibleWorldBounds(camera, cw, ch, 0, WORLD.w, WORLD.h);

  // flush new decals, then blit
  updateTimedDecals(world);
  if (world.pendingDecals.length) {
    if (!world.decals) world.decals = [];
    for (const d of world.pendingDecals) {
      paintDecal(d, { opacity: decalOpacity(d, world.time) });
      fxNoteDecal(world, d);
      world.decals.push(d);
    }
    // A very long artillery campaign should not grow the save indefinitely.
    if (world.decals.length > 5000) world.decals.splice(0, world.decals.length - 5000);
    world.pendingDecals.length = 0;
  }
  const decalView = getVisibleWorldBounds(camera, cw, ch, 64, WORLD.w, WORLD.h);
  const decalX = Math.floor(decalView.left);
  const decalY = Math.floor(decalView.top);
  const decalW = Math.max(1, Math.ceil(decalView.right) - decalX);
  const decalH = Math.max(1, Math.ceil(decalView.bottom) - decalY);
  ctx.drawImage(decalCanvas, decalX, decalY, decalW, decalH, decalX, decalY, decalW, decalH);
  drawSettlementPaths(ctx, world, decalView);

  visibleBuildings.length = 0;
  for (const building of world.buildings) {
    if (building.alive && circleIntersectsBounds(building, visibleWorld, 190)) {
      visibleBuildings.push(building);
    }
  }

  drawFortificationGroundShadows(ctx, visibleBuildings, world.time,
    gate => getFortificationRenderProfile(gate, world).interiorSide);

  // Ground-hugging powder bank, blood and debris litter, and projectile ground
  // shadows. These lie flat on the board, so they are drawn before anything
  // that stands on it and can therefore be occluded by it. Also runs the
  // effect-field decay and drift for the frame; cost is independent of unit
  // count.
  drawSmokeUnder(ctx, world, alpha);
  drawTowerAttackRanges(ctx, world.buildings, world.time);

  sceneItems.length = 0;
  visibleSupports.clear();
  const depthAt = (x, y) => sin * x + cos * y;
  visitVisibleTerrainTrees(visibleWorld, tree => queueSceneItem('terrainTree', tree, depthAt(tree.x, tree.y)));
  for (const resource of world.resources) {
    if (resource.alive && resource.amount > 0 && circleIntersectsBounds(resource, visibleWorld, 140)) {
      queueSceneItem('resource', resource, depthAt(resource.x, resource.y));
    }
  }
  // Fields are parts of a mill complex, not unrelated map cards. Restrained
  // wheel ruts link every parcel to its parent mill beneath actors/structures.
  for (const field of visibleBuildings) {
    if (!field.alive || field.type !== 'farm' || !Number.isFinite(field.millId)) continue;
    const mill = world.buildings.find(building => building.id === field.millId
      && building.alive && building.type === 'mill');
    if (!mill) continue;
    const dx = field.x - mill.x, dy = field.y - mill.y;
    const distance = Math.hypot(dx, dy) || 1;
    const reach = Math.min(mill.radius * 0.62, distance * 0.35);
    const startX = mill.x + dx / distance * reach;
    const startY = mill.y + dy / distance * reach;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(67,49,31,.38)';
    ctx.lineWidth = 10;
    ctx.beginPath(); ctx.moveTo(startX, startY); ctx.lineTo(field.x, field.y); ctx.stroke();
    ctx.strokeStyle = 'rgba(174,143,87,.22)';
    ctx.lineWidth = 1.5;
    for (const offset of [-2.2, 2.2]) {
      const nx = -dy / distance * offset, ny = dx / distance * offset;
      ctx.beginPath(); ctx.moveTo(startX + nx, startY + ny);
      ctx.lineTo(field.x + nx, field.y + ny); ctx.stroke();
    }
    ctx.restore();
  }

  for (const building of visibleBuildings) {
    let depth = depthAt(building.x, building.y);
    if (building.type === TRACK_TYPE) {
      drawRailwayEntity(ctx, building, world.time);
    } else if (building.type === 'farm' && building.complete) {
      drawBuilding(building, world);
      queueSceneItem('crop', building, depth + building.h * 0.45);
    } else {
      // Draw the lintel in front of troops underneath an open gate. Defenders
      // on the bridge use its deck as their minimum depth.
      if (building.type === 'gate') depth += building.h * 0.5;
      if (isFortificationType(building.type) || building.type === 'wall_stairs') {
        visibleSupports.set(building.id, building);
      }
      queueSceneItem('building', building, depth);
    }
  }
  for (const train of world.trains || []) {
    if (circleIntersectsBounds(train, visibleWorld, 180)) {
      queueSceneItem('train', train, depthAt(train.x, train.y));
    }
  }
  for (const model of world.printedModels || []) {
    if (circleIntersectsBounds(model, visibleWorld, 48)) {
      queueSceneItem('model', model, depthAt(model.x, model.y));
    }
  }
  for (const destruction of world.destructions || []) {
    if (circleIntersectsBounds(destruction, visibleWorld, 190)) {
      queueSceneItem('collapse', destruction, depthAt(destruction.x, destruction.y));
    }
  }
  const lanterns = getVisibleSettlementLanterns(world, visibleWorld);
  for (const lantern of lanterns) queueSceneItem('lantern', lantern, depthAt(lantern.x, lantern.y));

  sortBuf.length = 0;
  groundSelection.length = 0;
  for (const unit of world.units) {
    if (!unit.alive || !circleIntersectsBounds(unit, visibleWorld, 96)) continue;
    sortBuf.push(unit);
    if (unit.selected && !unit.wallElevation) groundSelection.push(unit);
    drawWitchFlightShadow(ctx, unit, alpha, rotation);
    const x = unit.px + (unit.x - unit.px) * alpha;
    const y = unit.py + (unit.y - unit.py) * alpha;
    let depth = depthAt(x, y);
    let support = null;
    if (unit.wallElevation > 0) {
      const supportId = unit.wallMount?.wallId || unit.wallTravel?.points[unit.wallTravel.index]?.wallId
        || unit.wallOrder?.stairId;
      support = visibleSupports.get(supportId);
      if (support) {
        const lintel = support.type === 'gate' ? support.h * 0.5 : 0;
        depth = Math.max(depth, Math.round(depthAt(support.x, support.y) + lintel) + 1);
      }
    }
    queueSceneItem('unit', unit, depth, support);
  }
  drawSelection(ctx, groundSelection, alpha);
  sceneItems.sort((a, b) => a.depth - b.depth
    || (a.kind === 'unit') - (b.kind === 'unit') || (a.entity.id || 0) - (b.entity.id || 0));
  for (const { kind, entity, support } of sceneItems) {
    switch (kind) {
      case 'unit':
        if (entity.wallElevation && entity.selected) {
          raisedSelection[0] = entity;
          drawSelection(ctx, raisedSelection, alpha);
        }
        drawUnit(entity, alpha, rotation, hoverKind);
        if (support && isFortificationType(support.type)) drawRampartCover(entity, support, alpha);
        break;
      case 'building':
        if (RAILWAY_BUILDING_TYPES.has(entity.type)) drawRailwayEntity(ctx, entity, world.time);
        else drawBuilding(entity, world);
        break;
      case 'resource': drawResourceNode(entity); break;
      case 'terrainTree': drawTerrainTree(ctx, entity, rotation); break;
      case 'lantern': drawSettlementLantern(ctx, entity, world.time, rotation); break;
      case 'crop': drawFarmForeground(entity); break;
      case 'train': drawHogwartsTrain(ctx, entity, world.time); break;
      case 'model': drawPrintedModel(ctx, entity, world.time); break;
      case 'collapse': drawBuildingCollapse(entity, world.time); break;
    }
  }

  drawResourceHover(resourceHover, z, hoverKind);

  if (placementPreview) {
    const def = BUILDING_TYPES[placementPreview.type];
    if (def) {
      ctx.save();
      ctx.globalAlpha = 0.58;
      ctx.fillStyle = placementPreview.valid ? '#78c878' : '#d35d50';
      ctx.strokeStyle = placementPreview.valid ? '#b9efb9' : '#ffb0a7';
      ctx.lineWidth = 2 / z;
      if (placementPreview.type === 'farm' && Number.isFinite(placementPreview.millId)) {
        const mill = world.buildings.find(building => building.id === placementPreview.millId);
        if (mill) {
          ctx.save();
          ctx.globalAlpha = 0.8;
          ctx.setLineDash([8 / z, 6 / z]);
          ctx.lineWidth = 2.2 / z;
          ctx.beginPath();
          ctx.moveTo(mill.x, mill.y);
          ctx.lineTo(placementPreview.x, placementPreview.y);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(mill.x, mill.y, mill.radius + 12 / z, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }
      if (isFortificationType(placementPreview.type) || def.wallAttachment) {
        const previews = placementPreview.segments?.length
          ? placementPreview.segments : [placementPreview];
        for (const preview of previews) {
          ctx.globalAlpha = 0.58;
          ctx.fillStyle = placementPreview.valid ? '#78c878' : '#d35d50';
          ctx.strokeStyle = placementPreview.valid ? '#b9efb9' : '#ffb0a7';
          ctx.lineWidth = 2 / z;
          const corners = fortificationCorners(
            preview.type,
            preview.x,
            preview.y,
            preview.orientation, 0, preview.w,
          );
          ctx.beginPath();
          ctx.moveTo(corners[0].x, corners[0].y);
          for (let i = 1; i < corners.length; i++) ctx.lineTo(corners[i].x, corners[i].y);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          const axis = {
            x: corners[1].x - corners[0].x,
            y: corners[1].y - corners[0].y,
          };
          const length = Math.hypot(axis.x, axis.y) || 1;
          const nx = axis.x / length, ny = axis.y / length;
          for (const sign of [-1, 1]) {
            const ex = preview.x + nx * (preview.w || def.w) * 0.5 * sign;
            const ey = preview.y + ny * (preview.w || def.w) * 0.5 * sign;
            ctx.beginPath();
            ctx.arc(ex, ey, 3.5 / z, 0, Math.PI * 2);
            ctx.fillStyle = placementPreview.valid ? '#d9f2ca' : '#ffd0c7';
            ctx.fill();
          }
          if (placementPreview.type === 'gate') {
            ctx.globalAlpha = 0.85;
            ctx.strokeStyle = placementPreview.valid ? '#eff6de' : '#ffe3dc';
            ctx.lineWidth = 4 / z;
            ctx.beginPath();
            ctx.moveTo(preview.x - nx * 15, preview.y - ny * 15);
            ctx.lineTo(preview.x + nx * 15, preview.y + ny * 15);
            ctx.stroke();
          }
        }
        if (def.wallAttachment && Number.isFinite(placementPreview.wallId)) {
          const wall = world.buildings.find(building => building.id === placementPreview.wallId);
          if (wall) {
            ctx.setLineDash([6 / z, 4 / z]);
            ctx.lineWidth = 1.5 / z;
            ctx.beginPath();
            ctx.moveTo(wall.x, wall.y);
            ctx.lineTo(placementPreview.x, placementPreview.y);
            ctx.stroke();
            ctx.setLineDash([]);
          }
        }
        if (placementPreview.segments?.length
          && (placementPreview.limitedByResources || placementPreview.limitedByObstacle)) {
          const last = placementPreview.segments.at(-1);
          ctx.save();
          ctx.globalAlpha = 0.8;
          ctx.strokeStyle = placementPreview.limitedByResources ? '#e4bf65' : '#e27a67';
          ctx.setLineDash([9 / z, 6 / z]);
          ctx.lineWidth = 2 / z;
          ctx.beginPath();
          ctx.moveTo(last.x, last.y);
          ctx.lineTo(placementPreview.dragEndX, placementPreview.dragEndY);
          ctx.stroke();
          ctx.restore();
        }
      } else {
        ctx.translate(placementPreview.x, placementPreview.y);
        if (Number.isFinite(placementPreview.rotation)) ctx.rotate(placementPreview.rotation);
        ctx.fillRect(-def.w / 2, -def.h / 2, def.w, def.h);
        ctx.strokeRect(-def.w / 2, -def.h / 2, def.w, def.h);
      }
      ctx.restore();
    }
  }

  drawMovePreview(movePreview, z, world.time);
  drawOrderFlags(ctx, world);

  drawBuildingFires(ctx, world);

  // Projectiles, powder smoke, muzzle flash, blood and dust.
  drawEffects(ctx, world, alpha);

  // Health bars sit above the sprites, still in world space.
  drawHealthBars(ctx, sortBuf, alpha, sprites);

  // Atmosphere: aerial haze, warm/cool grade, vignette. Screen space, and its
  // cost does not scale with the number of units.
  drawLightingPass(ctx, cw, ch, dpr);

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawVictoryRainbow(world);
  drawDragRect(ctx, dragRect);

  drawMinimap(world);
}
