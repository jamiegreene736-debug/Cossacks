import test from 'node:test';
import assert from 'node:assert/strict';
import { open, readFile, stat } from 'node:fs/promises';

import {
  getArchitectureProductionArtSpec,
  getBuildingProductionArtSpec, getProductionBuildingVisibleSize,
} from '../js/gfx/buildings.js';

import { createBuilding, findEntityAt } from '../js/economy.js';
import { structureObstacleFrame } from '../js/obstacles.js';
import { getSettlementPathNodes } from '../js/gfx/settlement-paths.js';

const OTTOMAN_BUILDING_ART = Object.freeze({
  town_center: ['ottomanTownCenter', 'ottoman-town-center.webp'],
  house: ['ottomanHouse', 'ottoman-house.webp'],
  mill: ['ottomanMill', 'ottoman-mill.webp'],
  lumber_camp: ['ottomanLumberCamp', 'ottoman-lumber-camp.webp'],
  mine: ['ottomanMine', 'ottoman-mine.webp'],
  barracks: ['ottomanBarracks', 'ottoman-barracks.webp'],
  stable: ['ottomanStable', 'ottoman-stable.webp'],
  foundry: ['ottomanFoundry', 'ottoman-foundry.webp'],
  tower: ['ottomanTower', 'ottoman-tower.webp'],
  castle: ['ottomanCastle', 'ottoman-grand-artillery-castle.webp'],
});

const OTTOMAN_SUPPORT_ART = Object.freeze({
  construction: ['ottomanConstruction', 'ottoman-construction.webp'],
  fortifications: ['ottomanFortifications', 'ottoman-fortifications.webp'],
  fortificationConstruction: [
    'ottomanFortificationConstruction',
    'ottoman-fortification-construction.webp',
  ],
  gateClosed: ['ottomanGateClosed', 'ottoman-gate-closed.webp'],
});

