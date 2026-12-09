import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { applyAttackOrder } from '../js/formations.js';
import { assignGatherers, createBuilding, getMillFieldSlots } from '../js/economy.js';
import { OPENING_PEACE_SECONDS } from '../js/truce.js';
import { Commander } from '../js/ai.js';
import { WITCH_BROOM_ART_SPEC } from '../js/gfx/art-assets.js';
import { createGameSnapshot, restoreGameSnapshot } from '../js/savegame.js';
import { createWorld, spawnUnit, step } from '../js/sim.js';
import {
  WITCH_BANK_LIMIT, WITCH_FLIGHT_FRAME, WITCH_FLIGHT_HEIGHT,
  getWitchFlightFrame, getWitchFlightVisual, isBroomWitch, isWitchGrounded,
  moveBroomWitch, smoothDamp, stepWitchFlight, unitElevation, witchViewDirection,
  WITCH_RIDER_CHEST, WITCH_WAND_HEIGHT,
} from '../js/witch-flight.js';

function factionWorld() {
  const world = createWorld({
    playerNation: 'england',
    enemyNation: 'ottoman',
    allyNations: ['hogwarts', 'starwars'],
    enemyAllyNation: 'nightmare_circus',
  });
  world.state = 'running';
  return world;
}

test('only broom-mounted Hogwarts units use the broom-flight controller', () => {
  assert.equal(isBroomWitch({ unitType: 'witch_worker' }), true);
  assert.equal(isBroomWitch({ unitType: 'witch_duelist' }), true);
  assert.equal(isBroomWitch({ unitType: 'broom_rider' }), true);
  assert.equal(isBroomWitch({ unitType: 'wizard_worker' }), false);
  assert.equal(isBroomWitch({ unitType: 'moaning_myrtle' }), false);
});
test('the flight spring approaches altitude without overshooting', () => {
  let height = 0;
  let velocity = 0;
  for (let tick = 0; tick < 180; tick++) {
    const next = smoothDamp(height, WITCH_FLIGHT_HEIGHT, velocity, 0.24, 90, 1 / 30);
    height = next.value;
    velocity = next.velocity;
    assert.ok(height >= 0);
    assert.ok(height <= WITCH_FLIGHT_HEIGHT);
  }
  assert.ok(Math.abs(height - WITCH_FLIGHT_HEIGHT) < 0.001);
});

test('witch travel accelerates into flight without advancing a foot gait', () => {
  const world = factionWorld();
  const witch = spawnUnit(world, 2, 'witch_duelist', 2300, 900);
  witch.gaitDistance = 17;
  witch.orderX = witch.x + 700;
  witch.orderY = witch.y;
  witch.state = 'move';
  const startingX = witch.x, startingY = witch.y;

  step(world, 1 / 30);
  const dx = witch.x - startingX, dy = witch.y - startingY;
  const firstStep = Math.hypot(dx, dy);
  // Village deposits can send the first leg around an obstacle before the
  // broom turns toward its final order. Measure acceleration along that leg.
  const leg = witch.navigationPath?.[witch.navigationIndex]
    || { x: witch.orderX, y: witch.orderY };
  assert.ok(dx * (leg.x - startingX) + dy * (leg.y - startingY) > 0);
  assert.ok(firstStep > 0);
  assert.ok(firstStep < witch.speed / 30, 'launch acceleration starts below full cruise speed');
  assert.equal(witch.gaitDistance, 17, 'broom travel never cycles walking feet');

  for (let tick = 0; tick < 45; tick++) step(world, 1 / 30);
  assert.ok(witch.flightHeight > WITCH_FLIGHT_HEIGHT * 0.9);
  assert.ok(['cruise', 'bank'].includes(witch.flightState));
  assert.ok(Math.hypot(witch.flightVx, witch.flightVy) > witch.speed * 0.9);
});

