import { productionFront } from './production-rally.js';
// Battle simulation: unit behavior, combat, morale, projectiles, particles.
// Runs at a fixed 30hz step; rendering interpolates between steps.
//
// Performance notes for big armies (3,000+ units):
//  - Flat uniform grids rebuilt each tick with counting sort (no GC churn)
//  - Target acquisition is staggered (each unit re-scans every ~0.5s)
//  - Collision separation only runs for units that moved this tick

import {
  WORLD, UNIT_MAP_MARGIN, NATIONS, UNIT_TYPES, BUILDING_TYPES, defaultStartPositionForSlot,
  normalizeCpuDifficulty, PIKE_VS_CAV, CAV_CHARGE_BONUS, SQUARE_VS_CAV,
} from './config.js';
import { crossesWater } from './river.js';
import { britishLots } from './gfx/british-village.js';
import { circusProfile } from './gfx/circus-buildings.js';
import { normalizeWorldCountry } from './countries.js';
import { advanceCharacterGait } from './character-animation.js';
import {
  initializeWitchFlight, isBroomWitch, moveBroomWitch, snapshotWitchFlight,
  stepWitchFlight, unitElevation, WITCH_RIDER_CHEST, WITCH_WAND_HEIGHT,
} from './witch-flight.js';
import { sfx } from './audio.js';
import { initializeEconomy, stepEconomy, onUnitKilled, onBuildingDestroyed } from './economy.js';
import { corpseDecalTiming } from './gfx/decals.js';
import {
  dismountWallUnits, lineHitsFortificationMasonry, resolveUnitFortificationCollision,
  isGatePassable, isWallSegmentType, updateWallAssignment,
} from './fortifications.js';
import {
  NAV_CELL, travelMap, assignUnitPath, clearUnitPath, findUnitPath, nearbyGroundBuildings, pointBlocksGround, segmentBlocksGround,
} from './navigation.js';
import {
  distanceToStructure, nearestPointOutsideStructure, resolveUnitStructureCollision,
  structureBlocksGround,
} from './obstacles.js';
import { isHostilePair, isPeaceTime } from './truce.js';
import {
  RIVAL_TEAM, areAlliedSides, areHostileEntities, areHostileSides,
  sideFrontDirection, sidePossessiveLabel, teamVictory,
} from './teams.js';
import { trainImpacts, updatePassengers } from './train-passengers.js';
import { getTrainCarriagePoses, stepTrains } from './railways.js';

function isMounted(unit) {
  return unit.type === 'cav' || unit.type === 'undead_cavalry';
}

function hasAttackPoses(unit) {
  return unit.nation === 'pirates' || unit.nation === 'nightmare_circus' || unit.nation === 'starwars';
}

const PARTICLE_CAP = 900;
const blockingFortifications = [];

class FlatGrid {
  constructor(cell, w, h, trackSides = false) {
    this.cell = cell;
    this.gw = Math.ceil(w / cell);
    this.gh = Math.ceil(h / cell);
    this.heads = new Uint32Array(this.gw * this.gh);
    this.singleSide = trackSides ? new Int32Array(this.heads.length) : null;
    this.next = new Uint32Array(4096);
    this.occupied = new Uint32Array(4096);
    this.occupiedCount = 0;
  }

  build(units) {
    const { heads, cell, gw, gh } = this;
    for (let i = 0; i < this.occupiedCount; i++) heads[this.occupied[i]] = 0;
    this.occupiedCount = 0;
    if (this.next.length < units.length) {
      this.next = new Uint32Array(units.length * 2);
      this.occupied = new Uint32Array(units.length * 2);
    }
    // Build only cells that contain units. Prepending backwards preserves the
    // original ascending unit order within each cell for targeting and movement.
    for (let i = units.length - 1; i >= 0; i--) {
      const u = units[i];
      let cx = (u.x / cell) | 0; if (cx < 0) cx = 0; else if (cx >= gw) cx = gw - 1;
      let cy = (u.y / cell) | 0; if (cy < 0) cy = 0; else if (cy >= gh) cy = gh - 1;
      const ci = cy * gw + cx;
      if (!heads[ci]) {
        this.occupied[this.occupiedCount++] = ci;
        if (this.singleSide) this.singleSide[ci] = u.side;
      } else if (this.singleSide && this.singleSide[ci] !== u.side) {
        this.singleSide[ci] = -1;
      }
      this.next[i] = heads[ci];
      heads[ci] = i + 1;
    }
  }

  forEach(x, y, r, cb, excludeSide = null) {
    const { cell, gw, gh, heads, next } = this;
    let x0 = ((x - r) / cell) | 0, x1 = ((x + r) / cell) | 0;
    let y0 = ((y - r) / cell) | 0, y1 = ((y + r) / cell) | 0;
    if (x0 < 0) x0 = 0; if (y0 < 0) y0 = 0;
    if (x1 >= gw) x1 = gw - 1; if (y1 >= gh) y1 = gh - 1;
    for (let cy = y0; cy <= y1; cy++) {
      const rowBase = cy * gw;
      for (let cx = x0; cx <= x1; cx++) {
        const ci = rowBase + cx;
        // A dense friendly formation can occupy hundreds of nearby cells.
        if (excludeSide !== null && this.singleSide?.[ci] === excludeSide) continue;
        for (let link = heads[ci]; link; link = next[link - 1]) cb(link - 1);
      }
    }
  }
}

let nextId = 1;

// Save-game restoration replaces the freshly-created entities with their
// persisted counterparts. Keep future spawns above every restored id so a
// resumed long campaign cannot create duplicate unit identities.
export function reserveUnitIds(maxId) {
  if (Number.isFinite(maxId)) nextId = Math.max(nextId, Math.floor(maxId) + 1);
}

export function getUnitRuntimeStats(type) {
  const base = UNIT_TYPES[type];
  if (!base) throw new Error(`Unknown unit type: ${type}`);
  return {
    maxHp: base.hp,
    speed: base.speed,
    range: base.range,
    minRange: base.minRange || 0,
    acquire: base.acquire,
    reloadTime: base.reload,
    dmg: base.dmg,
    acc: base.acc,
    splash: base.splash || 0,
    meleeDmg: base.meleeDmg,
    meleeRate: base.meleeRate,
    chase: base.chase,
    radius: base.radius,
    projectileKind: base.projectileKind || null,
  };
}

function makeUnit(side, nationKey, type, x, y, team = null) {
  const stats = getUnitRuntimeStats(type);
  const definition = UNIT_TYPES[type];
  const unit = {
    id: nextId++, side, team,
    // Share movement, charge, audio and artillery rules by role. unitType
    // keeps the exact regiment for stats, saves, rendering and selection.
    type: definition.worker ? 'villager' : definition.combatRole || type,
    unitType: type,
    nation: nationKey,
    x, y, px: x, py: y,
    ...stats,
    hp: stats.maxHp,
    reload: Math.random() * stats.reloadTime,
    meleeCd: Math.random() * stats.meleeRate,
    morale: 100, charge: 0,
    state: 'idle', alive: true, selected: false,
    orderX: NaN, orderY: NaN, orderTarget: null,
    navigationPath: null, navigationIndex: 0,
    navigationGoalX: NaN, navigationGoalY: NaN, navigationVersion: 0,
    navigationFailedX: NaN, navigationFailedY: NaN, navigationFailedVersion: -1,
    target: null, acquireT: Math.random() * 0.5,
    formation: 'line',
    facing: team === RIVAL_TEAM ? -1 : 1,
    visualFacing: team === RIVAL_TEAM ? -1 : 1,
    moving: false, animT: Math.random() * 10, gaitDistance: Math.random() * 31,
    walkPhaseOffset: 0,
    fireT: 0, torchT: 0,
    fleeYDrift: 0,
    job: null,
    workAction: null,
  };
  initializeWitchFlight(unit);
  return unit;
}

function routeAroundParkedAllies(world, unit) {
  // Parked ranks are circular obstacles just like deposits. Use a temporary
  // snapshot for this crew, keeping moving units out of the shared terrain grid.
  const obstacles = [];
  world.sepGrid.forEach(unit.x, unit.y, 240, index => {
    const ally = world.active[index];
    if (!ally.alive || ally.side !== unit.side || ally.state !== 'idle' || ally.moving
      || ally.wallMount || ally.wallAscent || ally.wallTravel) return;
    obstacles.push({ id: ally.id, x: ally.x, y: ally.y, radius: ally.radius, alive: true, amount: 1 });
  });
  const localWorld = {
    time: world.time, sides: world.sides, buildings: world.buildings, resources: world.resources.concat(obstacles),
    river: world.river, navigationVersion: world.navigationVersion,
  };
  const path = findUnitPath(localWorld, unit.x, unit.y, unit.orderX, unit.orderY, unit.radius + 2, 256);
  const end = path.at(-1);
  if (!end || Math.hypot(end.x - unit.orderX, end.y - unit.orderY) > 5) return;
  unit.navigationPath = path;
  unit.navigationIndex = 0;
  unit.navigationGoalX = unit.orderX;
  unit.navigationGoalY = unit.orderY;
  unit.navigationVersion = world.navigationVersion || 0;
}

