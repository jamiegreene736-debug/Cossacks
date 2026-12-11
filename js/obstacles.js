// Shared ground-obstacle geometry. Placement, route finding and simulation all
// use these same oriented footprints so the visible architecture cannot drift
// away from its physical space on the battlefield.

import { BUILDING_TYPES } from './config.js';
import {
  fortificationFrame, isFortificationType, isGatePassable,
} from './fortifications.js';
import { STATION_YARD, TRACK_BED_WIDTH, TRACK_LENGTH } from './railway-geometry.js';
import { castleCourtRadius, getBuildingPresentation, getHogwartsBuildingGroundProfile } from './gfx/buildings.js';

const COLLISION_EPSILON = 0.05;

function ordinaryStructureFrame(building, padding = 0) {
  const def = BUILDING_TYPES[building?.type];
  if (!def) return null;
  const rotation = Number.isFinite(building.rotation) ? building.rotation : 0;
  const axis = { x: Math.cos(rotation), y: Math.sin(rotation) };
  const normal = { x: -axis.y, y: axis.x };
  // The village platform ends before the rails. Keep the boarding edge walkable.
  if (building.villageLine) return {
    x: building.x, y: building.y - 30, axis, normal,
    halfLength: 188 + padding, halfThickness: 58 + padding,
  };
  const presentation = getBuildingPresentation(building.type, def, building.nation || null);
  if (presentation?.groundRadius) {
    const radius = presentation.groundRadius + padding;
    return { x: building.x, y: building.y, axis: { x: 1, y: 0 }, normal: { x: 0, y: 1 },
      radius, halfLength: radius, halfThickness: radius };
  }
  const scale = presentation?.visualScale || Math.max(1, def.visualScale || 1);
  const displayArtWidth = presentation?.displayArtWidth || def.w * scale;
  return {
    x: building.x,
    y: building.y,
    axis,
    normal,
    halfLength: Math.max(def.w * scale, displayArtWidth) * 0.5 + padding,
    halfThickness: Math.max(def.h * scale, displayArtWidth * 0.68) * 0.5 + padding,
  };
}

// Hundreds of infantry query the same stationary buildings each simulation
// tick. Keep the oriented footprints until a placement, rotation or fit changes.
const cachedFootprints = new WeakMap();

export function structureObstacleFrame(building, padding = 0) {
  if (!building || !Number.isFinite(building.x) || !Number.isFinite(building.y)) return null;
  let cached = cachedFootprints.get(building);
  if (!cached || cached.x !== building.x || cached.y !== building.y || cached.type !== building.type
    || cached.rotation !== building.rotation || cached.orientation !== building.orientation
    || cached.width !== building.w || cached.nation !== building.nation) {
    cached = { x: building.x, y: building.y, type: building.type, rotation: building.rotation,
      orientation: building.orientation, width: building.w, nation: building.nation, frames: new Map() };
    cachedFootprints.set(building, cached);
  }
  let frame = cached.frames.get(padding);
  if (!frame) {
    frame = isFortificationType(building.type) || BUILDING_TYPES[building.type]?.wallAttachment
      ? fortificationFrame(building.type, building.x, building.y, building.orientation, padding, building.w)
      : ordinaryStructureFrame(building, padding);
    cached.frames.set(padding, frame);
  }
  return frame;
}

export function structureBlocksGround(building, worldTime) {
  if (!building?.alive) return false;
  const def = BUILDING_TYPES[building.type];
  // Farmers work inside crop rows, so a field is a managed work surface rather
  // than a solid structure. Its placement footprint still blocks other builds.
  // Rail beds are a ground surface; their long sprites would otherwise seal
  // an entire village behind a chain of building-sized obstacle boxes.
  if (!def || def.wallAttachment || building.type === 'farm' || building.type === 'hogwarts_track') return false;
  if (building.type === 'wall' || building.type === 'wall_short') {
    return building.complete || building.progress >= 0.24;
  }
  if (def.gate) return building.complete && !isGatePassable(building, worldTime);
  return true;
}

function localPoint(frame, x, y) {
  const dx = x - frame.x;
  const dy = y - frame.y;
  return {
    along: dx * frame.axis.x + dy * frame.axis.y,
    across: dx * frame.normal.x + dy * frame.normal.y,
  };
}

