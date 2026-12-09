import assert from 'node:assert/strict';
import test from 'node:test';

import { createBuilding } from '../js/economy.js';
import { getBuildingPresentation, getProductionBuildingVisibleSize, getHogwartsBuildingGroundProfile, getHogwartsBuildingFacing } from '../js/gfx/buildings.js';
import { getWorkshopYard } from '../js/gfx/hogwarts-workshops.js';
import { STATION_STREET_ENTRANCE } from '../js/gfx/station-ground.js';
import {
  buildSettlementPathNetwork,
  buildSettlementLanterns,
  getSettlementPathNodes,
} from '../js/gfx/settlement-paths.js';

test('settlement path network connects every ordinary completed village building on a side', () => {
  const buildings = [
    createBuilding(0, 'town_center', 1200, 1200, true),
    createBuilding(0, 'house', 1540, 1100, true),
    createBuilding(0, 'mill', 1810, 1320, true),
    createBuilding(0, 'barracks', 1460, 1660, true),
    createBuilding(0, 'stable', 2050, 1680, true),
  ];

  const network = buildSettlementPathNetwork(buildings);
  const touched = new Set(network.links.flatMap(link => [link.a, link.b]));

  assert.equal(network.nodes.length, buildings.length);
  assert.equal(touched.size, buildings.length);
  assert.ok(network.links.length >= buildings.length - 1);
  assert.equal(new Set(network.links.map(link => link.key)).size, network.links.length);
});

test('path endpoints overlap courtyard edges so there are no visual gaps', () => {
  const buildings = [
    createBuilding(0, 'town_center', 1600, 1500, true),
    createBuilding(0, 'house', 2040, 1500, true),
  ];

  const network = buildSettlementPathNetwork(buildings);
  assert.equal(network.links.length, 1);
  const [link] = network.links;
  const start = network.nodes.find(node => node.id === link.a);
  const end = network.nodes.find(node => node.id === link.b);

  const startDistance = Math.hypot(link.start.x - start.x, link.start.y - start.y);
  const endDistance = Math.hypot(link.end.x - end.x, link.end.y - end.y);

  assert.ok(startDistance < start.rx, 'path starts slightly inside the first brick circle edge');
  assert.ok(startDistance > start.rx * 0.52, 'path does not disappear under the building center');
  assert.ok(endDistance < end.rx, 'path ends slightly inside the second brick circle edge');
  assert.ok(endDistance > end.rx * 0.52, 'path reaches the second circle perimeter');
});

test('British courtyards keep their centre, width and road joins through camera turns', () => {
  const buildings = [
    createBuilding(0, 'town_center', 1500, 1500, true, { nation: 'england' }),
    createBuilding(0, 'dairy_barn', 1950, 1550, true, { nation: 'england' }),
  ];
  for (const angle of [Math.PI, 3 * Math.PI / 2, 0, Math.PI / 2, Math.PI]) {
    const network = buildSettlementPathNetwork(buildings, [], angle);
    assert.equal(network.links.length, 1);
    const [link] = network.links;
    for (const node of network.nodes) {
      const building = buildings.find(b => b.id === node.id);
      const dx = node.x - building.x, dy = node.y - building.y;
      const cos = Math.cos(angle), sin = Math.sin(angle);
      const presentation = getBuildingPresentation(node.type, undefined, 'england');
      assert.ok(Math.abs(cos * dx - sin * dy) < 1e-7);
      assert.ok(Math.abs(sin * dx + cos * dy - presentation.pavingCenterY) < 1e-7);
      assert.ok(Math.abs(Math.cos(node.pavingAngle + angle) - 1) < 1e-7);
      const join = link.a === node.id ? link.start : link.end;
      const x = join.x - node.x, y = join.y - node.y;
      const radius = Math.hypot((cos * x - sin * y) / node.rx, (sin * x + cos * y) / node.ry);
      assert.ok(radius < 1 && radius > 0.6, 'road meets the visible rim');
    }
  }
});

