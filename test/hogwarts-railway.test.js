import test from 'node:test';
import assert from 'node:assert/strict';

import { Commander } from '../js/ai.js';
import {
  BUILDING_TYPES,
} from '../js/config.js';
import {
  createBuilding, placeBuilding, stepEconomy, validatePlacement,
} from '../js/economy.js';
import {
  STATION_CONSTRUCTOR_TYPE, STATION_TYPE, TRACK_LENGTH, TRACK_TYPE,
  getTrainCarriagePoses, stepTrains, trackEndpoints, validateTrackPlacement,
} from '../js/railways.js';
import {
  RAILWAY_AI_CONFIG, RAILWAY_AI_STATES,
} from '../js/railway-ai.js';
import { createGameSnapshot, restoreGameSnapshot } from '../js/savegame.js';
import { createWorld, spawnUnit, step } from '../js/sim.js';

function makeRailWorld() {
  // Isolate the English build-your-own line from the allied village circuit.
  const world = createWorld({ playerNation: 'england', enemyNation: 'ottoman', difficulty: 'low',
    allyNations: ['starwars'] });
  world.sides[0].resources = { food: 1000, wood: 3000, gold: 3000, stone: 3000 };
  const townCenter = world.buildings.find(building => building.side === 0 && building.type === 'town_center');
  const builder = spawnUnit(world, 0, 'villager', townCenter.x + 95, townCenter.y + 25);
  return { world, townCenter, builder };
}

function completeConstructor(world, constructor) {
  constructor.progress = 1;
  constructor.complete = true;
  stepEconomy(world, 1 / 30);
}

function stationSite(townCenter) {
  return { x: townCenter.x + 720, y: townCenter.y };
}

function forceCommanderThink(commander) {
  commander.thinkTimer = 0;
  commander.update(1);
}

test('villagers can place a station constructor that generates the full station, rails, and train', () => {
  const { world, townCenter, builder } = makeRailWorld();
  const result = placeBuilding(
    world,
    0,
    STATION_CONSTRUCTOR_TYPE,
    stationSite(townCenter).x,
    stationSite(townCenter).y,
    [builder],
    { rotation: 0 },
  );

  assert.equal(result.ok, true);
  assert.equal(result.building.type, STATION_CONSTRUCTOR_TYPE);
  assert.equal(BUILDING_TYPES[STATION_CONSTRUCTOR_TYPE].stationConstructor, true);

  completeConstructor(world, result.building);

  const station = world.buildings.find(building => building.type === STATION_TYPE);
  const tracks = world.buildings.filter(building => building.type === TRACK_TYPE);
  assert.ok(station?.complete);
  assert.equal(result.building.alive, false);
  assert.equal(tracks.length, 4);
  assert.equal(world.trains.length, 1);
  assert.equal(world.trains[0].stationId, station.id);
  assert.ok(tracks.some(track => track.id === world.trains[0].trackId));
});

test('rotated station sites and castles reserve room in either build order', () => {
  const { world, builder } = makeRailWorld();
  world.sides[0].nation = 'hogwarts';
  world.resources = [];
  const castle = createBuilding(0, 'castle', 2000, 2000, true, { nation: 'hogwarts' });
  for (const rotation of [0, Math.PI / 4, Math.PI / 2, Math.PI]) {
    const site = distance => ({
      x: castle.x - Math.cos(rotation) * distance,
      y: castle.y - Math.sin(rotation) * distance,
    });
    // At 400 the far tip of the starter track reaches into the castle clearance.
    const close = site(400), clear = site(460);
    world.buildings = [castle];
    assert.equal(placeBuilding(world, 0, STATION_CONSTRUCTOR_TYPE, close.x, close.y, [builder], { rotation }).ok, false);
    assert.equal(validatePlacement(world, 0, STATION_CONSTRUCTOR_TYPE, clear.x, clear.y, { rotation }).ok, true);
    for (const type of [STATION_CONSTRUCTOR_TYPE, STATION_TYPE]) {
      world.buildings = [createBuilding(0, type, close.x, close.y, type === STATION_TYPE, { rotation })];
      assert.equal(validatePlacement(world, 0, 'castle', castle.x, castle.y).ok, false);
    }
  }
});

