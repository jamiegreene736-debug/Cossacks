import { royalFrame, royalSprite } from './gfx/royal-guard.js';
import { buildPirateSprites, piratePose } from './gfx/pirate-crew.js';
// Rendering: procedural sprite atlases plus selected production building art,
// terrain and corpse-decal canvases, camera transform, effects, and minimap.

import { structureObstacleFrame } from './obstacles.js';
import { affectedResourceTrees, wallClearingFootprint } from './wall-clearing.js';
import { WORLD, NATIONS, UNIT_TYPES, BUILDING_TYPES } from './config.js';
import { bridgeProps, drawBridgeTower, drawCurrent } from './gfx/river.js';
import {
  buildTerrain, drawTerrain, drawTree, buildMinimapTerrain, visitVisibleTerrainTrees,
  drawTerrainTree, drawTreeShadow, syncWallClearings, visitWallTrees, minimapBoard,
} from './gfx/terrain.js';
import { characterBakeBox, getRegisteredCharacterPose } from './gfx/character-registration.js';
import { infantryEquipment, includeInfantryEquipment, paintInfantryPack, paintInfantryWeapon } from './gfx/infantry-equipment.js';
import { getWizardFrame, wizardSpriteDef } from './gfx/wizard-art.js';
import { drawCavalryPainting } from './gfx/cavalry-art.js';
import { drawSoldier, INF_W, INF_H, INF_AX, INF_AY } from './gfx/infantry.js';
import {
  buildDecalStamps, decalOpacity, isDecalExpired,
} from './gfx/decals.js';
import { setEffectsCamera, setEffectsView, buildParticleTextures,
         resetEffectFields, fxNoteDecal, drawSmokeUnder, drawBuildingFires,
         drawEffects } from './gfx/effects.js';
import { rebuildDecalLayer, drawDecalLayer, stampDecalLayer } from './gfx/decal-layer.js';
import { getTrampleCanvas } from './gfx/decals.js';
import { drawCavalry, drawCannon } from './gfx/mounted.js';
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
import { canOccupyWall, fortificationCorners, isFortificationType, isWallSegmentType } from './fortifications.js';
import { getWomanVillagerFrame, getWorkerFrame } from './worker-animation.js';
import { artilleryPoseFrames, cavalryPoseFrames, MILITARY_FRAME, getMilitaryFrame } from './military-animation.js';
import { circusProfile } from './gfx/circus-buildings.js';
import { CIRCUS_COLUMNS, getCircusFrame } from './circus-animation.js';
import { frontierExtent } from './gfx/frontier.js';
import { FRONTIER_POSE, getStarWarsFrame } from './starwars-animation.js';
import { getCharacterMotion } from './character-animation.js';
import { drawPrintedModel } from './gfx/printed-models.js';
import { drawRegimentShadow } from './gfx/regiment-shadows.js';
import { drawFortificationGroundShadows } from './gfx/fortification-shadows.js';
import { drawCircuit } from './gfx/rail-track.js';
import { drawRailwayEntity } from './gfx/railways.js';
import { drawStationGround } from './gfx/station-ground.js';
import { drawGateThreshold } from './gfx/gatehouse-ground.js';
import { drawMillTrack } from './gfx/mill-tracks.js';
import { BuildingOutlines } from './gfx/occlusion-outlines.js';
import { drawTrainGround, drawTrainVehicle } from './gfx/train.js';
import {
  getVisibleSettlementLanterns, drawSettlementLantern, drawSettlementPaths, resetSettlementPathCache, settlementGroundRevision,
} from './gfx/settlement-paths.js';
import {
  getWitchFlightFrame, getWitchFlightVisual, isBroomWitch, unitElevation, witchViewDirection,
  WITCH_FLIGHT_FRAME, WITCH_RIDER_CHEST,
} from './witch-flight.js';
import { getTrainCarriagePoses, STATION_CONSTRUCTOR_TYPE, STATION_TYPE, TRACK_TYPE } from './railways.js';
import {
  chooseRenderDpr, useWideBattleScale, circleIntersectsBounds, getVisibleWorldBounds,
} from './render-performance.js';
import {
  clampCameraZoom, normalizeViewRotation, openingZoom, rotatedViewHalfExtents, screenPointToWorld,
  screenVectorToWorld, stepCameraZoom, turnView as nextViewRotation,
  regimentViewFacing, viewMirrorsHorizontalFacing,
} from './camera.js';
import { playerTeam } from './teams.js';
import { getFieldCropBands } from './gfx/fields.js';
import { setBuildingRefs, bdResetCaches, drawResourceNode, drawFarm, drawHogwartsGroundShadows,
         drawFarmForeground, drawFoundation, drawCompleteBuilding, drawBuilding,
         drawBuildingCollapse, drawRampartCover, drawWallStairCover, getFortificationRenderProfile } from './gfx/buildings.js';
import { setCompositeRefs, setCompositeView, setCompositeTrampleLayer,
         buildCompositeTextures, buildMinimapBase, drawLightingPass,
         drawTowerAttackRanges, drawSelection, drawHealthBars, drawOrderFlags, drawDragRect,
         drawMinimap } from './gfx/composite.js';

const SCALE = 4; // sprite atlas oversampling — 4 keeps figures crisp at 2.4x zoom

// Reserved side colours. These appear nowhere else in the world, so side
// identity survives even a mirror matchup (England vs England).
const SIDE_RIM = ['#3E78B8', '#B8483E', '#4FAE8B', '#C67A2F', '#7365D6', '#168477'];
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
let wideBattle = false;

let nextDecalFadeRepaintAt = 0;
let decalRevision = 0;
let groundView = null, previousViewKey = '', cachedViewKey = '';
let mmTerrain = null;
let sprites = null; // Per-side unit definitions and their lazily baked poses.
const visibleBuildings = [];
const livingMills = new Map();
const sceneItems = [];
const scenePool = [];
const visibleSupports = new Map();
const buildingOutlines = new BuildingOutlines();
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
  dpr = wideBattle ? 1 : chooseRenderDpr(window.devicePixelRatio);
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

export function startBattle(world, localSide = 0) {
  bdResetCaches();   // drop baked building stamps from the previous battle
  resetSettlementPathCache();
  cachedViewKey = previousViewKey = '';
  buildTerrain(world.river);
  buildDecalStamps(world);
  nextDecalFadeRepaintAt = 0;
  rebuildBattleDecals(world);
  buildParticleTextures();
  resetEffectFields();   // so a rematch does not inherit last game's powder
  sprites = world.sides.map((side, sideIndex) => buildNationSprites(side.nation, sideIndex));
  mmTerrain = buildMinimapTerrain(mmCanvas.width, mmCanvas.height);
  setCompositeRefs({ mmTerrain });
  setCompositeTrampleLayer(getTrampleCanvas());
  syncWallClearings(world);
  buildMinimapBase(minimapBoard(mmCanvas.width, mmCanvas.height), world.river);
  const townCenter = world.buildings.find(building => building.side === localSide && building.type === 'town_center');
  camera.x = townCenter?.x || 660;
  camera.y = townCenter?.y || WORLD.h / 2;
  camera.zoom = openingZoom(cw, ch);
  camera.rotation = 0;
  clampCamera();
}

