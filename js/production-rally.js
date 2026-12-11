// Recruits arrive one at a time. Fill empty files and ranks without moving
// troops already assembled or pulling back anyone who received another order.
import { WORLD } from './config.js';
import { applyMoveOrder, formationSpacing } from './formations.js';
import { assignUnitPath, pointBlocksGround } from './navigation.js';
import { nearestPointOutsideStructure } from './obstacles.js';
import { sideFrontDirection } from './teams.js';

function openGround(world, point, clearance) {
  return point.x >= 30 && point.y >= 30 && point.x <= WORLD.w - 30 && point.y <= WORLD.h - 30
    && !pointBlocksGround(world, point.x, point.y, clearance);
}

// Start just outside the actual rotated footprint. At a map edge or beside
// another structure, try the other faces in a consistent order.
export function productionFront(world, building, clearance, distance) {
  const dir = sideFrontDirection(world, building.side);
  for (const angle of [0, .25, -.25, .5, -.5, .75, -.75, 1]) {
    const dx = dir * Math.cos(angle * Math.PI), dy = Math.sin(angle * Math.PI);
    const edge = nearestPointOutsideStructure(building, building.x + dx, building.y + dy, clearance);
    const point = { x: edge.x + dx * distance, y: edge.y + dy * distance };
    if (openGround(world, point, clearance)) return point;
  }
  return null;
}

function* rallyOffsets(formation) {
  yield [0, 0];
  // Open ground fills three files to either side before the next rank.
  // In a narrow approach, turn the same pattern along the line of travel.
  for (let ring = 1; ring <= 16; ring++) {
    for (let row = 0; row <= ring; row++) {
      const first = row === ring ? 0 : (ring - 1) * 3 + 1;
      for (let file = first; file <= ring * 3; file++) {
        for (const a of file ? [file, -file] : [0]) {
          for (const b of row ? [row, -row] : [0]) {
            yield formation === 'column' ? [b, a] : [a, b];
          }
        }
      }
    }
  }
}

export function rallyRecruit(world, building, unit, rally) {
  const dx = rally.x - building.x, dy = rally.y - building.y;
  const length = Math.hypot(dx, dy);
  const fx = rally.fx ?? (length ? dx / length : sideFrontDirection(world, building.side));
  const fy = rally.fy ?? (length ? dy / length : 0);
  const spacing = formationSpacing([unit]);
  const spot = (file, row) => ({
    x: rally.x - fy * file * spacing.across + fx * row * spacing.depth,
    y: rally.y + fx * file * spacing.across + fy * row * spacing.depth,
  });
  const clearance = unit.radius + 2;
  const formation = !openGround(world, spot(-1, 0), clearance)
    && !openGround(world, spot(1, 0), clearance) ? 'column' : 'line';
  // Index both settled troops and reserved destinations once per recruit.
  // Each candidate then checks only circles that reach its cell.
  const cell = 64, columns = Math.ceil(WORLD.w / cell);
  const occupied = new Map();
  for (const other of world.units) {
    if (other === unit || !other.alive || other.wallMount) continue;
    const x = Number.isFinite(other.orderX) ? other.orderX : other.x;
    const y = Number.isFinite(other.orderY) ? other.orderY : other.y;
    const radius = unit.radius + other.radius + 5;
    const slot = { x, y, radius };
    const right = Math.floor((x + radius) / cell), bottom = Math.floor((y + radius) / cell);
    for (let row = Math.floor((y - radius) / cell); row <= bottom; row++) {
      for (let col = Math.floor((x - radius) / cell); col <= right; col++) {
        const key = row * columns + col;
        if (!occupied.has(key)) occupied.set(key, []);
        occupied.get(key).push(slot);
      }
    }
  }
  const arrivalFacing = Math.abs(fx) > .1 ? Math.sign(fx) : sideFrontDirection(world, building.side);
  let routeAttempts = 0;
  for (const [file, row] of rallyOffsets(formation)) {
    if (rally.fx !== undefined && row * spacing.depth < -42) continue;
    const point = spot(file, row);
    if (!openGround(world, point, clearance)) continue;
    const key = Math.floor(point.y / cell) * columns + Math.floor(point.x / cell);
    if (occupied.get(key)?.some(other => Math.hypot(other.x - point.x, other.y - point.y)
      < other.radius)) continue;
    applyMoveOrder([unit], point.x, point.y, formation, { arrivalFacing });
    if (assignUnitPath(world, unit, point.x, point.y)) return;
    // Bound pathfinding when a clicked waypoint lies inside sealed walls.
    if (++routeAttempts >= 6) break;
  }
  applyMoveOrder([unit], unit.x, unit.y, formation);
}