test('a track extension cannot cut across the edge of a castle', () => {
  const { world } = makeRailWorld();
  world.resources = [];
  world.buildings = [
    rail(1, 1000, 1000),
    createBuilding(0, 'castle', 1250, 1100, true, { nation: 'hogwarts' }),
  ];
  assert.equal(validateTrackPlacement(world, 0, 1096, 1000).ok, false);
  assert.equal(validateTrackPlacement(world, 0, 904, 1000).ok, true);
});

test('resuming a legacy overlap clears the castle while keeping its queue and railway intact', () => {
  const { world, townCenter, builder } = makeRailWorld();
  const site = stationSite(townCenter);
  const placed = placeBuilding(world, 0, STATION_CONSTRUCTOR_TYPE, site.x, site.y, [builder]);
  completeConstructor(world, placed.building);
  const castle = createBuilding(0, 'castle', site.x + 300, site.y, true, { nation: 'england' });
  castle.queue.push({ type: 'musk', progress: 0.4 });
  world.buildings.push(castle);
  const resume = w => restoreGameSnapshot(createGameSnapshot(w, new Commander(w, 1), {})).world;
  const railway = w => w.buildings.filter(b => b.type === STATION_TYPE || b.type === TRACK_TYPE);
  const restored = resume(world);
  const repaired = restored.buildings.find(b => b.id === castle.id);
  assert.notDeepEqual([repaired.x, repaired.y], [castle.x, castle.y]);
  assert.equal(validatePlacement({ ...restored, buildings: restored.buildings.filter(b => b !== repaired) },
    0, 'castle', repaired.x, repaired.y).ok, true);
  assert.deepEqual(repaired.queue, castle.queue);
  assert.deepEqual(railway(restored), railway(world));
  assert.deepEqual(restored.trains, world.trains);
  const again = resume(restored).buildings.find(b => b.id === castle.id);
  assert.deepEqual([again.x, again.y], [repaired.x, repaired.y]);
});

test('rail placement snaps cleanly to starter track endpoints', () => {
  const { world, townCenter, builder } = makeRailWorld();
  const site = stationSite(townCenter);
  const placed = placeBuilding(world, 0, STATION_CONSTRUCTOR_TYPE, site.x, site.y, [builder]);
  completeConstructor(world, placed.building);
  const eastTrack = world.buildings
    .filter(building => building.type === TRACK_TYPE)
    .sort((a, b) => b.x - a.x)[0];
  const [, eastEnd] = trackEndpoints(eastTrack);
  const validation = validatePlacement(
    world,
    0,
    TRACK_TYPE,
    eastEnd.x + TRACK_LENGTH * 0.5 + 8,
    eastEnd.y + 3,
    { rotation: 0 },
  );

  assert.equal(validation.ok, true);
  assert.equal(Math.round(validation.x), Math.round(eastEnd.x + TRACK_LENGTH * 0.5));
  assert.equal(Math.round(validation.y), Math.round(eastEnd.y));
  const rail = placeBuilding(world, 0, TRACK_TYPE, validation.x, validation.y, [builder], {
    rotation: validation.rotation,
  });
  assert.equal(rail.ok, true);
  const [westEnd] = trackEndpoints(rail.building);
  assert.ok(Math.hypot(westEnd.x - eastEnd.x, westEnd.y - eastEnd.y) <= 1);
});

test('the Hogwarts Express travels from station rails onto villager-built rails', () => {
  const { world, townCenter, builder } = makeRailWorld();
  const site = stationSite(townCenter);
  const placed = placeBuilding(world, 0, STATION_CONSTRUCTOR_TYPE, site.x, site.y, [builder]);
  completeConstructor(world, placed.building);
  const sortedTracks = world.buildings
    .filter(building => building.type === TRACK_TYPE)
    .sort((a, b) => b.x - a.x);
  let current = sortedTracks[0];
  for (let index = 0; index < 3; index++) {
    const [, end] = trackEndpoints(current);
    const validation = validatePlacement(
      world,
      0,
      TRACK_TYPE,
      end.x + TRACK_LENGTH * 0.5,
      end.y,
      { rotation: 0 },
    );
    const placedTrack = placeBuilding(world, 0, TRACK_TYPE, validation.x, validation.y, [builder], {
      rotation: validation.rotation,
    });
    assert.equal(placedTrack.ok, true);
    placedTrack.building.complete = true;
    placedTrack.building.progress = 1;
    current = placedTrack.building;
  }

  const train = world.trains[0];
  const startTrackId = train.trackId;
  const startDistance = train.distanceTravelled;
  for (let tick = 0; tick < 260; tick++) step(world, 1 / 30);

  assert.notEqual(train.trackId, startTrackId);
  assert.equal(train.paused, false);
  assert.ok(train.x > sortedTracks[0].x);
  assert.ok(train.distanceTravelled > startDistance);
  assert.ok(train.visualSpeed > 0);
});

