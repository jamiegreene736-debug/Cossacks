import test from 'node:test';
import assert from 'node:assert/strict';
import { getBuildingProductionArtSpec } from '../js/gfx/buildings.js';
import { constructionHeight } from '../js/gfx/hogwarts-village.js';
import { fallingBay, fireSites, drawVillageFire } from '../js/gfx/hogwarts-damage.js';

test('every damageable wizard facade has its own ignition sequence, excluding protected gardens', () => {
  const types = ['town_center', 'house', 'mill', 'lumber_camp', 'mine', 'barracks',
    'stable', 'foundry', 'tower', 'castle', 'school', 'pool', 'beach', 'printer_shop'];
  const keys = types.map(type => getBuildingProductionArtSpec('hogwarts', type).key);
  for (const i of [1, 2]) keys.push(getBuildingProductionArtSpec('hogwarts', 'house', i).key);
  assert.deepEqual(new Set(keys), new Set(Object.keys(fireSites)));
  for (const key of keys) {
    assert.ok(fireSites[key].length >= 5);
    assert.ok(fireSites[key].every(([u, v]) => u > 0 && u < 1 && v > 0 && v < 1));
  }
  const parks = Array.from({ length: 5 }, (_, i) => getBuildingProductionArtSpec('hogwarts', 'park', i).key);
  assert.equal(new Set(parks).size, 5);
  assert.ok(parks.every(k => k.startsWith('hogwartsPark') && !fireSites[k]));
});

test('the real silhouette rises throughout construction, reaching its full height before handoff', () => {
  assert.equal(constructionHeight(0), 0);
  assert.ok(constructionHeight(.25) > .2);
  assert.ok(Math.abs(constructionHeight(.5) - .5) < .02);
  assert.ok(constructionHeight(.84) > .8);
  assert.equal(constructionHeight(1), 1);
});

const facade = { artKey: 'hogwartsHouse', w: 100, h: 120, left: -50, top: -105 };

test('roof and wall sections fall independently, landing on the same footprint', () => {
  for (let i = 0; i < 5; i++) {
    assert.notEqual(fallingBay(facade, i, true, .48).dy, fallingBay(facade, i, false, .48).dy);
    for (const roof of [true, false]) {
      const start = fallingBay(facade, i, roof, 0);
      const end = fallingBay(facade, i, roof, 1);
      assert.equal(start.dy, 0);
      assert.equal(start.alpha, 1);
      assert.ok(Math.abs(end.y + end.dy - (facade.top + facade.h)) < 1e-6);
      assert.equal(end.alpha, 0);
    }
  }
});

test('fire spreads from persistent anchors, animates while burning and dies with the ruin', () => {
  const fire = { tex: 'fire', frames: 32, cell: 80 };
  const smoke = { tex: 'smoke', shapes: 4, alphas: 10, cell: 192 };
  function render(time, intensity, age) {
    const flames = [];
    const ctx = { globalAlpha: .8, fillRect() {}, drawImage(tex, frame, sy, sw, sh, x, y, w, h) {
      if (tex === 'fire') flames.push({ frame, x: x + w / 2, y: y + h * .8, alpha: this.globalAlpha });
    } };
    drawVillageFire(ctx, facade, { id: 1, age, duration: age == null ? 0 : 1.45 }, time, intensity, fire, smoke);
    assert.equal(ctx.globalAlpha, .8);
    return flames;
  }
  const early = render(1, .34), severe = render(1, 1);
  assert.ok(severe.length > early.length);
  assert.equal(severe.length, fireSites.hogwartsHouse.length);
  assert.ok(Math.abs(early[0].x - severe[0].x) < 1e-6 && Math.abs(early[0].y - severe[0].y) < 1e-6);
  assert.notEqual(render(1.2, 1)[0].frame, severe[0].frame);
  assert.ok(render(1, 1, 1.45).every(f => f.alpha === 0));
});