function rebuildBattleDecals(world) {
  decalRevision++;
  rebuildDecalLayer(world.decals || [], world.time);
}

function updateTimedDecals(world) {
  if (!world?.decals?.length) return;
  const now = Number.isFinite(world.time) ? world.time : 0;
  let write = 0;
  let fading = false;
  for (const decal of world.decals) {
    if (isDecalExpired(decal, now)) continue;
    if (decalOpacity(decal, now) < 1) fading = true;
    if (world.decals[write] !== decal) world.decals[write] = decal;
    write++;
  }
  const removed = write !== world.decals.length;
  if (removed) world.decals.length = write;
  if (removed || (fading && now >= nextDecalFadeRepaintAt)) {
    rebuildBattleDecals(world);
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
  g.globalAlpha = def.shortMarker ? 0.62 : 0.83;
  g.lineWidth = def.shortMarker ? 0.8 : 1;
  g.beginPath();
  g.ellipse(def.ax, def.ay - 0.3, radius * 0.86, depth * 0.82, 0, def.shortMarker ? 1.03 : 0.12, Math.PI - (def.shortMarker ? 1.03 : 0.12));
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

// Only the cool plum wool changes between orders. Preserve the luminance of
// the painted folds and leave skin, gold braid, leather and broom straw warm.
// Run once while baking a pose; a battle draws the finished sprite directly.
function tintWitchRobe(g, type) {
  if (type !== 'witch_duelist' && type !== 'broom_rider') return;
  g.save();
  g.resetTransform();
  const frame = g.getImageData(0, 0, g.canvas.width, g.canvas.height);
  const rgba = frame.data;
  const rider = type === 'broom_rider';
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < 16) continue;
    const r = rgba[i], green = rgba[i + 1], b = rgba[i + 2];
    const chroma = r - green;
    if (chroma < 7 || green - b > 3 || r < b + 6 || r > 170) continue;
    const wool = chroma * Math.min(1, (b - green + 4) / 7);
    if (rider) {
      rgba[i] = r - wool * 0.81;
      rgba[i + 1] = green + wool * 0.28;
      rgba[i + 2] = b + wool * 1.15;
    } else {
      rgba[i] = r + wool * 0.63;
      rgba[i + 1] = green + wool * 0.13;
      rgba[i + 2] = b + wool * 0.11;
    }
  }
  g.putImageData(frame, 0, 0);
  g.restore();
}

// Collar sockets traced on a 240 × 162 reference for each broom pose.
const BROOM_COLLARS = [
  [122, 35], [140, 37], [129, 35], [152, 53],
  [136, 42], [105, 42], [123, 42], [132, 52],
  [132, 48], [138, 45], [130, 49], [134, 50],
];

