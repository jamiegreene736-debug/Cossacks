import test from 'node:test';
import assert from 'node:assert/strict';

import { createWorld, spawnUnit, step } from '../js/sim.js';
import { WORLD } from '../js/config.js';
import { OPENING_PEACE_SECONDS } from '../js/truce.js';
import {
  assignVillagersToConstruction, assignVillagersToRepair, beginPlacement, canPlayerSelectEntity,
  findPlayerSelectableEntityAt, findSelectableUnitsOfType, getMovePreview, getSelection, getInspection,
  getVillagerAttackTargetAt, getVillagerRepairTargetAt, initInput, isOpenGroundMoveTarget,
  isSecondaryPointerEvent, issuePrimaryUnitCommand, issueVillagerAttack,
  issueVillagerGroundMove, selectEntitiesById, setBuildingRallyAt,
  setControlledSide,
} from '../js/input.js';
import { createBuilding, planWallRun, validatePlacement } from '../js/economy.js';
import { deckHeight, fortificationAxis, resolveWallStairAttachment, wallSlot, wallStairPoint } from '../js/fortifications.js';
import { pickRampartSurface } from '../js/rampart-picking.js';
import { camera, screenToWorld } from '../js/render.js';

class FakeElement extends EventTarget {
  constructor(tagName = 'DIV') {
    super();
    this.tagName = tagName;
    this.innerWidth = 1280;
    this.innerHeight = 800;
    this.classList = {
      contains: () => false,
      remove: () => {},
      toggle: () => {},
    };
  }

  closest() { return null; }
}

function mouseEvent(type, button, extra = {}) {
  const event = new Event(type);
  Object.defineProperties(event, {
    button: { value: button },
    clientX: { value: extra.clientX || 0 },
    clientY: { value: extra.clientY || 0 },
    shiftKey: { value: Boolean(extra.shiftKey) },
    ctrlKey: { value: Boolean(extra.ctrlKey) },
    altKey: { value: Boolean(extra.altKey) },
    metaKey: { value: Boolean(extra.metaKey) },
    detail: { value: Number(extra.detail) || 0 },
  });
  return event;
}

function keyEvent(key) {
  const event = new Event('keydown');
  Object.defineProperties(event, {
    key: { value: key },
    ctrlKey: { value: false },
    metaKey: { value: false },
    shiftKey: { value: false },
  });
  return event;
}

test('building placement supports one-action click-away, secondary-click, and Escape cancellation', async () => {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const fakeWindow = new FakeElement('WINDOW');
  const fakeDocument = new FakeElement('DOCUMENT');
  const canvas = new FakeElement('CANVAS');
  const minimap = new FakeElement('CANVAS');
  fakeDocument.getElementById = id => id === 'minimap' ? minimap : null;
  globalThis.window = fakeWindow;
  globalThis.document = fakeDocument;

  try {
    const input = await import('../js/input.js');
    const placements = [];
    let validationOptions = null;
    let wallPlanCalls = 0;
    let placedWallRun = null;
    let houses = 0;
    let allowBuild = false;
    input.initInput(canvas, minimap, () => ({ state: 'running' }), {
      onPlaceBuilding: () => { houses++; return { ok: true }; },
      onPlacement: placement => placements.push(placement),
      onValidatePlacement: (_type, _x, _y, options) => {
        if (allowBuild) return { ok: true };
        validationOptions = options;
        return { ok: false, message: 'Blocked terrain' };
      },
      onPlanWallRun: (startX, startY, endX, endY, orientation) => {
        wallPlanCalls++;
        return {
          ok: true,
          orientation,
          requestedCount: 3,
          segments: [0, 1, 2].map(index => ({
            type: 'wall', x: startX + index * 88, y: endY, orientation, valid: true,
          })),
          message: '3 wall sections',
        };
      },
      onPlaceWallRun: (...args) => {
        placedWallRun = args;
        return { ok: true, message: '3 wall foundations placed.' };
      },
    });

    input.beginPlacement('house');
    assert.equal(input.getPlacementPreview()?.type, 'house');
    fakeWindow.dispatchEvent(keyEvent('e'));
    assert.equal(Math.round(input.getPlacementPreview()?.rotation * 180 / Math.PI), 15);
    assert.equal(Math.round(validationOptions?.rotation * 180 / Math.PI), 15);
    canvas.dispatchEvent(mouseEvent('mousedown', 0, { clientX: 100, clientY: 100 }));
    assert.equal(input.getPlacementPreview()?.type, 'house', 'an invalid terrain click remains retryable');

    fakeDocument.dispatchEvent(mouseEvent('mousedown', 0));
    assert.equal(input.getPlacementPreview(), null, 'a primary click outside the canvas cancels');

    input.beginPlacement('farm');
    canvas.dispatchEvent(mouseEvent('mousedown', 2));
    assert.equal(input.getPlacementPreview(), null, 'a Mac secondary click cancels');

    input.beginPlacement('mill');
    fakeWindow.dispatchEvent(keyEvent('Escape'));
    assert.equal(input.getPlacementPreview(), null, 'Escape cancels');

    input.beginPlacement('wall');
    assert.equal(input.getPlacementPreview()?.orientation, 'horizontal');
    fakeWindow.dispatchEvent(keyEvent('r'));
    assert.equal(input.getPlacementPreview()?.orientation, 'diagonal');
    assert.equal(validationOptions?.orientation, 'diagonal');
    canvas.dispatchEvent(mouseEvent('mousedown', 0, { clientX: 200, clientY: 220 }));
    fakeWindow.dispatchEvent(mouseEvent('mousemove', 0, { clientX: 480, clientY: 300 }));
    assert.equal(input.getPlacementPreview()?.segments.length, 3);
    fakeWindow.dispatchEvent(mouseEvent('mouseup', 0, { clientX: 480, clientY: 300 }));
    assert.ok(wallPlanCalls >= 2);
    assert.equal(placedWallRun?.at(-2), 'diagonal');
    assert.ok(placedWallRun?.at(-1).length >= 2, 'the drag forwards its sampled curve path');
    assert.equal(input.getPlacementPreview(), null);
    input.cancelPlacement();
    assert.equal(placements.filter(placement => placement === null).length, 4);

    allowBuild = true;
    input.beginPlacement('house');
    for (const clientX of [200, 400]) {
      canvas.dispatchEvent(mouseEvent('mousedown', 0, { clientX, metaKey: true }));
      assert.equal(input.getPlacementPreview()?.type, 'house');
    }
    assert.equal(houses, 2);
    fakeWindow.dispatchEvent(Object.assign(new Event('keyup'), { key: 'Meta' }));
    assert.equal(input.getPlacementPreview(), null);
    allowBuild = false;

    for (const gesture of ['return to start', 'blur', 'pointercancel', 'secondary click', 'escape']) {
      placedWallRun = null;
      input.beginPlacement('wall');
      const start = { clientX: 200, clientY: 220 };
      canvas.dispatchEvent(mouseEvent('mousedown', 0, start));
      fakeWindow.dispatchEvent(mouseEvent('mousemove', 0, { clientX: 480, clientY: 300 }));
      if (gesture === 'return to start') fakeWindow.dispatchEvent(mouseEvent('mousemove', 0, start));
      else if (gesture === 'escape') fakeWindow.dispatchEvent(keyEvent('Escape'));
      else if (gesture === 'secondary click') canvas.dispatchEvent(mouseEvent('mousedown', 2, start));
      else fakeWindow.dispatchEvent(new Event(gesture));
      fakeWindow.dispatchEvent(mouseEvent('mouseup', 0, start));
      assert.equal(placedWallRun, null, gesture);
      assert.equal(input.getPlacementPreview(), null, gesture);
    }

    input.beginPlacement('wall');
    const loop = [[200, 220], [440, 220], [440, 480], [200, 480], [200, 220]];
    canvas.dispatchEvent(mouseEvent('mousedown', 0, { clientX: 200, clientY: 220 }));
    for (const [clientX, clientY] of loop) fakeWindow.dispatchEvent(mouseEvent('mousemove', 0, { clientX, clientY }));
    fakeWindow.dispatchEvent(mouseEvent('mouseup', 0, { clientX: 200, clientY: 220 }));
    assert.ok(placedWallRun, 'returning around an enclosure still places the drawn walls');
  } finally {
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  }
});

