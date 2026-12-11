// Shared stone-wall geometry for placement, hit testing, movement blocking and
// rendering. Fortifications use two board-aligned axes: a straight frontage and
// the oblique settlement depth axis. Keeping the math here prevents placement,
// simulation and art from quietly disagreeing about where a wall exists.

import { BUILDING_TYPES, WORLD, UNIT_TYPES } from './config.js';
import { MILITARY_ART_SPECS } from './gfx/art-assets.js';
import { clearUnitPath, findUnitPath, pointBlocksGround } from './navigation.js';

import {
  WALL_WALK_ELEVATION, GATE_WALK_ELEVATION, WALL_LANE_OFFSET, WALL_WALK_HALF_WIDTH, WALL_STAIR_GEOMETRY, stairLandingLength, GATE_PASSAGE_HALF_WIDTH, gateDrumFootprints,
} from './fortification-dimensions.js';
export {
  WALL_WALK_ELEVATION, GATE_WALK_ELEVATION, WALL_WALK_HALF_WIDTH, WALL_LANE_OFFSET, WALL_STAIR_GEOMETRY, stairLandingLength,
} from './fortification-dimensions.js';

export const FORTIFICATION_ORIENTATIONS = Object.freeze(['horizontal', 'diagonal']);
export const FORTIFICATION_SNAP_DISTANCE = 34;
export const FORTIFICATION_ENDPOINT_PICK_DISTANCE = 64;

/** Curtain segments that form the walkable wall run (full and short modules). */
export function isWallSegmentType(type) {
  return type === 'wall' || type === 'wall_short';
}
export const WALL_STAIR_ATTACH_DISTANCE = 80;
export const GATE_TRAVEL_SECONDS = 0.9;
export const WALL_ASCENT_SECONDS = 1.15;
export const GATE_PASSABLE_PROGRESS = 0.72;

const AXES = Object.freeze({
  horizontal: Object.freeze({ x: 1, y: 0 }),
  diagonal: Object.freeze({ x: 0.8320502943, y: 0.5547001962 }),
});

export function isFortificationType(type) {
  return Boolean(BUILDING_TYPES[type]?.fortification);
}

export function isGateOpen(building) {
  return building?.type === 'gate' && building.gateOpen !== false;
}

export function setGateOpen(world, building, open) {
  if (!world || !building?.alive || !building.complete || building.type !== 'gate') {
    return { ok: false, message: 'Select a completed friendly Stone Gate.' };
  }
  const next = Boolean(open);
  if (building.gateOpen === next) {
    return { ok: true, open: next, message: `Gate is already ${next ? 'open' : 'closed'}.` };
  }
  building.gateTransitionFrom = getGateOpenProgress(building, world.time);
  building.gateTransitionStartedAt = world.time;
  building.gateOpen = next;
  world.navigationVersion = (world.navigationVersion || 0) + 1;
  return {
    ok: true,
    open: next,
    message: next ? 'Stone Gate opened. Passage is clear.' : 'Stone Gate closed. Passage is barred.',
  };
}

export function toggleGate(world, building) {
  return setGateOpen(world, building, !isGateOpen(building));
}

export function getGateOpenProgress(building, worldTime) {
  const target = isGateOpen(building) ? 1 : 0;
  if (!Number.isFinite(building?.gateTransitionStartedAt)
      || !Number.isFinite(worldTime)) return target;
  const elapsed = Math.max(0, worldTime - building.gateTransitionStartedAt);
  const t = Math.min(1, elapsed / GATE_TRAVEL_SECONDS);
  const eased = t * t * (3 - 2 * t);
  const from = Number.isFinite(building.gateTransitionFrom)
    ? Math.max(0, Math.min(1, building.gateTransitionFrom))
    : 1 - target;
  return from + (target - from) * eased;
}

export function isGatePassable(building, worldTime) {
  return building?.type === 'gate'
    && getGateOpenProgress(building, worldTime) >= GATE_PASSABLE_PROGRESS;
}

export function normalizeFortificationOrientation(orientation) {
  if (Number.isFinite(orientation)) {
    let angle = orientation % (Math.PI * 2);
    if (angle <= -Math.PI) angle += Math.PI * 2;
    if (angle > Math.PI) angle -= Math.PI * 2;
    return angle;
  }
  return orientation === 'diagonal' ? 'diagonal' : 'horizontal';
}

export function rotateFortificationOrientation(orientation) {
  if (Number.isFinite(orientation)) return normalizeFortificationOrientation(orientation + Math.PI / 4);
  return normalizeFortificationOrientation(orientation) === 'horizontal' ? 'diagonal' : 'horizontal';
}

export function fortificationAxis(orientation) {
  const normalized = normalizeFortificationOrientation(orientation);
  if (Number.isFinite(normalized)) return { x: Math.cos(normalized), y: Math.sin(normalized) };
  const axis = AXES[normalized];
  return { x: axis.x, y: axis.y };
}

export function fortificationFrame(type, x, y, orientation, padding = 0, width) {
  const def = BUILDING_TYPES[type];
  if (!def?.fortification && !def?.wallAttachment) return null;
  const axis = fortificationAxis(orientation);
  const normal = { x: -axis.y, y: axis.x };
  return {
    x,
    y,
    axis,
    normal,
    halfLength: (width ?? def.w) * 0.5 + padding,
    halfThickness: def.h * 0.5 + padding,
  };
}

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

function isCompletedWallWalkSegment(entity, side = null) {
  return Boolean(entity?.alive && entity.complete
    && (isWallSegmentType(entity.type) || entity.type === 'gate')
    && (side === null || entity.side === side));
}

// The host coordinate is authoritative when reloading a staircase from a
// narrower wall kit. World position and tread contacts are derived from it.
function stairPlacement(host, along, side, parallelStair) {
  const frame = fortificationFrame(host.type, host.x, host.y, host.orientation, 0, host.w);
  // Leave the two placement tolerances clear at a shared end socket.
  const { width, run, landingInset } = WALL_STAIR_GEOMETRY;
  const limit = Math.max(0, frame.halfLength - (parallelStair ? run : width) / 2 - 2);
  const stairAlong = clamp(along, -limit, limit);
  const across = side * (frame.halfThickness + (parallelStair ? width / 2 : run / 2 - landingInset));
  return {
    x: host.x + frame.axis.x * stairAlong + frame.normal.x * across,
    y: host.y + frame.axis.y * stairAlong + frame.normal.y * across,
    orientation: parallelStair ? Math.atan2(frame.normal.y, frame.normal.x) : host.orientation,
    parallelStair, wallId: host.id, stairSide: side, stairAlong, snappedToId: host.id,
  };
}

