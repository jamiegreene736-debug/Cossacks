import test from 'node:test';
import assert from 'node:assert/strict';

import { issuePrimaryUnitCommand } from '../js/input.js';
import { pointBlocksGround } from '../js/navigation.js';
import { Commander } from '../js/ai.js';
import { assignBuilders, createBuilding } from '../js/economy.js';
import { applyAttackOrder, applyMoveOrder, haltOrder } from '../js/formations.js';
import {
  assignInfantryToWall, resolveWallStairAttachment, wallSlot, wallStairPoint,
} from '../js/fortifications.js';
import { createWorld, spawnUnit, step } from '../js/sim.js';

function fort() {
  const world = createWorld({ playerNation: 'england', enemyNation: 'ottoman' });
  world.resources = [];
  world.units = [];
  world.buildings = world.buildings.filter(b => b.type === 'town_center');
  const raise = (type, x, y) => {
    const b = createBuilding(0, type, x, y, true, { orientation: 0 });
    world.buildings.push(b);
    return b;
  };
  const stairs = host => {
    const fit = resolveWallStairAttachment(world, 0, host.x, host.y);
    const b = createBuilding(0, 'wall_stairs', fit.x, fit.y, true, fit);
    world.buildings.push(b);
    return b;
  };
  const first = raise('wall', 1100, 1900);
  const gate = raise('gate', 1196, 1900);
  const last = raise('wall', 1292, 1900);
  const stair = stairs(first);
  const foot = wallStairPoint(stair, first, 0);
  const guard = spawnUnit(world, 0, 'musk', foot.x, foot.y);
  return { world, first, gate, last, stair, foot, guard, raise, stairs };
}

function marchUntil(world, unit, done) {
  for (let i = 0; i < 1800 && !done(); i++) {
    const { x, y, wallElevation } = unit;
    step(world, 1 / 30);
    assert.ok(Math.hypot(unit.x - x, unit.y - y) <= unit.speed / 30 + 0.12,
      'a normal movement command cannot relocate a defender');
    if (wallElevation !== undefined) assert.equal(unit.pWallElevation, wallElevation);
  }
  assert.ok(done(), 'the ordered destination was reached');
}

test('reissuing a wall command mid-ascent keeps the same flight and honors the picked lane', () => {
  const { world, first, last, guard } = fort();
  assignInfantryToWall(world, [guard], first);
  marchUntil(world, guard, () => guard.wallElevation > 8);
  const elevation = guard.wallElevation;
  const aim = wallSlot(last, 3);
  assert.equal(assignInfantryToWall(world, [guard], last, aim).assigned, 1);
  assert.equal(guard.wallElevation, elevation);
  assert.ok(guard.wallAscent);
  marchUntil(world, guard, () => Boolean(guard.wallMount));
  assert.deepEqual([guard.x, guard.y, guard.wallMount.slotIndex], [aim.x, aim.y, 3]);
});

test('a normal formation move descends through the nearest usable flight and resumes on ground', () => {
  const { world, first, last, guard, stairs } = fort();
  assignInfantryToWall(world, [guard], last);
  marchUntil(world, guard, () => Boolean(guard.wallMount));
  const near = stairs(last);
  const foot = wallStairPoint(near, last, 0);
  const destination = { x: foot.x, y: foot.y + near.stairSide * 70 };
  applyMoveOrder([guard], destination.x, destination.y, 'line');
  marchUntil(world, guard, () => Boolean(guard.wallTravel?.descending));
  assert.equal(guard.wallTravel.points.at(-1).wallId, near.id);
  marchUntil(world, guard, () => Math.hypot(guard.x - destination.x, guard.y - destination.y) <= 5);
  assert.equal(guard.wallElevation, 0);
  assert.equal(guard.wallMount, null);
  assert.notEqual(first.id, last.id);
});

test('ordering a defender to a detached wall descends, crosses the ground and climbs again', () => {
  const { world, first, guard, raise, stairs } = fort();
  const detached = raise('wall', 1500, 1890);
  stairs(detached);
  assignInfantryToWall(world, [guard], first);
  marchUntil(world, guard, () => Boolean(guard.wallMount));
  assert.equal(assignInfantryToWall(world, [guard], detached).assigned, 1);
  assert.ok(guard.wallTravel.descending);
  assert.equal(guard.wallElevation, 40);
  marchUntil(world, guard, () => guard.wallElevation === 0);
  marchUntil(world, guard, () => guard.wallMount?.wallId === detached.id);
});

test('halt cancels a ground approach and a CPU wall guard keeps its post across planning cycles', () => {
  const { world, first, foot, guard } = fort();
  guard.x += 100;
  assignInfantryToWall(world, [guard], first);
  haltOrder([guard]);
  step(world, 1 / 30);
  assert.equal(guard.wallOrder, null);
  for (let i = 0; i < 7; i++) spawnUnit(world, 0, 'musk', foot.x + i * 12, foot.y + 14);
  const commander = new Commander(world, 0);
  commander.arrangeHomeGuard();
  const assigned = world.units.filter(u => u.wallOrder);
  assert.equal(assigned.length, 2);
  commander.arrangeHomeGuard();
  assert.equal(world.units.filter(u => u.wallOrder).length, 2);
  assert.ok(assigned.every(u => !u.wallCommand));
});

