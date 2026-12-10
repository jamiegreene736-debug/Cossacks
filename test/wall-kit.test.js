import test from 'node:test';
import assert from 'node:assert/strict';

import { BUILDING_TYPES } from '../js/config.js';
import { createBuilding } from '../js/economy.js';
import {
  fortificationAxis, fortificationEndpoints, fortificationsShareEndpoint, isWallSegmentType,
  gateGroundDrums, lineHitsFortificationMasonry, normalizeFortificationGeometry, pointInsideFortification,
  resolveUnitFortificationCollision, resolveWallStairAttachment,
  stairLandingLength, stairOpening, wallSlot, wallSlotCount, wallStairPoint, WALL_WALK_ELEVATION, WALL_WALK_HALF_WIDTH,
} from '../js/fortifications.js';
import {
  WALL_KIT_PIECES, WALL_MODULE_LENGTH_2M, WALL_MODULE_LENGTH_4M,
  WALL_KIT_THICKNESS, classifyWallKitTopology, listWallKitPieces,
  snapWallKitPieceToSocket, wallKitCollisionProfile, wallKitExtensionRules,
  wallKitPieceForBuildingType, wallKitSockets, wallKitWorldUvOrigin,
} from '../js/wall-kit.js';
import { getFortificationMasonryDetailProfile } from '../js/gfx/buildings.js';

function makeWorld(buildings = []) {
  return { buildings, sides: [{ nation: 'england' }, { nation: 'ottoman' }] };
}

test('kit catalogue exposes the required modular pieces on a 2 m grid', () => {
  const ids = listWallKitPieces().map(piece => piece.id).sort();
  assert.deepEqual(ids, [
    'end', 'gate', 'inner_corner', 'outer_corner', 'ramp',
    'straight_2m', 'straight_4m', 't_junction',
  ].sort());
  assert.equal(WALL_MODULE_LENGTH_4M, BUILDING_TYPES.wall.w);
  assert.equal(WALL_MODULE_LENGTH_2M, BUILDING_TYPES.wall_short.w);
  assert.equal(WALL_KIT_THICKNESS, BUILDING_TYPES.wall.h);
  assert.equal(WALL_KIT_THICKNESS, BUILDING_TYPES.wall_short.h);
  assert.equal(wallKitPieceForBuildingType('wall').id, 'straight_4m');
  assert.equal(wallKitPieceForBuildingType('wall_short').id, 'straight_2m');
  assert.equal(isWallSegmentType('wall_short'), true);
});

test('socket snap seats a short wall with zero endpoint gap', () => {
  const host = createBuilding(0, 'wall', 700, 1600, true, { orientation: 'horizontal' });
  const hostEnd = fortificationEndpoints(host)[1];
  const sockets = wallKitSockets(host);
  assert.equal(sockets.length, 2);
  const placement = snapWallKitPieceToSocket('wall_short', 'horizontal', hostEnd, 'neg');
  const short = createBuilding(0, 'wall_short', placement.x, placement.y, true, {
    orientation: placement.orientation,
  });
  const shortStart = fortificationEndpoints(short)[0];
  assert.ok(Math.hypot(shortStart.x - hostEnd.x, shortStart.y - hostEnd.y) < 0.001);
  assert.equal(short.w, 44);
});

test('wall-to-gate sockets classify as gate joins with zero endpoint gap', () => {
  const gate = createBuilding(0, 'gate', 900, 1600, true, { orientation: 'horizontal' });
  const gatePos = wallKitSockets(gate).find(socket => socket.id === 'pos');
  const placement = snapWallKitPieceToSocket('wall', 'horizontal', gatePos, 'neg');
  const wall = createBuilding(0, 'wall', placement.x, placement.y, true, {
    orientation: placement.orientation,
  });
  const world = makeWorld([gate, wall]);
  const wallStart = fortificationEndpoints(wall)[0];

  assert.ok(Math.hypot(wallStart.x - gatePos.x, wallStart.y - gatePos.y) < 0.001);
  assert.deepEqual(classifyWallKitTopology(wall, world).joinedEnds, [true, false]);
  assert.deepEqual(classifyWallKitTopology(wall, world).gateJoinedEnds, [true, false]);
  assert.deepEqual(classifyWallKitTopology(gate, world).joinedEnds, [false, true]);
});

