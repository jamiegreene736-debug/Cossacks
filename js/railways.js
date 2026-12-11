import { riverReserve } from './river.js';
import { BUILDING_TYPES, WORLD } from './config.js';
import { circuitLength, circuitPoint, nearVillageRail, LOOP_HALF_STRAIGHT, STATION_TRACK_OFFSETS, TRACK_LENGTH } from './railway-geometry.js';
import { structuresOverlap } from './obstacles.js';

export const STATION_CONSTRUCTOR_TYPE = 'hogwarts_station_constructor';
export const STATION_TYPE = 'hogwarts_station';
export const TRACK_TYPE = 'hogwarts_track';

export { TRACK_LENGTH };
export const TRACK_SNAP_DISTANCE = 34;
export const TRAIN_SPEED = 46;

// Buffers and bogie pivots are measured from each model's footprint anchor.
export const ROLLING_STOCK = Object.freeze({
  coach: { rear: -36.5, front: 36.5, axleRear: -23.5, axleFront: 23.5 },
  tender: { rear: -26.5, front: 26.5, axleRear: -15, axleFront: 15 },
  locomotive: { rear: -51, front: 53, axleRear: -30, axleFront: 36 },
});

const TRAIN_CARRIAGES = Object.freeze([
  Object.freeze({ role: 'coach', offset: -120 }),
  Object.freeze({ role: 'coach', offset: -43 }),
  Object.freeze({ role: 'tender', offset: 25.5 }),
  Object.freeze({ role: 'locomotive', offset: 106 }),
]);

function trainCars(train) {
  const cars = train.carriages;
  if (!Array.isArray(cars) || !cars.length) return TRAIN_CARRIAGES;
  // Older stations used a 56-unit engine/tender gap, shorter than the two
  // vehicles. Preserve custom formations and migrate that exact old consist.
  const old = [-88, -24, 38, 94];
  if (cars.length === old.length && cars[0].offset === old[0]
    && cars.every((car, i) => car.offset === old[i] && car.role === TRAIN_CARRIAGES[i].role)) return TRAIN_CARRIAGES;
  return cars;
}

function normAngle(angle = 0) {
  if (!Number.isFinite(angle)) return 0;
  const turn = Math.PI * 2;
  const wrapped = angle % turn;
  return wrapped < 0 ? wrapped + turn : wrapped;
}

export function trackEndpoints(track) {
  const rotation = normAngle(track?.rotation);
  const half = TRACK_LENGTH * 0.5;
  const dx = Math.cos(rotation) * half;
  const dy = Math.sin(rotation) * half;
  return [
    { x: track.x - dx, y: track.y - dy },
    { x: track.x + dx, y: track.y + dy },
  ];
}

export function isRailBuilding(building) {
  return building?.alive && building.complete
    && building.type === TRACK_TYPE;
}

export function railEndpoints(world, side = null) {
  const points = [];
  for (const building of world?.buildings || []) {
    if (!isRailBuilding(building)) continue;
    if (side !== null && building.side !== side) continue;
    for (const endpoint of trackEndpoints(building)) points.push({ ...endpoint, building });
  }
  return points;
}

function nearestRailEndpoint(world, side, x, y) {
  let best = null;
  for (const endpoint of railEndpoints(world, side)) {
    const distance = Math.hypot(endpoint.x - x, endpoint.y - y);
    if (distance > TRACK_SNAP_DISTANCE) continue;
    if (!best || distance < best.distance) best = { ...endpoint, distance };
  }
  return best;
}