test('a defender can fire on a close explicit target and descends for one beyond range', () => {
  const { world, first, guard } = fort();
  assignInfantryToWall(world, [guard], first);
  marchUntil(world, guard, () => Boolean(guard.wallMount));
  world.time = 400;
  const target = spawnUnit(world, 1, 'pike', first.x + 60, first.y + 80);
  applyAttackOrder([guard], target);
  step(world, 1 / 30);
  assert.ok(guard.wallMount);
  target.x += guard.range * 3;
  applyAttackOrder([guard], target);
  step(world, 1 / 30);
  assert.ok(guard.wallTravel.descending);
});

test('a squad reserves distinct physical positions on the two ranks of a sharp turn', () => {
  const { world, first, gate, last, foot, guard } = fort();
  world.buildings = world.buildings.filter(b => b !== gate && b !== last);
  const angle = Math.PI * 5 / 6;
  const bent = createBuilding(0, 'wall', first.x + 44 + Math.cos(angle) * 44,
    first.y + Math.sin(angle) * 44, true, { orientation: angle });
  world.buildings.push(bent);
  const squad = [guard];
  for (let i = 1; i < 20; i++) squad.push(spawnUnit(world, 0, 'pike', foot.x + i, foot.y + 12));
  const result = assignInfantryToWall(world, squad, first);
  assert.ok(result.assigned >= 10 && result.assigned < 20);
  const stations = squad.map(u => u.wallOrder).filter(Boolean);
  for (const [i, a] of stations.entries()) {
    for (const b of stations.slice(i + 1)) {
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 10);
    }
  }
});

test('a defender stranded by lost stairs holds elevation until a rebuilt flight can take the ground order', () => {
  const { world, first, guard, stair, stairs } = fort();
  assignInfantryToWall(world, [guard], first);
  marchUntil(world, guard, () => Boolean(guard.wallMount));
  stair.alive = false;
  world.navigationVersion++;
  applyMoveOrder([guard], first.x, first.y + 180, 'line');
  step(world, 1 / 30);
  assert.ok(guard.wallMount);
  assert.equal(guard.wallElevation, 40);
  const rebuilt = stairs(first);
  world.navigationVersion++;
  marchUntil(world, guard, () => Boolean(guard.wallTravel?.descending));
  assert.equal(guard.wallTravel.points.at(-1).wallId, rebuilt.id);
});

test('two marching files occupy separate stair treads and separate lanes on the level gate bridge', () => {
  const { world, last, gate, stair, guard } = fort();
  const foot = wallStairPoint(stair, null, 0);
  const other = spawnUnit(world, 0, 'pike', foot.x + 14, foot.y);
  assert.equal(assignInfantryToWall(world, [guard, other], last).assigned, 2);
  assert.ok(Math.abs(guard.orderX - other.orderX) >= 10);
  const crossed = new Map();
  for (let tick = 0; tick < 520 && crossed.size < 2; tick++) {
    step(world, 1 / 30);
    for (const soldier of [guard, other]) {
      if (Math.abs(soldier.x - gate.x) < 3) {
        assert.equal(soldier.wallElevation, 57);
        crossed.set(soldier.id, soldier.y);
      }
    }
  }
  assert.equal(crossed.size, 2);
  assert.ok(Math.abs(crossed.get(guard.id) - crossed.get(other.id)) >= 10);
});

test('a builder can leave the finished masonry, climb, cross the gate and descend for work', () => {
  const { world, first, last, stair } = fort();
  world.units = [];
  first.complete = false;
  first.progress = 0;
  const worker = spawnUnit(world, 0, 'villager', first.x, first.y - stair.stairSide);
  assert.ok(assignBuilders(world, [worker], first));
  for (let i = 0; i < 300 && !first.complete; i++) step(world, 1 / 30);
  assert.ok(first.complete);
  assert.equal(pointBlocksGround(world, worker.x, worker.y, worker.radius + 2), false);

  const clickDeck = wall => {
    const slot = wallSlot(wall, 4);
    return issuePrimaryUnitCommand(world, [worker], slot.x, slot.y - slot.elevation);
  };
  assert.ok(clickDeck(first));
  assert.equal(worker.wallOrder?.stairId, stair.id);
  assert.equal(worker.job, null);
  marchUntil(world, worker, () => worker.wallElevation > 0 && worker.wallElevation < 40);
  marchUntil(world, worker, () => worker.wallMount?.wallId === first.id);
  assert.ok(clickDeck(last));
  marchUntil(world, worker, () => worker.wallElevation > 40);
  marchUntil(world, worker, () => worker.wallMount?.wallId === last.id);

  const site = createBuilding(0, 'house', last.x, last.y + stair.stairSide * 180, false);
  world.buildings.push(site);
  const initialProgress = site.progress;
  assert.ok(assignBuilders(world, [worker], site));
  marchUntil(world, worker, () => Boolean(worker.wallTravel?.descending));
  marchUntil(world, worker, () => !worker.wallTravel);
  assert.equal(worker.wallElevation, 0);
  assert.equal(site.progress, initialProgress);
  marchUntil(world, worker, () => site.complete);
});

test('a villager keeps their work order when the wall has no completed staircase', () => {
  const { world, first, foot, stair } = fort();
  stair.complete = false;
  const worker = spawnUnit(world, 0, 'woman_villager', foot.x, foot.y);
  assignBuilders(world, [worker], stair);
  const job = worker.job;
  const result = assignInfantryToWall(world, [worker], first);
  assert.equal(result.assigned, 0);
  assert.match(result.message, /complete a Stone Staircase/);
  assert.equal(worker.job, job);
});
