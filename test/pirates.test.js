import test from 'node:test';
import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { Commander } from '../js/ai.js';
import { NATION_TRAINING_ROSTERS } from '../js/config.js';
import { queueUnit } from '../js/economy.js';
import { applyAttackOrder } from '../js/formations.js';
import { getBuildingProductionArtSpec } from '../js/gfx/buildings.js';
import { buildPirateSprites, piratePose } from '../js/gfx/pirate-crew.js';
import { PIRATE_PORT } from '../js/gfx/pirate-village.js';
import { assignUnitPath, pointBlocksGround } from '../js/navigation.js';
import { structuresOverlap } from '../js/obstacles.js';
import { MID } from '../js/river.js';
import { createGameSnapshot, restoreGameSnapshot } from '../js/savegame.js';
import { createWorld, damage, spawnUnit, step } from '../js/sim.js';
import { OPENING_PEACE_SECONDS } from '../js/truce.js';

function duel() {
  return createWorld({ sides: [{ nation:'england', team:0 }, { nation:'pirates', team:1 }] });
}
function advance(w,ticks) {
  for (let n=0;n<ticks;n++) step(w,1/30);
}

test('the pirate port joins both default campaigns with clear plots and a complete illustrated roster', () => {
  for (const playerNation of ['england','ottoman']) {
    const w=createWorld({playerNation});
    const rivals=w.sides.filter(s=>s.team===1);
    assert.equal(rivals.length,3);
    const pirates=rivals[2];
    assert.equal(pirates.nation,'pirates');
    assert.equal(pirates.controller,'ai');
    const port=w.buildings.filter(b=>b.side===w.sides.indexOf(pirates));
    assert.deepEqual(new Set(port.map(b=>b.type)),new Set(Object.keys(PIRATE_PORT)));
    for (const a of port) {
      assert.equal(getBuildingProductionArtSpec('pirates',a.type).key,'pirate_'+a.type);
      assert.ok(statSync(new URL('../assets/buildings/pirate-'+a.type+'.webp',import.meta.url)).size>5000);
      for(const b of port) if(a!==b) assert.ok(!structuresOverlap(a,b,14),a.type+' / '+b.type);
    }
  }
  assert.deepEqual(new Set(Object.keys(buildPirateSprites())),new Set(Object.values(NATION_TRAINING_ROSTERS.pirates).flat()));
  const legacy=createWorld({sides:createWorld().sides.slice(0,5)});
  const save=createGameSnapshot(legacy,[new Commander(legacy,1)]);
  assert.equal(restoreGameSnapshot(save).world.sides.length,5);
});

test('pirate attacks wind up and visibly connect on the simulation strike tick', () => {
  for (const type of Object.keys(buildPirateSprites())) {
    const w=duel();
    w.time=OPENING_PEACE_SECONDS+1;
    const actor=spawnUnit(w,1,type,1100,1350);
    const target=spawnUnit(w,0,'villager',actor.x+(actor.range?actor.range*.7:actor.radius+6),actor.y);
    target.hp=9999;
    actor.reload=actor.meleeCd=.34;
    applyAttackOrder([actor],target);
    const poses=new Set();
    for(let i=0;i<30;i++){
      step(w,1/30);
      const pose=piratePose(actor,w.time);
      poses.add(pose);
      if(actor.performanceImpactAt===w.time){
        assert.equal(pose,'strike:0',type);
        if(actor.range) assert.equal(w.projectiles.find(p=>p.attackerId===actor.id)?.kind,actor.projectileKind);
        else assert.ok(target.hp<9999,type);
      }
    }
    assert.ok(poses.has('strike:0')&&poses.has('wind:11'),type);
  }
});

test('only a phantom ship can take the direct route over open water',()=>{
  const w=duel(), y=2400;
  const ship=spawnUnit(w,1,'phantom_ship',MID-375,y);
  const pirate=spawnUnit(w,1,'skeleton_pirate',MID-375,y+40);
  for(const u of [ship,pirate]){
    u.orderX=MID+375; u.orderY=u.y;
    assert.ok(assignUnitPath(w,u,u.orderX,u.orderY));
  }
  assert.ok(pirate.navigationPath.length>ship.navigationPath.length);
  let crossed=false;
  for(let i=0;i<600;i++){
    step(w,1/30);
    crossed ||= pointBlocksGround(w,ship.x,ship.y,0);
    assert.equal(pointBlocksGround(w,pirate.x,pirate.y,0),false);
  }
  assert.ok(crossed && ship.x>MID+340);
});