export function snapTrackPlacement(world, side, x, y, rotation = 0) {
  const requested = normAngle(rotation);
  const probe = { x, y, rotation: requested };
  const probeEndpoints = trackEndpoints(probe);
  let nearest = null;
  for (const probeEndpoint of probeEndpoints) {
    const candidate = nearestRailEndpoint(world, side, probeEndpoint.x, probeEndpoint.y);
    if (candidate && (!nearest || candidate.distance < nearest.distance)) {
      nearest = { ...candidate, probeEndpoint };
    }
  }
  nearest ||= nearestRailEndpoint(world, side, x, y);
  if (!nearest) {
    return {
      ok: false,
      x,
      y,
      rotation: requested,
      message: 'Start track from the Hogwarts station rails or an existing rail endpoint.',
    };
  }
  // Preserve the end the builder actually pointed at. Aligning every new
  // segment to the older track's heading folds westward extensions back over it.
  const cos = Math.cos(requested), sin = Math.sin(requested);
  const cursorAlong = (x - nearest.x) * cos + (y - nearest.y) * sin;
  const outward = (nearest.x - nearest.building.x) * cos + (nearest.y - nearest.building.y) * sin;
  const aligned = (Math.abs(cursorAlong) > 1e-6 ? cursorAlong : outward) < 0 ? requested + Math.PI : requested;
  const cx = nearest.x + Math.cos(aligned) * TRACK_LENGTH * 0.5;
  const cy = nearest.y + Math.sin(aligned) * TRACK_LENGTH * 0.5;
  return { ok: true, x: cx, y: cy, rotation: normAngle(aligned), snappedToId: nearest.building.id };
}

function buildingFootprintClear(world, side, candidate) {
  const def = BUILDING_TYPES[candidate.type];
  for (const building of world.buildings || []) {
    if (!building.alive) continue;
    if (building.side === side && building.type === STATION_TYPE) continue;
    if (building.side === side && isRailBuilding(building)) {
      const existing = trackEndpoints(building);
      const shared = trackEndpoints(candidate).filter(a => (
        existing.some(b => Math.hypot(a.x - b.x, a.y - b.y) <= 3.5)
      )).length;
      if (shared === 2) return false;
      if (shared === 1) continue;
    }
    if (building.type !== TRACK_TYPE) {
      if (structuresOverlap(candidate, building, 14)) return false;
      continue;
    }
    const combined = (def.radius || 0) + (building.radius || 0);
    if (Math.hypot(candidate.x - building.x, candidate.y - building.y) < combined * 0.54) return false;
  }
  const endpoints = trackEndpoints(candidate);
  for (const resource of world.resources || []) {
    if (!resource.alive || resource.amount <= 0) continue;
    const distance = pointSegmentDistance(
      resource.x,
      resource.y,
      endpoints[0].x,
      endpoints[0].y,
      endpoints[1].x,
      endpoints[1].y,
    );
    if (distance < resource.radius + 10) return false;
  }
  return true;
}

export function validateTrackPlacement(world, side, x, y, options = {}) {
  const snapped = snapTrackPlacement(world, side, x, y, options.rotation);
  if (!snapped.ok) return snapped;
  const candidate = { type: TRACK_TYPE, x: snapped.x, y: snapped.y, rotation: snapped.rotation };
  const outside = trackEndpoints(candidate)
    .some(point => point.x < 20 || point.y < 20 || point.x > WORLD.w - 20 || point.y > WORLD.h - 20);
  if (outside) return { ...snapped, ok: false, message: 'Keep rail segments inside the map boundary.' };
  if ((world.river && riverReserve(candidate.x, candidate.y, TRACK_LENGTH / 2 + 20))
    || nearVillageRail(world, candidate.x, candidate.y, TRACK_LENGTH / 2 + 32)
    || !buildingFootprintClear(world, side, candidate)) {
    return { ...snapped, ok: false, message: 'The rail bed needs a clear connected path.' };
  }
  return { ...snapped, ok: true, message: '' };
}

function findTrackAt(world, x, y, side) {
  let best = null;
  let bestDistance = Infinity;
  for (const building of world.buildings || []) {
    if (!isRailBuilding(building) || building.side !== side) continue;
    const [a, b] = trackEndpoints(building);
    const distance = pointSegmentDistance(x, y, a.x, a.y, b.x, b.y);
    if (distance < bestDistance && distance <= 24) {
      best = building;
      bestDistance = distance;
    }
  }
  return best;
}

function pointSegmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

// Tracks share endpoint sockets. The saved direction records which end the
// train entered, independent of the direction in which the player laid rail.
const railIndexes = new WeakMap();
function railIndex(world) {
  let index = railIndexes.get(world);
  if (index?.buildings === world.buildings && index.count === world.buildings.length
    && index.version === world.navigationVersion) return index;
  const byId = new Map(), cells = new Map();
  for (const track of world.buildings) {
    if (track.type !== TRACK_TYPE) continue;
    const segment = { track, ends: trackEndpoints(track) };
    byId.set(track.id, segment);
    segment.ends.forEach((point, end) => {
      const key = Math.floor(point.x / 16) + ',' + Math.floor(point.y / 16);
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push({ segment, end, point });
    });
  }
  index = { byId, cells, buildings: world.buildings, count: world.buildings.length, version: world.navigationVersion };
  railIndexes.set(world, index);
  return index;
}

function exitTrack(index, segment, exit, preferred) {
  const at = segment.ends[exit], from = segment.ends[1 - exit];
  const cx = Math.floor(at.x / 16), cy = Math.floor(at.y / 16);
  let best = null, bestHeading = -Infinity;
  for (let i = cx - 1; i <= cx + 1; i++) {
    for (let j = cy - 1; j <= cy + 1; j++) {
      const sockets = index.cells.get(i + ',' + j);
      if (!sockets) continue;
      for (const socket of sockets) {
        const other = socket.segment.track;
        if (other === segment.track || !isRailBuilding(other) || other.side !== segment.track.side
          || Math.hypot(socket.point.x - at.x, socket.point.y - at.y) > 7) continue;
        if (other.id === preferred) return socket;
        const to = socket.segment.ends[1 - socket.end];
        const heading = (at.x - from.x) * (to.x - socket.point.x) + (at.y - from.y) * (to.y - socket.point.y);
        if (heading > bestHeading || (heading === bestHeading && other.id < best?.segment.track.id)) {
          best = socket; bestHeading = heading;
        }
      }
    }
  }
  return best;
}

function routeWindow(world, train, behind, ahead) {
  if (!world?.buildings) return null;
  const index = railIndex(world);
  const segment = index.byId.get(train.trackId);
  if (!segment || !isRailBuilding(segment.track)) return null;
  const dir = train.trackDirection === -1 ? -1 : 1;
  const progress = Number.isFinite(train.progress) ? train.progress : 0.5;
  const here = { segment, dir, start: -progress * TRACK_LENGTH, end: (1 - progress) * TRACK_LENGTH };
  const pieces = [here], history = train.railHistory || [];
  for (const direction of [-1, 1]) {
    let limb = here, count = 0;
    while (direction < 0 ? limb.start > behind : limb.end < ahead) {
      const exit = limb.dir === direction ? 1 : 0;
      const previousId = direction < 0 ? history[history.length - 1 - count] ?? (count === 0 ? train.previousTrackId : null) : null;
      const next = exitTrack(index, limb.segment, exit, previousId);
      if (!next) break;
      const start = direction < 0 ? limb.start - TRACK_LENGTH : limb.end;
      limb = { segment: next.segment, dir: direction * (next.end === 0 ? 1 : -1), start, end: start + TRACK_LENGTH };
      if (direction < 0) pieces.unshift(limb); else pieces.push(limb);
      count++;
    }
  }
  return pieces;
}

function railSample(route, distance) {
  const piece = route.find(p => distance < p.end) || route[route.length - 1];
  const f = (distance - piece.start) / TRACK_LENGTH;
  const [a, b] = piece.segment.ends;
  const t = piece.dir > 0 ? f : 1 - f;
  return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), piece, progress: f };
}

