import test from 'node:test';
import assert from 'node:assert/strict';

import { createWorld, damage, spawnUnit, step } from '../js/sim.js';
import { Commander } from '../js/ai.js';
import { BUILDING_TYPES, CHEESE_BATCH, WORLD, canNationBuildBuilding } from '../js/config.js';
import { OPENING_PEACE_SECONDS } from '../js/truce.js';
import {
  assignBuilders, assignGatherers, AUTO_BUILD_SEARCH_RADIUS,
  createBuilding, executeMarketTrade, findNearestResource, findResourceAt, placeBuilding,
  getBuildingEconomyStats, getEconomyBreakdown, getFieldAttachmentStatus,
  getFieldWorkPoint, getGatherAssignmentStats, getMillFieldSlots,
  getRallyTarget, queueUnit, setRallyPoint, stepEconomy, validatePlacement,
  UNLIMITED_RESOURCE_STOCKPILE, VILLAGER_CARRY_CAPACITY,
} from '../js/economy.js';

function makeWorld() {
  return createWorld({ playerNation: 'england', enemyNation: 'ottoman' });
}

function advance(world, seconds) {
  const ticks = Math.ceil(seconds * 30);
  for (let i = 0; i < ticks; i++) step(world, 1 / 30);
}

function findBuildablePoint(world, type, options = {}) {
  for (let y = 260; y <= WORLD.h - 260; y += 140) {
    for (let x = 260; x <= WORLD.w - 260; x += 140) {
      const placement = validatePlacement(world, 0, type, x, y, options);
      if (placement.ok) return placement;
    }
  }
  throw new Error(`No buildable point found for ${type}`);
}

