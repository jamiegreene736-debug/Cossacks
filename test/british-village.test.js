import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILDING_TYPES, canNationBuildBuilding } from '../js/config.js';
import { createBuilding } from '../js/economy.js';
import { createWorld, damage } from '../js/sim.js';
import { britishLots, britishSites, britishWindows } from '../js/gfx/british-village.js';
import { fireSites } from '../js/gfx/hogwarts-damage.js';
import { getBuildingProductionArtSpec, getProductionBuildingVisibleSize } from '../js/gfx/buildings.js';
import { Soundscape } from '../js/audio.js';

test('British architectural profiles cover every painted building and every residential elevation', () => {
  const types = Object.keys(BUILDING_TYPES).filter(type =>
    canNationBuildBuilding('england', type) && getBuildingProductionArtSpec('england', type));
  assert.deepEqual(new Set(types), new Set(Object.keys(britishLots)));
  for (const type of types) {
    const [width, base] = britishLots[type];
    assert.ok(width > BUILDING_TYPES[type].w && base > .5 && base < 1);
    for (let variant = 0; variant < (type === 'house' ? 3 : 1); variant++) {
      const { key } = getBuildingProductionArtSpec('england', type, variant);
      if (BUILDING_TYPES[type].peacefulCivic) continue;
      const sites = britishSites[key] || fireSites[key];
      assert.ok(sites.length >= 5 && sites.every(([x, y]) => x > 0 && x < 1 && y > 0 && y < 1), key);
      if (key.startsWith('english')) assert.ok(britishWindows[key]?.length, key);
    }
  }
});

test('the market fits below the civic hall and the watchtower rises between hall and castle', () => {
  const size = (type, w, h) => getProductionBuildingVisibleSize(type, 'england', w, h);
  const hall = size('town_center', 968, 1200);
  const tower = size('tower', 704, 1200);
  const castle = size('castle', 1327, 1185);
  const market = size('marketplace', 768, 640);
  assert.ok(market.width < hall.width && market.height < hall.height * .75);
  assert.ok(tower.width < hall.width * .6 && tower.height > hall.height);
  assert.ok(tower.height < castle.height);
  assert.ok(size('house', 516, 618).width < hall.width / 2);
  assert.ok(size('english_mansion', 1024, 1024).width < hall.width * .85);
});

test('heavy damage ignites a British structure only once and protected lots remain intact', () => {
  const world = createWorld({ playerNation: 'england', enemyNation: 'ottoman' });
  const house = createBuilding(0, 'english_cottage', 900, 900, true);
  damage(world, house, 1, null);
  assert.ok(!house.ignited);
  damage(world, house, house.maxHp * .35, null);
  assert.equal(house.ignited, true);
  damage(world, house, 1, null);
  assert.equal(house.fireImpactCount, 1);
  const shop = createBuilding(0, 'printer_shop', 1000, 1000, true);
  assert.equal(damage(world, shop, shop.maxHp, null), false);
  assert.ok(!shop.ignited && shop.alive);
});

test('burning sounds respond to repair, extinguishing and camera distance', () => {
  const audio = new Soundscape();
  const building = createBuilding(0, 'mill', 0, 800, true);
  building.ignited = true;
  building.hp *= .2;
  const world = { state: 'running', units: [], buildings: [building] };
  const levels = [];
  audio.buildingFire = (x, strength) => levels.push(strength);
  audio.updateSiegeSounds(1, world);
  assert.equal(levels.length, 0);
  audio.listenerY = 800;
  audio.updateSiegeSounds(1, world);
  building.repairing = true;
  building.repairProgress = .6;
  audio.updateSiegeSounds(1, world);
  assert.ok(levels[1] > 0 && levels[1] < levels[0] / 3);
  building.ignited = false;
  audio.updateSiegeSounds(1, world);
  assert.equal(levels.length, 2);
});

test('nearby impacts are throttled and distant hits and collapses do not consume voices', () => {
  const audio = new Soundscape();
  audio.ctx = { currentTime: 0, createGain: () => ({ gain: {}, connect() {} }) };
  const hits = [];
  audio.noiseBurst = audio.tone = (...args) => hits.push(args);
  audio.structureHit('mill', 0, 900);
  audio.buildingDestroyed('castle', 900, 0);
  assert.equal(hits.length, 0);
  audio.structureHit('mill', 0, 50);
  const n = hits.length;
  assert.ok(n > 1);
  audio.structureHit('mill', 0, 50);
  assert.equal(hits.length, n);
  audio.buildingDestroyed('castle', 0, 50);
  assert.ok(hits.length > n);
  assert.ok(hits.every(args => args.at(-1).bus === audio.siegeEmitters.get('0,50').bus));
});