function setMovementFacing(unit, directionX, dt) {
  if (Math.abs(directionX) > 0.28) unit.facing = directionX > 0 ? 1 : -1;
  const target = unit.facing >= 0 ? 1 : -1;
  const current = Number.isFinite(unit.visualFacing) ? unit.visualFacing : target;
  const blend = Math.min(1, Math.max(0.18, dt * 12));
  unit.visualFacing = current + (target - current) * blend;
}

// Retreat, collision recovery and crowd separation can bypass the planner.
// Retain motion along the bank when a push would otherwise enter the water.
function keepOnLand(u, x, y) {
  const pad = u.radius + 2;
  if ((x === u.x && y === u.y) || !crossesWater(x, y, u.x, u.y, pad)) return;
  if (!crossesWater(x, y, u.x, y, pad)) u.y = y;
  else if (!crossesWater(x, y, x, u.y, pad)) u.x = x;
  else { u.x = x; u.y = y; }
}

function clampPos(u) {
  u.x = Math.max(UNIT_MAP_MARGIN, Math.min(WORLD.w - UNIT_MAP_MARGIN, u.x));
  u.y = Math.max(UNIT_MAP_MARGIN, Math.min(WORLD.h - UNIT_MAP_MARGIN, u.y));
}

function normalizeAllyNations(opts, playerNation) {
  const requested = Array.isArray(opts?.allyNations)
    ? opts.allyNations
    : opts?.allyNation ? [opts.allyNation]
      : playerNation === 'england' ? ['hogwarts', 'starwars'] : ['hogwarts'];
  const allies = requested.filter(nation => NATIONS[nation]);
  return allies.length ? [...new Set(allies)] : ['hogwarts'];
}

function legacyTeamForSideIndex(sideIndex) {
  return sideIndex % 2 === 0 ? 0 : RIVAL_TEAM;
}

export function createWorld(opts) {
  const playerNation = opts?.playerNation || 'england';
  const enemyNation = opts?.enemyNation || (playerNation === 'england' ? 'ottoman' : 'england');
  const allyNations = normalizeAllyNations(opts, playerNation);
  const enemyAllyNation = opts?.enemyAllyNation || 'nightmare_circus';
  const extraAllies = allyNations.slice(1);
  const defaultSides = [
    {
      nation: playerNation, team: 0, controller: 'human',
      label: 'Your town', startPosition: defaultStartPositionForSlot(0, 0),
    },
    {
      nation: enemyNation, team: RIVAL_TEAM, controller: 'ai',
      label: 'Rival town', startPosition: defaultStartPositionForSlot(RIVAL_TEAM, 0),
    },
    {
      nation: allyNations[0], team: 0, controller: 'ai',
      label: 'Allied town', startPosition: defaultStartPositionForSlot(0, 1),
    },
    {
      nation: enemyAllyNation, team: RIVAL_TEAM, controller: 'ai',
      label: 'Rival ally', startPosition: defaultStartPositionForSlot(RIVAL_TEAM, 1),
    },
    ...extraAllies.map((nation, index) => ({
      nation, team: 0, controller: 'ai',
      label: 'Allied town', startPosition: defaultStartPositionForSlot(0, index + 2),
    })),
    ...(![playerNation, enemyNation, ...allyNations, enemyAllyNation].includes('pirates') ? [{
      nation: 'pirates', team: RIVAL_TEAM, controller: 'ai',
      label: 'Undead Pirate Empire', startPosition: defaultStartPositionForSlot(RIVAL_TEAM, 2),
    }] : []),
  ];
  const sides = Array.isArray(opts?.sides) && opts.sides.length >= 2
    ? opts.sides.map((side, sideIndex) => ({
      ...defaultSides[Math.min(sideIndex, defaultSides.length - 1)],
      ...side,
      nation: NATIONS[side?.nation] ? side.nation : defaultSides[Math.min(sideIndex, defaultSides.length - 1)].nation,
      team: Number.isInteger(side?.team) ? side.team
        : defaultSides[sideIndex]?.team ?? legacyTeamForSideIndex(sideIndex),
      controller: sideIndex === 0 ? 'human' : side?.controller || 'ai',
      start: 0,
      alive: 0,
      kills: 0,
      losses: 0,
    }))
    : defaultSides.map(side => ({ ...side, start: 0, alive: 0, kills: 0, losses: 0 }));
  const world = {
    units: [], active: [],
    projectiles: [], particles: [], flags: [], destructions: [],
    pendingDecals: [], decals: [], printedModels: [], trains: [],
    time: 0, state: 'running', winner: -1, checkT: 1,
    speed: 1, killLog: {},
    difficulty: normalizeCpuDifficulty(opts?.difficulty),
    startMode: opts?.startMode === 'unlimited' ? 'unlimited' : 'standard',
    river: opts?.river !== false,
    navigationVersion: 0,
    sepGrid: new FlatGrid(20, WORLD.w, WORLD.h),
    tgtGrid: new FlatGrid(64, WORLD.w, WORLD.h, true),
    mode: sides.length > 4 ? 'allied' : sides.length >= 4 ? '2v2' : '1v1',
    worldCountry: normalizeWorldCountry(opts?.worldCountry),
    sides,
  };
  world.spawnUnit = (side, type, x, y) => spawnUnit(world, side, type, x, y);
  world.damage = (victim, amount, attacker) => damage(world, victim, amount, attacker);
  initializeEconomy(world);
  return world;
}

export function spawnUnit(world, sideIndex, type, x, y) {
  const side = world.sides[sideIndex];
  const unit = makeUnit(sideIndex, side.nation, type, x, y, side.team);
  world.units.push(unit);
  side.alive++;
  side.start++;
  side.unitsCreated++;
  side.population += UNIT_TYPES[type].pop || 1;
  return unit;
}

// ---------- Particles ----------

function spawnParticle(world, p) {
  if (world.particles.length < PARTICLE_CAP) world.particles.push(p);
}

function smokePuff(world, x, y, big) {
  spawnParticle(world, {
    kind: 'smoke', x, y,
    vx: (Math.random() - 0.5) * 6, vy: -6 - Math.random() * 8,
    life: 0, max: big ? 1.6 : 0.9,
    size: big ? 7 : 3.5, grow: big ? 14 : 6,
  });
}

function flash(world, x, y, big, elevation = 0, wandHeading) {
  spawnParticle(world, {
    kind: 'flash', x, y, elevation, wandHeading, vx: 0, vy: 0,
    life: 0, max: 0.1, size: big ? 9 : 4, grow: 0,
  });
}

// ---------- Damage, morale, death ----------

// Both nearby losses and direct damage can trigger a rout. Players decide
// when their troops withdraw. Workers retain civilian behavior off duty.
function standsGround(world, u) {
  const controller = world.sides[u.side].controller;
  return u.type === 'gun' || ((controller === 'human' || controller === 'remote-human')
    && (u.type !== 'villager' || !!u.orderTarget));
}

function flee(world, u) {
  if (standsGround(world, u)) return;
  dismountWallUnits(world, [u]);
  u.state = 'flee';
  u.orderX = NaN;
  u.orderTarget = null;
  u.target = null;
  u.charge = 0;
  u.fleeYDrift = (Math.random() - 0.5) * 0.9;
  clearUnitPath(u);
}

function maybeBreak(world, u) {
  if (u.state === 'flee' || !u.alive || u.type === 'gun') return;
  if (u.morale < 25) {
    // Armies close to collapse break far more easily.
    const s = world.sides[u.side];
    const desperation = s.alive < s.start * 0.4 ? 0.55 : 0.3;
    if (Math.random() < desperation) flee(world, u);
  }
}