export function normalizeFortificationGeometry(world) {
  const buildings = world.buildings || [];
  const byId = new Map(buildings.map(b => [b.id, b]));
  const movedStairs = new Map();
  const resized = new Set();
  for (const b of buildings) {
    if (!isFortificationType(b.type) && b.type !== 'wall_stairs') continue;
    const def = BUILDING_TYPES[b.type];
    if (b.h === def.h) continue;
    resized.add(b.id);
    b.h = def.h;
    b.radius = Math.ceil(Math.hypot(b.w || def.w, b.h) / 2);
    const host = b.type === 'wall_stairs' && byId.get(b.wallId);
    if (host && isWallSegmentType(host.type)) {
      Object.assign(b, stairPlacement(host, b.stairAlong || 0, b.stairSide === -1 ? -1 : 1, !!b.parallelStair));
      movedStairs.set(b.id, b);
    }
  }
  if (!resized.size) return;
  for (const unit of world.units || []) {
    const assignment = unit.wallMount || unit.wallOrder;
    if (assignment && resized.has(assignment.wallId)) {
      const slot = wallSlot(byId.get(assignment.wallId), assignment.slotIndex, unit.radius);
      if (slot) {
        Object.assign(assignment, slot);
        if (unit.wallMount && !unit.wallTravel) {
          unit.x = unit.px = slot.x; unit.y = unit.py = slot.y;
          unit.wallElevation = slot.elevation;
        }
        if (unit.wallTravel && !unit.wallTravel.descending) {
          const last = unit.wallTravel.points?.at(-1);
          if (last?.wallId === slot.wallId) Object.assign(last, slot);
        }
      }
    }
    const stair = movedStairs.get(unit.wallOrder?.stairId);
    if (stair && !unit.wallTravel) {
      const foot = stairFoot(stair);
      if (Number.isFinite(unit.wallOrder.approachX)) {
        unit.wallOrder.approachX = foot.x;
        unit.wallOrder.approachY = foot.y;
        unit.orderX = foot.x; unit.orderY = foot.y;
      }
      if (unit.wallAscent) {
        unit.wallAscent.footX = foot.x; unit.wallAscent.footY = foot.y;
      }
    }
    if (unit.wallTravel?.descending) {
      const points = unit.wallTravel.points || [];
      const last = points[points.length - 1];
      const exit = movedStairs.get(last?.wallId);
      if (exit) Object.assign(last, stairFoot(exit));
    }
  }
}

export function resolveWallStairAttachment(world, side, x, y) {
  const stairDef = BUILDING_TYPES.wall_stairs;
  let best = null;
  let bestDistance = WALL_STAIR_ATTACH_DISTANCE;

  for (const wall of world.buildings) {
    if (!isCompletedWallWalkSegment(wall, side) || !isWallSegmentType(wall.type)) continue;
    const frame = fortificationFrame(wall.type, wall.x, wall.y, wall.orientation, 0, wall.w);
    if (frame.halfLength * 2 < stairDef.w) continue;
    const local = pointLocal(frame, x, y);
    const reference = interiorReferencePoint(world, side, wall);
    const referenceAcross = (reference.x - frame.x) * frame.normal.x
      + (reference.y - frame.y) * frame.normal.y;
    const sideSign = referenceAcross < 0 ? -1 : 1;
    const parallel = frame.halfLength * 2 >= WALL_STAIR_GEOMETRY.run + 4;
    const placement = stairPlacement(wall, local.along, sideSign, parallel);
    const distance = Math.hypot(placement.x - x, placement.y - y);
    if (distance > bestDistance) continue;

    const duplicate = world.buildings.some(building => building.alive
      && building.type === 'wall_stairs' && building.wallId === wall.id
      && Math.abs((building.stairAlong || 0) - placement.stairAlong) < stairDef.w);
    if (duplicate) continue;
    bestDistance = distance;
    best = placement;
  }
  return best;
}

function interiorReferencePoint(world, side, wall) {
  const townCenterId = world.sides?.[side]?.townCenterId;
  const townCenter = world.buildings.find(building => building.alive && building.side === side
    && building.type === 'town_center' && (building.id === townCenterId || townCenterId == null));
  if (townCenter) return townCenter;
  const settlementBuilding = world.buildings.filter(building => building.alive
    && building.side === side && !isFortificationType(building.type)
    && !BUILDING_TYPES[building.type]?.wallAttachment)
    .sort((left, right) => Math.hypot(left.x - wall.x, left.y - wall.y)
      - Math.hypot(right.x - wall.x, right.y - wall.y))[0];
  if (settlementBuilding) return settlementBuilding;
  return {
    x: side === 0 ? WORLD.w * 0.2 : WORLD.w * 0.8,
    y: WORLD.h * 0.5,
  };
}

export function fortificationInteriorSide(world, building) {
  if (!world || !building) return building?.stairSide === -1 ? -1 : 1;
  const axis = fortificationAxis(building.orientation);
  const normal = { x: -axis.y, y: axis.x };
  const reference = interiorReferencePoint(world, building.side, building);
  const across = (reference.x - building.x) * normal.x
    + (reference.y - building.y) * normal.y;
  return across < 0 ? -1 : 1;
}

// Each edge stores the actual shared socket. A route turns there instead of
// cutting across the courtyard when a wall bends or branches.
function wallNetwork(world, start) {
  const parents = new Map([[start.id, null]]);
  const segments = [start];
  const candidates = world.buildings.filter(b => isCompletedWallWalkSegment(b, start.side));
  for (let i = 0; i < segments.length; i++) {
    const from = segments[i];
    const ends = fortificationEndpoints(from);
    for (const next of candidates) {
      if (parents.has(next.id)) continue;
      const junction = fortificationEndpoints(next).find(p =>
        ends.some(q => Math.hypot(p.x - q.x, p.y - q.y) <= 3.5));
      if (!junction) continue;
      parents.set(next.id, { from, junction });
      segments.push(next);
    }
  }
  return { parents, segments };
}

export function gateDeckElevation(halfLength, along) {
  const rise = clamp((halfLength - Math.abs(along)) / Math.max(1, halfLength - 32), 0, 1);
  return WALL_WALK_ELEVATION + rise * (GATE_WALK_ELEVATION - WALL_WALK_ELEVATION);
}

export function deckHeight(segment, along) {
  return segment.type === 'gate'
    ? gateDeckElevation((segment.w || BUILDING_TYPES.gate.w) / 2, along) : WALL_WALK_ELEVATION;
}

function deckRoute(world, fromWall, fromPoint, toWall, destination, lane = 0) {
  if (!isCompletedWallWalkSegment(fromWall) || !isCompletedWallWalkSegment(toWall, fromWall.side)) return null;
  const { parents } = wallNetwork(world, fromWall);
  if (!parents.has(toWall.id)) return null;
  const legs = [{ segment: toWall, end: destination }];
  for (let id = toWall.id; id !== fromWall.id;) {
    const { from, junction } = parents.get(id);
    const nextAxis = fortificationAxis(legs.at(-1).segment.orientation);
    legs.push({ segment: from, end: junction, nextAxis });
    id = from.id;
  }
  let point = fromPoint;
  const route = [];
  for (const { segment, end, nextAxis } of legs.reverse()) {
    const frame = fortificationFrame(segment.type, segment.x, segment.y, segment.orientation, 0, segment.w);
    const begin = pointLocal(frame, point.x, point.y).along;
    const finish = pointLocal(frame, end.x, end.y).along;
    const stations = segment.type === 'gate' ? (begin < finish ? [-32, 32] : [32, -32]) : lane ? [0] : [];
    for (const along of stations) {
      if ((along - begin) * (along - finish) >= 0) continue;
      route.push({ x: segment.x + frame.axis.x * along + frame.normal.x * lane,
        y: segment.y + frame.axis.y * along + frame.normal.y * lane,
        elevation: deckHeight(segment, along), wallId: segment.id });
    }
    const straight = nextAxis && frame.axis.x * nextAxis.x + frame.axis.y * nextAxis.y > 0.995;
    const offset = straight ? lane : 0;
    point = { x: end.x + frame.normal.x * offset, y: end.y + frame.normal.y * offset,
      elevation: deckHeight(segment, finish), wallId: segment.id };
    route.push(point);
  }
  return route;
}

