// Economy, construction, gathering and production queues. The battle simulator
// owns movement/combat; this module owns settlement state and resource rules.

import {
  WORLD, NATIONS, UNIT_TYPES, BUILDING_TYPES, PRINTABLE_MODELS, RESOURCE_KEYS, getTrainableUnitTypes,
  STARTING_RESOURCES, CHEESE_BATCH, GATHER_RATES, MAX_POPULATION, canNationBuildBuilding,
  defaultStartPositionForSide,
} from './config.js';
import { castleCourtRadius } from './gfx/buildings.js';
import { wallEnclosure } from './wall-enclosure.js';
import { clearWallFoundations } from './wall-clearing.js';
import { getResourceVisualProfile } from './resource-visuals.js';
import { countryParkVariant } from './countries.js';
import { productionFront, rallyRecruit } from './production-rally.js';
import { applyMoveOrder, homeGuardRallyPoint, usesExteriorMuster } from './formations.js';
import {
  assignInfantryToWall, dismountWallUnits, fortificationAxis, fortificationFrame,
  fitWallGap, fortificationsOverlap, fortificationsShareEndpoint, isWallSegmentType,
  isFortificationType, normalizeFortificationOrientation,
  nearestFriendlyFortificationEndpoint,
  pointInsideFortification,
  resolveWallStairAttachment, snapFortificationPlacement,
} from './fortifications.js';
import {
  distanceToPlacement, distanceToStructure, nearestPointOutsideStructure, structureBlocksGround, structureObstacleFrame,
  structureCorners, structuresOverlap,
} from './obstacles.js';
import { resolveWorkerAction } from './worker-animation.js';
import { sfx } from './audio.js';
import { riverReserve } from './river.js';
import { assignVillagerPath, clearVillagerPath, findUnitPath, pointBlocksVillager } from './navigation.js';
import { isPeaceTime } from './truce.js';
import { areHostileSides, sideFrontDirection } from './teams.js';
import { isBroomWitch, isWitchGrounded } from './witch-flight.js';
import {
  addVillageRailway, STATION_CONSTRUCTOR_TYPE, STATION_TYPE, TRACK_TYPE, completeGeneratedStations, validateTrackPlacement,
} from './railways.js';

import { nearVillageRail } from './railway-geometry.js';

let nextEntityId = 100000;

export const MILL_FIELD_OFFSETS = Object.freeze([
  Object.freeze({ x: 0, y: -122 }),
  Object.freeze({ x: 126, y: -82 }),
  Object.freeze({ x: 132, y: 48 }),
  Object.freeze({ x: 76, y: 146 }),
  Object.freeze({ x: -76, y: 146 }),
  Object.freeze({ x: -132, y: 48 }),
  Object.freeze({ x: -126, y: -82 }),
  Object.freeze({ x: 0, y: 122 }),
]);
const MILL_FIELD_PICK_RADIUS = 340;
export const AUTO_BUILD_SEARCH_RADIUS = 420;
export const VILLAGER_CARRY_CAPACITY = 10;
const MIN_FULL_REPAIR_SECONDS = 18;
const REPAIR_BUILD_TIME_MULTIPLIER = 1.5;
const INCOME_SAMPLE_SECONDS = 0.75;
// Ten-unit hand-ins are much farther apart than HUD samples. Smoothing keeps
// the live rate legible between ordinary mine-to-drop-off round trips.
const INCOME_SMOOTHING_SECONDS = 18;
const FULL_TURN = Math.PI * 2;
export const MARKET_TRADE_INPUT = 100;
export const MARKET_TRADE_OUTPUT = 70;
export const UNLIMITED_RESOURCE_STOCKPILE = 999_999;

export function normalizeBuildingRotation(rotation = 0) {
  if (!Number.isFinite(rotation)) return 0;
  const normalized = rotation % FULL_TURN;
  return normalized < 0 ? normalized + FULL_TURN : normalized;
}

const RESOURCE_DROPOFF_TYPES = Object.freeze({
  food: Object.freeze(['mill']),
  wood: Object.freeze(['lumber_camp']),
  gold: Object.freeze(['mine']),
  stone: Object.freeze(['mine']),
});

const FIELD_WORK_POSITIONS = Object.freeze([
  [-0.34, 0.05], [-0.10, 0.06], [0.14, 0.08], [0.36, 0.10],
  [-0.36, 0.18], [-0.12, 0.17], [0.12, 0.19], [0.35, 0.20],
  [-0.30, 0.30], [-0.08, 0.28], [0.16, 0.31], [0.34, 0.27],
]);
const WORK_APPROACH_SLOT_COUNT = 12;

export function reserveEntityIds(maxId) {
  if (Number.isFinite(maxId)) nextEntityId = Math.max(nextEntityId, Math.floor(maxId) + 1);
}

function freshResources() {
  return Object.fromEntries(RESOURCE_KEYS.map(key => [key, STARTING_RESOURCES[key] || 0]));
}

function freshRates() {
  return Object.fromEntries(RESOURCE_KEYS.map(key => [key, 0]));
}

function normalizeEconomyLedgers(side) {
  side.resources ||= {};
  side.incomeSample ||= {};
  side.incomePerHour ||= {};
  for (const resourceType of RESOURCE_KEYS) {
    if (!Number.isFinite(side.resources[resourceType])) side.resources[resourceType] = 0;
    if (!Number.isFinite(side.incomeSample[resourceType])) side.incomeSample[resourceType] = 0;
    if (!Number.isFinite(side.incomePerHour[resourceType])) side.incomePerHour[resourceType] = 0;
  }
  if (!Number.isFinite(side.incomeSampleTime) || side.incomeSampleTime < 0) {
    side.incomeSampleTime = 0;
  }
}

export function repairEconomyLedgers(world) {
  for (const side of world.sides || []) normalizeEconomyLedgers(side);
}

function creditResource(side, resourceType, amount) {
  if (!RESOURCE_KEYS.includes(resourceType) || !Number.isFinite(amount) || amount <= 0) return false;
  normalizeEconomyLedgers(side);
  side.resources[resourceType] += amount;
  side.incomeSample[resourceType] += amount;
  return true;
}

export function formatCost(cost = {}) {
  return RESOURCE_KEYS.filter(key => cost[key]).map(key => `${cost[key]} ${key}`).join(' · ');
}

export function hasResources(side, cost = {}) {
  if (side?.unlimitedResources) return true;
  return RESOURCE_KEYS.every(key => (side.resources[key] || 0) + 1e-6 >= (cost[key] || 0));
}

function spendResources(side, cost = {}) {
  if (!hasResources(side, cost)) return false;
  if (side?.unlimitedResources) return true;
  for (const key of RESOURCE_KEYS) side.resources[key] -= cost[key] || 0;
  return true;
}

function refundResources(side, cost = {}, fraction = 1) {
  for (const key of RESOURCE_KEYS) side.resources[key] += (cost[key] || 0) * fraction;
}

export function createBuilding(side, type, x, y, complete = false, options = {}) {
  const def = BUILDING_TYPES[type];
  if (!def) throw new Error(`Unknown building type: ${type}`);
  const building = {
    id: nextEntityId++, entityKind: 'building', side,
    team: Number.isInteger(options.team) ? options.team : null,
    nation: typeof options.nation === 'string' ? options.nation : null,
    type,
    x, y, radius: def.radius, w: def.w, h: def.h,
    hp: complete ? def.hp : Math.max(1, def.hp * 0.08), maxHp: def.hp,
    alive: true, selected: false, complete,
    peacefulCivic: Boolean(def.peacefulCivic),
    progress: complete ? 1 : 0.02,
    repairing: false, repairProgress: 0, repairStartHp: null,
    fireT: 0, aimAngle: 0,
    queue: [], printQueue: [], printSequence: 0,
    rallyX: NaN, rallyY: NaN, rallyTargetId: null,
    reload: type === 'castle' && options.nation === 'england' ? 0 : Math.random() * (def.reload || 0),
    resourceType: def.resource || null,
    amount: def.amount || 0,
    visualVariant: Number.isInteger(options.visualVariant) ? options.visualVariant : null,
  };
  if (type === 'dairy_barn') building.cheeseElapsed = 0;
  if (!def.fortification && !def.wallAttachment) {
    building.rotation = normalizeBuildingRotation(options.rotation);
  }
  if (def.fortification) {
    building.orientation = normalizeFortificationOrientation(options.orientation);
    if (isWallSegmentType(type) && Number.isFinite(options.w) && options.w > 0 && options.w < def.w) {
      building.w = options.w;
      building.radius = Math.ceil(Math.hypot(building.w, building.h) / 2);
    }
    if (type === 'gate') building.gateOpen = options.gateOpen !== false;
  }
  if (def.wallAttachment) {
    building.orientation = normalizeFortificationOrientation(options.orientation);
    building.wallId = Number.isFinite(options.wallId) ? options.wallId : null;
    building.stairSide = options.stairSide === -1 ? -1 : 1;
    building.parallelStair = !!options.parallelStair;
    building.stairAlong = Number.isFinite(options.stairAlong) ? options.stairAlong : 0;
  }
  if (type === 'farm') {
    building.millId = Number.isFinite(options.millId) ? options.millId : null;
    building.fieldSlot = Number.isInteger(options.fieldSlot) ? options.fieldSlot : null;
  }
  return building;
}

function createResource(type, x, y, amount, radius = 38, visualVariant = null) {
  return {
    id: nextEntityId++, entityKind: 'resource', type, resourceType: type,
    x, y, amount, maxAmount: amount, radius, alive: true,
    seed: Math.random() * 10000,
    visualVariant,
  };
}

function addResourceCluster(world, type, x, y, amount, radius, visualVariant = null) {
  const node = createResource(type, x, y, amount, radius, visualVariant);
  world.resources.push(node);
  return node;
}

function seedMapResources(world) {
  for (let sideIndex = 0; sideIndex < world.sides.length; sideIndex++) {
    const start = world.sides[sideIndex].startPosition
      || defaultStartPositionForSide(world.sides, sideIndex);
    const dir = sideFrontDirection(world, sideIndex);
    addResourceCluster(
      world, 'food', start.x + dir * 245, start.y - 205, 5600, 48, 'berry_garden',
    );
    addResourceCluster(
      world, 'food', start.x + dir * 175, start.y + 245, 4200, 42, 'apple_orchard',
    );
    const firstWood = ['oak_copse', 'birch_grove', 'pine_stand'][sideIndex % 3];
    const secondWood = ['birch_grove', 'pine_stand', 'oak_copse'][sideIndex % 3];
    addResourceCluster(
      world, 'wood', start.x + dir * 385, start.y - 20, 17000, 78, firstWood,
    );
    addResourceCluster(
      world, 'wood', start.x + dir * 215, start.y + 385, 12000, 62, secondWood,
    );
    addResourceCluster(world, 'gold', start.x + dir * 320, start.y + 195, 9000, 50);
    addResourceCluster(world, 'stone', start.x + dir * 500, start.y - 300, 9000, 52);
  }

  // Rich central belts pull both teams into the middle, while the extra woods
  // keep four economies from exhausting their opening lumber too quickly.
  const cy = WORLD.h / 2;
  if (world.river) {
    for (const dir of [-1, 1]) {
      const bank = WORLD.w / 2 + dir * 630;
      addResourceCluster(world, 'wood', bank, cy - dir * 920, 30000, 104, 'oak_copse');
      addResourceCluster(world, 'wood', bank, cy + dir * 860, 28000, 98, 'pine_stand');
      addResourceCluster(world, 'wood', bank + dir * 640, cy - dir * 390, 22000, 84, 'birch_grove');
      addResourceCluster(world, 'gold', bank - dir * 156, cy - dir * 360, 20000, 67);
      addResourceCluster(world, 'stone', bank + dir * 68, cy + dir * 380, 20000, 67);
      addResourceCluster(world, 'food', bank - dir * 155, cy + dir * 610, 11000, 58, 'apple_orchard');
    }
    return;
  }
  addResourceCluster(world, 'wood', WORLD.w / 2, cy - 730, 30000, 104, 'oak_copse');
  addResourceCluster(world, 'wood', WORLD.w / 2, cy - 355, 28000, 98, 'birch_grove');
  addResourceCluster(world, 'wood', WORLD.w / 2, cy + 355, 28000, 98, 'pine_stand');
  addResourceCluster(world, 'wood', WORLD.w / 2, cy + 730, 30000, 104, 'oak_copse');
  addResourceCluster(world, 'wood', WORLD.w * 0.34, cy, 22000, 84, 'birch_grove');
  addResourceCluster(world, 'wood', WORLD.w * 0.66, cy, 22000, 84, 'pine_stand');
  addResourceCluster(world, 'gold', WORLD.w / 2 - 145, cy - 120, 20000, 67);
  addResourceCluster(world, 'gold', WORLD.w / 2 + 145, cy + 120, 20000, 67);
  addResourceCluster(world, 'stone', WORLD.w / 2 + 170, cy - 130, 20000, 67);
  addResourceCluster(world, 'stone', WORLD.w / 2 - 170, cy + 130, 20000, 67);
  addResourceCluster(world, 'food', WORLD.w / 2, cy - 245, 11000, 58, 'berry_garden');
  addResourceCluster(world, 'food', WORLD.w / 2, cy + 245, 11000, 58, 'apple_orchard');
}

function clearsCastleCourt(court, x, y, node) {
  // The outermost trunk is up to 0.86 radii from the node. Allow for
  // half the widest crown at its largest per-tree scale as well.
  const crown = getResourceVisualProfile(node)?.treeWidth || 0;
  const reach = node.radius * Math.max(1.12, 0.86 + crown * 0.58);
  return Math.hypot(x - court.x, y - court.y) >= court.radius + reach;
}

