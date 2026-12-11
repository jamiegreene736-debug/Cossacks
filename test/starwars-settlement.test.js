import assert from 'node:assert/strict';
import test from 'node:test';
import { Commander } from '../js/ai.js';
import { FRONTIER_POSE, getStarWarsFrame } from '../js/starwars-animation.js';
import { assignBuilders, createBuilding, getMillFieldSlots, queueUnit, setRallyPoint, validatePlacement } from '../js/economy.js';
import { getProductionBuildingVisibleSize } from '../js/gfx/buildings.js';
import { getSettlementPathNodes } from '../js/gfx/settlement-paths.js';
import { pointBlocksGround } from '../js/navigation.js';
import { segmentIntersectsStructure, structureObstacleFrame } from '../js/obstacles.js';
import { createGameSnapshot, restoreGameSnapshot } from '../js/savegame.js';
import { createWorld, spawnUnit, step } from '../js/sim.js';

function settlement() {
  return createWorld({ sides: [{ nation: 'starwars', team: 0 }, { nation: 'england', team: 1 }] });
}

test('Star Wars facades, paving and collision use the finished sprite dimensions at every bearing', () => {
  const w = settlement();
  for (const b of w.buildings.filter(b => b.side === 0)) {
    const art = getProductionBuildingVisibleSize(b.type, 'starwars', 720, 560);
    const footprint = structureObstacleFrame(b);
    assert.ok(Math.abs(footprint.radius - art.width / 2) < 1e-6);
    for (const rotation of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
      const [plaza] = getSettlementPathNodes([b], w.sides, rotation);
      assert.deepEqual([plaza.x, plaza.y], [b.x, b.y]);
      assert.ok(plaza.rx >= footprint.radius + 10);
      assert.equal(plaza.pavingAngle, -rotation);
      const dx = Math.cos(rotation), dy = Math.sin(rotation);
      assert.ok(pointBlocksGround(w, b.x + dx * (footprint.radius - 2), b.y + dy * (footprint.radius - 2), 0));
    }
  }
});

test('recruits walk clear of masonry to separate exterior slots and honor an explicit rally', () => {
  const w = settlement(), own = w.buildings.filter(b => b.side === 0);
  const barracks = own.find(b => b.type === 'barracks');
  const front = Math.max(...own.map(b => b.x + structureObstacleFrame(b).radius));
  assert.ok(queueUnit(w, barracks, 'starwars_sentinel', 3, { free: true, trainTime: 0.01 }).ok);
  const last = new Map();
  for (let tick = 0; tick < 1800; tick++) {
    step(w, 1 / 30);
    for (const soldier of w.units.filter(u => u.unitType === 'starwars_sentinel')) {
      const prev = last.get(soldier.id) || soldier;
      assert.ok(own.every(b => !segmentIntersectsStructure(b, prev.x, prev.y, soldier.x, soldier.y, soldier.radius)));
      last.set(soldier.id, { x: soldier.x, y: soldier.y });
    }
  }
  const recruits = [...last.values()];
  assert.equal(recruits.length, 3);
  assert.ok(recruits.every(p => p.x > front && p.x < front + 160));
  assert.ok(Math.min(...recruits.slice(1).map(p => Math.hypot(p.x - recruits[0].x, p.y - recruits[0].y))) > 12);

  const point = { x: barracks.x - 190, y: barracks.y + 135 };
  setRallyPoint(barracks, point.x, point.y);
  queueUnit(w, barracks, 'starwars_sentinel', 1, { free: true, trainTime: 0.01 });
  step(w, 1 / 30);
  const newcomer = w.units.find(u => u.unitType === 'starwars_sentinel' && !last.has(u.id));
  assert.ok(Math.hypot(newcomer.orderX - point.x, newcomer.orderY - point.y) < 2);
});

test('Star Wars guard ranks clear the settlement frontage and mineral deposits', () => {
  const w = settlement(), own = w.buildings.filter(b => b.side === 0);
  const tc = own[0], front = Math.max(...own.map(b => b.x + structureObstacleFrame(b).radius));
  w.resources.push({ x: front + 90, y: tc.y, radius: 60, amount: 100, alive: true });
  const guards = Array.from({ length: 16 }, (_, i) => spawnUnit(w, 0,
    i % 2 ? 'starwars_blade_guard' : 'starwars_sentinel', tc.x - 200, tc.y + i * 2));
  new Commander(w, 0, 'low').arrangeHomeGuard(guards);
  for (const u of guards) {
    assert.ok(u.orderX > front && u.orderX < front + 240);
    assert.ok(!pointBlocksGround(w, u.orderX, u.orderY, u.radius + 2));
  }
  assert.equal(new Set(guards.map(u => u.orderX + ',' + u.orderY)).size, guards.length);
});

test('all eight field attachments can be built around a Star Wars mill on open ground', () => {
  const w = settlement(), mill = w.buildings.find(b => b.type === 'mill');
  w.buildings = [mill];
  w.resources = [];
  for (const slot of getMillFieldSlots(mill)) assert.ok(validatePlacement(w, 0, 'farm', slot.x, slot.y).ok);
});