test('turning produces a bounded bank and braking returns it to level flight', () => {
  const witch = {
    id: 41, unitType: 'witch_duelist', type: 'witch_duelist',
    speed: 50, facing: 1, x: 100, y: 100, moving: false, fireT: 0, state: 'move',
  };
  for (let tick = 0; tick < 20; tick++) {
    moveBroomWitch(witch, 1, 0, witch.speed, 500, 5, 1 / 30);
    stepWitchFlight(witch, 1 / 30);
  }
  for (let tick = 0; tick < 12; tick++) {
    moveBroomWitch(witch, 0, 1, witch.speed, 500, 5, 1 / 30);
    stepWitchFlight(witch, 1 / 30);
  }
  assert.ok(Math.abs(witch.flightBank) > 0.02);
  assert.ok(Math.abs(witch.flightBank) <= WITCH_BANK_LIMIT);

  witch.state = 'idle';
  for (let tick = 0; tick < 45; tick++) stepWitchFlight(witch, 1 / 30);
  assert.ok(Math.abs(witch.flightBank) < 0.002);
  assert.equal(witch.flightState, 'hover');
});

test('broom travel bends into a graceful course instead of a rigid straight line', () => {
  const witch = {
    id: 122, unitType: 'witch_duelist', type: 'witch_duelist',
    speed: 70, facing: 1, x: 100, y: 100, moving: false, fireT: 0, state: 'move',
    flightHeight: WITCH_FLIGHT_HEIGHT, pFlightHeight: WITCH_FLIGHT_HEIGHT,
  };
  for (let tick = 0; tick < 45; tick++) {
    moveBroomWitch(witch, 1, 0, witch.speed, 640 - tick * 3, 5, 1 / 30);
    stepWitchFlight(witch, 1 / 30);
  }
  assert.ok(Math.abs(witch.y - 100) > 3.5, 'curved broom course gains visible lateral grace');
  assert.ok(Math.abs(witch.flightCurve) > 0.03);
  assert.ok(['cruise', 'bank'].includes(witch.flightState));
});

test('broom steering anticipates nearby village obstacles before collision resolution snaps it', () => {
  const world = {
    buildings: [{ alive: true, x: 180, y: 100, radius: 58 }],
    resources: [],
  };
  const witch = {
    id: 123, unitType: 'broom_rider', type: 'cav',
    speed: 108, facing: 1, x: 120, y: 100, moving: false, fireT: 0, state: 'move',
    radius: 7, flightHeight: WITCH_FLIGHT_HEIGHT, pFlightHeight: WITCH_FLIGHT_HEIGHT,
  };
  moveBroomWitch(witch, 1, 0, witch.speed, 400, 5, 1 / 30, { world });
  stepWitchFlight(witch, 1 / 30);

  assert.ok(witch.flightAvoidance > 0.15);
  assert.notEqual(Math.sign(witch.flightVy), 0, 'avoidance introduces a vertical dodge instead of piercing the building');
});

test('a witch farmer reaches her crop row and repeatedly delivers food to its mill', () => {
  const world = factionWorld();
  world.units = [];
  world.resources = [];
  world.buildings = world.buildings.filter(building => building.type === 'town_center');
  const mill = createBuilding(2, 'mill', 1730, 964, true, { nation: 'hogwarts' });
  const slot = getMillFieldSlots(mill)[0];
  const field = createBuilding(2, 'farm', slot.x, slot.y, true, slot);
  world.buildings.push(mill, field);
  const worker = spawnUnit(world, 2, 'witch_worker', slot.x - 40, slot.y - 62);
  worker.id = 13; // The assigned row is deterministic by worker ID.
  const startingFood = world.sides[2].resources.food;
  assert.ok(assignGatherers(world, [worker], field));
  for (let tick = 0; tick < 900; tick++) step(world, 1 / 30);
  assert.ok(world.sides[2].resources.food >= startingFood + 20,
    'the worker can land, harvest, deliver and return for another load');
});

