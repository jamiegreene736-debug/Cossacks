import test from 'node:test';
import assert from 'node:assert/strict';

import { createWorld, step } from '../js/sim.js';
import { clearWorkerJobs, createBuilding, placeWallRun, planWallRun } from '../js/economy.js';
import { fortificationEndpoints } from '../js/fortifications.js';
import { createGameSnapshot, restoreGameSnapshot } from '../js/savegame.js';
import { Commander } from '../js/ai.js';

function ring(world, radius, direction = 1, count = 64) {
  const town = world.buildings[0];
  const path = Array.from({ length: count }, (_, i) => {
    const t = direction * i * Math.PI / 32;
    return { x: town.x + radius * Math.cos(t), y: town.y + radius * Math.sin(t) };
  });
  const args = [world, 0, path[0].x, path[0].y, path.at(-1).x, path.at(-1).y];
  return {
    preview: () => planWallRun(...args, 'horizontal', path),
    build: () => placeWallRun(...args, world.units.filter(u => u.side === 0 && u.type === 'villager'), 'horizontal', path),
  };
}

function checkClosed(sections) {
  assert.ok(sections.length > 10);
  for (const [i, section] of sections.entries()) {
    const a = fortificationEndpoints(section)[1];
    const b = fortificationEndpoints(sections[(i + 1) % sections.length])[0];
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 0.001, `gap after section ${i}`);
    assert.ok(section.w > 0 && section.w <= 88);
  }
  assert.ok(sections.some(section => section.w >= 87.999), 'a full section remains available for a gate');
}

test('British opening loops close in either direction and skirt live deposits without consuming them', () => {
  for (const radius of [180, 225, 300, 375, 450, 580, 700]) {
    for (const direction of [-1, 1]) {
      const world = createWorld({ playerNation: 'england', startMode: 'unlimited' });
      const order = ring(world, radius, direction, radius > 600 ? 65 : 64);
      const before = structuredClone(world.resources);
      const preview = order.preview();
      assert.ok(preview.ok && preview.closed && !preview.limitedByObstacle, preview.message);
      assert.deepEqual(world.resources, before);
      if (radius === 375) assert.ok(preview.blockers.some(r => r.type === 'gold'));
      if (radius === 580) assert.ok(preview.blockers.some(r => r.type === 'stone'));
      const placed = order.build();
      assert.deepEqual(placed.segments, preview.segments);
      checkClosed(placed.buildings);
      for (const r of preview.blockers.filter(r => r.entityKind === 'resource')) {
        assert.deepEqual(r, before.find(item => item.id === r.id));
      }
    }
  }
});

test('standard opening reserves no unpaid foundations and finishes the queued loop after a reload', () => {
  let world = createWorld({ playerNation: 'england' });
  for (let i = 0; i < 140; i++) step(world, 1 / 30);
  const order = ring(world, 300, 1, 65).build();
  assert.equal(order.buildings.length, 4);
  assert.equal(world.sides[0].resources.stone, 20);
  assert.equal(world.wallClearings.length, 4);
  checkClosed([...order.buildings, ...order.pending]);
  for (let i = 0; i < 1500; i++) step(world, 1 / 30);
  assert.ok(order.buildings.at(-1).complete);
  assert.equal(world.wallClearings.length, 4);
  world = restoreGameSnapshot(createGameSnapshot(world, new Commander(world, 1), {})).world;
  world.state = 'running';
  world.sides[0].resources.stone += order.pending.length * 25;
  for (let i = 0; i < 7000; i++) step(world, 1 / 30);
  const walls = world.buildings.filter(b => b.type === 'wall' && b.side === 0);
  assert.equal(walls.length, order.requestedCount);
  assert.ok(walls.every(b => b.complete && !b.queuedWall));
  assert.equal(world.sides[0].resources.stone, 20);
  checkClosed(walls);
});