function paintRiderScarf(g, p, frame, flutter, rim) {
  const column = frame % WITCH_BROOM_ART_SPEC.columns;
  const row = Math.floor(frame / WITCH_BROOM_ART_SPEC.columns);
  const [x, y] = BROOM_COLLARS[frame];
  const flying = frame > 0 && frame < 8;
  const reach = flying ? 31 : 13;
  const drop = flying ? 2 + flutter * 2 : 22;
  g.save();
  g.translate(p.destX + (column * WITCH_BROOM_ART_SPEC.sourceW - p.sourceX) * p.scale,
    p.destY + (row * WITCH_BROOM_ART_SPEC.sourceH - p.sourceY) * p.scale);
  g.scale(p.scale * WITCH_BROOM_ART_SPEC.sourceW / 240, p.scale * WITCH_BROOM_ART_SPEC.sourceH / 162);
  g.translate(x, y);
  g.beginPath();
  g.moveTo(2, 1);
  g.bezierCurveTo(-8, -3, -reach * 0.7, drop + 4, -reach, drop - 2);
  g.lineTo(-reach + 2, drop + 3);
  g.lineTo(-reach, drop + 6);
  g.bezierCurveTo(-reach * 0.6, drop + 8, -5, 2, 1, 5);
  g.closePath();
  g.fillStyle = rim;
  g.fill();
  g.strokeStyle = '#dab76a';
  g.lineWidth = 0.9;
  g.stroke();
  g.fillStyle = '#ffe2a0';
  g.beginPath();
  g.arc(1, 2, 1.8, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

// Flex the trailing cape and broom twigs in two baked travel keyframes.
// The rider's hips, hands, face and leading shaft stay on their authored pivot.
function paintWitchFlutter(g, image, pose, anchor, phase) {
  const { sourceX, sourceY, sourceW, sourceH, destX, destY, destW, destH } = pose;
  const left = Math.max(0, Math.min(destW, anchor - 9 - destX));
  const displacement = x => phase * 1.35 * (1 - x / (left || 1)) ** 1.55;
  for (let band = 0; left > 0 && band < 5; band++) {
    const start = left * band / 5, end = left * (band + 1) / 5;
    const lo = displacement(start), hi = displacement(end);
    g.save();
    g.translate(destX + start, destY + lo);
    g.transform(1, (hi - lo) / (end - start), 0, 1, 0, 0);
    g.drawImage(image, sourceX + start / destW * sourceW, sourceY,
      (end - start) / destW * sourceW, sourceH, 0, 0, end - start, destH);
    g.restore();
  }
  if (left < destW) {
    g.drawImage(image, sourceX + left / destW * sourceW, sourceY,
      (destW - left) / destW * sourceW, sourceH, destX + left, destY, destW - left, destH);
  }
}

const WITCH_POSE_COUNT = WITCH_BROOM_ART_SPEC.columns * WITCH_BROOM_ART_SPEC.rows;
const WITCH_CLOTH_POSES = [WITCH_FLIGHT_FRAME.cruise, WITCH_FLIGHT_FRAME.bank];

function buildFactionCharacterDefs(nationKey, side, nat) {
  const spec = FACTION_CHARACTER_ART_SPECS[nationKey];
  const image = spec ? getProductionArt(spec.key) : null;
  const broomImage = getProductionArt(WITCH_BROOM_ART_SPEC.key);
  if (!spec) return {};
  const defs = {};
  for (const [unitType, sourceRow] of Object.entries(spec.unitRows)) {
    const presentation = getFactionCharacterPresentation(unitType);
    const {
      worker, broomWitch, frame, w, h, ax, ay,
      productionDestW, productionDestH,
    } = presentation;
    if (unitType === 'wizard_worker' || unitType === 'wizard_duelist') {
      const wizardImage = getProductionArt('hogwartsWizard');
      if (wizardImage) {
        defs[unitType] = wizardSpriteDef(wizardImage, frame, worker);
        continue;
      }
    }
    const flightFrameStart = broomWitch && broomImage ? 0 : null;
    const frames = flightFrameStart === null
      ? getFactionCharacterFrameSources(unitType, worker).map(column => ['idle', 0, null, column])
      : Array.from({ length: WITCH_POSE_COUNT }, (_, index) =>
        ['idle', 0, null, index % WITCH_BROOM_ART_SPEC.columns,
          'witch-flight', Math.floor(index / WITCH_BROOM_ART_SPEC.columns)]);
    if (flightFrameStart !== null) {
      for (const index of WITCH_CLOTH_POSES) {
        for (const phase of [-1, 1]) {
          frames.push(['flutter', phase, null, index % WITCH_BROOM_ART_SPEC.columns,
            'witch-flight', Math.floor(index / WITCH_BROOM_ART_SPEC.columns)]);
        }
      }
    }
    defs[unitType] = {
      w, h, ax, ay,
      flightFrameStart,
      military: !worker,
      baseRadiusX: frame.baseRadiusX,
      baseRadiusY: frame.baseRadiusY,
      production: image ? {
        key: spec.key, image, sourceW: spec.sourceW, sourceH: spec.sourceH, sourceRow,
        destW: productionDestW,
        destH: productionDestH,
      } : null,
      flightProduction: flightFrameStart !== null ? {
        key: WITCH_BROOM_ART_SPEC.key, image: broomImage,
        sourceW: WITCH_BROOM_ART_SPEC.sourceW,
        sourceH: WITCH_BROOM_ART_SPEC.sourceH,
        sourceRow: 0,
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
  if (Object.hasOwn(FACTION_CHARACTER_ART_SPECS.nightmare_circus.unitRows, unitType)) {
    return Array.from({ length: CIRCUS_COLUMNS }, (_, i) => i);
  }
  if (Object.hasOwn(FACTION_CHARACTER_ART_SPECS.starwars.unitRows, unitType)) {
    const count = worker ? FRONTIER_POSE.gold + 8 : FRONTIER_POSE.farm;
    return Array.from({ length: count }, (_, column) => column);
  }
  if (worker) {
    return [
      0,
      1, 0, 3, 1, 0, 3,
      3, 0, 3, 0, 3, 0, 3, 0, 3, 0,
      0, 1, 2, 3,
      1, 0, 3, 1, 1, 0, 3, 1,
    ];
  }
  return [0, 1, 0, 3, 1, 0, 3, 2];
}





function buildNationSprites(nationKey, side = 0) {
  if (nationKey === 'pirates') return buildPirateSprites();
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
    cav: { w: 33, h: 29, ax: 16.5, ay: 23.4, frames: cavalryPoseFrames(),
      painter: (g, pose, leg) => drawCavalry(g, nat, pose, leg, side) },
    gun: { w: 41, h: 29, ax: 20.5, ay: 23.4, frames: artilleryPoseFrames(),
      painter: (g, pose, phase) => drawCannon(g, nat, pose, side, phase) },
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
    // The gun atlas already contains finished, ground-registered frames.
    // Every battery shares this image, including the mirrored facing.
    if (type === 'gun' && def.production) {
      out[type] = { w: def.w, h: def.h, ax: def.ax, ay: def.ay, fieldGunSheet: def.production };
      continue;
    }
    const frames = [[], []];
    const bakedPoses = new Map();
    const rampartInfantry = def.military && canOccupyWall({ type, nation: nationKey });
    // The default campaign includes several remote factions. Only paint the
    // poses that actually enter the camera, and share aliases and both facings.
    function bakePose(frameIndex) {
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
        ? [sourceKind, resolvedSourceFrame, resolvedSourceRowOffset, action, pose === 'roll' || pose === 'flutter' ? leg : 0].join('/')
        : null;
      const cached = bakedPoses.get(bakeKey);
      if (cached) {
        frames[0][frameIndex] = cached[0];
        frames[1][frameIndex] = cached[1];
        return;
      }
      const row = (production?.sourceRow ?? 0) + resolvedSourceRowOffset;
      const poseBounds = getRegisteredCharacterPose(production?.key, row, resolvedSourceFrame, def.ax, def.ay);
      const workerTool = type === 'villager' && action && sourceKind === 'default';
      const kit = infantryEquipment(production?.key, row, resolvedSourceFrame, poseBounds);
      const box = includeInfantryEquipment(characterBakeBox(def, poseBounds, workerTool || pose === 'flutter'), kit);
      const [c, g] = frameCanvas(box.w, box.h);
      g.translate(-box.x, -box.y);
      let separateFooting = false;
      if (production) {
        const onGround = sourceKind !== 'witch-flight'
          || row === 2 || (row === 0 && resolvedSourceFrame === 0);
        separateFooting = onGround && (rampartInfantry || def.wizardStride) && sourceKind !== 'witch-flight';
        if (onGround && !separateFooting && type !== 'cav') paintProductionFooting(g, def, side);
        g.imageSmoothingEnabled = true;
        g.imageSmoothingQuality = 'high';
        if (poseBounds) {
          const p = poseBounds;
          paintInfantryPack(g, kit);
          if (type === 'cav') {
            drawCavalryPainting(g, production.image, p, row, SIDE_RIM[side] || SIDE_RIM[0]);
          } else if (pose === 'flutter') {
            paintWitchFlutter(g, production.image, p, def.ax, leg);
          } else {
            g.drawImage(production.image, p.sourceX, p.sourceY, p.sourceW, p.sourceH,
              p.destX, p.destY, p.destW, p.destH);
          }
          paintInfantryWeapon(g, kit, production.image, p);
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
      if (sourceKind === 'witch-flight') {
        tintWitchRobe(g, type);
        if (type === 'broom_rider' && poseBounds) {
          paintRiderScarf(g, poseBounds, row * WITCH_BROOM_ART_SPEC.columns + resolvedSourceFrame,
            pose === 'flutter' ? leg : 0, SIDE_RIM[side] || SIDE_RIM[0]);
        }
      }
      const reflected = mirror(c);
      frames[0][frameIndex] = c;
      frames[1][frameIndex] = reflected;
      if (poseBounds) {
        c.worldLeft = box.x - def.ax;
        reflected.worldLeft = -c.worldLeft - box.w;
        c.worldTop = reflected.worldTop = box.y - def.ay;
      }
      if (separateFooting) {
        const footing = { ax: def.ax - box.x, ay: def.ay - box.y, baseRadiusX: def.baseRadiusX,
          baseRadiusY: def.baseRadiusY, military: def.military, shortMarker: type === 'musk' || type === 'pike', side };
        c.footing = footing;
        reflected.footing = { ...footing, ax: box.w - footing.ax };
      }
      if (bakeKey) bakedPoses.set(bakeKey, [c, reflected]);
    }
    out[type] = {
      w: def.w, h: def.h, ax: def.ax, ay: def.ay,
      flightFrameStart: def.flightFrameStart,
      wizardStride: def.wizardStride,
      paintedPoses: Boolean(def.production || def.flightProduction),
      getPose(direction, frameIndex) {
        const facing = frames[direction];
        if (!facing[frameIndex]) bakePose(frameIndex);
        return facing[frameIndex];
      },
    };
  }
  if (nationKey === 'england') {
    for (const type of ['royal_lancer', 'foot_guard', 'lion_bombard']) out[type] = royalSprite(type);
  }
  return out;
}

// ---------- Decals ----------


// ---------- Settlement art ----------







// ---------- Frame draw ----------

const sortBuf = [];
const groundSelection = [];

function drawPoseImage(context, image, x, y, w, h, outline) {
  if (outline) buildingOutlines.sprite(context, image, x, y, w, h);
  else context.drawImage(image, x, y, w, h);
}

function drawAnimatedCharacterFrame(context, image, sprite, motion, outline = false) {
  const left = -sprite.ax;
  const top = -sprite.ay;
  context.save();
  context.translate(motion.shiftX, motion.shiftY);
  context.rotate(motion.rotation);
  context.scale(motion.scaleX, motion.scaleY);

  // An authored pose already contains the complete articulated figure.
  // Slicing it at the neck also slices bayonets, pikes and raised tools.
  if (sprite.paintedPoses || !motion.articulateHead) {
    drawPoseImage(context, image, image.worldLeft ?? left, image.worldTop ?? top,
      image.width / SCALE, image.height / SCALE, outline);
    context.restore();
    return;
  }

  const neckY = top + sprite.h * 0.31;
  context.save();
  context.beginPath();
  context.rect(left - 2, neckY - 1, sprite.w + 4, sprite.h - (neckY - top) + 3);
  context.clip();
  drawPoseImage(context, image, left, top, sprite.w, sprite.h, outline);
  context.restore();

  context.save();
  context.beginPath();
  context.rect(left - 3, top - 3, sprite.w + 6, neckY - top + 5);
  context.clip();
  context.translate(motion.headShiftX, neckY + motion.headShiftY);
  context.rotate(motion.headRotation);
  context.translate(0, -neckY);
  drawPoseImage(context, image, left, top, sprite.w, sprite.h, outline);
  context.restore();
  context.restore();
}

const witchShadowStamps = new WeakMap();

function witchShadowStamp(pose, sprite) {
  const stamp = witchShadowStamps.get(pose);
  if (stamp) return stamp;
  // Flatten the registered hat, cloak and broom onto the terrain in the light
  // direction. Bake the penumbra once per pose so a flock shares the same stamp.
  const [mask, m] = frameCanvas(98, 28);
  m.save();
  m.transform(0.84, 0.035, -0.17, -0.17, 46, 11);
  m.drawImage(pose, pose.worldLeft ?? -sprite.ax, pose.worldTop ?? -sprite.ay,
    pose.width / SCALE, pose.height / SCALE);
  m.restore();
  m.globalCompositeOperation = 'source-in';
  m.fillStyle = '#1c191a';
  m.fillRect(0, 0, 98, 28);
  const [soft, g] = frameCanvas(98, 28);
  g.filter = `blur(${1.65 * SCALE}px)`;
  g.drawImage(mask, 0, 0, 98, 28);
  witchShadowStamps.set(pose, soft);
  return soft;
}

function drawWitchFlightShadow(context, unit, alpha, viewRotation) {
  if (!isBroomWitch(unit)) return;
  const height = unitElevation(unit, alpha);
  if (height <= 0.12) return;
  const sprite = sprites[unit.side][unit.unitType];
  const dir = witchViewDirection(unit, viewRotation).facing > 0 ? 0 : 1;
  const frame = sprite.flightFrameStart == null ? 0 : sprite.flightFrameStart + getWitchFlightFrame(unit);
  const stamp = witchShadowStamp(sprite.getPose(dir, frame), sprite);
  const x = unit.px + (unit.x - unit.px) * alpha;
  const y = unit.py + (unit.y - unit.py) * alpha;
  const lift = Math.min(1, height / 32);
  context.save();
  context.translate(x, y);
  context.rotate(-viewRotation);
  context.translate(lift * 5, lift * 2);
  context.scale(1 + lift * 0.07, 1 + lift * 0.13);
  context.globalAlpha = 0.45 - lift * 0.12;
  context.drawImage(stamp, -46, -11, 98, 28);
  context.restore();
}

function drawWitchFlightAtmospherics(context, sprite, visual, direction, id) {
  if (visual.airborne < 0.1 || visual.speedRatio < 0.12) return;
  const { motion } = visual;
  const bx = -direction.facing * sprite.w * 0.30 * motion.scaleX, by = -10 * motion.scaleY;
  const cos = Math.cos(motion.rotation), sin = Math.sin(motion.rotation);
  const tailX = motion.shiftX + bx * cos - by * sin;
  const tailY = motion.shiftY + bx * sin + by * cos;
  const length = visual.trailLength * 0.74;
  const intensity = visual.speedRatio * visual.airborne;
  context.save();
  context.globalCompositeOperation = 'lighter';
  // Motes shed from the bristles and linger in the air behind the actual course.
  for (let i = 0; i < 6; i++) {
    const age = (visual.time * 0.87 + id * 0.271 + i / 6) % 1;
    const wind = Math.sin(age * 5 + i * 2.39) * age * 2.5;
    const x = tailX - direction.x * length * age - direction.y * wind;
    const y = tailY - direction.y * length * age + direction.x * wind - age * age * 3;
    const fade = Math.sin(Math.PI * age) * (1 - age) * intensity;
    context.fillStyle = i % 3 ? `rgba(201,196,250,${fade * 0.85})` : `rgba(255,219,156,${fade})`;
    context.beginPath();
    context.arc(x, y, 0.55 + fade * 0.65, 0, Math.PI * 2);
    context.fill();
  }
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

function drawWitchTarget(unit, alpha, rotation, zoom) {
  if (!unit.alive) return;
  const lift = unitElevation(unit, alpha), motion = getWitchFlightVisual(unit, alpha).motion;
  ctx.save();
  ctx.translate(unit.px + (unit.x - unit.px) * alpha - Math.sin(rotation) * lift,
    unit.py + (unit.y - unit.py) * alpha - Math.cos(rotation) * lift);
  ctx.rotate(-rotation);
  ctx.translate(motion.shiftX, motion.shiftY);
  ctx.rotate(motion.rotation);
  ctx.scale(motion.scaleX, motion.scaleY);
  ctx.translate(0, -WITCH_RIDER_CHEST);
  ctx.beginPath();
  for (const side of [-1, 1]) for (const end of [-1, 1]) {
    ctx.moveTo(side * 11, end * 21);
    ctx.lineTo(side * 17, end * 21);
    ctx.lineTo(side * 17, end * 15);
  }
  ctx.lineWidth = 3 / zoom;
  ctx.strokeStyle = 'rgba(46,20,24,.8)';
  ctx.stroke();
  ctx.lineWidth = 1.4 / zoom;
  ctx.strokeStyle = '#ffd1c7';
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
  if (preview.kind === 'rampart') {
    ctx.rotate(-(camera.rotation || 0));
    ctx.translate(0, -preview.elevation);
  }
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
function queueSceneItem(kind, entity, depth, support = null, footDepth = depth) {
  const index = sceneItems.length;
  const item = scenePool[index] || (scenePool[index] = {});
  item.kind = kind;
  item.support = support;
  item.entity = entity;
  item.depth = Math.round(depth);
  item.footDepth = footDepth;
  sceneItems.push(item);
}

// Ground infantry keep their team marker. The same unmarked painting can
// stand directly on a tread or flagstone. Both forms remain single blits.
function infantryFrameOnGround(pose) {
  if (!pose.footing) return pose;
  if (!pose.withFooting) {
    const w = pose.width / SCALE, h = pose.height / SCALE;
    const [c, g] = frameCanvas(w, h);
    paintProductionFooting(g, pose.footing, pose.footing.side);
    g.drawImage(pose, 0, 0, w, h);
    c.worldLeft = pose.worldLeft;
    c.worldTop = pose.worldTop;
    pose.withFooting = c;
  }
  return pose.withFooting;
}

function drawUnit(u, alpha, rotation, hoverKind, worldTime, context = ctx, outline = false) {
  const unitType = u.unitType || u.type;
  const sp = sprites[u.side][unitType];
  const elevation = unitElevation(u, alpha);
  const ix = u.px + (u.x - u.px) * alpha - Math.sin(rotation) * elevation;
  const iy = u.py + (u.y - u.py) * alpha - Math.cos(rotation) * elevation;
  if (sp.royal) {
    const frame = royalFrame(u, worldTime);
    const face = u.moving && Number.isFinite(u.visualFacing) ? u.visualFacing : u.facing;
    const fallback = (face >= 0) !== viewMirrorsHorizontalFacing(rotation) ? 1 : -1;
    const dir = regimentViewFacing(u, rotation, fallback, frame >= 24);
    const image = sp.getPose(frame, dir < 0);
    context.save();
    context.translate(ix, iy);
    context.rotate(-rotation);
    drawPoseImage(context, image, -sp.ax, -sp.ay, sp.w, sp.h, outline);
    if (!outline) {
      if (u.torchT > 0) drawThrowingTorch(u, 0, 0, dir);
      if (frame === 30 || frame === 31) {
        const heavy = u.type === 'gun';
        context.scale(dir, 1);
        context.translate(heavy ? 26 : 14, heavy ? -26 : -29);
        context.globalAlpha *= frame === 30 ? .98 : .55;
        context.fillStyle = '#ffa328';
        context.beginPath();
        context.moveTo(-2, 0); context.lineTo(5, -6); context.lineTo(4, -2);
        context.lineTo(heavy ? 16 : 9, -5); context.lineTo(6, 0);
        context.lineTo(9, 3); context.closePath(); context.fill();
        context.fillStyle = '#fffee0';
        context.beginPath(); context.arc(1, 0, heavy ? 3 : 1.6, 0, Math.PI * 2); context.fill();
      }
    }
    context.restore();
    return;
  }
  if (sp.pirate) {
    const face = u.moving && Number.isFinite(u.visualFacing) ? u.visualFacing : u.facing;
    const fallback = (face >= 0) !== viewMirrorsHorizontalFacing(rotation) ? 1 : -1;
    const dir = u.state === 'work' && Number.isFinite(u.workAngle)
      ? (Math.cos(u.workAngle + rotation) >= 0 ? 1 : -1)
      : regimentViewFacing(u, rotation, fallback, !u.moving && Number.isFinite(u.performanceWindup));
    context.save();
    context.translate(ix,iy);
    context.rotate(-rotation);
    context.scale(dir,1);
    const age = worldTime - (u.raisedAt ?? -Infinity);
    if (!outline && age < 1.35) {
      const p = Math.max(0, age/1.35);
      context.strokeStyle = 'rgba(101,255,203,' + (1-p) + ')';
      context.lineWidth = 2;
      context.beginPath();
      context.ellipse(0,0,sp.w*p*.47,sp.w*p*.19,0,0,Math.PI*2);
      context.stroke();
      context.globalAlpha *= Math.min(1,p*3+.1);
      context.translate(0,(1-p)**3*sp.ay*.48);
    }
    if (!outline && u.inspiredUntil > worldTime) {
      context.fillStyle = '#ffe88d';
      context.fillRect(-6, -5-(worldTime*17+u.id)%14, 1.6, 2.5);
    }
    drawPoseImage(context, sp.getPose(piratePose(u,worldTime)), -sp.ax,-sp.ay,sp.w,sp.h,outline);
    context.restore();
    return;
  }
  const witchVisual = isBroomWitch(u) ? getWitchFlightVisual(u, alpha) : null;
  const starWars = Object.hasOwn(FACTION_CHARACTER_ART_SPECS.starwars.unitRows, unitType);
  const circus = Object.hasOwn(FACTION_CHARACTER_ART_SPECS.nightmare_circus.unitRows, unitType);
  let frame;
  if (circus) {
    frame = getCircusFrame(u, worldTime, hoverKind === 'attack' && u.selected);
  } else if (sp.wizardStride) {
    frame = getWizardFrame(u, sp.wizardStride, alpha);
  } else if (witchVisual && Number.isInteger(sp.flightFrameStart)) {
    const pose = getWitchFlightFrame(u);
    const clothPose = WITCH_CLOTH_POSES.indexOf(pose);
    const flutter = witchVisual.robeFlutter;
    frame = sp.flightFrameStart + (clothPose >= 0 && Math.abs(flutter) > 0.4
      ? WITCH_POSE_COUNT + 2 * clothPose + (flutter > 0 ? 1 : 0) : pose);
  } else if (starWars) {
    frame = getStarWarsFrame(u, worldTime, hoverKind === 'attack' && u.selected);
  } else if (unitType === 'woman_villager') {
    frame = getWomanVillagerFrame(u, hoverKind === 'attack' && u.selected);
  } else if (u.type === 'villager') {
    frame = getWorkerFrame(u, hoverKind === 'attack' && u.selected);
  } else {
    frame = getMilitaryFrame(u, worldTime);
  }
  const rearView = viewMirrorsHorizontalFacing(rotation);
  const facingValue = u.moving && Number.isFinite(u.visualFacing) ? u.visualFacing : u.facing;
  const flightDirection = witchVisual && witchViewDirection(u, rotation);
  const motionX = u.wallAscent || u.wallTravel
    ? Math.cos(rotation) * (u.x - u.px) - Math.sin(rotation) * (u.y - u.py) : 0;
  const fallbackFacing = (Math.abs(motionX) > 0.03
    ? Math.sign(motionX) : (facingValue >= 0) !== rearView ? 1 : -1);
  const regiment = unitType === 'musk' || unitType === 'pike' || unitType === 'cav';
  const aiming = circus ? Number.isFinite(u.performanceWindup) || (frame >= 9 && frame <= 14)
    : starWars ? Number.isFinite(u.performanceWindup) || (frame >= FRONTIER_POSE.prepare && frame < FRONTIER_POSE.breathe)
    : frame !== MILITARY_FRAME.READY;
  const working = starWars && u.state === 'work' && !u.moving && Number.isFinite(u.workAngle);
  const visualFacing = working ? (Math.cos(u.workAngle + rotation) >= 0 ? 1 : -1)
    : flightDirection?.facing ?? (regiment || sp.wizardStride || starWars || circus
    ? regimentViewFacing(u, rotation, fallbackFacing, !u.moving && aiming) : fallbackFacing);
  const dir = visualFacing > 0 ? 0 : 1;
  context.save();
  context.translate(ix, iy);
  context.rotate(-rotation);
  if (!outline && (u.trainRide?.aboard || (u.wallElevation > 0 && !witchVisual))) {
    // Boot contact stays on the paving throughout the climb and over the gate.
    context.fillStyle = 'rgba(36,31,25,.24)';
    context.beginPath(); context.ellipse(0.6, 0.4, 5.3, 1.7, 0, 0, Math.PI * 2); context.fill();
  }
  if (!outline && witchVisual) drawWitchFlightAtmospherics(context, sp, witchVisual, flightDirection, u.id);
  if (sp.fieldGunSheet) {
    const { image, sourceW, sourceH, sourceRow } = sp.fieldGunSheet;
    context.scale(visualFacing > 0 ? 1 : -1, 1);
    if (outline) {
      buildingOutlines.sprite(context, image, -sp.ax, -sp.ay, sp.w, sp.h,
        frame * sourceW, sourceRow * sourceH, sourceW, sourceH);
    } else {
      context.drawImage(image, frame * sourceW, sourceRow * sourceH, sourceW, sourceH,
        -sp.ax, -sp.ay, sp.w, sp.h);
    }
    context.restore();
    return;
  }
  const pose = sp.getPose(dir, frame);
  const image = outline || u.trainRide?.aboard || u.wallElevation > 0 ? pose : infantryFrameOnGround(pose);
  if (sp.wizardStride) {
    // The atlas contains the full weight transfer; its planted foot stays on the paving.
    drawPoseImage(context, image, -sp.ax, -sp.ay, sp.w, sp.h, outline);
  } else if ((circus || starWars) && sp.paintedPoses) {
    // Weight shifts and recovery are baked into these poses. Keep boots and wheels planted.
    drawPoseImage(context, image, image.worldLeft, image.worldTop,
      image.width / SCALE, image.height / SCALE, outline);
  } else {
    drawAnimatedCharacterFrame(context, image, sp,
      witchVisual?.motion || getCharacterMotion(u, visualFacing), outline);
  }
  if (!outline && !starWars) {
    drawThrowingTorch(u, 0, 0, visualFacing);
  }
  context.restore();
}

function paintVillageGround(g, world, decalView, rotation) {
  g.save();
  g.resetTransform();
  g.fillStyle = '#1a2112';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.restore();
  const extents = rotatedViewHalfExtents(camera, cw, ch);
  drawTerrain(g, camera.x, camera.y, extents.x * 2, extents.y * 2);
  visitVisibleTerrainTrees(decalView, tree => drawTreeShadow(g, tree));
  drawDecalLayer(g, decalView);
  for (const field of visibleBuildings) {
    if (field.type !== 'farm' || !Number.isFinite(field.millId)) continue;
    const mill = livingMills.get(field.millId);
    if (mill) drawMillTrack(g, mill, field, world, rotation);
  }
  drawSettlementPaths(g, world, decalView, rotation);
}

// Resampling large terrain and road tiles is expensive on high-DPI displays.
// Reuse their exact viewport pixels while the camera and ground are unchanged.
// A continuous pan draws directly, without copying each intermediate view.
function drawVillageGround(world, bounds, rotation) {
  const revision = settlementGroundRevision(world, rotation);
  const key = [camera.x, camera.y, camera.zoom, rotation, canvas.width, canvas.height, cw, ch, dpr,
    revision, decalRevision, world.navigationVersion || 0].join('|');
  if (cachedViewKey !== key && previousViewKey !== key) {
    previousViewKey = key;
    paintVillageGround(ctx, world, bounds, rotation);
    return;
  }
  if (cachedViewKey !== key) {
    groundView ??= document.createElement('canvas');
    if (groundView.width !== canvas.width) groundView.width = canvas.width;
    if (groundView.height !== canvas.height) groundView.height = canvas.height;
    const g = groundView.getContext('2d', { alpha: false });
    g.setTransform(ctx.getTransform());
    paintVillageGround(g, world, bounds, rotation);
    cachedViewKey = key;
  }
  previousViewKey = key;
  ctx.save();
  ctx.resetTransform();
  ctx.drawImage(groundView, 0, 0);
  ctx.restore();
}

function drawWallBlocker(entity, z) {
  const frame = structureObstacleFrame(entity);
  ctx.save();
  ctx.translate(entity.x, entity.y);
  ctx.beginPath();
  if (frame && !frame.radius) {
    ctx.rotate(Math.atan2(frame.axis.y, frame.axis.x));
    ctx.rect(-frame.halfLength, -frame.halfThickness, frame.halfLength * 2, frame.halfThickness * 2);
  } else {
    ctx.arc(0, 0, frame?.radius || entity.radius, 0, Math.PI * 2);
  }
  ctx.globalAlpha = 1;
  ctx.strokeStyle = '#531610';
  ctx.lineWidth = 4.5 / z;
  ctx.stroke();
  ctx.strokeStyle = '#ff4b39';
  ctx.lineWidth = 2.5 / z;
  ctx.stroke();
  ctx.restore();
}

function drawPendingWall(sections, z, blocked = false) {
  ctx.save();
  ctx.setLineDash([7 / z, 4 / z]);
  ctx.lineWidth = 2 / z;
  for (const s of sections) {
    const corners = fortificationCorners(s.type, s.x, s.y, s.orientation, 0, s.w);
    ctx.beginPath();
    for (const p of corners) ctx.lineTo(p.x, p.y);
    ctx.closePath();
    ctx.fillStyle = blocked && !s.valid ? 'rgba(195,48,34,.22)' : 'rgba(245,183,66,.22)';
    ctx.strokeStyle = blocked && !s.valid ? '#ff7660' : '#ffd371';
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

let lastWallPreview = null;
function wallTreePreview(world, preview) {
  if (!preview?.valid || !isWallSegmentType(preview.type)) {
    lastWallPreview = null;
    return null;
  }
  const { segments, type, x, y, w, orientation } = preview;
  const last = lastWallPreview;
  if (last && last.world === world && last.version === world.navigationVersion && last.segments === segments
    && last.type === type && last.x === x && last.y === y && last.w === w && last.orientation === orientation) return last;
  const sites = preview.closed || preview.joined ? segments.concat(preview.pending) : segments || [preview];
  const footprints = sites.map(wallClearingFootprint);
  const scenery = new Set();
  for (const footprint of footprints) visitWallTrees(footprint, tree => scenery.add(tree));
  lastWallPreview = { world, version: world.navigationVersion, segments, type, x, y, w, orientation,
    scenery, resources: affectedResourceTrees(world.resources, footprints) };
  return lastWallPreview;
}

export function draw(
  world, alpha, dragRect, placementPreview = null, resourceHover = null, movePreview = null,
  hoverKind = null, inspection = null,
) {
  const z = camera.zoom;
  const living = world.sides.reduce((sum, side) => sum + side.alive, 0);
  const wide = window.devicePixelRatio > 1 && useWideBattleScale(z, living, wideBattle);
  if (wide !== wideBattle) {
    wideBattle = wide;
    resize();
  }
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

  const visibleWorld = getVisibleWorldBounds(camera, cw, ch, 0, WORLD.w, WORLD.h);

  // flush new decals, then blit
  updateTimedDecals(world);
  if (world.pendingDecals.length) {
    decalRevision++;
    if (!world.decals) world.decals = [];
    for (const d of world.pendingDecals) {
      stampDecalLayer(d, decalOpacity(d, world.time), true);
      fxNoteDecal(world, d);
      world.decals.push(d);
    }
    // A very long artillery campaign should not grow the save indefinitely.
    if (world.decals.length > 5000) {
      world.decals.splice(0, world.decals.length - 5000);
      rebuildBattleDecals(world);
    }
    world.pendingDecals.length = 0;
  }
  const decalView = getVisibleWorldBounds(camera, cw, ch, 64, WORLD.w, WORLD.h);


  const buildingReach = b => {
    const nation = b.nation || world.sides[b.side]?.nation;
    if (nation === 'pirates') return 490;
    if (nation === 'england' && ['castle', 'tower', 'town_center'].includes(b.type)) return 450;
    return circusProfile(b, nation)?.height || (nation === 'ottoman' ? 410 : frontierExtent(b));
  };
  visibleBuildings.length = 0;
  livingMills.clear();
  for (const building of world.buildings) {
    if (building.alive && building.type === 'mill') livingMills.set(building.id, building);
    if (building.alive && circleIntersectsBounds(building, visibleWorld, buildingReach(building))) {
      visibleBuildings.push(building);
    }
  }

  if (syncWallClearings(world)) buildMinimapBase(minimapBoard(mmCanvas.width, mmCanvas.height), world.river);
  const marked = wallTreePreview(world, placementPreview);
  const blockers = isWallSegmentType(placementPreview?.type) && !placementPreview.cancelOnRelease
    ? placementPreview.blockers : null;
  drawVillageGround(world, decalView, rotation);
  if (world.river) drawCurrent(ctx, visibleWorld, world.time, rotation);
  for (const building of visibleBuildings) {
    if (building.type === STATION_TYPE || building.type === STATION_CONSTRUCTOR_TYPE) drawStationGround(ctx, building);
    else if (building.type === 'gate' && building.complete) drawGateThreshold(ctx, building);
  }

  for (const train of world.trains || []) {
    if (train.loop) drawCircuit(ctx, train.loop, visibleWorld);
  }
  sceneItems.length = 0;
  visibleSupports.clear();
  const depthAt = (x, y) => sin * x + cos * y;
  visitVisibleTerrainTrees(visibleWorld, tree => queueSceneItem('terrainTree', tree, depthAt(tree.x, tree.y)));
  for (const resource of world.resources) {
    if (resource.alive && resource.amount > 0 && circleIntersectsBounds(resource, visibleWorld, 140)) {
      queueSceneItem('resource', resource, depthAt(resource.x, resource.y));
    }
  }
  for (const building of visibleBuildings) {
    let depth = depthAt(building.x, building.y);
    if (building.type === TRACK_TYPE) {
      drawRailwayEntity(ctx, building, world.time);
    } else if (building.type === 'farm' && building.complete) {
      const mill = livingMills.get(building.millId);
      drawBuilding(building, world, mill);
      for (const band of getFieldCropBands(building, rotation, mill)) {
        queueSceneItem('crop', building, depth + band.depth, band);
      }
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
  // All receiving surfaces, including the station platform, tracks and farm
  // soil, are in place before casting shadows. Vertical scenery is still queued.
  drawHogwartsGroundShadows(ctx, visibleBuildings, world, rotation);
  drawFortificationGroundShadows(ctx, visibleBuildings, world.time,
    gate => getFortificationRenderProfile(gate, world).interiorSide);

  // Ground-hugging powder bank, blood and debris litter, and projectile ground
  // shadows. These lie flat on the board, so they are drawn before anything
  // that stands on it and can therefore be occluded by it. Also runs the
  // effect-field decay and drift for the frame; cost is independent of unit
  // count.
  drawSmokeUnder(ctx, world, alpha);
  drawTowerAttackRanges(ctx, world.buildings, world.time, placementPreview);

  for (const train of world.trains || []) {
    if (!circleIntersectsBounds(train, visibleWorld, 255)) continue;
    const poses = getTrainCarriagePoses(world, train);
    drawTrainGround(ctx, poses, rotation);
    for (const pose of poses) {
      queueSceneItem('trainCar', pose, depthAt(pose.x, pose.y), train);
    }
  }
  for (const model of world.printedModels || []) {
    if (circleIntersectsBounds(model, visibleWorld, 48)) {
      queueSceneItem('model', model, depthAt(model.x, model.y));
    }
  }
  for (const destruction of world.destructions || []) {
    if (circleIntersectsBounds(destruction, visibleWorld, buildingReach(destruction))) {
      queueSceneItem('collapse', destruction, depthAt(destruction.x, destruction.y));
    }
  }
  if (world.river) {
    for (const prop of bridgeProps) {
      if (circleIntersectsBounds(prop, visibleWorld, 135)) {
        queueSceneItem(prop.tower ? 'bridgeTower' : 'lantern', prop, depthAt(prop.x, prop.y));
      }
    }
  }
  const lanterns = getVisibleSettlementLanterns(world, visibleWorld, rotation);
  for (const lantern of lanterns) queueSceneItem('lantern', lantern, depthAt(lantern.x, lantern.y));

  sortBuf.length = 0;
  groundSelection.length = 0;
  for (const unit of world.units) {
    if (!unit.alive || !circleIntersectsBounds(unit, visibleWorld, 96)) continue;
    sortBuf.push(unit);
    if (unit.selected && !unit.trainRide && !unit.wallElevation) groundSelection.push(unit);
    if (!unit.trainRide?.aboard) drawWitchFlightShadow(ctx, unit, alpha, rotation);
    const x = unit.px + (unit.x - unit.px) * alpha;
    const y = unit.py + (unit.y - unit.py) * alpha;
    const type = unit.unitType || unit.type;
    if (!unit.trainRide?.aboard && !unit.wallElevation && sprites[unit.side][type]?.royal) {
      const sp = sprites[unit.side][type];
      const frame = royalFrame(unit, world.time);
      const facing = regimentViewFacing(unit, 0, unit.facing, frame >= 24);
      drawRegimentShadow(ctx, sp.getPose(frame, facing < 0), sp, x, y, SCALE);
    }
    if (!unit.trainRide?.aboard && !unit.wallElevation && (type === 'musk' || type === 'pike' || type === 'cav')) {
      const regiment = sprites[unit.side][type];
      const facing = unit.moving && Number.isFinite(unit.visualFacing) ? unit.visualFacing : unit.facing;
      // Facing in world space keeps the shadow fixed when the player turns the camera.
      const frame = getMilitaryFrame(unit);
      const worldFacing = regimentViewFacing(unit, 0, facing >= 0 ? 1 : -1, !unit.moving && frame !== MILITARY_FRAME.READY);
      const pose = regiment.getPose(worldFacing > 0 ? 0 : 1, frame);
      drawRegimentShadow(ctx, pose, regiment, x, y, SCALE);
    }
    let depth = depthAt(x, y) + (unit.trainRide?.aboard ? 20 : 0);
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
    queueSceneItem('unit', unit, depth, support, depthAt(x, y));
  }
  drawSelection(ctx, groundSelection, alpha);
  sceneItems.sort((a, b) => a.depth - b.depth
    || (a.kind === 'unit') - (b.kind === 'unit') || a.footDepth - b.footDepth || (a.entity.id || 0) - (b.entity.id || 0));
  buildingOutlines.begin(ctx, dpr, (mask, { kind, entity, support }) => {
    if (kind === 'unit') drawUnit(entity, alpha, rotation, hoverKind, world.time, mask, true);
    else if (kind === 'trainCar') drawTrainVehicle(mask, entity, support, world.time, rotation, true);
    else drawPrintedModel(mask, entity, world.time);
  });
  for (const item of sceneItems) {
    const { kind, entity, support } = item;
    switch (kind) {
      case 'unit':
        if (entity.wallElevation && entity.selected) {
          raisedSelection[0] = entity;
          drawSelection(ctx, raisedSelection, alpha);
        }
        drawUnit(entity, alpha, rotation, hoverKind, world.time);
        {
          const sprite = sprites[entity.side][entity.unitType || entity.type];
          buildingOutlines.track(item, entity.px + (entity.x - entity.px) * alpha,
            entity.py + (entity.y - entity.py) * alpha, unitElevation(entity, alpha),
            sprite.w + 6, sprite.h + 20, 16);
        }
        if (support?.type === 'wall_stairs') drawWallStairCover(entity, support, alpha);
        else if (support && isFortificationType(support.type)) drawRampartCover(entity, support, alpha);
        break;
      case 'building':
        if (RAILWAY_BUILDING_TYPES.has(entity.type)) {
          const paint = g => drawRailwayEntity(g, entity, world.time, rotation, true);
          paint(ctx);
          // The station rotates in plan while the roof stays upright.
          const reach = entity.type === STATION_TYPE ? 255 : 60;
          buildingOutlines.cover(ctx, entity.x - reach, entity.y - reach, reach * 2, reach * 2, paint);
        } else drawBuilding(entity, world, entity.type === 'farm' ? livingMills.get(entity.millId) : null, buildingOutlines, blockers?.includes(entity));
        break;
      case 'resource': drawResourceNode(entity, marked?.resources.get(entity), blockers?.includes(entity)); break;
      case 'terrainTree': drawTerrainTree(ctx, entity, rotation, marked?.scenery.has(entity), z * dpr); break;
      case 'bridgeTower': {
        const paint = g => drawBridgeTower(g, entity, rotation, world.time);
        paint(ctx);
        buildingOutlines.cover(ctx, entity.x - 125, entity.y - 125, 250, 250, paint);
        break;
      }
      case 'lantern': drawSettlementLantern(ctx, entity, world.time, rotation); break;
      case 'crop': drawFarmForeground(entity, support); break;
      case 'trainCar':
        drawTrainVehicle(ctx, entity, support, world.time, rotation);
        buildingOutlines.track(item, entity.x, entity.y, 0, 72, 110, 60);
        break;
      case 'model':
        drawPrintedModel(ctx, entity, world.time);
        buildingOutlines.track(item, entity.x, entity.y, 0, 68, 68, 68);
        break;
      case 'collapse': drawBuildingCollapse(entity, world.time); break;
    }
  }

  const witchTarget = hoverKind === 'attack' && isBroomWitch(resourceHover) ? resourceHover
    : movePreview?.kind === 'attack' && isBroomWitch(movePreview.target) ? movePreview.target : null;
  if (resourceHover !== witchTarget) drawResourceHover(resourceHover, z, hoverKind);

  for (const b of world.buildings) {
    if (b.alive && b.queuedWall) drawPendingWall(b.queuedWall, z);
  }
  if (placementPreview && !placementPreview.cancelOnRelease) {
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
        const previews = placementPreview.segments?.length || placementPreview.pending?.length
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
        if (placementPreview.pending?.length) {
          ctx.globalAlpha = 1;
          drawPendingWall(placementPreview.pending, z, placementPreview.limitedByObstacle);
        } else if (placementPreview.segments?.length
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
        for (const entity of blockers || []) {
          if (entity.entityKind === 'building' && (!entity.complete || entity.type === 'farm'
            || RAILWAY_BUILDING_TYPES.has(entity.type))) drawWallBlocker(entity, z);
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

  if (witchTarget) drawWitchTarget(witchTarget, alpha, rotation, z);
  else drawMovePreview(movePreview, z, world.time);
  drawOrderFlags(ctx, world);
  if (inspection) {
    ctx.save();
    ctx.strokeStyle = '#ffdf91';
    ctx.lineWidth = 1.7/z;
    ctx.setLineDash([5/z,3/z]);
    for (const entity of inspection.members) {
      if (!entity.alive) continue;
      const building = entity.entityKind === 'building';
      const radius = building ? entity.radius*1.32 : entity.radius+6;
      const lift = building ? 0 : unitElevation(entity,alpha);
      ctx.beginPath();
      ctx.ellipse(entity.x-sin*lift, entity.y-cos*lift, radius, radius*.58, -rotation, 0, Math.PI*2);
      ctx.stroke();
    }
    ctx.restore();
  }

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