// Authored landmark villages can occupy the same coordinates as a seeded
// orchard or quarry. Move only obstructed deposits to the nearest clear ring.
export function clearSettlementDeposits(world, { castleConflictsOnly = false } = {}) {
  const buildings = world.buildings.filter(b => b.alive);
  const courts = buildings.filter(b => b.type === 'castle').map(b => ({
    x: b.x, y: b.y, radius: castleCourtRadius(b, world.sides),
  })).filter(court => court.radius > 0);
  if (castleConflictsOnly && !courts.length) return;
  // Keep the mill's field entrances clear when natural deposits are seeded.
  const plots = buildings.filter(b => ['starwars', 'pirates'].includes(b.nation) && b.type === 'mill')
    .flatMap(mill => getMillFieldSlots(mill).map(p => ({ ...p, type: 'farm', nation: mill.nation })))
    .filter(plot => buildings.every(b => !structuresOverlap(plot, b, 14)));
  for (const node of world.resources) {
    if (!node.alive || node.amount <= 0) continue;
    const clearsCourts = (x, y) => courts.every(court => clearsCastleCourt(court, x, y, node));
    if (castleConflictsOnly && clearsCourts(node.x, node.y)) continue;
    const open = (x, y) => x >= node.radius && y >= node.radius
      && x <= WORLD.w - node.radius && y <= WORLD.h - node.radius
      && (!world.river || !riverReserve(x, y, node.radius * 1.5))
      && !nearVillageRail(world, x, y, node.radius * 1.4 + 36)
      && clearsCourts(x, y)
      && buildings.every(b => distanceToStructure(b, x, y) >= node.radius
        + (b.nation === 'starwars' ? 48 : 16))
      && plots.every(plot => distanceToStructure(plot, x, y) >= node.radius + 16)
      && world.resources.every(other => node === other || !other.alive || other.amount <= 0
        || Math.hypot(x - other.x, y - other.y) >= node.radius + other.radius + 12);
    if (open(node.x, node.y)) continue;
    for (let radius = 32; radius < Math.hypot(WORLD.w, WORLD.h); radius += 32) {
      let found = false;
      for (let i = 0; i < 24; i++) {
        const angle = i * Math.PI / 12;
        const x = node.x + Math.cos(angle) * radius;
        const y = node.y + Math.sin(angle) * radius;
        if (!open(x, y)) continue;
        node.x = x;
        node.y = y;
        found = true;
        break;
      }
      if (found) break;
    }
  }
}

export function initializeEconomy(world) {
  world.trains = [];
  world.buildings = [];
  world.resources = [];
  world.events = [];

  seedMapResources(world);
  for (let sideIndex = 0; sideIndex < world.sides.length; sideIndex++) {
    const side = world.sides[sideIndex];
    side.resources = freshResources();
    side.unlimitedResources = Boolean(world.startMode === 'unlimited' && sideIndex === 0);
    if (side.unlimitedResources) {
      for (const resourceType of RESOURCE_KEYS) side.resources[resourceType] = UNLIMITED_RESOURCE_STOCKPILE;
    }
    side.incomePerHour = freshRates();
    side.incomeSample = freshRates();
    side.incomeSampleTime = 0;
    side.population = 0;
    side.queuedPopulation = 0;
    side.popCap = BUILDING_TYPES.town_center.popCap;
    side.maxPopulation = MAX_POPULATION;
    side.unitsCreated = 0;
    side.buildingsLost = 0;
    const start = side.startPosition || defaultStartPositionForSide(world.sides, sideIndex);
    const tc = createBuilding(sideIndex, 'town_center', start.x, start.y, true, {
      team: side.team,
      nation: side.nation,
    });
    world.buildings.push(tc);
    side.townCenterId = tc.id;

    if (side.nation === 'hogwarts') {
      const landmarks = [
        ['house', -280, 280],
        ['mill', -410, 40],
        ['lumber_camp', 245, 65],
        ['mine', -360, -230],
        ['barracks', 255, -190],
        ['stable', 445, 75],
        ['foundry', 470, -240],
        ['tower', -510, 260],
        ['school', 15, 300],
        ['castle', 340, 330],
        ['pool', -160, 585],
        ['beach', -285, 745],
        ['park', 165, 650],
        ['playground', 460, 670],
      ];
      for (const [type, dx, dy] of landmarks) {
        const landmark = createBuilding(sideIndex, type, start.x + dx, start.y + dy, true, {
          team: side.team,
          nation: side.nation,
          visualVariant: type === 'park' ? countryParkVariant(world.worldCountry) : null,
        });
        world.buildings.push(landmark);
        if (BUILDING_TYPES[type].popCap) {
          side.popCap = Math.min(side.maxPopulation, side.popCap + BUILDING_TYPES[type].popCap);
        }
      }
    }
    if (side.nation === 'starwars' || side.nation === 'pirates') {
      // A crescent of workshops leaves the west road open to the river.
      const landmarks = side.nation === 'pirates' ? [
        ['castle', 130, -560], ['tower', -620, -240], ['mill', 560, -260],
        ['house', -300, -285], ['lumber_camp', -385, 50], ['mine', 350, -40],
        ['barracks', -305, 355], ['stable', 45, 425], ['foundry', 415, 340],
        ['marketplace', 710, 175], ['dairy_barn', 700, 505],
      ] : [
        ['house', -300, -190],
        ['mill', 405, -280],
        ['lumber_camp', -415, 45],
        ['mine', 395, 35],
        ['barracks', -315, 335],
        ['stable', 105, 390],
        ['foundry', 540, 300],
        ['tower', -610, -110],
        ['castle', -25, -605],
      ];
      for (const [type, dx, dy] of landmarks) {
        const landmark = createBuilding(sideIndex, type, start.x + dx, start.y + dy, true, {
          team: side.team,
          nation: side.nation,
        });
        world.buildings.push(landmark);
        if (BUILDING_TYPES[type].popCap) {
          side.popCap = Math.min(side.maxPopulation, side.popCap + BUILDING_TYPES[type].popCap);
        }
      }
    }

    if (side.unlimitedResources) {
      spawnOpeningWorkers(world, sideIndex, tc, 10);
    } else {
      // This is intentionally free: the first frame contains only the Town
      // Center, then its first resident emerges. The player can never be stuck.
      const firstWorker = getTrainableUnitTypes(side.nation, 'town_center')
        .find(unitType => UNIT_TYPES[unitType]?.worker) || 'villager';
      queueUnit(world, tc, firstWorker, 1, { free: true, trainTime: 4 });
    }
  }
  for (const town of world.buildings.filter(b => b.type === 'town_center' && b.nation === 'hogwarts')) {
    addVillageRailway(world, town, createBuilding);
  }
  clearSettlementDeposits(world);
}

export function buildingsOf(world, side, type = null, completedOnly = false) {
  return world.buildings.filter(b => b.alive && b.side === side
    && (!type || b.type === type) && (!completedOnly || b.complete));
}

export function unitsOf(world, side, type = null) {
  return world.units.filter(u => u.alive && u.side === side && (!type || u.type === type));
}

export function getTownCenter(world, side) {
  return world.buildings.find(b => b.id === world.sides[side].townCenterId && b.alive) || null;
}

export function getMillFieldSlots(mill) {
  if (!mill) return [];
  // Keep the eight attached plots beyond the enlarged Star Wars mill.
  const radius = structureObstacleFrame(mill)?.radius || 0;
  const plotScale = radius ? 1 + radius / 200 : 1;
  return MILL_FIELD_OFFSETS.map((offset, fieldSlot) => ({
    x: mill.x + offset.x * plotScale,
    y: mill.y + offset.y * plotScale,
    millId: mill.id,
    fieldSlot,
  }));
}

function completedMillForField(world, field) {
  if (!Number.isFinite(field?.millId)) return null;
  return world.buildings.find(building => building.id === field.millId
    && building.alive && building.complete && building.side === field.side
    && building.type === 'mill') || null;
}

export function isOperationalField(world, field) {
  return Boolean(field?.alive && field.complete && field.type === 'farm'
    && completedMillForField(world, field));
}

export function getFieldWorkPoint(field, workerId) {
  const index = Math.abs(Number(workerId) || 0) % FIELD_WORK_POSITIONS.length;
  const [nx, ny] = FIELD_WORK_POSITIONS[index];
  const angle = (field?.fieldSlot || 0) % 2 ? 0.12 : -0.18;
  const lx = nx * (field?.w || BUILDING_TYPES.farm.w);
  const ly = ny * (field?.h || BUILDING_TYPES.farm.h);
  return {
    x: field.x + lx * Math.cos(angle) - ly * Math.sin(angle),
    y: field.y + lx * Math.sin(angle) + ly * Math.cos(angle),
  };
}

export function getFieldAttachmentStatus(world, side) {
  const mills = world.buildings.filter(building => building.alive && building.complete
    && building.side === side && building.type === 'mill');
  if (!mills.length) return { ok: false, message: 'Build and complete a Mill first.' };
  const occupied = new Set(world.buildings.filter(building => building.alive
    && building.side === side && building.type === 'farm' && Number.isFinite(building.millId)
    && Number.isInteger(building.fieldSlot))
    .map(building => `${building.millId}:${building.fieldSlot}`));
  const openSlots = mills.flatMap(mill => getMillFieldSlots(mill)
    .filter(slot => !occupied.has(`${slot.millId}:${slot.fieldSlot}`)));
  return openSlots.length
    ? { ok: true, message: `${openSlots.length} field plot${openSlots.length === 1 ? '' : 's'} available.`, openSlots }
    : { ok: false, message: 'Every Mill is full. Build another Mill for more fields.' };
}

/**
 * Upgrade pre-link campaign saves to the mill-owned field model. Existing
 * valid links are preserved; legacy fields are moved to the nearest free plot
 * so resumed campaigns obey the same geometry as newly placed fields.
 */
export function repairFieldAttachments(world) {
  const mills = new Map(world.buildings.filter(building => building.alive && building.complete
    && building.type === 'mill').map(building => [building.id, building]));
  const occupied = new Set();
  const pending = [];
  const fields = world.buildings.filter(building => building.alive && building.type === 'farm')
    .sort((a, b) => a.id - b.id);

  for (const field of fields) {
    const mill = mills.get(field.millId);
    const slotValid = Number.isInteger(field.fieldSlot)
      && field.fieldSlot >= 0 && field.fieldSlot < MILL_FIELD_OFFSETS.length;
    const key = `${field.millId}:${field.fieldSlot}`;
    if (mill?.side === field.side && slotValid && !occupied.has(key)) occupied.add(key);
    else pending.push(field);
  }

  let repaired = 0;
  for (const field of pending) {
    const candidates = [...mills.values()].filter(mill => mill.side === field.side)
      .flatMap(mill => getMillFieldSlots(mill))
      .filter(slot => !occupied.has(`${slot.millId}:${slot.fieldSlot}`))
      .sort((a, b) => Math.hypot(field.x - a.x, field.y - a.y)
        - Math.hypot(field.x - b.x, field.y - b.y));
    const slot = candidates[0];
    if (!slot) {
      field.millId = null;
      field.fieldSlot = null;
      continue;
    }
    field.x = slot.x;
    field.y = slot.y;
    field.millId = slot.millId;
    field.fieldSlot = slot.fieldSlot;
    occupied.add(`${slot.millId}:${slot.fieldSlot}`);
    repaired++;
  }
  return repaired;
}

function resolveFieldAttachment(world, side, x, y) {
  const status = getFieldAttachmentStatus(world, side);
  if (!status.ok) return { error: status.message, x, y, millId: null, fieldSlot: null };
  const nearbyMills = world.buildings.filter(building => building.alive && building.complete
    && building.side === side && building.type === 'mill'
    && Math.hypot(x - building.x, y - building.y) <= MILL_FIELD_PICK_RADIUS);
  if (!nearbyMills.length) {
    return { error: 'Place the field beside a completed Mill.', x, y, millId: null, fieldSlot: null };
  }
  const nearbyIds = new Set(nearbyMills.map(mill => mill.id));
  const slot = status.openSlots.filter(candidate => nearbyIds.has(candidate.millId))
    .sort((a, b) => Math.hypot(x - a.x, y - a.y) - Math.hypot(x - b.x, y - b.y))[0];
  if (!slot) {
    return { error: 'This Mill is full. Build another Mill for more fields.', x, y, millId: null, fieldSlot: null };
  }
  return slot;
}

