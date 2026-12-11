import test from 'node:test';
import assert from 'node:assert/strict';

import { createWorld, damage, spawnUnit, step } from '../js/sim.js';
import {
  assignBuilders, createBuilding, placeBuilding, placeWallRun, planWallRun, validatePlacement,
} from '../js/economy.js';
import {
  assignMusketeersToWall, dismountWallUnit, dismountWallUnits, fortificationAxis,
  fortificationEndpoints, fortificationInteriorSide, getGateOpenProgress,
  GATE_PASSABLE_PROGRESS, isGatePassable,
  lineIntersectsFortification, pointInsideFortification, wallSlot, wallSlotCount,
  resolveUnitFortificationCollision, toggleGate, updateWallAssignment,
} from '../js/fortifications.js';
import { OPENING_PEACE_SECONDS } from '../js/truce.js';

function makeWorld() {
  // Fixed settlement for the hand-authored snap and construction coordinates.
  const world = createWorld({ sides: [
    { nation: 'england', startPosition: { x: 820, y: 2100 } },
    { nation: 'ottoman' },
  ] });
  world.time = OPENING_PEACE_SECONDS;
  return world;
}

function builder() {
  return { id: 99, alive: true, side: 0, type: 'villager', job: null };
}

test('stone walls and gates snap into a connected fortification run', () => {
  const world = makeWorld();
  const worker = builder();

  const first = placeBuilding(world, 0, 'wall', 660, 1800, [worker], { orientation: 'horizontal' });
  assert.equal(first.ok, true);
  assert.equal(first.building.orientation, 'horizontal');
  assert.equal(world.sides[0].resources.stone, 95);

  const nextPreview = validatePlacement(world, 0, 'wall', 746, 1803, { orientation: 'horizontal' });
  assert.equal(nextPreview.ok, true);
  assert.equal(nextPreview.snappedToId, first.building.id);
  assert.equal(nextPreview.x, 748);
  assert.equal(nextPreview.y, 1800);

  const second = placeBuilding(world, 0, 'wall', 746, 1803, [worker], { orientation: 'horizontal' });
  assert.equal(second.ok, true);
  assert.deepEqual(fortificationEndpoints(first.building)[1], fortificationEndpoints(second.building)[0]);

  const gate = placeBuilding(world, 0, 'gate', 844, 1801, [worker], { orientation: 'horizontal' });
  assert.equal(gate.ok, true);
  assert.equal(gate.building.x, 844);
  assert.equal(gate.building.y, 1800);
  assert.equal(gate.building.orientation, 'horizontal');
  assert.equal(world.sides[0].resources.stone, 25);
  assert.equal(world.sides[0].resources.wood, 300);

  const duplicate = validatePlacement(world, 0, 'wall', 660, 1800, { orientation: 'horizontal' });
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.message, /overlaps/i);
});

test('a rotated wall snaps to an endpoint to form an isometric corner', () => {
  const world = makeWorld();
  const first = createBuilding(0, 'wall', 660, 1800, true, { orientation: 'horizontal' });
  world.buildings.push(first);
  const endpoint = fortificationEndpoints(first)[1];
  const diagonal = fortificationAxis('diagonal');
  const expected = { x: endpoint.x + diagonal.x * 44, y: endpoint.y + diagonal.y * 44 };

  const preview = validatePlacement(
    world,
    0,
    'wall',
    expected.x + 4,
    expected.y - 3,
    { orientation: 'diagonal' },
  );
  assert.equal(preview.ok, true);
  assert.equal(preview.snappedToId, first.id);
  assert.ok(Math.abs(preview.x - expected.x) < 0.001);
  assert.ok(Math.abs(preview.y - expected.y) < 0.001);
});