test('building placement rotation is forwarded to the placement command', async () => {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const fakeWindow = new FakeElement('WINDOW');
  const fakeDocument = new FakeElement('DOCUMENT');
  const canvas = new FakeElement('CANVAS');
  const minimap = new FakeElement('CANVAS');
  fakeDocument.getElementById = id => id === 'minimap' ? minimap : null;
  globalThis.window = fakeWindow;
  globalThis.document = fakeDocument;

  try {
    const input = await import('../js/input.js');
    let placedOptions = null;
    input.initInput(canvas, minimap, () => ({ state: 'running' }), {
      onValidatePlacement: (_type, x, y, options) => ({ ok: true, x, y, rotation: options.rotation }),
      onPlaceBuilding: (_type, _x, _y, _workers, options) => {
        placedOptions = options;
        return { ok: true, message: 'placed' };
      },
    });

    input.beginPlacement('barracks');
    input.setPlacementRotationDegrees(225);
    assert.equal(Math.round(input.getPlacementPreview()?.rotation * 180 / Math.PI), 225);
    canvas.dispatchEvent(mouseEvent('mousedown', 0, { clientX: 210, clientY: 180 }));
    assert.equal(Math.round(placedOptions?.rotation * 180 / Math.PI), 225);
    assert.equal(input.getPlacementPreview(), null);
  } finally {
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  }
});

function makeWorld() {
  const world = createWorld({ playerNation: 'england', enemyNation: 'ottoman' });
  world.time = OPENING_PEACE_SECONDS;
  return world;
}

function findOpenPoint(world) {
  for (let y = 240; y <= WORLD.h - 240; y += 160) {
    for (let x = 240; x <= WORLD.w - 240; x += 160) {
      if (isOpenGroundMoveTarget(world, x, y)) return { x, y };
    }
  }
  throw new Error('Expected the generated battlefield to contain open ground.');
}

test('the first map click after a build order releases the builders and preserves their job', () => {
  const previousWindow = globalThis.window, previousDocument = globalThis.document;
  const oldCamera = { ...camera };
  globalThis.window = new FakeElement('WINDOW');
  globalThis.document = new FakeElement('DOCUMENT');
  const canvas = new FakeElement('CANVAS');
  const click = (point, button = 0) => {
    canvas.dispatchEvent(mouseEvent('mousedown', button, point));
    window.dispatchEvent(mouseEvent('mouseup', button, point));
  };
  try {
    const world = makeWorld();
    Object.assign(world, { buildings: [], resources: [], units: [] });
    Object.assign(camera, { x: 1900, y: 1500, zoom: 1, rotation: 0 });
    const site = { clientX: 200, clientY: 180 };
    const ground = { clientX: 500, clientY: 350 };
    const at = screenToWorld(site.clientX, site.clientY);
    const worker = spawnUnit(world, 0, 'villager', at.x - 130, at.y);
    const house = createBuilding(0, 'house', at.x, at.y, false);
    world.buildings.push(house);
    const commands = [];
    const assign = workers => ({ ok: assignVillagersToConstruction(world, workers, house) });
    initInput(canvas, new FakeElement('CANVAS'), () => world, {
      onPlaceBuilding: (_type, _x, _y, workers) => assign(workers),
      onPlanWallRun: () => ({ ok: true, segments: [] }),
      onPlaceWallRun: (_x0, _y0, _x1, _y1, workers) => assign(workers),
      onPlayerCommand: cmd => commands.push(cmd),
    });
    setControlledSide(0);
    for (const order of ['house', 'wall', 'resume-left', 'resume-right']) {
      selectEntitiesById(world, [worker.id]);
      worker.job = null;
      if (order === 'house' || order === 'wall') beginPlacement(order);
      click(site, order === 'resume-right' ? 2 : 0);
      assert.equal(worker.job?.targetId, house.id, order);
      assert.deepEqual(getSelection(), [worker], order);
      const count = commands.length;
      window.dispatchEvent(mouseEvent('mousemove', 0, ground));
      assert.equal(getMovePreview(), null, order);
      click(ground);
      assert.deepEqual(getSelection(), [], order);
      assert.equal(worker.job?.targetId, house.id, order);
      assert.equal(commands.length, count, order);
    }
    selectEntitiesById(world, [worker.id]);
    click(ground);
    assert.equal(commands.at(-1)?.kind, 'move');
    assert.equal(worker.job, null);
  } finally {
    setControlledSide(0);
    Object.assign(camera, oldCamera);
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  }
});

test('open-ground move targets exclude units, buildings, and resources', () => {
  const world = makeWorld();
  const open = findOpenPoint(world);
  const building = world.buildings[0];
  const resource = world.resources[0];

  assert.equal(isOpenGroundMoveTarget(world, open.x, open.y), true);
  assert.equal(isOpenGroundMoveTarget(world, building.x, building.y), false);
  assert.equal(isOpenGroundMoveTarget(world, resource.x, resource.y), false);
});

