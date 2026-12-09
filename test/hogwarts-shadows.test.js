import test from 'node:test';
import assert from 'node:assert/strict';
import { hogwartsLocalSun, registerHogwartsShadow, resetHogwartsShadows } from '../js/gfx/hogwarts-shadows.js';

test('terrain sunlight keeps its world bearing when the camera turns or the Gothic facade mirrors', () => {
  const world = hogwartsLocalSun(0, 1);
  for (const rotation of [0, Math.PI / 2, Math.PI, 3 * Math.PI / 2]) {
    for (const facing of [-1, 1]) {
      const local = hogwartsLocalSun(rotation, facing);
      const screenX = local.x * facing;
      const x = screenX * Math.cos(rotation) + local.y * Math.sin(rotation);
      const y = -screenX * Math.sin(rotation) + local.y * Math.cos(rotation);
      assert.ok(Math.abs(x - world.x) < 1e-9 && Math.abs(y - world.y) < 1e-9);
    }
  }
});

test('roof projection follows opaque source masonry, rejects baked shadow fringes and reuses repeated poses', () => {
  const previous = globalThis.document;
  const pixels = new Uint8ClampedArray(6 * 8 * 4);
  for (let x = 1; x <= 4; x++) {
    for (let y = x === 3 ? 0 : 3; y < 7; y++) pixels[(y * 6 + x) * 4 + 3] = 255;
  }
  for (let x = 0; x < 6; x++) pixels[(7 * 6 + x) * 4 + 3] = 75;
  globalThis.document = { createElement: () => ({ getContext: () => ({
    drawImage() {}, getImageData: () => ({ data: pixels }),
  }) }) };
  try {
    const image = {}, source = { x: 0, y: 0, width: 6, height: 8 };
    const bake = () => registerHogwartsShadow(image, source, -6, -9, 12, 16, 'tower');
    const profile = bake();
    assert.equal(profile, bake());
    assert.equal(profile.columns[0], null);
    assert.equal(profile.columns[5], null);
    assert.equal(profile.columns[3].roof, -9);
    assert.equal(profile.columns[2].roof, -3);
    assert.equal(profile.columns[2].foot, 5);
    resetHogwartsShadows();
    assert.notEqual(profile, bake());
  } finally {
    globalThis.document = previous;
  }
});