test('path routing excludes farms, fortifications, incomplete buildings and enemy villages', () => {
  const completeHouse = createBuilding(0, 'house', 1000, 1000, true);
  const completeMill = createBuilding(0, 'mill', 1320, 1060, true);
  const incomplete = createBuilding(0, 'barracks', 1500, 1180, false);
  const farm = createBuilding(0, 'farm', 1150, 1280, true);
  const wall = createBuilding(0, 'wall', 1220, 910, true, { orientation: 'horizontal' });
  const gate = createBuilding(0, 'gate', 1420, 910, true, { orientation: 'horizontal' });
  const enemyHouse = createBuilding(1, 'house', 1680, 1160, true);

  const nodes = getSettlementPathNodes([
    completeHouse, completeMill, incomplete, farm, wall, gate, enemyHouse,
  ]);
  const playerNodes = nodes.filter(node => node.side === 0);
  const network = buildSettlementPathNetwork([
    completeHouse, completeMill, incomplete, farm, wall, gate, enemyHouse,
  ]);

  assert.deepEqual(playerNodes.map(node => node.type).sort(), ['house', 'mill']);
  assert.equal(network.links.length, 1);
  assert.ok(network.links.every(link => (
    [completeHouse.id, completeMill.id].includes(link.a)
    && [completeHouse.id, completeMill.id].includes(link.b)
  )));
});

test('settlement lanes keep deterministic, curved approaches', () => {
  const left = createBuilding(0, 'house', 1000, 1400, true);
  const blocker = createBuilding(0, 'foundry', 1320, 1400, true);
  const right = createBuilding(0, 'barracks', 1640, 1400, true);
  const lower = createBuilding(0, 'stable', 1320, 1780, true);

  const first = buildSettlementPathNetwork([left, blocker, right, lower]);
  const second = buildSettlementPathNetwork([left, blocker, right, lower]);

  assert.deepEqual(second, first);
  assert.ok(first.links.some(link => link.lane.slice(1, -1).some(control => (
    Math.abs(control.y - ((first.nodes.find(node => node.id === link.a).y
      + first.nodes.find(node => node.id === link.b).y) * 0.5)) > 20
  ))), 'at least one generated path should have a visible organic bend');
});

test('lantern posts are generated for every path segment and alternate off the walking surface', () => {
  const buildings = [
    createBuilding(0, 'town_center', 1200, 1200, true),
    createBuilding(0, 'house', 1540, 1100, true),
    createBuilding(0, 'mill', 1810, 1320, true),
    createBuilding(0, 'barracks', 1460, 1660, true),
    createBuilding(0, 'stable', 2050, 1680, true),
  ];

  const network = buildSettlementPathNetwork(buildings);
  const lanterns = buildSettlementLanterns(network);
  const litLinks = new Set(lanterns.map(lantern => lantern.linkKey));

  assert.ok(lanterns.length >= network.links.length);
  assert.equal(litLinks.size, network.links.length);
  assert.ok(lanterns.every(lantern => Math.hypot(lantern.x - lantern.baseX, lantern.y - lantern.baseY) > 58));
  assert.ok(lanterns.some(lantern => lantern.side > 0));
  assert.ok(lanterns.some(lantern => lantern.side < 0));
});

test('lantern posts avoid brick foundation circles and remain deterministic', () => {
  const buildings = [
    createBuilding(0, 'town_center', 1600, 1500, true),
    createBuilding(0, 'house', 1900, 1500, true),
    createBuilding(0, 'foundry', 2200, 1510, true),
    createBuilding(0, 'stable', 1900, 1830, true),
  ];
  const network = buildSettlementPathNetwork(buildings);
  const first = buildSettlementLanterns(network);
  const second = buildSettlementLanterns(network);

  assert.deepEqual(second, first);
  assert.ok(first.length > 0);
  for (const lantern of first) {
    for (const node of network.nodes) {
      const dx = lantern.x - node.x;
      const dy = lantern.y - node.y;
      const rx = node.rx + 12;
      const ry = node.ry + 7;
      assert.ok((dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) > 1,
        `${lantern.key} should not sit inside ${node.type} brick circle`);
    }
  }
});

test('lanes approach facing plazas from between their endpoints', () => {
  const market = createBuilding(0, 'marketplace', 500, 500, true);
  const cottage = createBuilding(0, 'house', 800, 500, true);
  const [link] = buildSettlementPathNetwork([market, cottage]).links;
  const dx = link.end.x - link.start.x, dy = link.end.y - link.start.y;
  const len2 = dx * dx + dy * dy;
  for (const control of link.lane.slice(1, -1)) {
    const along = ((control.x - link.start.x) * dx + (control.y - link.start.y) * dy) / len2;
    assert.ok(along > 0 && along < 1, 'a tight corner cannot fold the lane back across its endpoint');
  }
});