async function assertDetailedWebp(filename) {
  const source = new URL(`../assets/buildings/${filename}`, import.meta.url);
  const metadata = await stat(source);
  assert.ok(metadata.size > 350_000, `${filename} should retain high-resolution detail`);

  const handle = await open(source, 'r');
  try {
    const header = Buffer.alloc(12);
    await handle.read(header, 0, header.length, 0);
    assert.equal(header.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(header.subarray(8, 12).toString('ascii'), 'WEBP');
  } finally {
    await handle.close();
  }
}

test('every Ottoman completed building selects its own production artwork', async () => {
  for (const [type, [key, filename]] of Object.entries(OTTOMAN_BUILDING_ART)) {
    assert.deepEqual(getBuildingProductionArtSpec('ottoman', type), { key });
    assert.notEqual(getBuildingProductionArtSpec('england', type)?.key, key);
    await assertDetailedWebp(filename);
  }
});

test('Ottoman construction, wall, and gate states never reuse English artwork', async () => {
  const ottoman = getArchitectureProductionArtSpec('ottoman');
  const england = getArchitectureProductionArtSpec('england');

  for (const [state, [key, filename]] of Object.entries(OTTOMAN_SUPPORT_ART)) {
    assert.equal(ottoman[state], key);
    assert.notEqual(england[state], key);
    await assertDetailedWebp(filename);
  }
});

async function paintedSize(type, filename) {
  const bytes = await readFile(new URL(`../assets/buildings/${filename}`, import.meta.url));
  if (bytes.toString('ascii', 12, 16) === 'VP8L') {
    const packed = bytes.readUInt32LE(21);
    return getProductionBuildingVisibleSize(type, 'ottoman', (packed & 0x3fff) + 1, ((packed >>> 14) & 0x3fff) + 1);
  }
  assert.equal(bytes.toString('ascii', 12, 16), 'VP8X');
  return getProductionBuildingVisibleSize(type, 'ottoman', 1 + bytes.readUIntLE(24, 3), 1 + bytes.readUIntLE(27, 3));
}

test('painted Ottoman buildings form distinct household, production, civic and fortress scales', async () => {
  const sizes = {};
  for (const [type, [, filename]] of Object.entries(OTTOMAN_BUILDING_ART)) {
    sizes[type] = await paintedSize(type, filename);
  }
  const hall = sizes.town_center;
  const houses = [sizes.house, await paintedSize('house', 'ottoman-oriel-house.webp'),
    await paintedSize('house', 'ottoman-merchant-house.webp')];
  for (const house of houses) {
    assert.ok(house.width < hall.width * 0.52 && house.height < hall.height * 0.5);
    assert.ok(sizes.tower.width < house.width && sizes.tower.height > house.height * 1.5);
    for (const type of ['lumber_camp', 'mill', 'mine']) assert.ok(sizes[type].width > house.width);
  }
  for (const type of ['barracks', 'stable', 'foundry']) {
    assert.ok(sizes[type].width > sizes.lumber_camp.width && sizes[type].width < hall.width);
    assert.ok(sizes[type].height < hall.height);
  }
  assert.ok(sizes.castle.width >= hall.width * 2.1 && sizes.castle.height >= hall.height * 1.35);
});

test('Ottoman castle bastions stay on their paving, block movement and can be selected', async () => {
  const castle = createBuilding(0, 'castle', 1500, 1500, true, { nation: 'ottoman' });
  const world = { buildings: [castle], units: [], sides: [{ nation: 'ottoman' }] };
  const size = await paintedSize('castle', OTTOMAN_BUILDING_ART.castle[1]);
  const radius = size.width / 2;
  assert.equal(structureObstacleFrame(castle).radius, radius);
  assert.equal(findEntityAt(world, castle.x + radius - 5, castle.y), castle);
  for (const angle of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
    const [court] = getSettlementPathNodes([castle], world.sides, angle);
    assert.equal(court.x, castle.x);
    assert.equal(court.y, castle.y);
    assert.ok(court.rx > radius * 1.15 && court.ry > size.height * 0.27);
  }
});

test('Ottoman civic buildings use their own architecture and fit below the town center', async () => {
  const hall = await paintedSize('town_center', OTTOMAN_BUILDING_ART.town_center[1]);
  for (const [type, key, filename] of [
    ['school', 'ottomanSchool', 'ottoman-school.webp'],
    ['pool', 'ottomanBath', 'ottoman-bath.webp'],
    ['beach', 'ottomanLanding', 'ottoman-landing.webp'],
  ]) {
    assert.equal(getBuildingProductionArtSpec('ottoman', type).key, key);
    const size = await paintedSize(type, filename);
    assert.ok(size.width < hall.width && size.height < hall.height);
  }
});

test('Ottoman lookout rises above the divan without widening into a house', async () => {
  const [tower, hall, house] = await Promise.all(['tower','town_center','house'].map(type =>
    paintedSize(type, OTTOMAN_BUILDING_ART[type][1])));
  assert.ok(tower.height > hall.height * 1.2);
  assert.ok(tower.width < house.width);
  assert.ok(tower.height < (await paintedSize('castle', OTTOMAN_BUILDING_ART.castle[1])).height);
});

test('Ottoman masonry rises from grade and fragments land before the collapse ends', async () => {
  const { ottomanBuildLine, ottomanFall, ottomanFacing } = await import('../js/gfx/ottoman-village.js');
  assert.equal(ottomanFacing(0, Math.PI), -1);
  assert.equal(ottomanFacing(Math.PI, Math.PI), 1);
  assert.equal(ottomanBuildLine(0), 1);
  assert.equal(ottomanBuildLine(.95), 0);
  for (let n=0; n<100; n++) {
    assert.ok(ottomanBuildLine(n/100) >= ottomanBuildLine((n+1)/100));
    const v = n/100;
    assert.equal(ottomanFall(0,.4,v,7).drop,0);
    assert.equal(ottomanFall(1,.4,v,7).drop,1-v);
    assert.equal(ottomanFall(1,.4,v,7).fade,0);
  }
});