test('dragged wall runs place the longest affordable contiguous prefix', () => {
  const world = makeWorld();
  const worker = builder();
  // Keep the run north of the Town Center so settlement footprints cannot reject
  // the first section as "too close".
  const plan = planWallRun(world, 0, 1100, 1600, 2100, 1600, 'horizontal');

  assert.equal(plan.ok, true);
  assert.equal(plan.requestedCount, 12);
  assert.equal(plan.segments.length, 4, '120 starting stone affords four 25-stone sections');
  assert.equal(plan.limitedByResources, true);
  assert.deepEqual(plan.segments.map(segment => segment.x), [1100, 1188, 1276, 1364]);

  const placed = placeWallRun(world, 0, 1100, 1600, 2100, 1600, [worker], 'horizontal');
  assert.equal(placed.ok, true);
  assert.equal(placed.buildings.length, 4);
  assert.equal(world.sides[0].resources.stone, 20);
  assert.equal(worker.job.targetId, placed.buildings[0].id);
  assert.deepEqual(worker.job.queue, placed.buildings.slice(1).map(building => building.id));
});

test('one wall order can wind across the map for more than 256 connected sections', () => {
  const path = [{ x: 650, y: 700 }];
  // Snake down the west bank without crossing the river.
  for (let row = 0; row < 8; row++) {
    const direction = row % 2 === 0 ? 1 : -1;
    const x = direction === 1 ? 3860 : 650;
    const y = 700 + 640 * row;
    path.push({ x, y });
    if (row === 7) break;
    for (let turn = 1; turn <= 16; turn++) {
      const angle = Math.PI * turn / 16;
      path.push({ x: x + direction * 320 * Math.sin(angle), y: y + 320 * (1 - Math.cos(angle)) });
    }
  }
  for (const unlimited of [false, true]) {
    const world = makeWorld();
    world.resources = [];
    world.buildings = [createBuilding(0, 'town_center', 650, 300, true)];
    const side = world.sides[0];
    side.unlimitedResources = unlimited;
    side.resources.stone = unlimited ? 0 : 10000;
    const worker = builder();
    const run = placeWallRun(world, 0, path[0].x, path[0].y, path.at(-1).x, path.at(-1).y,
      [worker], 'horizontal', path);
    assert.ok(run.requestedCount > 300);
    assert.equal(run.buildings.length, run.requestedCount, run.message);
    assert.equal(worker.job.queue.length, run.buildings.length - 1);
    assert.equal(side.resources.stone, unlimited ? 0 : 10000 - run.buildings.length * 25);
    for (let i = 1; i < run.buildings.length; i++) {
      const ends = fortificationEndpoints(run.buildings[i - 1]);
      assert.ok(fortificationEndpoints(run.buildings[i]).some(a =>
        ends.some(b => Math.hypot(a.x - b.x, a.y - b.y) < 0.001)));
    }
  }
});

test('a freehand wall run starts on an existing endpoint and keeps every section connected', () => {
  const world = makeWorld();
  world.resources = [];
  world.sides[0].resources.stone = 1000;
  const existing = createBuilding(0, 'wall', 900, 1600, true, { orientation: 'horizontal' });
  world.buildings.push(existing);
  const existingEnd = fortificationEndpoints(existing)[1];
  const path = [
    { x: existingEnd.x + 3, y: existingEnd.y + 2 },
    { x: 1080, y: 1605 },
    { x: 1190, y: 1650 },
    { x: 1290, y: 1740 },
  ];

  const plan = planWallRun(
    world, 0, path[0].x, path[0].y, path.at(-1).x, path.at(-1).y, 'horizontal', path,
  );

  assert.equal(plan.ok, true);
  assert.ok(plan.segments.length >= 4);
  const first = { ...plan.segments[0], w: 88, h: 28 };
  assert.ok(fortificationEndpoints(first).some(endpoint => (
    Math.hypot(endpoint.x - existingEnd.x, endpoint.y - existingEnd.y) < 0.001
  )));
  for (let index = 1; index < plan.segments.length; index++) {
    const previous = { ...plan.segments[index - 1], w: 88, h: 28 };
    const current = { ...plan.segments[index], w: 88, h: 28 };
    const previousEnds = fortificationEndpoints(previous);
    const currentEnds = fortificationEndpoints(current);
    assert.ok(previousEnds.some(left => currentEnds.some(right => (
      Math.hypot(left.x - right.x, left.y - right.y) < 0.001
    ))), `sections ${index} and ${index + 1} share an exact endpoint`);
  }
  assert.equal(plan.curved, true);
  assert.ok(new Set(plan.segments.map(segment => segment.orientation.toFixed(3))).size > 2);
});