test('station, rails, and train survive campaign save and resume', () => {
  const { world, townCenter, builder } = makeRailWorld();
  const site = stationSite(townCenter);
  const placed = placeBuilding(world, 0, STATION_CONSTRUCTOR_TYPE, site.x, site.y, [builder]);
  completeConstructor(world, placed.building);
  step(world, 1);

  const restored = restoreGameSnapshot(createGameSnapshot(
    world,
    new Commander(world, 1),
    { x: townCenter.x, y: townCenter.y, zoom: 1, rotation: 0 },
  )).world;

  assert.equal(restored.buildings.some(building => building.type === STATION_TYPE), true);
  assert.equal(restored.buildings.filter(building => building.type === TRACK_TYPE).length, 4);
  assert.equal(restored.trains.length, 1);
  assert.equal(restored.trains[0].entityKind, 'train');
  assert.ok(restored.buildings.some(building => building.id === restored.trains[0].trackId));
});

test('commander AI crafts, places, and builds a Hogwarts station constructor goal', () => {
  const { world } = makeRailWorld();
  const commander = new Commander(world, 0, 'low');

  forceCommanderThink(commander);
  assert.equal(commander.railway.state, RAILWAY_AI_STATES.CRAFT_STATION_CONSTRUCTOR);
  assert.equal(commander.railway.stationConstructorReady, true);

  forceCommanderThink(commander);
  const constructor = world.buildings.find(building => building.type === STATION_CONSTRUCTOR_TYPE);
  assert.ok(constructor);
  assert.equal(constructor.complete, false);
  assert.equal(commander.railway.state, RAILWAY_AI_STATES.PLACE_STATION);
  assert.ok(world.units.some(unit => unit.job?.kind === 'build' && unit.job.targetId === constructor.id));
});

test('commander AI inspects the generated station and train before extending rails', () => {
  const { world, townCenter, builder } = makeRailWorld();
  const commander = new Commander(world, 0, 'low');
  const placed = placeBuilding(
    world,
    0,
    STATION_CONSTRUCTOR_TYPE,
    stationSite(townCenter).x,
    stationSite(townCenter).y,
    [builder],
    { rotation: 0 },
  );
  completeConstructor(world, placed.building);
  const station = world.buildings.find(building => building.type === STATION_TYPE);
  builder.job = null;
  builder.state = 'idle';

  forceCommanderThink(commander);

  assert.equal(commander.railway.state, RAILWAY_AI_STATES.INSPECT_STATION);
  assert.ok(commander.railway.inspectedStationIds.includes(station.id));
  assert.equal(builder.job?.kind, 'railway_inspect');
});

test('commander AI repairs damaged rail before expanding the railway', () => {
  const { world, townCenter, builder } = makeRailWorld();
  const commander = new Commander(world, 0, 'low');
  const placed = placeBuilding(world, 0, STATION_CONSTRUCTOR_TYPE, stationSite(townCenter).x, stationSite(townCenter).y, [builder]);
  completeConstructor(world, placed.building);
  const station = world.buildings.find(building => building.type === STATION_TYPE);
  commander.railway.inspectedStationIds.push(station.id);
  const damaged = world.buildings.find(building => building.type === TRACK_TYPE);
  damaged.hp = damaged.maxHp * 0.45;
  builder.job = null;
  builder.state = 'idle';

  forceCommanderThink(commander);

  assert.equal(commander.railway.state, RAILWAY_AI_STATES.MAINTAIN_REPAIR_TRACK);
  assert.equal(builder.job?.kind, 'repair');
  assert.equal(builder.job?.targetId, damaged.id);
});