test('open-ground move targets reject the rendered Town Center body', () => {
  const world = makeWorld();
  world.buildings = [];
  world.resources = [];
  const townCenter = createBuilding(0, 'town_center', 1500, 1600, true);
  world.buildings.push(townCenter);
  const visibleBodyX = townCenter.x + 115;

  assert.equal(isOpenGroundMoveTarget(world, visibleBodyX, townCenter.y), false);
  assert.equal(issueVillagerGroundMove(
    world,
    [spawnUnit(world, 0, 'villager', townCenter.x + 230, townCenter.y)],
    visibleBodyX,
    townCenter.y,
  ), false);
});

test('Mac secondary clicks accept both trackpad button 2 and Control-click', () => {
  assert.equal(isSecondaryPointerEvent(mouseEvent('mousedown', 2)), true);
  assert.equal(isSecondaryPointerEvent(mouseEvent('mousedown', 0, { ctrlKey: true })), true);
  assert.equal(isSecondaryPointerEvent(mouseEvent('mousedown', 0)), false);
  assert.equal(isSecondaryPointerEvent(mouseEvent('mousedown', 0, { metaKey: true })), false);
});

test('double-clicking a unit selects every living friendly unit of that exact type', () => {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const fakeWindow = new FakeElement('WINDOW');
  const fakeDocument = new FakeElement('DOCUMENT');
  const canvas = new FakeElement('CANVAS');
  const minimap = new FakeElement('CANVAS');
  fakeDocument.getElementById = id => id === 'minimap' ? minimap : null;
  globalThis.window = fakeWindow;
  globalThis.document = fakeDocument;

  try {
    const world = makeWorld();
    camera.x = 660;
    camera.y = WORLD.h / 2;
    camera.zoom = 0.9;
    camera.rotation = 0;
    const click = { clientX: 120, clientY: 90 };
    const point = screenToWorld(click.clientX, click.clientY);
    const clicked = spawnUnit(world, 0, 'musk', point.x, point.y);
    const matching = spawnUnit(world, 0, 'musk', point.x + 240, point.y);
    const deadMatch = spawnUnit(world, 0, 'musk', point.x + 280, point.y);
    deadMatch.alive = false;
    const otherSoldier = spawnUnit(world, 0, 'pike', point.x + 320, point.y);
    const villager = spawnUnit(world, 0, 'villager', point.x + 360, point.y);
    const enemyMatch = spawnUnit(world, 1, 'musk', point.x + 400, point.y);

    setControlledSide(0);
    initInput(canvas, minimap, () => world, {});
    canvas.dispatchEvent(mouseEvent('dblclick', 0, click));

    assert.deepEqual(getSelection(), [clicked, matching]);
    assert.equal(clicked.selected, true);
    assert.equal(matching.selected, true);
    assert.equal(deadMatch.selected, false);
    assert.equal(otherSoldier.selected, false);
    assert.equal(villager.selected, false);
    assert.equal(enemyMatch.selected, false);

    selectEntitiesById(world, [otherSoldier.id]);
    canvas.dispatchEvent(mouseEvent('dblclick', 0, { ...click, shiftKey: true }));
    assert.deepEqual(getSelection(), [otherSoldier, clicked, matching]);
  } finally {
    setControlledSide(0);
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  }
});

test('same-type selection groups every controlled villager but ignores buildings and allies', () => {
  const world = createWorld({
    playerNation: 'england',
    enemyNation: 'ottoman',
    allyNations: ['hogwarts', 'starwars'],
  });
  const villager = spawnUnit(world, 0, 'villager', 760, 1420);
  const secondVillager = spawnUnit(world, 0, 'villager', 800, 1420);
  const alliedWorker = spawnUnit(world, 2, 'wizard_worker', 840, 1420);
  const townCenter = world.buildings.find(building => building.side === 0
    && building.type === 'town_center');

  setControlledSide(0);
  assert.deepEqual(findSelectableUnitsOfType(world, villager), [villager, secondVillager]);
  assert.deepEqual(findSelectableUnitsOfType(world, alliedWorker), []);
  assert.deepEqual(findSelectableUnitsOfType(world, townCenter), []);
});

test('allied buildings are selectable inspection targets without granting allied unit control', () => {
  setControlledSide(0);
  const world = createWorld({
    playerNation: 'england',
    enemyNation: 'ottoman',
    allyNations: ['hogwarts', 'starwars'],
    enemyAllyNation: 'nightmare_circus',
  });
  const playerTownCenter = world.buildings.find(building => building.side === 0 && building.type === 'town_center');
  const hogwartsCastle = world.buildings.find(building => building.side === 2 && building.type === 'castle');
  const enemyTownCenter = world.buildings.find(building => building.side === 1 && building.type === 'town_center');
  const alliedWorker = spawnUnit(world, 2, 'wizard_worker', hogwartsCastle.x + 180, hogwartsCastle.y);

  assert.equal(canPlayerSelectEntity(world, playerTownCenter), true);
  assert.equal(canPlayerSelectEntity(world, hogwartsCastle), true);
  assert.equal(canPlayerSelectEntity(world, alliedWorker), false);
  assert.equal(canPlayerSelectEntity(world, enemyTownCenter), false);
  assert.equal(findPlayerSelectableEntityAt(world, hogwartsCastle.x, hogwartsCastle.y), hogwartsCastle);
  assert.equal(findPlayerSelectableEntityAt(world, enemyTownCenter.x, enemyTownCenter.y), null);
});

test('controlled side can switch for a guest ally or enemy player', () => {
  const world = createWorld({
    playerNation: 'england',
    enemyNation: 'ottoman',
    allyNations: ['hogwarts', 'starwars'],
    enemyAllyNation: 'nightmare_circus',
  });
  const englandTownCenter = world.buildings.find(building => building.side === 0 && building.type === 'town_center');
  const hogwartsTownCenter = world.buildings.find(building => building.side === 2 && building.type === 'town_center');
  const ottomanTownCenter = world.buildings.find(building => building.side === 1 && building.type === 'town_center');
  const hogwartsWorker = spawnUnit(world, 2, 'wizard_worker', hogwartsTownCenter.x + 140, hogwartsTownCenter.y);
  const ottomanWorker = spawnUnit(world, 1, 'villager', ottomanTownCenter.x - 140, ottomanTownCenter.y);
  const open = findOpenPoint(world);

  try {
    setControlledSide(2);
    assert.equal(canPlayerSelectEntity(world, hogwartsWorker), true);
    assert.equal(canPlayerSelectEntity(world, englandTownCenter), true, 'same-team buildings remain inspectable');
    assert.equal(canPlayerSelectEntity(world, ottomanWorker), false);
    assert.equal(issuePrimaryUnitCommand(world, [hogwartsWorker], open.x, open.y), true);
    assert.equal(hogwartsWorker.orderX, open.x);

    setControlledSide(1);
    assert.equal(canPlayerSelectEntity(world, ottomanWorker), true);
    assert.equal(canPlayerSelectEntity(world, hogwartsWorker), false);
  } finally {
    setControlledSide(0);
  }
});