export function damage(world, victim, amount, attacker) {
  if (!victim.alive) return false;
  if (victim.entityKind === 'building' && BUILDING_TYPES[victim.type]?.peacefulCivic) return false;
  if (isPeaceTime(world) && isHostilePair(attacker, victim)) return false;
  if (attacker?.inspiredUntil > world.time && attacker.nation === 'pirates') amount *= 1.15;
  if (victim.type === 'siege_crab') amount *= .8;
  victim.hp -= amount;
  if (amount > 0 && victim.complete && isWallSegmentType(victim.type)) {
    igniteBuilding(victim);
    // Let each shower of masonry land before another volley dislodges more.
    if (world.time - (victim.wallChipAt ?? -Infinity) >= 0.85) {
      victim.wallChipAt = world.time;
      if (victim.hp > 0) sfx.wallImpact(victim.x, victim.y);
    }
  }
  if (amount > 0 && victim.entityKind === 'building' && victim.hp > 0
    && (((victim.nation || world.sides[victim.side].nation) === 'england' && britishLots[victim.type])
      || victim.nation === 'pirates')) {
    sfx.structureHit(victim.type, victim.x, victim.y);
    if (victim.complete && !victim.ignited && victim.hp <= victim.maxHp * .66) igniteBuilding(victim);
  }
  // Heavy impacts can set the Circus canvas alight even without a torch.
  if (amount > 0 && victim.entityKind === 'building' && victim.complete && !victim.ignited
    && victim.hp <= victim.maxHp * 0.66 && circusProfile(victim, victim.nation || world.sides[victim.side].nation)) {
    igniteBuilding(victim);
  }
  if (victim.entityKind !== 'building') victim.healthBarT = 5;
  if (victim.entityKind === 'building' && attacker?.alive && attacker.entityKind !== 'building'
    && attacker.type !== 'villager' && areHostileEntities(world, attacker, victim)) {
    victim.lastHostileUnitDamageAt = world.time;
    victim.lastHostileUnitSide = attacker.side;
  }
  if (victim.entityKind !== 'building') {
    victim.morale -= amount * 0.25;
    if (victim.morale < 0) victim.morale = 0;
  }
  if (victim.hp <= 0) {
    const cause = attacker ? attacker.type : 'shell';
    world.killLog[cause] = (world.killLog[cause] || 0) + 1;
    kill(world, victim, attacker);
  } else if (victim.entityKind !== 'building') {
    maybeBreak(world, victim);
  }
  return true;
}

export function buildingFireIntensity(building) {
  if (!building?.alive || !building.complete || !building.ignited) return 0;
  const health = Math.max(0, building.hp / Math.max(1, building.maxHp));
  const severity = Math.min(1, 0.28 + (1 - health) * 0.88
    + Math.min(0.2, (building.fireImpactCount || 1) * 0.025));
  const suppression = building.repairing
    ? Math.max(0, Math.min(0.9, (building.repairProgress || 0) * 0.9)) : 0;
  return severity * (1 - suppression);
}

function igniteBuilding(building) {
  if (!building?.alive || building.entityKind !== 'building') return;
  building.ignited = true;
  building.fireImpactCount = (building.fireImpactCount || 0) + 1;
  building.fireEmitT = Math.min(building.fireEmitT ?? 0.04, 0.04);
  if (!Number.isFinite(building.fireSeed)) {
    building.fireSeed = ((building.id || 1) * 2654435761) >>> 0;
  }
}

function kill(world, entity, attacker = null) {
  entity.alive = false;
  entity.hp = 0;
  entity.state = 'dead';
  entity.selected = false;
  const s = world.sides[entity.side];
  if (entity.entityKind === 'building') {
    sfx.buildingDestroyed(entity.type, entity.x, entity.y);
    onBuildingDestroyed(world, entity);
    world.pendingDecals.push({
      kind: 'ruin', x: entity.x, y: entity.y, type: entity.type,
      w: entity.w, h: entity.h, side: entity.side, seed: entity.fireSeed,
    });
    if (!world.destructions) world.destructions = [];
    world.destructions.push({
      id: entity.id, type: entity.type, side: entity.side,
      x: entity.x, y: entity.y, w: entity.w, h: entity.h, radius: entity.radius,
      nation: entity.nation || world.sides[entity.side].nation, rotation: entity.rotation,
      orientation: entity.orientation, visualVariant: entity.visualVariant,
      hp: 1, maxHp: entity.maxHp, complete: true, queue: [],
      builtFraction: entity.complete ? 1 : entity.progress,
      fireSeed: entity.fireSeed || ((entity.id * 2654435761) >>> 0),
      age: 0, duration: 1.45,
    });
    world.events.push({
      side: entity.side,
      text: `${sidePossessiveLabel(world, entity.side)} ${entity.type.replaceAll('_', ' ')} was destroyed.`,
      tone: 'danger',
    });
    return;
  }
  const u = entity;
  sfx.unitDeath(u.type, u.x);
  s.alive--; s.losses++;
  onUnitKilled(world, u);
  if (Number.isInteger(attacker?.side) && areHostileSides(world, attacker.side, u.side)) {
    const faction = world.sides[attacker.side];
    faction.kills++;
    if (faction.nation === 'pirates' && u.type !== 'villager' && !isPeaceTime(world)
      && faction.population + faction.queuedPopulation < faction.popCap
      && Math.random() < .15) {
      // A defender may have fallen on a rampart or over the river. Find
      // solid land before raising a ground unit, without overwriting the victim.
      let grave = u;
      if (pointBlocksGround(world, u.x, u.y, 7)) {
        const hall = world.buildings.find(b => b.alive && b.id === faction.townCenterId);
        grave = hall && productionFront(world, hall, 7, 24);
      }
      if (grave) {
        const risen = spawnUnit(world, attacker.side, 'skeleton_pirate', grave.x, grave.y);
        risen.raisedAt = world.time;
      }
    }
  }
  world.pendingDecals.push({
    kind: u.type === 'gun' ? 'wreck' : 'corpse',
    x: u.x, y: u.y, type: u.type,
    side: u.side, coat: NATIONS[u.nation].coat,
    ang: (Math.random() - 0.5) * 1.4,
    seed: ((Math.imul(u.id || 1, 2654435761) ^ Math.imul(Math.round(world.time * 30), 2246822519)) >>> 0),
    ...(u.type === 'gun' ? {} : corpseDecalTiming(world.time)),
  });
  // Watching a comrade fall is bad for everyone nearby.
  const active = world.active;
  world.sepGrid.forEach(u.x, u.y, 40, (i) => {
    const v = active[i];
    if (v !== u && v.alive && areAlliedSides(world, v.side, u.side)) {
      v.morale -= 4;
      if (v.morale < 0) v.morale = 0;
      if (v.morale < 25 && Math.random() < 0.12) flee(world, v);
    }
  });
}

// ---------- Firing ----------

// A friendly soldier standing directly in front makes a musketeer hold his
// fire (mostly): only the leading ranks of a deep formation shoot freely.
// This is what makes wide Lines beat deep blobs, as it did historically.
function fireBlocked(world, u, t, d) {
  for (const wall of blockingFortifications) {
    if (wall !== t && wall.id !== u.wallMount?.wallId
      && lineHitsFortificationMasonry(wall, u.x, u.y, t.x, t.y, 1, world.time, world)) return true;
  }
  const nx = (t.x - u.x) / d, ny = (t.y - u.y) / d;
  const active = world.active;
  let blocked = false;
  world.sepGrid.forEach(u.x + nx * 9, u.y + ny * 9, 11, (i) => {
    if (blocked) return;
    const v = active[i];
    if (v === u || !v.alive || v.side !== u.side) return;
    const px = v.x - u.x, py = v.y - u.y;
    const along = px * nx + py * ny;
    if (along < 2 || along > 18) return;
    const perp = px * ny - py * nx;
    if (perp > -4 && perp < 4) blocked = true;
  });
  return blocked;
}

function fireMusket(world, u, t, d, accMul = 1) {
  if (hasAttackPoses(u) || u.unitType === 'foot_guard') u.performanceImpactAt = world.time;
  if (u.projectileKind) {
    fireSpecialBolt(world, u, t, d, accMul);
    return;
  }
  if (t.entityKind === 'building' && u.type !== 'villager') {
    launchBuildingTorch(world, u, t, u.dmg * (0.85 + Math.random() * 0.3), true);
    return;
  }
  u.reload = u.reloadTime * (0.85 + Math.random() * 0.3);
  u.fireT = 0.13;
  const nx = (t.x - u.x) / d, ny = (t.y - u.y) / d;
  const visualY = u.y - (u.wallElevation || 0);
  smokePuff(world, u.x + nx * 9, visualY + ny * 9 - 4, false);
  if (Math.random() < 0.5) flash(world, u.x + nx * 8, visualY + ny * 8 - 4, false);
  sfx.musket(u.x);
  const hitChance = Math.min(0.95, Math.max(0.08, accMul * u.acc * (1.05 - 0.6 * d / u.range)));
  if (Math.random() < hitChance) {
    damage(world, t, u.dmg * (0.85 + Math.random() * 0.3), u);
  }
}