test('a resumed campaign recovers a soldier standing inside the enlarged town hall footprint', () => {
  const w = settlement(), tc = w.buildings[0];
  delete tc.nation;
  const soldier = spawnUnit(w, 0, 'starwars_sentinel', tc.x + 145, tc.y);
  const restored = restoreGameSnapshot(createGameSnapshot(w, new Commander(w, 1)));
  const world = restored.world;
  world.state = 'running';
  step(world, 1 / 30);
  const guard = world.units.find(u => u.id === soldier.id);
  assert.equal(world.buildings[0].nation, 'starwars');
  assert.ok(Math.hypot(guard.x - tc.x, guard.y - tc.y) > structureObstacleFrame(world.buildings[0]).radius + guard.radius);
});

for (const [resource, destination] of [
  ['food', 'mill'], ['stone', 'mine'], ['gold', 'mine'], ['wood', 'town_center'],
]) {
  test(`frontier builder collects ${resource} and walks a full load back to the ${destination}`, () => {
    const w = settlement();
    const side = w.sides[0];
    const make = (type, x, y, complete = true) => createBuilding(0, type, x, y, complete, { nation: 'starwars' });
    const house = make('house', 2000, 1700, false);
    house.progress = 0.999;
    const hall = make('town_center', 2640, 1700);
    const mineral = make('mine', 2180, 1890);
    const camp = make('lumber_camp', 2100, 1530);
    const mill = make('mill', 2320, 1520);
    w.buildings = [house, hall, mineral, camp, mill, ...w.buildings.filter(b => b.side === 1)];
    side.townCenterId = hall.id;
    const source = { id: 995010, entityKind: 'resource', type: resource, resourceType: resource,
      x: 2320, y: 1700, radius: 18, alive: true, amount: 23 };
    w.resources = [source];
    const worker = spawnUnit(w, 0, resource === 'wood' ? 'starwars_robed_villager' : 'starwars_mechanic',
      2096, 1700);
    assignBuilders(w, [worker], house);
    const before = side.resources[resource];
    step(w, 1 / 30);
    assert.ok(house.complete);
    assert.equal(worker.job.targetId, source.id);
    assert.ok(worker.job.autoGather);
    let carried = false;
    for (let tick = 0; tick < 1200 && side.resources[resource] === before; tick++) {
      step(w, 1 / 30);
      if (worker.job.phase !== 'deliver') continue;
      assert.equal(side.resources[resource], before);
      assert.equal(w.buildings.find(b => b.id === worker.job.dropoffId).type, destination);
      if (worker.moving) {
        const frame = getStarWarsFrame(worker, w.time);
        assert.ok(frame >= FRONTIER_POSE[resource] && frame < FRONTIER_POSE[resource] + 8);
        carried = true;
      }
    }
    assert.ok(carried);
    assert.ok(Math.abs(side.resources[resource] - before - 10) < 0.001);
    assert.equal(worker.job.targetId, source.id);
    assert.equal(worker.job.phase, undefined);
  });
}

test('AI protects partially gathered cargo and the hand-in never plays a hammer strike', () => {
  const w = settlement();
  const hall = w.buildings[0];
  const worker = spawnUnit(w, 0, 'starwars_mechanic', hall.x + 200, hall.y);
  const tree = w.resources.find(r => r.resourceType === 'wood');
  worker.job = { kind: 'gather', targetId: tree.id, carriedAmount: 4, autoGather: true, resourceType: 'wood' };
  w.sides[0].resources.food = 0;
  new Commander(w, 0, 'low').manageEconomy();
  assert.equal(worker.job.carriedAmount, 4);
  assert.equal(worker.job.targetId, tree.id);
  worker.state = 'work';
  worker.job.phase = 'deliver';
  assert.equal(getStarWarsFrame(worker, 10), FRONTIER_POSE.wood + 2);
  worker.job = { kind: 'workplace' };
  assert.equal(getStarWarsFrame(worker, 10), 0);
});

test('both frontier workers use separate motion cycles for every job and only carry a real load', () => {
  for (const unitType of ['starwars_mechanic', 'starwars_robed_villager']) {
    const u = { unitType, type: 'villager', state: 'work' };
    for (const action of ['build', 'farm', 'forage', 'chop', 'mine']) {
      const frames = new Set();
      for (let tick = 0; tick < 90; tick++) {
        frames.add(getStarWarsFrame({ ...u, animT: tick / 30, workAction: action }, tick / 30));
      }
      assert.deepEqual([...frames], Array.from({ length: 8 }, (_, i) => FRONTIER_POSE[action] + i));
    }
    assert.equal(getStarWarsFrame({ ...u, job: { kind: 'repair' }, animT: 0 }, 1), FRONTIER_POSE.build);
    assert.equal(getStarWarsFrame({ ...u, workAction: 'mine', job: { phase: 'deliver' } }, 1), 0);
    assert.equal(getStarWarsFrame({ ...u, workAction: 'chop', job: { kind: 'workplace' } }, 1), 0);
    for (const resourceType of ['wood', 'gold', 'food', 'stone']) {
      const job = { kind: 'gather', phase: 'deliver', resourceType, carriedAmount: 10 };
      const moving = { ...u, job, moving: true };
      const frames = new Set();
      for (let gaitDistance = 0; gaitDistance < 34; gaitDistance++) {
        frames.add(getStarWarsFrame({ ...moving, gaitDistance }, 1));
      }
      assert.deepEqual([...frames], Array.from({ length: 8 }, (_, i) => FRONTIER_POSE[resourceType] + i));
      assert.equal(getStarWarsFrame({ ...u, job }, 1), FRONTIER_POSE[resourceType] + 2);
    }
  }
});