test('a click or a drag bridges the offset gap between an angled wall and a straight wall', () => {
  for (const gesture of ['click', 'drag', 'reverse drag']) {
    const world = makeWorld();
    const a = createBuilding(0, 'wall', 850, 1650, true, { orientation: -Math.PI / 6 });
    const start = fortificationEndpoints(a)[1];
    const end = { x: start.x + 19, y: start.y + 30 };
    const b = createBuilding(0, 'wall', end.x + 44, end.y, true);
    world.buildings.push(a, b);
    world.resources = [];
    const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    const hover = validatePlacement(world, 0, 'wall', mid.x, mid.y);
    assert.equal(hover.ok, true);
    assert.ok(Math.abs(hover.w - Math.hypot(19, 30)) < 0.001);
    const [from, to] = gesture === 'click' ? [mid, mid]
      : gesture === 'drag' ? [start, end] : [end, start];
    const args = [world, 0, from.x, from.y, to.x, to.y];
    const plan = planWallRun(...args, 'horizontal', [from, to]);
    assert.equal(plan.segments.length, 1);
    assert.equal(plan.segments[0].w, hover.w);

    world.resources.push({ x: mid.x, y: mid.y, radius: 15, alive: true, amount: 50 });
    const stone = world.sides[0].resources.stone;
    assert.equal(placeWallRun(...args, [builder()], 'horizontal', [from, to]).ok, false);
    assert.equal(world.sides[0].resources.stone, stone);
    world.resources = [];
    const worker = spawnUnit(world, 0, 'villager', mid.x, mid.y + 80);
    const result = placeWallRun(...args, [worker], 'horizontal', [from, to]);
    assert.equal(result.ok, true);
    assert.equal(world.sides[0].resources.stone, stone - plan.cost.stone);
    const ends = fortificationEndpoints(result.building);
    for (const point of [start, end]) {
      assert.ok(ends.some(e => Math.hypot(e.x - point.x, e.y - point.y) < 0.001));
    }
    assert.equal(wallSlotCount(result.building), 2);
    assert.equal(wallSlot(result.building, 0).along, 0);
    assert.equal(validatePlacement(world, 0, 'wall', mid.x, mid.y).ok, false);
    if (gesture === 'click') {
      for (let tick = 0; tick < 1800 && !result.building.complete; tick++) step(world, 1 / 30);
      assert.equal(result.building.complete, true);
    }
  }
});

test('a dragged wall stops before the first obstructed section', () => {
  const world = makeWorld();
  world.sides[0].resources.stone = 500;
  world.resources.push({
    id: 999001, entityKind: 'resource', type: 'stone', resourceType: 'stone',
    x: 850, y: 1900, radius: 18, amount: 500, alive: true,
  });
  const plan = planWallRun(world, 0, 660, 1900, 1200, 1900, 'horizontal');

  assert.equal(plan.ok, true);
  assert.equal(plan.segments.length, 2);
  assert.equal(plan.limitedByObstacle, true);
  assert.match(plan.message, /accessible/i);
});

test('one assigned villager constructs a dragged wall run in sequence', () => {
  const world = makeWorld();
  const worker = spawnUnit(world, 0, 'villager', 1090, 1540);
  // Two sections keep the timed climb/build loop well inside the step budget
  // while still proving the villager drains the queued foundations in order.
  const placed = placeWallRun(world, 0, 1100, 1600, 1276, 1600, [worker], 'horizontal');
  assert.equal(placed.ok, true);
  assert.ok(placed.buildings.length >= 2);
  for (let tick = 0; tick < 2400; tick++) step(world, 1 / 30);

  assert.equal(placed.buildings.every(building => building.complete), true);
  assert.equal(worker.job?.autoGather, true);
  assert.ok(['gather', 'workplace'].includes(worker.job.kind));
});