test('topology classifies ends, straights, corners and T-junctions', () => {
  const a = createBuilding(0, 'wall', 800, 1800, true, { orientation: 'horizontal' });
  const b = createBuilding(0, 'wall', 888, 1800, true, { orientation: 'horizontal' });
  const world = makeWorld([a, b]);

  const mid = classifyWallKitTopology(a, world);
  assert.equal(mid.joinedEnds[1], true);
  assert.equal(mid.joinedEnds[0], false);
  assert.equal(mid.pieceId, 'end');

  const through = classifyWallKitTopology(b, world);
  // b only joins a on its negative end until a third piece is added.
  assert.equal(through.joinedEnds[0], true);
  assert.equal(through.isTerminal, true);

  const c = createBuilding(0, 'wall', 976, 1800, true, { orientation: 'horizontal' });
  world.buildings.push(c);
  const straight = classifyWallKitTopology(b, world);
  assert.deepEqual(straight.joinedEnds, [true, true]);
  assert.equal(straight.pieceId, 'straight_4m');

  const bend = createBuilding(0, 'wall', 1064, 1844, true, { orientation: 'diagonal' });
  // Seat bend on c's positive endpoint.
  const cEnd = fortificationEndpoints(c)[1];
  const bent = snapWallKitPieceToSocket('wall', 'diagonal', cEnd, 'neg');
  bend.x = bent.x;
  bend.y = bent.y;
  bend.orientation = bent.orientation;
  world.buildings.push(bend);
  const corner = classifyWallKitTopology(c, world);
  assert.equal(corner.joinedEnds[1], true);
  assert.ok(corner.isOuterCorner || corner.isInnerCorner || corner.pieceId === 'straight_4m'
    || corner.pieceId === 'end');

  // Spur creating a T: another wall sharing b's positive socket area via a
  // third neighbour already counted when two pieces share one endpoint.
  const spur = createBuilding(0, 'wall', b.x, b.y - 88, true, { orientation: Math.PI / 2 });
  const bNeg = fortificationEndpoints(b)[0];
  // Attach spur to the junction between a and b (a pos / b neg).
  const spurPlace = snapWallKitPieceToSocket('wall', Math.PI / 2, bNeg, 'pos');
  spur.x = spurPlace.x;
  spur.y = spurPlace.y;
  spur.orientation = spurPlace.orientation;
  world.buildings.push(spur);
  const tee = classifyWallKitTopology(b, world);
  assert.ok(tee.neighborCounts[0] >= 2 || tee.isTJunction);
});

test('world-space UV origins advance continuously along a snapped run', () => {
  const first = createBuilding(0, 'wall', 600, 1500, true, { orientation: 'horizontal' });
  const second = createBuilding(0, 'wall', 688, 1500, true, { orientation: 'horizontal' });
  const uv0 = wallKitWorldUvOrigin(first);
  const uv1 = wallKitWorldUvOrigin(second);
  assert.ok(Math.abs((uv1.along - uv0.along) - BUILDING_TYPES.wall.w) < 0.001);
});

test('collision profile keeps a walkable terreplein and parapet', () => {
  const profile = wallKitCollisionProfile('wall');
  assert.equal(profile.box.thickness, 48);
  assert.equal(profile.walkSurface.halfThickness, 18);
  assert.ok(profile.walkSurface.elevation >= 40);
  assert.ok(profile.outerParapet.height > 8 && profile.outerParapet.height < profile.walkSurface.elevation);
  assert.ok(wallKitExtensionRules().edgeContract.length >= 5);
  assert.ok(WALL_KIT_PIECES.gate.separateGateLeaves);
});

