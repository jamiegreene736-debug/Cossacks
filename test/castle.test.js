import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';

import { Commander } from '../js/ai.js';
import { createGameSnapshot, restoreGameSnapshot } from '../js/savegame.js';
import { visibleTowerAttackRange } from '../js/gfx/composite.js';
import { BUILDING_TYPES } from '../js/config.js';
import { createBuilding, queueUnit, stepEconomy, validatePlacement } from '../js/economy.js';
import {
  englishCastleMuzzle, getBuildingPresentation,
  getProductionBuildingVisibleSize,
  getBuildingProductionArtSpec,
} from '../js/gfx/buildings.js';
import { getSettlementPathNodes } from '../js/gfx/settlement-paths.js';
import { createWorld, spawnUnit, step } from '../js/sim.js';
import { OPENING_PEACE_SECONDS } from '../js/truce.js';

const MILITARY_ROSTER = ['musk', 'pike', 'cav', 'gun'];

function makeWorld() {
  const world = createWorld({ playerNation: 'england', enemyNation: 'ottoman' });
  world.time = OPENING_PEACE_SECONDS;
  return world;
}

test('the Grand Artillery Castle is an expensive late-game fortress', () => {
  const castle = BUILDING_TYPES.castle;
  const tower = BUILDING_TYPES.tower;

  assert.deepEqual(castle.trains, MILITARY_ROSTER);
  assert.ok(castle.cost.wood >= tower.cost.wood * 6);
  assert.ok(castle.cost.stone >= tower.cost.stone * 7);
  assert.ok(castle.cost.gold >= 600);
  assert.ok(castle.buildTime >= 50);
  assert.ok(castle.hp > BUILDING_TYPES.town_center.hp * 2.5);
  assert.ok(castle.radius > tower.radius * 4);
  assert.ok(castle.range > tower.range * 1.7);
  assert.equal(castle.attackKind, 'cannon');
  assert.equal(castle.volley, 3);
});

test('castle presentation is the largest piece in the settlement hierarchy', () => {
  const castle = getBuildingPresentation('castle');
  const townCenter = getBuildingPresentation('town_center');

  assert.ok(castle.displayArtWidth > townCenter.displayArtWidth * 1.5);
  assert.ok(castle.apronRx >= BUILDING_TYPES.castle.radius);
  assert.ok(castle.apronRy >= BUILDING_TYPES.castle.h * 0.5);
});

test('the English fortress painting reads taller and wider than the town hall at gameplay scale', async () => {
  const dir = new URL('../assets/buildings/', import.meta.url);
  const png = await readFile(new URL('english-town-center.png', dir));
  const webp = await readFile(new URL('english-grand-artillery-castle.webp', dir));
  assert.equal(webp.toString('ascii', 12, 16), 'VP8X');
  const hall = getProductionBuildingVisibleSize('town_center', 'england', png.readUInt32BE(16), png.readUInt32BE(20));
  const fort = getProductionBuildingVisibleSize('castle', 'england',
    1 + webp.readUIntLE(24, 3), 1 + webp.readUIntLE(27, 3));
  assert.ok(fort.height >= hall.height * 1.25);
  assert.ok(fort.width >= hall.width * 1.5);
});

test('both nations use substantial production castle artwork', async () => {
  const assets = [
    ['england', 'english-grand-artillery-castle.webp'],
    ['ottoman', 'ottoman-grand-artillery-castle.webp'],
  ];

  for (const [nation, filename] of assets) {
    const art = getBuildingProductionArtSpec(nation, 'castle');
    assert.ok(art?.key, `${nation} should select production castle art`);
    const source = new URL(`../assets/buildings/${filename}`, import.meta.url);
    assert.ok((await stat(source)).size > 350_000,
      `${filename} should retain high-resolution architectural detail`);
  }
});

test('a completed castle can queue infantry, cavalry, and artillery', () => {
  const world = makeWorld();
  const castle = createBuilding(0, 'castle', 1150, 1500, true);
  world.buildings.push(castle);
  world.sides[0].popCap = world.sides[0].maxPopulation;

  for (const type of MILITARY_ROSTER) {
    const result = queueUnit(world, castle, type, 1, { free: true });
    assert.equal(result.ok, true, `${type} should be trainable at the castle`);
  }
  assert.deepEqual(castle.queue.map(item => item.type), MILITARY_ROSTER);
});

test('castle cannon volleys reach beyond watch towers and deal damage on impact', () => {
  const world = makeWorld();
  const castle = createBuilding(0, 'castle', 1400, 1500, true);
  const target = spawnUnit(world, 1, 'gun', castle.x + 440, castle.y);
  castle.reload = 0;
  target.acquire = 0;
  target.speed = 0;
  target.reload = 999;
  world.buildings.push(castle);
  const startingHp = target.hp;

  step(world, 1 / 30);

  assert.equal(world.projectiles.filter(p => p.attackerId === castle.id).length, 1);
  for (let tick = 0; tick < 13; tick++) step(world, 1 / 30);
  const volley = world.projectiles.filter(projectile => projectile.kind === 'castle');
  assert.deepEqual(volley.map(p => p.englishPort), [0, 1, 2]);
  assert.ok(volley[0].t > volley[1].t && volley[1].t > volley[2].t);
  assert.equal(volley.length, BUILDING_TYPES.castle.volley);
  assert.equal(target.hp, startingHp, 'castle shells should not apply hitscan damage');
  assert.ok(440 > BUILDING_TYPES.tower.range);
  assert.ok(440 < BUILDING_TYPES.castle.range);
  for (let tick = 0; tick < 75; tick++) step(world, 1 / 30);
  assert.ok(target.hp < startingHp, 'at least one round should damage the target after impact');
  assert.ok(world.pendingDecals.some(decal => decal.kind === 'crater'));
});