/** Lane contacts on the sloped flight, from the foot (0) to the wall landing (1).
 * Lateral is measured across the flight. Its sign is independent of
 * which side of the wall faces the settlement. */
export function wallStairPoint(stair, host, progress, lateral = 0) {
  const axis = fortificationAxis(stair.orientation);
  const t = clamp(progress, 0, 1);
  const across = (stair.stairSide === -1 ? -1 : 1) * WALL_STAIR_GEOMETRY.run * (0.5 - t);
  const along = clamp(lateral, -WALL_STAIR_GEOMETRY.clearHalfWidth, WALL_STAIR_GEOMETRY.clearHalfWidth);
  return {
    x: stair.x + axis.x * along - axis.y * across,
    y: stair.y + axis.y * along + axis.x * across,
    elevation: WALL_WALK_ELEVATION * Math.min(1, t * WALL_STAIR_GEOMETRY.run
      / (WALL_STAIR_GEOMETRY.run - stairLandingLength(stair))),
    wallId: t === 1 ? host?.id ?? stair.wallId : stair.id,
  };
}

// Both routes cross the same gap in the kerb. A parallel flight turns on its
// level landing before crossing onto the deck, in either direction of travel.
export function stairOpening(stair) {
  const side = stair.stairSide === -1 ? -1 : 1;
  const { width, run } = WALL_STAIR_GEOMETRY;
  const halfWidth = stair.parallelStair ? stairLandingLength(stair) / 2 : width / 2;
  const along = (stair.stairAlong || 0) + (stair.parallelStair ? side * (run / 2 - halfWidth) : 0);
  return { side, along, halfWidth };
}

function stairTurnProgress(stair, lane) {
  if (!stair.parallelStair) return 1;
  // Stagger the two turning points so the files stay apart through the turn.
  const fromEnd = stairLandingLength(stair) / 2 + clamp(lane, -8, 8) * 0.72;
  return 1 - fromEnd / WALL_STAIR_GEOMETRY.run;
}

function stairTurn(stair, host, lane) {
  const progress = stairTurnProgress(stair, lane);
  return wallStairPoint(stair, host, progress, lane);
}

export function wallStairExit(stair, host, lane = 0) {
  const point = stairTurn(stair, host, lane);
  if (!stair.parallelStair) return point;
  const axis = fortificationAxis(stair.orientation);
  const offset = -stair.stairSide * (WALL_STAIR_GEOMETRY.width / 2 + WALL_STAIR_GEOMETRY.landingInset) - lane;
  return { x: point.x + axis.x * offset, y: point.y + axis.y * offset,
    elevation: WALL_WALK_ELEVATION, wallId: host?.id ?? stair.wallId };
}

function stairFoot(stair) { return wallStairPoint(stair, null, 0); }

function wallWalkTarget(world, target) {
  if (!target?.alive || !target.complete) return null;
  if (isWallSegmentType(target.type) || target.type === 'gate') return target;
  if (target.type !== 'wall_stairs') return null;
  return world.buildings.find(b => b.id === target.wallId && isCompletedWallWalkSegment(b, target.side)) || null;
}

export function wallSlotCount(segment) {
  if (segment.type === 'gate') return 8;
  const width = segment.w ?? BUILDING_TYPES[segment.type].w;
  // The two lanes each need one standing position even on a narrow infill.
  return 2 * Math.min(segment.type === 'wall_short' ? 2 : 5, 1 + Math.floor(Math.max(0, width - 32.5) / 11));
}

/** Original save indices retain their along-wall ordering in the near row. */
export function wallSlot(segment, slotIndex, radius = 5) {
  const count = wallSlotCount(segment);
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= count) return null;
  const frame = fortificationFrame(segment.type, segment.x, segment.y, segment.orientation, 0, segment.w);
  const columns = count / 2, column = slotIndex % columns;
  // The end clearance accommodates a second row turning around a right-angle
  // corner. The short filler still takes two 10-unit-wide foot soldiers abreast.
  const spread = Math.max(0, frame.halfLength - 16.25);
  const along = columns === 1 ? 0 : spread * (2 * column / (columns - 1) - 1);
  const lane = Math.min(WALL_LANE_OFFSET, WALL_WALK_HALF_WIDTH - radius - 1);
  const across = slotIndex < columns ? -lane : lane;
  return {
    wallId: segment.id, slotIndex, along, across,
    x: segment.x + frame.axis.x * along + frame.normal.x * across,
    y: segment.y + frame.axis.y * along + frame.normal.y * across,
    elevation: deckHeight(segment, along),
  };
}

function wallWalkSlots(segments, start, radius) {
  const connected = segments.slice();
  connected.sort((left, right) => {
    if (left.id === start.id) return -1;
    if (right.id === start.id) return 1;
    return Math.hypot(left.x - start.x, left.y - start.y)
      - Math.hypot(right.x - start.x, right.y - start.y);
  });
  const slots = [];
  for (const segment of connected) {
    const count = wallSlotCount(segment);
    for (let slotIndex = 0; slotIndex < count; slotIndex++) {
      slots.push(wallSlot(segment, slotIndex, radius));
    }
  }
  return slots;
}

function accessStairs(world, segments) {
  const segmentIds = new Set(segments.map(segment => segment.id));
  return world.buildings.filter(building => building.alive && building.complete
    && building.type === 'wall_stairs' && building.side === segments[0]?.side && segmentIds.has(building.wallId));
}

function wallAssignmentKey(assignment) {
  return `${assignment.wallId}:${assignment.slotIndex}`;
}

// Mounted units and artillery need room for the horse and gun carriage.
function deckClearance(radius) {
  if (radius >= UNIT_TYPES.gun.radius) return MILITARY_ART_SPECS.gun.baseRadiusX;
  if (radius >= UNIT_TYPES.cav.radius) return MILITARY_ART_SPECS.cav.baseRadiusX;
  return radius;
}

function freeWallPosition(candidate, occupied, radius, previousKey) {
  const key = wallAssignmentKey(candidate);
  if (occupied.has(key) && key !== previousKey) return false;
  // The two ranks of an acute corner can approach one another across a seam.
  // Distinct module/slot identifiers alone cannot guarantee clearance there.
  for (const [claim, position] of occupied) {
    const spacing = deckClearance(radius) + deckClearance(position.radius) + 1;
    if (claim !== previousKey && Math.hypot(candidate.x - position.x, candidate.y - position.y) < spacing) return false;
  }
  return true;
}

export function canOccupyWall(unit) {
  return Boolean(unit && UNIT_TYPES[unit.unitType || unit.type]);
}

function wallSupport(world, unit) {
  const id = unit.wallTravel?.points[unit.wallTravel.index]?.wallId ?? unit.wallMount?.wallId;
  return world.buildings.find(b => b.id === id && isCompletedWallWalkSegment(b, unit.side));
}

