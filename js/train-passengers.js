import { applyMoveOrder, haltOrder } from './formations.js';
import { areAlliedSides } from './teams.js';
import { circuitPoint } from './railway-geometry.js';
import { getTrainCarriagePoses, ROLLING_STOCK } from './railways.js';
import { isBroomWitch, unitElevation } from './witch-flight.js';

export const TRAIN_SEATS = 4;

export function villageTrain(world, building) {
  if (!building?.alive || !(building.villageLine || building.type === 'town_center')) return null;
  return world.trains?.find(t => t.loop && t.side === building.side);
}

export function passengers(world, train) {
  return world.units.filter(u => u.alive && u.trainRide?.trainId === train.id);
}

function platform(train, seat) {
  const stop = circuitPoint(train.loop, 0);
  return { x: stop.x + train.carriages[seat >> 1].offset + (seat % 2 ? 18 : -18), y: stop.y + 38 };
}

function available(unit) {
  return unit.alive && !unit.trainRide && !unit.wallOrder && !unit.wallMount && !unit.wallTravel
    && unit.state !== 'flee' && !['gun', 'cav', 'starwars_pulse_cannon'].includes(unit.type);
}

// A player can call a duelist from the allied AI without taking control of its
// workforce or commandeering another human player's troops.
export function trainOrder(world, side, trainId, action, unitIds = []) {
  const train = world.trains.find(t => t.loop && t.id === trainId);
  const fail = message => ({ ok: false, message });
  if (!train || !areAlliedSides(world, train.side, side)) return fail('Choose a friendly train.');
  const riders = passengers(world, train);
  if (action === 'unload') {
    let count = 0;
    for (const u of riders) {
      if (u.trainRide.requestedBy !== side) continue;
      if (u.trainRide.aboard) u.trainRide.exit = true;
      else { haltOrder([u]); delete u.trainRide; }
      count++;
    }
    return count ? { ok: true, message: 'Boarding cancelled. Riders leave at the station.' } : fail('No passengers to unload.');
  }

  const free = Array.from({ length: TRAIN_SEATS }, (_, i) => i)
    .filter(i => !riders.some(u => u.trainRide.seat === i));
  if (!free.length) return fail('Both coaches are full.');
  let candidates;
  if (action === 'board' && Array.isArray(unitIds)) {
    const wanted = new Set(unitIds);
    candidates = world.units.filter(u => u.side === side && wanted.has(u.id) && available(u));
  } else if (action === 'wizard' || action === 'witch') {
    if (side !== train.side && world.sides[train.side].controller !== 'ai') return fail('Only the village commander can send duelists.');
    const stop = platform(train, free[0]);
    const distance = u => Math.hypot(u.x - stop.x, u.y - stop.y);
    const types = action === 'wizard' ? ['wizard_duelist'] : ['witch_duelist', 'broom_rider'];
    candidates = world.units.filter(u => u.side === train.side && available(u) && types.includes(u.unitType))
      .sort((a, b) => distance(a) - distance(b)).slice(0, 1);
    if (!candidates.length) return fail('No free ' + action + ' yet. Try again after the next recruits arrive.');
  } else return fail('Unknown train order.');

  const count = Math.min(free.length, candidates.length);
  if (!count) return fail('Select foot soldiers, villagers or spellcasters on the ground.');
  for (let i = 0; i < count; i++) {
    const u = candidates[i], seat = free[i], point = platform(train, seat);
    u.trainRide = { trainId, seat, requestedBy: side, expires: world.time + 180 };
    u.job = u.workAction = u.target = u.deferredAttack = null;
    u.selected = false;
    applyMoveOrder([u], point.x, point.y, 'line');
  }
  return { ok: true, message: count + ' heading to the platform. Boarding at the next stop.' };
}

export function updatePassengers(world, train, poses) {
  for (const u of passengers(world, train)) {
    const ride = u.trainRide;
    const berth = platform(train, ride.seat);
    if (!ride.aboard) {
      if (world.time > ride.expires || u.state === 'flee') {
        delete u.trainRide;
        world.events.push({ side: ride.requestedBy, text: 'A passenger missed the train. Seat released.', tone: 'danger' });
        continue;
      }
      if (!(train.dwell > 0) || Math.hypot(u.x - berth.x, u.y - berth.y) > 22) continue;
      haltOrder([u]);
      ride.aboard = true;
      u.state = 'riding';
      u.moving = false;
      if (isBroomWitch(u)) {
        u.flightHeight = u.pFlightHeight = u.flightVx = u.flightVy = u.flightBank = u.flightVerticalVelocity = 0;
        u.flightState = 'grounded';
      }
    }
    if (ride.exit && train.dwell > 0) {
      delete u.trainRide;
      u.state = 'idle';
      u.x = u.px = berth.x;
      u.y = u.py = berth.y;
      continue;
    }
    const coach = poses[ride.seat >> 1], offset = ride.seat % 2 ? 18 : -18;
    u.x = u.px = coach.x + Math.cos(coach.rotation) * offset;
    u.y = u.py = coach.y + Math.sin(coach.rotation) * offset;
  }
}

// Intersect relative motion with the car's local rectangle. Both wheelbase
// poses are sampled from the rails so the hit area bends with each coach.
function sweptHit(u, before, after) {
  const spec = ROLLING_STOCK[after.role];
  const cos = Math.cos(after.rotation), sin = Math.sin(after.rotation);
  const dx = u.x - after.x, dy = u.y - after.y;
  const px = u.px - before.x, py = u.py - before.y;
  const c = Math.cos(before.rotation), s = Math.sin(before.rotation);
  const along = px * c + py * s, across = py * c - px * s;
  const width = 10 + u.radius;
  let enter = 0, leave = 1;
  function clip(a, b, lo, hi) {
    if (a === b) return a >= lo && a <= hi;
    const t1 = (lo - a) / (b - a), t2 = (hi - a) / (b - a);
    enter = Math.max(enter, Math.min(t1, t2));
    leave = Math.min(leave, Math.max(t1, t2));
    return enter <= leave;
  }
  return clip(along, dx * cos + dy * sin, spec.rear - u.radius, spec.front + u.radius)
    && clip(across, dy * cos - dx * sin, -width, width);
}

export function trainImpacts(world, before, after, hit) {
  for (const car of after) {
    const prior = before[car.index];
    const travel = Math.hypot(car.x - prior.x, car.y - prior.y);
    if (travel < 1e-6) continue;
    world.tgtGrid.forEach(car.x, car.y, 90 + travel, index => {
      const unit = world.active[index];
      if (!unit.alive || unit.trainRide?.aboard || unit.wallMount || unitElevation(unit) > 18) return;
      if (sweptHit(unit, prior, car)) hit(unit);
    });
  }
}

export function trainStationAt(world, x, y, rotation = 0) {
  for (const train of world.trains || []) {
    if (!train.loop || Math.hypot(x - train.x, y - train.y) > 220) continue;
    for (const car of getTrainCarriagePoses(world, train)) {
      const dx = x - car.x + Math.sin(rotation) * 14, dy = y - car.y + Math.cos(rotation) * 14;
      const c = Math.cos(car.rotation), s = Math.sin(car.rotation);
      const spec = ROLLING_STOCK[car.role], along = dx * c + dy * s;
      if (along >= spec.rear - 10 && along <= spec.front + 10 && Math.abs(dy * c - dx * s) <= 26) {
        return world.buildings.find(b => b.id === train.stationId && b.alive);
      }
    }
  }
  return null;
}