function fireSpecialBolt(world, u, target, distance, accMul = 1) {
  u.reload = u.reloadTime * (0.9 + Math.random() * 0.2);
  u.fireT = 0.32;
  const nx = (target.x - u.x) / Math.max(1, distance);
  const ny = (target.y - u.y) / Math.max(1, distance);
  const witch = isBroomWitch(u);
  // The emitter flash is painted in the release pose. Register the first
  // frame of its trail to that same point in the rotating view.
  const frontier = u.nation === 'starwars';
  const sourceElevation = unitElevation(u) + (u.nation === 'pirates' ? u.type === 'phantom_ship' ? 23 : 29
    : witch ? WITCH_WAND_HEIGHT
    : frontier ? u.projectileKind === 'ion' ? 29 : u.type === 'villager' ? 26 : 28 : 13);
  const targetElevation = unitElevation(target) + (isBroomWitch(target) ? WITCH_RIDER_CHEST : 0);
  const wandHeading = witch ? Math.atan2(ny, nx) : undefined;
  const muzzleX = u.x + (witch || frontier ? 0 : nx * 10);
  const muzzleY = u.y + (witch || frontier ? 0 : ny * 10);
  const hitChance = Math.min(0.98, Math.max(0.18,
    accMul * u.acc * (1.08 - 0.42 * distance / Math.max(1, u.range))));
  const hit = Math.random() < hitChance;
  const scatter = hit ? 0 : 20 + distance * 0.08;
  const angle = Math.random() * Math.PI * 2;
  const tx = target.x + Math.cos(angle) * scatter;
  const ty = target.y + Math.sin(angle) * scatter;
  world.projectiles.push({
    kind: u.projectileKind, sourceElevation, targetElevation, wandHeading,
    frontierHeading: frontier ? Math.atan2(ny, nx) : undefined,
    elevation: sourceElevation, previousElevation: sourceElevation, previousProgress: 0,
    sx: muzzleX, sy: muzzleY, x: muzzleX, y: muzzleY, px: muzzleX, py: muzzleY,
    tx, ty, t: 0, dur: Math.min(0.78, Math.max(0.22, distance / 520)), arc: 0,
    dmg: u.dmg, splash: u.splash || 0, target, hit, attackerId: u.id, sourceSide: u.side,
  });
  if (!frontier && u.nation !== 'pirates') flash(world, muzzleX, muzzleY, u.projectileKind === 'cotton_candy', sourceElevation, wandHeading);
  sfx.specialShot(u.projectileKind, u.x);
}

function impactSpecialBolt(world, projectile) {
  const attacker = world.units.find(unit => unit.id === projectile.attackerId) || null;
  flash(world, projectile.tx, projectile.ty, projectile.kind === 'cotton_candy', (projectile.targetElevation || 0) + 3);
  sfx.specialImpact(projectile.kind, projectile.tx);
  if (!projectile.hit) return;
  if (projectile.target?.alive) damage(world, projectile.target, projectile.dmg, attacker);
  if (projectile.splash <= 0) return;
  world.tgtGrid.forEach(projectile.tx, projectile.ty, projectile.splash, index => {
    const unit = world.active[index];
    if (!unit?.alive || unit === projectile.target || areAlliedSides(world, unit.side, attacker?.side ?? projectile.sourceSide)) return;
    const distance = Math.hypot(unit.x - projectile.tx, unit.y - projectile.ty);
    if (distance <= projectile.splash) {
      damage(world, unit, projectile.dmg * (1 - 0.65 * distance / projectile.splash), attacker);
    }
  });
}

export function launchBuildingTorch(world, u, building, amount, usesReload = false) {
  if (!u?.alive || !building?.alive || building.entityKind !== 'building') return null;
  if (isPeaceTime(world) && isHostilePair(u, building)) return null;
  if (usesReload) u.reload = u.reloadTime * (0.85 + Math.random() * 0.3);
  const dx = building.x - u.x;
  const dy = building.y - u.y;
  const distance = Math.max(1, Math.hypot(dx, dy));
  const nx = dx / distance;
  const ny = dy / distance;
  const visualY = u.y - (u.wallElevation || 0);
  const startReach = isMounted(u) ? 12 : 8;
  const projectile = {
    kind: 'torch', frontier: u.nation === 'starwars', sx: u.x + nx * startReach, sy: visualY + ny * startReach - 9,
    x: u.x + nx * startReach, y: visualY + ny * startReach - 9,
    px: u.x + nx * startReach, py: visualY + ny * startReach - 9,
    tx: building.x + nx * Math.min(building.radius * 0.24, 18),
    ty: building.y - Math.max(9, building.h * 0.38),
    t: 0, dur: Math.min(0.92, Math.max(0.38, distance / 185)),
    arc: Math.min(42, Math.max(16, distance * 0.16)),
    dmg: amount, splash: 0, target: building, attackerId: u.id,
  };
  world.projectiles.push(projectile);
  u.torchT = 0.48;
  u.fireT = Math.max(u.fireT, 0.18);
  u.facing = dx >= 0 ? 1 : -1;
  sfx.torchThrow(u.x, isMounted(u));
  return projectile;
}

function impactTorch(world, projectile) {
  const target = projectile.target;
  flash(world, projectile.tx, projectile.ty, false);
  smokePuff(world, projectile.tx, projectile.ty - 2, false);
  for (let index = 0; index < 6; index++) {
    const angle = Math.random() * Math.PI * 2;
    spawnParticle(world, {
      kind: 'ember', x: projectile.tx, y: projectile.ty,
      vx: Math.cos(angle) * (18 + Math.random() * 36),
      vy: Math.sin(angle) * 18 - 24 - Math.random() * 22,
      life: 0, max: 0.35 + Math.random() * 0.45,
      size: 1.7 + Math.random() * 1.6, grow: 0,
    });
  }
  if (!isWallSegmentType(target?.type)) sfx.torchImpact(projectile.tx, projectile.ty);
  if (!target?.alive || target.entityKind !== 'building') return;
  if (!isWallSegmentType(target.type)) igniteBuilding(target);
  const attacker = world.units.find(unit => unit.id === projectile.attackerId) || null;
  damage(world, target, projectile.dmg, attacker);
}

function impactTowerShot(world, projectile) {
  flash(world, projectile.tx, projectile.ty - 2, true);
  smokePuff(world, projectile.tx, projectile.ty - 4, false);
  smokePuff(world, projectile.tx + 5, projectile.ty - 7, false);
  for (let index = 0; index < 7; index++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 20 + Math.random() * 42;
    spawnParticle(world, {
      kind: 'debris', x: projectile.tx, y: projectile.ty - 2,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed * 0.48 - 18 - Math.random() * 22,
      life: 0, max: 0.42 + Math.random() * 0.42,
      size: 1.7 + Math.random() * 1.9, grow: 0, v: index, st: 0,
    });
  }
  for (let index = 0; index < 2; index++) {
    spawnParticle(world, {
      kind: 'dust', x: projectile.tx + (index ? 5 : -4), y: projectile.ty,
      vx: (index ? 1 : -1) * (8 + Math.random() * 8), vy: -5 - Math.random() * 7,
      life: 0, max: 0.48 + Math.random() * 0.26,
      size: 4.8 + Math.random() * 2.2, grow: 0.8, v: index, st: 0,
    });
  }
  sfx.towerImpact(projectile.tx);

  const target = projectile.target;
  if (projectile.hit === false || !target?.alive || target.entityKind === 'building') return;
  const attacker = world.buildings.find(building => building.id === projectile.attackerId) || null;
  damage(world, target, projectile.dmg, attacker);
}