function groundAccess(world, unit, stairs, preferred, lane) {
  // A nearby flight may be on the far side of a sealed wall. Verify its foot
  // with the same clearance and route planner used by a normal march.
  const candidates = stairs.map(stair => {
    const foot = wallStairPoint(stair, null, 0, lane);
    const atStair = !stair.parallelStair && Math.hypot(unit.x - stair.x, unit.y - stair.y) <= 11;
    const approach = atStair ? { x: unit.x, y: unit.y } : foot;
    return { stair, approach, distance: Math.hypot(approach.x - unit.x, approach.y - unit.y) };
  });
  candidates.sort((a, b) => Number(b.stair === preferred) - Number(a.stair === preferred)
    || a.distance - b.distance);
  for (const candidate of candidates) {
    const { approach, distance } = candidate;
    if (distance <= 5.5) return candidate;
    const path = findUnitPath(world, unit.x, unit.y, approach.x, approach.y, (unit.radius || 5) + 2);
    const end = path.at(-1);
    if (end && Math.hypot(end.x - approach.x, end.y - approach.y) <= 5.5) return { ...candidate, path };
  }
  return null;
}

// Waiting orders live on their units so death, cancellation and save/load
// use the same lifetime as a reservation. Tickets preserve command order.
function waitingAt(world, stairId, except) {
  return world.units.filter(u => u !== except && u.alive && u.wallOrder?.ticket != null
    && u.wallOrder.stairId === stairId);
}

function waitingSpot(world, unit, stair, others, ticket) {
  const foot = stairFoot(stair);
  const axis = fortificationAxis(stair.orientation);
  const side = stair.stairSide || 1;
  // Eight-deep files keep long queues near the entrance. Each file leaves
  // a passage from the front of the line to the first tread.
  const first = others.reduce((index, other) => other.wallOrder.ticket < ticket
    ? Math.max(index, (other.wallOrder.waitIndex ?? -1) + 1) : index, 0);
  for (let i = first; i < first + others.length + 96; i++) {
    const file = Math.floor(i / 8);
    const along = (file % 2 ? 1 : -1) * Math.ceil(file / 2) * 80;
    const back = (i % 8 + 1) * 32 * side;
    const x = foot.x + axis.x * along - axis.y * back;
    const y = foot.y + axis.y * along + axis.x * back;
    if (pointBlocksGround(world, x, y, unit.radius + 2)
      || others.some(other => Math.hypot(x - other.wallOrder.x, y - other.wallOrder.y)
        < Math.max(30, deckClearance(unit.radius) + deckClearance(other.radius) + 3))) continue;
    if (unit.wallOrder?.ticket === ticket && unit.wallOrder.x === x && unit.wallOrder.y === y
      && (Number.isFinite(unit.orderX) || Math.hypot(unit.x - x, unit.y - y) <= 6)) return { x, y, i };
    const path = findUnitPath(world, unit.x, unit.y, x, y, unit.radius + 2);
    if (path.length && Math.hypot(path.at(-1).x - x, path.at(-1).y - y) < 1) return { x, y, i, path };
  }
  return null;
}

export function assignInfantryToWall(world, units, target, point = null, retry = false) {
  const start = wallWalkTarget(world, target);
  if (!start || !units.some(unit => unit.alive && unit.side === start.side)) {
    return { assigned: 0, queued: 0, capacity: 0, message: 'Choose a completed friendly wall or staircase.' };
  }
  const { segments } = wallNetwork(world, start);
  const stairs = accessStairs(world, segments);
  const supports = new Map(segments.map(wall => [wall.id, wall]));
  const occupied = new Map();
  for (const unit of world.units) {
    const assignment = unit.wallMount || unit.wallOrder;
    const support = assignment && supports.get(assignment.wallId);
    if (!unit.alive || !support) continue;
    const position = wallSlot(support, assignment.slotIndex, unit.radius);
    if (position) occupied.set(wallAssignmentKey(assignment), { ...position, radius: unit.radius || 5 });
  }
  const slotsByRadius = new Map();
  const slotsFor = radius => {
    if (!slotsByRadius.has(radius)) slotsByRadius.set(radius, wallWalkSlots(segments, start, radius));
    return slotsByRadius.get(radius);
  };
  const eligible = units.filter(unit => unit.alive && unit.side === start.side && canOccupyWall(unit)
    && unit.state !== 'flee');
  let assigned = 0, queued = 0, unreachable = false;
  for (const unit of eligible) {
    const current = wallSupport(world, unit);
    const currentConnected = current && segments.includes(current);
    const currentStair = world.buildings.find(b => b.id === unit.wallOrder?.stairId);
    const ascendingHere = unit.wallAscent && stairs.includes(currentStair);
    const previous = unit.wallMount || unit.wallOrder;
    const previousKey = previous && wallAssignmentKey(previous);
    const aim = point && Number.isFinite(point.x) && Number.isFinite(point.y) ? point : unit;
    const radius = unit.radius || 5;
    let slot = null;
    for (const candidate of slotsFor(radius)) {
      if (!freeWallPosition(candidate, occupied, radius, previousKey)) continue;
      if (slot && slot.wallId !== candidate.wallId) break;
      if (!slot || Math.hypot(candidate.x - aim.x, candidate.y - aim.y)
        < Math.hypot(slot.x - aim.x, slot.y - aim.y)) slot = candidate;
    }
    if (!slot && (retry || currentConnected || ascendingHere)) continue;
    const laneWidth = Math.min(WALL_LANE_OFFSET, WALL_STAIR_GEOMETRY.clearHalfWidth - radius);
    const lane = previous?.walkLane ?? (eligible.length > 1 ? (assigned % 2 ? laneWidth : -laneWidth) : 0);
    let access;
    if (currentConnected || ascendingHere) {
      const stair = ascendingHere ? currentStair : stairs.find(b => b.id === previous?.stairId) || stairs[0];
      access = { stair, approach: stair ? stairFoot(stair) : unit };
    } else {
      // A new wall across the courtyard is a fresh ground order after descent.
      // Plan from the exit foot in this case, never through the masonry below.
      const elevated = unit.wallAscent || unit.wallTravel || unit.wallMount;
      let descent = null;
      if (elevated) {
        descent = unit.wallTravel?.descending ? unit.wallTravel : descentRoute(world, unit, target);
        if (!descent) { unreachable = true; continue; }
      }
      const from = descent ? { ...unit, ...descent.points.at(-1) } : unit;
      access = groundAccess(world, from, stairs, retry ? currentStair : target.type === 'wall_stairs' ? target : null, lane);
      if (!access) { unreachable = true; continue; }
      unit.wallTravel = descent;
      unit.wallAscent = null;
    }
    if (currentConnected) {
      const destination = segments.find(w => w.id === slot.wallId);
      unit.wallTravel = { points: deckRoute(world, current, unit, destination, slot, lane), index: 0 };
    }
    if (previousKey) occupied.delete(previousKey);
    const waiting = access.stair && !currentConnected && !ascendingHere
      ? waitingAt(world, access.stair.id, unit) : [];
    // A gun gets the first vacancy large enough for its carriage. Until
    // then, an infantryman can still occupy a narrow gap between posts.
    const earlier = waiting.filter(other => !retry || other.wallOrder.ticket < previous.ticket);
    const waitingSizes = new Set(earlier.map(other => other.radius || 5));
    const behindQueue = slot && previous?.slotIndex == null && [...waitingSizes].some(size =>
      slotsFor(size).some(post => freeWallPosition(post, occupied, size)));
    if (retry && behindQueue) continue;
    let order;
    if (!slot || behindQueue) {
      const ticket = waiting.reduce((last, waiter) => Math.max(last, waiter.wallOrder.ticket), 0) + 1;
      const spot = waitingSpot(world, unit, access.stair, waiting, ticket);
      const position = spot || { x: unit.x, y: unit.y };
      order = { wallId: start.id, stairId: access.stair.id, ticket, waitIndex: spot?.i, x: position.x, y: position.y,
        aimX: aim.x, aimY: aim.y, retryAt: (world.time || 0) + 0.5 };
      access.approach = position;
      access.path = spot?.path;
      queued++;
    } else {
      occupied.set(wallAssignmentKey(slot), { ...slot, radius });
      const segment = supports.get(slot.wallId);
      const outwardX = fortificationAxis(segment.orientation).y * fortificationInteriorSide(world, segment);
      const facing = Math.abs(outwardX) > 0.1 ? Math.sign(outwardX) : unit.side === 0 ? 1 : -1;
      order = { ...slot, facing, walkLane: lane, stairId: access.stair?.id ?? previous?.stairId,
        approachX: access.approach.x, approachY: access.approach.y };
      assigned++;
    }
    unit.wallMount = null;
    unit.wallCommand = null;
    unit.wallExitVersion = null;
    unit.wallOrder = order;
    clearUnitPath(unit);
    if (access.path && !unit.wallTravel) {
      unit.navigationPath = access.path;
      unit.navigationVersion = world.navigationVersion;
      unit.navigationGoalX = access.approach.x;
      unit.navigationGoalY = access.approach.y;
    }
    unit.orderX = access.approach.x;
    unit.orderY = access.approach.y;
    unit.orderTarget = null;
    unit.target = null;
    if (unit.type === 'villager') {
      unit.job = null;
      unit.workAction = null;
    }
    unit.state = 'move';
  }
  const capacity = !assigned && !stairs.length ? 0
    : assigned + wallWalkSlots(segments, start, 5).filter(slot => freeWallPosition(slot, occupied, 5)).length;
  const message = queued ? `${assigned} ordered onto the wall, ${queued} waiting at the stairs.`
    : assigned ? `${assigned} unit${assigned === 1 ? '' : 's'} ordered to the wall walk.`
    : !stairs.length ? 'Build and complete a Stone Staircase on this wall first.'
    : unreachable ? 'The selected units cannot reach a staircase on this wall.'
    : !eligible.length ? 'Select units to use the wall walk.'
    : 'That wall walk has no open positions.';
  return { assigned, queued, capacity, message };
}

