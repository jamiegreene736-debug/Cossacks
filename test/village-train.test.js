import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, spawnUnit, step } from '../js/sim.js';
import { Commander } from '../js/ai.js';
import { issuePrimaryUnitCommand, canPlayerSelectEntity } from '../js/input.js';
import { getTrainCarriagePoses, stepTrains } from '../js/railways.js';
import { circuitClearance, circuitLength, circuitPoint } from '../js/railway-geometry.js';
import { passengers, trainOrder, trainStationAt } from '../js/train-passengers.js';
import { createGameSnapshot, restoreGameSnapshot } from '../js/savegame.js';
import { distanceToStructure } from '../js/obstacles.js';
import { validatePlacement } from '../js/economy.js';
import { OPENING_PEACE_SECONDS } from '../js/truce.js';

function village() {
  const world = createWorld({ playerNation: 'england' });
  const train = world.trains.find(t => t.side === 2);
  const station = world.buildings.find(b => b.id === train.stationId);
  return { world, train, station };
}

test('the village line completes repeated laps with every axle on the track and clear of landmarks', () => {
  const { world, train, station } = village();
  assert.ok(station.villageLine);
  const stop = circuitPoint(train.loop, 0);
  assert.equal(station.y + 44, stop.y);
  const length = circuitLength(train.loop);
  for (let d = 0; d < length; d += 12) {
    const p = circuitPoint(train.loop, d);
    for (const b of world.buildings) {
      assert.ok(distanceToStructure(b, p.x, p.y) >= 15, b.type);
    }
    for (const r of world.resources) assert.ok(Math.hypot(p.x - r.x, p.y - r.y) > r.radius + 20);
  }
  const east = circuitPoint(train.loop, length / 4);
  assert.match(validatePlacement(world, 2, 'house', east.x, east.y).message, /Express/);
  let stops = 0;
  for (let i = 0; i < 3600; i++) {
    const lastX = train.x, lastY = train.y, wasStopped = train.dwell > 0;
    stepTrains(world, 1 / 30);
    assert.ok(Math.hypot(train.x - lastX, train.y - lastY) <= 3.61);
    if (!wasStopped && train.dwell > 0) {
      stops++;
      assert.ok(Math.hypot(train.x - stop.x, train.y - stop.y) < 0.001);
    }
    if (i % 16 === 0) for (const pose of getTrainCarriagePoses(world, train)) {
      for (const p of [pose.rearBogie, pose.frontBogie]) assert.ok(circuitClearance(train.loop, p.x, p.y) < 0.001);
      assert.equal(trainStationAt(world, pose.x, pose.y - 14), station);
    }
  }
  assert.equal(stops, 2);
  assert.ok(train.distanceTravelled > length * 2);
});

test('moving engine and coaches strike ground units on either team during peace, not bystanders or high fliers', () => {
  const { world, train } = village();
  const [coach,,, engine] = getTrainCarriagePoses(world, train);
  const enemy = spawnUnit(world, 1, 'musk', engine.x, engine.y);
  const friendly = spawnUnit(world, 0, 'villager', coach.x, coach.y);
  const safe = spawnUnit(world, 0, 'pike', coach.x, coach.y + 35);
  const flyer = spawnUnit(world, 2, 'broom_rider', engine.x - 24, engine.y);
  flyer.flightHeight = 30;
  train.dwell = 1 / 30;
  step(world, 1 / 30);
  assert.ok(enemy.alive && friendly.alive);
  step(world, 1 / 30);
  assert.ok(!enemy.alive && !friendly.alive);
  assert.ok(safe.alive && flyer.alive);
  assert.equal(world.killLog.hogwarts_express, 2);
  assert.equal(world.sides[0].losses, 1);
  assert.equal(world.sides[1].population, 0);
  assert.equal(world.sides[2].kills, 0);
});

test('orders reserve real units, enforce ownership and capacity, and cancel before boarding', () => {
  const { world, train, station } = village();
  const troops = Array.from({ length: 5 }, (_, i) => spawnUnit(world, 0, 'musk', station.x + 20 * i, station.y + 120));
  assert.equal(trainOrder(world, 1, train.id, 'wizard').ok, false);
  assert.ok(issuePrimaryUnitCommand(world, troops, train.x, train.y));
  assert.equal(passengers(world, train).length, 4);
  assert.ok(troops[0].trainRide && !troops[0].trainRide.aboard);
  assert.ok(!troops[4].trainRide);
  assert.equal(trainOrder(world, 2, train.id, 'unload').ok, false);
  assert.ok(trainOrder(world, 0, train.id, 'unload').ok);
  assert.equal(passengers(world, train).length, 0);
  assert.ok(canPlayerSelectEntity(world, troops[0]));
});

test('allied duelists board, resume on their coaches, cast while moving and leave at the station', () => {
  const { world, train, station } = village();
  const commander = new Commander(world, 2);
  const wizard = spawnUnit(world, 2, 'wizard_duelist', station.x - 80, station.y + 155);
  const witch = spawnUnit(world, 2, 'witch_duelist', station.x - 45, station.y + 160);
  for (const type of ['wizard', 'witch']) assert.ok(trainOrder(world, 0, train.id, type).ok);
  commander.arrangeHomeGuard();
  for (let i = 0; i < 1700; i++) step(world, 1 / 30);
  assert.ok(wizard.trainRide.aboard && witch.trainRide.aboard);
  assert.ok(train.visualSpeed > 0);
  const restored = restoreGameSnapshot(createGameSnapshot(world, commander, {})).world;
  restored.state = 'running';
  const express = restored.trains[0];
  const riders = passengers(restored, express);
  assert.deepEqual(riders.map(u => u.id), [wizard.id, witch.id]);
  const enemy = spawnUnit(restored, 1, 'pike', riders[0].x, riders[0].y + 110);
  step(restored, 1 / 30);
  assert.equal(restored.projectiles.length, 0);
  restored.time = OPENING_PEACE_SECONDS;
  step(restored, 1 / 30);
  for (const rider of riders) {
    const bolt = restored.projectiles.find(p => p.attackerId === rider.id);
    assert.equal(bolt.kind, 'arcane');
    assert.equal(bolt.target, enemy);
    assert.ok(bolt.sourceElevation > 28);
    assert.ok(Math.hypot(rider.x - bolt.sx, rider.y - bolt.sy) < 11);
  }
  enemy.acquire = 0;
  assert.ok(trainOrder(restored, 0, express.id, 'unload').ok);
  step(restored, 1 / 30);
  assert.equal(passengers(restored, express).length, 2);
  for (let i = 0; i < 1800 && riders[0].trainRide; i++) step(restored, 1 / 30);
  for (const rider of riders) {
    assert.ok(rider.alive && !rider.trainRide);
    assert.ok(circuitClearance(express.loop, rider.x, rider.y) > 22);
    assert.ok(Math.hypot(rider.x - station.x, rider.y - station.y) < 150);
  }
  assert.equal(riders[1].range, 0);
});