function consistBounds(cars) {
  let rear = Infinity, front = -Infinity;
  for (const car of cars) {
    const profile = ROLLING_STOCK[car.role] || ROLLING_STOCK.coach, offset = Number(car.offset) || 0;
    rear = Math.min(rear, offset + profile.rear); front = Math.max(front, offset + profile.front);
  }
  return { rear, front };
}

function supportedOrigin(route, extent, wanted) {
  const lo = route[0].start - extent.rear, hi = route[route.length - 1].end - extent.front;
  return lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, wanted));
}

// Each rigid body sits on two bogie pivots sampled along its own section of
// track. On a bend, extend the sampled arc until the physical wheelbase fits.
export function getTrainCarriagePoses(world, train) {
  const cars = trainCars(train), extent = consistBounds(cars);
  const route = !train.loop && routeWindow(world, train, extent.rear - TRACK_LENGTH * 2, extent.front + TRACK_LENGTH * 2);
  const origin = route ? supportedOrigin(route, extent, 0) : 0;
  const bearing = train.rotation || 0;
  const sample = d => train.loop ? circuitPoint(train.loop, train.distanceTravelled + d) : route ? railSample(route, origin + d) :
    { x: train.x + Math.cos(bearing) * d, y: train.y + Math.sin(bearing) * d };
  return cars.map(({ role, offset = 0 }, index) => {
    const spec = ROLLING_STOCK[role] || ROLLING_STOCK.coach;
    const span = spec.axleFront - spec.axleRear;
    let rearBogie = sample(offset + spec.axleRear), frontBogie = sample(offset + spec.axleFront);
    let chord = Math.hypot(frontBogie.x - rearBogie.x, frontBogie.y - rearBogie.y);
    if (chord > 1 && chord < span - 0.05) {
      let lo = 1, hi = Math.min(3, span / chord + 0.95);
      for (let i = 0; i < 11; i++) {
        const k = (lo + hi) * 0.5;
        rearBogie = sample(offset + spec.axleRear * k); frontBogie = sample(offset + spec.axleFront * k);
        chord = Math.hypot(frontBogie.x - rearBogie.x, frontBogie.y - rearBogie.y);
        if (chord < span) lo = k; else hi = k;
      }
    }
    const rotation = chord > 1e-6 ? Math.atan2(frontBogie.y - rearBogie.y, frontBogie.x - rearBogie.x) : bearing;
    const dx = Math.cos(rotation), dy = Math.sin(rotation);
    const x = rearBogie.x - dx * spec.axleRear, y = rearBogie.y - dy * spec.axleRear;
    return { role, offset, index, x, y, rotation, frontBogie: { x: frontBogie.x, y: frontBogie.y },
      rearBogie: { x: rearBogie.x, y: rearBogie.y },
      frontCoupler: { x: x + dx * spec.front, y: y + dy * spec.front },
      rearCoupler: { x: x + dx * spec.rear, y: y + dy * spec.rear } };
  });
}

export function normalizeRailwayState(world) {
  world.trains ||= [];
  // A removed village should not leave a moving hazard on an empty map.
  for (let i = world.trains.length - 1; i >= 0; i--) {
    const train = world.trains[i];
    if (!train.loop || world.buildings.some(b => b.alive && b.id === train.stationId)) continue;
    world.trains.splice(i, 1);
    for (const u of world.units || []) {
      if (u.trainRide?.trainId !== train.id) continue;
      delete u.trainRide;
      if (u.state === 'riding') u.state = 'idle';
    }
  }
  for (const train of world.trains) {
    train.entityKind = 'train';
    train.side = Number.isInteger(train.side) ? train.side : 0;
    train.speed = Number.isFinite(train.speed) ? train.speed : TRAIN_SPEED;
    const cars = trainCars(train);
    if (train.carriages !== cars) train.carriages = cars.map(carriage => ({ ...carriage }));
    if (train.loop) continue;
    const track = world.buildings?.find(building => building.id === train.trackId && isRailBuilding(building));
    if (track) {
      train.x = Number.isFinite(train.x) ? train.x : track.x;
      train.y = Number.isFinite(train.y) ? train.y : track.y;
      train.rotation = Number.isFinite(train.rotation) ? train.rotation : track.rotation;
    }
    train.progress = Math.max(0, Math.min(1, Number.isFinite(train.progress) ? train.progress : 0.5));
    train.distanceTravelled = Math.max(0, Number(train.distanceTravelled) || 0);
    train.visualSpeed = Math.max(0, Number(train.visualSpeed) || 0);
  }
}