// Preserve the existing scenario and save-test API.
export const assignMusketeersToWall = assignInfantryToWall;

function finishMount(unit) {
  unit.wallMount = unit.wallOrder;
  if (unit.wallMount.facing) unit.visualFacing = unit.facing = unit.wallMount.facing;
  unit.wallOrder = null;
  unit.wallAscent = null;
  unit.wallTravel = null;
  unit.orderX = NaN;
  unit.orderY = NaN;
  unit.state = 'wall';
  unit.moving = false;
  return 'mounted';
}

function followDeck(world, unit, dt) {
  const travel = unit.wallTravel;
  let distance = Math.max(0, dt) * (unit.speed || 46);
  while (travel.index < travel.points.length) {
    const end = travel.points[travel.index];
    const support = world.buildings.find(b => b.id === end.wallId);
    if (!support?.alive || !support.complete || support.side !== unit.side) {
      dismountWallUnit(world, unit);
      return 'dismounted';
    }
    const dx = end.x - unit.x, dy = end.y - unit.y;
    const dz = end.elevation - (unit.wallElevation || 0);
    const length = Math.hypot(dx, dy, dz);
    const fraction = length > 0 ? Math.min(1, distance / length) : 1;
    unit.x += dx * fraction;
    unit.y += dy * fraction;
    unit.wallElevation = (unit.wallElevation || 0) + dz * fraction;
    if (Math.abs(dx) > 0.1) unit.facing = Math.sign(dx);
    unit.moving = true;
    if (fraction < 1) return 'walking';
    distance -= length;
    travel.index++;
  }
  if (!travel.descending) return finishMount(unit);
  unit.wallTravel = null;
  unit.wallElevation = 0;
  clearUnitPath(unit);
  if (unit.state === 'wall') unit.state = Number.isFinite(unit.orderX) ? 'move' : 'idle';
  return 'dismounted';
}

export function updateWallAssignment(world, unit, dt = Infinity) {
  if (unit.wallExitVersion != null && unit.wallExitVersion !== (world.navigationVersion || 0)) {
    dismountWallUnits(world, [unit], unit.orderTarget || { x: unit.orderX, y: unit.orderY });
  }
  if (unit.wallCommand) {
    const command = unit.wallCommand;
    unit.wallCommand = null;
    if (command === 'halt') {
      unit.wallExitVersion = null;
      if ((unit.wallTravel && wallSupport(world, unit)) || unit.wallAscent) {
        const support = wallSupport(world, unit)
          || world.buildings.find(b => b.id === unit.wallOrder?.stairId);
        if (support) assignInfantryToWall(world, [unit], support, unit);
      } else if (!unit.wallMount && !unit.wallTravel) dismountWallUnit(world, unit);
    } else {
      const target = unit.orderTarget;
      const canShoot = command === 'attack' && unit.wallMount && target && unit.range > 0
        && Math.hypot(target.x - unit.x, target.y - unit.y) <= unit.range + (target.radius || 0);
      if (!canShoot) dismountWallUnits(world, [unit], target || { x: unit.orderX, y: unit.orderY });
    }
  }
  if (unit.wallTravel) return followDeck(world, unit, dt);
  if (unit.wallMount) {
    const wall = world.buildings.find(b => b.id === unit.wallMount.wallId);
    const slot = isCompletedWallWalkSegment(wall, unit.side) && wallSlot(wall, unit.wallMount.slotIndex, unit.radius);
    if (!slot) {
      dismountWallUnit(world, unit);
      return 'dismounted';
    }
    unit.x = slot.x;
    unit.y = slot.y;
    unit.wallElevation = slot.elevation;
    return 'mounted';
  }
  if (!unit.wallOrder) return 'none';
  const stair = world.buildings.find(b => b.id === unit.wallOrder.stairId);
  const host = world.buildings.find(b => b.id === stair?.wallId);
  const wall = world.buildings.find(b => b.id === unit.wallOrder.wallId);
  const order = unit.wallOrder;
  if (order.ticket != null && stair?.alive && stair.complete && isCompletedWallWalkSegment(host, unit.side)
    && isCompletedWallWalkSegment(wall, unit.side)) {
    if (world.time >= order.retryAt) {
      order.retryAt = world.time + 0.65;
      const waiting = waitingAt(world, stair.id, unit);
      if (!waiting.some(other => other.wallOrder.ticket < order.ticket && other.radius === unit.radius)) {
        assignInfantryToWall(world, [unit], wall, { x: order.aimX, y: order.aimY }, true);
      }
      if (unit.wallOrder === order) {
        const spot = waitingSpot(world, unit, stair, waiting, order.ticket);
        if (spot?.path) {
          order.waitIndex = spot.i;
          order.x = unit.orderX = spot.x;
          order.y = unit.orderY = spot.y;
          clearUnitPath(unit);
          unit.navigationPath = spot.path;
          unit.navigationVersion = world.navigationVersion;
          unit.navigationGoalX = spot.x;
          unit.navigationGoalY = spot.y;
        }
      }
    }
    return 'approaching';
  }
  const slot = isCompletedWallWalkSegment(wall, unit.side) && wallSlot(wall, unit.wallOrder.slotIndex, unit.radius);
  if (!stair?.alive || !stair.complete || !isCompletedWallWalkSegment(host, unit.side) || !slot) {
    dismountWallUnit(world, unit);
    unit.orderX = unit.orderY = NaN;
    return 'cancelled';
  }
  const approachX = unit.wallOrder.approachX ?? stair.x, approachY = unit.wallOrder.approachY ?? stair.y;
  if (!unit.wallAscent && Math.hypot(unit.x - approachX, unit.y - approachY) > 5.5) return 'approaching';
  const lane = unit.wallOrder.walkLane || 0;
  const landing = stairTurn(stair, host, lane);
  if (!unit.wallAscent) {
    // Two infantry files can climb abreast. Heavy units have the width of
    // the flight to themselves so a faster horse cannot pass through a gun.
    if (world.units.some(other => other !== unit && other.alive && other.wallAscent
      && other.wallOrder?.stairId === stair.id && Math.abs((other.wallOrder.walkLane || 0) - lane)
        < (other.radius || 5) + (unit.radius || 5) + 1)) return 'approaching';
    clearUnitPath(unit);
    unit.wallAscent = { elapsed: 0, footX: unit.x, footY: unit.y,
      duration: Math.max(WALL_ASCENT_SECONDS, Math.hypot(landing.x - unit.x, landing.y - unit.y,
        WALL_WALK_ELEVATION) / (unit.speed || 46)) };
  }
  const ascent = unit.wallAscent;
  const previous = ascent.elapsed;
  const duration = ascent.duration || WALL_ASCENT_SECONDS;
  ascent.elapsed = Math.min(duration, previous + Math.max(0, dt));
  const t = ascent.elapsed / duration;
  unit.x = ascent.footX + (landing.x - ascent.footX) * t;
  unit.y = ascent.footY + (landing.y - ascent.footY) * t;
  const turnFraction = stairTurnProgress(stair, lane);
  unit.wallElevation = wallStairPoint(stair, host, t * turnFraction).elevation;
  unit.moving = true;
  if (t < 1) return 'ascending';
  const exit = wallStairExit(stair, host, lane);
  const points = deckRoute(world, host, exit, wall, slot, lane);
  if (points && stair.parallelStair) points.unshift(exit);
  if (!points) {
    dismountWallUnit(world, unit);
    unit.orderX = unit.orderY = NaN;
    return 'cancelled';
  }
  unit.wallAscent = null;
  unit.wallTravel = { points, index: 0 };
  return followDeck(world, unit, dt - (ascent.elapsed - previous));
}