test('reassigning the builders cancels unfunded sections and leaves trees intact', () => {
  const world = createWorld({ playerNation: 'england' });
  for (let i = 0; i < 140; i++) step(world, 1 / 30);
  const order = ring(world, 375).build();
  const trees = structuredClone(world.resources);
  clearWorkerJobs(world.units.filter(u => u.side === 0));
  world.sides[0].resources.stone = 1200;
  step(world, 1 / 30);
  assert.equal(order.buildings.at(-1).queuedWall, undefined);
  assert.equal(world.sides[0].resources.stone, 1200);
  assert.deepEqual(world.resources, trees);
});

test('a genuine building collision marks the object and rejects the loop without charging', () => {
  const world = createWorld({ playerNation: 'england', startMode: 'unlimited' });
  world.sides[0].unlimitedResources = false;
  const town = world.buildings[0];
  const house = createBuilding(0, 'house', town.x - 400, town.y, true);
  world.buildings.push(house);
  const stone = world.sides[0].resources.stone;
  const order = ring(world, 400);
  const preview = order.preview();
  assert.ok(preview.blockers.includes(house));
  assert.ok(preview.closed && preview.limitedByObstacle);
  assert.equal(order.build().ok, false);
  assert.equal(world.sides[0].resources.stone, stone);
  assert.ok(!world.buildings.some(b => b.type === 'wall'));
});

test('a single village loop closes a section short or beyond the starting point', () => {
  for (const count of [63, 67]) {
    const world = createWorld({ playerNation: 'england', startMode: 'unlimited' });
    const order = ring(world, 560, 1, count).build();
    assert.ok(order.ok && order.closed, order.message);
    checkClosed(order.buildings);
  }
});

test('one stroke pins both ends across a long, uneven gap in either direction', () => {
  for (const reverse of [false, true]) {
    const world = createWorld({ playerNation: 'england', startMode: 'unlimited' });
    world.resources = [];
    const left = createBuilding(0, 'wall', 1456, 2400, true);
    const right = createBuilding(0, 'wall', 2175, 2480, false, { orientation: 0.3 });
    world.buildings.push(left, right);
    const ends = [fortificationEndpoints(left)[1], fortificationEndpoints(right)[0]];
    const path = [{ x: 1514, y: 2390 }, { x: 1545, y: 2420 }, { x: 1780, y: 2330 },
      { x: 2100, y: 2450 }, { x: 2120, y: 2470 }];
    if (reverse) { path.reverse(); ends.reverse(); }
    const args = [world, 0, path[0].x, path[0].y, path.at(-1).x, path.at(-1).y];
    const preview = planWallRun(...args, 'horizontal', path);
    const result = placeWallRun(...args, world.units, 'horizontal', path);
    assert.ok(result.ok && result.joined, result.message);
    assert.deepEqual(result.segments, preview.segments);
    assert.ok(result.buildings.length > 5);
    let point = ends[0];
    for (const section of result.buildings) {
      const [a, b] = fortificationEndpoints(section);
      assert.ok(Math.hypot(point.x - a.x, point.y - a.y) < 0.001);
      point = b;
    }
    assert.ok(Math.hypot(point.x - ends[1].x, point.y - ends[1].y) < 0.001);
  }
});

test('a blocked connection spends nothing and low stone queues the exact remainder', () => {
  const world = createWorld({ playerNation: 'england', startMode: 'unlimited' });
  world.sides[0].unlimitedResources = false;
  world.sides[0].resources.stone = 50;
  world.resources = [];
  const left = createBuilding(0, 'wall', 1456, 2400, true);
  const right = createBuilding(0, 'gate', 2152, 2400, true);
  const house = createBuilding(0, 'house', 1860, 2400, true);
  world.buildings.push(left, right, house);
  const draw = () => placeWallRun(world, 0, 1500, 2400, 2100, 2400, world.units);
  const blocked = draw();
  assert.equal(blocked.ok, false);
  assert.ok(blocked.blockers.includes(house));
  assert.equal(world.sides[0].resources.stone, 50);
  world.buildings.pop();
  const result = draw();
  assert.equal(result.buildings.length, 2);
  assert.equal(world.sides[0].resources.stone, 0);
  assert.equal(result.buildings[1].queuedWall.length, 5);
  assert.deepEqual(fortificationEndpoints(result.pending.at(-1))[1], fortificationEndpoints(right)[0]);
});
