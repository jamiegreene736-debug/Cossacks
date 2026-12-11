import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILDING_TYPES } from '../js/config.js';
import { getBuildingProductionArtSpec } from '../js/gfx/buildings.js';
import { FRONTIER, frontierFireSites } from '../js/gfx/frontier.js';
import { drawVillageFire } from '../js/gfx/hogwarts-damage.js';

test('each damageable frontier cutout has its own ignition points', () => {
  const keys = new Set();
  for (const type of Object.keys(FRONTIER)) {
    const { key } = getBuildingProductionArtSpec('starwars', type);
    assert.ok(key.startsWith('starwars'), type);
    if (BUILDING_TYPES[type].peacefulCivic) continue;
    keys.add(key);
    assert.ok(frontierFireSites[key].length >= 5, key);
    assert.ok(frontierFireSites[key].every(([x, y]) => x > 0 && x < 1 && y > 0 && y < 1), key);
  }
  assert.deepEqual(keys, new Set(Object.keys(frontierFireSites)));
});

test('fire follows the solid courses on an unfinished tower and returns to its window when complete', () => {
  const fire = { tex: 'fire', frames: 32, cell: 80 };
  const smoke = { tex: 'smoke', shapes: 4, alphas: 10, cell: 192 };
  const facade = {
    left: 0, top: 0, w: 100, h: 100, sites: [[.7, .2]],
    courses: [[], [], [.4, .45, .52], [.2, .8]],
  };
  function flames(progress) {
    const points = [];
    const g = {
      globalAlpha: 1, fillRect() {},
      drawImage(tex, frame, sy, sw, sh, x, y, w, h) {
        if (tex === 'fire') points.push([Math.round(x + w / 2), Math.round(y + .8 * h)]);
      },
    };
    drawVillageFire(g, facade, { id: 2, progress }, 8, 1, fire, smoke);
    return points;
  }
  assert.deepEqual(flames(0), []);
  assert.deepEqual(flames(.50), [[52, 51]]);
  assert.deepEqual(flames(1), [[70, 20]]);
});