export function dismountWallUnit(world, unit) {
  const assignment = unit.wallMount || unit.wallOrder;
  const stair = assignment
    ? world.buildings.find(building => building.id === assignment.stairId) : null;
  if (stair && Math.hypot(unit.x - stair.x, unit.y - stair.y) < 65
    && (unit.wallMount || unit.wallAscent || unit.wallTravel)) {
    const frame = fortificationFrame(stair.type, stair.x, stair.y, stair.orientation, 0, stair.w);
    const side = stair.stairSide || 1;
    unit.x = stair.x + frame.normal.x * side * 8;
    unit.y = stair.y + frame.normal.y * side * 8;
    unit.px = unit.x;
    unit.py = unit.y;
  }
  unit.wallMount = null;
  unit.wallOrder = null;
  unit.wallAscent = null;
  unit.wallElevation = 0;
  unit.pWallElevation = 0;
  unit.wallTravel = null;
  unit.wallExitVersion = null;
  unit.wallCommand = null;
  if (unit.state === 'wall') unit.state = 'idle';
}

function descentRoute(world, unit, destination) {
  if (unit.wallTravel?.descending) return unit.wallTravel;
  const current = wallSupport(world, unit);
  const lane = (unit.wallMount || unit.wallOrder)?.walkLane || 0;
  const currentStair = world.buildings.find(b => b.id === unit.wallOrder?.stairId && b.alive && b.complete);
  const stairs = current ? accessStairs(world, wallNetwork(world, current).segments)
    : unit.wallAscent && currentStair ? [currentStair] : [];
  let best = null, bestCost = Infinity;
  for (const stair of stairs) {
    const host = world.buildings.find(b => b.id === stair.wallId && isCompletedWallWalkSegment(b, unit.side));
    if (!host) continue;
    const landing = wallStairExit(stair, host, lane);
    const points = current ? deckRoute(world, current, unit, host, landing, lane) : [];
    if (!points) continue;
    const foot = wallStairPoint(stair, host, 0, lane);
    const firstTread = 1 - stairLandingLength(stair) / WALL_STAIR_GEOMETRY.run;
    if (current && stair.parallelStair) points.push({ ...stairTurn(stair, host, lane), wallId: stair.id });
    if (current || unit.wallElevation >= WALL_WALK_ELEVATION) {
      points.push({ ...wallStairPoint(stair, host, firstTread, lane), wallId: stair.id });
    }
    points.push({ x: foot.x, y: foot.y, elevation: 0, wallId: stair.id });
    let from = unit;
    let cost = Number.isFinite(destination?.x) && Number.isFinite(destination?.y)
      ? Math.hypot(destination.x - foot.x, destination.y - foot.y) : 0;
    for (const point of points) {
      cost += Math.hypot(point.x - from.x, point.y - from.y);
      from = point;
    }
    if (cost < bestCost) { bestCost = cost; best = { points, index: 0, descending: true }; }
  }
  return best;
}

export function dismountWallUnits(world, units, destination = null) {
  for (const unit of units) {
    if (!unit.wallMount && !unit.wallOrder && !unit.wallTravel) continue;
    if (!unit.wallMount && !unit.wallAscent && !unit.wallTravel) {
      dismountWallUnit(world, unit);
      continue;
    }
    const travel = descentRoute(world, unit, destination);
    if (!travel) {
      // Resume the outstanding ground order as soon as builders restore access.
      unit.wallExitVersion = world.navigationVersion || 0;
      continue;
    }
    unit.wallExitVersion = null;
    unit.wallTravel = travel;
    unit.wallAscent = null;
    unit.wallMount = null;
    unit.wallOrder = null;
  }
}

export function fortificationCorners(type, x, y, orientation, padding = 0, width) {
  const frame = fortificationFrame(type, x, y, orientation, padding, width);
  if (!frame) return [];
  const { axis: a, normal: n, halfLength: hl, halfThickness: ht } = frame;
  return [
    { x: x - a.x * hl - n.x * ht, y: y - a.y * hl - n.y * ht },
    { x: x + a.x * hl - n.x * ht, y: y + a.y * hl - n.y * ht },
    { x: x + a.x * hl + n.x * ht, y: y + a.y * hl + n.y * ht },
    { x: x - a.x * hl + n.x * ht, y: y - a.y * hl + n.y * ht },
  ];
}

export function fortificationEndpoints(entity) {
  const frame = fortificationFrame(entity.type, entity.x, entity.y, entity.orientation, 0, entity.w);
  if (!frame) return [];
  return [-1, 1].map(sign => ({
    x: frame.x + frame.axis.x * frame.halfLength * sign,
    y: frame.y + frame.axis.y * frame.halfLength * sign,
  }));
}