function fireCannon(world, u, t, d) {
  u.reload = u.reloadTime * (0.85 + Math.random() * 0.3);
  u.fireT = 0.25;
  if (u.unitType === 'lion_bombard') u.performanceImpactAt = world.time;
  const nx = (t.x - u.x) / d, ny = (t.y - u.y) / d;
  const scatterR = Math.random() * (10 + d * 0.075);
  const scatterA = Math.random() * Math.PI * 2;
  const tx = t.x + Math.cos(scatterA) * scatterR;
  const ty = t.y + Math.sin(scatterA) * scatterR;
  const flightD = Math.hypot(tx - u.x, ty - u.y);
  world.projectiles.push({
    sx: u.x + nx * 16, sy: u.y + ny * 16 - 4,
    x: u.x + nx * 16, y: u.y + ny * 16 - 4, px: u.x, py: u.y,
    tx, ty, t: 0,
    dur: Math.min(2.0, Math.max(0.5, flightD / 320)),
    arc: Math.min(90, Math.max(18, flightD * 0.16)),
    dmg: u.dmg, splash: u.splash, target: t,
  });
  smokePuff(world, u.x + nx * 18, u.y + ny * 18 - 5, true);
  flash(world, u.x + nx * 14, u.y + ny * 14 - 4, true);
  sfx.cannonFire(u.x);
}

function fireWomanVillagerCannon(world, u, target, distance) {
  u.reload = u.reloadTime;
  u.fireT = 0.52;
  const nx = (target.x - u.x) / distance;
  const ny = (target.y - u.y) / distance;
  const muzzleX = u.x + nx * 30;
  const muzzleY = u.y + ny * 30 - 7;
  const flightDistance = Math.hypot(target.x - muzzleX, target.y - muzzleY);
  world.projectiles.push({
    kind: 'woman_cannon',
    sx: muzzleX, sy: muzzleY,
    x: muzzleX, y: muzzleY, px: muzzleX, py: muzzleY,
    tx: target.x, ty: target.y, t: 0,
    dur: Math.min(1.1, Math.max(0.32, flightDistance / 430)),
    arc: Math.min(56, Math.max(12, flightDistance * 0.11)),
    dmg: u.dmg, splash: 0, target, attackerId: u.id,
  });
  smokePuff(world, muzzleX, muzzleY, true);
  smokePuff(world, muzzleX - nx * 4, muzzleY - ny * 4 - 2, false);
  flash(world, muzzleX, muzzleY, true);
  sfx.cannonFire(u.x);
}

function explodeShell(world, p) {
  world.pendingDecals.push({ kind: 'crater', x: p.tx, y: p.ty });
  smokePuff(world, p.tx, p.ty - 3, true);
  smokePuff(world, p.tx + 5, p.ty - 6, false);
  flash(world, p.tx, p.ty - 2, true);
  sfx.cannonImpact(p.tx);
  if (p.kind === 'woman_cannon') {
    const target = p.target;
    const attacker = world.units.find(unit => unit.id === p.attackerId) || null;
    if (target?.alive) {
      const soldier = target.entityKind !== 'building' && target.type !== 'villager';
      damage(world, target, soldier ? target.hp + target.maxHp + 1 : p.dmg, attacker);
    }
    return;
  }
  if (p.target?.alive && p.target.entityKind === 'building') {
    const d = Math.hypot(p.target.x - p.tx, p.target.y - p.ty);
    if (d <= p.target.radius + p.splash) damage(world, p.target, p.dmg, null);
  }
  const active = world.active;
  world.tgtGrid.forEach(p.tx, p.ty, p.splash, (i) => {
    const v = active[i];
    if (!v.alive) return;
    const d = Math.hypot(v.x - p.tx, v.y - p.ty);
    if (d <= p.splash) {
      // Roundshot doesn't check uniforms — friendly fire is real.
      damage(world, v, p.dmg * (1 - 0.75 * d / p.splash), null);
    }
  });
}

// ---------- Per-unit behavior ----------

function passengerFire(world, u) {
  if (isPeaceTime(world) || u.reload > 0) return;
  // Melee witches use the wizard duelist spell only while riding. Keep
  // their saved ground stats intact, including on disembarkation.
  const spell = u.projectileKind === 'arcane' && !u.range ? UNIT_TYPES.wizard_duelist : null;
  const range = spell?.range || u.range;
  if (!range || u.unitType === 'woman_villager' || u.unitType === 'villager') return;
  let target, distance = range;
  world.tgtGrid.forEach(u.x, u.y, range, index => {
    const enemy = world.active[index];
    if (!enemy.alive || !areHostileEntities(world, u, enemy)) return;
    const d = Math.hypot(enemy.x - u.x, enemy.y - u.y);
    if (d <= distance && d >= u.minRange) { target = enemy; distance = d; }
  });
  if (!target) return;
  u.facing = target.x > u.x ? 1 : -1;
  if (isBroomWitch(u)) {
    u.flightState = 'cast';
    u.flightHeading = Math.atan2(target.y - u.y, target.x - u.x);
  }
  if (spell) {
    const caster = { ...u, range, reloadTime: spell.reload, dmg: spell.dmg, acc: spell.acc };
    fireSpecialBolt(world, caster, target, distance);
    u.reload = caster.reload;
    u.fireT = caster.fireT;
  } else fireMusket(world, u, target, Math.max(1, distance));
}

// Ground buildings are indexed with padding for rotated walls and gate drums.
// A wall can push a unit across a cell boundary, so refresh after a hit.
function resolveGroundContact(world, unit) {
  const nearby = nearbyGroundBuildings(world, unit);
  const pushed = resolveUnitFortificationCollision(unit, nearby, world.time, world);
  resolveUnitStructureCollision(unit, pushed ? nearbyGroundBuildings(world, unit) : nearby);
}

