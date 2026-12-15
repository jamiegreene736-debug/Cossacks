import test from 'node:test';
import assert from 'node:assert/strict';
import { Commander } from '../js/ai.js';
import { WORLD, UNIT_MAP_MARGIN, SIM_STEP } from '../js/config.js';
import { createBuilding } from '../js/economy.js';
import { applyMoveOrder } from '../js/formations.js';
import { segmentBlocksGround } from '../js/navigation.js';
import { segmentIntersectsStructure } from '../js/obstacles.js';
import { createGameSnapshot, restoreGameSnapshot } from '../js/savegame.js';
import { createWorld, spawnUnit, step } from '../js/sim.js';
import { OPENING_PEACE_SECONDS } from '../js/truce.js';

test('large edge formations keep distinct, reachable destinations', () => {
  const troops = Array.from({ length: 1200 }, (_, id) => ({
    id, type: id % 2 ? 'musk' : 'gun', x: 2600, y: 1950, side: 0,
  }));
  for (const formation of ['line', 'column', 'square']) {
    for (const [x, y] of [[10, 20], [9500, 5900], [4000, 5995]]) {
      applyMoveOrder(troops, x, y, formation);
      const positions = new Set();
      for (const { orderX, orderY } of troops) {
        assert.ok(orderX >= UNIT_MAP_MARGIN - 1e-8 && orderX <= WORLD.w - UNIT_MAP_MARGIN + 1e-8);
        assert.ok(orderY >= UNIT_MAP_MARGIN - 1e-8 && orderY <= WORLD.h - UNIT_MAP_MARGIN + 1e-8);
        positions.add([Math.round(orderX), Math.round(orderY)].join(','));
      }
      assert.equal(positions.size, troops.length);
    }
  }
});

test('loading an old march repairs off-map goals and keeps valid routes', () => {
  const world = createWorld();
  const units = [0, 1].map(i => spawnUnit(world, 0, 'musk', 2600, 2900 + i * 24));
  applyMoveOrder(units, 3000, 3000, 'line');
  units[0].orderY = -120;
  for (const u of units) u.navigationPath = [{ x: u.orderX, y: u.orderY }];
  const loaded = restoreGameSnapshot(createGameSnapshot(world, new Commander(world, 1), {})).world;
  const [fixed, kept] = units.map(u => loaded.units.find(other => other.id === u.id));
  assert.equal(fixed.orderY, UNIT_MAP_MARGIN);
  assert.equal(fixed.orderX, units[0].orderX);
  assert.equal(fixed.navigationPath, null);
  assert.deepEqual(kept.navigationPath, units[1].navigationPath);
});

test('long routes agree with exact footprint tests in both directions', () => {
  const world = createWorld({ river: false });
  world.resources = [];
  world.buildings = [
    createBuilding(0, 'house', 3072, 1536, true, { rotation: Math.PI / 4 }),
    createBuilding(1, 'wall', 6144, 4096, true, { orientation: Math.PI / 6 }),
  ];
  for (const [x, y, endX, endY] of [
    [0, 0, 9000, 4500], [130, 200, 8700, 5500], [256, 4096, 9472, 4096],
    [3072, 0, 3072, 5800], [512, 4096, 4096, 512], [0, 0, 5632, 5632],
    [30, 1200, 9500, 1200], [4096, 4096, 4096, 4096],
  ]) {
    for (const radius of [0, 7, 24, 25]) {
      const hit = world.buildings.some(b => segmentIntersectsStructure(b, x, y, endX, endY, radius));
      assert.equal(segmentBlocksGround(world, x, y, endX, endY, radius), hit);
      assert.equal(segmentBlocksGround(world, endX, endY, x, y, radius), hit);
    }
  }
  world.resources.push({ x: 4733, y: 1400, radius: 14, alive: true, amount: 10 });
  assert.equal(segmentBlocksGround(world, 100, 1420, 9300, 1420, 7), true);
  assert.equal(segmentBlocksGround(world, 100, 1422, 9300, 1422, 7), false);
});

test('friendly cells can be skipped without hiding enemies or changing tower ties', () => {
  const world = createWorld();
  world.time = OPENING_PEACE_SECONDS;
  const tower = createBuilding(0, 'tower', 3200, 2100, true);
  world.buildings = [tower];
  world.resources = [];
  tower.reload = 0;
  const right = spawnUnit(world, 1, 'musk', 3400, 2100);
  const left = spawnUnit(world, 1, 'musk', 3000, 2100);
  const friendly = spawnUnit(world, 0, 'musk', 3420, 2100);
  friendly.acquireT = 0;
  step(world, SIM_STEP);
  assert.equal(friendly.target, right);
  assert.equal(world.projectiles.find(p => p.kind === 'tower').target, left);
  right.alive = false;
  step(world, SIM_STEP);
  const found = [];
  world.tgtGrid.forEach(3420, 2100, 1, i => found.push(i), 0);
  assert.deepEqual(found, []);
});