test('a witch builder stays on a planned approach beside neighboring masonry', () => {
  const waypoint = { x: 230, y: 100 };
  const witch = {
    id: 12, unitType: 'witch_worker', type: 'villager', radius: 5,
    x: 100, y: 100, speed: 54, facing: 1, state: 'move',
    navigationPath: [waypoint], job: { kind: 'build', targetId: 40 },
  };
  const world = { buildings: [{ id: 41, alive: true, x: 175, y: 139, radius: 25 }] };
  for (let tick = 0; tick < 150; tick++) {
    const dx = waypoint.x - witch.x, dy = waypoint.y - witch.y;
    const distance = Math.hypot(dx, dy);
    if (distance < 4) break;
    moveBroomWitch(witch, dx / distance, dy / distance, witch.speed, distance, 3.5, 1 / 30, { world });
    stepWitchFlight(witch, 1 / 30);
    assert.ok(Math.abs(witch.y - waypoint.y) < witch.radius);
  }
  assert.ok(Math.hypot(witch.x - waypoint.x, witch.y - waypoint.y) < 4);
});

test('airborne witches expose a readable wake, hover, and scale visual contract', () => {
  const witch = {
    id: 77,
    unitType: 'witch_duelist',
    type: 'witch_duelist',
    speed: 50,
    facing: 1,
    x: 100,
    y: 100,
    moving: true,
    fireT: 0,
    state: 'move',
    flightHeight: WITCH_FLIGHT_HEIGHT,
    pFlightHeight: WITCH_FLIGHT_HEIGHT,
    flightVx: 48,
    flightVy: 0,
    flightBank: WITCH_BANK_LIMIT * 0.7,
    pFlightBank: WITCH_BANK_LIMIT * 0.6,
    flightPitch: 0.12,
    pFlightPitch: 0.1,
    flightTime: 0.8,
  };
  const visual = getWitchFlightVisual(witch, 0.5);
  assert.ok(visual.airborne > 0.95);
  assert.ok(visual.speedRatio > 0.9);
  assert.ok(visual.trailLength >= 28);
  assert.ok(visual.trailAlpha >= 0.6);
  assert.ok(visual.silhouetteAlpha > 0.65);
  assert.ok(Math.abs(visual.motion.rotation) > WITCH_BANK_LIMIT * 0.65);
  assert.ok(visual.motion.scaleX > 1.02);
  assert.ok(visual.motion.scaleY < 0.99);
  assert.ok(Math.abs(visual.pitch) > 0.08);
  assert.equal(visual.motion.broomPitch, visual.pitch);
  assert.ok(Math.abs(visual.robeFlutter) > 0.01);
  assert.ok('wakeCurl' in visual.motion);
});

test('witch workers land before beginning an assigned economic action', () => {
  const world = factionWorld();
  const witch = spawnUnit(world, 2, 'witch_worker', 1950, 1200);
  const resource = world.resources.find(entry => entry.alive && entry.amount > 0);
  witch.x = resource.x;
  witch.y = resource.y;
  witch.px = witch.x;
  witch.py = witch.y;
  witch.flightHeight = WITCH_FLIGHT_HEIGHT;
  witch.pFlightHeight = WITCH_FLIGHT_HEIGHT;
  witch.job = { kind: 'gather', targetId: resource.id };
  witch.state = 'move';

  step(world, 1 / 30);
  assert.equal(witch.state, 'land');
  assert.equal(witch.workAction, null);
  assert.ok(witch.flightHeight > 0);

  for (let tick = 0; tick < 90 && witch.state !== 'work'; tick++) step(world, 1 / 30);
  assert.equal(witch.state, 'work');
  assert.equal(isWitchGrounded(witch), true);
  assert.ok(witch.workAction);
});