function updateUnit(world, u, dt, routes) {
  u.reload -= dt;
  u.meleeCd -= dt;
  u.fireT -= dt;
  u.torchT = Math.max(0, (u.torchT || 0) - dt);
  u.healthBarT = Math.max(0, (u.healthBarT || 0) - dt);
  u.moving = false;
  if (u.trainRide?.aboard) {
    u.animT += dt;
    if (isBroomWitch(u) && u.fireT <= 0) u.flightState = 'grounded';
    passengerFire(world, u);
    return;
  }
  const ground = travelMap(world, u);
  const animateAttack = hasAttackPoses(u);
  if (animateAttack) u.performanceWindup = null;

  // Older saves may have been made mid-retreat.
  if (u.state === 'flee' && standsGround(world, u)) {
    u.state = Number.isFinite(u.orderX) || u.orderTarget ? 'move' : 'idle';
    u.acquireT = 0;
  }
  if (u.state === 'flee') {
    if (u.wallTravel || u.wallMount) {
      const wallState = updateWallAssignment(world, u, dt);
      u.state = 'flee';
      if (wallState !== 'dismounted') {
        advanceCharacterGait(u, Math.hypot(u.x - u.px, u.y - u.py));
        u.animT += dt;
        return;
      }
    }
    const dirX = -sideFrontDirection(world, u.side);
    const oldX = u.x, oldY = u.y;
    if (isBroomWitch(u)) {
      const driftY = u.fleeYDrift * 0.42;
      const length = Math.hypot(dirX, driftY) || 1;
      moveBroomWitch(u, dirX / length, driftY / length, u.speed * 1.2, Infinity, 0, dt, { world });
    } else {
      u.x += dirX * u.speed * 1.2 * dt;
      u.y += u.fleeYDrift * u.speed * 0.5 * dt;
    }
    clampPos(u);
    if (!isBroomWitch(u)) advanceCharacterGait(u, Math.hypot(u.x - oldX, u.y - oldY));
    u.moving = true;
    u.animT += dt * 1.4;
    setMovementFacing(u, dirX, dt);
    u.morale += 8 * dt;
    if (u.morale > 60) { u.state = 'idle'; u.morale = 60; }
    return;
  }

  if (u.morale < 100) u.morale = Math.min(100, u.morale + 1.5 * dt);

  const wallState = updateWallAssignment(world, u, dt);
  if (wallState === 'walking' || wallState === 'ascending' || wallState === 'dismounted') {
    const moveX = u.x - u.px, moveY = u.y - u.py;
    const advance = Math.hypot(moveX, moveY);
    if (advance > 0.001) setMovementFacing(u, moveX / advance, dt);
    advanceCharacterGait(u, advance);
    u.animT += dt;
    return;
  }
  if (wallState === 'mounted') u.state = 'wall';

  // -- Target upkeep / acquisition (staggered) --
  // A saved or queued hostile order cannot leak through the opening treaty.
  // Movement orders remain intact so both realms can scout and form ranks.
  const peaceActive = isPeaceTime(world);
  if (peaceActive) {
    u.target = null;
    u.orderTarget = null;
    u.deferredAttack = null;
  }
  if (u.target && !u.target.alive) {
    u.target = null;
    // Check for another threat before resuming a march back to a rally point.
    if (Number.isFinite(u.orderX)) u.acquireT = 0;
  }
  if (u.orderTarget && !u.orderTarget.alive) {
    u.orderTarget = null;
    clearUnitPath(u);
    if (u.state === 'move' && Number.isNaN(u.orderX)) u.state = 'idle';
  }
  u.acquireT -= dt;
  if (wallState === 'approaching') u.target = null;
  if (!peaceActive && !u.trainRide && wallState !== 'approaching' && u.acquire > 0 && u.acquireT <= 0) {
    u.acquireT = 0.35 + Math.random() * 0.35;
    if (u.orderTarget) {
      u.target = u.orderTarget;
    } else {
      let best = null, bestD = Infinity;
      if (u.target) {
        const d = Math.hypot(u.target.x - u.x, u.target.y - u.y);
        if (d <= u.acquire) { best = u.target; bestD = d * 0.8; } // sticky
      }
      const active = world.active;
      world.tgtGrid.forEach(u.x, u.y, u.acquire, (i) => {
        const v = active[i];
        if (!v.alive || areAlliedSides(world, v.side, u.side)) return;
        const dx = v.x - u.x, dy = v.y - u.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < bestD && d <= u.acquire) { bestD = d; best = v; }
      }, u.side);
      // Reject distant buildings before checking alliances or exact distance.
      if (!best) {
        for (const building of world.buildings) {
          if (Math.abs(building.x - u.x) > u.acquire + building.radius
              || Math.abs(building.y - u.y) > u.acquire + building.radius
              || !building.alive || BUILDING_TYPES[building.type]?.peacefulCivic
              || areAlliedSides(world, building.side, u.side)) continue;
          const d = Math.hypot(building.x - u.x, building.y - u.y) - building.radius;
          if (d < bestD && d <= u.acquire) { bestD = d; best = building; }
        }
      }
      u.target = best;
    }
  }

  const t = u.target;
  let d = Infinity, meleeReach = 0;
  let targetBlocksGround = false;
  if (t) {
    targetBlocksGround = t.entityKind === 'building' && structureBlocksGround(t, world.time);
    if (targetBlocksGround) {
      d = distanceToStructure(t, u.x, u.y);
      meleeReach = u.radius + 8;
    } else {
      d = Math.hypot(t.x - u.x, t.y - u.y);
      meleeReach = Math.abs((u.wallElevation || 0) - (t.wallElevation || 0)) > 12
        ? -1 : u.radius + t.radius + 3;
    }
  }

  const isRanged = u.range > 0;
  // A normal march is an attack-move for trained troops: nearby hostiles
  // temporarily take priority, but orderX/orderY stay intact so the formation
  // resumes its original destination after the skirmish. Villagers keep their
  // explicit-only militia behavior because their acquire radius is zero.
  const automaticEngagement = u.acquire > 0 && (isRanged || d <= u.chase);
  const shouldEngageTarget = Boolean(t && (u.orderTarget === t || automaticEngagement));
  // Working residents must enter the economy module's 4.5px arrival band;
  // the generic 5px formation stop left some deterministic field rows idle.
  let destX = NaN, destY = NaN, stopAt = u.type === 'villager' && u.job ? 3.5 : 5;

  if (t && isRanged && d <= u.range && d >= u.minRange) {
    // Stand and shoot.
    if (animateAttack) u.performanceWindup = u.reload;
    u.facing = t.x > u.x ? 1 : -1;
    if (u.reload <= 0) {
      let rate = 1;
      if (u.formation === 'square') rate = 0.75;
      const cannonWorker = u.unitType === 'woman_villager';
      if (u.type !== 'gun' && u.type !== 'phantom_ship' && !cannonWorker && fireBlocked(world, u, t, d)) {
        // rear rank: mostly hold fire, sometimes shoot past shoulders
        if (Math.random() < 0.2) fireMusket(world, u, t, d, 0.7);
        else u.reload = 0.6 + Math.random() * 0.9;
      } else if (rate === 1 || Math.random() < rate) {
        if (u.type === 'gun') fireCannon(world, u, t, d);
        else if (cannonWorker) fireWomanVillagerCannon(world, u, t, d);
        else fireMusket(world, u, t, d);
      } else {
        u.reload = 0.3;
      }
    }
    // Melee defense if enemy is on top of us anyway.
    if (t && d <= meleeReach && u.meleeCd <= 0) meleeStrike(world, u, t);
    return;
  }

  if (t && !isRanged && d <= meleeReach) {
    // In melee contact.
    if (animateAttack) u.performanceWindup = u.meleeCd;
    u.facing = t.x > u.x ? 1 : -1;
    if (u.meleeCd <= 0) meleeStrike(world, u, t);
    u.charge = Math.max(0, u.charge - dt * 2);
    return;
  }

  // Wall defenders hold their authored firing positions. An explicit ground
  // move uses the staircase and clears this state in the input layer.
  if (u.wallMount) return;

  // -- Choose a destination --
  if (t && isRanged && shouldEngageTarget && u.minRange > 0 && d < u.minRange) {
    // Cannon crew under pressure: create enough space to unlimber and fire.
    const safeDistance = Math.max(1, d);
    destX = u.x + (u.x - t.x) / safeDistance * 40;
    destY = u.y + (u.y - t.y) / safeDistance * 40;
  } else if (t && !isRanged && shouldEngageTarget) {
    if (targetBlocksGround) {
      const approach = nearestPointOutsideStructure(t, u.x, u.y, u.radius + 3);
      destX = approach?.x ?? t.x;
      destY = approach?.y ?? t.y;
      // Stop inside melee reach even on a diagonal approach to a corner.
      stopAt = 1.5;
    } else {
      destX = t.x; destY = t.y; stopAt = meleeReach - 1;
    }
  } else if (t && isRanged && shouldEngageTarget) {
    if (targetBlocksGround) {
      const approach = nearestPointOutsideStructure(t, u.x, u.y, u.radius + 12);
      destX = approach?.x ?? t.x;
      destY = approach?.y ?? t.y;
      stopAt = 5;
    } else {
      destX = t.x; destY = t.y; stopAt = Math.max(u.range * 0.85, u.minRange + 20);
    }
  } else if (!Number.isNaN(u.orderX)) {
    if (u.navigationChase != null) clearUnitPath(u);
    const routeAlreadyFailed = world.time < u.navigationRetryAt
      && u.navigationFailedVersion === (world.navigationVersion || 0)
      && Math.abs(u.navigationFailedX - u.orderX) < 0.01
      && Math.abs(u.navigationFailedY - u.orderY) < 0.01;
    if (!u.navigationPath?.length && !routeAlreadyFailed
      && segmentBlocksGround(ground, u.x, u.y, u.orderX, u.orderY, u.radius + 2)) {
      if (assignUnitPath(world, u, u.orderX, u.orderY, routes) === null) return;
    }
    if (u.navigationPath?.length) {
      let waypoint = u.navigationPath[u.navigationIndex];
      if (u.navigationVersion !== world.navigationVersion) {
        if (segmentBlocksGround(ground, u.x, u.y, waypoint.x, waypoint.y, u.radius + 2)) {
          const routed = assignUnitPath(world, u, u.navigationGoalX, u.navigationGoalY, routes);
          if (routed === null) return;
          if (!routed) {
            u.orderX = NaN;
            u.orderY = NaN;
            clearUnitPath(u);
            if (u.state === 'move') u.state = 'idle';
            return;
          }
          waypoint = u.navigationPath[0];
        } else u.navigationVersion = world.navigationVersion;
      }
      // Another soldier can occupy the exact grid corner. Advance as soon
      // as the next leg is clear instead of pushing forever against that unit.
      const next = u.navigationPath[u.navigationIndex + 1];
      if (next && Math.hypot(u.x - waypoint.x, u.y - waypoint.y) < NAV_CELL
        && !segmentBlocksGround(ground, u.x, u.y, next.x, next.y, u.radius + 2)) {
        waypoint = next;
        u.navigationIndex++;
      }
      destX = waypoint.x;
      destY = waypoint.y;
    } else {
      destX = u.orderX; destY = u.orderY;
    }
  }

  // Keep following a valid route instead of recalculating the approach
  // point on the target's footprint every time the column turns a corner.
  if (shouldEngageTarget && Number.isFinite(destX)) {
    const clearance = u.radius + 2;
    const following = u.navigationChase === t.id && u.navigationPath?.length
      && (targetBlocksGround || Math.hypot(u.navigationGoalX-destX, u.navigationGoalY-destY) <= 32);
    let waypoint = following && u.navigationPath[u.navigationIndex];
    if (waypoint && (u.navigationVersion !== world.navigationVersion
      || Math.hypot(u.x-waypoint.x, u.y-waypoint.y) < NAV_CELL)) {
      // Collision separation can push a follower just off a narrow corner.
      if (segmentBlocksGround(ground, u.x, u.y, waypoint.x, waypoint.y, clearance)) waypoint = null;
      else u.navigationVersion = world.navigationVersion;
    }
    if (!waypoint && segmentBlocksGround(ground, u.x, u.y, destX, destY, clearance)) {
      const planned = assignUnitPath(world, u, destX, destY, routes);
      if (!planned) return;
      u.navigationChase = t.id;
      waypoint = u.navigationPath[0];
    }
    if (waypoint) {
      const next = u.navigationPath[u.navigationIndex + 1];
      const near = Math.hypot(u.x-waypoint.x, u.y-waypoint.y);
      if (next && near < NAV_CELL && !segmentBlocksGround(ground, u.x, u.y, next.x, next.y, clearance)) {
        waypoint = next;
        u.navigationIndex++;
      } else if (near < 2) {
        // Do not stall on the last reachable point of a displaced target.
        clearUnitPath(u);
        return;
      }
      destX = waypoint.x;
      destY = waypoint.y;
      stopAt = 1.5;
    } else if (u.navigationChase != null) clearUnitPath(u);
  }
  if (!Number.isNaN(destX)) {
    const mx = destX - u.x, my = destY - u.y;
    const md = Math.hypot(mx, my);
    if (md > stopAt) {
      let sp = u.speed;
      if (u.formation === 'column') sp *= 1.15;
      else if (u.formation === 'square') sp *= 0.8;
      const nx = mx / md, ny = my / md;
      const oldX = u.x, oldY = u.y;
      let movedDistance = 0;
      if (isBroomWitch(u)) {
        // Brake just inside the waypoint tolerance. Stopping exactly on its
        // boundary can leave the rider a fraction outside it indefinitely.
        moveBroomWitch(u, nx, ny, sp, md, u.trainRide ? stopAt - 1 : stopAt, dt, { world });
      } else {
        const travel = sp * dt;
        let nextX = oldX + nx * travel;
        let nextY = oldY + ny * travel;
        const clearance = u.radius + 2;
        const startsBlocked = pointBlocksGround(ground, oldX, oldY, clearance);
        if (!startsBlocked && (
          pointBlocksGround(ground, nextX, nextY, clearance)
          || segmentBlocksGround(ground, oldX, oldY, nextX, nextY, clearance)
        )) {
          const routeX = shouldEngageTarget ? (u.navigationChase === t.id ? u.navigationGoalX : destX) : u.orderX;
          const routeY = shouldEngageTarget ? (u.navigationChase === t.id ? u.navigationGoalY : destY) : u.orderY;
          const routed = assignUnitPath(world, u, routeX, routeY, routes);
          if (routed && shouldEngageTarget) u.navigationChase = t.id;
          const waypoint = routed && u.navigationPath?.[u.navigationIndex || 0];
          if (waypoint) {
            const wx = waypoint.x - oldX;
            const wy = waypoint.y - oldY;
            const wd = Math.hypot(wx, wy);
            if (wd > 0.001) {
              const rerouteTravel = Math.min(travel, wd);
              nextX = oldX + wx / wd * rerouteTravel;
              nextY = oldY + wy / wd * rerouteTravel;
            }
          }
          if (!waypoint || pointBlocksGround(ground, nextX, nextY, clearance)
            || segmentBlocksGround(ground, oldX, oldY, nextX, nextY, clearance)) {
            nextX = oldX;
            nextY = oldY;
          }
        }
        u.x = nextX;
        u.y = nextY;
        movedDistance = Math.hypot(u.x - oldX, u.y - oldY);
      }
      clampPos(u);
      if (isBroomWitch(u)) movedDistance = Math.hypot(u.x - oldX, u.y - oldY);
      if (!isBroomWitch(u)) advanceCharacterGait(u, movedDistance);
      u.moving = movedDistance > 0.001;
      if (u.moving) u.animT += dt;
      setMovementFacing(u, nx, dt);
      if (isMounted(u)) u.charge = Math.min(1, u.charge + dt / 1.4);
    } else if (!Number.isNaN(u.orderX)) {
      const hasNextWaypoint = u.navigationPath?.length
        && u.navigationIndex < u.navigationPath.length - 1;
      if (hasNextWaypoint) {
        u.navigationIndex++;
      } else {
        if (u.arrivalFacing && !u.job) {
          u.facing = u.arrivalFacing;
          u.visualFacing = u.facing;
        }
        u.arrivalFacing = 0;
        u.orderX = NaN; u.orderY = NaN;
        clearUnitPath(u);
        if (u.state === 'move') u.state = 'idle';
      }
    }
  } else if (isMounted(u)) {
    u.charge = Math.max(0, u.charge - dt * 2);
  }
}

