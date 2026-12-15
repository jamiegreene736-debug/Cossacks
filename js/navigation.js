// Command-time ground-unit navigation. A compact world grid keeps route searches
// deterministic and bounded, while exact line-of-sight checks smooth the grid
// result back into natural-looking waypoints around walls and settlement props.

import { resourceObstacleDiscs } from './resource-visuals.js';
import { crossesWater, WEST, EAST, NORTH, SOUTH } from './river.js';
import { WORLD } from './config.js';
import { fortificationAxis, gateGroundDrums, isGatePassable, lineHitsFortificationMasonry } from './fortifications.js';
import {
  pointInsideStructure, segmentIntersectsStructure, structureBlocksGround, structureObstacleFrame,
} from './obstacles.js';

export const NAV_CELL = 32;
const COLS = Math.ceil(WORLD.w / NAV_CELL);
const ROWS = Math.ceil(WORLD.h / NAV_CELL);
const NODE_COUNT = COLS * ROWS;
const EMPTY_LINKS = Object.freeze([]);
const SQRT2 = Math.SQRT2;
const DIRECTIONS = Object.freeze([
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, SQRT2], [1, -1, SQRT2], [-1, 1, SQRT2], [-1, -1, SQRT2],
]);

function distanceToSegment(px, py, x0, y0, x1, y1) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const length2 = dx * dx + dy * dy;
  if (length2 < 1e-8) return Math.hypot(px - x0, py - y0);
  const t = Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / length2));
  return Math.hypot(px - (x0 + dx * t), py - (y0 + dy * t));
}

// Most footsteps touch a single small area, even on a map with several large
// villages. Keep local candidates separate from exact footprint tests.
const LOCAL_CELL = 256;
const PADDED_CLEARANCE = 24;
const LOCAL_COLUMNS = Math.ceil(WORLD.w / LOCAL_CELL);
const localMaps = new WeakMap();
const EMPTY_CELL = Object.freeze({ buildings: [], resources: [] });

function localCells(world) {
  let map = localMaps.get(world);
  if (!map || map.time !== world.time || map.version !== world.navigationVersion
    || map.buildings !== world.buildings || map.resources !== world.resources
    || map.nb !== world.buildings.length || map.nr !== world.resources.length) {
    map = { cells: new Map(), time: world.time, version: world.navigationVersion,
      buildings: world.buildings, resources: world.resources, nb: world.buildings.length, nr: world.resources.length };
    const add = (b, rx, ry, field) => {
      const left = Math.max(0, Math.floor((b.x - rx) / LOCAL_CELL));
      const right = Math.min(LOCAL_COLUMNS - 1, Math.floor((b.x + rx) / LOCAL_CELL));
      const top = Math.max(0, Math.floor((b.y - ry) / LOCAL_CELL));
      const bottom = Math.floor((b.y + ry) / LOCAL_CELL);
      for (let row = top; row <= bottom; row++) {
        for (let col = left; col <= right; col++) {
          const key = row * LOCAL_COLUMNS + col;
          let cell = map.cells.get(key);
          if (!cell) map.cells.set(key, cell = { buildings: [], resources: [] });
          cell[field].push(b);
        }
      }
    };
    for (const b of world.buildings) {
      if (!b.alive) continue;
      const f = structureObstacleFrame(b, PADDED_CLEARANCE);
      if (f) {
        const extent = obstacleExtent(world, b, f, PADDED_CLEARANCE);
        add(b, extent.x, extent.y, 'buildings');
      }
    }
    for (const r of world.resources) {
      if (!r.alive || r.amount <= 0) continue;
      for (const disc of resourceObstacleDiscs(r)) {
        add(disc, disc.radius + PADDED_CLEARANCE, disc.radius + PADDED_CLEARANCE, 'resources');
      }
    }
    localMaps.set(world, map);
  }
  return map.cells;
}

function localCell(world, x, y) {
  return localCells(world).get(Math.floor(y / LOCAL_CELL) * LOCAL_COLUMNS + Math.floor(x / LOCAL_CELL)) || EMPTY_CELL;
}