test('the Kraken waits out the truce, summons once and survives save and resume',()=>{
  const w=duel();
  const keep=w.buildings.find(b=>b.side===1&&b.type==='castle');
  const call=()=>queueUnit(w,keep,'kraken',5,{free:true,trainTime:.05});
  assert.equal(call().ok,false);
  w.time=OPENING_PEACE_SECONDS+1;
  assert.equal(call().queued,1);
  assert.equal(call().ok,false);
  advance(w,4);
  assert.equal(call().ok,false);
  const save=createGameSnapshot(w,[new Commander(w,1)]);
  const restored=restoreGameSnapshot(save).world;
  assert.equal(restored.units.filter(u=>u.type==='kraken').length,1);
  assert.ok(restored.sides[1].nextKraken>restored.time);
  assert.equal(restored.sides.length,2);
});

test('captains inspire once, siege armor reduces damage, and the curse honors its cutoff, jobs and population',t=>{
  const w=duel();
  const crew=spawnUnit(w,1,'skeleton_pirate',1100,1350);
  const crab=spawnUnit(w,1,'siege_crab',1100,1400);
  spawnUnit(w,1,'pirate_captain',1100,1300);
  spawnUnit(w,1,'pirate_captain',1100,1250);
  w.time=OPENING_PEACE_SECONDS+1;
  advance(w,10);
  const mark=spawnUnit(w,0,'musk',1170,1350);
  damage(w,mark,10,crew);
  assert.equal(mark.maxHp-mark.hp,11.5);
  damage(w,crab,10,mark);
  assert.equal(crab.maxHp-crab.hp,8);
  const raised=()=>w.units.filter(u=>u.raisedAt===w.time);
  const rng=t.mock.method(Math,'random',()=>.15);
  damage(w,mark,1000,crew);
  assert.equal(raised().length,0);
  rng.mock.mockImplementation(()=>.149);
  damage(w,spawnUnit(w,0,'villager',1150,1390),1000,crew);
  assert.equal(raised().length,0);
  damage(w,spawnUnit(w,0,'musk',1150,1390),1000,crew);
  assert.equal(raised().length,1);
  assert.equal(raised()[0].type,'skeleton_pirate');
  w.sides[1].popCap=w.sides[1].population;
  damage(w,spawnUnit(w,0,'musk',1150,1390),1000,crew);
  assert.equal(raised().length,1);
});

test('the pirate AI deploys its Kraken alongside the first attack wave',()=>{
  const w=duel(), ai=new Commander(w,1,'hard');
  w.time=OPENING_PEACE_SECONDS+1;
  ai.attackTimer=0;
  for(let i=0;i<100;i++) spawnUnit(w,1,'skeleton_pirate',7400,2250+i*12);
  const boss=spawnUnit(w,1,'kraken',7300,3000);
  ai.manageArmy();
  assert.equal(boss.deferredAttack?.target.side,0);
});

test('even a nearly full pirate town keeps room for its first summon and pays for it',()=>{
  const w=duel(), ai=new Commander(w,1,'hard'), side=w.sides[1];
  const keep=w.buildings.find(b=>b.side===1&&b.type==='castle');
  const remaining=()=>side.popCap-side.queuedPopulation-side.population;
  for(const resource of Object.keys(side.resources)) side.resources[resource]=2500;
  while(remaining()>12) spawnUnit(w,1,'skeleton_pirate',7200,2400);
  ai.manageProduction();
  assert.ok(remaining()>=10);
  assert.equal(keep.queue.length,0);
  w.time=OPENING_PEACE_SECONDS+1;
  const gold=side.resources.gold;
  ai.manageProduction();
  assert.equal(keep.queue[0]?.type,'kraken');
  assert.ok(side.resources.gold<=gold-160);
  advance(w,30*26);
  assert.equal(w.units.filter(u=>u.type==='kraken').length,1);
});

test('Kraken slams damage nearby enemies but spare nearby allies',()=>{
  const w=duel();
  w.time=OPENING_PEACE_SECONDS+1;
  const beast=spawnUnit(w,1,'kraken',1100,1350);
  const mark=spawnUnit(w,0,'pike',1121,1350);
  const near=spawnUnit(w,0,'pike',1144,1350);
  const mate=spawnUnit(w,1,'deckhand',1121,1380);
  beast.meleeCd=0;
  applyAttackOrder([beast],mark);
  step(w,1/30);
  assert.ok(near.hp<near.maxHp && mark.hp<near.hp);
  assert.equal(mate.hp,mate.maxHp);
});
