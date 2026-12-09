import test from 'node:test';
import assert from 'node:assert/strict';
import { createBuilding } from '../js/economy.js';
import { getCurtainParapetRuns, getFortificationRenderProfile } from '../js/gfx/buildings.js';

const wall = (x, y, orientation = 0) => createBuilding(0, 'wall', x, y, true, { orientation });
const worldWith = (...buildings) => ({ buildings, sides: [{ nation: 'england' }], navigationVersion: 0 });

function runs(building, world, side) {
  const { topology } = getFortificationRenderProfile(building, world);
  return getCurtainParapetRuns(side, building.w / 2, building.h / 2, topology)
    .map(run => run.map(n => Math.round(n * 1e5) / 1e5));
}

test('each arm of a T removes only the kerb across the adjoining walk', () => {
  const west = wall(500, 500), east = wall(588, 500), south = wall(544, 544, Math.PI / 2);
  const world = worldWith(west, east, south);
  assert.deepEqual(runs(west, world, 1), [[-44, 20]]);
  assert.deepEqual(runs(west, world, -1), [[-44, 44]]);
  assert.deepEqual(runs(east, world, 1), [[-20, 44]]);
  assert.deepEqual(runs(east, world, -1), [[-44, 44]]);
  assert.deepEqual(runs(south, world, -1), [[-20, 44]]);
  assert.deepEqual(runs(south, world, 1), [[-20, 44]]);
});

test('the parapet opens at the completed stair landing and closes if the stair falls', () => {
  const host = wall(500, 500);
  const stair = createBuilding(0, 'wall_stairs', 504, 466, false,
    { wallId: host.id, stairSide: -1, stairAlong: 4 });
  const world = worldWith(host, stair);
  assert.deepEqual(runs(host, world, -1), [[-44, 44]]);
  stair.complete = true;
  world.navigationVersion++;
  assert.deepEqual(runs(host, world, -1), [[-44, -14], [22, 44]]);
  assert.deepEqual(runs(host, world, 1), [[-44, 44]]);
  stair.alive = false;
  world.navigationVersion++;
  assert.deepEqual(runs(host, world, -1), [[-44, 44]]);
});
