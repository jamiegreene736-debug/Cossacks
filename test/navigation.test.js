import test from 'node:test';
import assert from 'node:assert/strict';

import { BUILDING_TYPES } from '../js/config.js';
import { createBuilding, validatePlacement } from '../js/economy.js';
import { issuePrimaryUnitCommand } from '../js/input.js';
import { applyAttackOrder } from '../js/formations.js';
import { GATE_PASSAGE_HALF_WIDTH } from '../js/fortification-dimensions.js';
import { pointInsideFortification, resolveUnitFortificationCollision, toggleGate } from '../js/fortifications.js';
import {
  assignVillagerPath, findUnitPath, findVillagerPath, segmentBlocksGround,
} from '../js/navigation.js';
import { pointInsideStructure, structuresOverlap } from '../js/obstacles.js';
import { createWorld, spawnUnit, step } from '../js/sim.js';

function navigationWorld() {
  const world = createWorld({ playerNation: 'england', enemyNation: 'ottoman' });
  world.buildings = world.buildings.filter(building => building.type === 'town_center');
  world.resources = [];
  return world;
}

function addWallRun(world, type = 'wall') {
  const pieces = [];
  for (let x = 700; x <= 1052; x += 88) {
    const piece = createBuilding(0, type, x, 1600, true, { orientation: 'horizontal' });
    world.buildings.push(piece);
    pieces.push(piece);
  }
  return pieces;
}

test('villager navigation goes around walls while treating a stone gate as an opening', () => {
  const world = navigationWorld();
  addWallRun(world);
  const around = findVillagerPath(world, 876, 1500, 876, 1700, 7);
  assert.ok(around.length >= 3);
  assert.ok(around.some(waypoint => waypoint.x > 1096 || waypoint.x < 656));

  world.buildings = world.buildings.filter(building => building.type === 'town_center');
  const gate = createBuilding(0, 'gate', 876, 1600, true, { orientation: 'horizontal' });
  world.buildings.push(gate);
  assert.deepEqual(findVillagerPath(world, 876, 1500, 876, 1700, 7), [{ x: 876, y: 1700 }]);

  toggleGate(world, gate);
  world.time += 1;
  const barred = findVillagerPath(world, 876, 1500, 876, 1700, 7);
  assert.ok(barred.length >= 3);
  assert.ok(barred.some(waypoint => waypoint.x > 936 || waypoint.x < 816));

  toggleGate(world, gate);
  world.time += 1;
  assert.deepEqual(findVillagerPath(world, 876, 1500, 876, 1700, 7), [{ x: 876, y: 1700 }]);
});

test('a routed villager reaches a waypoint beyond a wall without crossing masonry', () => {
  const world = navigationWorld();
  const walls = addWallRun(world);
  const villager = spawnUnit(world, 0, 'villager', 876, 1500);
  villager.orderX = 876;
  villager.orderY = 1700;
  villager.state = 'move';
  assert.equal(assignVillagerPath(world, villager, 876, 1700), true);

  for (let tick = 0; tick < 500 && villager.state === 'move'; tick++) {
    step(world, 1 / 30);
    assert.equal(
      walls.some(wall => pointInsideFortification(wall, villager.x, villager.y, villager.radius)),
      false,
    );
  }
  assert.equal(villager.state, 'idle');
  assert.ok(Math.hypot(villager.x - 876, villager.y - 1700) < 7);
});

test('settlement buildings and resource deposits are navigation obstacles', () => {
  const world = navigationWorld();
  world.buildings.push(createBuilding(0, 'barracks', 1500, 1600, true));
  world.resources.push({
    id: 999002, entityKind: 'resource', type: 'wood', resourceType: 'wood',
    x: 1640, y: 1600, radius: 45, amount: 1000, alive: true,
  });
  const path = findVillagerPath(world, 1250, 1600, 1850, 1600, 7);
  assert.ok(path.length > 1);
  assert.ok(path.some(waypoint => Math.abs(waypoint.y - 1600) > 70));
});

test('rendered Town Center frontage is a hard villager obstacle', () => {
  const world = navigationWorld();
  world.buildings = [];
  world.resources = [];
  const townCenter = createBuilding(0, 'town_center', 1500, 1600, true);
  world.buildings.push(townCenter);

  const visibleFrontage = { x: townCenter.x + 115, y: townCenter.y };
  assert.ok(
    visibleFrontage.x - townCenter.x > BUILDING_TYPES.town_center.w
      * BUILDING_TYPES.town_center.visualScale * 0.5,
    'this point sits outside the old raw config footprint',
  );
  assert.equal(pointInsideStructure(townCenter, visibleFrontage.x, visibleFrontage.y, 7), true);

  const route = findVillagerPath(
    world, townCenter.x + 230, townCenter.y, visibleFrontage.x, visibleFrontage.y, 7,
  );
  assert.ok(route.length >= 1);
  const final = route.at(-1);
  assert.equal(pointInsideStructure(townCenter, final.x, final.y, 7), false);
});