test('wall masonry blocks units while a player-controlled gate opens and closes', () => {
  const world = makeWorld();
  const wall = createBuilding(0, 'wall', 660, 1800, true, { orientation: 'horizontal' });
  const gate = createBuilding(0, 'gate', 820, 1800, true, { orientation: 'horizontal' });

  assert.equal(lineIntersectsFortification(660, 1740, 660, 1860, wall), true);
  assert.equal(lineIntersectsFortification(500, 1700, 600, 1700, wall), false);

  const unit = { x: 660, y: 1800, radius: 5 };
  assert.equal(resolveUnitFortificationCollision(unit, [wall, gate]), true);
  assert.ok(Math.abs(unit.y - wall.y) >= 17.5);

  const gateUnit = { x: gate.x, y: gate.y, radius: 5 };
  assert.equal(resolveUnitFortificationCollision(gateUnit, [gate]), false);
  assert.deepEqual(gateUnit, { x: gate.x, y: gate.y, radius: 5 });

  const navigationVersion = world.navigationVersion || 0;
  const closed = toggleGate(world, gate);
  assert.equal(closed.ok, true);
  assert.equal(closed.open, false);
  assert.equal(world.navigationVersion, navigationVersion + 1);
  assert.equal(getGateOpenProgress(gate, world.time), 1);
  assert.ok(getGateOpenProgress(gate, world.time + 0.45) > 0.45);
  assert.ok(getGateOpenProgress(gate, world.time + 0.45) < 0.55);
  assert.equal(getGateOpenProgress(gate, world.time + 0.9), 0);
  const blockedGateUnit = { x: gate.x, y: gate.y, radius: 5 };
  assert.equal(resolveUnitFortificationCollision(blockedGateUnit, [gate]), true);
  assert.ok(Math.abs(blockedGateUnit.y - gate.y) >= 19.5);

  const opened = toggleGate(world, gate);
  assert.equal(opened.ok, true);
  assert.equal(opened.open, true);
  assert.equal(resolveUnitFortificationCollision({ x: gate.x, y: gate.y, radius: 5 }, [gate]), false);

  world.buildings.push(wall, gate);
  const moving = spawnUnit(world, 0, 'villager', 660, 1760);
  moving.orderX = 660;
  moving.orderY = 1840;
  moving.state = 'move';
  let clearedWallEnd = false;
  for (let tick = 0; tick < 180 && moving.state === 'move'; tick++) {
    step(world, 1 / 30);
    assert.equal(
      pointInsideFortification(wall, moving.x, moving.y, moving.radius),
      false,
      'the route never crosses wall masonry',
    );
    if (Math.abs(moving.x - wall.x) > wall.w * 0.5 + moving.radius) clearedWallEnd = true;
    if (moving.y > wall.y) {
      assert.equal(clearedWallEnd, true, 'the villager crosses only after routing around a wall end');
    }
  }
});

test('fortification interior follows the settlement instead of the camera', () => {
  const world = makeWorld();
  const townCenter = createBuilding(0, 'town_center', 900, 1750, true);
  const wall = createBuilding(0, 'wall', 900, 1600, true, { orientation: 'horizontal' });
  world.sides[0].townCenterId = townCenter.id;
  world.buildings.push(townCenter, wall);

  assert.equal(fortificationInteriorSide(world, wall), 1);
  townCenter.y = 1450;
  assert.equal(fortificationInteriorSide(world, wall), -1);
});

test('stone staircases snap to a completed wall and preserve their attachment', () => {
  const world = makeWorld();
  world.buildings = [];
  world.resources = [];
  world.sides[0].resources = { food: 1000, wood: 1000, gold: 1000, stone: 1000 };
  const worker = builder();
  const unfinished = createBuilding(0, 'wall', 900, 1600, false, { orientation: 'horizontal' });
  world.buildings.push(unfinished);

  const blocked = validatePlacement(world, 0, 'wall_stairs', 900, 1635);
  assert.equal(blocked.ok, false);
  assert.match(blocked.message, /completed friendly Stone Wall/i);

  unfinished.complete = true;
  unfinished.progress = 1;
  const stairs = placeBuilding(world, 0, 'wall_stairs', 900, 1635, [worker]);
  assert.equal(stairs.ok, true);
  assert.equal(stairs.building.wallId, unfinished.id);
  assert.equal(stairs.building.orientation, Math.PI / 2);
  assert.equal(stairs.building.parallelStair, true);
  assert.equal(stairs.building.stairSide, 1);
  assert.equal(world.sides[0].resources.stone, 945);
  assert.equal(world.sides[0].resources.wood, 985);
});