test('courtyards of legacy buildings inherit their faction from the side', () => {
  const house = createBuilding(1, 'house', 500, 500, true);
  const [node] = getSettlementPathNodes([house], [{ nation: 'england' }, { nation: 'starwars' }]);
  assert.equal(node.nation, 'starwars');
});

test('each Hogwarts house variant meets its painted threshold at every camera bearing', () => {
  const house = createBuilding(0, 'house', 310, 270, true, { nation: 'hogwarts' });
  house.rotation = Math.PI / 2;
  for (const visualVariant of [0, 1, 2]) {
    house.visualVariant = visualVariant;
    const profile = getHogwartsBuildingGroundProfile(house);
    for (const rotation of [0, Math.PI / 2, Math.PI, 3 * Math.PI / 2]) {
      const [node] = getSettlementPathNodes([house], [], rotation);
      const dx = node.site.door.x - house.x, dy = node.site.door.y - house.y;
      const facing = getHogwartsBuildingFacing(house.type, house.rotation, rotation);
      assert.ok(Math.abs(dx * Math.cos(rotation) - dy * Math.sin(rotation) - facing * profile.doorX) < 1e-6);
      assert.ok(Math.abs(dx * Math.sin(rotation) + dy * Math.cos(rotation) - profile.doorY) < 1e-6);
    }
  }
});

test('the Hogwarts barracks street reaches the gap between the two practice-yard piers', () => {
  const hall = createBuilding(0, 'barracks', 460, 610, true, { nation: 'hogwarts' });
  const visible = getProductionBuildingVisibleSize('barracks', 'hogwarts', 1536, 1024);
  const profile = getHogwartsBuildingGroundProfile(hall);
  // The open sill in the 1536 × 1024 painting runs diagonally from
  // (207, 891) to (355, 932). Project the live road end back into the art.
  for (const angle of [0, Math.PI / 2, Math.PI, 3 * Math.PI / 2]) {
    const [node] = getSettlementPathNodes([hall], [], angle);
    const dx = node.site.door.x - hall.x, dy = node.site.door.y - hall.y;
    const facing = getHogwartsBuildingFacing(hall.type, hall.rotation, angle);
    const x = 1536 * (0.5 + (dx * Math.cos(angle) - dy * Math.sin(angle)) / (visible.width * facing));
    const y = 1024 * (profile.baseV + (dx * Math.sin(angle) + dy * Math.cos(angle)) / visible.height);
    assert.ok(x > 220 && x < 345);
    assert.ok(Math.abs(y - (891 + (x - 207) * 41 / 148)) < 11);
  }
});

test('streets curve around a field while staying connected to both registered entrances', () => {
  const cottage = createBuilding(0, 'house', 400, 500, true, { nation: 'hogwarts' });
  const tower = createBuilding(0, 'tower', 750, 500, true, { nation: 'hogwarts' });
  const farm = createBuilding(0, 'farm', 565, 520, true, { nation: 'hogwarts' });
  const network = buildSettlementPathNetwork([cottage, farm, tower]);
  assert.equal(network.links.length, 1);
  const [path] = network.links;
  assert.equal(path.nation, 'hogwarts');
  const [a, b] = [path.a, path.b].map(id => network.nodes.find(node => node.id === id).site);
  assert.deepEqual(path.start, a.mouth);
  assert.deepEqual(path.end, b.mouth);
  for (let i = 1; i < path.lane.length; i++) {
    const p = path.lane[i - 1], q = path.lane[i];
    for (let j = 0; j <= 10; j++) {
      const x = p.x + (q.x - p.x) * j / 10, y = p.y + (q.y - p.y) * j / 10;
      assert.ok(((x - farm.x) / (farm.w * 0.5)) ** 2 + ((y - farm.y) / (farm.h * 0.5)) ** 2 > 1);
    }
  }
});