test('commander AI extends railway with capped connected track and then interacts with the train', () => {
  const { world, townCenter, builder } = makeRailWorld();
  const commander = new Commander(world, 0, 'low');
  const placed = placeBuilding(world, 0, STATION_CONSTRUCTOR_TYPE, stationSite(townCenter).x, stationSite(townCenter).y, [builder]);
  completeConstructor(world, placed.building);
  const station = world.buildings.find(building => building.type === STATION_TYPE);
  commander.railway.inspectedStationIds.push(station.id);
  builder.job = null;
  builder.state = 'idle';

  forceCommanderThink(commander);
  const newTrack = world.buildings.find(building => (
    building.type === TRACK_TYPE && !building.complete
  ));
  assert.ok(newTrack);
  assert.equal(commander.railway.state, RAILWAY_AI_STATES.BUILD_EXTEND_TRACK);
  assert.equal(builder.job?.kind, 'build');
  newTrack.complete = true;
  newTrack.progress = 1;
  newTrack.hp = newTrack.maxHp;

  for (let index = world.buildings.filter(building => building.type === TRACK_TYPE).length;
    index < RAILWAY_AI_CONFIG.minTracksBeforeTrainInteraction; index += 1) {
    const current = world.buildings.filter(building => building.type === TRACK_TYPE)
      .sort((a, b) => b.x - a.x)[0];
    const [, end] = trackEndpoints(current);
    const validation = validatePlacement(world, 0, TRACK_TYPE, end.x + TRACK_LENGTH * 0.5, end.y, {
      rotation: 0,
    });
    const rail = placeBuilding(world, 0, TRACK_TYPE, validation.x, validation.y, [builder], {
      rotation: validation.rotation,
    });
    rail.building.complete = true;
    rail.building.progress = 1;
    rail.building.hp = rail.building.maxHp;
  }
  commander.railway.nextTrackAt = world.time + 100;
  commander.railway.nextTrainInteractionAt = 0;
  builder.job = null;
  builder.state = 'idle';

  forceCommanderThink(commander);

  assert.equal(commander.railway.state, RAILWAY_AI_STATES.INTERACT_WITH_TRAIN);
  assert.equal(builder.job?.kind, 'railway_interact');
});

test('commander AI does not build railway forever after reaching the track cap', () => {
  const { world, townCenter, builder } = makeRailWorld();
  const commander = new Commander(world, 0, 'low');
  const placed = placeBuilding(world, 0, STATION_CONSTRUCTOR_TYPE, stationSite(townCenter).x, stationSite(townCenter).y, [builder]);
  completeConstructor(world, placed.building);
  const station = world.buildings.find(building => building.type === STATION_TYPE);
  commander.railway.inspectedStationIds.push(station.id);

  while (world.buildings.filter(building => building.type === TRACK_TYPE).length < RAILWAY_AI_CONFIG.maxTracks) {
    const index = world.buildings.filter(building => building.type === TRACK_TYPE).length;
    const rail = createBuilding(0, TRACK_TYPE, townCenter.x + 900 + index * TRACK_LENGTH, townCenter.y + 720, true, {
      rotation: 0,
    });
    world.buildings.push(rail);
  }
  const before = world.buildings.length;
  commander.railway.nextTrainInteractionAt = world.time + 100;
  builder.job = null;
  builder.state = 'idle';

  forceCommanderThink(commander);

  assert.equal(world.buildings.length, before);
  assert.equal(commander.railway.state, RAILWAY_AI_STATES.NORMAL_ROUTINE);
});