test('production buildings retain the clicked resource or friendly building as their rally target', () => {
  const world = makeWorld();
  const townCenter = world.buildings.find(building => building.side === 0);
  const forest = world.resources.find(resource => resource.resourceType === 'wood');
  const mill = createBuilding(0, 'mill', 1200, 1720, true);
  world.buildings.push(mill);

  const forestRally = setBuildingRallyAt(world, [townCenter], forest.x, forest.y);
  assert.equal(forestRally.target, forest);
  assert.equal(townCenter.rallyTargetId, forest.id);
  assert.equal(townCenter.rallyX, forest.x);
  assert.equal(townCenter.rallyY, forest.y);

  const buildingRally = setBuildingRallyAt(world, [townCenter], mill.x, mill.y);
  assert.equal(buildingRally.target, mill);
  assert.equal(townCenter.rallyTargetId, mill.id);

  const open = findOpenPoint(world);
  const groundRally = setBuildingRallyAt(world, [townCenter], open.x, open.y);
  assert.equal(groundRally.target, null);
  assert.equal(townCenter.rallyTargetId, null);
  assert.equal(townCenter.rallyX, open.x);
  assert.equal(townCenter.rallyY, open.y);
});

test('a rally order gives a selected Town Center a resource or worksite rally', () => {
  const world = makeWorld();
  const townCenter = world.buildings.find(building => building.side === 0);
  const berries = world.resources.find(resource => resource.resourceType === 'food');
  const wallSite = findOpenPoint(world);
  const unfinishedWall = createBuilding(0, 'wall', wallSite.x, wallSite.y, false, { orientation: 'horizontal' });
  world.buildings.push(unfinishedWall);

  const foodRally = setBuildingRallyAt(
    world, [townCenter], berries.x, berries.y,
  );
  assert.equal(foodRally.target, berries);
  assert.equal(townCenter.rallyTargetId, berries.id);

  const buildRally = setBuildingRallyAt(
    world, [townCenter], unfinishedWall.x, unfinishedWall.y,
  );
  assert.equal(buildRally.target, unfinishedWall);
  assert.equal(townCenter.rallyTargetId, unfinishedWall.id);

});

test('a rally order gives military production buildings a ground waypoint', () => {
  const world = makeWorld();
  const open = findOpenPoint(world);
  const buildings = [
    createBuilding(0, 'barracks', 880, 1660, true),
    createBuilding(0, 'stable', 1040, 1660, true),
    createBuilding(0, 'castle', 1280, 1660, true),
  ];
  world.buildings.push(...buildings);

  for (const building of buildings) {
    const rally = setBuildingRallyAt(world, [building], open.x, open.y);
    assert.equal(rally.target, null);
    assert.equal(building.rallyTargetId, null);
    assert.equal(building.rallyX, open.x);
    assert.equal(building.rallyY, open.y);
  }

});

test('a villager ground click clears work and creates a routed destination flag', () => {
  const world = makeWorld();
  const villager = spawnUnit(world, 0, 'villager', 720, 1420);
  const soldier = spawnUnit(world, 0, 'musk', 735, 1440);
  const target = findOpenPoint(world);
  villager.job = { kind: 'gather', targetId: world.resources[0].id };

  assert.equal(issueVillagerGroundMove(world, [villager, soldier], target.x, target.y), true);
  assert.equal(villager.job, null);
  assert.equal(villager.state, 'move');
  assert.equal(soldier.state, 'move');
  assert.equal(Number.isFinite(villager.orderX), true);
  assert.equal(Number.isFinite(villager.orderY), true);
  assert.ok(villager.navigationPath?.length > 0);

  const flag = world.flags.at(-1);
  assert.equal(flag.kind, 'move');
  assert.equal(flag.route, true);
  assert.equal(flag.x, target.x);
  assert.equal(flag.y, target.y);
  assert.equal(Number.isFinite(flag.fromX), true);
  assert.equal(Number.isFinite(flag.fromY), true);
  assert.ok(flag.life > 1.2);
});

test('primary ground clicks issue waypoints to infantry, cavalry, and artillery', () => {
  const world = makeWorld();
  const units = [
    spawnUnit(world, 0, 'musk', 720, 1420),
    spawnUnit(world, 0, 'pike', 735, 1440),
    spawnUnit(world, 0, 'cav', 750, 1460),
    spawnUnit(world, 0, 'gun', 765, 1480),
  ];
  const target = findOpenPoint(world);
  const startingPositions = units.map(unit => ({ x: unit.x, y: unit.y }));

  assert.equal(issuePrimaryUnitCommand(world, units, target.x, target.y, 'column'), true);
  for (const unit of units) {
    assert.equal(unit.state, 'move');
    assert.equal(unit.formation, 'column');
    assert.equal(Number.isFinite(unit.orderX), true);
    assert.equal(Number.isFinite(unit.orderY), true);
    assert.equal(unit.orderTarget, null);
  }
  assert.deepEqual(
    { kind: world.flags.at(-1).kind, x: world.flags.at(-1).x, y: world.flags.at(-1).y },
    { kind: 'move', x: target.x, y: target.y },
  );
  for (let frame = 0; frame < 30; frame++) step(world, 1 / 30);
  units.forEach((unit, index) => {
    assert.ok(
      Math.hypot(unit.x - startingPositions[index].x, unit.y - startingPositions[index].y) > 5,
      `${unit.type} should advance toward its waypoint`,
    );
  });
});

test('primary enemy clicks focus the whole mobile selection on that target', () => {
  const world = makeWorld();
  const targetPoint = findOpenPoint(world);
  const enemy = spawnUnit(world, 1, 'cav', targetPoint.x, targetPoint.y);
  const units = [
    spawnUnit(world, 0, 'musk', 720, 1420),
    spawnUnit(world, 0, 'cav', 750, 1460),
    spawnUnit(world, 0, 'gun', 780, 1500),
  ];

  assert.equal(issuePrimaryUnitCommand(world, units, enemy.x, enemy.y), true);
  for (const unit of units) {
    assert.equal(unit.state, 'move');
    assert.equal(unit.orderTarget, enemy);
    assert.equal(unit.target, enemy);
    assert.equal(Number.isNaN(unit.orderX), true);
  }
  assert.equal(world.flags.at(-1).kind, 'attack');
  assert.equal(world.flags.at(-1).x, enemy.x);
  assert.equal(world.flags.at(-1).y, enemy.y);
});