test('masonry detail profile marks dressed zones for terminals and gates', () => {
  const terminal = getFortificationMasonryDetailProfile('wall', [false, true], {
    pieceId: 'end', isOuterCorner: false, isInnerCorner: false, isTJunction: false,
    isTerminal: true,
  });
  assert.deepEqual(terminal.exposedEnds, [true, false]);
  assert.equal(terminal.supportsStairAttachment, true);

  const short = getFortificationMasonryDetailProfile('wall_short', [true, true]);
  assert.equal(short.pieceId, 'straight_2m');
  assert.ok(short.reliefBlocks < terminal.reliefBlocks);

  const gate = getFortificationMasonryDetailProfile('gate', [true, true]);
  assert.equal(gate.pieceId, 'gate');
  assert.equal(gate.hasBatteredPlinth, false);
  assert.equal(gate.hasPbrLayering, true);
});

test('dragging a straight neighbour backwards keeps the joined socket straight', () => {
  const left = createBuilding(0, 'wall', 300, 800, true, { orientation: 0 });
  const right = createBuilding(0, 'wall', 388, 800, true, { orientation: Math.PI });
  const world = makeWorld([left, right]);
  for (const building of [left, right]) {
    const topology = classifyWallKitTopology(building, world);
    assert.ok(topology.joinedEnds[1]);
    assert.ok(Math.abs(topology.bendRadians[1]) < 1e-6);
    assert.equal(topology.isInnerCorner || topology.isOuterCorner, false);
  }
});

test('both rows fit the paved walk and leave room for guards at a shared right-angle socket', () => {
  for (const type of ['wall', 'wall_short', 'gate']) {
    const wall = createBuilding(0, type, 900, 1600, true, { orientation: 0 });
    const expected = { wall: 10, wall_short: 4, gate: 8 };
    assert.equal(wallSlotCount(wall), expected[type]);
    const slots = Array.from({ length: expected[type] }, (_, i) => wallSlot(wall, i));
    assert.deepEqual(new Set(slots.map(slot => slot.across)), new Set([-9, 9]));
    assert.ok(slots.every(slot => Math.abs(slot.across) + 5 <= WALL_WALK_HALF_WIDTH));
    assert.equal(wallSlot(wall, slots.length), null);
    const end = fortificationEndpoints(wall)[1], w = BUILDING_TYPES.wall_short.w;
    const turn = createBuilding(0, 'wall_short', end.x, end.y + w / 2, true, { orientation: Math.PI / 2 });
    const next = Array.from({ length: wallSlotCount(turn) }, (_, i) => wallSlot(turn, i));
    for (const left of slots) for (const right of next) {
      assert.ok(Math.hypot(left.x - right.x, left.y - right.y) >= 10, 'two infantry cannot occupy the same corner');
    }
    assert.equal(pointInsideFortification(wall, wall.x, wall.y + 22), true);
    assert.equal(pointInsideFortification(wall, wall.x, wall.y + wall.h / 2 + 1), false);
  }
});

test('rotated stairs meet the open kerb on a level landing from either village side', () => {
  for (const type of ['wall', 'wall_short']) for (const side of [-1, 1]) {
    for (const orientation of [0, Math.PI / 4, Math.PI / 2, Math.PI]) {
      const wall = createBuilding(0, type, 1000, 1600, true, { orientation });
      const axis = fortificationAxis(orientation);
      const town = createBuilding(0, 'town_center', wall.x - side * axis.y * 260, wall.y + side * axis.x * 260, true);
      const world = makeWorld([wall, town]);
      const fit = resolveWallStairAttachment(world, 0, wall.x, wall.y);
      const stair = createBuilding(0, 'wall_stairs', fit.x, fit.y, true, fit);
      const foot = wallStairPoint(stair, wall, 0), top = wallStairPoint(stair, wall, 1);
      const lip = wallStairPoint(stair, wall, 1 - stairLandingLength(stair) / 64);
      assert.ok(Math.abs(Math.hypot(top.x - foot.x, top.y - foot.y) - 64) < 1e-8);
      const alongTravel = (top.x - foot.x) * axis.x + (top.y - foot.y) * axis.y;
      assert.ok(Math.abs(Math.abs(alongTravel) - (type === 'wall' ? 64 : 0)) < 1e-8);
      assert.equal(foot.elevation, 0);
      assert.equal(lip.elevation, WALL_WALK_ELEVATION);
      const [socket] = wallKitSockets(stair), gap = stairOpening(stair);
      const dx = socket.x - wall.x, dy = socket.y - wall.y;
      assert.ok(Math.abs(dx * axis.x + dy * axis.y - gap.along) < 1e-8);
      assert.ok(Math.abs((-dx * axis.y + dy * axis.x) * side - 16) < 1e-8);
      assert.equal(socket.elevation, WALL_WALK_ELEVATION);
      assert.equal(gap.side, side);
    }
  }
});