test('villagers route past rendered Town Center mass without crossing it', () => {
  const world = navigationWorld();
  world.buildings = [];
  world.resources = [];
  const townCenter = createBuilding(0, 'town_center', 1500, 1600, true);
  world.buildings.push(townCenter);
  world.checkT = Number.POSITIVE_INFINITY;
  const villager = spawnUnit(world, 0, 'villager', townCenter.x - 230, townCenter.y);
  villager.orderX = townCenter.x + 230;
  villager.orderY = townCenter.y;
  villager.state = 'move';
  assert.equal(assignVillagerPath(world, villager, villager.orderX, villager.orderY), true);

  for (let tick = 0; tick < 700 && villager.state === 'move'; tick++) {
    step(world, 1 / 30);
    assert.equal(
      pointInsideStructure(townCenter, villager.x, villager.y, villager.radius),
      false,
    );
  }
  assert.equal(villager.state, 'idle');
  assert.ok(Math.hypot(villager.x - (townCenter.x + 230), villager.y - townCenter.y) < 7);
});

test('scaled and rotated architectural footprints reject visible building overlap', () => {
  const world = navigationWorld();
  world.buildings = [];
  world.resources = [];
  const barracks = createBuilding(0, 'barracks', 1500, 1600, true, {
    rotation: Math.PI / 4,
  });
  world.buildings.push(barracks);

  const candidate = {
    type: 'marketplace', x: 1645, y: 1600, rotation: 0,
  };
  assert.ok(
    Math.hypot(candidate.x - barracks.x, candidate.y - barracks.y)
      > barracks.radius + BUILDING_TYPES.marketplace.radius + 18,
    'this edge case sits beyond the previous center-radius placement check',
  );
  assert.equal(structuresOverlap(candidate, barracks, 14), true);

  const blocked = validatePlacement(world, 0, candidate.type, candidate.x, candidate.y);
  assert.equal(blocked.ok, false);
  assert.match(blocked.message, /another building/i);

  const clear = validatePlacement(world, 0, candidate.type, 1810, 1600);
  assert.equal(clear.ok, true);
});

test('ordinary buildings and stone walls share one placement obstacle model', () => {
  const world = navigationWorld();
  world.buildings = [
    createBuilding(0, 'wall', 1500, 1600, true, { orientation: 'horizontal' }),
  ];
  world.resources = [];

  const blockedBuilding = validatePlacement(world, 0, 'house', 1500, 1600);
  assert.equal(blockedBuilding.ok, false);
  assert.match(blockedBuilding.message, /another building/i);

  const blockedWall = validatePlacement(
    world, 0, 'wall', 1500, 1600, { orientation: 'horizontal', snap: false },
  );
  assert.equal(blockedWall.ok, false);
  assert.match(blockedWall.message, /overlaps/i);
});

test('soldiers receive obstacle routes and never cross a completed building', () => {
  const world = navigationWorld();
  const barracks = createBuilding(0, 'barracks', 1500, 1600, true);
  world.buildings.push(barracks);
  const musketeer = spawnUnit(world, 0, 'musk', 1280, 1600);
  musketeer.orderX = 1720;
  musketeer.orderY = 1600;
  musketeer.state = 'move';

  assert.ok(findUnitPath(
    world, musketeer.x, musketeer.y, musketeer.orderX, musketeer.orderY, musketeer.radius + 2,
  ).length > 1);
  for (let tick = 0; tick < 500 && musketeer.state === 'move'; tick++) {
    step(world, 1 / 30);
    assert.equal(
      pointInsideStructure(barracks, musketeer.x, musketeer.y, musketeer.radius),
      false,
    );
  }

  assert.equal(musketeer.state, 'idle');
  assert.ok(Math.hypot(musketeer.x - 1720, musketeer.y - 1600) < 7);
});