test('railway AI commander state survives save and resume', () => {
  const { world, townCenter, builder } = makeRailWorld();
  world.sides[1].nation = 'england';
  world.sides[1].resources = { food: 1000, wood: 3000, gold: 3000, stone: 3000 };
  const commander = new Commander(world, 1, 'low');
  const enemyTownCenter = world.buildings.find(building => building.side === 1 && building.type === 'town_center');
  const enemyBuilder = spawnUnit(world, 1, 'villager', enemyTownCenter.x - 95, enemyTownCenter.y + 25);
  const placed = placeBuilding(
    world,
    1,
    STATION_CONSTRUCTOR_TYPE,
    enemyTownCenter.x - 720,
    enemyTownCenter.y,
    [enemyBuilder],
    { rotation: Math.PI },
  );
  completeConstructor(world, placed.building);
  const station = world.buildings.find(building => building.type === STATION_TYPE);
  commander.railway.state = RAILWAY_AI_STATES.INSPECT_STATION;
  commander.railway.inspectedStationIds.push(station.id);
  commander.railway.nextTrackAt = 123;

  const restored = restoreGameSnapshot(createGameSnapshot(
    world,
    commander,
    { x: townCenter.x, y: townCenter.y, zoom: 1, rotation: 0 },
  )).commander;

  assert.equal(restored.railway.state, RAILWAY_AI_STATES.INSPECT_STATION);
  assert.deepEqual(restored.railway.inspectedStationIds, [station.id]);
  assert.equal(restored.railway.nextTrackAt, 123);
});

function rail(id, x, y, rotation = 0) {
  return { id, type: TRACK_TYPE, side: 0, x, y, rotation, alive: true, complete: true };
}

test('both outer endpoints accept extensions and a reversed duplicate is rejected', () => {
  const world = { buildings: [rail(1, 600, 600)] };
  assert.equal(validateTrackPlacement(world, 0, 504, 600).x, 504);
  assert.equal(validateTrackPlacement(world, 0, 696, 600).x, 696);
  assert.equal(validateTrackPlacement(world, 0, 600, 600, { rotation: Math.PI }).ok, false);
  const corner = validateTrackPlacement(world, 0, 552, 552, { rotation: Math.PI / 2 });
  assert.equal(corner.ok, true);
  assert.equal(corner.x, 552);
  assert.equal(corner.y, 552);
});

test('a coach spanning a right angle keeps its bogies on both rails at the modeled wheelbase', () => {
  const world = { buildings: [rail(1, -48, 0), rail(2, 0, 48, -Math.PI / 2)] };
  const train = { trackId: 2, trackDirection: -1, previousTrackId: 1, progress: 0,
    x: 0, y: 0, rotation: Math.PI / 2, carriages: [{ role: 'coach', offset: 0 }] };
  const [pose] = getTrainCarriagePoses(world, train);
  assert.ok(Math.abs(pose.rearBogie.y) < 1e-5 && pose.rearBogie.x < 0);
  assert.ok(Math.abs(pose.frontBogie.x) < 1e-5 && pose.frontBogie.y > 0);
  assert.ok(Math.abs(Math.hypot(pose.frontBogie.x - pose.rearBogie.x, pose.frontBogie.y - pose.rearBogie.y) - 47) < 0.05);
  assert.ok(Math.abs(pose.rotation - Math.PI / 4) < 0.001);
  const [standalone] = getTrainCarriagePoses(null, train);
  assert.equal(standalone.x, 0);
  assert.equal(standalone.y, 0);
  assert.ok(Math.abs(standalone.frontCoupler.y - 36.5) < 1e-6);
});

test('a train follows reversed track, waits with its buffers over rail and resumes after extension', () => {
  const track = rail(1, 48, 0), reversed = rail(2, 144, 0, Math.PI);
  const train = { trackId: 1, progress: 0, x: 0, y: 0, rotation: 0, carriages: [{ role: 'coach', offset: 0 }] };
  const world = { buildings: [track, reversed], trains: [train] };
  for (let i = 0; i < 400; i++) stepTrains(world, 1 / 30);
  assert.equal(train.trackId, 2);
  assert.equal(train.trackDirection, -1);
  assert.deepEqual(train.railHistory, [1]);
  assert.ok(train.paused && train.awaitingTrack);
  assert.equal(train.visualSpeed, 0);
  assert.ok(Math.abs(getTrainCarriagePoses(world, train)[0].frontCoupler.x - 192) < 0.001);
  const distance = train.distanceTravelled;
  stepTrains(world, 1);
  assert.equal(train.distanceTravelled, distance);
  world.buildings.push(rail(3, 240, 0));
  for (let i = 0; i < 40; i++) stepTrains(world, 1 / 30);
  assert.equal(train.paused, false);
  assert.ok(train.distanceTravelled > distance && train.visualSpeed > 0);
});