export function pointInsideStructure(building, x, y, clearance = 0) {
  const frame = structureObstacleFrame(building, clearance);
  if (!frame) return false;
  if (frame.radius) return Math.hypot(x - frame.x, y - frame.y) <= frame.radius;
  const local = localPoint(frame, x, y);
  return Math.abs(local.along) <= frame.halfLength
    && Math.abs(local.across) <= frame.halfThickness;
}

export function distanceToStructure(building, x, y) {
  const frame = structureObstacleFrame(building);
  return distanceToFrame(frame, x, y);
}

function distanceToFrame(frame, x, y) {
  if (!frame) return Infinity;
  if (frame.radius) return Math.max(0, Math.hypot(x - frame.x, y - frame.y) - frame.radius);
  const local = localPoint(frame, x, y);
  const dx = Math.max(0, Math.abs(local.along) - frame.halfLength);
  const dy = Math.max(0, Math.abs(local.across) - frame.halfThickness);
  return Math.hypot(dx, dy);
}

export function nearestPointOutsideStructure(building, fromX, fromY, clearance = 0) {
  const frame = structureObstacleFrame(building, clearance);
  if (!frame) return null;
  const local = localPoint(frame, fromX, fromY);
  if (Math.abs(local.along) < 1e-6 && Math.abs(local.across) < 1e-6) {
    local.along = (building.id || 0) % 2 ? frame.halfLength : -frame.halfLength;
  }
  if (frame.radius) {
    const scale = (frame.radius + COLLISION_EPSILON) / Math.hypot(local.along, local.across);
    return { x: frame.x + local.along * scale, y: frame.y + local.across * scale };
  }
  const ratio = Math.max(
    Math.abs(local.along) / frame.halfLength,
    Math.abs(local.across) / frame.halfThickness,
    1e-6,
  );
  let along = local.along / ratio;
  let across = local.across / ratio;
  if (Math.abs(along) / frame.halfLength >= Math.abs(across) / frame.halfThickness) {
    along += (Math.sign(along) || ((building.id || 0) % 2 ? 1 : -1)) * COLLISION_EPSILON;
  } else {
    across += (Math.sign(across) || ((building.id || 0) % 2 ? -1 : 1)) * COLLISION_EPSILON;
  }
  return {
    x: frame.x + frame.axis.x * along + frame.normal.x * across,
    y: frame.y + frame.axis.y * along + frame.normal.y * across,
  };
}