test('mounted casting and landing select explicit authored poses', () => {
  const witch = {
    id: 8, unitType: 'witch_duelist', type: 'witch_duelist',
    speed: 50, facing: 1, state: 'idle', moving: false, fireT: 0.2,
    flightHeight: WITCH_FLIGHT_HEIGHT, pFlightHeight: WITCH_FLIGHT_HEIGHT,
  };
  stepWitchFlight(witch, 1 / 30);
  assert.equal(witch.flightState, 'cast');
  assert.equal(getWitchFlightFrame(witch), WITCH_FLIGHT_FRAME.cast);
  witch.fireT = 0;
  witch.state = 'land';
  stepWitchFlight(witch, 1 / 30);
  assert.equal(getWitchFlightFrame(witch), WITCH_FLIGHT_FRAME.land);
});

test('flight height, velocity, bank, and transition survive save and resume', () => {
  const world = factionWorld();
  const witch = spawnUnit(world, 2, 'witch_duelist', 2100, 1300);
  Object.assign(witch, {
    flightHeight: 15.25,
    pFlightHeight: 14.75,
    flightVerticalVelocity: 2.5,
    flightVx: 37,
    flightVy: -12,
    flightBank: 0.08,
    pFlightBank: 0.06,
    flightBankVelocity: -0.2,
    flightPitch: 0.11,
    pFlightPitch: 0.09,
    flightPitchVelocity: 0.04,
    flightCourseHeading: 0.42,
    flightCourseDistance: 390,
    flightCourse: { sign: -1, curvature: 0.3, phase: 1.2, startedAt: 7 },
    flightState: 'bank',
  });
  const commanders = world.sides.slice(1).map((_side, side) => new Commander(world, side + 1));
  const restored = restoreGameSnapshot(
    createGameSnapshot(world, commanders, { x: 2000, y: 1300, zoom: 1 }),
  ).world.units.find(unit => unit.id === witch.id);

  assert.equal(restored.flightHeight, 15.25);
  assert.equal(restored.flightVerticalVelocity, 2.5);
  assert.equal(restored.flightVx, 37);
  assert.equal(restored.flightVy, -12);
  assert.equal(restored.flightBank, 0.08);
  assert.equal(restored.flightPitch, 0.11);
  assert.equal(restored.flightCourse.curvature, 0.3);
  assert.equal(restored.flightState, 'bank');
});

test('legacy witch saves receive safe grounded flight defaults', () => {
  const world = factionWorld();
  const witch = spawnUnit(world, 2, 'witch_worker', 2100, 1300);
  const commanders = world.sides.slice(1).map((_side, side) => new Commander(world, side + 1));
  const snapshot = createGameSnapshot(world, commanders, { x: 2000, y: 1300, zoom: 1 });
  const savedWitch = snapshot.world.units.find(unit => unit.id === witch.id);
  for (const key of Object.keys(savedWitch)) {
    if (key.startsWith('flight') || key.startsWith('pFlight')) delete savedWitch[key];
  }
  const restored = restoreGameSnapshot(snapshot).world.units.find(unit => unit.id === witch.id);
  assert.equal(restored.flightHeight, 0);
  assert.equal(restored.flightVx, 0);
  assert.equal(restored.flightBank, 0);
  assert.equal(restored.flightState, 'grounded');
});

test('the registered witch atlas contains an isolated cell for every flight and work pose', async () => {
  const spec = WITCH_BROOM_ART_SPEC;
  assert.equal(spec.columns * spec.rows, Object.keys(WITCH_FLIGHT_FRAME).length);
  const asset = await readFile(new URL('../assets/units/witch-broom-flight.webp', import.meta.url));
  assert.equal(asset.toString('ascii', 12, 16), 'VP8L');
  const size = asset.readUInt32LE(21);
  assert.equal((size & 0x3fff) + 1, spec.sourceW * spec.columns);
  assert.equal(((size >>> 14) & 0x3fff) + 1, spec.sourceH * spec.rows);
  const { getRegisteredCharacterPose } = await import('../js/gfx/character-registration.js');
  for (const frame of Object.values(WITCH_FLIGHT_FRAME)) {
    const col = frame % spec.columns, row = Math.floor(frame / spec.columns);
    const pose = getRegisteredCharacterPose(spec.key, row, col, 48, 65);
    assert.ok(pose.sourceX >= col * spec.sourceW && pose.sourceX + pose.sourceW <= (col + 1) * spec.sourceW);
    assert.ok(pose.sourceY >= row * spec.sourceH && pose.sourceY + pose.sourceH <= (row + 1) * spec.sourceH);
    assert.ok(pose.destW > 25 && pose.destH > 29);
  }
});