test('English castle paving contains both outer bastions at every camera bearing', () => {
  const castle = createBuilding(0, 'castle', 1200, 1400, true, { nation: 'england' });
  const art = getProductionBuildingVisibleSize('castle', 'england', 1327, 1185);
  for (const angle of [0, Math.PI / 2, Math.PI, 3 * Math.PI / 2]) {
    const [court] = getSettlementPathNodes([castle], [], angle);
    assert.equal(court.x, castle.x);
    assert.equal(court.y, castle.y);
    assert.ok(Math.abs(court.pavingAngle + angle) < 1e-8);
    // At the most distant front corner even the inside brick course is visible.
    assert.ok(Math.hypot(art.width * 0.5 / court.rx, art.height * 0.13 / court.ry) < 0.91);
  }
});

test('castle placement leaves room for the outer trees of a gatherable grove', () => {
  const world = makeWorld();
  world.buildings = [createBuilding(0, 'town_center', 1000, 1400, true, { nation: 'england' })];
  const tree = world.resources.find(node => node.visualVariant === 'birch_grove');
  world.resources = [tree];
  Object.assign(tree, { x: 2000, y: 1400, radius: 80 });
  assert.equal(validatePlacement(world, 0, 'castle', 1650, 1400).ok, false);
  tree.x += 200;
  assert.equal(validatePlacement(world, 0, 'castle', 1650, 1400).ok, true);
});

test('British castle coverage and fire agree at the boundary, respecting peace and allies', () => {
  const world = makeWorld();
  const castle = createBuilding(0, 'castle', 1600, 1500, false, { nation: 'england' });
  const range = BUILDING_TYPES.castle.range;
  world.buildings.push(castle);
  const ally = spawnUnit(world, 0, 'musk', castle.x + 280, castle.y);
  const enemy = spawnUnit(world, 1, 'musk', castle.x, castle.y - range);
  castle.selected = true;
  assert.equal(visibleTowerAttackRange(castle), 0);
  stepEconomy(world, 1 / 30);
  castle.complete = true;
  assert.equal(visibleTowerAttackRange(castle), range);
  castle.selected = false;
  assert.equal(visibleTowerAttackRange(castle), 0);
  world.time = OPENING_PEACE_SECONDS - 1;
  stepEconomy(world, 1 / 30);
  world.time = OPENING_PEACE_SECONDS;
  enemy.y -= 1;
  stepEconomy(world, 1 / 30);
  assert.equal(world.projectiles.length, 0);
  enemy.y += 1;
  stepEconomy(world, 1 / 30);
  assert.equal(world.projectiles.length, 1);
  assert.equal(world.projectiles[0].target, enemy);
  enemy.y -= 1;
  for (let i = 0; i < 20; i++) stepEconomy(world, 1 / 30);
  assert.equal(world.projectiles.length, 1, 'cancel the remaining shots when no enemy is in range');
  assert.equal(castle.nextCastleShot, 0);
  assert.equal(ally.hp, ally.maxHp);
});

test('castle volleys resume after a save and respect reload and destruction', () => {
  const world = makeWorld();
  const castle = createBuilding(0, 'castle', 1500, 1400, true, { nation: 'england' });
  world.buildings.push(castle);
  spawnUnit(world, 1, 'musk', 1900, 1400);
  stepEconomy(world, 1 / 30);
  const saved = createGameSnapshot(world, new Commander(world, 1), {});
  const restored = restoreGameSnapshot(saved).world;
  const fort = restored.buildings.find(b => b.id === castle.id);
  const run = n => { for (let i = 0; i < n; i++) stepEconomy(restored, 1 / 30); };
  run(250);
  assert.deepEqual(restored.projectiles.map(p => p.englishPort), [0, 1, 2]);
  run(7);
  assert.equal(restored.projectiles.length, 4);
  fort.alive = false;
  run(15);
  assert.equal(restored.projectiles.length, 4);
});

test('British castle projectiles start at distinct painted guns on the target flank in every view', () => {
  for (const rotation of [0, Math.PI / 2, Math.PI, 3 * Math.PI / 2]) {
    const c = Math.cos(rotation), s = Math.sin(rotation);
    for (const side of [-1, 1]) {
      const shot = { sx: 1000, sy: 900, tx: 1000 + side * 420 * c, ty: 900 - side * 420 * s };
      const points = [0, 1, 2].map(englishPort => {
        const port = englishCastleMuzzle({ ...shot, englishPort }, rotation);
        const dx = port.x - shot.sx, dy = port.y - shot.sy;
        return { x: dx * c - dy * s, y: dx * s + dy * c };
      });
      assert.ok(points.every(p => p.x * side > 0 && Math.abs(p.x) < 230));
      assert.ok(points[1].y < -220 && points[0].y > -70 && points[2].y > -70);
      assert.ok(Math.abs(points[0].x - points[2].x) > 40);
    }
  }
});