export function validatePlacement(world, side, type, x, y, options = {}, fittedWall = null) {
  const def = BUILDING_TYPES[type];
  if (!def || type === 'town_center') return { ok: false, message: 'That building cannot be placed.' };
  if (!canNationBuildBuilding(world.sides[side]?.nation, type)) {
    const nationName = NATIONS[world.sides[side]?.nation]?.name || 'this nation';
    return { ok: false, message: `${def.label} is not available to ${nationName}.` };
  }
  if (type === TRACK_TYPE) {
    const snappedTrack = validateTrackPlacement(world, side, x, y, options);
    return snappedTrack.ok ? { ...snappedTrack, message: '' } : snappedTrack;
  }
  const fortification = isFortificationType(type);
  const wallAttachment = Boolean(def.wallAttachment);
  const fieldAttachment = type === 'farm' ? resolveFieldAttachment(world, side, x, y) : null;
  const stairAttachment = wallAttachment ? resolveWallStairAttachment(world, side, x, y) : null;
  const hostWall = type === 'gate' && options.snap !== false
    ? world.buildings.find(b => b.alive && b.complete && b.side === side && b.type === 'wall'
      && (b.w ?? BUILDING_TYPES.wall.w) >= BUILDING_TYPES.wall.w - 0.001 && pointInsideFortification(b, x, y))
    : null;
  const fittedGate = hostWall && {
    x: hostWall.x, y: hostWall.y, orientation: hostWall.orientation,
    snappedToId: hostWall.id, w: hostWall.w,
  };
  const gap = fittedWall || (isWallSegmentType(type) && options.snap !== false && options.fitGap !== false
    ? fitWallGap(world, side, type, x, y) : null);
  const snapped = gap || fittedGate || fieldAttachment || stairAttachment || (fortification && options.snap !== false
    ? snapFortificationPlacement(world, side, type, x, y, options.orientation)
    : { x, y, orientation: fortification ? normalizeFortificationOrientation(options.orientation) : null,
      snappedToId: null });
  const candidate = {
    type, x: snapped.x, y: snapped.y, orientation: snapped.orientation, w: snapped.w,
    rotation: fortification || wallAttachment ? null : normalizeBuildingRotation(options.rotation),
    nation: world.sides[side]?.nation || null,
    wallId: snapped.wallId ?? null,
  };
  const placement = {
    x: candidate.x,
    y: candidate.y,
    orientation: candidate.orientation,
    rotation: candidate.rotation,
    snappedToId: snapped.snappedToId,
    fittedWallId: hostWall?.id ?? null,
    w: candidate.w ?? def.w,
    millId: snapped.millId ?? null,
    fieldSlot: snapped.fieldSlot ?? null,
    wallId: snapped.wallId ?? null,
    parallelStair: !!snapped.parallelStair,
    stairSide: snapped.stairSide ?? null,
    stairAlong: snapped.stairAlong ?? null,
  };
  const reject = (message, blocker) => ({ ok: false, message, ...placement, blocker });
  const frame = structureObstacleFrame(candidate);
  const reach = frame ? frame.radius || Math.hypot(frame.halfLength, frame.halfThickness) : 0;
  if (world.river && frame) {
    const yard = type === STATION_TYPE || type === STATION_CONSTRUCTOR_TYPE
      ? Math.max(...structureCorners(candidate).map(p => Math.hypot(p.x - frame.x, p.y - frame.y))) : 0;
    if (riverReserve(frame.x, frame.y, Math.max(reach, yard, castleCourtRadius(candidate, world.sides)))) {
      return reject('Keep the river and bridge approaches clear.');
    }
  }
  if (frame && nearVillageRail(world, candidate.x, candidate.y, 24 + reach)) {
    return reject('Keep the Hogwarts Express line clear.');
  }
  if (hostWall) {
    if (world.buildings.some(b => b.alive && b.type === 'wall_stairs' && b.wallId === hostWall.id)) {
      return reject('Choose a wall section without a staircase.');
    }
    if (world.units.some(u => u.alive && (u.wallMount?.wallId === hostWall.id
      || u.wallOrder?.wallId === hostWall.id
      || u.wallTravel?.points?.some(point => point.wallId === hostWall.id)))) {
      return reject('Move the defenders off this section before fitting a gate.');
    }
  }
  if (fieldAttachment?.error) return reject(fieldAttachment.error);
  if (wallAttachment && !stairAttachment) {
    return reject('Place the staircase beside a completed friendly Stone Wall.');
  }
  const outsideMap = structureCorners(candidate, 35)
    .some(point => point.x < 0 || point.y < 0 || point.x > WORLD.w || point.y > WORLD.h);
  if (outsideMap) {
    return reject('Build inside the map boundary.');
  }
  for (const b of world.buildings) {
    if (!b.alive || b === hostWall) continue;
    const existingFortification = isFortificationType(b.type);
    if (wallAttachment && b.id === candidate.wallId) continue;
    if (wallAttachment && (existingFortification || BUILDING_TYPES[b.type]?.wallAttachment)) {
      if (fortificationsOverlap(candidate, b, 1)) {
        return reject('The staircase needs a clear wall-side approach.');
      }
      continue;
    }
    if (fortification && existingFortification) {
      if (fortificationsOverlap(candidate, b, 1)
        && !(b.side === side && fortificationsShareEndpoint(candidate, b))) {
        return reject('That wall section overlaps another fortification.', b);
      }
      continue;
    }
    // An attached stair needs a soldier-width approach at its foot.
    if (structuresOverlap(candidate, b, wallAttachment ? UNIT_TYPES.musk.radius * 2 : 14)) {
      return reject('Too close to another building.', b);
    }
  }
  const courtRadius = castleCourtRadius(candidate, world.sides);
  const court = { x: candidate.x, y: candidate.y, radius: courtRadius };
  for (const r of world.resources) {
    if (!r.alive || r.amount <= 0) continue;
    if (isWallSegmentType(type) && getResourceVisualProfile(r)?.treeCount) continue;
    if (distanceToPlacement(candidate, r.x, r.y) < r.radius + 10
      || (courtRadius && !clearsCastleCourt(court, r.x, r.y, r))) {
      return reject('Resource deposits must remain accessible.', r);
    }
  }
  const nearestOwn = world.buildings.reduce((best, b) => {
    if (!b.alive || b.side !== side) return best;
    return Math.min(best, Math.hypot(candidate.x - b.x, candidate.y - b.y));
  }, Infinity);
  if (nearestOwn > 900) return reject('Build within your settlement frontier.');
  return { ok: true, message: gap ? 'Fits between the two wall ends.' : '', ...placement };
}

// Older blueprints could unfold against an existing castle. Move the castle
// as one entity so player-built rail networks and trains keep all their links.
export function repairStationCastleSpacing(world) {
  const stations = world.buildings.filter(b => b.alive
    && (b.type === STATION_TYPE || b.type === STATION_CONSTRUCTOR_TYPE));
  for (const castle of world.buildings.filter(b => b.alive && b.type === 'castle')) {
    const station = stations.find(s => structuresOverlap(castle, s, 14));
    if (!station) continue;
    const otherBuildings = world.buildings.filter(b => b !== castle);
    const placementWorld = { ...world, buildings: otherBuildings };
    const away = Math.atan2(castle.y - station.y, castle.x - station.x);
    let moved = false;
    for (let radius = 24; radius <= 900 && !moved; radius += 24) {
      for (let i = 0; i < 32; i++) {
        const angle = away + i * Math.PI / 16;
        const x = castle.x + radius * Math.cos(angle);
        const y = castle.y + radius * Math.sin(angle);
        if (!validatePlacement(placementWorld, castle.side, 'castle', x, y, castle).ok) continue;
        const site = { ...castle, x, y };
        if (world.units.some(u => u.alive && distanceToStructure(site, u.x, u.y) < u.radius + 2)) continue;
        castle.x = x;
        castle.y = y;
        world.navigationVersion = (world.navigationVersion || 0) + 1;
        moved = true;
        break;
      }
    }
  }
}

function affordableCount(side, cost) {
  if (side?.unlimitedResources) return Infinity;
  let count = Infinity;
  for (const resourceType of RESOURCE_KEYS) {
    const price = cost[resourceType] || 0;
    if (price > 0) count = Math.min(count, Math.floor((side.resources[resourceType] || 0) / price));
  }
  return Number.isFinite(count) ? Math.max(0, count) : 0;
}

function openingWorkerPositions(townCenter, count) {
  const rim = (structureObstacleFrame(townCenter)?.radius || 0) + 18;
  const radiusX = Math.max(170, townCenter.w * 0.78, rim);
  const radiusY = Math.max(118, townCenter.h * 0.62, rim);
  const positions = [];
  for (let index = 0; index < count; index++) {
    const angle = -Math.PI * 0.82 + index * Math.PI * 1.64 / Math.max(1, count - 1);
    positions.push({
      x: Math.max(40, Math.min(WORLD.w - 40, townCenter.x + Math.cos(angle) * radiusX)),
      y: Math.max(40, Math.min(WORLD.h - 40, townCenter.y + Math.sin(angle) * radiusY)),
    });
  }
  return positions;
}

function spawnOpeningWorkers(world, sideIndex, townCenter, count) {
  const side = world.sides[sideIndex];
  const workerType = getTrainableUnitTypes(side.nation, 'town_center')
    .find(unitType => UNIT_TYPES[unitType]?.worker) || 'villager';
  for (const point of openingWorkerPositions(townCenter, count)) {
    const unit = world.spawnUnit(sideIndex, workerType, point.x, point.y);
    unit.facing = sideFrontDirection(world, sideIndex);
    unit.visualFacing = unit.facing;
  }
}

function wallPath(points, startX, startY, endX, endY) {
  const path = [{ x: startX, y: startY }];
  for (const point of points || []) {
    if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) continue;
    const previous = path.at(-1);
    if (Math.hypot(point.x - previous.x, point.y - previous.y) >= 2) path.push({ x: point.x, y: point.y });
  }
  const last = path.at(-1);
  if (Math.hypot(endX - last.x, endY - last.y) >= 2) path.push({ x: endX, y: endY });
  return path;
}

function wallPathMetrics(path) {
  const lengths = [0];
  for (let index = 1; index < path.length; index++) {
    lengths.push(lengths.at(-1) + Math.hypot(
      path[index].x - path[index - 1].x,
      path[index].y - path[index - 1].y,
    ));
  }
  return { lengths, total: lengths.at(-1) };
}

function pointAlongWallPath(path, metrics, distance, index) {
  if (path.length === 1 || metrics.total < 0.001) return { ...path[0] };
  const target = Math.max(0, Math.min(metrics.total, distance));
  const segmentStart = metrics.lengths[index - 1];
  const segmentLength = Math.max(0.001, metrics.lengths[index] - segmentStart);
  const mix = (target - segmentStart) / segmentLength;
  return {
    x: path[index - 1].x + (path[index].x - path[index - 1].x) * mix,
    y: path[index - 1].y + (path[index].y - path[index - 1].y) * mix,
  };
}

function shortestAngleDifference(from, to) {
  let difference = (to - from) % (Math.PI * 2);
  if (difference <= -Math.PI) difference += Math.PI * 2;
  if (difference > Math.PI) difference -= Math.PI * 2;
  return difference;
}

function initialWallPathAngle(path, fallbackOrientation) {
  for (let index = 1; index < path.length; index++) {
    const dx = path[index].x - path[0].x;
    const dy = path[index].y - path[0].y;
    if (Math.hypot(dx, dy) >= 2) return Math.atan2(dy, dx);
  }
  const axis = fortificationAxis(fallbackOrientation);
  return Math.atan2(axis.y, axis.x);
}

function planEnclosure(world, side, { closed, joined = false, sections, blockers }, maxAffordable) {
  const preview = { ...world, buildings: world.buildings.slice() };
  const segments = [], pending = [];
  let obstruction = '';
  for (const section of sections) {
    const check = validatePlacement(preview, side, 'wall', section.x, section.y, {}, section);
    if (!check.ok) {
      obstruction ||= check.message;
      if (check.blocker) blockers.add(check.blocker);
    }
    section.valid = check.ok;
    if (!obstruction && segments.length < maxAffordable) segments.push(section);
    else pending.push(section);
    if (check.ok) preview.buildings.push({ ...section, side, alive: true, id: -preview.buildings.length - 1 });
  }
  const price = BUILDING_TYPES.wall.cost.stone;
  const cost = { stone: segments.length * price };
  const limitedByResources = !obstruction && pending.length > 0;
  const continuous = closed || joined;
  const summary = closed ? 'Closed wall' : joined ? 'Wall connection' : 'Stone wall';
  const detail = obstruction || (limitedByResources
    ? `${segments.length} now · ${pending.length} ${continuous ? 'queued for stone' : 'need more stone'}`
    : 'Release to build');
  return {
    ok: segments.length > 0 && (!continuous || !obstruction), type: 'wall', curved: true, closed, joined,
    orientation: sections[0].orientation, segments, pending, requestedCount: sections.length, cost,
    limitedByResources, limitedByObstacle: !!obstruction, blockers: [...blockers],
    message: `${summary} · ${sections.length} sections · ${sections.length * price} stone · ${detail}`,
  };
}

function planCurvedWallRun(world, sideIndex, startX, startY,
  orientation, path, metrics, maxAffordable, connection) {
  const def = BUILDING_TYPES.wall;
  const requestedCount = Math.max(1, Math.floor(metrics.total / def.w) + 1);
  const limit = Math.min(requestedCount, maxAffordable);
  const firstAngle = initialWallPathAngle(path, orientation);
  const firstAxis = { x: Math.cos(firstAngle), y: Math.sin(firstAngle) };
  const offsetX = connection ? connection.x - startX : 0;
  const offsetY = connection ? connection.y - startY : 0;
  let endpoint = connection
    ? { x: connection.x, y: connection.y }
    : { x: startX - firstAxis.x * def.w * 0.5, y: startY - firstAxis.y * def.w * 0.5 };
  let previousAngle = firstAngle;
  const maxTurn = Math.PI / 8;
  const previewWorld = { ...world, buildings: world.buildings.slice() };
  const segments = [];
  let blockedMessage = '', blocker;

  let pathIndex = 1;
  for (let index = 0; index < limit; index++) {
    const distance = Math.min(metrics.total, (index + 0.5) * def.w);
    while (pathIndex < path.length - 1 && metrics.lengths[pathIndex] < distance) pathIndex++;
    const target = pointAlongWallPath(path, metrics, distance, pathIndex);
    target.x += offsetX;
    target.y += offsetY;
    const dx = target.x - endpoint.x;
    const dy = target.y - endpoint.y;
    const desiredAngle = Math.hypot(dx, dy) > 2 ? Math.atan2(dy, dx) : previousAngle;
    const turn = Math.max(-maxTurn, Math.min(maxTurn,
      shortestAngleDifference(previousAngle, desiredAngle)));
    const angle = normalizeFortificationOrientation(previousAngle + turn);
    const axis = fortificationAxis(angle);
    const x = endpoint.x + axis.x * def.w * 0.5;
    const y = endpoint.y + axis.y * def.w * 0.5;
    const validation = validatePlacement(previewWorld, sideIndex, 'wall', x, y, {
      orientation: angle,
      snap: false,
    });
    if (!validation.ok) {
      blockedMessage = validation.message;
      blocker = validation.blocker;
      break;
    }
    const segment = {
      type: 'wall', x, y, orientation: angle, valid: true,
      connectedToId: index === 0 ? connection?.buildingId ?? null : -(index),
    };
    segments.push(segment);
    previewWorld.buildings.push({
      id: -(index + 1), entityKind: 'building', side: sideIndex,
      alive: true, complete: false, progress: 0.02, radius: def.radius,
      ...segment,
    });
    endpoint = { x: endpoint.x + axis.x * def.w, y: endpoint.y + axis.y * def.w };
    previousAngle = angle;
  }

  if (!segments.length) {
    return { ok: false, segments, requestedCount, blocker, message: blockedMessage || 'No wall section fits there.' };
  }
  const cost = { stone: segments.length * def.cost.stone };
  const limitedByResources = segments.length === maxAffordable && requestedCount > maxAffordable;
  const limitedByObstacle = segments.length < limit;
  const suffix = limitedByResources
    ? ' · run shortened to available stone'
    : limitedByObstacle ? ` · stopped: ${blockedMessage}` : '';
  const connectionMessage = connection ? ' · connected to existing wall' : '';
  return {
    ok: true,
    type: 'wall',
    orientation: segments[0].orientation,
    segments,
    requestedCount,
    cost,
    limitedByResources,
    limitedByObstacle, blocker,
    curved: segments.some((segment, index) => index > 0
      && Math.abs(shortestAngleDifference(segments[index - 1].orientation, segment.orientation)) > 0.01),
    message: `${segments.length} wall section${segments.length === 1 ? '' : 's'} · ${cost.stone} stone${connectionMessage}${suffix}`,
  };
}