function obstacleExtent(world, building, frame, clearance) {
  let x = Math.abs(frame.axis.x) * frame.halfLength + Math.abs(frame.normal.x) * frame.halfThickness;
  let y = Math.abs(frame.axis.y) * frame.halfLength + Math.abs(frame.normal.y) * frame.halfThickness;
  if (building.type === 'gate') {
    for (const drum of gateGroundDrums(building, world)) {
      x = Math.max(x, Math.abs(drum.x - building.x) + drum.radius + clearance);
      y = Math.max(y, Math.abs(drum.y - building.y) + drum.radius + clearance);
    }
  }
  // Some artwork (notably the village station) has an offset footprint.
  return { x: x + Math.abs(frame.x - building.x), y: y + Math.abs(frame.y - building.y) };
}

export function nearbyGroundBuildings(world, unit) {
  return (unit.radius || 0) + 2.05 <= PADDED_CLEARANCE
    ? localCell(world, unit.x, unit.y).buildings : world.buildings;
}

export function pointBlocksGround(world, x, y, clearance = 7) {
  if (world.river && crossesWater(x, y, x, y, clearance)) return true;
  if (x < clearance || y < clearance || x > WORLD.w - clearance || y > WORLD.h - clearance) return true;
  const candidates = clearance <= PADDED_CLEARANCE ? localCell(world, x, y) : world;
  for (const building of candidates.buildings) {
    if (building.alive && building.complete && building.type === 'gate') {
      if (lineHitsFortificationMasonry(building, x, y, x, y, clearance, world.time, world)) return true;
    } else if (structureBlocksGround(building, world.time)
      && pointInsideStructure(building, x, y, clearance)) return true;
  }
  for (const resource of candidates.resources) {
    if (resource.alive && resource.amount > 0
      && Math.hypot(x - resource.x, y - resource.y) <= resource.radius + clearance) return true;
  }
  return false;
}

export function segmentBlocksGround(world, x0, y0, x1, y1, clearance = 7) {
  if (world.river && crossesWater(x0, y0, x1, y1, clearance)) return true;
  // Each footprint is indexed in every cell its padded bounds touch. Walk
  // the cells along the segment, even for long diagonals across the map.
  // The final tests still use the full segment and exact unit clearance.
  if (clearance > PADDED_CLEARANCE || !Number.isFinite(x0 + y0 + x1 + y1)
    || Math.min(x0, x1, y0, y1) < 0 || Math.max(x0, x1) > WORLD.w || Math.max(y0, y1) > WORLD.h) {
    return segmentHitsObstacles(world, world, x0, y0, x1, y1, clearance);
  }
  const cells = localCells(world);
  let col = Math.floor(x0 / LOCAL_CELL), row = Math.floor(y0 / LOCAL_CELL);
  const endCol = Math.floor(x1 / LOCAL_CELL), endRow = Math.floor(y1 / LOCAL_CELL);
  const sx = x1 > x0 ? 1 : -1, sy = y1 > y0 ? 1 : -1;
  const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
  let toX = sx > 0 ? (col + 1) * LOCAL_CELL - x0 : x0 - col * LOCAL_CELL;
  let toY = sy > 0 ? (row + 1) * LOCAL_CELL - y0 : y0 - row * LOCAL_CELL;
  for (;;) {
    const cell = cells.get(row * LOCAL_COLUMNS + col);
    if (cell && segmentHitsObstacles(world, cell, x0, y0, x1, y1, clearance)) return true;
    if (row === endRow && col === endCol) return false;
    if (row === endRow || (col !== endCol && toX * dy < toY * dx)) {
      col += sx;
      toX += LOCAL_CELL;
    } else {
      row += sy;
      toY += LOCAL_CELL;
    }
  }
}

function segmentHitsObstacles(world, candidates, x0, y0, x1, y1, clearance) {
  for (const building of candidates.buildings) {
    if (building.alive && building.complete && building.type === 'gate') {
      if (lineHitsFortificationMasonry(building, x0, y0, x1, y1, clearance, world.time, world)) return true;
    } else if (structureBlocksGround(building, world.time)
      && segmentIntersectsStructure(building, x0, y0, x1, y1, clearance)) return true;
  }
  for (const resource of candidates.resources) {
    if (resource.alive && resource.amount > 0
      && distanceToSegment(resource.x, resource.y, x0, y0, x1, y1)
        <= resource.radius + clearance) return true;
  }
  return false;
}