test('wall staircases always snap to the settlement-facing inside face', () => {
  const world = makeWorld();
  world.buildings = [];
  world.resources = [];
  world.sides[0].resources = { food: 1000, wood: 1000, gold: 1000, stone: 1000 };
  const townCenter = createBuilding(0, 'town_center', 900, 1780, true);
  world.sides[0].townCenterId = townCenter.id;
  const wall = createBuilding(0, 'wall', 900, 1600, true, { orientation: 'horizontal' });
  world.buildings.push(townCenter, wall);

  const clickedInside = validatePlacement(world, 0, 'wall_stairs', 900, 1635);
  const clickedAcrossWall = validatePlacement(world, 0, 'wall_stairs', 900, 1585);

  assert.equal(clickedInside.ok, true);
  assert.equal(clickedAcrossWall.ok, true);
  assert.equal(clickedInside.stairSide, 1);
  assert.equal(clickedAcrossWall.stairSide, 1);
  assert.equal(clickedInside.x, clickedAcrossWall.x);
  assert.equal(clickedInside.y, clickedAcrossWall.y);
  assert.ok(clickedInside.y > wall.y, 'the stairs occupy the wall face toward the Town Center');
});

test('a staircase builder uses an accessible work face instead of stalling against the wall', () => {
  const world = makeWorld();
  world.resources = [];
  const wall = createBuilding(0, 'wall', 900, 1600, true, { orientation: 'horizontal' });
  const stairs = createBuilding(0, 'wall_stairs', 900, 1635, false, {
    orientation: 'horizontal', wallId: wall.id, stairSide: 1, stairAlong: 0,
  });
  world.buildings.push(wall, stairs);
  const worker = spawnUnit(world, 0, 'villager', 900, 1550);
  assignBuilders(world, [worker], stairs);

  for (let tick = 0; tick < 900 && !stairs.complete; tick++) step(world, 1 / 30);

  assert.equal(stairs.complete, true);
  assert.ok(worker.y < wall.y, 'the villager uses the reachable wall-side hoist position');
});

test('musketeers use a completed staircase, hold wall slots, and keep moderate range', () => {
  const world = makeWorld();
  world.buildings = [];
  world.resources = [];
  const wall = createBuilding(0, 'wall', 900, 1600, true, { orientation: 'horizontal' });
  const stairs = createBuilding(0, 'wall_stairs', 900, 1633, true, {
    orientation: 'horizontal', wallId: wall.id, stairSide: 1, stairAlong: 0,
  });
  world.buildings.push(wall, stairs);
  const musketeer = spawnUnit(world, 0, 'musk', stairs.x, stairs.y);

  const order = assignMusketeersToWall(world, [musketeer], wall);
  assert.equal(order.assigned, 1);
  assert.equal(updateWallAssignment(world, musketeer), 'mounted');
  assert.equal(musketeer.wallMount.wallId, wall.id);
  assert.equal(musketeer.wallElevation, 40);
  assert.equal(musketeer.range, 190, 'the firing walk does not turn a musket into artillery');

  const mounted = { x: musketeer.x, y: musketeer.y };
  for (let tick = 0; tick < 30; tick++) step(world, 1 / 30);
  assert.deepEqual({ x: musketeer.x, y: musketeer.y }, mounted);

  dismountWallUnit(world, musketeer);
  assert.equal(musketeer.wallMount, null);
  assert.equal(musketeer.wallElevation, 0);
  assert.ok(Math.hypot(musketeer.x - stairs.x, musketeer.y - stairs.y) <= 9);
});