export function planWallRun(
  world, sideIndex, startX, startY, endX, endY, orientation = 'horizontal', pathPoints = null,
) {
  const def = BUILDING_TYPES.wall;
  const side = world?.sides?.[sideIndex];
  if (!side) return { ok: false, segments: [], message: 'The settlement is unavailable.' };
  const maxAffordable = affordableCount(side, def.cost);
  if (maxAffordable < 1) {
    return { ok: false, segments: [], message: `Need ${formatCost(def.cost)} for a wall section.` };
  }
  const path = pathPoints && wallPath(pathPoints, startX, startY, endX, endY);
  const metrics = path && wallPathMetrics(path);
  const travel = metrics?.total ?? Math.hypot(endX - startX, endY - startY);
  if (!Number.isFinite(travel) || ![startX, startY, endX, endY].every(Number.isFinite)) {
    return { ok: false, segments: [], message: 'Choose a wall path inside the map.' };
  }
  const tap = travel < 6;
  const gap = !tap && travel <= def.w + 2 * BUILDING_TYPES.wall.h
    ? fitWallGap(world, sideIndex, 'wall', (startX + endX) / 2, (startY + endY) / 2,
      { startX, startY, endX, endY }) : null;
  if (tap || gap) {
    const placement = validatePlacement(world, sideIndex, 'wall', startX, startY, { orientation }, gap);
    if (!placement.ok) return { ...placement, segments: [], requestedCount: 1 };
    const { x, y, w, orientation: angle, snappedToId } = placement;
    return { ok: true, type: 'wall', orientation: angle, requestedCount: 1,
      segments: [{ type: 'wall', x, y, w, orientation: angle, valid: true, connectedToId: snappedToId }],
      cost: { ...def.cost }, message: placement.message || `1 wall section · ${def.cost.stone} stone` };
  }
  const connection = nearestFriendlyFortificationEndpoint(world, sideIndex, startX, startY);
  const route = path || [{ x: startX, y: startY }, { x: endX, y: endY }];
  const enclosure = wallEnclosure(world, sideIndex, route, travel, connection);
  if (enclosure) return planEnclosure(world, sideIndex, enclosure, maxAffordable);
  if (pathPoints) {
    return planCurvedWallRun(
      world, sideIndex, startX, startY, orientation, path, metrics, maxAffordable, connection,
    );
  }

  const first = validatePlacement(world, sideIndex, 'wall', startX, startY, { orientation, fitGap: false });
  if (!first.ok) return { ...first, segments: [], requestedCount: 0 };
  const axis = fortificationAxis(first.orientation);
  const projection = (endX - first.x) * axis.x + (endY - first.y) * axis.y;
  const direction = projection < 0 ? -1 : 1;
  const requestedCount = Math.max(1, Math.floor(Math.abs(projection) / def.w) + 1);
  const limit = Math.min(requestedCount, maxAffordable);
  const previewWorld = { ...world, buildings: world.buildings.slice() };
  const segments = [];
  let blockedMessage = '', blocker;

  for (let index = 0; index < limit; index++) {
    const x = first.x + axis.x * def.w * index * direction;
    const y = first.y + axis.y * def.w * index * direction;
    const validation = validatePlacement(previewWorld, sideIndex, 'wall', x, y, {
      orientation: first.orientation, fitGap: false,
    });
    if (!validation.ok) {
      blockedMessage = validation.message;
      blocker = validation.blocker;
      break;
    }
    const segment = {
      type: 'wall', x: validation.x, y: validation.y,
      orientation: validation.orientation, valid: true,
    };
    segments.push(segment);
    previewWorld.buildings.push({
      id: -(index + 1), entityKind: 'building', side: sideIndex,
      alive: true, complete: false, progress: 0.02, radius: def.radius,
      ...segment,
    });
  }

  if (!segments.length) {
    return { ok: false, segments, requestedCount, blocker, message: blockedMessage || 'No wall section fits there.' };
  }
  const cost = { stone: segments.length * def.cost.stone };
  const limitedByResources = segments.length === maxAffordable && requestedCount > maxAffordable;
  const limitedByObstacle = segments.length < limit;
  const suffix = limitedByResources
    ? ' · run shortened to available stone'
    : limitedByObstacle ? ` · stopped: ${blockedMessage}` : '';
  return {
    ok: true,
    type: 'wall',
    orientation: first.orientation,
    segments,
    requestedCount,
    cost,
    limitedByResources,
    limitedByObstacle, blocker,
    message: `${segments.length} wall section${segments.length === 1 ? '' : 's'} · ${cost.stone} stone${suffix}`,
  };
}

function addWallFoundations(world, sideIndex, sections) {
  const buildings = sections.map(segment => createBuilding(
    sideIndex, 'wall', segment.x, segment.y, false, {
      orientation: segment.orientation, w: segment.w,
      team: world.sides[sideIndex].team,
    },
  ));
  world.buildings.push(...buildings);
  clearWallFoundations(world, buildings);
  world.navigationVersion = (world.navigationVersion || 0) + 1;
  return buildings;
}

// The unpaid part of a loop lives on the last paid site. It cannot block
// movement, remove trees or extend the frontier until a builder funds it.
function continueEnclosure(world, site) {
  const crew = world.units.filter(u => u.alive && u.side === site.side && u.job?.kind === 'build'
    && (u.job.targetId === site.id || u.job.queue?.includes(site.id)));
  if (!site.alive || !crew.length) {
    delete site.queuedWall;
    return;
  }
  const side = world.sides[site.side];
  if (!site.complete || !hasResources(side, BUILDING_TYPES.wall.cost)) return;
  const [section, ...rest] = site.queuedWall;
  delete site.queuedWall;
  const check = validatePlacement(world, site.side, 'wall', section.x, section.y, {}, section);
  if (!check.ok) {
    world.events.push({ side: site.side, text: `Wall queue stopped. ${check.message}`, tone: 'danger' });
    return;
  }
  spendResources(side, BUILDING_TYPES.wall.cost);
  const [next] = addWallFoundations(world, site.side, [section]);
  if (rest.length) next.queuedWall = rest;
  for (const { job } of crew) {
    const queue = job.queue ??= [];
    queue.splice(job.targetId === site.id ? 0 : queue.indexOf(site.id) + 1, 0, next.id);
  }
}

export function placeWallRun(
  world, sideIndex, startX, startY, endX, endY, builders, orientation = 'horizontal', pathPoints = null,
) {
  const validBuilders = builders.filter(unit => unit.alive && unit.side === sideIndex && unit.type === 'villager');
  if (!validBuilders.length) return { ok: false, message: 'Select at least one villager.' };
  const plan = planWallRun(world, sideIndex, startX, startY, endX, endY, orientation, pathPoints);
  if (!plan.ok) return plan;
  if (!spendResources(world.sides[sideIndex], plan.cost)) {
    return { ok: false, message: `Need ${formatCost(plan.cost)}.` };
  }
  const buildings = addWallFoundations(world, sideIndex, plan.segments);
  const queued = (plan.closed || plan.joined) && plan.pending.length;
  if (queued) buildings.at(-1).queuedWall = plan.pending.slice();
  assignBuilders(world, validBuilders, buildings[0], buildings.slice(1).map(segment => segment.id));
  return {
    ...plan,
    buildings,
    building: buildings[0],
    message: queued
      ? `${buildings.length} placed · ${queued} queued · Keep builders assigned and gather stone to finish the wall.`
      : `${buildings.length} wall foundation${buildings.length === 1 ? '' : 's'} placed · ${plan.cost.stone} stone.`,
  };
}

export function placeBuilding(world, sideIndex, type, x, y, builders, options = {}) {
  const side = world.sides[sideIndex];
  const def = BUILDING_TYPES[type];
  const validBuilders = builders.filter(u => u.alive && u.side === sideIndex && u.type === 'villager');
  if (!def) return { ok: false, message: 'Unknown building.' };
  if (!options.ai && validBuilders.length === 0) return { ok: false, message: 'Select at least one villager.' };
  const placement = validatePlacement(world, sideIndex, type, x, y, options);
  if (!placement.ok) return placement;
  if (!spendResources(side, def.cost)) {
    return { ok: false, message: `Need ${formatCost(def.cost)}.` };
  }
  const foundation = createBuilding(
    sideIndex,
    type,
    placement.x ?? x,
    placement.y ?? y,
    false,
    {
      orientation: placement.orientation, w: placement.w,
      gateOpen: placement.fittedWallId == null,
      rotation: placement.rotation,
      millId: placement.millId,
      fieldSlot: placement.fieldSlot,
      wallId: placement.wallId,
      parallelStair: placement.parallelStair,
      stairSide: placement.stairSide,
      stairAlong: placement.stairAlong,
      team: side.team,
      nation: side.nation,
    },
  );
  // Keep the original ID and object so jobs, attack targets and saved references
  // still point at the same site. The wall sockets stay fixed during the refit.
  const hostWall = placement.fittedWallId == null ? null
    : world.buildings.find(b => b.id === placement.fittedWallId);
  const building = hostWall
    ? Object.assign(hostWall, foundation, { id: hostWall.id, w: placement.w })
    : foundation;
  if (!hostWall) world.buildings.push(building);
  if (isWallSegmentType(type)) clearWallFoundations(world, [building]);
  world.navigationVersion = (world.navigationVersion || 0) + 1;
  assignBuilders(world, validBuilders, building);
  const message = type === 'farm'
    ? `Field attached to Mill · plot ${building.fieldSlot + 1} of ${MILL_FIELD_OFFSETS.length}.`
    : type === TRACK_TYPE
      ? 'Rail segment placed and snapped to the Hogwarts line.'
      : type === STATION_CONSTRUCTOR_TYPE
        ? 'Hogwarts Station Blueprint placed. Villagers will assemble the station constructor.'
    : `${def.label} foundation placed.`;
  return { ok: true, building, message };
}

export function executeMarketTrade(
  world, sideIndex, building, fromResource, toResource, amount = MARKET_TRADE_INPUT,
) {
  const side = world?.sides?.[sideIndex];
  const def = BUILDING_TYPES[building?.type];
  const input = Number.isFinite(amount) && amount > 0 ? Math.floor(amount) : MARKET_TRADE_INPUT;
  const output = Math.floor(input * MARKET_TRADE_OUTPUT / MARKET_TRADE_INPUT);
  if (!world || !side || !building?.alive || building.side !== sideIndex) {
    return { ok: false, message: 'Select your Marketplace.' };
  }
  if (!building.complete || !def?.market) {
    return { ok: false, message: 'Complete a Marketplace before trading.' };
  }
  if (!RESOURCE_KEYS.includes(fromResource) || !RESOURCE_KEYS.includes(toResource)
      || fromResource === toResource) {
    return { ok: false, message: 'Choose two different resources.' };
  }
  normalizeEconomyLedgers(side);
  if (!side.unlimitedResources && (side.resources[fromResource] || 0) + 1e-6 < input) {
    return { ok: false, message: `Need ${input} ${fromResource} to trade.` };
  }
  if (!side.unlimitedResources) side.resources[fromResource] -= input;
  side.resources[toResource] += output;
  return {
    ok: true,
    fromResource,
    toResource,
    input,
    output,
    message: `Traded ${input} ${fromResource} for ${output} ${toResource}.`,
  };
}

export function assignBuilders(world, workers, building, remainingSiteIds = []) {
  if (!building || !building.alive || building.complete) return false;
  let assigned = false;
  for (const worker of workers) {
    if (!worker.alive || worker.type !== 'villager' || worker.side !== building.side) continue;
    // Finish the new order (including its wall segments), then resume interrupted orders.
    const pending = new Set(remainingSiteIds);
    if (worker.job?.kind === 'build') {
      pending.add(worker.job.targetId);
      for (const id of worker.job.queue || []) pending.add(id);
    }
    pending.delete(building.id);
    worker.job = { kind: 'build', targetId: building.id };
    if (pending.size) worker.job.queue = [...pending];
    worker.workAction = 'build';
    worker.orderTarget = null;
    worker.target = null;
    clearVillagerPath(worker);
    assigned = true;
  }
  return assigned;
}

export function isRepairableBuilding(building, side = null) {
  return Boolean(building?.alive && building.entityKind === 'building' && building.complete
    && building.hp < building.maxHp - 0.01
    && (side === null || building.side === side));
}

export function buildingRepairDuration(building) {
  const buildTime = BUILDING_TYPES[building?.type]?.buildTime || 0;
  return Math.max(MIN_FULL_REPAIR_SECONDS, buildTime * REPAIR_BUILD_TIME_MULTIPLIER);
}