test('selected villagers can explicitly attack enemy soldiers and buildings', () => {
  const world = makeWorld();
  const villager = spawnUnit(world, 0, 'villager', 720, 1420);
  const friendlySoldier = spawnUnit(world, 0, 'musk', 735, 1440);
  const enemySoldier = spawnUnit(world, 1, 'musk', 900, 1420);
  const enemyBuilding = createBuilding(1, 'house', 1100, 1420, true);
  world.buildings.push(enemyBuilding);
  villager.job = { kind: 'gather', targetId: world.resources[0].id };
  villager.navigationPath = [{ x: 800, y: 1420 }];

  assert.equal(getVillagerAttackTargetAt(world, [villager], enemySoldier.x, enemySoldier.y), enemySoldier);
  assert.equal(getVillagerAttackTargetAt(world, [villager], enemyBuilding.x, enemyBuilding.y), enemyBuilding);
  assert.equal(getVillagerAttackTargetAt(world, [villager], friendlySoldier.x, friendlySoldier.y), null);

  assert.equal(issueVillagerAttack(world, [villager, friendlySoldier], enemySoldier), 1);
  assert.equal(villager.job, null);
  assert.equal(villager.navigationPath, null);
  assert.equal(villager.orderTarget, enemySoldier);
  assert.equal(villager.target, enemySoldier);
  assert.equal(villager.state, 'move');
  assert.equal(friendlySoldier.orderTarget, null, 'the primary-click interaction arms villagers only');
  assert.equal(world.flags.at(-1).attack, true);

  assert.equal(issueVillagerAttack(world, [villager], friendlySoldier), 0);
});

test('selected villagers can take over any unfinished friendly construction', () => {
  const world = makeWorld();
  const first = spawnUnit(world, 0, 'villager', 720, 1420);
  const second = spawnUnit(world, 0, 'villager', 735, 1420);
  const wall = createBuilding(0, 'wall', 900, 1600, false, { orientation: 'horizontal' });
  const enemyWall = createBuilding(1, 'wall', 1100, 1600, false, { orientation: 'horizontal' });
  world.buildings.push(wall, enemyWall);

  assert.equal(assignVillagersToConstruction(world, [first, second], wall), true);
  assert.deepEqual(first.job, { kind: 'build', targetId: wall.id });
  assert.deepEqual(second.job, { kind: 'build', targetId: wall.id });
  assert.equal(assignVillagersToConstruction(world, [first], enemyWall), false);
  wall.complete = true;
  assert.equal(assignVillagersToConstruction(world, [first], wall), false);
});

test('selected villagers can target and repair only damaged friendly completed buildings', () => {
  const world = makeWorld();
  const first = spawnUnit(world, 0, 'villager', 720, 1420);
  const second = spawnUnit(world, 0, 'villager', 735, 1420);
  const damaged = createBuilding(0, 'house', 980, 1700, true);
  damaged.hp = damaged.maxHp * 0.35;
  damaged.ignited = true;
  const enemy = createBuilding(1, 'house', 1180, 1700, true);
  enemy.hp = enemy.maxHp * 0.35;
  const intact = createBuilding(0, 'house', 1380, 1700, true);
  world.buildings.push(damaged, enemy, intact);

  assert.equal(getVillagerRepairTargetAt(
    world, [first, second], damaged.x, damaged.y,
  ), damaged);
  assert.equal(getVillagerRepairTargetAt(world, [first], enemy.x, enemy.y), null);
  assert.equal(getVillagerRepairTargetAt(world, [first], intact.x, intact.y), null);
  assert.equal(assignVillagersToRepair(world, [first, second], damaged), true);
  assert.deepEqual(first.job, { kind: 'repair', targetId: damaged.id });
  assert.deepEqual(second.job, { kind: 'repair', targetId: damaged.id });
  assert.equal(assignVillagersToRepair(world, [first], enemy), false);
  assert.equal(assignVillagersToRepair(world, [first], intact), false);
});

test('villager-only movement helper still requires a villager and refuses occupied terrain', () => {
  const world = makeWorld();
  const villager = spawnUnit(world, 0, 'villager', 720, 1420);
  const soldier = spawnUnit(world, 0, 'musk', 735, 1440);
  const open = findOpenPoint(world);
  const townCenter = world.buildings[0];

  assert.equal(issueVillagerGroundMove(world, [soldier], open.x, open.y), false);
  assert.equal(issueVillagerGroundMove(world, [villager], townCenter.x, townCenter.y), false);
  assert.equal(Number.isNaN(villager.orderX), true);
  assert.equal(world.flags.length, 0);
});

test('clicking a visible battlement or its defender uses the elevated position in all four views', () => {
  const world = createWorld({ playerNation: 'england', enemyNation: 'ottoman' });
  setControlledSide(0);
  const previous = camera.rotation;
  const wall = createBuilding(0, 'wall', 900, 1500, true);
  world.buildings.push(wall);
  const guard = spawnUnit(world, 0, 'musk', wall.x, wall.y);
  guard.wallElevation = 40;
  try {
    for (const rotation of [0, Math.PI / 2, Math.PI, 3 * Math.PI / 2]) {
      camera.rotation = rotation;
      const sx = Math.sin(rotation), sy = Math.cos(rotation);
      assert.equal(findPlayerSelectableEntityAt(world, guard.x - sx * 45, guard.y - sy * 45), guard);
      assert.equal(findPlayerSelectableEntityAt(world, wall.x + 30 - sx * 40, wall.y - sy * 40), wall);
    }
  } finally {
    camera.rotation = previous;
  }
});

test('grounded and airborne riders can be selected and targeted on their bodies in every view', () => {
  const world = makeWorld();
  setControlledSide(0);
  const previous = camera.rotation;
  const friendly = spawnUnit(world, 0, 'witch_worker', 1300, 1540);
  const enemy = spawnUnit(world, 1, 'broom_rider', 1410, 1650);
  try {
    for (const height of [0, 28]) for (let turn = 0; turn < 4; turn++) {
      camera.rotation = turn * Math.PI / 2;
      friendly.flightHeight = enemy.flightHeight = height;
      const dx = Math.sin(camera.rotation) * (height + 31);
      const dy = Math.cos(camera.rotation) * (height + 31);
      assert.equal(findPlayerSelectableEntityAt(world, friendly.x - dx, friendly.y - dy), friendly);
      const x = enemy.x - dx, y = enemy.y - dy;
      assert.equal(getVillagerAttackTargetAt(world, [friendly], x, y), enemy);
      assert.equal(issuePrimaryUnitCommand(world, [friendly], x, y), true);
      assert.equal(friendly.orderTarget, enemy);
    }
  } finally {
    camera.rotation = previous;
  }
});

