import test from 'node:test';
import assert from 'node:assert/strict';
import { Commander } from '../js/ai.js';
import { getTrainableUnitTypes, SIM_STEP, UNIT_TYPES } from '../js/config.js';
import { createBuilding, queueUnit, stepEconomy } from '../js/economy.js';
import { applyAttackOrder } from '../js/formations.js';
import { findSelectableUnitsOfType } from '../js/input.js';
import { royalFrame, royalSprite } from '../js/gfx/royal-guard.js';
import { createGameSnapshot, restoreGameSnapshot } from '../js/savegame.js';
import { createWorld, spawnUnit, step } from '../js/sim.js';
import { OPENING_PEACE_SECONDS } from '../js/truce.js';
import { troopProfile } from '../js/unit-audio.js';

const regiments = [
  ['foot_guard', 'barracks', 'musk', 150],
  ['royal_lancer', 'stable', 'cav', 15],
  ['lion_bombard', 'foundry', 'gun', 355],
];

for (const [type, site, role, range] of regiments) {
  test(type + ' trains in England, retains its identity after saving and selects separately', () => {
    const w = createWorld();
    const def = UNIT_TYPES[type];
    const building = createBuilding(0, site, 2450, 3000, true);
    w.buildings.push(building);
    assert.ok(getTrainableUnitTypes('england', 'castle').includes(type));
    assert.ok(getTrainableUnitTypes('england', site).includes(role));
    assert.ok(!getTrainableUnitTypes('ottoman', site).includes(type));
    assert.equal(queueUnit(w, createBuilding(1, site, 7200, 3000, true), type, 1, { free: true }).ok, false);
    w.sides[0].popCap = 100;
    const before = w.sides[0].population;
    const waiting = w.sides[0].queuedPopulation;
    assert.equal(queueUnit(w, building, type, 5, { free: true, trainTime: .01 }).queued, 5);
    stepEconomy(w, SIM_STEP);
    const recruit = w.units.find(u => u.unitType === type);
    assert.equal(recruit.type, role);
    assert.equal(w.sides[0].population, before + def.pop);
    assert.equal(w.sides[0].queuedPopulation, waiting + 4 * def.pop);
    const regular = spawnUnit(w, 0, role, 2300, 2800);
    assert.deepEqual(findSelectableUnitsOfType(w, recruit), [recruit]);
    assert.deepEqual(findSelectableUnitsOfType(w, regular), [regular]);
    assert.deepEqual(troopProfile([recruit]), troopProfile([regular]));
    const saved = createGameSnapshot(w, new Commander(w, 1), {});
    const restored = restoreGameSnapshot(saved).world.units.find(u => u.id === recruit.id);
    assert.equal(restored.unitType, type);
    assert.equal(restored.maxHp, def.hp);
    assert.equal(restored.dmg, def.dmg);
    assert.equal(restored.speed, def.speed);
  });

  test(type + ' animates actual combat, movement and recovery with shared frames', () => {
    const w = createWorld();
    w.time = OPENING_PEACE_SECONDS + 1;
    w.buildings = [];
    w.resources = [];
    const soldier = spawnUnit(w, 0, type, 2500, 1500);
    const enemy = spawnUnit(w, 1, 'pike', 2500 + range, 1500);
    Object.assign(enemy, { speed: 0, acquire: 0, hp: 500 });
    assert.equal(royalSprite(type), royalSprite(type));
    soldier.moving = true;
    const frames = new Set();
    for (let d = 0; d < 60; d += .25) {
      soldier.gaitDistance = d;
      frames.add(royalFrame(soldier, w.time));
    }
    assert.equal(frames.size, 16);
    applyAttackOrder([soldier], enemy);
    soldier.moving = false;
    soldier.reload = soldier.meleeCd = soldier.acquireT = 0;
    step(w, SIM_STEP);
    const f = royalFrame(soldier, w.time);
    assert.equal(f, role === 'cav' ? 42 : 30);
    if (role === 'gun') {
      assert.equal(w.projectiles[0].target, enemy);
      assert.equal(w.projectiles[0].splash, soldier.splash);
    } else if (role === 'cav') assert.ok(enemy.hp < 500);
    assert.ok(royalFrame(soldier, w.time + .21) > f);
    assert.ok(royalFrame(soldier, w.time + .8) < 8);
  });
}