export function assignRepairers(world, workers, building) {
  if (!world || !isRepairableBuilding(building)) return false;
  const validWorkers = workers.filter(worker => worker?.alive && worker.type === 'villager'
    && worker.side === building.side);
  if (validWorkers.length === 0) return false;

  const repairAlreadyActive = world.units.some(worker => worker.alive
    && worker.job?.kind === 'repair' && worker.job.targetId === building.id);
  if (!repairAlreadyActive) {
    building.repairStartHp = building.hp;
    building.repairProgress = 0;
  }
  building.repairing = true;
  for (const worker of validWorkers) {
    worker.job = { kind: 'repair', targetId: building.id };
    worker.workAction = 'build';
    worker.orderTarget = null;
    worker.target = null;
    clearVillagerPath(worker);
  }
  return true;
}

export function assignGatherers(world, workers, target) {
  const isFarm = target?.entityKind === 'building' && isOperationalField(world, target);
  const isDeposit = target?.entityKind === 'resource' && target.alive && target.amount > 0;
  const workResources = target?.entityKind === 'building'
    ? BUILDING_TYPES[target.type]?.workResources || [] : [];
  const isWorkplace = workResources.length > 0 && target.complete && target.alive;
  if (!isFarm && !isDeposit && !isWorkplace) return false;
  let assigned = false;
  for (const worker of workers) {
    if (!worker.alive || worker.type !== 'villager') continue;
    if ((isFarm || isWorkplace) && worker.side !== target.side) continue;
    if (isWorkplace) {
      const side = world.sides[worker.side];
      const resourceType = workResources.reduce((best, resource) => (
        (side.resources[resource] || 0) < (side.resources[best] || 0) ? resource : best
      ), workResources[0]);
      worker.job = { kind: 'workplace', targetId: target.id, resourceType };
    } else {
      worker.job = { kind: 'gather', targetId: target.id };
    }
    worker.workAction = resolveWorkerAction(worker.job, target);
    clearVillagerPath(worker);
    worker.orderTarget = null;
    worker.target = null;
    assigned = true;
  }
  return assigned;
}

export function clearWorkerJobs(units) {
  for (const unit of units) {
    if (unit.type !== 'villager') continue;
    unit.job = null;
    unit.workAction = null;
    clearVillagerPath(unit);
    if (unit.state === 'work') unit.state = 'idle';
  }
}

function populationSpace(side, unitType) {
  const pop = UNIT_TYPES[unitType].pop || 1;
  return side.population + side.queuedPopulation + pop <= Math.min(side.popCap, side.maxPopulation);
}

export function queueUnit(world, building, unitType, count = 1, options = {}) {
  const def = UNIT_TYPES[unitType];
  const bDef = BUILDING_TYPES[building?.type];
  const nation = world.sides[building?.side]?.nation;
  if (!building?.alive || !building.complete || !def || !bDef?.trains
      || !getTrainableUnitTypes(nation, building.type).includes(unitType)) {
    return { ok: false, queued: 0, message: 'That unit cannot be trained here.' };
  }
  const side = world.sides[building.side];
  let queued = 0;
  if (unitType === 'kraken' && (isPeaceTime(world) || world.time < (side.nextKraken || 0)
    || world.units.some(u => u.alive && u.side === building.side && u.type === 'kraken')
    || world.buildings.some(b => b.alive && b.side === building.side && b.queue?.some(q => q.type === 'kraken')))) {
    return { ok: false, queued: 0, message: 'Only one Kraken may answer the call after the truce.' };
  }
  const wanted = unitType === 'kraken' ? 1 : Math.max(1, Math.min(50, count | 0));
  for (let i = 0; i < wanted; i++) {
    if (!populationSpace(side, unitType)) break;
    if (!options.free && !spendResources(side, def.cost)) break;
    const nationMult = def.worker
      ? (NATIONS[side.nation].mults.villagerTrain || 1) : 1;
    const total = (options.trainTime ?? def.trainTime) * nationMult;
    building.queue.push({ type: unitType, remaining: total, total });
    side.queuedPopulation += def.pop || 1;
    queued++;
  }
  if (queued === 0) {
    const capFull = !populationSpace(side, unitType);
    return {
      ok: false, queued: 0,
      message: capFull ? 'Population cap reached — build houses.' : `Need ${formatCost(def.cost)}.`,
    };
  }
  const unitLabel = queued === 1 ? def.short : def.label;
  return { ok: true, queued, message: `${queued} ${unitLabel.toLowerCase()} queued.` };
}

const PRINT_QUEUE_LIMIT = 8;
const PRINTED_MODELS_PER_SHOP = 12;
const PRINT_SHOWCASE_SLOTS = Object.freeze([
  Object.freeze({ x: -58, y: 64 }),
  Object.freeze({ x: 0, y: 76 }),
  Object.freeze({ x: 58, y: 64 }),
  Object.freeze({ x: -82, y: 34 }),
  Object.freeze({ x: 82, y: 34 }),
  Object.freeze({ x: -34, y: 102 }),
  Object.freeze({ x: 34, y: 102 }),
  Object.freeze({ x: -98, y: 70 }),
  Object.freeze({ x: 98, y: 70 }),
  Object.freeze({ x: -68, y: 112 }),
  Object.freeze({ x: 68, y: 112 }),
  Object.freeze({ x: 0, y: 126 }),
]);

export function queuePrintedModel(world, building, modelType) {
  const model = PRINTABLE_MODELS[modelType];
  const definition = BUILDING_TYPES[building?.type];
  if (!building?.alive || !building.complete || !definition?.printable || !model) {
    return { ok: false, message: 'That model cannot be printed here.' };
  }
  const side = world.sides[building.side];
  building.printQueue ||= [];
  if (building.printQueue.length >= PRINT_QUEUE_LIMIT) {
    return { ok: false, message: 'The print queue is full.' };
  }
  if (!spendResources(side, model.cost)) {
    return { ok: false, message: `Need ${formatCost(model.cost)}.` };
  }
  building.printQueue.push({
    type: modelType,
    remaining: model.printTime,
    total: model.printTime,
  });
  return { ok: true, message: `${model.label} sent to the print bed.` };
}

function completePrintedModel(world, building, modelType) {
  const definition = PRINTABLE_MODELS[modelType];
  if (!definition) return;
  world.printedModels ||= [];
  building.printSequence = Math.max(0, building.printSequence || 0);
  const sequence = building.printSequence++;
  const slot = PRINT_SHOWCASE_SLOTS[sequence % PRINT_SHOWCASE_SLOTS.length];
  const rotation = normalizeBuildingRotation(building.rotation);
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const sameShop = world.printedModels
    .filter(model => model.shopId === building.id)
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  if (sameShop.length >= PRINTED_MODELS_PER_SHOP) {
    const oldestId = sameShop[0].id;
    world.printedModels = world.printedModels.filter(model => model.id !== oldestId);
  }
  world.printedModels.push({
    id: nextEntityId++,
    entityKind: 'printed_model',
    type: modelType,
    side: building.side,
    shopId: building.id,
    x: building.x + slot.x * cos - slot.y * sin,
    y: building.y + slot.x * sin + slot.y * cos,
    rotation,
    color: definition.color,
    createdAt: world.time,
    radius: 18,
  });
  world.events.push({
    side: building.side,
    text: `${definition.label} finished printing.`,
    tone: 'good',
  });
}

function validRallyTarget(building, target) {
  if (!target?.alive) return false;
  if (target.entityKind === 'resource') return target.amount > 0;
  return target.entityKind === 'building' && target.side === building.side;
}

export function setRallyPoint(building, x, y, target = null, onWall = false) {
  if (!building?.alive || !BUILDING_TYPES[building.type]?.trains) return false;
  const durableTarget = validRallyTarget(building, target) ? target : null;
  building.rallyOnWall = Boolean(onWall && durableTarget?.complete
    && (isFortificationType(durableTarget.type) || durableTarget.type === 'wall_stairs'));
  building.autoMuster = false;
  building.rallyX = building.rallyOnWall ? x : durableTarget?.x ?? x;
  building.rallyY = building.rallyOnWall ? y : durableTarget?.y ?? y;
  building.rallyTargetId = durableTarget?.id ?? null;
  return true;
}

function findTarget(world, targetId) {
  return world.resources.find(r => r.id === targetId)
    || world.buildings.find(b => b.id === targetId) || null;
}

export function getRallyTarget(world, building) {
  if (!world || !building || !Number.isFinite(building.rallyTargetId)) return null;
  const target = findTarget(world, building.rallyTargetId);
  return validRallyTarget(building, target) ? target : null;
}

function rallyDestination(unit, target, x, y) {
  if (!target) return { x, y };
  if (target.entityKind === 'building' && structureBlocksGround(target)) {
    const point = nearestPointOutsideStructure(target, unit.x, unit.y, unit.radius + 12);
    if (point) return point;
  }
  const dx = unit.x - target.x;
  const dy = unit.y - target.y;
  const distance = Math.hypot(dx, dy) || 1;
  const reach = target.radius + unit.radius + 8;
  return {
    x: target.x + dx / distance * reach,
    y: target.y + dy / distance * reach,
  };
}

function applyRallyOrder(world, building, unit) {
  const explicit = Number.isFinite(building.rallyX) && Number.isFinite(building.rallyY);
  const side = world.sides[building.side];
  // CPU production stores a rally marker. Recompute its facing and the
  // current perimeter when the recruit actually leaves the queue.
  const cpuMuster = side.controller === 'ai' && usesExteriorMuster(side.nation)
    && building.autoMuster && unit.type !== 'villager';
  if (!explicit || cpuMuster) {
    const town = unit.type !== 'villager' && usesExteriorMuster(side.nation)
      && getTownCenter(world, building.side);
    const rally = town ? homeGuardRallyPoint(town, sideFrontDirection(world, building.side), { world })
      : productionFront(world, building, 14, 72) || { x: unit.x, y: unit.y };
    rallyRecruit(world, building, unit, rally);
    return 'move';
  }
  const target = getRallyTarget(world, building);
  if (building.rallyOnWall && target) {
    const result = assignInfantryToWall(world, [unit], target, { x: building.rallyX, y: building.rallyY });
    if (result.assigned || result.queued) return 'wall';
  }
  if (unit.type === 'villager' && target) {
    if (target.entityKind === 'building' && !target.complete
      && assignBuilders(world, [unit], target)) return 'build';
    if (assignGatherers(world, [unit], target)) return 'work';
  }

  const destination = rallyDestination(unit, target, building.rallyX, building.rallyY);
  if (unit.type === 'villager') {
    applyMoveOrder([unit], destination.x, destination.y, 'line');
    assignVillagerPath(world, unit, destination.x, destination.y);
  } else {
    rallyRecruit(world, building, unit, destination);
  }
  return 'move';
}

function wallStairConstructionPoint(world, target, worker) {
  if (target.type !== 'wall_stairs' || worker.job?.kind !== 'build') return null;
  const wall = world.buildings.find(building => building.id === target.wallId);
  const frame = wall && fortificationFrame(wall.type, wall.x, wall.y, wall.orientation, 0, wall.w);
  if (!frame) return null;

  const relativeX = worker.x - frame.x;
  const relativeY = worker.y - frame.y;
  const workerAcross = relativeX * frame.normal.x + relativeY * frame.normal.y;
  const stairSide = target.stairSide === -1 ? -1 : 1;
  const safeAcross = frame.halfThickness + worker.radius + 9;
  let along = target.stairAlong || 0;
  let across = stairSide * (frame.halfThickness + (target.parallelStair ? target.w : target.h) + 9);

  // A staircase can be ordered from the far side of its host wall. Use a
  // wall-side masonry position there (the construction art includes a hoist),
  // rather than sending the villager directly through blocking masonry.
  if (workerAcross * stairSide < 0) {
    across = Math.sign(workerAcross || -stairSide) * safeAcross;
  }

  const x = frame.x + frame.axis.x * along + frame.normal.x * across;
  const y = frame.y + frame.axis.y * along + frame.normal.y * across;
  return {
    x,
    y,
    distance: Math.hypot(worker.x - x, worker.y - y),
    arrivalDistance: 11,
  };
}

function nearestPoint(world, target, worker) {
  const stairPoint = wallStairConstructionPoint(world, target, worker);
  if (stairPoint) return stairPoint;
  if (target.type === 'farm' && target.complete && worker.job?.kind === 'gather') {
    const point = getFieldWorkPoint(target, worker.id);
    return {
      ...point,
      distance: Math.hypot(worker.x - point.x, worker.y - point.y),
      arrivalDistance: 4.5,
    };
  }

  const dx = worker.x - target.x;
  const dy = worker.y - target.y;
  const d = Math.hypot(dx, dy) || 1;
  // Work from either face of a curtain, including the short closing
  // section. Fixed radial slots can send the builder across a finished wall.
  if (worker.job?.kind === 'build' && isWallSegmentType(target.type)) {
    const edge = distanceToStructure(target, worker.x, worker.y);
    const reach = target.h + worker.radius;
    if (edge <= 30 || (worker.job.buildFromEnd && edge <= reach)) {
      return { x: worker.x, y: worker.y, distance: 0, arrivalDistance: 0 };
    }
    const cached = worker.job.approach;
    if (cached && cached.version === world.navigationVersion && world.time < cached.retryAt) {
      return { ...cached, distance: Math.hypot(worker.x - cached.x, worker.y - cached.y) };
    }
    const { axis, normal, halfThickness, halfLength } = structureObstacleFrame(target);
    const slots = [];
    for (const side of [-1, 1]) {
      const across = side * (halfThickness + worker.radius + 8);
      for (const along of [0, -halfLength * 0.7, halfLength * 0.7]) {
        const x = target.x + normal.x * across + axis.x * along;
        const y = target.y + normal.y * across + axis.y * along;
        if (!pointBlocksVillager(world, x, y, worker.radius + 2)) {
          slots.push({ x, y, distance: Math.hypot(worker.x - x, worker.y - y) });
        }
      }
    }
    if (!structureBlocksGround(target, world.time)) slots.push({ x: target.x, y: target.y, distance: d });
    slots.sort((a, b) => a.distance - b.distance);
    for (const slot of slots) {
      if (!assignVillagerPath(world, worker, slot.x, slot.y)) continue;
      worker.job.approach = { ...slot, arrivalDistance: 8, version: world.navigationVersion, retryAt: world.time + 3 };
      return worker.job.approach;
    }
    // At a tight final join both faces can be sealed by the previous
    // courses. Allow work from the adjacent end within one wall thickness.
    if (edge <= reach) {
      worker.job.buildFromEnd = true;
      return { x: worker.x, y: worker.y, distance: 0, arrivalDistance: 0 };
    }
    worker.job.approach = { x: target.x, y: target.y, distance: d, arrivalDistance: 8,
      version: world.navigationVersion, retryAt: world.time + 1 };
    return worker.job.approach;
  }
  if (d <= target.radius + 16) {
    return {
      x: worker.x,
      y: worker.y,
      distance: 0,
      arrivalDistance: 0,
    };
  }

  if (target.entityKind === 'building' && structureBlocksGround(target)) {
    const reach = worker.radius + 6;
    const point = nearestPointOutsideStructure(target, worker.x, worker.y, reach);
    if (point) {
      return {
        ...point,
        distance: Math.hypot(worker.x - point.x, worker.y - point.y),
        arrivalDistance: 14,
      };
    }
  }

  const reach = target.radius + 10;
  const baseSlot = Math.abs(((worker.id || 0) * 7 + (target.id || 0) * 3)
    % WORK_APPROACH_SLOT_COUNT);
  for (let offset = 0; offset < WORK_APPROACH_SLOT_COUNT; offset++) {
    const slot = (baseSlot + offset) % WORK_APPROACH_SLOT_COUNT;
    const angle = slot / WORK_APPROACH_SLOT_COUNT * Math.PI * 2;
    const x = target.x + Math.cos(angle) * reach;
    const y = target.y + Math.sin(angle) * reach;
    if (pointBlocksVillager(world, x, y, worker.radius + 2)) continue;
    return {
      x,
      y,
      distance: Math.hypot(worker.x - x, worker.y - y),
      arrivalDistance: 5.5,
    };
  }

  return {
    x: target.x + dx / d * reach,
    y: target.y + dy / d * reach,
    distance: Math.max(0, d - reach),
    arrivalDistance: 5.5,
  };
}