test('melee attackers ordered onto a building stay outside the solid footprint', () => {
  const world = navigationWorld();
  world.buildings = [];
  world.units = [];
  const house = createBuilding(1, 'house', 1500, 1600, true);
  world.buildings.push(house);
  world.time = 601;
  const pike = spawnUnit(world, 0, 'pike', house.x - 260, house.y);
  pike.acquire = 0;
  applyAttackOrder([pike], house);

  for (let tick = 0; tick < 400; tick++) {
    step(world, 1 / 30);
    assert.equal(
      pointInsideStructure(house, pike.x, pike.y, pike.radius),
      false,
    );
  }

  assert.equal(pointInsideStructure(house, pike.x, pike.y, pike.radius), false);
});

test('legacy or separated units embedded in a building recover to legal ground', () => {
  const world = navigationWorld();
  const mansion = createBuilding(0, 'english_mansion', 1500, 1600, true, {
    rotation: Math.PI / 5,
  });
  world.buildings.push(mansion);
  const villager = spawnUnit(world, 0, 'villager', mansion.x, mansion.y);
  assert.equal(pointInsideStructure(mansion, villager.x, villager.y, villager.radius), true);

  step(world, 1 / 30);

  assert.equal(pointInsideStructure(mansion, villager.x, villager.y, villager.radius), false);
});

test('open gate towers stay solid and an off-centre approach routes through the central arch', () => {
  const world = navigationWorld();
  const gate = createBuilding(0, 'gate', 900, 1600, true);
  world.buildings.push(gate);
  assert.equal(segmentBlocksGround(world, 928, 1560, 928, 1640, 5), true);
  assert.equal(segmentBlocksGround(world, 900, 1560, 900, 1640, 5), false);
  const path = findUnitPath(world, 965, 1540, 870, 1660, 7);
  assert.ok(path.length > 1);
  assert.ok(path.some(p => p.x === gate.x && p.y < gate.y));
  assert.ok(path.some(p => p.x === gate.x && p.y > gate.y));
  const walker = { x: 928, y: 1600, radius: 5 };
  assert.equal(resolveUnitFortificationCollision(walker, [gate], world.time), true);
  toggleGate(world, gate);
  world.time += 1;
  toggleGate(world, gate);
  assert.equal(resolveUnitFortificationCollision({ x: 900, y: 1600, radius: 5 }, [gate], world.time), true);
  assert.equal(resolveUnitFortificationCollision({ x: 900, y: 1600, radius: 5 }, [gate], world.time + 1), false);
});

test('an enclosed destination becomes reachable when its barrier is removed', () => {
  const world = navigationWorld();
  world.buildings = [];
  const goal = { x: 2400, y: 1600 };
  // Touching deposits enclose a walkable pocket large enough to contain a unit.
  world.resources = Array.from({ length: 16 }, (_, i) => {
    const angle = i * Math.PI / 8;
    return { id: i + 1, alive: true, amount: 1000, radius: 43,
      x: goal.x + 152 * Math.cos(angle), y: goal.y + 152 * Math.sin(angle) };
  });
  const route = () => findUnitPath(world, 2850, goal.y, goal.x, goal.y, 7);
  assert.deepEqual(route(), []);
  world.resources[0].amount = 0;
  world.time += 1 / 30;
  assert.deepEqual(route().at(-1), goal);
});

// The gate center falls between grid columns. A cannon fits the opening but a
// formation has to funnel through it and then fan back out on the far side.
for (const [name, angle, direction, open] of [
  ['forward through an open gate', 0, 1, true],
  ['back through a rotated open gate', 0.48, -1, true],
  ['around a wall with a closed gate', 0, 1, false],
]) {
  test(`a battery of 18 cannons moves ${name}`, () => {
    const world = navigationWorld();
    world.units = [];
    world.buildings = [];
    world.checkT = Infinity;
    const ax = Math.cos(angle), ay = Math.sin(angle);
    const gate = createBuilding(0, 'gate', 1504, 1600, true, { orientation: angle, gateOpen: open });
    world.buildings.push(gate);
    const point = (along, across) => [
      gate.x + ax * along - ay * across, gate.y + ay * along + ax * across,
    ];
    const across = unit => (unit.y - gate.y) * ax - (unit.x - gate.x) * ay;
    for (let i = 0; i < 4; i++) {
      const offset = gate.w / 2 + BUILDING_TYPES.wall.w * (i + 0.5);
      for (const sign of [-1, 1]) {
        world.buildings.push(createBuilding(0, 'wall', ...point(sign * offset, 0), true, { orientation: angle }));
      }
    }
    const guns = Array.from({ length: 18 }, (_, i) => spawnUnit(world, 0, 'gun',
      ...point(-105 + (i % 6) * 24, direction * (-45 - 24 * Math.floor(i / 6)))));
    assert.ok(issuePrimaryUnitCommand(world, guns, ...point(0, direction * 220), 'line'));
    const slots = guns.map(gun => ({ x: gun.orderX, y: gun.orderY }));
    const crossed = new Set();
    for (let tick = 0; tick < 2400; tick++) {
      step(world, 1 / 30);
      for (const gun of guns) {
        if (Math.abs(across(gun)) > 1 || crossed.has(gun.id)) continue;
        const along = Math.abs((gun.x - gate.x) * ax + (gun.y - gate.y) * ay);
        if (open) assert.ok(along + gun.radius < GATE_PASSAGE_HALF_WIDTH, 'the entire cannon clears the arch');
        else assert.ok(along > gate.w / 2 + 4 * BUILDING_TYPES.wall.w, 'the cannon rounds the wall end');
        crossed.add(gun.id);
      }
      if (guns.every(gun => direction * across(gun) > 140 && gun.state === 'idle')) break;
    }
    assert.equal(crossed.size, guns.length);
    assert.ok(guns.every(gun => direction * across(gun) > 140));
    for (const [index, gun] of guns.entries()) {
      assert.equal(gun.state, 'idle');
      assert.ok(Math.hypot(gun.x - slots[index].x, gun.y - slots[index].y) < 6);
    }
  });
}

