import test from 'node:test';
import assert from 'node:assert/strict';

import { Commander } from '../js/ai.js';
import { assignRepairers, buildingRepairDuration, createBuilding } from '../js/economy.js';
import { createGameSnapshot, restoreGameSnapshot } from '../js/savegame.js';
import {
  buildingFireIntensity, createWorld, damage, launchBuildingTorch, spawnUnit, step,
} from '../js/sim.js';
import { OPENING_PEACE_SECONDS } from '../js/truce.js';

function makeTarget(world, hp = null) {
  world.time = OPENING_PEACE_SECONDS;
  const target = createBuilding(1, 'house', 900, 1500, true);
  if (hp !== null) target.hp = hp;
  world.buildings.push(target);
  return target;
}

function advance(world, seconds) {
  const ticks = Math.ceil(seconds * 30);
  for (let index = 0; index < ticks; index++) step(world, 1 / 30);
}

for (const [type, distance] of [['musk', 90], ['pike', 1], ['cav', 2]]) {
  test(`${type} attacks buildings with a visible torch that deals damage on impact`, () => {
    const world = createWorld({ playerNation: 'england', enemyNation: 'ottoman' });
    const target = makeTarget(world);
    const attacker = spawnUnit(world, 0, type, target.x - target.radius - distance, target.y);
    attacker.reload = 0;
    attacker.meleeCd = 0;
    attacker.target = target;
    attacker.orderTarget = target;
    const startingHp = target.hp;

    step(world, 1 / 30);

    const torch = world.projectiles.find(projectile => projectile.kind === 'torch');
    assert.ok(torch, `${type} should launch a torch`);
    assert.equal(torch.attackerId, attacker.id);
    assert.equal(target.hp, startingHp, 'damage waits for the projectile impact');
    assert.ok(attacker.torchT > 0, 'the throw pose stays visible during release');

    advance(world, 1);
    assert.ok(target.hp < startingHp);
    assert.equal(target.ignited, true);
    assert.ok(target.fireImpactCount >= 1);
  });
}

test('fire severity grows as an ignited structure loses health', () => {
  const world = createWorld({ playerNation: 'england', enemyNation: 'ottoman' });
  const target = makeTarget(world);
  target.ignited = true;
  target.fireImpactCount = 1;
  const healthyIntensity = buildingFireIntensity(target);
  target.hp = target.maxHp * 0.2;
  const criticalIntensity = buildingFireIntensity(target);

  assert.ok(healthyIntensity > 0);
  assert.ok(criticalIntensity > healthyIntensity);
  assert.ok(criticalIntensity <= 1);
});

test('repair crews stack their labor, suppress fire, rebuild damage, and stop at full integrity', () => {
  const world = createWorld({ playerNation: 'england', enemyNation: 'ottoman' });
  const target = createBuilding(0, 'house', 980, 1750, true);
  target.hp = target.maxHp * 0.24;
  target.ignited = true;
  target.fireImpactCount = 4;
  world.buildings.push(target);
  const first = spawnUnit(world, 0, 'villager', target.x - target.radius - 10, target.y);
  const second = spawnUnit(world, 0, 'villager', target.x + target.radius + 10, target.y);
  const startingHp = target.hp;
  const startingFire = buildingFireIntensity(target);

  assert.equal(assignRepairers(world, [first, second], target), true);
  advance(world, 3);

  const expectedPerWorker = target.maxHp / buildingRepairDuration(target) * 3;
  assert.ok(target.hp >= startingHp + expectedPerWorker * 1.9,
    'two villagers should contribute repair progress every tick');
  assert.equal(target.repairing, true);
  assert.ok(target.repairProgress > 0);
  assert.ok(buildingFireIntensity(target) < startingFire);
  assert.equal(first.workAction, 'build');
  assert.equal(second.workAction, 'build');

  advance(world, 2.2);
  assert.equal(target.ignited, false, 'crews extinguish the fire before repairs finish');
  assert.ok(target.hp < target.maxHp);

  advance(world, buildingRepairDuration(target));
  assert.equal(target.hp, target.maxHp);
  assert.equal(target.repairProgress, 1);
  assert.equal(target.repairing, false);
  assert.equal(first.job, null);
  assert.equal(second.job, null);
  assert.ok(world.events.some(event => event.text === 'House repaired.'));
});