export function segmentIntersectsStructure(
  building, x0, y0, x1, y1, clearance = 0,
) {
  const frame = structureObstacleFrame(building, clearance);
  if (!frame) return false;
  const start = localPoint(frame, x0, y0);
  const end = localPoint(frame, x1, y1);
  const dx = end.along - start.along;
  const dy = end.across - start.across;
  if (frame.radius) {
    const t = Math.max(0, Math.min(1, -(start.along * dx + start.across * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(start.along + dx * t, start.across + dy * t) <= frame.radius;
  }
  let enter = 0;
  let exit = 1;

  const clip = (origin, delta, min, max) => {
    if (Math.abs(delta) < 1e-9) return origin >= min && origin <= max;
    let low = (min - origin) / delta;
    let high = (max - origin) / delta;
    if (low > high) [low, high] = [high, low];
    enter = Math.max(enter, low);
    exit = Math.min(exit, high);
    return enter <= exit;
  };

  return clip(start.along, dx, -frame.halfLength, frame.halfLength)
    && clip(start.across, dy, -frame.halfThickness, frame.halfThickness);
}

function projectedRadius(frame, axis) {
  return frame.halfLength * Math.abs(frame.axis.x * axis.x + frame.axis.y * axis.y)
    + frame.halfThickness * Math.abs(frame.normal.x * axis.x + frame.normal.y * axis.y);
}

function isRailwaySite(type) {
  const def = BUILDING_TYPES[type];
  return def?.stationConstructor || def?.station || def?.rail;
}

// Reserve the finished site while its blueprint is still small. Walking and
// builder approach distances continue to use the current physical structure.
function placementFrame(building, padding = 0, besideRailway = false) {
  const frame = structureObstacleFrame(building, padding);
  if (!frame) return null;
  if (isRailwaySite(building.type)) {
    if (BUILDING_TYPES[building.type].rail) {
      return { ...frame, halfLength: TRACK_LENGTH / 2 + padding, halfThickness: TRACK_BED_WIDTH / 2 + padding };
    }
    const { left, right, back, front } = STATION_YARD;
    const along = (left + right) / 2, across = (front + back) / 2;
    return { ...frame,
      x: building.x + frame.axis.x * along + frame.normal.x * across,
      y: building.y + frame.axis.y * along + frame.normal.y * across,
      halfLength: (right - left) / 2 + padding, halfThickness: (front - back) / 2 + padding };
  }
  if (besideRailway && building.type === 'castle') {
    // The castle facade faces the camera. Its wide side can face the track
    // at any map bearing, including after the player rotates the view.
    const profile = building.nation === 'hogwarts' && getHogwartsBuildingGroundProfile(building);
    const courtRadius = profile ? profile.width / 2 + 11 : castleCourtRadius(building);
    const radius = Math.max(frame.halfLength, courtRadius + padding);
    return { ...frame, radius, halfLength: radius, halfThickness: radius };
  }
  return frame;
}

export function distanceToPlacement(building, x, y) {
  return distanceToFrame(placementFrame(building), x, y);
}

export function structuresOverlap(first, second, clearance = 0) {
  const left = placementFrame(first, 0, isRailwaySite(second?.type));
  const right = placementFrame(second, 0, isRailwaySite(first?.type));
  if (!left || !right) return false;
  if (left.radius) return distanceToFrame(right, left.x, left.y) < left.radius + clearance;
  if (right.radius) return distanceToFrame(left, right.x, right.y) < right.radius + clearance;
  const dx = right.x - left.x;
  const dy = right.y - left.y;
  for (const axis of [left.axis, left.normal, right.axis, right.normal]) {
    const centerDistance = Math.abs(dx * axis.x + dy * axis.y);
    if (centerDistance >= projectedRadius(left, axis) + projectedRadius(right, axis) + clearance) {
      return false;
    }
  }
  return true;
}

export function structureCorners(building, padding = 0) {
  const frame = placementFrame(building, padding);
  if (!frame) return [];
  const corners = [];
  for (const along of [-frame.halfLength, frame.halfLength]) {
    for (const across of [-frame.halfThickness, frame.halfThickness]) {
      corners.push({
        x: frame.x + frame.axis.x * along + frame.normal.x * across,
        y: frame.y + frame.axis.y * along + frame.normal.y * across,
      });
    }
  }
  return corners;
}

export function resolveUnitStructureCollision(unit, buildings) {
  let collided = false;
  for (const building of buildings) {
    if (!structureBlocksGround(building) || isFortificationType(building.type)) continue;
    // Restore the same clearance the route planner uses. Leaving a recovered
    // unit inside its planning margin prevents it from finding the next path.
    const frame = structureObstacleFrame(building, (unit.radius || 0) + 2);
    if (!frame) continue;
    const local = localPoint(frame, unit.x, unit.y);
    if (Math.abs(local.along) > frame.halfLength
      || Math.abs(local.across) > frame.halfThickness) continue;

    if (frame.radius) {
      if (Math.hypot(local.along, local.across) > frame.radius) continue;
      const outside = nearestPointOutsideStructure(building, unit.x, unit.y, (unit.radius || 0) + 2);
      unit.x = outside.x;
      unit.y = outside.y;
      collided = true;
      continue;
    }

    const alongPenetration = frame.halfLength - Math.abs(local.along);
    const acrossPenetration = frame.halfThickness - Math.abs(local.across);
    if (alongPenetration < acrossPenetration) {
      let sign = Math.sign(local.along);
      if (!sign && Number.isFinite(unit.px)) sign = Math.sign(localPoint(frame, unit.px, unit.py).along);
      if (!sign) sign = (unit.id || 0) % 2 ? 1 : -1;
      const push = alongPenetration + COLLISION_EPSILON;
      unit.x += frame.axis.x * push * sign;
      unit.y += frame.axis.y * push * sign;
    } else {
      let sign = Math.sign(local.across);
      if (!sign && Number.isFinite(unit.py)) sign = Math.sign(localPoint(frame, unit.px, unit.py).across);
      if (!sign) sign = (unit.id || 0) % 2 ? -1 : 1;
      const push = acrossPenetration + COLLISION_EPSILON;
      unit.x += frame.normal.x * push * sign;
      unit.y += frame.normal.y * push * sign;
    }
    collided = true;
  }
  return collided;
}