export function nearestFriendlyFortificationEndpoint(world, side, x, y,
  maxDistance = FORTIFICATION_ENDPOINT_PICK_DISTANCE) {
  let best = null;
  let bestDistance = maxDistance;
  for (const building of world.buildings) {
    if (!building.alive || building.side !== side || !isFortificationType(building.type)) continue;
    for (const endpoint of fortificationEndpoints(building)) {
      const distance = Math.hypot(endpoint.x - x, endpoint.y - y);
      if (distance > bestDistance) continue;
      bestDistance = distance;
      best = { ...endpoint, buildingId: building.id, distance };
    }
  }
  return best;
}

function pointLocal(frame, x, y) {
  const dx = x - frame.x;
  const dy = y - frame.y;
  return {
    along: dx * frame.axis.x + dy * frame.axis.y,
    across: dx * frame.normal.x + dy * frame.normal.y,
  };
}

export function pointDistanceToFortification(entity, x, y) {
  const frame = fortificationFrame(entity.type, entity.x, entity.y, entity.orientation, 0, entity.w);
  if (!frame) return Infinity;
  const local = pointLocal(frame, x, y);
  const dx = Math.max(0, Math.abs(local.along) - frame.halfLength);
  const dy = Math.max(0, Math.abs(local.across) - frame.halfThickness);
  return Math.hypot(dx, dy);
}

export function pointInsideFortification(entity, x, y, padding = 0) {
  const frame = fortificationFrame(entity.type, entity.x, entity.y, entity.orientation, padding, entity.w);
  if (!frame) return false;
  const local = pointLocal(frame, x, y);
  return Math.abs(local.along) <= frame.halfLength
    && Math.abs(local.across) <= frame.halfThickness;
}

function projectedRadius(frame, axis) {
  return frame.halfLength * Math.abs(frame.axis.x * axis.x + frame.axis.y * axis.y)
    + frame.halfThickness * Math.abs(frame.normal.x * axis.x + frame.normal.y * axis.y);
}

export function fortificationsOverlap(a, b, padding = 0) {
  const fa = fortificationFrame(a.type, a.x, a.y, a.orientation, padding, a.w);
  const fb = fortificationFrame(b.type, b.x, b.y, b.orientation, padding, b.w);
  if (!fa || !fb) return false;
  const dx = fb.x - fa.x;
  const dy = fb.y - fa.y;
  for (const axis of [fa.axis, fa.normal, fb.axis, fb.normal]) {
    const separation = Math.abs(dx * axis.x + dy * axis.y);
    if (separation >= projectedRadius(fa, axis) + projectedRadius(fb, axis) - 0.01) return false;
  }
  return true;
}

export function fortificationsShareEndpoint(a, b, tolerance = 2.5) {
  const aEnds = fortificationEndpoints(a);
  const bEnds = fortificationEndpoints(b);
  if (!aEnds.length || !bEnds.length || Math.hypot(a.x - b.x, a.y - b.y) < tolerance) return false;
  for (let i = 0; i < 2; i++) {
    for (let j = 0; j < 2; j++) {
      if (Math.hypot(aEnds[i].x - bEnds[j].x, aEnds[i].y - bEnds[j].y) > tolerance) continue;
      // Two coaxial modules drawn back over one another share a socket, but
      // one entire centerline is buried in the other footprint.
      const farA = aEnds[1 - i], farB = bEnds[1 - j];
      return !pointInsideFortification(b, farA.x, farA.y, -0.1)
        && !pointInsideFortification(a, farB.x, farB.y, -0.1);
    }
  }
  return false;
}

// Fit the centerline between two exposed friendly sockets. A tap selects the
// nearby gap; a drag must pick its two ends in either order.
export function fitWallGap(world, side, type, x, y, stroke = null) {
  const maxSpan = BUILDING_TYPES[type].w;
  const reach = maxSpan / 2 + FORTIFICATION_SNAP_DISTANCE;
  const ends = [];
  for (const b of world.buildings) {
    if (!b.alive || b.side !== side || !isFortificationType(b.type)) continue;
    if (Math.hypot(b.x - x, b.y - y) > reach + (b.w || BUILDING_TYPES[b.type].w) / 2) continue;
    for (const end of fortificationEndpoints(b)) {
      if (Math.hypot(end.x - x, end.y - y) <= reach) ends.push({ ...end, b });
    }
  }
  const open = ends.filter(a => !ends.some(b => a.b !== b.b && Math.hypot(a.x - b.x, a.y - b.y) <= 3.5));
  let best = null, score = Infinity;
  for (let i = 0; i < open.length; i++) {
    for (let j = i + 1; j < open.length; j++) {
      const a = open[i], b = open[j];
      if (a.b === b.b) continue;
      const dx = b.x - a.x, dy = b.y - a.y, w = Math.hypot(dx, dy);
      if (w <= 3.5 || w > maxSpan + 0.001) continue;
      const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      let distance = Math.hypot(cx - x, cy - y);
      if (stroke) {
        const mismatch = (start, end) => Math.max(
          Math.hypot(stroke.startX - start.x, stroke.startY - start.y),
          Math.hypot(stroke.endX - end.x, stroke.endY - end.y));
        distance = Math.min(mismatch(a, b), mismatch(b, a));
        if (distance > Math.min(FORTIFICATION_SNAP_DISTANCE, w / 2)) continue;
      } else if (distance > FORTIFICATION_SNAP_DISTANCE) continue;
      if (distance >= score) continue;
      const fit = { type, x: cx, y: cy, w, orientation: Math.atan2(dy, dx), snappedToId: a.b.id };
      if (!fortificationsShareEndpoint(fit, a.b) || !fortificationsShareEndpoint(fit, b.b)) continue;
      score = distance;
      best = fit;
    }
  }
  return best;
}

export function snapFortificationPlacement(world, side, type, x, y, orientation) {
  const normalized = normalizeFortificationOrientation(orientation);
  const frame = fortificationFrame(type, x, y, normalized);
  if (!frame) return { x, y, orientation: normalized, snappedToId: null };
  let best = null;
  let bestDistance = FORTIFICATION_SNAP_DISTANCE;
  let atEnd = null, endDistance = BUILDING_TYPES.wall.h / 2;

  for (const existing of world.buildings) {
    if (!existing.alive || existing.side !== side || !isFortificationType(existing.type)) continue;
    for (const endpoint of fortificationEndpoints(existing)) {
      const pick = Math.hypot(endpoint.x - x, endpoint.y - y);
      if (isWallSegmentType(type) && pick < endDistance) {
        const outward = (endpoint.x - existing.x) * frame.axis.x + (endpoint.y - existing.y) * frame.axis.y;
        const sign = outward < 0 ? -1 : 1;
        atEnd = { x: endpoint.x + sign * frame.axis.x * frame.halfLength,
          y: endpoint.y + sign * frame.axis.y * frame.halfLength, orientation: normalized, snappedToId: existing.id };
        endDistance = pick;
      }
      for (const sign of [-1, 1]) {
        const cx = endpoint.x - frame.axis.x * frame.halfLength * sign;
        const cy = endpoint.y - frame.axis.y * frame.halfLength * sign;
        const distance = Math.hypot(cx - x, cy - y);
        if (distance <= bestDistance) {
          bestDistance = distance;
          best = { x: cx, y: cy, orientation: normalized, snappedToId: existing.id };
        }
      }
    }
  }
  return atEnd || best || { x, y, orientation: normalized, snappedToId: null };
}

