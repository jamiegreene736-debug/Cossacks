import test from 'node:test';
import assert from 'node:assert/strict';
import { createBuilding, getMillFieldSlots } from '../js/economy.js';
import { getHogwartsBuildingFacing, getHogwartsBuildingGroundProfile } from '../js/gfx/buildings.js';
import { getHogwartsPavingSite } from '../js/gfx/hogwarts-paving.js';
import { millTrackPoints } from '../js/gfx/mill-tracks.js';

test('all eight field cart tracks meet the painted mill door and worked soil in every view', () => {
  const mill = createBuilding(0, 'mill', 1200, 1200, true);
  mill.nation = 'hogwarts';
  const fields = getMillFieldSlots(mill).map(slot => {
    const field = createBuilding(0, 'farm', slot.x, slot.y, true);
    return Object.assign(field, slot, { rotation: slot.fieldSlot * Math.PI / 4 });
  });
  const world = { buildings: [mill, ...fields], sides: [{ nation: 'hogwarts' }] };
  for (let quarter = 0; quarter < 4; quarter++) {
    const angle = quarter * Math.PI / 2;
    const facing = getHogwartsBuildingFacing('mill', mill.rotation, angle);
    const site = getHogwartsPavingSite(mill, getHogwartsBuildingGroundProfile(mill), angle, facing);
    for (const field of fields) {
      const path = millTrackPoints(mill, field, world, angle);
      assert.deepEqual(path[0], site.door, 'track starts at the active doorway');
      assert.deepEqual(path[1], site.mouth);
      const end = path.at(-1), dx = end.x - field.x, dy = end.y - field.y;
      const cos = Math.cos(field.rotation), sin = Math.sin(field.rotation);
      const u = Math.abs(dx * cos + dy * sin) / (field.w * 0.46);
      const v = Math.abs(-dx * sin + dy * cos) / (field.h * 0.445);
      assert.ok(Math.abs(Math.max(u, v) - 1) < 1e-8, 'track reaches a rotated soil edge');
      assert.ok(Math.min(u, v) < 1e-8, 'track meets the opening in the crop rows');
      assert.ok(dx * (mill.x - field.x) + dy * (mill.y - field.y) > 0);
    }
  }
});

test('cart traffic goes around an intervening building and can use the cleared ground after demolition', () => {
  const mill = createBuilding(0, 'mill', 1000, 1000, true);
  const field = createBuilding(0, 'farm', 1190, 1000, true);
  const house = createBuilding(0, 'house', 1100, 1000, true);
  const world = { buildings: [mill, field, house], sides: [{ nation: 'england' }] };
  const path = millTrackPoints(mill, field, world, 0);
  assert.ok(path.length > 2);
  for (let i = 1; i < path.length; i++) {
    for (let fraction = 0; fraction <= 1; fraction += 0.125) {
      const x = path[i - 1].x + fraction * (path[i].x - path[i - 1].x);
      const y = path[i - 1].y + fraction * (path[i].y - path[i - 1].y);
      assert.ok(((x - house.x) / (house.w * 0.49)) ** 2
        + ((y - house.y) / (house.h * 0.46)) ** 2 >= 1);
    }
  }
  house.alive = false;
  const cleared = millTrackPoints(mill, field, world, 0);
  assert.ok(cleared.some(p => Math.hypot(p.x - house.x, p.y - house.y) < house.h * 0.25));
});