class MinHeap {
  constructor() {
    this.items = [];
  }

  push(node, priority) {
    const item = { node, priority };
    let index = this.items.length;
    this.items.push(item);
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (this.items[parent].priority <= priority) break;
      this.items[index] = this.items[parent];
      index = parent;
    }
    this.items[index] = item;
  }

  pop() {
    const first = this.items[0];
    const last = this.items.pop();
    if (!this.items.length) return first;
    let index = 0;
    while (true) {
      const left = index * 2 + 1;
      if (left >= this.items.length) break;
      const right = left + 1;
      const child = right < this.items.length
        && this.items[right].priority < this.items[left].priority ? right : left;
      if (this.items[child].priority >= last.priority) break;
      this.items[index] = this.items[child];
      index = child;
    }
    this.items[index] = last;
    return first;
  }

  get length() { return this.items.length; }
}

function nodeX(index) { return index % COLS; }
function nodeY(index) { return Math.floor(index / COLS); }
function nodeIndex(x, y) { return y * COLS + x; }
function worldPoint(index) {
  return {
    x: Math.min(WORLD.w - 1, nodeX(index) * NAV_CELL + NAV_CELL * 0.5),
    y: Math.min(WORLD.h - 1, nodeY(index) * NAV_CELL + NAV_CELL * 0.5),
  };
}

function containingNode(x, y) {
  const col = Math.max(0, Math.min(COLS - 1, Math.floor(x / NAV_CELL)));
  const row = Math.max(0, Math.min(ROWS - 1, Math.floor(y / NAV_CELL)));
  return nodeIndex(col, row);
}

function nearestNavigableNode(world, x, y, clearance) {
  const origin = containingNode(x, y);
  const ox = nodeX(origin);
  const oy = nodeY(origin);
  const originBlocked = pointBlocksGround(world, x, y, clearance);
  let best = -1;
  let bestDistance = Infinity;
  for (let radius = 0; radius <= (world.river ? 10 : 6); radius++) {
    for (let row = oy - radius; row <= oy + radius; row++) {
      for (let col = ox - radius; col <= ox + radius; col++) {
        if (col < 0 || row < 0 || col >= COLS || row >= ROWS) continue;
        if (radius > 0 && Math.abs(col - ox) !== radius && Math.abs(row - oy) !== radius) continue;
        const index = nodeIndex(col, row);
        const point = worldPoint(index);
        const distance = Math.hypot(point.x - x, point.y - y);
        if (distance >= bestDistance || pointBlocksGround(world, point.x, point.y, clearance)
          || (!originBlocked
            && segmentBlocksGround(world, x, y, point.x, point.y, clearance))) continue;
        best = index;
        bestDistance = distance;
      }
    }
    if (best >= 0) return best;
  }
  return best;
}

function heuristic(index, goal) {
  const dx = Math.abs(nodeX(index) - nodeX(goal));
  const dy = Math.abs(nodeY(index) - nodeY(goal));
  return Math.max(dx, dy) + (SQRT2 - 1) * Math.min(dx, dy);
}

function reconstruct(cameFrom, goal, crossedGates) {
  const path = [];
  let current = goal;
  while (current >= 0) {
    path.push(worldPoint(current));
    const crossing = crossedGates.get(current);
    if (crossing) path.push(crossing[1], crossing[0]);
    current = cameFrom[current];
  }
  path.reverse();
  return path;
}

function smoothPath(world, start, gridPath, goal, clearance) {
  const candidates = gridPath.slice();
  candidates.push(goal);
  const result = [];
  let anchor = start;
  let index = 0;
  while (index < candidates.length) {
    if (segmentBlocksGround(
      world, anchor.x, anchor.y, candidates[index].x, candidates[index].y, clearance,
    )) return [];
    let furthest = index;
    while (!candidates[furthest].lane && furthest + 1 < candidates.length
      && !segmentBlocksGround(
        world, anchor.x, anchor.y, candidates[furthest + 1].x, candidates[furthest + 1].y, clearance,
      )) furthest++;
    const waypoint = candidates[furthest];
    result.push(waypoint);
    anchor = waypoint;
    index = furthest + 1;
  }
  return result;
}