test('station streets meet the rotated landside forecourt independently of the camera', () => {
  const station = createBuilding(0, 'hogwarts_station', 920, 850, true, { nation: 'hogwarts', rotation: Math.PI / 2 });
  const house = createBuilding(0, 'house', 1300, 805, true, { nation: 'hogwarts' });
  const worksite = createBuilding(0, 'hogwarts_station_constructor', 820, 680, false, { nation: 'hogwarts' });
  const track = createBuilding(0, 'hogwarts_track', 880, 850, true, { nation: 'hogwarts' });
  for (const camera of [0, Math.PI / 2, Math.PI, 3 * Math.PI / 2]) {
    const graph = buildSettlementPathNetwork([station, house, worksite, track], [], camera);
    assert.equal(graph.nodes.length, 2);
    assert.equal(graph.links.length, 1);
    const site = graph.nodes.find(node => node.type === station.type).site;
    assert.equal(site.door.x, station.x - STATION_STREET_ENTRANCE.y);
    assert.equal(site.door.y, station.y + STATION_STREET_ENTRANCE.x);
    assert.ok(site.mouth.x > site.door.x);
  }
});

test('wide projected school bases leave side approaches for adjacent cottages', () => {
  const buildings = Array.from({ length: 60 }, (_, i) => ({
    ...createBuilding(0, i % 8 ? 'house' : 'school', 200 + i % 15 * 170,
      300 + Math.floor(i / 15) * 130, true, { nation: 'hogwarts' }), id: i + 1,
  }));
  const graph = buildSettlementPathNetwork(buildings, [], Math.PI / 2);
  const reachable = new Set([buildings[0].id]);
  let count;
  do {
    count = reachable.size;
    for (const { a, b } of graph.links) {
      if (reachable.has(a) || reachable.has(b)) { reachable.add(a); reachable.add(b); }
    }
  } while (reachable.size > count);
  assert.equal(reachable.size, buildings.length);
});


test('Hogwarts workshop yards stay on the map as doors turn toward the camera', () => {
  for (const type of ['foundry', 'mine', 'lumber_camp', 'stable']) {
    const building = createBuilding(0, type, 1100, 1300, true, { nation: 'hogwarts', rotation: 0.73 });
    const [first] = getSettlementPathNodes([building], [], 0);
    const yard = getWorkshopYard(first);
    assert.equal(yard.angle, building.rotation);
    for (const rotation of [Math.PI / 2, Math.PI, 3 * Math.PI / 2]) {
      const [node] = getSettlementPathNodes([building], [], rotation);
      assert.deepEqual(getWorkshopYard(node), yard);
      assert.notDeepEqual(node.site.door, first.site.door);
    }
    const [otherNation] = getSettlementPathNodes([{ ...building, nation: 'england' }]);
    assert.equal(getWorkshopYard(otherNation), null);
  }
});

test('the town hall to fortress road clears the full width of deposits and scenery', () => {
  const buildings = [createBuilding(0, 'town_center', 650, 800, true),
    createBuilding(0, 'castle', 1370, 890, true)];
  const ore = { id: 4, x: 970, y: 862, radius: 46, amount: 500, alive: true };
  const tree = { x: 1050, y: 818, reach: 30 };
  const network = buildSettlementPathNetwork(buildings, [], 0, [ore], (_, visit) => visit(tree));
  const [road] = network.links;
  for (const lamp of buildSettlementLanterns(network)) {
    assert.ok(Math.hypot(lamp.x - ore.x, lamp.y - ore.y) > ore.radius * 1.12 + 4);
    assert.ok(Math.hypot(lamp.x - tree.x, lamp.y - tree.y) > tree.reach + 4);
  }
  assert.ok(road);
  for (let i = 1; i < road.lane.length; i++) {
    const a = road.lane[i - 1], b = road.lane[i];
    for (const [center, radius] of [[ore, ore.radius * 1.12], [tree, tree.reach]]) {
      const dx = b.x - a.x, dy = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((center.x - a.x) * dx + (center.y - a.y) * dy) / (dx * dx + dy * dy)));
      assert.ok(Math.hypot(a.x + t * dx - center.x, a.y + t * dy - center.y) >= radius + road.width / 2 + 3.5);
    }
  }
  const open = buildSettlementPathNetwork(buildings);
  const depleted = buildSettlementPathNetwork(buildings, [], 0, [{ ...ore, amount: 0 }]);
  assert.deepEqual(depleted.links, open.links);
  assert.notDeepEqual(road.lane, open.links[0].lane);
});