export function generateHogwartsStation(world, constructor) {
  if (!world || !constructor?.alive || constructor.stationGenerated) return null;
  const { createBuilding } = constructor.buildingFactory || {};
  if (typeof createBuilding !== 'function') return null;
  const side = constructor.side;
  const team = world.sides[side]?.team;
  const nation = world.sides[side]?.nation;
  const rotation = normAngle(constructor.rotation);
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const station = createBuilding(side, STATION_TYPE, constructor.x, constructor.y, true, {
    rotation, team, nation,
  });
  station.generatedFromId = constructor.id;
  station.stationReady = true;
  world.buildings.push(station);

  for (const offset of STATION_TRACK_OFFSETS) {
    const track = createBuilding(
      side,
      TRACK_TYPE,
      constructor.x + offset.x * cos - offset.y * sin,
      constructor.y + offset.x * sin + offset.y * cos,
      true,
      { rotation, team, nation },
    );
    track.stationId = station.id;
    track.snappedToId = station.id;
    world.buildings.push(track);
  }
  const starterTrack = world.buildings
    .filter(building => building.type === TRACK_TYPE && building.stationId === station.id)
    [1];
  const train = {
    id: nextTrainId(world),
    entityKind: 'train',
    type: 'hogwarts_express',
    side,
    stationId: station.id,
    trackId: starterTrack?.id ?? station.id,
    nextTrackId: null,
    x: starterTrack?.x ?? station.x,
    y: starterTrack?.y ?? station.y + 44,
    rotation,
    progress: 0.5,
    speed: TRAIN_SPEED,
    distanceTravelled: 0,
    visualSpeed: 0,
    paused: false,
    carriages: TRAIN_CARRIAGES.map(carriage => ({ ...carriage })),
  };
  world.trains ||= [];
  world.trains.push(train);
  constructor.alive = false;
  constructor.selected = false;
  constructor.stationGenerated = true;
  world.navigationVersion = (world.navigationVersion || 0) + 1;
  world.events.push({
    side,
    tone: 'good',
    text: 'Hogwarts Express Station complete. Lay connected rail to extend the route.',
  });
  return { station, train };
}

function nextTrainId(world) {
  const max = Math.max(900000, ...(world.trains || []).map(train => Number(train.id) || 0));
  return max + 1;
}

// A permanent, walkable village line is independent of the player's modular
// track graph. It cannot be severed or accidentally switched onto a spur.
export function addVillageRailway(world, town, createBuilding) {
  const radius = Math.min(725, town.x - LOOP_HALF_STRAIGHT - 40, WORLD.w - town.x - LOOP_HALF_STRAIGHT - 40);
  if (radius < 500) return;
  const loop = { x: Math.min(town.x + 45, WORLD.w - radius - LOOP_HALF_STRAIGHT - 40), y: Math.min(WORLD.h - radius - 40, Math.max(radius + 160, town.y + 180)), radius };
  const stop = circuitPoint(loop, 0);
  const station = createBuilding(town.side, STATION_TYPE, loop.x, stop.y - 44, true, {
    nation: town.nation, team: town.team,
  });
  station.villageLine = true;
  world.buildings.push(station);
  world.trains.push({
    id: nextTrainId(world), entityKind: 'train', type: 'hogwarts_express', side: town.side,
    stationId: station.id, loop, ...stop, speed: 108, visualSpeed: 0, distanceTravelled: 0,
    carriages: TRAIN_CARRIAGES.map(car => ({ ...car })),
  });
}