// The grid's cell occupancy is shared by all planners of the same clearance.
const plannerGrids = new WeakMap();
function occupancyGrid(world, clearance) {
  let cache = plannerGrids.get(world);
  if (!cache || cache.time !== world.time || cache.version !== world.navigationVersion
    || cache.buildingCount !== world.buildings.length || cache.resourceCount !== world.resources.length) {
    const shapes = world.buildings.filter(b => b.alive && (structureBlocksGround(b, world.time)
      || (b.type === 'gate' && b.complete)));
    const deposits = world.resources.filter(r => r.alive && r.amount > 0).flatMap(resourceObstacleDiscs);
    const signature = shapes.map(b => [b.id, b.type, b.nation, b.x, b.y, b.rotation,
      b.orientation, b.w, b.type === 'gate' && isGatePassable(b, world.time)].join(','))
      .concat(deposits.map(r => [r.id, r.x, r.y, r.radius].join(','))).join('|');
    if (!cache || cache.signature !== signature) cache = { signature, grids: new Map() };
    Object.assign(cache, { time: world.time, version: world.navigationVersion,
      buildingCount: world.buildings.length, resourceCount: world.resources.length, shapes, deposits });
    plannerGrids.set(world, cache);
  }
  if (cache.grids.has(clearance)) return cache.grids.get(clearance);
  const blocked = new Uint8Array(NODE_COUNT);
  const mark = (x, y, rx, ry, contains) => {
    const minX = Math.max(0, Math.floor((x - rx) / NAV_CELL));
    const maxX = Math.min(COLS - 1, Math.floor((x + rx) / NAV_CELL));
    const minY = Math.max(0, Math.floor((y - ry) / NAV_CELL));
    const maxY = Math.min(ROWS - 1, Math.floor((y + ry) / NAV_CELL));
    for (let row = minY; row <= maxY; row++) {
      for (let col = minX; col <= maxX; col++) {
        const index = nodeIndex(col, row);
        const p = worldPoint(index);
        if (contains(p.x, p.y)) blocked[index] = 1;
      }
    }
  };
  if (world.river) {
    mark((WEST + EAST) / 2, (NORTH + SOUTH) / 2, (EAST - WEST) / 2 + clearance,
      (SOUTH - NORTH) / 2 + clearance, (x, y) => crossesWater(x, y, x, y, clearance));
  }
  for (const b of cache.shapes) {
    const f = structureObstacleFrame(b, clearance);
    const extent = obstacleExtent(world, b, f, clearance);
    mark(b.x, b.y, extent.x, extent.y, (x, y) => b.type === 'gate'
      ? lineHitsFortificationMasonry(b, x, y, x, y, clearance, world.time, world)
      : pointInsideStructure(b, x, y, clearance));
  }
  for (const r of cache.deposits) {
    const radius = r.radius + clearance;
    mark(r.x, r.y, radius, radius, (x, y) => Math.hypot(x - r.x, y - r.y) <= radius);
  }
  const links = gateGridLinks(world, cache.shapes, clearance);
  const grid = { blocked, edges: new Uint8Array(NODE_COUNT * 4), links };
  cache.grids.set(clearance, grid);
  return grid;
}