test('a grounded witch alternates gathering and repair gestures without mounting the broom', () => {
  const unit = { unitType: 'witch_worker', flightState: 'grounded', state: 'work', flightTime: 0, workAction: 'mine' };
  assert.equal(getWitchFlightFrame(unit), WITCH_FLIGHT_FRAME.gatherReach);
  unit.flightTime = 0.61;
  assert.equal(getWitchFlightFrame(unit), WITCH_FLIGHT_FRAME.gatherLift);
  unit.workAction = 'build';
  assert.equal(getWitchFlightFrame(unit), WITCH_FLIGHT_FRAME.craftCast);
  unit.flightTime = 1.2;
  assert.equal(getWitchFlightFrame(unit), WITCH_FLIGHT_FRAME.craftReady);
  unit.flightState = 'land';
  assert.equal(getWitchFlightFrame(unit), WITCH_FLIGHT_FRAME.land);
});

test('flight headings, spell aim and visual altitude survive each camera turn', () => {
  const witch = { unitType: 'witch_worker', x: 30, y: 60, flightVx: 40, flightVy: 30,
    pFlightHeight: 12, flightHeight: 28, wallElevation: 6, facing: 1 };
  assert.equal(unitElevation(witch, 0.25), 22);
  const expected = [1, -1, -1, 1];
  for (let turn = 0; turn < 4; turn++) {
    const rotation = turn * Math.PI / 2;
    witch.fireT = 0;
    const dir = witchViewDirection(witch, rotation);
    assert.equal(dir.facing, expected[turn]);
    assert.ok(Math.abs(Math.hypot(dir.x, dir.y) - 1) < 1e-8);
    witch.fireT = 0.2;
    witch.target = { alive: true, x: -10, y: 30 };
    assert.equal(witchViewDirection(witch, rotation).facing, -expected[turn]);
  }
});

test('a spell reaches a moving airborne rider and its splash uses her ground position', () => {
  const world = factionWorld();
  world.time = OPENING_PEACE_SECONDS;
  const caster = spawnUnit(world, 2, 'witch_worker', 1600, 2200);
  const target = spawnUnit(world, 1, 'broom_rider', 1710, 2200);
  Object.assign(caster, { flightHeight: 28, reload: 0, acc: 4 });
  Object.assign(target, { flightHeight: 28, reload: 90 });
  applyAttackOrder([caster], target);
  step(world, 1 / 30);
  const shot = world.projectiles.find(p => p.attackerId === caster.id);
  assert.ok(shot);
  assert.equal(shot.sy, 2200);
  assert.ok(Math.abs(shot.sourceElevation - 28 - WITCH_WAND_HEIGHT) < 1);
  assert.ok(Math.abs(shot.targetElevation - 28 - WITCH_RIDER_CHEST) < 1);
  shot.hit = true;
  shot.splash = 24;
  target.x += 18;
  const neighbor = spawnUnit(world, 1, 'musk', target.x + 11, target.y);
  const distant = spawnUnit(world, 1, 'musk', target.x, target.y - 52);
  const hp = target.hp;
  step(world, 1 / 30);
  assert.equal(shot.tx, target.x);
  assert.equal(shot.ty, target.y);
  assert.equal(shot.targetElevation, unitElevation(target) + WITCH_RIDER_CHEST);
  for (let i = 0; i < 26 && world.projectiles.includes(shot); i++) step(world, 1 / 30);
  assert.ok(target.hp < hp);
  assert.ok(neighbor.hp < neighbor.maxHp);
  assert.equal(distant.hp, distant.maxHp);
});