test('zero health creates a timed collapse and a persistent footprint-sized ruin', () => {
  const world = createWorld({ playerNation: 'england', enemyNation: 'ottoman' });
  const target = makeTarget(world);
  target.ignited = true;
  target.fireSeed = 1234;

  damage(world, target, target.maxHp + 1, null);

  assert.equal(target.alive, false);
  assert.equal(world.destructions.length, 1);
  assert.deepEqual(
    { type: world.destructions[0].type, w: world.destructions[0].w, h: world.destructions[0].h },
    { type: target.type, w: target.w, h: target.h },
  );
  const ruin = world.pendingDecals.find(decal => decal.kind === 'ruin');
  assert.ok(ruin);
  assert.equal(ruin.w, target.w);
  assert.equal(ruin.h, target.h);

  advance(world, 1.6);
  assert.equal(world.destructions.length, 0, 'collapse sprite expires after revealing the ruin');
  assert.ok(world.pendingDecals.some(decal => decal.kind === 'ruin'));
});

test('active torch, ignition, and collapse state survive a campaign round trip', () => {
  const world = createWorld({ playerNation: 'england', enemyNation: 'ottoman' });
  const target = makeTarget(world);
  const attacker = spawnUnit(world, 0, 'musk', target.x - 100, target.y);
  launchBuildingTorch(world, attacker, target, 12, true);
  target.ignited = true;
  target.fireImpactCount = 2;
  target.fireSeed = 991;
  const repairTarget = createBuilding(0, 'house', 700, 1750, true);
  repairTarget.hp = repairTarget.maxHp * 0.4;
  repairTarget.ignited = true;
  world.buildings.push(repairTarget);
  const repairer = spawnUnit(
    world, 0, 'villager', repairTarget.x - repairTarget.radius - 10, repairTarget.y,
  );
  assignRepairers(world, [repairer], repairTarget);
  world.destructions.push({
    id: 999, type: 'stable', side: 1, nation: 'ottoman', x: 1100, y: 1500,
    w: 120, h: 84, radius: 62, hp: 1, maxHp: 1000, complete: true,
    queue: [], fireSeed: 44, age: 0.4, duration: 1.45,
  });

  const restored = restoreGameSnapshot(createGameSnapshot(
    world, new Commander(world, 1), { x: 900, y: 1500, zoom: 1 },
  )).world;
  const restoredTarget = restored.buildings.find(building => building.id === target.id);
  const restoredTorch = restored.projectiles.find(projectile => projectile.kind === 'torch');
  const restoredRepairTarget = restored.buildings.find(building => building.id === repairTarget.id);
  const restoredRepairer = restored.units.find(unit => unit.id === repairer.id);

  assert.equal(restoredTarget.ignited, true);
  assert.equal(restoredTarget.fireImpactCount, 2);
  assert.equal(restoredTorch.target, restoredTarget);
  assert.equal(restoredTorch.attackerId, attacker.id);
  assert.equal(restoredRepairTarget.repairStartHp, repairTarget.hp);
  assert.equal(restoredRepairTarget.repairProgress, 0);
  assert.deepEqual(restoredRepairer.job, { kind: 'repair', targetId: repairTarget.id });
  assert.equal(restored.destructions[0].age, 0.4);
});

test('full and short stone walls ignite on damage and shed timed volleys of rubble', () => {
  const world = createWorld({ playerNation: 'england', enemyNation: 'ottoman' });
  for (const type of ['wall', 'wall_short']) {
    const wall = createBuilding(1, type, 900, 1500, true);
    const attacker = spawnUnit(world, 0, 'musk', 850, 1500);
    world.buildings.push(wall);
    world.time = 0;
    assert.equal(damage(world, wall, 10, attacker), false);
    assert.ok(!wall.ignited);
    world.time = OPENING_PEACE_SECONDS;
    damage(world, wall, 0, null);
    assert.ok(!wall.ignited);
    damage(world, wall, 20, null);
    assert.ok(wall.ignited);
    assert.equal(wall.fireImpactCount, 1);
    const firstShower = wall.wallChipAt;
    world.time += 0.1;
    damage(world, wall, 10, attacker);
    assert.equal(wall.wallChipAt, firstShower);
    world.time += 1;
    damage(world, wall, 5, attacker);
    assert.equal(wall.wallChipAt, world.time);
  }
});
