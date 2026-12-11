import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, spawnUnit, step } from '../js/sim.js';
import { WORLD } from '../js/config.js';
import { Commander } from '../js/ai.js';
import { applyMoveOrder } from '../js/formations.js';
import { createGameSnapshot, restoreGameSnapshot } from '../js/savegame.js';
import { createBuilding, validatePlacement } from '../js/economy.js';
import { BANKS, BRIDGES, MID, NORTH, SOUTH, crossesWater, riverReserve } from '../js/river.js';
import { findUnitPath, pointBlocksGround, segmentBlocksGround } from '../js/navigation.js';

test('England can expand west and all five settlements and their deposits start on dry land', () => {
  const w = createWorld();
  const { x, y } = w.sides[0].startPosition;
  assert.ok(x > 1800 && y === WORLD.h / 2);
  assert.equal(validatePlacement(w, 0, 'house', x - 600, y).ok, true);
  assert.equal(w.sides.length, 5);
  for (const item of [...w.resources, ...w.buildings]) {
    assert.ok(!riverReserve(item.x, item.y, item.radius), item.type);
  }
  for (const b of BRIDGES) {
    assert.match(validatePlacement(w, 0, 'wall', b.x, b.y).message, /river/);
    assert.match(validatePlacement(w, 0, 'house', b.x, b.y + 200).message, /river/);
  }
});

test('each bank blocks both points and long segments, leaving three broad ground crossings', () => {
  const w = createWorld();
  for (const p of BANKS) {
    if (BRIDGES.some(b => Math.abs(p.y - b.y) <= b.halfWidth)) continue;
    assert.ok(pointBlocksGround(w, p.x, p.y, 0));
    assert.ok(crossesWater(p.left - 60, p.y, p.right + 60, p.y));
  }
  for (const b of BRIDGES) {
    for (const y of [b.y - 54, b.y, b.y + 54]) {
      assert.equal(segmentBlocksGround(w, b.x - 300, y, b.x + 300, y, 13), false);
    }
    assert.equal(segmentBlocksGround(w, b.x - 300, b.y - 250, b.x + 300, b.y + 250), true);
    assert.equal(pointBlocksGround(w, b.x, b.y + b.halfWidth - 3, 7), true);
  }
});

test('both ends remain reachable when all three bridge exits are blocked', () => {
  const w = createWorld();
  w.resources = [];
  for (const b of BRIDGES) {
    for (let i = -1; i <= 1; i++) {
      w.buildings.push(createBuilding(0, 'wall', b.x, b.y + i * 88, true, { orientation: Math.PI / 2 }));
    }
  }
  for (const dir of [-1, 1]) {
    let x = MID - 660, y = WORLD.h / 2 + dir * 450;
    const route = findUnitPath(w, x, y, MID + 660, y, 13);
    assert.ok(route.some(p => dir < 0 ? p.y < NORTH : p.y > SOUTH));
    let length = 0;
    for (const p of route) {
      assert.ok(!segmentBlocksGround(w, x, y, p.x, p.y, 13));
      length += Math.hypot(p.x - x, p.y - y);
      x = p.x; y = p.y;
    }
    assert.equal(x, MID + 660);
    assert.ok(length > 4000);
  }
});

test('large formations march together without clipping banks or parapets during separation', () => {
  for (const [count, y, type] of [[120, 3000, 'musk'], [48, 4070, 'cav'], [30, 1810, 'gun'], [20, 2570, 'villager']]) {
    const w = createWorld();
    w.resources = [];
    w.trains = [];
    w.buildings = w.buildings.filter(b => b.type === 'town_center');
    for (const b of w.buildings) b.queue = [];
    const units = Array.from({ length: count }, (_, i) =>
      spawnUnit(w, 0, type, MID - 400 - Math.floor(i / 12) * 32, y + (i % 12 - 5.5) * 28));
    applyMoveOrder(units, MID + 560, y, 'line');
    let peak = 0;
    for (let i = 0; i < 1400; i++) {
      step(w, 1 / 30);
      let onBridge = 0;
      for (const u of units) {
        assert.ok(!crossesWater(u.px, u.py, u.x, u.y, u.radius + 2));
        if (BRIDGES.some(b => Math.abs(b.x - u.x) < 164 && Math.abs(b.y - u.y) <= b.halfWidth)) onBridge++;
      }
      peak = Math.max(peak, onBridge);
    }
    assert.ok(peak >= count * .75, type);
    assert.ok(units.every(u => u.x > MID + 300), type);
  }
});

test('save and restore preserve river rules without flooding old campaigns', () => {
  const world = createWorld();
  const snapshot = createGameSnapshot(world, new Commander(world, 1), {});
  const wet = BANKS[70];
  assert.equal(pointBlocksGround(restoreGameSnapshot(snapshot).world, wet.x, wet.y), true);
  delete snapshot.world.river;
  assert.equal(pointBlocksGround(restoreGameSnapshot(snapshot).world, wet.x, wet.y), false);
});