function meleeStrike(world, u, t) {
  if (u.unitType === 'royal_lancer' || u.unitType === 'foot_guard') u.guardMeleeAt = world.time;
  if (hasAttackPoses(u)) u.performanceImpactAt = world.time;
  u.meleeCd = u.meleeRate * (0.85 + Math.random() * 0.3);
  u.fireT = 0.12;
  let dmg = u.meleeDmg * (0.8 + Math.random() * 0.4);
  if (u.type === 'pike' && isMounted(t)) dmg *= PIKE_VS_CAV;
  if (isMounted(u)) {
    dmg *= 1 + CAV_CHARGE_BONUS * u.charge;
    if (t.formation === 'square' && !isMounted(t)) dmg *= SQUARE_VS_CAV;
    u.charge = Math.max(0, u.charge - 0.5);
  }
  if (u.type === 'kraken' || u.type === 'siege_crab') {
    // Claws crush fortifications. A tentacle slam strikes the ranks
    // surrounding its actual target once, never the Kraken's own crew.
    if (u.type === 'kraken' && t.entityKind !== 'building') {
      world.tgtGrid.forEach(t.x, t.y, 55, i => {
        const other = world.active[i];
        if (other?.alive && other !== t && areHostileSides(world, u.side, other.side)
          && Math.hypot(other.x - t.x, other.y - t.y) < 55) damage(world, other, dmg * .5, u);
      });
    }
    sfx.specialImpact('broadside', u.x);
    damage(world, t, t.entityKind === 'building' ? dmg * 4 : dmg, u);
  } else if (t.entityKind === 'building') {
    launchBuildingTorch(world, u, t, dmg);
  } else {
    sfx.melee(u.x, isMounted(u) || isMounted(t));
    damage(world, t, dmg, u);
  }
}

function stepBuildingFires(world, dt) {
  for (const building of world.buildings) {
    if (isWallSegmentType(building.type)) continue; // Crown smoke and embers follow the rotated wall art.
    const intensity = buildingFireIntensity(building);
    if (intensity <= 0) continue;
    // These facades already emit roof smoke and embers in view space.
    const nation = building.nation || world.sides[building.side].nation;
    if (nation === 'pirates' || circusProfile(building, nation) || (nation === 'england' && britishLots[building.type])) continue;
    building.fireEmitT = (building.fireEmitT || 0) - dt;
    if (building.fireEmitT > 0) continue;
    building.fireEmitT = 0.22 - intensity * 0.11 + Math.random() * 0.07;
    const spread = Math.max(8, building.w * 0.3);
    const x = building.x + (Math.random() - 0.5) * spread;
    const y = building.y - building.h * (0.28 + Math.random() * 0.32);
    smokePuff(world, x, y, intensity > 0.7);
    if (Math.random() < 0.38 + intensity * 0.5) {
      spawnParticle(world, {
        kind: 'ember', x, y: y + 5,
        vx: (Math.random() - 0.5) * 15, vy: -22 - Math.random() * 28,
        life: 0, max: 0.45 + Math.random() * 0.85,
        size: 1.4 + intensity * 2.1, grow: 0,
      });
    }
  }
}

// ---------- Main step ----------