function completeBuilding(world, building) {
  if (building.complete) return;
  building.complete = true;
  building.progress = 1;
  building.hp = building.maxHp;
  const def = BUILDING_TYPES[building.type];
  if (def.fortification) world.navigationVersion = (world.navigationVersion || 0) + 1;
  if (def.popCap) {
    const side = world.sides[building.side];
    side.popCap = Math.min(side.maxPopulation, side.popCap + def.popCap);
  }
  sfx.buildingComplete(building.type, building.x, world.sides[building.side]?.nation);
  world.events.push({ side: building.side, text: `${def.label} completed.`, tone: 'good' });
}

function resourceMatchesBoost(boost, resourceType) {
  return boost === resourceType
    || (boost === 'mineral' && (resourceType === 'gold' || resourceType === 'stone'));
}

function ottomanHaul(world, worker) {
  return world.sides[worker.side]?.nation === 'ottoman' && worker.job?.autoGather;
}

function isResourceDropoff(building, worker, resourceType, haul = false) {
  if (worker.nation === 'starwars' && building?.type === 'lumber_camp') return false;
  if (!building?.alive || !building.complete || building.side !== worker.side) return false;
  if (haul) return building.type === 'town_center' || building.type === 'mill';
  return building.type === 'town_center'
    || RESOURCE_DROPOFF_TYPES[resourceType]?.includes(building.type);
}

function findResourceDropoff(world, worker, source, resourceType, haul = ottomanHaul(world, worker)) {
  if (haul) {
    // A nearer mill behind a sealed curtain cannot accept a load. Validate
    // the approach, and consider the next closest receiver if it is blocked.
    const receivers = world.buildings.filter(b => isResourceDropoff(b, worker, resourceType, true))
      .map(b => ({ b, point: nearestPoint(world, b, worker) }))
      .sort((a, b) => a.point.distance - b.point.distance || a.b.id - b.b.id);
    return receivers.find(({ point }) => canReachJob(world, worker, point))?.b || null;
  }
  if (source?.type === 'farm') {
    const mill = completedMillForField(world, source);
    if (mill) return mill;
  }

  let nearest = null;
  let nearestDistance = Infinity;
  for (const building of world.buildings) {
    if (!isResourceDropoff(building, worker, resourceType)) continue;
    const distance = Math.max(0, Math.hypot(worker.x - building.x, worker.y - building.y)
      - building.radius);
    if (distance >= nearestDistance) continue;
    nearest = building;
    nearestDistance = distance;
  }
  return nearest;
}

function validGatherSource(world, worker, source) {
  if (!source?.alive || !source.resourceType || source.amount <= 0) return false;
  if (source.entityKind === 'resource') return true;
  if (source.entityKind !== 'building' || source.side !== worker.side || !source.complete) return false;
  return source.type !== 'farm' || isOperationalField(world, source);
}

function carriedAmount(worker) {
  return Math.max(0, Number(worker.job?.carriedAmount) || 0);
}

function startResourceDelivery(world, worker, source, resourceType) {
  const dropoff = findResourceDropoff(world, worker, source, resourceType);
  // Keep a collected load while a replacement mill is being built.
  if (!dropoff && !ottomanHaul(world, worker)) return false;
  worker.job.phase = 'deliver';
  worker.job.resourceType = resourceType;
  worker.job.dropoffId = dropoff?.id ?? null;
  worker.workAction = null;
  worker.state = 'move';
  clearVillagerPath(worker);
  return true;
}

function resetDelivery(worker) {
  delete worker.job.phase;
  delete worker.job.resourceType;
  delete worker.job.dropoffId;
  delete worker.job.carriedAmount;
}

function findGatherBoostBuilding(world, worker, resourceType, x, y) {
  for (const building of world.buildings) {
    if (!building.alive || !building.complete || building.side !== worker.side) continue;
    if (Math.hypot(x - building.x, y - building.y) > 280) continue;
    if (resourceMatchesBoost(BUILDING_TYPES[building.type].boost, resourceType)) return building;
  }
  return null;
}

function gatherProfileAt(world, worker, target, x, y, resourceOverride = null) {
  const resourceType = resourceOverride || target?.resourceType;
  if (!resourceType || !GATHER_RATES[resourceType]) return null;
  let mult = 1;
  const nation = NATIONS[world.sides[worker.side].nation];
  if (resourceType === 'food' && target?.type === 'farm') mult *= nation.mults.farmRate || 1;
  const beforeBuildingBoost = mult;
  const boostBuilding = findGatherBoostBuilding(world, worker, resourceType, x, y);
  if (boostBuilding) mult *= 1.2;
  const basePerHour = GATHER_RATES[resourceType] * 3600;
  return {
    resourceType,
    target,
    worker,
    multiplier: mult,
    basePerHour,
    projectedPerHour: basePerHour * mult,
    boostBuildingId: boostBuilding?.id ?? null,
    boostBonusPerHour: boostBuilding ? basePerHour * beforeBuildingBoost * 0.2 : 0,
  };
}

function gatherProfile(world, worker) {
  if (worker.job?.kind !== 'gather' && worker.job?.kind !== 'workplace') return null;
  const target = findTarget(world, worker.job.targetId);
  if (!target?.alive) return null;
  if (worker.job.kind === 'workplace') {
    const workResources = BUILDING_TYPES[target.type]?.workResources || [];
    if (target.entityKind !== 'building' || !target.complete || target.side !== worker.side
      || !workResources.includes(worker.job.resourceType)) return null;
    return gatherProfileAt(
      world, worker, target, target.x, target.y, worker.job.resourceType,
    );
  }
  if (target.amount <= 0) return null;
  if (target.type === 'farm' && !isOperationalField(world, target)) return null;
  if (target.entityKind === 'building' && (!target.complete || target.side !== worker.side)) return null;
  return gatherProfileAt(world, worker, target, target.x, target.y);
}

export function getEconomyBreakdown(world, sideIndex, workers = null) {
  const result = Object.fromEntries(RESOURCE_KEYS.map(resourceType => [resourceType, {
    resourceType,
    workers: 0,
    projectedPerHour: 0,
    actualPerHour: world.sides[sideIndex].incomePerHour?.[resourceType] || 0,
    boostPerHour: 0,
  }]));
  const candidates = workers || world.units.filter(unit => unit.alive
    && unit.side === sideIndex && unit.type === 'villager');
  for (const worker of candidates) {
    if (!worker.alive || worker.side !== sideIndex || worker.type !== 'villager') continue;
    const profile = gatherProfile(world, worker);
    if (!profile) continue;
    const row = result[profile.resourceType];
    row.workers++;
    row.projectedPerHour += profile.projectedPerHour;
    row.boostPerHour += profile.boostBonusPerHour;
  }
  if (!workers) {
    for (const building of world.buildings) {
      if (building.alive && building.complete && building.side === sideIndex && building.type === 'dairy_barn') {
        result.food.projectedPerHour += CHEESE_BATCH.food * 3600 / CHEESE_BATCH.seconds;
      }
    }
  }
  return result;
}

export function getGatherAssignmentStats(world, workers, target) {
  if (!target?.alive) return null;
  const workResources = target.entityKind === 'building'
    ? BUILDING_TYPES[target.type]?.workResources || [] : [];
  const isWorkplace = workResources.length > 0 && target.complete;
  const resourceType = isWorkplace
    ? workResources.reduce((best, resource) => {
      const side = world.sides[workers[0]?.side ?? target.side];
      return (side.resources[resource] || 0) < (side.resources[best] || 0) ? resource : best;
    }, workResources[0])
    : target.resourceType;
  if (!resourceType || (!isWorkplace && target.amount <= 0)) return null;
  const validWorkers = workers.filter(worker => worker.alive && worker.type === 'villager'
    && (target.entityKind !== 'building' || target.side === worker.side));
  let projectedPerHour = 0;
  for (const worker of validWorkers) {
    const profile = gatherProfileAt(world, worker, target, target.x, target.y, resourceType);
    projectedPerHour += profile?.projectedPerHour || 0;
  }
  return {
    resourceType,
    workers: validWorkers.length,
    projectedPerHour,
    amount: isWorkplace ? null : target.amount,
    renewable: isWorkplace,
    assignedWorkers: world.units.filter(worker => worker.alive && worker.type === 'villager'
      && worker.job?.targetId === target.id
      && (worker.job.kind === 'gather' || worker.job.kind === 'workplace')).length,
  };
}

export function getBuildingEconomyStats(world, building) {
  if (!building?.alive || !building.complete) return null;
  const def = BUILDING_TYPES[building.type];
  const universalDropoff = building.type === 'town_center';
  if (!universalDropoff && !building.resourceType && !def.boost && !def.workResources?.length) {
    return null;
  }
  const resources = Object.fromEntries(RESOURCE_KEYS.map(resourceType => [resourceType, {
    resourceType,
    workers: 0,
    projectedPerHour: 0,
    actualPerHour: world.sides[building.side].incomePerHour?.[resourceType] || 0,
    bonusPerHour: 0,
  }]));
  for (const worker of world.units) {
    if (!worker.alive || worker.side !== building.side || worker.type !== 'villager') continue;
    const profile = gatherProfile(world, worker);
    if (!profile) continue;
    const belongsToFarm = building.resourceType && profile.target.id === building.id;
    const employedHere = worker.job?.kind === 'workplace' && worker.job.targetId === building.id;
    const boostedHere = def.boost && profile.boostBuildingId === building.id;
    const routedHere = universalDropoff && worker.job?.kind === 'gather'
      && findResourceDropoff(world, worker, profile.target, profile.resourceType)?.id === building.id;
    if (!belongsToFarm && !employedHere && !boostedHere && !routedHere) continue;
    const row = resources[profile.resourceType];
    row.workers++;
    row.projectedPerHour += profile.projectedPerHour;
    row.bonusPerHour += boostedHere ? profile.boostBonusPerHour : 0;
  }
  const activeResources = RESOURCE_KEYS.map(key => resources[key])
    .filter(row => row.workers > 0 || row.resourceType === building.resourceType
      || def.workResources?.includes(row.resourceType)
      || resourceMatchesBoost(def.boost, row.resourceType));
  if (universalDropoff && activeResources.length === 0) return null;
  return {
    buildingId: building.id,
    radius: def.boost ? 280 : 0,
    remaining: building.resourceType ? building.amount : null,
    resources: activeResources,
    workers: activeResources.reduce((sum, row) => sum + row.workers, 0),
    projectedPerHour: activeResources.reduce((sum, row) => sum + row.projectedPerHour, 0),
    bonusPerHour: activeResources.reduce((sum, row) => sum + row.bonusPerHour, 0),
  };
}

function nearbyUnfinishedConstruction(world, worker, origin) {
  const originX = Number.isFinite(origin?.x) ? origin.x : worker.x;
  const originY = Number.isFinite(origin?.y) ? origin.y : worker.y;
  let nearest = null;
  let nearestDistance = AUTO_BUILD_SEARCH_RADIUS;
  for (const building of world.buildings) {
    if (!building.alive || building.complete || building.side !== worker.side
      || building.id === origin?.id) continue;
    const distance = Math.hypot(building.x - originX, building.y - originY);
    if (distance > nearestDistance) continue;
    nearest = building;
    nearestDistance = distance;
  }
  return nearest;
}

function advanceBuildQueue(world, worker, origin = null) {
  const queue = Array.isArray(worker.job?.queue) ? worker.job.queue : [];
  while (queue.length) {
    const targetId = queue.shift();
    const target = world.buildings.find(building => building.id === targetId);
    if (!target?.alive || target.complete || target.side !== worker.side) continue;
    worker.job = { kind: 'build', targetId, queue };
    worker.workAction = 'build';
    clearVillagerPath(worker);
    return true;
  }
  const nearby = nearbyUnfinishedConstruction(world, worker, origin);
  if (nearby) {
    worker.job = { kind: 'build', targetId: nearby.id };
    worker.workAction = 'build';
    clearVillagerPath(worker);
    return true;
  }
  return false;
}

