import test from 'node:test';
import assert from 'node:assert/strict';

import { applyAttackOrder, applyMoveOrder } from '../js/formations.js';
import { createWorld, damage, spawnUnit, step } from '../js/sim.js';
import { OPENING_PEACE_SECONDS } from '../js/truce.js';

function makeEmptyWorld() {
  const world = createWorld({ playerNation: 'england', enemyNation: 'ottoman' });
  world.time = OPENING_PEACE_SECONDS;
  world.buildings = [];
  world.resources = [];
  return world;
}

function spawnAlertPair(type, distance) {
  const world = makeEmptyWorld();
  const soldier = spawnUnit(world, 0, type, 2200, 1500);
  const enemy = spawnUnit(world, 1, 'musk', 2200 + distance, 1500);
  enemy.reload = 999;
  enemy.speed = 0;
  soldier.acquireT = 0;
  applyMoveOrder([soldier], 1800, 1500, 'line');
  return { world, soldier, enemy };
}

for (const [type, distance] of [
  ['musk', 240],
  ['pike', 150],
  ['cav', 250],
  ['gun', 700],
]) {
  test(`${type} soldiers interrupt a march to engage a nearby enemy`, () => {
    const { world, soldier, enemy } = spawnAlertPair(type, distance);
    const marchX = soldier.orderX;

    step(world, 1 / 30);

    assert.equal(soldier.target, enemy);
    assert.ok(soldier.x > 2200, `${type} should advance toward the nearby enemy`);
    assert.equal(soldier.orderX, marchX, 'the interrupted march destination remains available');
    assert.equal(soldier.facing, 1);
  });
}

test('an automatically acquired enemy is attacked without a focus-fire order', () => {
  const world = makeEmptyWorld();
  const soldier = spawnUnit(world, 0, 'musk', 2200, 1500);
  const enemy = spawnUnit(world, 1, 'musk', 2370, 1500);
  soldier.acquireT = 0;
  soldier.reload = 0;
  soldier.acc = 1;
  enemy.reload = 999;
  const startingHp = enemy.hp;
  const originalRandom = Math.random;
  Math.random = () => 0;

  try {
    step(world, 1 / 30);
  } finally {
    Math.random = originalRandom;
  }

  assert.equal(soldier.orderTarget, null);
  assert.equal(soldier.target, enemy);
  assert.ok(enemy.hp < startingHp);
  assert.ok(soldier.fireT > 0, 'the existing musket firing animation is activated');
});

test('soldiers resume their interrupted march after the nearby threat falls', () => {
  const { world, soldier, enemy } = spawnAlertPair('musk', 240);
  step(world, 1 / 30);
  const engagedX = soldier.x;

  damage(world, enemy, enemy.maxHp + 1, soldier);
  step(world, 1 / 30);

  assert.equal(soldier.target, null);
  assert.ok(soldier.x < engagedX, 'the soldier resumes moving toward the original western waypoint');
  assert.equal(soldier.state, 'move');
});

test('villager facing eases during movement instead of snapping instantly', () => {
  const world = makeEmptyWorld();
  const villager = spawnUnit(world, 0, 'villager', 2200, 1500);
  villager.facing = 1;
  villager.visualFacing = 1;
  applyMoveOrder([villager], 1800, 1500, 'line');

  step(world, 1 / 30);

  assert.equal(villager.facing, -1);
  assert.ok(villager.visualFacing < 1);
  assert.ok(villager.visualFacing > -1);
  assert.ok(villager.gaitDistance > 0);
});

test('an explicit attack order stays focused instead of switching to a nearer enemy', () => {
  const world = makeEmptyWorld();
  const soldier = spawnUnit(world, 0, 'musk', 2200, 1500);
  const orderedTarget = spawnUnit(world, 1, 'musk', 2500, 1500);
  const nearbyEnemy = spawnUnit(world, 1, 'musk', 2300, 1500);
  orderedTarget.reload = 999;
  nearbyEnemy.reload = 999;
  soldier.acquireT = 0;
  applyAttackOrder([soldier], orderedTarget);

  step(world, 1 / 30);

  assert.equal(soldier.orderTarget, orderedTarget);
  assert.equal(soldier.target, orderedTarget);
});

test('villagers still ignore nearby enemies until explicitly ordered to fight', () => {
  const world = makeEmptyWorld();
  const villager = spawnUnit(world, 0, 'villager', 2200, 1500);
  spawnUnit(world, 1, 'musk', 2300, 1500).reload = 999;
  villager.acquireT = 0;
  applyMoveOrder([villager], 1800, 1500, 'line');

  step(world, 1 / 30);

  assert.equal(villager.target, null);
  assert.ok(villager.x < 2200, 'the villager continues the move order instead of auto-engaging');
});

test('local and remote soldiers keep their attack through casualties and direct damage', t => {
  const world = makeEmptyWorld();
  world.sides[2].controller = 'remote-human';
  const target = spawnUnit(world, 1, 'siege_crab', 2500, 1500);
  const local = spawnUnit(world, 0, 'cav', 2200, 1500);
  const remote = spawnUnit(world, 2, 'musk', 2200, 1520);
  const ally = spawnUnit(world, 0, 'pike', 2220, 1510);
  const ai = spawnUnit(world, 1, 'musk', 2600, 1500);
  step(world, 1 / 30); // Populate the nearby casualty grid.
  local.morale = remote.morale = ai.morale = 1;
  applyAttackOrder([local], target);
  applyAttackOrder([remote], target);
  t.mock.method(Math, 'random', () => 0); // Force every eligible morale check.
  damage(world, ally, ally.maxHp, target);
  damage(world, local, 1, target);
  damage(world, ai, 1, local);
  step(world, 1 / 30);
  for (const unit of [local, remote]) {
    assert.ok(unit.morale < 1);
    assert.equal(unit.state, 'move');
    assert.equal(unit.orderTarget, target);
    assert.ok(unit.x > unit.px);
  }
  assert.equal(ai.state, 'flee');
});

test('an attack immediately rallies a retreating soldier and fires without resetting reload', () => {
  const world = makeEmptyWorld();
  const unit = spawnUnit(world, 0, 'musk', 2200, 1500);
  const enemy = spawnUnit(world, 1, 'pike', 2340, 1500);
  Object.assign(unit, { state: 'flee', morale: 0, reload: 0.05 });
  applyAttackOrder([unit], enemy);
  assert.equal(unit.orderTarget, enemy);
  step(world, 1 / 30);
  assert.ok(unit.fireT <= 0);
  step(world, 1 / 30);
  assert.ok(unit.fireT > 0);
  assert.equal(unit.x, 2200);
});

test('a marching soldier engages the next threat before returning to a rear waypoint', () => {
  const { world, soldier, enemy } = spawnAlertPair('musk', 240);
  const next = spawnUnit(world, 1, 'pike', 2460, 1500);
  step(world, 1 / 30);
  damage(world, enemy, enemy.maxHp, soldier);
  step(world, 1 / 30);
  assert.equal(soldier.target, next);
  assert.ok(soldier.x > soldier.px);
  assert.equal(soldier.orderX, 1800);
});