// Once a forward search has ranged well beyond its start, cheaply check whether
// the goal is inside a tiny enclosed courtyard. Ignoring edge obstructions makes
// this a conservative check: a legal diagonal always has both cardinal sides free.
function goalPocketDisconnected(goal, start, blocked, links) {
  const queue = [goal], seen = new Set(queue);
  for (let i = 0; i < queue.length; i++) {
    const cell = queue[i], cx = nodeX(cell), cy = nodeY(cell);
    if (links.has(cell)) return false;
    for (let j = 0; j < 4; j++) {
      const [dx, dy] = DIRECTIONS[j], nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      const next = nodeIndex(nx, ny);
      if (next === start) return false;
      if (blocked[next] || seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
      if (queue.length >= 96) return false;
    }
  }
  return true;
}

function gateApproachDistances(world, gate, nx, ny, clearance) {
  let front = gate.h / 2, back = gate.h / 2;
  for (const drum of gateGroundDrums(gate, world)) {
    const across = (drum.x - gate.x) * nx + (drum.y - gate.y) * ny;
    front = Math.max(front, across + drum.radius);
    back = Math.max(back, -across + drum.radius);
  }
  return { front: front + clearance + 8, back: back + clearance + 8 };
}

// Preserve the direction of travel on both legs so following units yield to
// the leader even when several formation slots converge on the same arch.
function gateWaypoints(gate, entry, exit) {
  const lane = { gateId: gate.id, dx: exit.x - entry.x, dy: exit.y - entry.y };
  return [{ ...entry, lane }, { ...exit, lane }];
}

// A cannon has only a few units of lateral clearance inside the arch. Connect
// the actual mouths to the grid so a route can turn around a building first.
function gateGridLinks(world, gates, clearance) {
  const links = new Map();
  for (const gate of gates) {
    if (!isGatePassable(gate, world.time)) continue;
    const axis = fortificationAxis(gate.orientation);
    const nx = -axis.y, ny = axis.x;
    const { front, back } = gateApproachDistances(world, gate, nx, ny, clearance);
    const a = { x: gate.x + nx * front, y: gate.y + ny * front };
    const b = { x: gate.x - nx * back, y: gate.y - ny * back };
    if (segmentBlocksGround(world, a.x, a.y, b.x, b.y, clearance)) continue;
    const ai = nearestNavigableNode(world, a.x, a.y, clearance);
    const bi = nearestNavigableNode(world, b.x, b.y, clearance);
    if (ai < 0 || bi < 0 || ai === bi) continue;
    const pa = worldPoint(ai), pb = worldPoint(bi);
    const cost = (Math.hypot(pa.x - a.x, pa.y - a.y) + Math.hypot(a.x - b.x, a.y - b.y)
      + Math.hypot(b.x - pb.x, b.y - pb.y)) / NAV_CELL;
    for (const [from, to, entry, exit] of [[ai, bi, a, b], [bi, ai, b, a]]) {
      if (!links.has(from)) links.set(from, []);
      links.get(from).push({ to, cost, waypoints: gateWaypoints(gate, entry, exit) });
    }
  }
  return links;
}

// A formation may request hundreds of paths in a single tick. Each search
// runs synchronously and returns independent world points. Reuse the grid
// buffers instead of allocating over a megabyte for each marching soldier.
const cameFrom = new Int32Array(NODE_COUNT);
const scores = new Float64Array(NODE_COUNT);
const closed = new Uint8Array(NODE_COUNT);

export function findUnitPath(world, startX, startY, goalX, goalY, clearance = 7, maxExpanded = NODE_COUNT) {
  const start = { x: startX, y: startY };
  let goal = { x: goalX, y: goalY };
  if (!pointBlocksGround(world, goalX, goalY, clearance)
    && !segmentBlocksGround(world, startX, startY, goalX, goalY, clearance)) return [goal];

  // The central arch can be narrower than a grid cell. Test an exact crossing
  // on its normal so an otherwise clear approach never misses the opening.
  let gateRoute = null, bestLength = Math.hypot(goalX - startX, goalY - startY) * 2;
  for (const gate of world.buildings) {
    if (!gate.alive || !gate.complete || !isGatePassable(gate, world.time)) continue;
    const axis = fortificationAxis(gate.orientation);
    const nx = -axis.y, ny = axis.x;
    const side = Math.sign((startX - gate.x) * nx + (startY - gate.y) * ny);
    if (!side || side * ((goalX - gate.x) * nx + (goalY - gate.y) * ny) >= 0) continue;
    const { front, back } = gateApproachDistances(world, gate, nx, ny, clearance);
    const approachPoint = (point, direction) => {
      const offset = direction > 0 ? front : back;
      // An oblique approach may need to round the near drum before turning
      // onto the centerline. Start close to the arch, then test wider leads.
      for (const extra of [0, 12, 25, 42]) {
        const reach = direction * (offset + extra);
        const p = { x: gate.x + nx * reach, y: gate.y + ny * reach };
        if (!segmentBlocksGround(world, point.x, point.y, p.x, p.y, clearance)) return p;
      }
      return null;
    };
    const entry = approachPoint(start, side), exit = approachPoint(goal, -side);
    if (!entry || !exit) continue;
    const length = Math.hypot(startX - entry.x, startY - entry.y) + Math.hypot(entry.x - exit.x, entry.y - exit.y)
      + Math.hypot(goalX - exit.x, goalY - exit.y);
    if (length >= bestLength || segmentBlocksGround(world, entry.x, entry.y, exit.x, exit.y, clearance)) continue;
    gateRoute = [...gateWaypoints(gate, entry, exit), goal];
    bestLength = length;
  }
  if (gateRoute) return gateRoute;

  const startNode = nearestNavigableNode(world, startX, startY, clearance);
  const goalNode = nearestNavigableNode(world, goalX, goalY, clearance);
  if (startNode < 0 || goalNode < 0) return [];
  if (pointBlocksGround(world, goalX, goalY, clearance)) goal = worldPoint(goalNode);
  const open = new MinHeap();
  closed.fill(0);
  const { blocked, edges, links } = occupancyGrid(world, clearance);
  const crossedGates = new Map();
  cameFrom.fill(-1);
  scores.fill(Infinity);
  scores[startNode] = 0;
  open.push(startNode, heuristic(startNode, goalNode));

  const nodeBlocked = index => {
    if (nodeX(index) === COLS - 1 || nodeY(index) === ROWS - 1
      || clearance > NAV_CELL * 0.5) {
      const p = worldPoint(index);
      if (p.x < clearance || p.x > WORLD.w - clearance || p.y < clearance || p.y > WORLD.h - clearance) return true;
    }
    return blocked[index] === 1;
  };

  let expanded = 0;
  while (open.length) {
    const entry = open.pop();
    const current = entry.node;
    if (closed[current]) continue;
    if (current === goalNode) {
      const gridPath = reconstruct(cameFrom, goalNode, crossedGates);
      if (pointBlocksGround(world, startX, startY, clearance)) {
        const escape = gridPath.shift();
        const rest = smoothPath(world, escape, gridPath, goal, clearance);
        return rest.length ? [escape, ...rest] : [];
      }
      return smoothPath(world, start, gridPath, goal, clearance);
    }
    if (++expanded > maxExpanded) return [];
    if (expanded === 128 && goalPocketDisconnected(goalNode, startNode, blocked, links)) return [];
    closed[current] = 1;
    for (const link of links.get(current) || EMPTY_LINKS) {
      const score = scores[current] + link.cost;
      if (closed[link.to] || score >= scores[link.to]) continue;
      scores[link.to] = score;
      cameFrom[link.to] = current;
      crossedGates.set(link.to, link.waypoints);
      open.push(link.to, score + heuristic(link.to, goalNode));
    }
    const cx = nodeX(current);
    const cy = nodeY(current);
    for (const [dx, dy, cost] of DIRECTIONS) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      const neighbor = nodeIndex(nx, ny);
      if (closed[neighbor] || nodeBlocked(neighbor)) continue;
      if (dx && dy) {
        if (nodeBlocked(nodeIndex(cx + dx, cy)) || nodeBlocked(nodeIndex(cx, cy + dy))) continue;
      }
      // Clear endpoints can still straddle a wall or clip a round deposit.
      // Remember this undirected edge along one of four axes for other units.
      const edge = Math.min(current, neighbor) * 4 + (dy === 0 ? 0 : dx === 0 ? 1 : dx === dy ? 2 : 3);
      if (!edges[edge]) {
        const a = worldPoint(current), b = worldPoint(neighbor);
        edges[edge] = segmentBlocksGround(world, a.x, a.y, b.x, b.y, clearance) ? 2 : 1;
      }
      if (edges[edge] === 2) continue;
      const tentative = scores[current] + cost;
      if (tentative + 1e-8 >= scores[neighbor]) continue;
      crossedGates.delete(neighbor);
      cameFrom[neighbor] = current;
      scores[neighbor] = tentative;
      open.push(neighbor, tentative + heuristic(neighbor, goalNode));
    }
  }
  return [];
}