test('holding a wall drag at the screen edge extends the preview and orders the same route', async () => {
  const previousWindow = globalThis.window, previousDocument = globalThis.document;
  const previousCamera = { ...camera };
  const window = new FakeElement('WINDOW'), document = new FakeElement('DOCUMENT');
  const canvas = new FakeElement('CANVAS'), minimap = new FakeElement('CANVAS');
  document.getElementById = id => id === 'minimap' ? minimap : null;
  globalThis.window = window;
  globalThis.document = document;
  const input = await import('../js/input.js');
  const world = createWorld({ playerNation: 'england', enemyNation: 'ottoman' });
  world.resources = [];
  world.sides[0].resources.stone = 1500;
  let order;
  try {
    input.resetForBattle();
    setControlledSide(0);
    Object.assign(camera, { x: 800, y: 1000, zoom: 1, rotation: 0 });
    const start = { clientX: 640, clientY: 400 };
    const edge = { clientX: window.innerWidth - 1, clientY: 400 };
    const ground = screenToWorld(start.clientX, start.clientY);
    world.buildings = [createBuilding(0, 'town_center', ground.x, ground.y - 300, true)];
    initInput(canvas, minimap, () => world, {
      onValidatePlacement: (...args) => validatePlacement(world, 0, ...args),
      onPlanWallRun: (...args) => planWallRun(world, 0, ...args),
      onPlaceWallRun: (x, y, ex, ey, workers, orientation, points) =>
        (order = planWallRun(world, 0, x, y, ex, ey, orientation, points)),
    });
    window.dispatchEvent(mouseEvent('mousemove', 0, start));
    beginPlacement('wall');
    canvas.dispatchEvent(mouseEvent('mousedown', 0, start));
    window.dispatchEvent(mouseEvent('mousemove', 0, edge));
    const initial = input.getPlacementPreview().segments.length;
    for (let i = 0; i < 180; i++) input.updateInput(1 / 60);
    const preview = input.getPlacementPreview().segments;
    assert.ok(preview.length > initial + 20);
    window.dispatchEvent(mouseEvent('mouseup', 0, edge));
    assert.deepEqual(order.segments, preview);
  } finally {
    input.resetForBattle();
    Object.assign(camera, previousCamera);
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  }
});

test('clicking the visible end of a raised wall joins the same foundation in every camera view', async () => {
  const previousWindow = globalThis.window, previousDocument = globalThis.document;
  const previousCamera = { ...camera };
  const window = new FakeElement('WINDOW'), document = new FakeElement('DOCUMENT');
  const canvas = new FakeElement('CANVAS'), minimap = new FakeElement('CANVAS');
  document.getElementById = id => id === 'minimap' ? minimap : null;
  globalThis.window = window;
  globalThis.document = document;
  const input = await import('../js/input.js');
  const world = createWorld({ playerNation: 'england', enemyNation: 'ottoman' });
  world.resources = [];
  const click = { clientX: 200, clientY: 170 };
  let ordered;
  try {
    setControlledSide(0);
    initInput(canvas, minimap, () => world, {
      onValidatePlacement: (...args) => validatePlacement(world, 0, ...args),
      onPlanWallRun: (...args) => planWallRun(world, 0, ...args),
      onPlaceWallRun: (x, y, ex, ey, workers, orientation, points) => {
        ordered = { x, y, plan: planWallRun(world, 0, x, y, ex, ey, orientation, points) };
        return ordered.plan;
      },
    });
    for (let i = 0; i < 4; i++) {
      Object.assign(camera, { x: 1200, y: 1600, zoom: 2, rotation: i * Math.PI / 2 });
      const ground = screenToWorld(click.clientX, click.clientY);
      const x = ground.x + Math.sin(camera.rotation) * 40;
      const y = ground.y + Math.cos(camera.rotation) * 40;
      const wall = createBuilding(0, 'wall', x - 44, y, true);
      world.buildings = [wall, createBuilding(0, 'wall', x + 24 + 44, y + 20, true)];
      input.beginPlacement('wall');
      window.dispatchEvent(mouseEvent('mousemove', 0, click));
      const hover = { ...input.getPlacementPreview() };
      assert.equal(hover.valid, true);
      canvas.dispatchEvent(mouseEvent('mousedown', 0, click));
      window.dispatchEvent(mouseEvent('mouseup', 0, click));
      assert.deepEqual([ordered.x, ordered.y], [x, y]);
      const piece = ordered.plan.segments[0];
      assert.deepEqual([piece.x, piece.y, piece.w], [hover.x, hover.y, Math.hypot(24, 20)]);
    }
  } finally {
    input.cancelPlacement();
    Object.assign(camera, previousCamera);
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  }
});

test('drag selection and secondary attack orders follow flying riders through all four views', () => {
  const previousWindow = globalThis.window, previousDocument = globalThis.document;
  const previousCamera = { ...camera };
  const canvas = new FakeElement('CANVAS'), minimap = new FakeElement('CANVAS');
  const window = new FakeElement('WINDOW'), document = new FakeElement('DOCUMENT');
  document.getElementById = id => id === 'minimap' ? minimap : null;
  globalThis.window = window;
  globalThis.document = document;
  const world = createWorld({ sides: [
    { nation: 'hogwarts', team: 0 }, { nation: 'england', team: 1 },
    { nation: 'ottoman', team: 0 }, { nation: 'hogwarts', team: 1 },
  ] });
  try {
    world.time = OPENING_PEACE_SECONDS;
    initInput(canvas, minimap, () => world, {});
    setControlledSide(0);
    Object.assign(camera, { x: 1900, y: 2100, zoom: 1 });
    const rider = spawnUnit(world, 0, 'broom_rider', 1900, 2100);
    const rival = spawnUnit(world, 3, 'witch_duelist', 2070, 2100);
    rider.flightHeight = rival.flightHeight = 28;
    for (let turn = 0; turn < 4; turn++) {
      camera.rotation = turn * Math.PI / 2;
      const dx = Math.sin(camera.rotation) * 50, dy = Math.cos(camera.rotation) * 50;
      const near = screenToWorld(190, 150), far = screenToWorld(310, 160);
      Object.assign(rider, { x: near.x + dx, y: near.y + dy });
      Object.assign(rival, { x: far.x + dx, y: far.y + dy });
      setControlledSide(0);
      canvas.dispatchEvent(mouseEvent('mousedown', 0, { clientX: 180, clientY: 140 }));
      window.dispatchEvent(mouseEvent('mousemove', 0, { clientX: 200, clientY: 160 }));
      window.dispatchEvent(mouseEvent('mouseup', 0, { clientX: 200, clientY: 160 }));
      assert.deepEqual(getSelection().map(unit => unit.id), [rider.id]);
      rider.orderTarget = null;
      canvas.dispatchEvent(mouseEvent('mousedown', 2, { clientX: 310, clientY: 160 }));
      assert.equal(rider.orderTarget?.id, rival.id);
    }
  } finally {
    setControlledSide(0);
    Object.assign(camera, previousCamera);
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  }
});