function advanceCircuit(train, dt) {
  if (train.dwell > 0) {
    train.dwell = Math.max(0, train.dwell - dt);
    return;
  }
  const length = circuitLength(train.loop);
  const remaining = length - (train.lapDistance || 0);
  const last = train.visualSpeed;
  train.visualSpeed = Math.min(train.speed, last + dt * 36, Math.sqrt(2 * 42 * remaining));
  const travel = (last + train.visualSpeed) * dt / 2;
  if (travel >= remaining - 0.001) {
    train.lapDistance = 0;
    train.distanceTravelled += remaining;
    train.dwell = 3;
    train.visualSpeed = 0;
  } else {
    train.lapDistance = (train.lapDistance || 0) + travel;
    train.distanceTravelled += travel;
  }
  Object.assign(train, circuitPoint(train.loop, train.distanceTravelled));
}

export function stepTrains(world, dt) {
  normalizeRailwayState(world);
  for (const train of world.trains) {
    if (train.paused && !train.awaitingTrack) { train.visualSpeed = 0; continue; }
    if (train.loop) { advanceCircuit(train, dt); continue; }
    const speed = train.speed || TRAIN_SPEED, seconds = Math.max(0, dt);
    const brakingDistance = speed * speed / (2 * 21);
    const lookAhead = speed * seconds + brakingDistance;
    const extent = consistBounds(train.carriages);
    let route = routeWindow(world, train, extent.rear, extent.front + lookAhead);
    if (!route) {
      const replacement = findTrackAt(world, train.x, train.y, train.side);
      if (!replacement) { train.visualSpeed = 0; continue; }
      train.trackId = replacement.id; train.trackDirection = 1; train.progress = 0.5;
      train.railHistory = [];
      route = routeWindow(world, train, extent.rear, extent.front + lookAhead);
    }
    const origin = supportedOrigin(route, extent, 0);
    const clearance = Math.max(0, route[route.length - 1].end - extent.front - origin);
    const desired = Math.min(speed, Math.sqrt(2 * 21 * clearance));
    const last = train.visualSpeed || 0;
    const nextSpeed = desired >= last ? Math.min(desired, last + seconds * 14) : Math.max(desired, last - seconds * 21);
    const moved = seconds * (last + nextSpeed) / 2;
    const target = supportedOrigin(route, extent, origin + moved);
    const next = railSample(route, target);
    const current = route.find(piece => piece.segment.track.id === train.trackId && piece.start <= 0 && piece.end >= 0);
    const entered = route.slice(route.indexOf(current) + 1, route.indexOf(next.piece) + 1);
    if (entered.length) {
      const history = train.railHistory ||= [];
      let previous = train.trackId;
      for (const piece of entered) { history.push(previous); previous = piece.segment.track.id; }
      if (history.length > 8) history.splice(0, history.length - 8);
      train.previousTrackId = history[history.length - 1];
    }
    train.trackId = next.piece.segment.track.id; train.trackDirection = next.piece.dir;
    train.progress = next.progress; train.x = next.x; train.y = next.y;
    train.rotation = normAngle((next.piece.segment.track.rotation || 0) + (next.piece.dir < 0 ? Math.PI : 0));
    const travelled = Math.max(0, target - origin);
    train.awaitingTrack = clearance - travelled < 1e-4;
    train.paused = train.awaitingTrack;
    train.visualSpeed = train.paused ? 0 : nextSpeed;
    train.distanceTravelled += travelled;
  }
}

export function completeGeneratedStations(world, createBuilding) {
  for (const building of [...world.buildings]) {
    if (building.alive && building.complete && building.type === STATION_CONSTRUCTOR_TYPE
      && !building.stationGenerated) {
      building.buildingFactory = { createBuilding };
      generateHogwartsStation(world, building);
      delete building.buildingFactory;
    }
  }
}