// A ghost hull skims water but still has to steer around walls and towns.
// Inherit the live clock, obstacle revisions and arrays, keeping a separate
// navigation cache so ground troops never borrow a water crossing.
const sailingMaps = new WeakMap();
export function travelMap(world, unit) {
  if (!world.river || unit.type !== 'phantom_ship') return world;
  if (!sailingMaps.has(world)) sailingMaps.set(world, Object.assign(Object.create(world), { river: false }));
  return sailingMaps.get(world);
}

// A regiment crossing the map usually needs the same bridge or gate.
// Reuse only the interior legs. Verify both joins against the live terrain,
// keeping each soldier's own endpoint and independent waypoint cursor.
// The narrow cache lives for one simulation tick, so no route can survive
// a changed gate or a new foundation. Ships have a distinct travel map.
function sharedMarch(map, unit, x, y, clearance, routes) {
  const long = Math.abs(unit.x-x) + Math.abs(unit.y-y) > 800;
  if (long) {
    for (const route of routes.paths) {
      if (route.map !== map || route.clearance !== clearance
        || Math.abs(route.x-x) + Math.abs(route.y-y) > 420
        || Math.abs(route.sx-unit.x) + Math.abs(route.sy-unit.y) > 600) continue;
      const path = route.path, first = path[0], last = path[path.length-2];
      if (segmentBlocksGround(map, unit.x, unit.y, first.x, first.y, clearance)
        || segmentBlocksGround(map, last.x, last.y, x, y, clearance)) continue;
      const copy = path.slice();
      copy[copy.length-1] = { x, y };
      return copy;
    }
  }
  // A deferred order remains active. Use separate limits for local and
  // cross-map searches so expensive detours cannot starve nearby troops.
  const pool = map.sides[unit.side]?.controller === 'ai' ? routes.ai : routes.player;
  const kind = long ? 'long' : 'local';
  if (!pool[kind]) return null;
  pool[kind]--;
  const path = findUnitPath(map, unit.x, unit.y, x, y, clearance);
  if (long && path.length > 1 && path.at(-1).x === x && path.at(-1).y === y
    && !path.at(-1).lane && !pointBlocksGround(map, unit.x, unit.y, clearance)) {
    routes.paths.push({ map, clearance, path, x, y, sx: unit.x, sy: unit.y });
  }
  return path;
}