test('deck and tread picking recover the same standing point through four camera turns', () => {
  const gate = createBuilding(0, 'gate', 1300, 1500, true, { orientation: Math.PI / 6 });
  const stair = createBuilding(0, 'wall_stairs', 1600, 1500, true, { orientation: -Math.PI / 6, stairSide: -1 });
  const axis = fortificationAxis(gate.orientation);
  const world = { buildings: [gate, stair] };
  const wing = gate.w / 2 - 8;
  const marks = [[gate, { x: gate.x + axis.x * wing - axis.y * 9,
    y: gate.y + axis.y * wing + axis.x * 9, elevation: deckHeight(gate, wing) }],
    [gate, wallSlot(gate, 2)], [stair, wallStairPoint(stair, null, 0.36, -7)],
    [stair, wallStairPoint(stair, null, 0.94, 7)]];
  for (const [building, point] of marks) {
    for (let turn = 0; turn < 4; turn++) {
      const r = turn * Math.PI / 2;
      const x = point.x - Math.sin(r) * point.elevation, y = point.y - Math.cos(r) * point.elevation;
      const hit = pickRampartSurface(world, x, y, r, 0);
      assert.equal(hit?.building, building);
      assert.ok(Math.hypot(point.x - hit.x, point.y - hit.y) < 0.001);
      assert.equal(pickRampartSurface(world, x, y, r, 1), null);
    }
  }
});

test('rampart clicks keep infantry and villagers selected and take priority over background resources', () => {
  const previousWindow = globalThis.window, previousDocument = globalThis.document;
  const oldCamera = { ...camera };
  globalThis.window = new FakeElement('WINDOW');
  globalThis.document = new FakeElement('DOCUMENT');
  const canvas = new FakeElement('CANVAS');
  try {
    const world = makeWorld();
    Object.assign(world, { units: [], buildings: [], resources: [] });
    const commands = [];
    initInput(canvas, new FakeElement('CANVAS'), () => world, { onPlayerCommand: cmd => commands.push(cmd) });
    setControlledSide(0);
    Object.assign(camera, { x: 1900, y: 1500, zoom: 1, rotation: 0 });
    const mouse = { clientX: 120, clientY: 150 };
    const at = screenToWorld(mouse.clientX, mouse.clientY);
    const wall = createBuilding(0, 'wall', at.x, at.y + 40 - 9, true);
    world.buildings.push(wall);
    const place = resolveWallStairAttachment(world, 0, wall.x, wall.y);
    const stair = createBuilding(0, 'wall_stairs', place.x, place.y, true, place);
    world.buildings.push(stair);
    const foot = wallStairPoint(stair, wall, 0);
    const guard = spawnUnit(world, 0, 'musk', foot.x, foot.y);
    selectEntitiesById(world, [guard.id]);
    canvas.dispatchEvent(mouseEvent('mousedown', 0, mouse));
    window.dispatchEvent(mouseEvent('mouseup', 0, mouse));
    assert.deepEqual(getSelection().map(e => e.id), [guard.id]);
    assert.equal(guard.wallOrder?.wallId, wall.id);
    assert.equal(wallSlot(wall, guard.wallOrder.slotIndex).across, 9);
    assert.equal(commands.at(-1)?.kind, 'mount-wall');
    assert.equal(commands.at(-1)?.y, wall.y + 9);

    // A resource behind the raised paving shares the click's ground coordinates.
    const worker = spawnUnit(world, 0, 'villager', foot.x + 10, foot.y);
    const resource = { entityKind: 'resource', id: 17, resourceType: 'stone', alive: true,
      amount: 50, radius: 4, x: at.x, y: at.y };
    world.resources.push(resource);
    selectEntitiesById(world, [worker.id]);
    for (const button of [0, 2]) {
      const before = commands.length;
      canvas.dispatchEvent(mouseEvent('mousedown', button, mouse));
      window.dispatchEvent(mouseEvent('mouseup', button, mouse));
      assert.equal(commands.length, before + 1);
      assert.equal(commands.at(-1).kind, 'mount-wall');
      assert.equal(worker.wallOrder?.stairId, stair.id);
      assert.equal(worker.job, null);
      assert.deepEqual(getSelection(), [worker]);
    }
  } finally {
    setControlledSide(0);
    Object.assign(camera, oldCamera);
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  }
});

test('a ground order through the open gate mouth differs from an order onto its bridge', () => {
  const world = makeWorld();
  Object.assign(world, { buildings: [], units: [], resources: [] });
  const gate = createBuilding(0, 'gate', 1900, 1600, true, { orientation: 0, gateOpen: true });
  world.buildings.push(gate);
  const guard = spawnUnit(world, 0, 'musk', 1900, 1720);
  assert.equal(isOpenGroundMoveTarget(world, gate.x, gate.y), true);
  assert.equal(issuePrimaryUnitCommand(world, [guard], gate.x, gate.y), true);
  assert.equal(guard.orderY, gate.y);
  assert.ok(!guard.wallOrder);
  gate.gateOpen = false;
  assert.equal(isOpenGroundMoveTarget(world, gate.x, gate.y), false);
});

