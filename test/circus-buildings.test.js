import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { BUILDING_TYPES, canNationBuildBuilding } from '../js/config.js';
import { createBuilding } from '../js/economy.js';
import { createWorld, damage } from '../js/sim.js';
import { getBuildingPresentation, getBuildingProductionArtSpec, getProductionBuildingVisibleSize,
  getBuildingPavingStyle, facadeFacing } from '../js/gfx/buildings.js';
import { CIRCUS_BUILDINGS, circusLift, circusFirePoint } from '../js/gfx/circus-buildings.js';

const nation = 'nightmare_circus';

test('every independent Circus building has its own transparent cutout and measured ground line', async () => {
  const standalone = Object.keys(BUILDING_TYPES).filter(type => {
    const def = BUILDING_TYPES[type];
    return canNationBuildBuilding(nation, type) && !def.fortification && !def.wallAttachment
      && !def.rail && type !== 'farm';
  });
  assert.deepEqual(Object.keys(CIRCUS_BUILDINGS).sort(), standalone.sort());
  const keys = new Set();
  for (const type of standalone) {
    const profile = CIRCUS_BUILDINGS[type];
    const { key } = getBuildingProductionArtSpec(nation, type, 2);
    assert.ok(key.startsWith('circus') && !keys.has(key), type);
    keys.add(key);
    const name = type.replaceAll('_', '-');
    const data = await readFile(new URL(`../assets/buildings/circus-${name}.webp`, import.meta.url));
    assert.equal(data.toString('ascii', 12, 16), 'VP8X');
    assert.ok(data[20] & 0x10, type + ' needs alpha');
    const width = data.readUIntLE(24, 3) + 1, height = data.readUIntLE(27, 3) + 1;
    assert.deepEqual([width, height], [profile.pixelsW, profile.pixelsH], type);
    const visible = getProductionBuildingVisibleSize(type, nation, width, height);
    assert.ok(Math.abs(visible.height - profile.height) < 1e-6, type);
    assert.ok(Math.abs(visible.width - profile.width) < 1e-6, type);
    const presentation = getBuildingPresentation(type, undefined, nation);
    assert.equal(presentation.pavingCenterY, 0);
    assert.ok(presentation.apronRx * 2 >= visible.width && presentation.apronRy * 2 >= profile.depth);
    assert.equal(presentation.footprintWidth, getBuildingPresentation(type).displayArtWidth);
    if (!BUILDING_TYPES[type].peacefulCivic) assert.ok(profile.sockets.length >= 3, type);
  }
  assert.equal(getBuildingPavingStyle(nation), 'circus');
});

test('the Big Top dominates the village, with a taller narrow watchtower and monumental castle', () => {
  const { house, town_center: tent, tower, castle } = CIRCUS_BUILDINGS;
  assert.ok(house.width <= tent.width * 0.55 && house.height <= tent.height * 0.55);
  assert.ok(tower.width < house.width && tower.height > tent.height * 1.2);
  assert.ok(castle.height > tower.height && castle.width > tent.width * 1.5);
  for (const [type, building] of Object.entries(CIRCUS_BUILDINGS)) {
    if (!['tower', 'town_center', 'castle'].includes(type)) {
      assert.ok(building.width < tent.width && building.height < tent.height, type);
    }
  }
});

test('the lift and fire stay on built sections through construction, camera turns and collapse', () => {
  assert.equal(circusLift(0).shell, 0);
  assert.equal(circusLift(1).shell, 1);
  assert.equal(circusLift(1).rigging, 0);
  assert.equal(facadeFacing(0, 0), -facadeFacing(0, Math.PI));
  for (const profile of Object.values(CIRCUS_BUILDINGS)) {
    let prev = 0;
    for (let n = 0; n <= 100; n++) {
      const p = n / 100;
      const { scaffold, shell } = circusLift(p);
      assert.ok(prev <= shell && shell <= scaffold);
      prev = shell;
      for (const socket of profile.sockets) {
        const site = circusFirePoint(profile, socket, 0, p);
        assert.ok(site.y >= profile.depth / 2 - shell * profile.height);
        assert.ok(site.y <= profile.depth / 2 && Math.abs(site.x) < profile.width / 2);
        const falling = circusFirePoint(profile, socket, p, 1);
        assert.ok(Number.isFinite(falling.x) && falling.y <= profile.depth / 2);
        if (p === 1) assert.ok(falling.y >= 0);
      }
    }
  }
});

test('damage lights Circus structures and an unfinished collapse remembers its last lift', () => {
  const world = createWorld({ playerNation: 'england', enemyNation: nation });
  for (const type of ['tower', 'house', 'castle']) {
    const building = createBuilding(1, type, 800, 800, true, { nation });
    world.buildings.push(building);
    damage(world, building, building.maxHp * 0.4, null);
    assert.ok(building.ignited);
  }
  const site = createBuilding(1, 'tower', 1200, 1100, false, { nation });
  site.progress = 0.41;
  world.buildings.push(site);
  damage(world, site, site.hp, null);
  assert.equal(world.destructions.at(-1).builtFraction, 0.41);
});