export function step(world, dt) {
  if (world.state !== 'running') return;
  const peaceWasActive = isPeaceTime(world);
  // Attack projectiles serialized by an older build are disarmed rather than
  // being allowed to land during the newly enforced treaty.
  if (peaceWasActive && world.projectiles.length) world.projectiles.length = 0;
  world.time += dt;
  if (peaceWasActive && !isPeaceTime(world)) {
    for (let side = 0; side < world.sides.length; side++) {
      world.events.push({
        side,
        text: 'The ten-minute peace has ended. Combat is now permitted.',
        tone: side === 0 ? 'danger' : 'good',
      });
    }
  }

  const active = world.active;
  active.length = 0;
  for (const u of world.units) {
    if (u.alive) {
      u.px = u.x; u.py = u.y;
      if (u.wallElevation !== undefined) u.pWallElevation = u.wallElevation;
      snapshotWitchFlight(u);
      active.push(u);
    }
  }

  const movingTrains = world.trains.map(train => ({
    train, distance: train.distanceTravelled, before: getTrainCarriagePoses(world, train),
  }));
  stepTrains(world, dt);
  for (const motion of movingTrains) {
    motion.after = getTrainCarriagePoses(world, motion.train);
    if (motion.train.loop && world.trains.includes(motion.train)) updatePassengers(world, motion.train, motion.after);
  }

  world.sepGrid.build(active);
  world.tgtGrid.build(active);

  // Refresh the captain's non-stacking damage bonus four times a second.
  if (!isPeaceTime(world) && Math.floor(world.time * 4) !== Math.floor((world.time - dt) * 4)) {
    for (const captain of active) {
      if (captain.type !== 'pirate_captain' || captain.state === 'flee') continue;
      world.tgtGrid.forEach(captain.x, captain.y, 140, i => {
        const mate = active[i];
        if (mate.side === captain.side && mate !== captain && mate.type !== 'villager'
          && Math.hypot(mate.x - captain.x, mate.y - captain.y) <= 140) mate.inspiredUntil = world.time + .3;
      });
    }
  }

  stepEconomy(world, dt, world.tgtGrid);
  stepBuildingFires(world, dt);

  blockingFortifications.length = 0;
  for (const building of world.buildings) {
    const blockingWall = (building.type === 'wall' || building.type === 'wall_short')
      && (building.complete || building.progress >= 0.24);
    const blockingGate = building.type === 'gate' && building.complete;
    if (blockingGate && Number.isFinite(building.gateTransitionStartedAt)
      && isGatePassable(building, world.time) !== isGatePassable(building, world.time - dt)) {
      world.navigationVersion = (world.navigationVersion || 0) + 1;
    }
    if (building.alive && (blockingWall || blockingGate)) {
      blockingFortifications.push(building);
    }
  }

  const routes = { paths: [], ai: { long: 2, local: 24 }, player: { long: 2, local: 24 } };
  for (let i = 0; i < active.length; i++) {
    const u = active[i];
    if (u.alive) {
      updateUnit(world, u, dt, routes);
      if (u.trainRide?.aboard) continue;
      stepWitchFlight(u, dt);
      if (!u.wallMount && !u.wallAscent && !u.wallTravel) {
        resolveGroundContact(world, u);
        if (world.river && u.type !== 'phantom_ship') keepOnLand(u, u.px, u.py);
      }
    }
  }

  // Separation: only movers get pushed, so standing lines stay crisp.
  for (let i = 0; i < active.length; i++) {
    const u = active[i];
    if (!u.alive || !u.moving || u.wallAscent || u.wallTravel || u.wallMount) continue;
    let touchesParkedAlly = false;
    world.sepGrid.forEach(u.x, u.y, 20, (j) => {
      const v = active[j];
      if (v === u || !v.alive || v.trainRide?.aboard || v.wallAscent || v.wallTravel || v.wallMount) return;
      const dx = u.x - v.x, dy = u.y - v.y;
      // Low broom flight still respects formations, walls and other fliers,
      // but it glides over part of a grounded unit's personal-space circle.
      const mixedFlightLayer = isBroomWitch(u) !== isBroomWitch(v);
      const minD = (u.radius + v.radius) * (mixedFlightLayer ? 0.68 : 1);
      const d2 = dx * dx + dy * dy;
      if (d2 < minD * minD) {
        if (v.side === u.side && v.state === 'idle' && !v.moving) touchesParkedAlly = true;
        // A following crew yields space at the arch. Pushing the leader back
        // toward the entrance can lock the whole column against a tower.
        const lane = u.navigationPath?.[u.navigationIndex]?.lane;
        const other = v.navigationPath?.[v.navigationIndex]?.lane;
        if (lane && other && lane.gateId === other.gateId && v.moving
          && lane.dx * other.dx + lane.dy * other.dy > 0) {
          const lead = dx * lane.dx + dy * lane.dy;
          if (lead > 0 || (lead === 0 && u.id < v.id)) return;
        }
        if (d2 > 0.0001) {
          const dd = Math.sqrt(d2);
          const push = (minD - dd) * 0.5;
          u.x += dx / dd * push;
          u.y += dy / dd * push;
        } else {
          // Exact overlaps used to pick a new random escape direction every
          // tick, which made dense moving ranks visibly jitter. A unit-id pair
          // now always separates along the same opposing vector.
          const lowId = Math.min(u.id, v.id);
          const highId = Math.max(u.id, v.id);
          const hash = ((lowId * 73856093) ^ (highId * 19349663)) >>> 0;
          const angle = hash / 0xffffffff * Math.PI * 2;
          const sign = u.id === lowId ? 1 : -1;
          u.x += Math.cos(angle) * minD * 0.25 * sign;
          u.y += Math.sin(angle) * minD * 0.25 * sign;
        }
      }
    });
    resolveGroundContact(world, u);
    clampPos(u);
    if (world.river && u.type !== 'phantom_ship') keepOnLand(u, u.px, u.py);
    if (touchesParkedAlly && (u.type === 'gun' || u.type === 'starwars_pulse_cannon')
      && u.state === 'move' && world.time >= (u.formationRetryAt || 0)
      && Math.hypot(u.x - u.px, u.y - u.py) < u.speed * dt * 0.2
      && Math.hypot(u.x - u.orderX, u.y - u.orderY) < 240) {
      u.formationRetryAt = world.time + 2;
      routeAroundParkedAllies(world, u);
    }
  }

  // Train strikes are environmental, including during the opening truce.
  for (const { train, distance, before, after } of movingTrains) {
    if (train.distanceTravelled > distance) {
      trainImpacts(world, before, after, unit => damage(world, unit, unit.hp, { type: train.type }));
    }
  }

  // Projectiles
  for (let i = world.projectiles.length - 1; i >= 0; i--) {
    const p = world.projectiles[i];
    p.px = p.x; p.py = p.y;
    const previousProgress = Math.min(1, p.t / p.dur);
    p.t += dt;
    const k = Math.min(1, p.t / p.dur);
    if (p.sourceElevation !== undefined) {
      if (p.hit && p.target?.alive && isBroomWitch(p.target)) {
        p.tx = p.target.x;
        p.ty = p.target.y;
        p.targetElevation = unitElevation(p.target) + WITCH_RIDER_CHEST;
      }
      p.previousProgress = previousProgress;
      p.previousElevation = p.elevation;
      p.elevation = p.sourceElevation + (p.targetElevation - p.sourceElevation) * k;
    }
    p.x = p.sx + (p.tx - p.sx) * k;
    p.y = p.sy + (p.ty - p.sy) * k;
    // English castle shots project their vertical arc in the current view.
    if (p.englishPort !== undefined) p.previousProgress = previousProgress;
    else p.y -= Math.sin(Math.PI * k) * p.arc;
    if (p.t >= p.dur) {
      if (p.kind === 'tower') impactTowerShot(world, p);
      else if (p.kind === 'torch') impactTorch(world, p);
      else if (['arcane', 'spectral', 'nightmare', 'cotton_candy', 'plasma', 'ion', 'balefire', 'broadside'].includes(p.kind)) {
        impactSpecialBolt(world, p);
      }
      else explodeShell(world, p);
      world.projectiles.splice(i, 1);
    }
  }

  for (let index = world.destructions.length - 1; index >= 0; index--) {
    const destruction = world.destructions[index];
    destruction.age += dt;
    if (destruction.age >= destruction.duration) world.destructions.splice(index, 1);
  }

  // Particles
  for (let i = world.particles.length - 1; i >= 0; i--) {
    const p = world.particles[i];
    p.life += dt;
    if (p.life >= p.max) { world.particles.splice(i, 1); continue; }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (p.kind === 'smoke') p.size += p.grow * dt;
  }

  // Order flags
  for (let i = world.flags.length - 1; i >= 0; i--) {
    world.flags[i].life -= dt;
    if (world.flags[i].life <= 0) world.flags.splice(i, 1);
  }

  // A settlement survives as long as its Town Center does. This keeps the
  // objective legible even with hundreds of units and many outlying farms.
  world.checkT -= dt;
  if (world.checkT <= 0) {
    world.checkT = 0.5;
    const winner = teamVictory(world);
    if (winner !== null) {
      world.state = 'ended';
      world.winner = winner;
    }
  }
}