test('large AI groups plan in batches without dropping orders or delaying player orders', () => {
  const world = navigationWorld();
  addWallRun(world);
  const march = (side, i) => {
    const unit = spawnUnit(world, side, 'musk', 730 + i % 15 * 20, 1470 - Math.floor(i / 15) * 20);
    Object.assign(unit, { orderX: unit.x, orderY: 1750, state: 'move' });
    return unit;
  };
  const guards = Array.from({ length: 75 }, (_, i) => march(1, i));
  const player = march(0, 80);
  step(world, 1 / 30);
  assert.ok(player.navigationPath?.length);
  const waiting = guards.filter(u => !u.navigationPath?.length);
  assert.ok(waiting.length > 0 && waiting.length < guards.length);
  assert.ok(waiting.every(u => !u.moving && u.orderY === 1750));
  for (let i = 0; i < 5; i++) step(world, 1 / 30);
  assert.ok(guards.every(u => u.navigationPath?.length && u.y < 1600));
});

test('a rotated wall becoming solid pushes idle troops across a spatial cell boundary', () => {
  const world = navigationWorld();
  const wall = createBuilding(0, 'wall', 1030, 1538, false, { orientation: Math.PI / 4 });
  world.buildings.push(wall);
  const unit = spawnUnit(world, 0, 'musk', 1022, 1534);
  step(world, 1 / 30);
  assert.equal(unit.x, 1022);
  wall.progress = 0.24;
  step(world, 1 / 30);
  assert.equal(pointInsideFortification(wall, unit.x, unit.y, unit.radius + 2), false);
});

test('mass attack orders share safe detours and keep moving past the northern bridge', () => {
  const world = navigationWorld();
  world.time = 678;
  const target = world.buildings.find(b=>b.side===5);
  const troops = Array.from({length:90},(_,i)=>spawnUnit(world,0,'musk',3890+i%15*12,1290+Math.floor(i/15)*12));
  applyAttackOrder(troops,target);
  step(world,1/30);
  const moving = troops.filter(u=>u.moving);
  assert.ok(moving.length>2,'the first two searches serve multiple soldiers');
  assert.equal(new Set(moving.map(u=>u.navigationPath)).size,moving.length);
  for(const unit of moving) {
    let previous=unit;
    for(const point of unit.navigationPath) {
      assert.ok(!segmentBlocksGround(world,previous.x,previous.y,point.x,point.y,unit.radius+2));
      previous=point;
    }
  }
  for(let i=0;i<1170;i++) step(world,1/30);
  assert.ok(troops.every(u=>u.x>5000 && u.orderTarget===target));
});

test('melee troops finish the last few steps into attack range of a building', () => {
  const world = navigationWorld();
  world.time = 678;
  const target = createBuilding(1,'house',1600,1600,true);
  world.buildings.push(target);
  const unit = spawnUnit(world,0,'pike',1300,1340);
  applyAttackOrder([unit],target);
  for(let i=0;i<390;i++) step(world,1/30);
  assert.ok(target.hp < target.maxHp);
  assert.ok(!pointInsideStructure(target,unit.x,unit.y,unit.radius));
});