test('left-click selects a soldier without moving a building rally point', () => {
  const oldWindow = globalThis.window, oldDocument = globalThis.document;
  const canvas = new FakeElement('CANVAS'), minimap = new FakeElement();
  globalThis.window = new FakeElement('WINDOW');
  globalThis.document = new FakeElement('DOCUMENT');
  document.getElementById = () => minimap;
  const previous = {...camera};
  try {
    const world = makeWorld();
    Object.assign(camera, { x:3000, y:1850, zoom:1, rotation:0 });
    const click = {clientX:120,clientY:100};
    const {x,y} = screenToWorld(click.clientX,click.clientY);
    const commands = [];
    initInput(canvas,minimap,()=>world,{onPlayerCommand: c => commands.push(c)});
    setControlledSide(0);
    const soldier = spawnUnit(world,0,'musk',x,y);
    const building = createBuilding(0,'barracks',x-300,y,true);
    world.buildings.push(building);
    selectEntitiesById(world,[building.id]);
    canvas.dispatchEvent(mouseEvent('mousedown',2,{clientX:350,clientY:200}));
    assert.ok(Number.isFinite(building.rallyX));
    const waypoint = [building.rallyX,building.rallyY];
    selectEntitiesById(world,[building.id]);
    canvas.dispatchEvent(mouseEvent('mousedown',0,click));
    window.dispatchEvent(mouseEvent('mouseup',0,click));
    assert.equal(getSelection()[0]?.id,soldier.id);
    assert.deepEqual([building.rallyX,building.rallyY],waypoint);
  } finally {
    Object.assign(camera,previous);
    globalThis.window=oldWindow;
    globalThis.document=oldDocument;
  }
});

test('Option-clicking enemies or clicking allies inspects without issuing orders', () => {
  const oldWindow = globalThis.window, oldDocument = globalThis.document;
  const canvas = new FakeElement('CANVAS'), minimap = new FakeElement();
  globalThis.window = new FakeElement('WINDOW');
  globalThis.document = new FakeElement('DOCUMENT');
  document.getElementById = () => minimap;
  const previous = {...camera};
  try {
    const world = makeWorld();
    Object.assign(camera, { x:3000, y:1850, zoom:1, rotation:0 });
    const click = {clientX:120,clientY:100};
    const {x,y} = screenToWorld(click.clientX,click.clientY);
    const commands = [];
    initInput(canvas,minimap,()=>world,{onPlayerCommand: c => commands.push(c)});
    setControlledSide(0);
    const own = spawnUnit(world,0,'musk',x-180,y);
    const primary = (altKey = false) => {
      canvas.dispatchEvent(mouseEvent('mousedown',0,{...click,altKey}));
      window.dispatchEvent(mouseEvent('mouseup',0,click));
    };
    for (const side of [1,2]) {
      const type = side===1 ? 'musk' : 'wizard_duelist';
      const soldier = spawnUnit(world,side,type,x,y+17);
      const next = spawnUnit(world,side,type,x+56,y);
      const third = spawnUnit(world,side,type,x+112,y);
      spawnUnit(world,side,type,x+380,y);
      spawnUnit(world,side,'pike',x+30,y);
      spawnUnit(world,0,type,x+64,y);
      selectEntitiesById(world,[own.id]);
      primary(side === 1);
      assert.equal(getInspection().entity,soldier);
      assert.equal(getInspection().group,false);
      assert.deepEqual(getSelection(),[]);
      canvas.dispatchEvent(mouseEvent('dblclick',0,click));
      assert.deepEqual(getInspection().members,[soldier,next,third]);
      assert.equal(soldier.selected,false);
      window.dispatchEvent(keyEvent('h'));
      canvas.dispatchEvent(mouseEvent('mousedown',2,click));
      assert.equal(soldier.state,'idle');
      assert.equal(own.orderTarget,null);
      next.alive=false;
      world.time+=1;
      assert.deepEqual(getInspection().members,[soldier]);
      soldier.alive=false;
      assert.equal(getInspection(),null);
      const barracks = createBuilding(side,'barracks',x,y,true);
      world.buildings.push(barracks);
      primary();
      assert.equal(getInspection().entity,barracks);
      assert.deepEqual(getSelection(),[]);
      assert.equal(barracks.selected,false);
      canvas.dispatchEvent(mouseEvent('mousedown',2,click));
      assert.ok(Number.isNaN(barracks.rallyX));
      barracks.alive=false;
      third.alive=false;
    }
    assert.deepEqual(commands,[]);
  } finally {
    setControlledSide(0);
    Object.assign(camera,previous);
    globalThis.window=oldWindow;
    globalThis.document=oldDocument;
  }
});

test('after peace the actual mouse handlers attack a visible enemy, retaining the selected army', () => {
  const oldWindow = globalThis.window, oldDocument = globalThis.document, previous = {...camera};
  const canvas = new FakeElement('CANVAS'), minimap = new FakeElement();
  globalThis.window = new FakeElement('WINDOW');
  globalThis.document = new FakeElement('DOCUMENT');
  document.getElementById = () => minimap;
  try {
    const w = makeWorld(), orders = [], notices = [];
    Object.assign(camera, { x:3000, y:1850, zoom:.39, rotation:0 });
    const click = {clientX:120,clientY:100};
    const {x,y} = screenToWorld(click.clientX,click.clientY);
    initInput(canvas,minimap,()=>w,{
      onPlayerCommand: c => orders.push(c), onToast: text => notices.push(text),
    });
    setControlledSide(0);
    const army = [spawnUnit(w,0,'musk',x-150,y), spawnUnit(w,0,'pike',x-125,y)];
    const ship = spawnUnit(w,5,'phantom_ship',x,y+63);
    const press = (button=0, extra={}) => {
      canvas.dispatchEvent(mouseEvent('mousedown',button,{...click,...extra}));
      window.dispatchEvent(mouseEvent('mouseup',button,{...click,...extra}));
    };
    selectEntitiesById(w,army.map(u=>u.id));
    w.time = OPENING_PEACE_SECONDS - 1;
    press();
    assert.equal(orders.length,0);
    assert.match(notices.at(-1),/peace/);
    assert.deepEqual(getSelection(),army);

    w.time = 678;
    window.dispatchEvent(mouseEvent('mousemove',0,click));
    assert.equal(getMovePreview()?.target,ship);
    press();
    canvas.dispatchEvent(mouseEvent('dblclick',0,click));
    assert.equal(orders.length,1);
    assert.ok(army.every(u=>u.orderTarget===ship));
    assert.equal(getInspection(),null);
    assert.deepEqual(getSelection(),army);

    ship.alive = false;
    const hall = createBuilding(5,'town_center',x,y,true,{nation:'pirates'});
    w.buildings.push(hall);
    press();
    press(2);
    press(0,{ctrlKey:true});
    assert.equal(orders.length,4);
    assert.ok(orders.slice(1).every(c=>c.kind==='attack' && c.targetId===hall.id));
    assert.ok(army.every(u=>u.orderTarget===hall));
    press(0,{altKey:true});
    assert.equal(getInspection().entity,hall);
    assert.deepEqual(getSelection(),[]);
    press();
    assert.equal(getInspection().entity,hall);
    assert.equal(orders.length,4);
  } finally {
    Object.assign(camera,previous);
    globalThis.window=oldWindow;
    globalThis.document=oldDocument;
  }
});