function canReachJob(world, worker, point) {
  if (isBroomWitch(worker) || Math.hypot(point.x-worker.x, point.y-worker.y) <= 6) return true;
  const path = findUnitPath(world, worker.x, worker.y, point.x, point.y, worker.radius + 2);
  const end = path.at(-1);
  return end && Math.hypot(end.x-point.x, end.y-point.y) <= (point.arrivalDistance || 5);
}

export function seekResourceWork(world, worker, requested = null) {
  const frontier = world.sides[worker.side].nation === 'starwars';
  const haul = world.sides[worker.side].nation === 'ottoman';
  // Mills supply food through their attached fields. Mines and lumber camps
  // also offer renewable work directly, including a workplace just completed.
  const candidates = [];
  for (const target of [...world.resources, ...world.buildings]) {
    const workplace = Boolean(target.side === worker.side && target.alive && target.complete
      && BUILDING_TYPES[target.type]?.workResources?.length);
    if (!workplace && !validGatherSource(world, worker, target)) continue;
    if (requested && !(workplace ? BUILDING_TYPES[target.type].workResources.includes(requested)
      : target.resourceType === requested)) continue;
    const distance = Math.max(0, Math.hypot(target.x - worker.x, target.y - worker.y) - target.radius);
    candidates.push({ target, distance, workplace });
  }
  // Frontier and Ottoman workers collect real loads first. Renewable employment keeps
  // a settlement productive when all matching deposits are exhausted.
  candidates.sort((a, b) => ((frontier || haul) && a.workplace !== b.workplace
    ? (a.workplace ? 1 : -1) : a.distance - b.distance || a.target.id - b.target.id));
  const receiver = haul && findResourceDropoff(world, worker, null, null, true);
  for (const { target, workplace } of candidates) {
    if (!workplace && !(haul ? receiver : findResourceDropoff(world, worker, target, target.resourceType))) continue;
    const point = target.type === 'farm' ? getFieldWorkPoint(target, worker.id)
      : nearestPoint(world, target, worker);
    if (!canReachJob(world, worker, point)) continue;
    if (assignGatherers(world, [worker], target)) {
      if (requested && workplace) worker.job.resourceType = requested;
      worker.job.autoGather = true;
      if (frontier || haul) {
        worker.state = 'move';
        worker.workAction = null;
      }
      if (haul) {
        worker.orderX = point.x;
        worker.orderY = point.y;
      }
      return true;
    }
  }
  if (requested) return false;
  worker.job = { kind: 'seek_work', retryAt: world.time + 5 + worker.id % 3 };
  worker.orderX = NaN;
  worker.orderY = NaN;
  worker.state = 'idle';
  worker.workAction = null;
  clearVillagerPath(worker);
}

function endResourceJob(world, worker) {
  if (worker.job?.autoGather) {
    seekResourceWork(world, worker);
  } else {
    worker.job = null;
    worker.workAction = null;
    if (worker.state === 'work' || worker.state === 'move') worker.state = 'idle';
  }
}

function updateWorkers(world, dt) {
  for (const building of world.buildings) {
    building.repairing = false;
    if (building.queuedWall) continueEnclosure(world, building);
  }

  for (const worker of world.units) {
    if (!worker.alive || worker.type !== 'villager' || !worker.job) continue;
    if (worker.job.kind === 'seek_work') {
      if (world.time >= worker.job.retryAt) seekResourceWork(world, worker);
      continue;
    }
    const jobTarget = findTarget(world, worker.job.targetId);
    // Work orders can arrive during the approach, climb, or walk. Keep the
    // job pending until the worker reaches the ground by the staircase.
    if ((worker.wallOrder || worker.wallMount) && worker.wallExitVersion == null) {
      dismountWallUnits(world, [worker], jobTarget);
    }
    if (worker.wallTravel || worker.wallOrder || worker.wallMount) continue;
    let target = jobTarget;
    if (worker.job.kind === 'gather' && worker.job.phase === 'deliver') {
      if (carriedAmount(worker) <= 0) {
        resetDelivery(worker);
      } else {
        const resourceType = worker.job.resourceType || jobTarget?.resourceType;
        if (worker.job.retryAt > world.time) continue;
        let dropoff = findTarget(world, worker.job.dropoffId);
        if (!resourceType || !isResourceDropoff(dropoff, worker, resourceType, ottomanHaul(world, worker))) {
          dropoff = resourceType
            ? findResourceDropoff(world, worker, jobTarget, resourceType) : null;
          if (dropoff) worker.job.dropoffId = dropoff.id;
        }
        if (!dropoff) {
          if (ottomanHaul(world, worker)) {
            worker.state = 'idle';
            worker.orderX = worker.orderY = NaN;
            worker.workAction = null;
            clearVillagerPath(worker);
            worker.job.retryAt = world.time + 2;
            continue;
          }
          endResourceJob(world, worker);
          continue;
        }
        target = dropoff;
      }
    }
    if (worker.job.kind === 'gather' && worker.job.phase !== 'deliver'
      && !validGatherSource(world, worker, jobTarget)) {
      if ((worker.job.autoGather || worker.nation === 'starwars') && carriedAmount(worker) > 0 && jobTarget
        && startResourceDelivery(world, worker, jobTarget, jobTarget.resourceType)) continue;
      endResourceJob(world, worker);
      continue;
    }
    if (!target || !target.alive) {
      if (worker.job.kind === 'build' && advanceBuildQueue(world, worker, target)) continue;
      worker.job = null;
      worker.workAction = null;
      if (worker.state === 'work') worker.state = 'idle';
      continue;
    }
    if (worker.job.kind === 'build' && target.complete) {
      if (target.queuedWall) {
        worker.state = 'idle';
        worker.workAction = null;
        continue;
      }
      if (!advanceBuildQueue(world, worker, target)) seekResourceWork(world, worker);
      continue;
    }
    if (worker.job.kind === 'repair' && !isRepairableBuilding(target, worker.side)) {
      worker.job = null;
      worker.workAction = null;
      if (worker.state === 'work') worker.state = 'idle';
      continue;
    }
    if (worker.job.kind === 'repair') target.repairing = true;
    if (worker.job.kind === 'railway_inspect' || worker.job.kind === 'railway_interact') {
      const point = {
        x: Number.isFinite(worker.job.x) ? worker.job.x : target.x,
        y: Number.isFinite(worker.job.y) ? worker.job.y : target.y,
      };
      const distance = Math.hypot(point.x - worker.x, point.y - worker.y);
      if (distance > 5.5) {
        worker.orderX = point.x;
        worker.orderY = point.y;
        worker.state = 'move';
        worker.workAction = null;
        continue;
      }
      worker.orderX = NaN;
      worker.orderY = NaN;
      worker.state = 'work';
      worker.workAction = null;
      worker.animT += dt * 0.8;
      if (Number.isFinite(worker.job.faceX) && Math.abs(worker.job.faceX - worker.x) > 0.5) {
        worker.facing = worker.job.faceX > worker.x ? 1 : -1;
      }
      worker.job.remaining = Number.isFinite(worker.job.remaining)
        ? worker.job.remaining - dt : (Number(worker.job.duration) || 3.5) - dt;
      if (worker.job.remaining <= 0) {
        worker.job = null;
        worker.workAction = null;
        worker.railwayAiState = null;
        worker.state = 'idle';
      }
      continue;
    }
    const point = nearestPoint(world, target, worker);
    // Movement stops within five pixels of its assigned slot, so the work
    // threshold includes that tolerance and avoids workers orbiting a site.
    if (point.distance > point.arrivalDistance) {
      worker.orderX = point.x;
      worker.orderY = point.y;
      worker.state = 'move';
      worker.workAction = null;
      continue;
    }
    if (isBroomWitch(worker) && !isWitchGrounded(worker)) {
      worker.orderX = NaN;
      worker.orderY = NaN;
      worker.state = 'land';
      worker.workAction = null;
      continue;
    }
    worker.orderX = NaN;
    worker.orderY = NaN;
    worker.state = 'work';
    worker.workAction = resolveWorkerAction(worker.job, target);
    if (worker.nation === 'starwars') {
      worker.workAngle = target.type === 'farm' ? null : Math.atan2(target.y - worker.y, target.x - worker.x);
    }
    if (target.type === 'farm' && worker.job.kind === 'gather') {
      worker.facing = worker.id % 2 ? 1 : -1;
    } else if (Math.abs(target.x - worker.x) > 0.5) {
      worker.facing = target.x > worker.x ? 1 : -1;
    }
    worker.animT += dt * 1.4;

    if (worker.job.kind === 'build') {
      if (target.entityKind !== 'building' || target.complete) { worker.job = null; continue; }
      const def = BUILDING_TYPES[target.type];
      target.progress = Math.min(1, target.progress + dt / Math.max(1, def.buildTime));
      target.hp = Math.max(target.hp, target.maxHp * target.progress);
      if (target.progress >= 1) {
        completeBuilding(world, target);
        if ((worker.nation === 'starwars' || (worker.nation === 'ottoman' && !target.queuedWall))
            && !advanceBuildQueue(world, worker, target)) {
          seekResourceWork(world, worker);
        }
      }
      continue;
    }

    if (worker.job.kind === 'repair') {
      const startHp = Number.isFinite(target.repairStartHp)
        ? Math.min(target.repairStartHp, target.hp) : target.hp;
      target.repairStartHp = startHp;
      target.hp = Math.min(
        target.maxHp,
        target.hp + target.maxHp / buildingRepairDuration(target) * dt,
      );
      const repairSpan = Math.max(1, target.maxHp - startHp);
      target.repairProgress = Math.max(0, Math.min(1, (target.hp - startHp) / repairSpan));
      if (target.repairProgress >= 0.72) {
        target.ignited = false;
        target.fireImpactCount = 0;
        target.fireEmitT = 0;
      }
      if (target.hp >= target.maxHp - 0.01) {
        target.hp = target.maxHp;
        target.repairProgress = 1;
        target.repairing = false;
        target.ignited = false;
        target.fireImpactCount = 0;
        target.fireEmitT = 0;
        for (const repairer of world.units) {
          if (repairer.job?.kind !== 'repair' || repairer.job.targetId !== target.id) continue;
          repairer.job = null;
          repairer.workAction = null;
          if (repairer.state === 'work') repairer.state = 'idle';
        }
        const label = BUILDING_TYPES[target.type]?.label || 'Building';
        sfx.buildingComplete(target.type, target.x, world.sides[target.side]?.nation);
        world.events.push({ side: target.side, text: `${label} repaired.`, tone: 'good' });
      }
      continue;
    }

    if (worker.job.kind === 'gather') {
      if (worker.job.phase === 'deliver') {
        const resourceType = worker.job.resourceType;
        const delivered = carriedAmount(worker);
        const side = world.sides[worker.side];
        creditResource(side, resourceType, delivered);
        resetDelivery(worker);

        const source = findTarget(world, worker.job.targetId);
        if (validGatherSource(world, worker, source)) {
          worker.state = 'move';
          worker.workAction = null;
          clearVillagerPath(worker);
        } else {
          endResourceJob(world, worker);
        }
        continue;
      }

      const resourceType = jobTarget.resourceType;
      const profile = gatherProfileAt(world, worker, jobTarget, worker.x, worker.y);
      const space = VILLAGER_CARRY_CAPACITY - carriedAmount(worker);
      const gathered = Math.min(
        jobTarget.amount,
        space,
        GATHER_RATES[resourceType] * (profile?.multiplier || 1) * dt,
      );
      jobTarget.amount -= gathered;
      worker.job.carriedAmount = carriedAmount(worker) + gathered;
      if (jobTarget.amount <= 0) {
        jobTarget.amount = 0;
        if (jobTarget.entityKind === 'resource') {
          jobTarget.alive = false;
          world.navigationVersion = (world.navigationVersion || 0) + 1;
        }
      }
      if (worker.job.carriedAmount >= VILLAGER_CARRY_CAPACITY - 1e-6
        || jobTarget.amount <= 0) {
        if (!startResourceDelivery(world, worker, jobTarget, resourceType)) endResourceJob(world, worker);
      }
      continue;
    }

    if (worker.job.kind === 'workplace') {
      const workResources = BUILDING_TYPES[target.type]?.workResources || [];
      const resourceType = worker.job.resourceType;
      if (target.entityKind !== 'building' || !target.complete || target.side !== worker.side
        || !workResources.includes(resourceType)) {
        worker.job = null;
        worker.workAction = null;
        worker.state = 'idle';
        continue;
      }
      const profile = gatherProfileAt(
        world, worker, target, worker.x, worker.y, resourceType,
      );
      const produced = GATHER_RATES[resourceType] * (profile?.multiplier || 1) * dt;
      const side = world.sides[worker.side];
      creditResource(side, resourceType, produced);
    }
  }
}

function updateIncomeTelemetry(world, dt) {
  for (const side of world.sides) {
    normalizeEconomyLedgers(side);
    side.incomeSampleTime += dt;
    if (side.incomeSampleTime < INCOME_SAMPLE_SECONDS) continue;
    const retention = Math.exp(-side.incomeSampleTime / INCOME_SMOOTHING_SECONDS);
    for (const resourceType of RESOURCE_KEYS) {
      const sampledPerHour = side.incomeSample[resourceType]
        / side.incomeSampleTime * 3600;
      side.incomePerHour[resourceType] = side.incomePerHour[resourceType] * retention
        + sampledPerHour * (1 - retention);
      if (side.incomePerHour[resourceType] < 0.05) side.incomePerHour[resourceType] = 0;
      side.incomeSample[resourceType] = 0;
    }
    side.incomeSampleTime = 0;
  }
}