test('musketeers visibly climb a staircase instead of teleporting to the wall walk', () => {
  const world = makeWorld();
  world.buildings = [];
  const wall = createBuilding(0, 'wall', 900, 1600, true, { orientation: 'horizontal' });
  const stairs = createBuilding(0, 'wall_stairs', 900, 1633, true, {
    orientation: 'horizontal', wallId: wall.id, stairSide: 1, stairAlong: 0,
  });
  world.buildings.push(wall, stairs);
  const defender = spawnUnit(world, 0, 'musk', stairs.x, stairs.y);
  assignMusketeersToWall(world, [defender], wall);
  assert.equal(updateWallAssignment(world, defender, 1 / 30), 'ascending');
  assert.ok(defender.wallElevation > 0 && defender.wallElevation < 40);
  assert.equal(defender.wallMount, null);
  for (let tick = 0; tick < 40 && !defender.wallMount; tick++) {
    updateWallAssignment(world, defender, 1 / 30);
  }
  assert.equal(defender.wallMount.wallId, wall.id);
  assert.equal(defender.wallElevation, 40);
});

test('a lifting gate remains blocked until the portcullis clears troop height', () => {
  const gate = createBuilding(0, 'gate', 900, 1600, true, {
    orientation: 'horizontal', gateOpen: true,
  });
  gate.gateTransitionFrom = 0;
  gate.gateTransitionStartedAt = 10;
  assert.equal(isGatePassable(gate, 10), false);
  assert.equal(isGatePassable(gate, 10.45), false);
  assert.ok(getGateOpenProgress(gate, 10.75) >= GATE_PASSABLE_PROGRESS);
  assert.equal(isGatePassable(gate, 10.75), true);
});

test('a wall-top musketeer can fire over its host masonry at nearby enemies', () => {
  const world = makeWorld();
  world.buildings = [];
  world.resources = [];
  const wall = createBuilding(0, 'wall', 900, 1600, true, { orientation: 'horizontal' });
  const stairs = createBuilding(0, 'wall_stairs', 900, 1633, true, {
    orientation: 'horizontal', wallId: wall.id, stairSide: 1, stairAlong: 0,
  });
  world.buildings.push(wall, stairs);
  const defender = spawnUnit(world, 0, 'musk', stairs.x, stairs.y);
  const enemy = spawnUnit(world, 1, 'musk', 900, 1490);
  defender.reload = 0;
  defender.acc = 1;
  defender.acquireT = 0;
  enemy.reload = 999;
  assignMusketeersToWall(world, [defender], wall);
  updateWallAssignment(world, defender);

  const startingHp = enemy.hp;
  const oldRandom = Math.random;
  Math.random = () => 0;
  try {
    for (let tick = 0; tick < 12 && enemy.hp === startingHp; tick++) step(world, 1 / 30);
  } finally {
    Math.random = oldRandom;
  }
  assert.ok(enemy.hp < startingHp, 'the host wall must not block its defender’s musket fire');
  assert.ok(defender.wallMount, 'the defender remains on the firing walk while engaging');
});

test('destroying a host wall collapses its staircase and safely dismounts defenders', () => {
  const world = makeWorld();
  const wall = createBuilding(0, 'wall', 900, 1600, true, { orientation: 'horizontal' });
  const stairs = createBuilding(0, 'wall_stairs', 900, 1633, true, {
    orientation: 'horizontal', wallId: wall.id, stairSide: 1, stairAlong: 0,
  });
  world.buildings.push(wall, stairs);
  const defender = spawnUnit(world, 0, 'musk', stairs.x, stairs.y);
  assignMusketeersToWall(world, [defender], wall);
  updateWallAssignment(world, defender);

  damage(world, wall, wall.maxHp + 1, null);
  assert.equal(stairs.alive, false);
  step(world, 1 / 30);
  assert.equal(defender.wallMount, null);
  assert.equal(defender.wallElevation, 0);
  assert.ok(Math.hypot(defender.x - stairs.x, defender.y - stairs.y) <= 9);
});