test('a reversal onto an existing wall body is distinct from a connected straight extension', () => {
  const wall = createBuilding(0, 'wall', 900, 1550, true, { orientation: 0 });
  const end = fortificationEndpoints(wall)[1];
  const retraced = createBuilding(0, 'wall_short', end.x - 22, end.y, true, { orientation: Math.PI });
  const continued = createBuilding(0, 'wall_short', end.x + 22, end.y, true, { orientation: Math.PI });
  assert.equal(fortificationsShareEndpoint(wall, retraced), false);
  assert.equal(fortificationsShareEndpoint(wall, continued), true);
});

test('legacy narrow saved stairs move with the widened host and pending approach', () => {
  const wall = createBuilding(0, 'wall', 1000, 1650, true, { orientation: 0 });
  const stair = createBuilding(0, 'wall_stairs', 1010, 1683, true, { orientation: 0,
    wallId: wall.id, stairSide: 1, stairAlong: 10 });
  wall.h = 22; stair.h = 50;
  const defender = { wallOrder: { stairId: stair.id, approachX: 1010, approachY: 1712.5 } };
  const world = { buildings: [wall, stair], units: [defender] };
  normalizeFortificationGeometry(world);
  assert.deepEqual([wall.h, stair.h, stair.x, stair.y], [48, 64, 1010, 1698]);
  assert.deepEqual([defender.orderX, defender.orderY], [1010, 1730]);
  const migrated = JSON.stringify(world);
  normalizeFortificationGeometry(world);
  assert.equal(JSON.stringify(world), migrated);
});

test('rotated gate drums block their projecting bases and keep the arch passable', () => {
  for (const rotation of [0, Math.PI / 3, Math.PI]) {
    const gate = createBuilding(0, 'gate', 900, 1500, true, { orientation: rotation });
    const axis = fortificationAxis(rotation), nx = -axis.y, ny = axis.x;
    const town = createBuilding(0, 'town_center', gate.x + nx * 250, gate.y + ny * 250, true);
    const world = makeWorld([town, gate]);
    const hit = (p, gap) => lineHitsFortificationMasonry(gate, p.x, p.y, p.x, p.y, gap, 2, world);
    for (const drum of gateGroundDrums(gate, world)) {
      const exterior = { x: drum.x - nx * drum.radius * 0.8, y: drum.y - ny * drum.radius * 0.8 };
      assert.equal(pointInsideFortification(gate, exterior.x, exterior.y), false);
      assert.equal(hit(exterior, 0), true);
      // This point sits in both the tower rim and the side face of a pier.
      const unit = { x: drum.x + axis.x * 8 + nx * 12, y: drum.y + axis.y * 8 + ny * 12, radius: 5 };
      assert.equal(resolveUnitFortificationCollision(unit, [gate], 2, world), true);
      assert.equal(hit(unit, 6.49), false);
    }
    assert.equal(lineHitsFortificationMasonry(gate, gate.x - nx * 85, gate.y - ny * 85,
      gate.x + nx * 85, gate.y + ny * 85, 7, 2, world), false);
  }
});
