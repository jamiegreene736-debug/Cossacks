// Fit a freehand perimeter to the ground, keeping full gate-sized modules
// wherever possible. Share a short leftover span across the final two pieces.
import { BUILDING_TYPES } from './config.js';
import { FORTIFICATION_ENDPOINT_PICK_DISTANCE, nearestFriendlyFortificationEndpoint } from './fortifications.js';
import { structureObstacleFrame } from './obstacles.js';
import { getResourceVisualProfile } from './resource-visuals.js';

const wall = BUILDING_TYPES.wall;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

function perimeterPoints(path, closed) {
  const points = [{ ...path[0] }];
  // Fill sparse mouse events before bending a stroke around a deposit.
  for (let i = 1; i < path.length + Number(closed); i++) {
    const a = path[i - 1], b = path[i % path.length];
    const count = Math.ceil(distance(a, b) / 16);
    for (let j = 1; j <= count; j++) points.push(lerp(a, b, j / count));
  }
  return points;
}

function skirtTown(points, town, resources, blockers) {
  const frame = structureObstacleFrame(town);
  // A chord cuts inside the sampled curve. Reserve the sagitta as well
  // as the wall thickness and the normal placement clearance.
  const rim = (radius, clearance) => Math.hypot(radius + clearance + wall.h / 2, wall.w / 2) + 2;
  const minimum = rim(frame.radius || Math.hypot(frame.halfLength, frame.halfThickness), 28);
  for (const point of points) {
    const r = distance(point, town);
    if (r < minimum) {
      blockers.add(town);
      Object.assign(point, lerp(town, point, minimum / r));
    }
  }
  for (const node of resources) {
    if (!node.alive || node.amount <= 0 || getResourceVisualProfile(node)?.treeCount) continue;
    const d = distance(town, node);
    const hitRadius = rim(node.radius, 10);
    if (d <= hitRadius || !points.some(p => distance(p, node) < hitRadius)) continue;
    blockers.add(node);
    const nx = (node.x - town.x) / d, ny = (node.y - town.y) / d;
    const along = p => (p.x - node.x) * nx + (p.y - node.y) * ny;
    const across = p => (p.y - node.y) * nx - (p.x - node.x) * ny;
    // Take the nearer side, unless the inside passage would hit the town.
    const nearest = points.reduce((best, p) => distance(p, node) < distance(best, node) ? p : best);
    const side = d - hitRadius > minimum && along(nearest) < 0 ? -1 : 1;
    // Leave a walkable lane where possible, without pushing an inner
    // detour through the town's own foundations.
    const lane = rim(node.radius, 36);
    const radius = side > 0 ? lane : Math.min(lane, d - minimum);
    for (const p of points) {
      const x = across(p), y = along(p) * side;
      if (Math.abs(x) > 2 * radius || y < -2 * radius) continue;
      // A parabola tangent to the exclusion circle blends back into the drag.
      const shift = Math.max(0, radius - x * x / (2 * radius) - y);
      p.x += nx * side * shift;
      p.y += ny * side * shift;
    }
  }
}

function fitSections(points, closed) {
  const corners = [points[0]];
  let a = points[0];
  for (let i = 1; i < points.length; i++) {
    const b = points[i], origin = corners.at(-1);
    if (distance(origin, b) >= wall.w) {
      // Intersect the current edge with the full-length socket circle.
      const dx = b.x - a.x, dy = b.y - a.y;
      const dot = (a.x - origin.x) * dx + (a.y - origin.y) * dy;
      const len2 = dx * dx + dy * dy;
      const t = (Math.sqrt(dot * dot + len2 * (wall.w ** 2 - distance(a, origin) ** 2)) - dot) / len2;
      corners.push(lerp(a, b, t));
      i--;
      a = corners.at(-1);
    } else a = b;
  }
  const end = closed ? corners[0] : points.at(-1);
  const last = corners.at(-1);
  const remainder = distance(last, end);
  if (remainder > 0.001) {
    if (remainder < wall.w / 2 && corners.length > 1) {
      const prev = corners.at(-2);
      corners[corners.length - 1] = lerp(prev, last, (wall.w + remainder) / (2 * wall.w));
    }
    corners.push(end);
  } else corners[corners.length - 1] = end;
  return corners.slice(1).map((b, i) => {
    const a = corners[i];
    return { type: 'wall', ...lerp(a, b, 0.5), w: Math.min(wall.w, distance(a, b)),
      orientation: Math.atan2(b.y - a.y, b.x - a.x) };
  });
}

// Ignore pointer jitter as the cursor crosses the raised wall face.
// Keep deliberate bends outside the snap zone and pin the actual sockets.
function pinnedPath(path, start, end) {
  let i = 1, j = path.length - 2;
  while (i <= j && distance(start, path[i]) <= FORTIFICATION_ENDPOINT_PICK_DISTANCE) i++;
  while (j >= i && distance(end, path[j]) <= FORTIFICATION_ENDPOINT_PICK_DISTANCE) j--;
  return [start, ...path.slice(i, j + 1), end];
}

export function wallEnclosure(world, side, path, travel, connection) {
  const start = connection || path[0], last = path.at(-1);
  const target = nearestFriendlyFortificationEndpoint(world, side, last.x, last.y);
  const span = distance(start, last);
  const join = target && distance(start, target) > 3.5
    && (connection || span > FORTIFICATION_ENDPOINT_PICK_DISTANCE);
  if (!join && travel < wall.w) return null;
  let area = 0;
  for (let i = 1; i < path.length; i++) {
    area += (path[i - 1].x - start.x) * (path[i].y - start.y)
      - (path[i - 1].y - start.y) * (path[i].x - start.x);
  }
  // A full loop can finish a little short at village zoom. A narrow
  // retraced stroke must still cancel, and two distinct sockets take priority.
  const closeRadius = Math.max(FORTIFICATION_ENDPOINT_PICK_DISTANCE, Math.min(1.5 * wall.w, travel * 0.1));
  const closed = !join && span <= closeRadius && Math.abs(area) > travel * wall.h;
  if (closed) {
    // Release may come several samples after the cursor has passed the
    // starting post. Stop at the closest approach, avoiding a doubled tail.
    let nearest = path.length - 1;
    for (let i = nearest - 1; i > 0 && distance(path[i], start) <= closeRadius; i--) {
      if (distance(path[i], start) < distance(path[nearest], start)) nearest = i;
    }
    path = path.slice(0, nearest + 1);
  }
  if (join || (closed && connection)) {
    const route = pinnedPath(path, start, join ? target : start);
    const sections = fitSections(perimeterPoints(route, false), closed);
    if (!sections.length) return null;
    return { closed, joined: !!join, sections, blockers: new Set() };
  }
  if (connection) return null;
  const town = world.buildings.find(b => b.alive && b.side === side && b.type === 'town_center');
  const aroundTown = town && Math.abs(area) > travel * 2
    && path.every(p => distance(p, town) < 900 && distance(p, town) > wall.w);
  if (!closed && !aroundTown) return null;
  const points = perimeterPoints(path, closed);
  const blockers = new Set();
  if (aroundTown && points.every(p => distance(p, town) > wall.w)) {
    skirtTown(points, town, world.resources, blockers);
  }
  const sections = fitSections(points, closed);
  return sections.length && (closed || sections.length > 1) ? { closed, sections, blockers } : null;
}