function clipAxis(p, q, range) {
  if (Math.abs(p) < 1e-8) return q >= 0;
  const ratio = q / p;
  if (p < 0) range.min = Math.max(range.min, ratio);
  else range.max = Math.min(range.max, ratio);
  return range.min <= range.max;
}

function intersectsFrame(frame, x0, y0, x1, y1) {
  const start = pointLocal(frame, x0, y0);
  const end = pointLocal(frame, x1, y1);
  const dx = end.along - start.along;
  const dy = end.across - start.across;
  const range = { min: 0, max: 1 };
  return clipAxis(-dx, start.along + frame.halfLength, range)
    && clipAxis(dx, frame.halfLength - start.along, range)
    && clipAxis(-dy, start.across + frame.halfThickness, range)
    && clipAxis(dy, frame.halfThickness - start.across, range);
}

export function lineIntersectsFortification(x0, y0, x1, y1, entity, padding = 0) {
  const frame = fortificationFrame(entity.type, entity.x, entity.y, entity.orientation, padding, entity.w);
  return Boolean(frame && intersectsFrame(frame, x0, y0, x1, y1));
}

export { GATE_PASSAGE_HALF_WIDTH } from './fortification-dimensions.js';

const gateGroundCache = new WeakMap();
export function gateGroundDrums(gate, world) {
  const buildings = world?.buildings, width = gate.w || BUILDING_TYPES.gate.w;
  const cached = gateGroundCache.get(gate);
  if (cached && cached.buildings === buildings && cached.version === world?.navigationVersion
    && cached.count === buildings?.length && cached.x === gate.x && cached.y === gate.y
    && cached.orientation === gate.orientation && cached.width === width) return cached.drums;
  const axis = fortificationAxis(gate.orientation);
  const interior = fortificationInteriorSide(world, gate);
  const drums = gateDrumFootprints(width / 2, BUILDING_TYPES.gate.h / 2, interior).map(drum => ({
    x: gate.x + axis.x * drum.along - axis.y * drum.across,
    y: gate.y + axis.y * drum.along + axis.x * drum.across,
    radius: drum.radius, outwardX: axis.y * interior, outwardY: -axis.x * interior,
  }));
  gateGroundCache.set(gate, { buildings, version: world?.navigationVersion, count: buildings?.length,
    x: gate.x, y: gate.y, orientation: gate.orientation, width, drums });
  return drums;
}

function lineCutsDrum(drum, x0, y0, x1, y1, padding) {
  const dx = x1 - x0, dy = y1 - y0, span = dx * dx + dy * dy;
  const t = span ? clamp(((drum.x - x0) * dx + (drum.y - y0) * dy) / span, 0, 1) : 0;
  return (x0 + dx * t - drum.x) ** 2 + (y0 + dy * t - drum.y) ** 2 < (drum.radius + padding) ** 2;
}

function solidFrames(wall, padding, worldTime) {
  const frame = fortificationFrame(wall.type, wall.x, wall.y, wall.orientation, padding, wall.w);
  if (!isGatePassable(wall, worldTime)) return [frame];
  const outer = frame.halfLength - padding;
  const offset = (outer + GATE_PASSAGE_HALF_WIDTH) / 2;
  return [-1, 1].map(sign => ({
    ...frame,
    x: frame.x + sign * frame.axis.x * offset,
    y: frame.y + sign * frame.axis.y * offset,
    halfLength: (outer - GATE_PASSAGE_HALF_WIDTH) / 2 + padding,
  }));
}

export function lineHitsFortificationMasonry(entity, x0, y0, x1, y1, padding = 0, worldTime, world) {
  return solidFrames(entity, padding, worldTime).some(f => intersectsFrame(f, x0, y0, x1, y1))
    || (entity.type === 'gate' && gateGroundDrums(entity, world).some(d => lineCutsDrum(d, x0, y0, x1, y1, padding)));
}

function clearDrum(unit, drum, radius, frames) {
  const dx = unit.x - drum.x, dy = unit.y - drum.y, d = Math.hypot(dx, dy);
  if (d >= radius) return false;
  const radial = { x: drum.x + (d > 1e-7 ? dx / d : drum.outwardX) * radius,
    y: drum.y + (d > 1e-7 ? dy / d : drum.outwardY) * radius };
  let nearest = radial;
  for (const f of frames) {
    const p = pointLocal(f, radial.x, radial.y);
    if (Math.abs(p.along) >= f.halfLength || Math.abs(p.across) >= f.halfThickness) continue;
    // A drum meets a rectangular pier. A radial push into the pier would
    // oscillate each tick. Slide to the nearest intersection of both outlines.
    let best = Infinity;
    const dc = pointLocal(f, drum.x, drum.y);
    const consider = (along, across) => {
      if (Math.abs(along) > f.halfLength + 1e-6 || Math.abs(across) > f.halfThickness + 1e-6) return;
      const x = f.x + f.axis.x * along + f.normal.x * across;
      const y = f.y + f.axis.y * along + f.normal.y * across;
      const offset = (unit.x - x) ** 2 + (unit.y - y) ** 2;
      if (offset < best) { best = offset; nearest = { x, y }; }
    };
    for (const end of [-1, 1]) {
      const a = end * f.halfLength, b = end * f.halfThickness;
      const vertical = radius ** 2 - (a - dc.along) ** 2;
      const horizontal = radius ** 2 - (b - dc.across) ** 2;
      if (vertical >= 0) {
        const v = Math.sqrt(vertical);
        consider(a, dc.across - v); consider(a, dc.across + v);
      }
      if (horizontal >= 0) {
        const u = Math.sqrt(horizontal);
        consider(dc.along - u, b); consider(dc.along + u, b);
      }
    }
    break;
  }
  unit.x = nearest.x; unit.y = nearest.y;
  return true;
}

export function resolveUnitFortificationCollision(unit, fortifications, worldTime, world) {
  let resolved = false;
  for (const wall of fortifications) {
    if (!wall.alive || !(isWallSegmentType(wall.type)
      ? wall.complete || wall.progress >= 0.24 : wall.type === 'gate' && wall.complete)) continue;
    // A builder can be inside a foundation when it becomes solid. Leave the
    // unit just beyond the route planner's inclusive two-unit clearance.
    const clearance = unit.radius + 2.05;
    const frames = solidFrames(wall, clearance, worldTime);
    for (const frame of frames) {
      const local = pointLocal(frame, unit.x, unit.y);
      if (Math.abs(local.along) >= frame.halfLength || Math.abs(local.across) >= frame.halfThickness) continue;

      const alongPen = frame.halfLength - Math.abs(local.along);
      const acrossPen = frame.halfThickness - Math.abs(local.across);
      let along = local.along;
      let across = local.across;
      if (acrossPen <= alongPen) across = (across < 0 ? -1 : 1) * frame.halfThickness;
      else along = (along < 0 ? -1 : 1) * frame.halfLength;
      unit.x = frame.x + frame.axis.x * along + frame.normal.x * across;
      unit.y = frame.y + frame.axis.y * along + frame.normal.y * across;
      resolved = true;
    }
    if (wall.type === 'gate') {
      for (const drum of gateGroundDrums(wall, world)) {
        if (clearDrum(unit, drum, drum.radius + clearance, frames)) resolved = true;
      }
    }
  }
  return resolved;
}