export function assignUnitPath(world, unit, goalX, goalY, routes = null) {
  if (!unit?.alive || unit.wallMount || unit.wallTravel || unit.wallAscent) return false;
  // A sealed or crowded frontage should not trigger a full-map A* search on
  // every animation frame. A new destination or changed structure retries immediately.
  if (unit.navigationFailedVersion === (world.navigationVersion || 0)
    && Math.hypot(goalX - unit.navigationFailedX, goalY - unit.navigationFailedY) < 3
    && Math.hypot(unit.x - unit.navigationFailedFromX, unit.y - unit.navigationFailedFromY) < 3
    && world.time < unit.navigationRetryAt) return false;
  const map = travelMap(world, unit);
  const path = routes && !unit.job && !unit.wallOrder && !unit.trainRide
    ? sharedMarch(map, unit, goalX, goalY, unit.radius + 2, routes)
    : findUnitPath(map, unit.x, unit.y, goalX, goalY, unit.radius + 2);
  if (path === null) return null;
  unit.navigationChase = null;
  unit.navigationPath = path;
  unit.navigationIndex = 0;
  unit.navigationGoalX = goalX;
  unit.navigationGoalY = goalY;
  unit.navigationVersion = world.navigationVersion || 0;
  unit.navigationFailedX = path.length ? NaN : goalX;
  unit.navigationFailedY = path.length ? NaN : goalY;
  unit.navigationFailedVersion = path.length ? -1 : unit.navigationVersion;
  unit.navigationFailedFromX = unit.x;
  unit.navigationFailedFromY = unit.y;
  unit.navigationRetryAt = world.time + 1;
  return path.length > 0;
}

export function clearUnitPath(unit) {
  unit.navigationChase = null;
  unit.navigationPath = null;
  unit.navigationIndex = 0;
  unit.navigationGoalX = NaN;
  unit.navigationGoalY = NaN;
  unit.navigationVersion = 0;
  unit.navigationFailedX = NaN;
  unit.navigationFailedY = NaN;
  unit.navigationFailedVersion = -1;
}

// Compatibility exports keep the economy API stable while every grounded unit
// now shares the same route planner.
export const pointBlocksVillager = pointBlocksGround;
export const segmentBlocksVillager = segmentBlocksGround;
export const findVillagerPath = findUnitPath;
export const assignVillagerPath = assignUnitPath;
export const clearVillagerPath = clearUnitPath;