test('a defender follows shared sockets around a corner and back down to a ground move', () => {
  const world = makeWorld();
  world.time = 0;
  world.buildings = world.buildings.filter(b => b.type === 'town_center');
  world.resources = [];
  const first = createBuilding(0, 'wall', 900, 1600, true, { orientation: 0 });
  const gate = createBuilding(0, 'gate', 996, 1600, true, { orientation: 0, gateOpen: false });
  const last = createBuilding(0, 'wall', 1048, 1644, true, { orientation: Math.PI / 2 });
  const stair = createBuilding(0, 'wall_stairs', 900, 1633, true, {
    wallId: first.id, orientation: 0, stairSide: 1,
  });
  world.buildings.push(first, gate, last, stair);
  const guard = spawnUnit(world, 0, 'musk', 900, 1690);
  assert.equal(assignMusketeersToWall(world, [guard], last).assigned, 1);
  let crossedGate = false, turnedCorner = false;
  for (let i = 0; i < 420 && !guard.wallMount; i++) {
    const { x, y } = guard;
    step(world, 1 / 30);
    assert.ok(Math.hypot(guard.x - x, guard.y - y) <= 2, 'one continuous walking stride');
    if (Math.abs(guard.x - gate.x) < 3) {
      assert.ok(Math.abs(guard.y - gate.y) < 0.01);
      assert.equal(guard.wallElevation, 57);
      crossedGate = true;
    }
    if (guard.x > 1047 && guard.y > 1602) turnedCorner = true;
  }
  assert.ok(crossedGate && turnedCorner);
  assert.equal(guard.wallMount.wallId, last.id);
  const mountedX = guard.x, mountedY = guard.y;
  dismountWallUnits(world, [guard]);
  assert.deepEqual([guard.x, guard.y], [mountedX, mountedY]);
  guard.orderX = 900; guard.orderY = 1700;
  for (let i = 0; i < 450 && guard.y < 1690; i++) step(world, 1 / 30);
  assert.equal(guard.wallTravel, null);
  assert.equal(guard.wallElevation, 0);
  assert.ok(guard.y >= 1690, 'the original ground order resumes at the stair foot');
});

test('cancelling an approach to a staircase leaves the soldier at their actual position', () => {
  const world = makeWorld();
  const wall = createBuilding(0, 'wall', 900, 1600, true);
  const stair = createBuilding(0, 'wall_stairs', 900, 1633, true, { wallId: wall.id });
  world.buildings.push(wall, stair);
  const guard = spawnUnit(world, 0, 'musk', 1200, 1750);
  assignMusketeersToWall(world, [guard], wall);
  dismountWallUnits(world, [guard]);
  assert.deepEqual([guard.x, guard.y], [1200, 1750]);
  assert.equal(guard.wallOrder, null);
});

test('a gate can refit a completed curtain at its existing sockets and survive a campaign reload', async () => {
  const { createGameSnapshot, restoreGameSnapshot } = await import('../js/savegame.js');
  const { Commander } = await import('../js/ai.js');
  const world = makeWorld();
  world.resources = [];
  const left = createBuilding(0, 'wall', 1100, 1600, true);
  const middle = createBuilding(0, 'wall', 1188, 1600, true);
  const right = createBuilding(0, 'wall', 1276, 1600, true);
  world.buildings.push(left, middle, right);
  const sockets = fortificationEndpoints(middle);
  const id = middle.id;
  const worker = builder();
  const stone = world.sides[0].resources.stone;
  const upgrade = placeBuilding(world, 0, 'gate', 1192, 1607, [worker]);
  assert.equal(upgrade.ok, true, upgrade.message);
  assert.equal(upgrade.building, middle);
  assert.equal(middle.id, id);
  assert.equal(middle.type, 'gate');
  assert.equal(middle.gateOpen, false);
  assert.equal(worker.job.targetId, id);
  assert.equal(world.sides[0].resources.stone, stone - 45);
  assert.deepEqual(fortificationEndpoints(middle), sockets);
  assert.equal(validatePlacement(world, 0, 'gate', 1188, 1600).ok, false);

  const snapshot = createGameSnapshot(world, new Commander(world, 1), {});
  const restored = restoreGameSnapshot(snapshot).world.buildings.find(b => b.id === id);
  assert.equal(restored.w, 88);
  assert.deepEqual(fortificationEndpoints(restored), sockets);
});

