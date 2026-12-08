// Shared stone-wall geometry for placement, hit testing, movement blocking and
// rendering. Fortifications use two board-aligned axes: a straight frontage and
// the oblique settlement depth axis. Keeping the math here prevents placement,
// simulation and art from quietly disagreeing about where a wall exists.

import { BUILDING_TYPES, WORLD, getTrainableUnitTypes } from './config.js';

export const FORTIFICATION_ORIENTATIONS = Object.freeze(['horizontal', 'diagonal']);
export const FORTIFICATION_SNAP_DISTANCE = 34;
export const FORTIFICATION_ENDPOINT_PICK_DISTANCE = 64;

/** Curtain segments that form the walkable wall run (full and short modules). */
export function isWallSegmentType(type) {
  return type === 'wall' || type === 'wall_short';
}
// The firing walk follows the enlarged fortification presentation. This is a
// visual elevation only: wall collision, placement and projectile blocking
// continue to use the unchanged gameplay footprint.
export const WALL_WALK_ELEVATION = 40;
export const GATE_WALK_ELEVATION = 57;
export const WALL_STAIR_ATTACH_DISTANCE = 58;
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

export function resolveWallStairAttachment(world, side, x, y) {
  const stairDef = BUILDING_TYPES.wall_stairs;
  let best = null;
  let bestDistance = WALL_STAIR_ATTACH_DISTANCE;

  for (const wall of world.buildings) {
    if (!isCompletedWallWalkSegment(wall, side) || !isWallSegmentType(wall.type)) continue;
    const frame = fortificationFrame(wall.type, wall.x, wall.y, wall.orientation, 0, wall.w);
    const local = pointLocal(frame, x, y);
    const along = clamp(local.along, -frame.halfLength + stairDef.w * 0.55,
      frame.halfLength - stairDef.w * 0.55);
    const reference = interiorReferencePoint(world, side, wall);
    const referenceAcross = (reference.x - frame.x) * frame.normal.x
      + (reference.y - frame.y) * frame.normal.y;
    const sideSign = referenceAcross < 0 ? -1 : 1;
    const across = sideSign * (frame.halfThickness + stairDef.h * 0.5 - 3);
    const stairX = frame.x + frame.axis.x * along + frame.normal.x * across;
    const stairY = frame.y + frame.axis.y * along + frame.normal.y * across;
    const distance = Math.hypot(stairX - x, stairY - y);
    if (distance > bestDistance) continue;

    const duplicate = world.buildings.some(building => building.alive
      && building.type === 'wall_stairs' && building.wallId === wall.id
      && Math.abs((building.stairAlong || 0) - along) < stairDef.w * 0.82);
    if (duplicate) continue;
    bestDistance = distance;
    best = {
      x: stairX,
      y: stairY,
      orientation: wall.orientation,
      wallId: wall.id,
      stairSide: sideSign,
      stairAlong: along,
      snappedToId: wall.id,
    };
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

function deckRoute(world, fromWall, fromPoint, toWall, destination) {
  if (!isCompletedWallWalkSegment(fromWall) || !isCompletedWallWalkSegment(toWall, fromWall.side)) return null;
  const { parents } = wallNetwork(world, fromWall);
  if (!parents.has(toWall.id)) return null;
  const legs = [{ segment: toWall, end: destination }];
  for (let id = toWall.id; id !== fromWall.id;) {
    const { from, junction } = parents.get(id);
    legs.push({ segment: from, end: junction });
    id = from.id;
  }
  let point = fromPoint;
  const route = [];
  for (const { segment, end } of legs.reverse()) {
    const frame = fortificationFrame(segment.type, segment.x, segment.y, segment.orientation, 0, segment.w);
    const begin = pointLocal(frame, point.x, point.y).along;
    const finish = pointLocal(frame, end.x, end.y).along;
    if (segment.type === 'gate') {
      const level = 32;
      for (const along of begin < finish ? [-level, level] : [level, -level]) {
        if ((along - begin) * (along - finish) >= 0) continue;
        route.push({ x: segment.x + frame.axis.x * along, y: segment.y + frame.axis.y * along,
          elevation: GATE_WALK_ELEVATION, wallId: segment.id });
      }
    }
    route.push({ x: end.x, y: end.y, elevation: deckHeight(segment, finish), wallId: segment.id });
    point = end;
  }
  return route;
}

function stairFoot(stair) {
  const axis = fortificationAxis(stair.orientation);
  const across = (stair.stairSide || 1) * BUILDING_TYPES.wall_stairs.h * 0.59;
  return { x: stair.x - axis.y * across, y: stair.y + axis.x * across };
}

function stairLanding(stair, host) {
  const frame = fortificationFrame(host.type, host.x, host.y, host.orientation);
  const along = clamp(pointLocal(frame, stair.x, stair.y).along, -frame.halfLength, frame.halfLength);
  return { x: host.x + frame.axis.x * along, y: host.y + frame.axis.y * along,
    elevation: WALL_WALK_ELEVATION, wallId: host.id };
}

function wallWalkTarget(world, target) {
  if (!target?.alive || !target.complete) return null;
  if (isWallSegmentType(target.type) || target.type === 'gate') return target;
  if (target.type !== 'wall_stairs') return null;
  return world.buildings.find(b => b.id === target.wallId && isCompletedWallWalkSegment(b, target.side)) || null;
}

function wallSlot(segment, slotIndex) {
  const fractions = segment.type === 'gate'
    ? [-0.72, -0.36, 0.36, 0.72]
    : segment.type === 'wall_short'
      ? [-0.5, 0.5]
      : [-0.72, -0.36, 0, 0.36, 0.72];
  const fraction = fractions[slotIndex];
  if (fraction == null) return null;
  const frame = fortificationFrame(segment.type, segment.x, segment.y, segment.orientation, 0, segment.w);
  return {
    wallId: segment.id,
    slotIndex,
    x: segment.x + frame.axis.x * frame.halfLength * fraction,
    y: segment.y + frame.axis.y * frame.halfLength * fraction,
    elevation: deckHeight(segment, frame.halfLength * fraction),
  };
}

function wallWalkSlots(segments, start) {
  const connected = segments.slice();
  connected.sort((left, right) => {
    if (left.id === start.id) return -1;
    if (right.id === start.id) return 1;
    return Math.hypot(left.x - start.x, left.y - start.y)
      - Math.hypot(right.x - start.x, right.y - start.y);
  });
  const slots = [];
  for (const segment of connected) {
    const count = segment.type === 'gate' ? 4 : segment.type === 'wall_short' ? 2 : 5;
    for (let slotIndex = 0; slotIndex < count; slotIndex++) {
      slots.push(wallSlot(segment, slotIndex));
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

export function canOccupyWall(unit) {
  return unit.type === 'musk' || unit.type === 'pike' || unit.type === 'captain_spaulding'
    || (getTrainableUnitTypes(unit.nation, 'barracks').includes(unit.type)
      && !getTrainableUnitTypes(unit.nation, 'stable').includes(unit.type));
}

export function assignInfantryToWall(world, units, target) {
  const start = wallWalkTarget(world, target);
  if (!start || start.side !== units.find(unit => unit.alive)?.side) {
    return { assigned: 0, capacity: 0, message: 'Choose a completed friendly wall or staircase.' };
  }
  const { segments } = wallNetwork(world, start);
  const stairs = accessStairs(world, segments);
  if (!stairs.length) {
    return { assigned: 0, capacity: 0, message: 'Build and complete a Stone Staircase on this wall first.' };
  }

  const occupied = new Set();
  for (const unit of world.units) {
    if (!unit.alive) continue;
    const assignment = unit.wallMount || unit.wallOrder;
    if (assignment) occupied.add(wallAssignmentKey(assignment));
  }
  const slots = wallWalkSlots(segments, start);
  const eligible = units.filter(unit => unit.alive && unit.side === start.side && canOccupyWall(unit)
    && unit.state !== 'flee');
  let assigned = 0;
  for (const unit of eligible) {
    const previous = unit.wallMount || unit.wallOrder;
    if (previous) occupied.delete(wallAssignmentKey(previous));
    let slot = null;
    for (const candidate of slots) {
      if (occupied.has(wallAssignmentKey(candidate))) continue;
      if (slot && slot.wallId !== candidate.wallId) break;
      if (!slot || Math.hypot(candidate.x - unit.x, candidate.y - unit.y)
        < Math.hypot(slot.x - unit.x, slot.y - unit.y)) slot = candidate;
    }
    if (!slot) {
      if (previous) occupied.add(wallAssignmentKey(previous));
      continue;
    }
    occupied.add(wallAssignmentKey(slot));
    const stair = stairs.reduce((best, candidate) => {
      const distance = Math.hypot(candidate.x - unit.x, candidate.y - unit.y);
      return !best || distance < best.distance ? { stair: candidate, distance } : best;
    }, null)?.stair;
    if (!stair) break;
    // An order to another segment on this run keeps a soldier on the deck.
    const currentId = unit.wallTravel?.points[unit.wallTravel.index]?.wallId ?? unit.wallMount?.wallId;
    const current = segments.find(w => w.id === currentId);
    const destination = segments.find(w => w.id === slot.wallId);
    if (current && isCompletedWallWalkSegment(current, unit.side) && !unit.wallTravel?.descending) {
      unit.wallTravel = { points: deckRoute(world, current, unit, destination, slot), index: 0 };
    } else {
      if (unit.wallMount || unit.wallTravel || unit.wallAscent) dismountWallUnit(world, unit);
      unit.wallTravel = null;
      unit.wallElevation = 0;
    }
    unit.wallMount = null;
    const approach = Math.hypot(unit.x - stair.x, unit.y - stair.y) <= 11 ? stair : stairFoot(stair);
    unit.wallOrder = { ...slot, stairId: stair.id, approachX: approach.x, approachY: approach.y };
    unit.navigationPath = null;
    unit.orderX = approach.x;
    unit.orderY = approach.y;
    unit.orderTarget = null;
    unit.target = null;
    unit.state = 'move';
    assigned++;
  }
  const capacity = assigned + slots.filter(slot => !occupied.has(wallAssignmentKey(slot))).length;
  const message = assigned
    ? `${assigned} soldier${assigned === 1 ? '' : 's'} ordered to the wall walk.`
    : 'That wall walk has no open firing positions.';
  return { assigned, capacity, message };
}

// Preserve the existing scenario and save-test API.
export const assignMusketeersToWall = assignInfantryToWall;

function finishMount(unit) {
  unit.wallMount = unit.wallOrder;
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
  unit.wallOrder = null;
  unit.wallElevation = 0;
  return 'dismounted';
}

export function updateWallAssignment(world, unit, dt = Infinity) {
  if (unit.wallTravel) return followDeck(world, unit, dt);
  if (unit.wallMount) {
    const wall = world.buildings.find(b => b.id === unit.wallMount.wallId);
    const slot = isCompletedWallWalkSegment(wall, unit.side) && wallSlot(wall, unit.wallMount.slotIndex);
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
  const slot = isCompletedWallWalkSegment(wall, unit.side) && wallSlot(wall, unit.wallOrder.slotIndex);
  if (!stair?.alive || !stair.complete || !isCompletedWallWalkSegment(host, unit.side) || !slot) {
    dismountWallUnit(world, unit);
    unit.orderX = unit.orderY = NaN;
    return 'cancelled';
  }
  const approachX = unit.wallOrder.approachX ?? stair.x, approachY = unit.wallOrder.approachY ?? stair.y;
  if (!unit.wallAscent && Math.hypot(unit.x - approachX, unit.y - approachY) > 5.5) return 'approaching';
  const landing = stairLanding(stair, host);
  if (!unit.wallAscent) unit.wallAscent = { elapsed: 0, footX: unit.x, footY: unit.y };
  const ascent = unit.wallAscent;
  const previous = ascent.elapsed;
  ascent.elapsed = Math.min(WALL_ASCENT_SECONDS, previous + Math.max(0, dt));
  const t = ascent.elapsed / WALL_ASCENT_SECONDS;
  unit.x = ascent.footX + (landing.x - ascent.footX) * t;
  unit.y = ascent.footY + (landing.y - ascent.footY) * t;
  unit.wallElevation = WALL_WALK_ELEVATION * t;
  unit.moving = true;
  if (t < 1) return 'ascending';
  const points = deckRoute(world, host, landing, wall, slot);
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
  unit.wallTravel = null;
  if (unit.state === 'wall') unit.state = 'idle';
}

export function dismountWallUnits(world, units) {
  for (const unit of units) {
    if (unit.wallTravel?.descending) continue;
    if (!unit.wallMount && !unit.wallOrder) continue;
    const order = unit.wallMount || unit.wallOrder;
    const currentId = unit.wallTravel?.points[unit.wallTravel.index]?.wallId ?? unit.wallMount?.wallId;
    const current = world.buildings.find(b => b.id === currentId);
    const stairs = isCompletedWallWalkSegment(current, unit.side)
      ? accessStairs(world, wallNetwork(world, current).segments) : [];
    const stair = stairs.find(b => b.id === order.stairId) || stairs[0]
      || (unit.wallAscent && world.buildings.find(b => b.alive && b.id === order.stairId));
    if (!stair || (!current && !unit.wallAscent)) {
      dismountWallUnit(world, unit);
      continue;
    }
    const host = world.buildings.find(b => b.id === stair.wallId);
    const points = current ? deckRoute(world, current, unit, host, stairLanding(stair, host)) : [];
    if (!points) {
      dismountWallUnit(world, unit);
      continue;
    }
    points.push({ ...stairFoot(stair), elevation: 0, wallId: stair.id });
    unit.wallTravel = { points, index: 0, descending: true };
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
  return aEnds.some(left => bEnds.some(right => Math.hypot(left.x - right.x, left.y - right.y) <= tolerance));
}

export function snapFortificationPlacement(world, side, type, x, y, orientation) {
  const normalized = normalizeFortificationOrientation(orientation);
  const frame = fortificationFrame(type, x, y, normalized);
  if (!frame) return { x, y, orientation: normalized, snappedToId: null };
  let best = null;
  let bestDistance = FORTIFICATION_SNAP_DISTANCE;

  for (const existing of world.buildings) {
    if (!existing.alive || existing.side !== side || !isFortificationType(existing.type)) continue;
    for (const endpoint of fortificationEndpoints(existing)) {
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
  return best || { x, y, orientation: normalized, snappedToId: null };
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

export const GATE_PASSAGE_HALF_WIDTH = 16.5;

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

export function lineHitsFortificationMasonry(entity, x0, y0, x1, y1, padding, worldTime) {
  return solidFrames(entity, padding, worldTime).some(f => intersectsFrame(f, x0, y0, x1, y1));
}

export function resolveUnitFortificationCollision(unit, fortifications, worldTime) {
  let resolved = false;
  for (const wall of fortifications) {
    if (!wall.alive || !(wall.complete || (isWallSegmentType(wall.type) && wall.progress >= 0.24))) continue;
    for (const frame of solidFrames(wall, unit.radius + 1.5, worldTime)) {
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
  }
  return resolved;
}