function spawnFromQueue(world, building, unitType) {
  const side = world.sides[building.side];
  side.queuedPopulation = Math.max(0, side.queuedPopulation - (UNIT_TYPES[unitType].pop || 1));
  const dir = sideFrontDirection(world, building.side);
  const angle = Math.random() * Math.PI - Math.PI / 2;
  // Production exits must clear the painted architecture, not only its compact
  // simulation radius. Enlarging the civic hall otherwise caused its first
  // villager to emerge underneath the right-hand façade.
  const visualScale = BUILDING_TYPES[building.type]?.visualScale || 1;
  const visualExit = Math.max(building.radius, building.w * visualScale * 0.62) + 24;
  const x = building.x + dir * visualExit + Math.cos(angle) * 18;
  const y = building.y + Math.sin(angle) * (building.radius + 14);
  const clearance = UNIT_TYPES[unitType].radius + 2;
  const validExit = x >= 30 && y >= 30 && x <= WORLD.w - 30 && y <= WORLD.h - 30
    && !pointBlocksVillager(world, x, y, clearance);
  const exit = validExit ? { x, y } : productionFront(world, building, clearance, 24);
  const unit = world.spawnUnit(building.side, unitType, exit?.x ?? x, exit?.y ?? y);
  if (unitType === 'kraken') {
    unit.raisedAt = world.time;
    side.nextKraken = world.time + 180;
    world.events.push({ side: 0, text: 'The Skull Keep has summoned the Kraken!', tone: 'danger' });
  }
  applyRallyOrder(world, building, unit);
  if (UNIT_TYPES[unitType].worker) {
    world.events.push({
      side: building.side,
      text: `${UNIT_TYPES[unitType].short} is ready.`,
      tone: 'good',
    });
  }
}

function updateBuildingProduction(world, dt) {
  for (const building of world.buildings) {
    if (!building.alive || !building.complete) continue;
    if (building.type === 'dairy_barn') {
      const elapsed = (building.cheeseElapsed || 0) + dt;
      const batches = Math.floor(elapsed / CHEESE_BATCH.seconds);
      building.cheeseElapsed = elapsed - batches * CHEESE_BATCH.seconds;
      if (batches) creditResource(world.sides[building.side], 'food', batches * CHEESE_BATCH.food);
    }
    if (building.queue.length === 0) continue;
    const item = building.queue[0];
    item.remaining -= dt;
    if (item.remaining <= 0) {
      building.queue.shift();
      spawnFromQueue(world, building, item.type);
    }
  }
}

function updatePrintQueues(world, dt) {
  for (const building of world.buildings) {
    building.printQueue ||= [];
    if (!building.alive || !building.complete || building.printQueue.length === 0) continue;
    const item = building.printQueue[0];
    item.remaining -= dt;
    if (item.remaining > 0) continue;
    building.printQueue.shift();
    completePrintedModel(world, building, item.type);
  }
}

// Preserve world order for equal-distance ties. A standalone economy update
// or a fresh production batch may have units outside the step's snapshot.
function nearbyUnits(world, grid, building, range) {
  if (!grid) return world.units;
  const indices = [];
  grid.forEach(building.x, building.y, range, i => indices.push(i), building.side);
  indices.sort((a, b) => a - b);
  return indices.map(i => world.active[i]);
}

function updateTowers(world, dt, grid) {
  if (isPeaceTime(world)) return;
  for (const tower of world.buildings) {
    if (!tower.alive || !tower.complete || tower.type !== 'tower') continue;
    const def = BUILDING_TYPES.tower;
    tower.fireT = Math.max(0, (tower.fireT || 0) - dt);
    tower.reload -= dt;
    if (tower.reload > 0) continue;
    let target = null;
    let best = def.range;
    for (const unit of nearbyUnits(world, grid, tower, def.range)) {
      if (!unit.alive || !areHostileSides(world, tower.side, unit.side)) continue;
      const d = Math.hypot(unit.x - tower.x, unit.y - tower.y);
      if (d <= best) { best = d; target = unit; }
    }
    if (!target) continue;

    const dx = target.x - tower.x;
    const dy = target.y - tower.y;
    const distance = Math.max(1, Math.hypot(dx, dy));
    const nx = dx / distance;
    const ny = dy / distance;
    const hit = Math.random() < def.accuracy;
    const scatter = hit ? 0 : 18 + distance * 0.035;
    const scatterAngle = Math.random() * Math.PI * 2;
    const muzzleReach = 11 * (def.visualScale || 1);
    const muzzleHeight = tower.h * 1.05 * (def.visualScale || 1);
    const sx = tower.x + nx * muzzleReach;
    const sy = tower.y - muzzleHeight + ny * 5;
    const tx = target.x + Math.cos(scatterAngle) * scatter;
    const ty = target.y + Math.sin(scatterAngle) * scatter;
    const flightDistance = Math.hypot(tx - sx, ty - sy);

    tower.reload = def.reload;
    tower.fireT = 0.28;
    tower.aimAngle = Math.atan2(dy, dx);
    sfx.towerShot(tower.x);
    world.projectiles.push({
      kind: 'tower', sx, sy, x: sx, y: sy, px: sx, py: sy,
      tx, ty, t: 0,
      dur: Math.min(1.05, Math.max(0.45, flightDistance / 390)),
      arc: Math.min(72, Math.max(24, flightDistance * 0.18)),
      dmg: def.attack, splash: 0, hit, target, attackerId: tower.id,
    });
  }
}

function nearestEnemyUnitsInRange(world, building, range, limit, grid) {
  const targets = [];
  for (const unit of nearbyUnits(world, grid, building, range)) {
    if (!unit.alive || !areHostileSides(world, building.side, unit.side)) continue;
    const distance = Math.hypot(unit.x - building.x, unit.y - building.y);
    if (distance > range) continue;
    targets.push({ unit, distance });
    targets.sort((a, b) => a.distance - b.distance);
    if (targets.length > limit) targets.pop();
  }
  return targets;
}

// British guns fire in sequence. Save the next port on the building, so a
// save mid-volley needs no timers or references to units that may have died.
const CASTLE_SHOT_INTERVAL = 0.2;
const CASTLE_PORTS = [[-54, -70], [0, -86], [54, -70]];

function fireCastleShot(world, castle, def, target, index, english) {
  // The English facade stays upright as the map rotates. Its port is resolved
  // by the renderer, leaving flight time and impact independent of the camera.
  const [offsetX, offsetY] = CASTLE_PORTS[index % CASTLE_PORTS.length];
  const sx = english ? castle.x : castle.x + offsetX;
  const sy = english ? castle.y : castle.y + offsetY;
  const scatterRadius = Math.min(def.splash * 0.45, 4 + target.distance * 0.018);
  const scatterDistance = Math.random() * scatterRadius;
  const scatterAngle = Math.random() * Math.PI * 2;
  const tx = target.unit.x + Math.cos(scatterAngle) * scatterDistance;
  const ty = target.unit.y + Math.sin(scatterAngle) * scatterDistance;
  const flightDistance = Math.hypot(tx - sx, ty - sy);
  world.projectiles.push({
    kind: 'castle', sx, sy, x: sx, y: sy, px: sx, py: sy,
    tx, ty, t: 0, attackerId: castle.id,
    ...(english ? { englishPort: index, castleRotation: castle.rotation || 0 } : {}),
    dur: Math.min(2, Math.max(0.5, flightDistance / 320)),
    arc: Math.min(96, Math.max(24, flightDistance * 0.16)),
    dmg: def.attack, splash: def.splash, target: target.unit,
  });
}

function updateCastles(world, dt, grid) {
  if (isPeaceTime(world)) return;
  const def = BUILDING_TYPES.castle;
  for (const building of world.buildings) {
    if (!building.alive || !building.complete || building.type !== 'castle') continue;
    const english = (building.nation || world.sides[building.side].nation) === 'england';
    building.reload = Math.max(0, building.reload - dt);
    const index = building.nextCastleShot || 0;
    if (index ? def.reload - building.reload < index * CASTLE_SHOT_INTERVAL : building.reload > 0) continue;

    // Recheck hostility and distance at each discharge, including after a load.
    const targets = nearestEnemyUnitsInRange(world, building, def.range, def.volley, grid);
    if (!targets.length) {
      building.nextCastleShot = 0;
      continue;
    }
    if (!index) building.reload = def.reload;
    const end = english ? index + 1 : def.volley;
    for (let i = index; i < end; i++) {
      fireCastleShot(world, building, def, targets[i % targets.length], i, english);
    }
    building.nextCastleShot = end < def.volley ? end : 0;
    sfx.cannonFire(building.x);
  }
}

export function stepEconomy(world, dt, grid = null) {
  const priorCount = world.units.length;
  updateWorkers(world, dt);
  completeGeneratedStations(world, createBuilding);
  updateBuildingProduction(world, dt);
  updateIncomeTelemetry(world, dt);
  updatePrintQueues(world, dt);
  if (world.units.length !== priorCount) grid = null;
  updateTowers(world, dt, grid);
  updateCastles(world, dt, grid);
}

export function onUnitKilled(world, unit) {
  const side = world.sides[unit.side];
  const definition = UNIT_TYPES[unit.unitType] || UNIT_TYPES[unit.type];
  side.population = Math.max(0, side.population - (definition.pop || 1));
}

export function onBuildingDestroyed(world, building) {
  world.navigationVersion = (world.navigationVersion || 0) + 1;
  const side = world.sides[building.side];
  side.buildingsLost++;
  const def = BUILDING_TYPES[building.type];
  if (def.popCap && building.complete) side.popCap = Math.max(0, side.popCap - def.popCap);
  for (const item of building.queue) {
    const unit = UNIT_TYPES[item.type];
    side.queuedPopulation = Math.max(0, side.queuedPopulation - (unit.pop || 1));
    refundResources(side, unit.cost, 0.5);
  }
  building.queue.length = 0;
  for (const item of building.printQueue || []) {
    const model = PRINTABLE_MODELS[item.type];
    if (model) refundResources(side, model.cost, 0.5);
  }
  if (building.printQueue) building.printQueue.length = 0;
  const removedFieldIds = new Set();
  if (building.type === 'mill') {
    for (const field of world.buildings) {
      if (!field.alive || field.type !== 'farm' || field.millId !== building.id) continue;
      field.alive = false;
      field.selected = false;
      removedFieldIds.add(field.id);
    }
    if (removedFieldIds.size) {
      world.events.push({
        side: building.side,
        text: `${removedFieldIds.size} attached field${removedFieldIds.size === 1 ? '' : 's'} lost with the Mill.`,
        tone: 'danger',
      });
    }
  }
  if (building.type === 'wall' || building.type === 'wall_short') {
    let removed = 0;
    for (const staircase of world.buildings) {
      if (!staircase.alive || staircase.type !== 'wall_stairs' || staircase.wallId !== building.id) continue;
      staircase.alive = false;
      staircase.selected = false;
      removed++;
    }
    if (removed) {
      world.events.push({
        side: building.side,
        text: `${removed} attached Stone Staircase${removed === 1 ? '' : 's'} collapsed with the wall.`,
        tone: 'danger',
      });
    }
  }
  for (const worker of world.units) {
    if (worker.job?.targetId === building.id || removedFieldIds.has(worker.job?.targetId)) {
      if (worker.job.kind === 'build' && worker.job.queue?.length
        && advanceBuildQueue(world, worker, building)) continue;
      if (worker.job.autoGather && worker.job.phase === 'deliver') continue;
      if (worker.job.autoGather) {
        seekResourceWork(world, worker);
        continue;
      }
      worker.job = null;
      worker.workAction = null;
      if (worker.state === 'work') worker.state = 'idle';
    }
  }
}

export function findNearestResource(world, x, y, resourceType, side = null) {
  let best = null;
  let bestDistance = Infinity;
  const candidates = world.resources.concat(world.buildings.filter(b => b.type === 'farm'));
  for (const target of candidates) {
    if (!target.alive || target.amount <= 0 || target.resourceType !== resourceType) continue;
    if (target.type === 'farm' && !isOperationalField(world, target)) continue;
    if (target.entityKind === 'building' && (!target.complete || (side !== null && target.side !== side))) continue;
    const distance = Math.hypot(target.x - x, target.y - y);
    if (distance < bestDistance) { best = target; bestDistance = distance; }
  }
  return best;
}

export function findEntityAt(world, x, y, sideFilter = null) {
  let best = null;
  let bestDistance = Infinity;
  for (const unit of world.units) {
    if (!unit.alive || unit.trainRide?.aboard || (sideFilter !== null && unit.side !== sideFilter)) continue;
    const distance = Math.hypot(unit.x - x, unit.y - y);
    if (distance <= unit.radius + 10 && distance < bestDistance) {
      best = unit; bestDistance = distance;
    }
  }
  for (const building of world.buildings) {
    if (!building.alive || (sideFilter !== null && building.side !== sideFilter)) continue;
    const distance = Math.hypot(building.x - x, building.y - y);
    const def = BUILDING_TYPES[building.type];
    const visualScale = def?.visualScale || 1;
    const contains = isFortificationType(building.type) || def?.wallAttachment
      ? pointInsideFortification(building, x, y, 8 + def.w * (visualScale - 1))
      : building.type === 'castle' && (building.nation || world.sides?.[building.side]?.nation) === 'ottoman'
      ? distance <= structureObstacleFrame(building).halfLength
      : distance <= Math.max(building.radius * visualScale, def.w * visualScale * 0.75);
    if (contains && distance < bestDistance + 20) {
      best = building; bestDistance = distance;
    }
  }
  return best;
}

export function findResourceAt(world, x, y) {
  let best = null;
  let bestDistance = Infinity;
  const targets = world.resources.concat(world.buildings.filter(building => {
    const def = BUILDING_TYPES[building.type];
    return building.type === 'farm' || def.workResources?.length;
  }));
  for (const target of targets) {
    const isWorkplace = target.entityKind === 'building'
      && BUILDING_TYPES[target.type]?.workResources?.length;
    if (!target.alive || (target.entityKind === 'building' && !target.complete)
      || (!isWorkplace && target.amount <= 0)) continue;
    if (target.type === 'farm' && !isOperationalField(world, target)) continue;
    const distance = Math.hypot(target.x - x, target.y - y);
    if (distance <= target.radius + 16 && distance < bestDistance) {
      best = target; bestDistance = distance;
    }
  }
  return best;
}