test('an allied England start has Hogwarts and StarWars beside the player', () => {
  const world = makeWorld();
  const townCenters = world.buildings.filter(building => building.type === 'town_center');
  const townCenterBySide = side => townCenters.find(townCenter => townCenter.side === side);
  assert.equal(world.mode, 'allied');
  assert.deepEqual(WORLD, { w: 9600, h: 6000 });
  assert.equal(world.units.length, 0);
  assert.equal(townCenters.length, 6);
  assert.deepEqual(townCenters.map(building => building.side), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(world.sides.map(side => side.team), [0, 1, 0, 1, 0, 1]);
  for (const [a, b] of [[0, 2], [0, 4], [2, 4], [1, 3]]) {
    assert.ok(
      Math.hypot(townCenterBySide(a).x - townCenterBySide(b).x, townCenterBySide(a).y - townCenterBySide(b).y) > 2000,
      `sides ${a} and ${b} should have distinct town starts`,
    );
  }
  assert.deepEqual(townCenters.map(townCenter => townCenter.queue[0].type), [
    'villager', 'villager', 'wizard_worker', 'circus_worker', 'starwars_mechanic', 'deckhand',
  ]);
  assert.ok(world.buildings.some(building => building.side === 2 && building.type === 'castle'));
  assert.ok(world.buildings.some(building => building.side === 4 && building.type === 'castle'));
  assert.ok(world.sides.every(side => side.population === 0));
});

test('unlimited command gives only the player endless resources and ten villagers', () => {
  const world = createWorld({
    playerNation: 'england',
    enemyNation: 'ottoman',
    startMode: 'unlimited',
  });
  const player = world.sides[0];
  const cpu = world.sides[1];
  const townCenter = world.buildings.find(building => building.side === 0 && building.type === 'town_center');
  const villagers = world.units.filter(unit => unit.side === 0 && unit.type === 'villager');
  assert.equal(world.startMode, 'unlimited');
  assert.equal(player.unlimitedResources, true);
  assert.equal(cpu.unlimitedResources, false);
  assert.equal(villagers.length, 10);
  assert.equal(player.population, 10);
  assert.equal(player.queuedPopulation, 0);
  assert.equal(townCenter.queue.length, 0);
  assert.deepEqual(Object.values(player.resources), Array(4).fill(UNLIMITED_RESOURCE_STOCKPILE));
  assert.deepEqual(cpu.resources, { food: 240, wood: 320, gold: 120, stone: 120 });
  assert.equal(world.units.filter(unit => unit.side !== 0).length, 0);
  assert.ok(world.buildings.find(building => building.side === 1 && building.type === 'town_center').queue.length > 0);
  for (const villager of villagers) {
    assert.ok(
      Math.hypot(villager.x - townCenter.x, villager.y - townCenter.y) > 115,
      'unlimited villagers should start spread around the Town Center',
    );
  }
});

test('unlimited command player does not spend resources when training, building, or trading', () => {
  const world = createWorld({
    playerNation: 'england',
    enemyNation: 'ottoman',
    startMode: 'unlimited',
  });
  const player = world.sides[0];
  const townCenter = world.buildings.find(building => building.side === 0 && building.type === 'town_center');
  const villagers = world.units.filter(unit => unit.side === 0 && unit.type === 'villager');
  const beforeFood = player.resources.food;
  assert.equal(queueUnit(world, townCenter, 'villager', 5).queued, 5);
  assert.equal(player.resources.food, beforeFood);

  const beforeWood = player.resources.wood;
  const housePoint = findBuildablePoint(world, 'house');
  const house = placeBuilding(world, 0, 'house', housePoint.x, housePoint.y, [villagers[0]]);
  assert.equal(house.ok, true);
  assert.equal(player.resources.wood, beforeWood);

  const market = createBuilding(0, 'marketplace', housePoint.x + 230, housePoint.y, true, { team: player.team });
  world.buildings.push(market);
  player.resources.wood = 0;
  const traded = executeMarketTrade(world, 0, market, 'wood', 'gold');
  assert.equal(traded.ok, true);
  assert.equal(player.resources.wood, 0);
  assert.equal(player.resources.gold, UNLIMITED_RESOURCE_STOCKPILE + traded.output);
});

test('the free first villager emerges and regular training spends resources', () => {
  const world = makeWorld();
  advance(world, 4.1);
  const openingVillagers = world.units.filter(unit => unit.side === 0 && unit.type === 'villager');
  assert.equal(openingVillagers.length, 1);
  const townCenter = world.buildings.find(building => building.side === 0);
  assert.ok(
    Math.abs(openingVillagers[0].x - townCenter.x)
      > townCenter.w * BUILDING_TYPES.town_center.visualScale * 0.62,
    'the first villager should emerge beyond the displayed civic facade',
  );
  const result = queueUnit(world, townCenter, 'villager', 5);
  assert.equal(result.queued, 4);
  assert.equal(world.sides[0].resources.food, 40);
  assert.equal(world.sides[0].queuedPopulation, 4);
});

test('ordinary building placement stores a normalized 360-degree rotation', () => {
  const world = makeWorld();
  clearOpeningQueue(world);
  world.sides[0].resources.wood = 5000;
  const builder = spawnUnit(world, 0, 'villager', 800, 1500);
  const rotation = -Math.PI / 4;
  const placement = findBuildablePoint(world, 'house', { rotation });
  assert.equal(Math.round(placement.rotation * 180 / Math.PI), 315);

  const result = placeBuilding(world, 0, 'house', placement.x, placement.y, [builder], { rotation });
  assert.equal(result.ok, true);
  assert.equal(Math.round(result.building.rotation * 180 / Math.PI), 315);
});

test('England can build a marketplace and trade stockpiled resources', () => {
  const world = makeWorld();
  clearOpeningQueue(world);
  assert.equal(canNationBuildBuilding('england', 'marketplace'), true);
  assert.equal(canNationBuildBuilding('ottoman', 'marketplace'), false);

  world.sides[0].resources = { food: 240, wood: 1000, gold: 120, stone: 500 };
  const builder = spawnUnit(world, 0, 'villager', 800, 1500);
  const placement = findBuildablePoint(world, 'marketplace');
  const placed = placeBuilding(world, 0, 'marketplace', placement.x, placement.y, [builder]);
  assert.equal(placed.ok, true);
  assert.equal(placed.building.type, 'marketplace');
  assert.equal(placed.building.complete, false);
  assert.equal(executeMarketTrade(world, 0, placed.building, 'wood', 'gold').ok, false);

  placed.building.complete = true;
  placed.building.progress = 1;
  const beforeWood = world.sides[0].resources.wood;
  const beforeGold = world.sides[0].resources.gold;
  const traded = executeMarketTrade(world, 0, placed.building, 'wood', 'gold');
  assert.equal(traded.ok, true);
  assert.equal(world.sides[0].resources.wood, beforeWood - 100);
  assert.equal(world.sides[0].resources.gold, beforeGold + 70);
  assert.equal(executeMarketTrade(world, 0, placed.building, 'gold', 'gold').ok, false);
});

function clearOpeningQueue(world) {
  const townCenter = world.buildings.find(building => building.side === 0 && building.type === 'town_center');
  world.sides[0].queuedPopulation = 0;
  townCenter.queue.length = 0;
  return townCenter;
}

function trainRalliedVillager(world, townCenter) {
  const result = queueUnit(world, townCenter, 'villager', 1, { free: true, trainTime: 0.01 });
  assert.equal(result.ok, true);
  stepEconomy(world, 0.02);
  return world.units.findLast(unit => unit.side === 0 && unit.type === 'villager');
}

test('Town Center resource rallies send newly trained villagers directly to gather', () => {
  const world = makeWorld();
  const townCenter = clearOpeningQueue(world);
  const forest = findNearestResource(world, townCenter.x, townCenter.y, 'wood', 0);

  assert.equal(setRallyPoint(townCenter, forest.x, forest.y, forest), true);
  assert.equal(getRallyTarget(world, townCenter), forest);
  const villager = trainRalliedVillager(world, townCenter);

  assert.deepEqual(villager.job, { kind: 'gather', targetId: forest.id });
  assert.equal(villager.workAction, 'chop');
  assert.equal(Number.isNaN(villager.orderX), true);
});

test('Town Center workplace and construction rallies automatically assign new villagers', () => {
  const world = makeWorld();
  const townCenter = clearOpeningQueue(world);
  const mine = createBuilding(0, 'mine', townCenter.x + 260, townCenter.y + 120, true);
  const house = createBuilding(0, 'house', townCenter.x + 320, townCenter.y - 140, false);
  world.buildings.push(mine, house);

  setRallyPoint(townCenter, mine.x, mine.y, mine);
  const miner = trainRalliedVillager(world, townCenter);
  assert.deepEqual(miner.job, { kind: 'workplace', targetId: mine.id, resourceType: 'gold' });
  assert.equal(miner.workAction, 'mine');

  setRallyPoint(townCenter, house.x, house.y, house);
  const builder = trainRalliedVillager(world, townCenter);
  assert.deepEqual(builder.job, { kind: 'build', targetId: house.id });
  assert.equal(builder.workAction, 'build');
});

test('builders automatically continue nearby unfinished structures but ignore distant work', () => {
  const world = makeWorld();
  const first = createBuilding(0, 'house', 1000, 1500, false);
  const nearbyWall = createBuilding(0, 'wall', 1260, 1500, false, { orientation: 'horizontal' });
  const distantHouse = createBuilding(
    0, 'house', nearbyWall.x + AUTO_BUILD_SEARCH_RADIUS + 80, 1500, false,
  );
  first.progress = 0.99;
  nearbyWall.progress = 0.99;
  world.buildings.push(first, nearbyWall, distantHouse);
  const worker = spawnUnit(world, 0, 'villager', first.x + first.radius + 5, first.y);

  assert.equal(assignBuilders(world, [worker], first), true);
  stepEconomy(world, 1);
  assert.equal(first.complete, true);
  stepEconomy(world, 0.01);
  assert.deepEqual(worker.job, { kind: 'build', targetId: nearbyWall.id });

  worker.x = nearbyWall.x + nearbyWall.radius + 5;
  worker.y = nearbyWall.y;
  stepEconomy(world, 1);
  assert.equal(nearbyWall.complete, true);
  stepEconomy(world, 0.01);
  assert.ok(['gather', 'workplace'].includes(worker.job.kind));
  assert.equal(distantHouse.complete, false);
});

test('placing a second house interrupts the first, then the villager returns and finishes nearby work', () => {
  const world = makeWorld();
  world.resources = [];
  const { x, y } = world.sides[0].startPosition;
  const worker = spawnUnit(world, 0, 'villager', x + 220, y - 600);
  const placeHouse = x => {
    const result = placeBuilding(world, 0, 'house', x, y - 600, [worker]);
    assert.ok(result.ok, result.message);
    return result.building;
  };
  const first = placeHouse(x + 180);
  const initialProgress = first.progress;
  advance(world, 2);
  assert.ok(first.progress > initialProgress && !first.complete);
  const interruptedAt = first.progress;
  const second = placeHouse(first.x + AUTO_BUILD_SEARCH_RADIUS + 160);
  const nearby = createBuilding(0, 'house', first.x, first.y + 180, false);
  const closerToSecond = createBuilding(0, 'house', second.x, second.y + 180, false);
  world.buildings.push(nearby, closerToSecond);
  for (let tick = 0; tick < 1800 && !second.complete; tick++) step(world, 1 / 30);
  assert.ok(second.complete);
  assert.equal(first.progress, interruptedAt);
  step(world, 1 / 30);
  assert.equal(worker.job.targetId, first.id);
  for (let tick = 0; tick < 2400 && !nearby.complete; tick++) step(world, 1 / 30);
  assert.ok(first.complete);
  assert.ok(nearby.complete);
  assert.equal(closerToSecond.progress, initialProgress);
});

test('reissuing build orders keeps one entry per site and skips sites finished by another builder', () => {
  const world = makeWorld();
  const sites = [1000, 1800, 2600].map(x => createBuilding(0, 'house', x, 1600, false));
  const [first, second, third] = sites;
  world.buildings.push(...sites);
  const worker = spawnUnit(world, 0, 'villager', first.x + 40, first.y);
  for (const site of [first, second, third, second, second]) assignBuilders(world, [worker], site);
  assert.deepEqual(worker.job.queue, [third.id, first.id]);
  third.complete = true;
  damage(world, second, second.maxHp + 1, null);
  assert.equal(worker.job.targetId, first.id);
  assert.deepEqual(worker.job.queue, []);
});

test('an explicit wall-run build queue takes priority over opportunistic nearby work', () => {
  const world = makeWorld();
  const first = createBuilding(0, 'wall', 1000, 1500, false, { orientation: 'horizontal' });
  const queuedWall = createBuilding(0, 'wall', 1350, 1500, false, { orientation: 'horizontal' });
  const closerHouse = createBuilding(0, 'house', 1120, 1500, false);
  first.progress = 0.99;
  world.buildings.push(first, queuedWall, closerHouse);
  const worker = spawnUnit(world, 0, 'villager', first.x + first.radius + 5, first.y);
  worker.job = { kind: 'build', targetId: first.id, queue: [queuedWall.id] };

  stepEconomy(world, 1);
  stepEconomy(world, 0.01);

  assert.equal(first.complete, true);
  assert.deepEqual(worker.job, { kind: 'build', targetId: queuedWall.id, queue: [] });
  assert.equal(closerHouse.complete, false);
});

test('ordinary buildings remain waypoints and invalid rally targets fall back to their saved position', () => {
  const world = makeWorld();
  const townCenter = clearOpeningQueue(world);
  const mill = createBuilding(0, 'mill', townCenter.x + 260, townCenter.y, true);
  world.buildings.push(mill);

  setRallyPoint(townCenter, mill.x, mill.y, mill);
  const walker = trainRalliedVillager(world, townCenter);
  assert.equal(walker.job, null);
  assert.equal(walker.state, 'move');
  assert.ok(walker.navigationPath?.length > 0);

  const forest = findNearestResource(world, townCenter.x, townCenter.y, 'wood', 0);
  setRallyPoint(townCenter, forest.x, forest.y, forest);
  forest.amount = 0;
  forest.alive = false;
  assert.equal(getRallyTarget(world, townCenter), null);
  const fallback = trainRalliedVillager(world, townCenter);
  assert.equal(fallback.job, null);
  assert.equal(fallback.orderX, forest.x);
  assert.equal(fallback.orderY, forest.y);
});

test('military production buildings send trained units to their selected waypoint', () => {
  const world = makeWorld();
  clearOpeningQueue(world);
  Object.assign(world.sides[0].resources, {
    food: 5000, wood: 5000, gold: 5000, stone: 5000,
  });
  const cases = [
    ['barracks', 'musk'],
    ['stable', 'cav'],
    ['castle', 'gun'],
  ];

  for (let index = 0; index < cases.length; index++) {
    const [buildingType, unitType] = cases[index];
    const building = createBuilding(0, buildingType, 900 + index * 220, 1700, true);
    world.buildings.push(building);
    const x = building.x + 420;
    const y = building.y + 160;

    assert.equal(setRallyPoint(building, x, y), true);
    const result = queueUnit(world, building, unitType, 1, { trainTime: 0.01 });
    assert.equal(result.ok, true);
    stepEconomy(world, 0.02);

    const unit = world.units.find(candidate => candidate.side === 0 && candidate.type === unitType);
    assert.ok(unit, `${unitType} should be trained`);
    assert.equal(unit.state, 'move');
    assert.equal(unit.orderX, x);
    assert.equal(unit.orderY, y);
  }
});

test('villagers carry gathered resources to the Town Center before the stockpile increases', () => {
  const world = makeWorld();
  advance(world, 4.1);
  const worker = world.units.find(unit => unit.side === 0);
  const berries = findNearestResource(world, worker.x, worker.y, 'food', 0);
  const townCenter = world.buildings.find(building => building.side === 0
    && building.type === 'town_center');
  const beforeFood = world.sides[0].resources.food;
  const beforeDeposit = berries.amount;
  worker.x = berries.x + berries.radius + 5;
  worker.y = berries.y;
  assert.equal(assignGatherers(world, [worker], berries), true);
  stepEconomy(world, 1);
  assert.equal(world.sides[0].resources.food, beforeFood);
  assert.ok(berries.amount < beforeDeposit);
  assert.ok(berries.amount >= 0);
  assert.ok(worker.job.carriedAmount > 0);

  stepEconomy(world, 1);
  assert.equal(worker.job.phase, 'deliver');
  assert.equal(worker.job.dropoffId, townCenter.id);
  assert.equal(worker.job.carriedAmount, VILLAGER_CARRY_CAPACITY);

  worker.x = townCenter.x + townCenter.radius + 5;
  worker.y = townCenter.y;
  stepEconomy(world, 0.01);
  assert.equal(world.sides[0].resources.food, beforeFood + VILLAGER_CARRY_CAPACITY);
  assert.deepEqual(worker.job, { kind: 'gather', targetId: berries.id });

  stepEconomy(world, 0.01);
  assert.equal(worker.state, 'move');
  assert.ok(Number.isFinite(worker.orderX));
});

test('workers keep a stable approach slot while walking to a resource', () => {
  const world = makeWorld();
  advance(world, 4.1);
  const worker = world.units.find(unit => unit.side === 0);
  const trees = findNearestResource(world, worker.x, worker.y, 'wood', 0);

  worker.x = trees.x - trees.radius - 120;
  worker.y = trees.y - 45;
  assert.equal(assignGatherers(world, [worker], trees), true);
  stepEconomy(world, 1 / 30);
  const first = { x: worker.orderX, y: worker.orderY };

  worker.x += 18;
  worker.y += 34;
  stepEconomy(world, 1 / 30);

  assert.deepEqual(
    { x: worker.orderX, y: worker.orderY },
    first,
    'the target edge slot should not be recomputed from the current worker vector',
  );
});

test('the Town Center accepts carried food, wood, gold, and stone as the universal fallback', () => {
  const world = makeWorld();
  advance(world, 4.1);
  const worker = world.units.find(unit => unit.side === 0);
  const townCenter = world.buildings.find(building => building.side === 0
    && building.type === 'town_center');

  for (const resourceType of ['food', 'wood', 'gold', 'stone']) {
    const source = findNearestResource(world, worker.x, worker.y, resourceType, 0);
    const before = world.sides[0].resources[resourceType];
    worker.x = source.x + source.radius + 5;
    worker.y = source.y;
    assignGatherers(world, [worker], source);
    stepEconomy(world, 2);
    assert.equal(worker.job.dropoffId, townCenter.id);

    worker.x = townCenter.x + townCenter.radius + 5;
    worker.y = townCenter.y;
    stepEconomy(world, 0.01);
    assert.equal(world.sides[0].resources[resourceType], before + VILLAGER_CARRY_CAPACITY);
  }
});

test('natural stone deliveries update the stockpile and remain visible in hourly telemetry', () => {
  const world = makeWorld();
  advance(world, 4.1);
  const worker = world.units.find(unit => unit.side === 0 && unit.type === 'villager');
  const stone = findNearestResource(world, worker.x, worker.y, 'stone', 0);
  const townCenter = world.buildings.find(building => building.side === 0
    && building.type === 'town_center');
  const side = world.sides[0];
  const startingStone = side.resources.stone;

  assert.equal(assignGatherers(world, [worker], stone), true);
  for (let tick = 0; tick < 30 * 30 && side.resources.stone === startingStone; tick++) {
    step(world, 1 / 30);
  }

  assert.equal(side.resources.stone, startingStone + VILLAGER_CARRY_CAPACITY);
  advance(world, 0.75);
  assert.ok(side.incomePerHour.stone > 0, 'the rolling receipt rate remains visible after delivery');
  const stats = getBuildingEconomyStats(world, townCenter);
  const stoneStats = stats.resources.find(row => row.resourceType === 'stone');
  assert.equal(stoneStats.workers, 1);
  assert.equal(stoneStats.projectedPerHour, 18_720);
  assert.equal(stoneStats.actualPerHour, side.incomePerHour.stone);
});

test('food, wood, gold, and stone use their nearer specialized drop-off buildings', () => {
  const world = makeWorld();
  advance(world, 4.1);
  const worker = world.units.find(unit => unit.side === 0);
  const cases = [
    ['food', 'mill'],
    ['wood', 'lumber_camp'],
    ['gold', 'mine'],
    ['stone', 'mine'],
  ];

  for (const [resourceType, buildingType] of cases) {
    const source = findNearestResource(world, worker.x, worker.y, resourceType, 0);
    const dropoff = createBuilding(
      0, buildingType, source.x + source.radius + 90, source.y, true,
    );
    world.buildings.push(dropoff);
    const before = world.sides[0].resources[resourceType];
    worker.x = source.x + source.radius + 5;
    worker.y = source.y;
    assert.equal(assignGatherers(world, [worker], source), true);

    stepEconomy(world, 2);
    assert.equal(worker.job.phase, 'deliver');
    assert.equal(worker.job.resourceType, resourceType);
    assert.equal(worker.job.dropoffId, dropoff.id);

    worker.x = dropoff.x + dropoff.radius + 5;
    worker.y = dropoff.y;
    stepEconomy(world, 0.01);
    assert.equal(world.sides[0].resources[resourceType], before + VILLAGER_CARRY_CAPACITY);
    assert.deepEqual(worker.job, { kind: 'gather', targetId: source.id });
  }
});

test('an attached field always delivers food to its mill and resumes farming', () => {
  const world = makeWorld();
  advance(world, 4.1);
  const worker = world.units.find(unit => unit.side === 0);
  const mill = createBuilding(0, 'mill', 1150, 1600, true);
  const slot = getMillFieldSlots(mill)[0];
  const field = createBuilding(0, 'farm', slot.x, slot.y, true, slot);
  world.buildings.push(mill, field);
  const workPoint = getFieldWorkPoint(field, worker.id);
  worker.x = workPoint.x;
  worker.y = workPoint.y;
  assignGatherers(world, [worker], field);

  stepEconomy(world, 1);
  assert.equal(worker.job.phase, 'deliver');
  assert.equal(worker.job.dropoffId, mill.id);
  worker.x = mill.x + mill.radius + 5;
  worker.y = mill.y;
  stepEconomy(world, 0.01);
  assert.deepEqual(worker.job, { kind: 'gather', targetId: field.id });
});

test('a destroyed specialized drop-off reroutes a carried load to the Town Center', () => {
  const world = makeWorld();
  advance(world, 4.1);
  const worker = world.units.find(unit => unit.side === 0);
  const forest = findNearestResource(world, worker.x, worker.y, 'wood', 0);
  const camp = createBuilding(0, 'lumber_camp', forest.x + forest.radius + 90, forest.y, true);
  const townCenter = world.buildings.find(building => building.side === 0
    && building.type === 'town_center');
  world.buildings.push(camp);
  worker.x = forest.x + forest.radius + 5;
  worker.y = forest.y;
  assignGatherers(world, [worker], forest);
  stepEconomy(world, 2);
  assert.equal(worker.job.dropoffId, camp.id);

  camp.alive = false;
  stepEconomy(world, 0.01);
  assert.equal(worker.job.dropoffId, townCenter.id);
  assert.equal(worker.job.carriedAmount, VILLAGER_CARRY_CAPACITY);
});

test('an exhausted source delivers its final partial load without becoming negative', () => {
  const world = makeWorld();
  advance(world, 4.1);
  const worker = world.units.find(unit => unit.side === 0);
  const berries = findNearestResource(world, worker.x, worker.y, 'food', 0);
  const townCenter = world.buildings.find(building => building.side === 0
    && building.type === 'town_center');
  berries.amount = 3;
  worker.x = berries.x + berries.radius + 5;
  worker.y = berries.y;
  const beforeFood = world.sides[0].resources.food;
  assignGatherers(world, [worker], berries);
  stepEconomy(world, 1);
  assert.equal(berries.amount, 0);
  assert.equal(berries.alive, false);
  assert.equal(worker.job.carriedAmount, 3);

  worker.x = townCenter.x + townCenter.radius + 5;
  worker.y = townCenter.y;
  stepEconomy(world, 0.01);
  assert.equal(world.sides[0].resources.food, beforeFood + 3);
  assert.equal(worker.job, null);
});

test('arriving workers face their target and expose the matching work animation', () => {
  const world = makeWorld();
  advance(world, 4.1);
  const worker = world.units.find(unit => unit.side === 0);
  const targets = [
    [findNearestResource(world, worker.x, worker.y, 'wood', 0), 'chop'],
    [findNearestResource(world, worker.x, worker.y, 'stone', 0), 'mine'],
    [findNearestResource(world, worker.x, worker.y, 'gold', 0), 'mine'],
    [findNearestResource(world, worker.x, worker.y, 'food', 0), 'forage'],
  ];
  const mill = createBuilding(0, 'mill', 900, 1600, true);
  const farmSlot = getMillFieldSlots(mill)[3];
  const farm = createBuilding(0, 'farm', farmSlot.x, farmSlot.y, true, farmSlot);
  world.buildings.push(mill, farm);
  targets.push([farm, 'farm']);

  for (const [target, expectedAction] of targets) {
    const workPoint = target.type === 'farm' ? getFieldWorkPoint(target, worker.id) : null;
    worker.x = workPoint?.x ?? target.x - target.radius - 5;
    worker.y = workPoint?.y ?? target.y;
    worker.facing = -1;
    assert.equal(assignGatherers(world, [worker], target), true);
    stepEconomy(world, 1 / 30);
    assert.equal(worker.state, 'work');
    assert.equal(worker.workAction, expectedAction);
    assert.equal(worker.facing, target.type === 'farm' ? (worker.id % 2 ? 1 : -1) : 1);
  }
});

test('economy telemetry separates assigned hourly output from sampled live income', () => {
  const world = makeWorld();
  advance(world, 4.1);
  const worker = world.units.find(unit => unit.side === 0);
  const berries = findNearestResource(world, worker.x, worker.y, 'food', 0);
  worker.x = berries.x + berries.radius + 5;
  worker.y = berries.y;
  assert.equal(assignGatherers(world, [worker], berries), true);

  const preview = getGatherAssignmentStats(world, [worker], berries);
  assert.equal(preview.workers, 1);
  assert.equal(preview.projectedPerHour, 30_600);

  world.sides[0].incomeSampleTime = 0;
  world.sides[0].incomeSample = { food: 0, wood: 0, gold: 0, stone: 0 };
  const beforeFood = world.sides[0].resources.food;
  stepEconomy(world, 2);
  assert.equal(world.sides[0].resources.food, beforeFood);
  const townCenter = world.buildings.find(building => building.side === 0
    && building.type === 'town_center');
  worker.x = townCenter.x + townCenter.radius + 5;
  worker.y = townCenter.y;
  world.sides[0].incomeSampleTime = 0;
  stepEconomy(world, 0.75);
  const breakdown = getEconomyBreakdown(world, 0);
  assert.equal(breakdown.food.workers, 1);
  assert.equal(breakdown.food.projectedPerHour, 30_600);
  assert.ok(breakdown.food.actualPerHour > 0);
  assert.ok(breakdown.food.actualPerHour < 48_000);
  assert.equal(breakdown.wood.actualPerHour, 0);

  const sampledRate = breakdown.food.actualPerHour;
  stepEconomy(world, 0.75);
  assert.ok(world.sides[0].incomePerHour.food > 0);
  assert.ok(world.sides[0].incomePerHour.food < sampledRate);
});

test('economic-building readouts attribute workers and the exact 20% local bonus', () => {
  const world = makeWorld();
  advance(world, 4.1);
  const worker = world.units.find(unit => unit.side === 0);
  const berries = findNearestResource(world, worker.x, worker.y, 'food', 0);
  const mill = createBuilding(0, 'mill', berries.x + 180, berries.y, true);
  world.buildings.push(mill);
  worker.x = berries.x + berries.radius + 5;
  worker.y = berries.y;
  assignGatherers(world, [worker], berries);

  const stats = getBuildingEconomyStats(world, mill);
  assert.equal(stats.workers, 1);
  assert.equal(stats.resources[0].resourceType, 'food');
  assert.equal(stats.resources[0].projectedPerHour, 36_720);
  assert.ok(Math.abs(stats.resources[0].bonusPerHour - 6_120) < 0.001);
});

test('completed non-farm economic buildings accept villagers as renewable workplaces', () => {
  const world = makeWorld();
  advance(world, 4.1);
  const worker = world.units.find(unit => unit.side === 0);
  const camp = createBuilding(0, 'lumber_camp', worker.x + 120, worker.y, true);
  world.buildings.push(camp);
  worker.x = camp.x + camp.radius + 5;
  worker.y = camp.y;
  const beforeWood = world.sides[0].resources.wood;

  assert.equal(findResourceAt(world, camp.x, camp.y), camp);
  assert.equal(assignGatherers(world, [worker], camp), true);
  assert.deepEqual(worker.job, { kind: 'workplace', targetId: camp.id, resourceType: 'wood' });

  const preview = getGatherAssignmentStats(world, [worker], camp);
  assert.equal(preview.renewable, true);
  assert.equal(preview.resourceType, 'wood');
  assert.equal(preview.projectedPerHour, 32_400);

  stepEconomy(world, 1);
  assert.ok(world.sides[0].resources.wood > beforeWood);
  const stats = getBuildingEconomyStats(world, camp);
  assert.equal(stats.workers, 1);
  assert.equal(stats.resources.find(row => row.resourceType === 'wood').projectedPerHour, 32_400);
});

test('fields require a completed mill, snap to its plots, and store the parent link', () => {
  const world = makeWorld();
  advance(world, 4.1);
  const worker = world.units.find(unit => unit.side === 0);
  assert.equal(validatePlacement(world, 0, 'farm', 900, 1500).ok, false);
  assert.match(validatePlacement(world, 0, 'farm', 900, 1500).message, /Mill first/);

  const mill = createBuilding(0, 'mill', 1150, 1600, true);
  world.buildings.push(mill);
  const requested = { x: mill.x + 12, y: mill.y - 145 };
  const preview = validatePlacement(world, 0, 'farm', requested.x, requested.y);
  assert.equal(preview.ok, true);
  assert.equal(preview.millId, mill.id);
  assert.equal(preview.fieldSlot, 0);
  assert.notDeepEqual({ x: preview.x, y: preview.y }, requested);

  const result = placeBuilding(world, 0, 'farm', requested.x, requested.y, [worker]);
  assert.equal(result.ok, true);
  assert.equal(result.building.millId, mill.id);
  assert.equal(result.building.fieldSlot, 0);
  assert.match(result.message, /attached to Mill/);
});

test('a mill exposes eight field plots and another mill is required when they are full', () => {
  const world = makeWorld();
  const mill = createBuilding(0, 'mill', 1000, 1600, true);
  world.buildings.push(mill);
  for (const slot of getMillFieldSlots(mill)) {
    world.buildings.push(createBuilding(0, 'farm', slot.x, slot.y, true, slot));
  }
  assert.equal(getFieldAttachmentStatus(world, 0).ok, false);
  assert.match(getFieldAttachmentStatus(world, 0).message, /another Mill/);
  assert.equal(validatePlacement(world, 0, 'farm', mill.x, mill.y).ok, false);
});

test('farmers walk to stable work rows inside an attached field', () => {
  const world = makeWorld();
  advance(world, 4.1);
  const worker = world.units.find(unit => unit.side === 0);
  const mill = createBuilding(0, 'mill', 980, 1600, true);
  const slot = getMillFieldSlots(mill)[2];
  const field = createBuilding(0, 'farm', slot.x, slot.y, true, slot);
  world.buildings.push(mill, field);
  worker.x = field.x - 80;
  worker.y = field.y;
  const destination = getFieldWorkPoint(field, worker.id);
  assert.equal(assignGatherers(world, [worker], field), true);
  for (let tick = 0; tick < 480 && worker.state !== 'work'; tick++) step(world, 1 / 30);
  assert.equal(worker.state, 'work');
  assert.equal(worker.workAction, 'farm');
  assert.ok(Math.hypot(worker.x - destination.x, worker.y - destination.y) <= 5);
  assert.ok(Math.abs(worker.x - field.x) < field.w * 0.45);
  assert.ok(Math.abs(worker.y - field.y) < field.h * 0.4);
  assert.equal(assignGatherers(world, [worker], mill), false);
});

test('destroying a mill removes its attached fields and releases their farmers', () => {
  const world = makeWorld();
  advance(world, 4.1);
  const worker = world.units.find(unit => unit.side === 0);
  const mill = createBuilding(0, 'mill', 980, 1600, true);
  const slot = getMillFieldSlots(mill)[1];
  const field = createBuilding(0, 'farm', slot.x, slot.y, true, slot);
  world.buildings.push(mill, field);
  assignGatherers(world, [worker], field);

  damage(world, mill, mill.maxHp + 1, null);

  assert.equal(field.alive, false);
  assert.equal(worker.job, null);
  assert.ok(world.events.some(event => /attached field lost with the Mill/.test(event.text)));
});

test('construction validates collisions, consumes costs, and expands population on completion', () => {
  const world = makeWorld();
  advance(world, 4.1);
  const worker = world.units.find(unit => unit.side === 0);
  const { x, y } = world.sides[0].startPosition;
  assert.equal(validatePlacement(world, 0, 'house', x, y).ok, false);
  const result = placeBuilding(world, 0, 'house', x + 15, y - 335, [worker]);
  assert.equal(result.ok, true);
  assert.equal(world.sides[0].resources.wood, 250);
  const house = result.building;
  worker.x = house.x + house.radius + 5;
  worker.y = house.y;
  for (let i = 0; i < 300; i++) stepEconomy(world, 1 / 30);
  assert.equal(house.complete, true);
  assert.equal(world.sides[0].popCap, 80);
});

test('bulk queues reserve population and can produce Cossacks-scale regiments', () => {
  const world = makeWorld();
  const side = world.sides[0];
  side.resources = { food: 100000, wood: 100000, gold: 100000, stone: 100000 };
  side.popCap = 1200;
  const barracks = createBuilding(0, 'barracks', 900, 1600, true);
  world.buildings.push(barracks);
  const queued = queueUnit(world, barracks, 'musk', 50);
  assert.equal(queued.queued, 50);
  assert.equal(side.queuedPopulation, 51); // includes the free first villager
  for (let i = 0; i < 5000; i++) stepEconomy(world, 1 / 30);
  assert.equal(world.units.filter(unit => unit.side === 0 && unit.type === 'musk').length, 50);
  assert.equal(side.queuedPopulation, 0);
});

test('mass-unit combat stepping remains stable with more than one thousand soldiers', () => {
  const world = makeWorld();
  for (const building of world.buildings.filter(candidate => candidate.type === 'town_center')) {
    building.queue.length = 0;
  }
  for (const side of world.sides) side.queuedPopulation = 0;
  for (let i = 0; i < 520; i++) {
    spawnUnit(world, 0, i % 5 === 0 ? 'pike' : 'musk', 1800 + (i % 26) * 12, 900 + ((i / 26) | 0) * 14);
    spawnUnit(world, 1, i % 6 === 0 ? 'cav' : 'musk', 3100 - (i % 26) * 12, 900 + ((i / 26) | 0) * 14);
  }
  advance(world, 2);
  assert.equal(world.units.length, 1040);
  assert.equal(world.state, 'running');
  assert.ok(world.units.every(unit => Number.isFinite(unit.x) && Number.isFinite(unit.y)));
});

test('destroying all three rival Town Centers decides the allied match', () => {
  const world = makeWorld();
  const firstRivalTownCenter = world.buildings.find(building => building.side === 1);
  const secondRivalTownCenter = world.buildings.find(building => building.side === 3);
  damage(world, firstRivalTownCenter, firstRivalTownCenter.maxHp + 1, null);
  step(world, 1 / 30);
  // Victory checks are intentionally staggered to avoid per-tick scans.
  advance(world, 1.1);
  assert.equal(world.state, 'running');
  assert.equal(world.winner, -1);

  damage(world, secondRivalTownCenter, secondRivalTownCenter.maxHp + 1, null);
  advance(world, 1.1);
  assert.equal(world.state, 'running');
  const hall = world.buildings.find(b => b.side === 5 && b.type === 'town_center');
  damage(world, hall, hall.maxHp + 1, null);
  advance(world, 1.1);
  assert.equal(world.state, 'ended');
  assert.equal(world.winner, 0);
});

test('hostile soldiers mark building damage for siege ambience without treating villagers as attackers', () => {
  const world = makeWorld();
  const building = world.buildings.find(candidate => candidate.side === 1);
  const soldier = spawnUnit(world, 0, 'pike', building.x - 40, building.y);
  const villager = spawnUnit(world, 0, 'villager', building.x - 30, building.y);
  world.time = OPENING_PEACE_SECONDS + 12.5;

  damage(world, building, 10, villager);
  assert.equal(building.lastHostileUnitDamageAt, undefined);
  damage(world, building, 10, soldier);
  assert.equal(building.lastHostileUnitDamageAt, OPENING_PEACE_SECONDS + 12.5);
  assert.equal(building.lastHostileUnitSide, 0);
});

test('the rival grows an economy and fields an army through normal production', () => {
  const world = makeWorld();
  const playerTownCenter = world.buildings.find(building => building.side === 0);
  playerTownCenter.hp = playerTownCenter.maxHp = 1_000_000;
  const commander = new Commander(world, 1);
  for (let i = 0; i < 7200; i++) {
    step(world, 1 / 30);
    commander.update(1 / 30);
  }
  const completedBarracks = world.buildings.some(building => building.alive
    && building.side === 1 && building.type === 'barracks' && building.complete);
  const enemyMilitary = world.units.filter(unit => unit.alive
    && unit.side === 1 && unit.type !== 'villager').length;
  assert.equal(completedBarracks, true);
  assert.ok(world.units.filter(unit => unit.alive && unit.side === 1 && unit.type === 'villager').length >= 10);
  assert.ok(enemyMilitary >= 10);
});

test('builders from each nation choose the nearest productive job after construction', () => {
  const world = makeWorld();
  world.resources = [];
  for (const [side, workerType] of ['villager', 'woman_villager', 'witch_worker', 'circus_worker', 'starwars_mechanic'].entries()) {
    const x = 700 + side * 780, y = 2500;
    const house = createBuilding(side, 'house', x, y, false);
    const mine = createBuilding(side, 'mine', x + 160, y, true);
    const enemy = createBuilding((side + 1) % 5, 'lumber_camp', x + 45, y + 95, true);
    world.buildings.push(house, mine, enemy);
    const worker = spawnUnit(world, side, workerType, x + house.radius + 5, y);
    assignBuilders(world, [worker], house);
    house.progress = 0.999;
    for (let tick = 0; tick < 900 && !worker.job?.autoGather; tick++) step(world, 1 / 30);
    assert.equal(house.complete, true, workerType);
    assert.equal(worker.job.targetId, mine.id, workerType);
    assert.equal(worker.job.kind, 'workplace');
    const resource = worker.job.resourceType;
    const before = world.sides[side].resources[resource];
    advance(world, 6);
    assert.ok(world.sides[side].resources[resource] > before, workerType);
  }
});

test('an automatic gatherer delivers the last load then changes jobs', () => {
  const world = makeWorld();
  const hall = clearOpeningQueue(world);
  const house = createBuilding(0, 'house', hall.x + 260, hall.y, true);
  const camp = createBuilding(0, 'lumber_camp', house.x + 240, house.y, true);
  const tree = { id: 999001, entityKind: 'resource', type: 'wood', resourceType: 'wood',
    x: house.x + 95, y: house.y, radius: 14, alive: true, amount: 2 };
  world.buildings = [hall, house, camp];
  world.resources = [tree];
  const worker = spawnUnit(world, 0, 'villager', tree.x - 20, tree.y);
  worker.job = { kind: 'build', targetId: house.id };
  stepEconomy(world, .01);
  assert.equal(worker.job.targetId, tree.id);
  stepEconomy(world, 2);
  assert.equal(worker.job.phase, 'deliver');
  const drop = world.buildings.find(b => b.id === worker.job.dropoffId);
  worker.x = drop.x + drop.radius + 4;
  worker.y = drop.y;
  const before = world.sides[0].resources.wood;
  stepEconomy(world, .01);
  assert.equal(world.sides[0].resources.wood, before + 2);
  assert.equal(worker.job.targetId, camp.id);
});

test('successive castle recruits reach separate nearby slots and face the rally direction', () => {
  const world = makeWorld();
  const castle = createBuilding(0, 'castle', 3200, 1800, true);
  world.buildings.push(castle);
  world.resources = [];
  world.sides[0].popCap = 100;
  for (const type of ['musk', 'pike', 'gun', 'cav', 'musk']) {
    assert.equal(queueUnit(world, castle, type, 1, { free: true, trainTime: .01 }).queued, 1);
    stepEconomy(world, .02);
  }
  const units = world.units.slice();
  const slots = units.map(u => ({ x: u.orderX, y: u.orderY }));
  for (const [i, p] of slots.entries()) {
    assert.ok(p.x > castle.x && Math.hypot(p.x - castle.x, p.y - castle.y) < 330);
    assert.ok(slots.slice(0, i).every(q => Math.hypot(p.x - q.x, p.y - q.y) > 14));
  }
  advance(world, 12);
  for (const [i, u] of units.entries()) {
    assert.equal(u.state, 'idle');
    assert.equal(u.facing, 1);
    assert.ok(Math.hypot(u.x - slots[i].x, u.y - slots[i].y) < 7);
  }
});

test('a rally between obstacles forms a column along the requested direction', () => {
  const world = makeWorld();
  const barracks = createBuilding(0, 'barracks', 2600, 2100, true);
  world.buildings.push(barracks);
  const x = barracks.x, y = barracks.y - 330;
  world.resources = [-24, 24].map((offset, i) => ({
    id: 999001 + i, entityKind: 'resource', type: 'stone', resourceType: 'stone',
    x: x + offset, y, radius: 9, amount: 100, alive: true,
  }));
  setRallyPoint(barracks, x, y);
  assert.equal(queueUnit(world, barracks, 'musk', 3, { free: true, trainTime: .01 }).queued, 3);
  for (let i = 0; i < 3; i++) stepEconomy(world, .02);
  assert.ok(world.units.every(unit => unit.formation === 'column' && unit.orderX === x));
  assert.equal(new Set(world.units.map(unit => unit.orderY)).size, 3);
});

test('an edge barracks rallies in bounds and reuses a slot once its soldier leaves', () => {
  const world = makeWorld();
  const barracks = createBuilding(0, 'barracks', WORLD.w - 95, 2100, true);
  world.buildings.push(barracks);
  world.resources = [];
  queueUnit(world, barracks, 'musk', 3, { free: true, trainTime: .01 });
  stepEconomy(world, .02);
  const first = world.units[0];
  const slot = { x: first.orderX, y: first.orderY };
  assert.ok(first.x <= WORLD.w - 30 && slot.x <= WORLD.w - 30);
  stepEconomy(world, .02);
  const second = world.units[1];
  assert.notDeepEqual([second.orderX, second.orderY], [slot.x, slot.y]);
  first.orderX = WORLD.w - 700;
  first.orderY = 2500;
  stepEconomy(world, .02);
  const third = world.units[2];
  assert.deepEqual([third.orderX, third.orderY], [slot.x, slot.y]);
  assert.equal(first.orderX, WORLD.w - 700);
});

test('English villagers can place a dairy barn and only completed barns produce food', () => {
  const world = makeWorld();
  const type = 'dairy_barn';
  const site = findBuildablePoint(world, type);
  assert.equal(validatePlacement(world, 1, type, site.x, site.y).ok, false);
  const builder = spawnUnit(world, 0, 'woman_villager', site.x, site.y + 110);
  const side = world.sides[0];
  const before = { ...side.resources };
  const { ok, building } = placeBuilding(world, 0, type, site.x, site.y, [builder]);
  assert.equal(ok, true);
  assert.equal(builder.job.targetId, building.id);
  assert.equal(side.resources.wood, before.wood - BUILDING_TYPES[type].cost.wood);
  assert.equal(side.resources.stone, before.stone - BUILDING_TYPES[type].cost.stone);
  advance(world, 11);
  assert.equal(building.complete, false);
  assert.equal(side.resources.food, before.food);
  for (let i = 0; !building.complete && i < 1200; i++) step(world, 1 / 30);
  assert.equal(building.complete, true);
  // Isolate automatic food production from the builder's next gathering job.
  builder.job = null;
  const balance = side.resources.food;
  const batch = CHEESE_BATCH;
  const apple = world.resources.find(resource => resource.visualVariant === 'apple_orchard');
  const appleRate = getGatherAssignmentStats(world, [builder], apple).projectedPerHour;
  assert.ok(getEconomyBreakdown(world, 0).food.projectedPerHour >= appleRate * 2.5);
  assert.equal(getEconomyBreakdown(world, 0, [builder]).food.projectedPerHour, 0);
  const enemyFood = world.sides[1].resources.food;
  stepEconomy(world, batch.seconds - 1);
  assert.equal(side.resources.food, balance);
  stepEconomy(world, 1);
  assert.equal(side.resources.food, balance + batch.food);
  assert.equal(world.sides[1].resources.food, enemyFood);
  assert.ok(side.incomePerHour.food > 0);
  building.alive = false;
  stepEconomy(world, batch.seconds);
  assert.equal(side.resources.food, balance + batch.food);
  assert.equal(getEconomyBreakdown(world, 0).food.projectedPerHour, 0);
});

test('Ottoman builders walk past a completed camp to harvest and deliver to the nearest mill or hall', () => {
  for (const [workerType, nearMill] of [['villager',true],['woman_villager',false]]) {
    const world = createWorld({playerNation:'ottoman',enemyNation:'england'});
    const town = world.buildings.find(b=>b.side===0 && b.type==='town_center');
    town.queue.length=0;
    const x=town.x+380, y=town.y;
    const camp=createBuilding(0,'lumber_camp',x,y-180,false,{nation:'ottoman'});
    const mill=createBuilding(0,'mill',x+(nearMill?180:600),y,true,{nation:'ottoman'});
    world.buildings.push(camp,mill);
    const tree={entityKind:'resource',type:'wood',resourceType:'wood',id:999161,
      x,y,radius:14,amount:20,alive:true};
    world.resources=[tree,{...tree,x:x+750,id:999162}];
    const worker=spawnUnit(world,0,workerType,x,y-115);
    assignBuilders(world,[worker],camp);
    camp.progress=.999;
    const before=world.sides[0].resources.wood;
    for(let i=0;i<600 && worker.job?.phase!=='deliver';i++) step(world,1/30);
    assert.ok(camp.complete);
    assert.equal(worker.job.targetId,tree.id);
    assert.equal(worker.job.phase,'deliver');
    assert.equal(worker.job.dropoffId,nearMill?mill.id:town.id);
    assert.equal(world.sides[0].resources.wood,before);
    assert.equal(worker.workAction,null);
    if(nearMill) {
      mill.alive=false;
      world.navigationVersion++;
      step(world,1/30);
      assert.equal(worker.job.dropoffId,town.id);
    } else {
      // No operational receiver. Keep the load until one becomes available.
      town.complete = mill.complete = false;
      step(world,1/30);
      assert.equal(worker.job.carriedAmount, VILLAGER_CARRY_CAPACITY);
      assert.equal(worker.state, 'idle');
      town.complete = true;
    }
    for(let i=0;i<600 && world.sides[0].resources.wood===before;i++) step(world,1/30);
    assert.equal(world.sides[0].resources.wood,before+VILLAGER_CARRY_CAPACITY);
    assert.equal(worker.job.targetId,tree.id);
  }
});

test('Ottoman recruits assemble beyond new front buildings, keeping explicit orders', () => {
  const world = createWorld({playerNation:'ottoman',enemyNation:'england'});
  const town = world.buildings.find(b=>b.side===0 && b.type==='town_center');
  world.resources=[];
  town.queue.length=0;
  const barracks=createBuilding(0,'barracks',town.x+250,town.y,true,{nation:'ottoman'});
  const tower=createBuilding(0,'tower',town.x+510,town.y,true,{nation:'ottoman'});
  world.buildings.push(barracks,tower);
  const before=world.units.length;
  queueUnit(world,barracks,'musk',5,{free:true,trainTime:.01});
  for(let i=0;i<5;i++) stepEconomy(world,.02);
  const guards=world.units.slice(before);
  assert.equal(guards.length,5);
  assert.ok(guards.every(u=>u.orderX>tower.x+55));
  assert.equal(new Set(guards.map(u=>u.orderY)).size,5);
  advance(world,16);
  assert.ok(guards.every(u=>u.x>tower.x+55));
  setRallyPoint(barracks,town.x+60,town.y+220);
  queueUnit(world,barracks,'musk',1,{free:true,trainTime:.01});
  stepEconomy(world,.02);
  assert.equal(world.units.at(-1).orderX,town.x+60);
  assert.equal(world.units.at(-1).orderY,town.y+220);
});

test('Ottoman AI waits for wood delivery before assigning a worker to a new foundation', () => {
  const world = makeWorld();
  const town = world.buildings.find(b => b.side === 1 && b.type === 'town_center');
  town.queue.length = 0;
  const worker = spawnUnit(world, 1, 'woman_villager', town.x - 210, town.y);
  const tree = {
    id: 999163, entityKind: 'resource', type: 'wood', resourceType: 'wood',
    x: worker.x - 22, y: worker.y, radius: 14, amount: 50, alive: true,
  };
  world.resources = [tree, ...world.resources.filter(r => r.resourceType === 'food')];
  const house = createBuilding(1, 'house', town.x, town.y + 280, false, { nation: 'ottoman' });
  world.buildings.push(house);
  const ai = new Commander(world, 1, 'hard');
  const stock = world.sides[1].resources;
  stock.food = 0;
  const before = stock.wood;
  assignGatherers(world, [worker], tree);
  worker.job.autoGather = true;
  step(world, 1 / 30);
  assert.ok(worker.job.carriedAmount > 0 && worker.job.carriedAmount < VILLAGER_CARRY_CAPACITY);
  ai.manageEconomy();
  assert.equal(worker.job.targetId, tree.id);
  for (let i = 0; i < 300 && worker.job.phase !== 'deliver'; i++) step(world, 1 / 30);
  assert.equal(worker.job.dropoffId, town.id);
  ai.manageEconomy();
  assert.equal(worker.job.phase, 'deliver');
  assert.equal(stock.wood, before);
  for (let i = 0; i < 300 && stock.wood === before; i++) step(world, 1 / 30);
  assert.equal(stock.wood, before + VILLAGER_CARRY_CAPACITY);
  ai.manageEconomy();
  assert.equal(worker.job.targetId, house.id);
});