test('refitting a wall cannot erase an attached staircase or spend resources on a refused upgrade', () => {
  const world = makeWorld();
  const wall = createBuilding(0, 'wall', 1100, 1600, true);
  const stairs = createBuilding(0, 'wall_stairs', 1100, 1633, true, { wallId: wall.id });
  world.buildings.push(wall, stairs);
  const before = { ...world.sides[0].resources };
  const result = placeBuilding(world, 0, 'gate', wall.x, wall.y, [builder()]);
  assert.equal(result.ok, false);
  assert.match(result.message, /staircase/i);
  assert.equal(wall.type, 'wall');
  assert.deepEqual(world.sides[0].resources, before);
});

test('a wall preview and paid foundations clear exactly the same trunks, including after a reload', async () => {
  const { affectedResourceTrees, wallClearingFootprint } = await import('../js/wall-clearing.js');
  const { resourceTreeLayout, resourceObstacleDiscs } = await import('../js/resource-visuals.js');
  const { createGameSnapshot, restoreGameSnapshot } = await import('../js/savegame.js');
  const { Commander } = await import('../js/ai.js');
  const world = makeWorld();
  const trees = { id: 71001, type: 'food', visualVariant: 'apple_orchard', seed: 1, x: 1100, y: 1618,
    radius: 70, amount: 600, maxAmount: 600, alive: true };
  const distant = { ...trees, id: 71002, type: 'wood', visualVariant: 'pine_stand', x: 1450 };
  world.resources = [trees, distant];
  world.sides[0].resources.stone = 50;
  const plan = planWallRun(world, 0, 1100, 1600, 1800, 1600);
  assert.equal(plan.ok, true);
  assert.equal(plan.segments.length, 2);
  const marked = affectedResourceTrees(world.resources, plan.segments.map(wallClearingFootprint));
  const indices = [...marked.get(trees)];
  assert.ok(indices.length > 0 && indices.length < 6);
  assert.equal(marked.has(distant), false);
  assert.equal(placeWallRun(world, 0, 1100, 1600, 1800, 1600, []).ok, false);
  assert.equal(trees.amount, 600);
  assert.equal(trees.removedTrees, undefined);
  assert.equal(placeWallRun(world, 0, 1100, 1600, 1800, 1600, [builder()]).ok, true);
  assert.deepEqual(trees.removedTrees, indices);
  assert.equal(trees.amount, 600 - indices.length * 100);
  assert.equal(resourceObstacleDiscs(trees).length, 6 - indices.length);
  assert.equal(distant.amount, 600);
  const restored = restoreGameSnapshot(createGameSnapshot(world, new Commander(world, 1), {})).world;
  assert.deepEqual(restored.wallClearings, world.wallClearings);
  assert.deepEqual(resourceTreeLayout(restored.resources[0]), resourceTreeLayout(trees));
});

test('short walls can clear a forest but still respect stone deposits and costs', () => {
  const world = makeWorld();
  const node = { id: 100, seed: 1, type: 'stone', x: 660, y: 1800, radius: 24, amount: 300, maxAmount: 300, alive: true };
  world.resources = [node];
  assert.equal(validatePlacement(world, 0, 'wall_short', 660, 1800).ok, false);
  node.type = 'wood';
  assert.equal(validatePlacement(world, 0, 'house', 660, 1800).ok, false);
  world.sides[0].resources.stone = 0;
  assert.equal(placeBuilding(world, 0, 'wall_short', 660, 1800, [builder()]).ok, false);
  assert.equal(node.amount, 300);
  world.sides[0].resources.stone = 100;
  assert.equal(placeBuilding(world, 0, 'wall_short', 660, 1800, [builder()]).ok, true);
  assert.ok(node.amount < 300);
});
