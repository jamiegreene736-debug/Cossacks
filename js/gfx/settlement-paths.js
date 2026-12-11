import { drawSettlementLantern, drawLanternGround } from './settlement-lantern.js';
export { drawSettlementLantern };
import { getWorkshopYard, workshopGroundLayer } from './hogwarts-workshops.js';
import { getPathObjects } from './path-objects.js';
import { clearCastleScenery, visitPathScenery } from './terrain.js';
import { fortificationAxis, gateGroundDrums } from '../fortifications.js';
import { screenVectorToWorld } from '../camera.js';
import { BUILDING_TYPES, WORLD } from '../config.js';
import {
  drawBuildingCourtyard, castleCourtRadius, getBuildingPresentation, getHogwartsBuildingGroundProfile, getHogwartsBuildingFacing,
} from './buildings.js';
import {
  getHogwartsPavingSite, fitHogwartsLanding, cutsFoundation, routeSettlementLane, prepareLane, pointOnLane, drawHogwartsLane, drawHogwartsForecourt,
} from './hogwarts-paving.js';

const PATHABLE_TYPES = new Set(Object.keys(BUILDING_TYPES).filter(type => (
  type !== 'farm'
  && type !== 'wall'
  && type !== 'gate'
  && type !== 'wall_stairs'
  && !BUILDING_TYPES[type].fortification
  && !BUILDING_TYPES[type].rail
  && !type.startsWith('hogwarts_station')
)));
PATHABLE_TYPES.add('hogwarts_station');
const MIN_PATH_RADIUS = 42;
const BASE_PATH_WIDTH = 34;
const MAX_LINK_DISTANCE = 760;
const LANTERN_INTERVAL = 178;
const LANTERN_EDGE_OFFSET = 42;

const TILE_SIZE = 512;
const MAX_TILES = 72;
const tiles = new Map();
let groundLayers = [];
let groundRevision = 0;
let cachedSignature = '';
let cachedLanterns = [];
let cachedCourtyards = [];

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function hashString(text) {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function seeded(seed) {
  let value = seed >>> 0;
  return (min = 0, max = 1) => {
    value = Math.imul(value ^ (value >>> 15), 1 | value);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    const t = ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    return min + (max - min) * t;
  };
}

function mix(a, b, t) {
  const ax = parseInt(a.slice(1, 3), 16);
  const ay = parseInt(a.slice(3, 5), 16);
  const az = parseInt(a.slice(5, 7), 16);
  const bx = parseInt(b.slice(1, 3), 16);
  const by = parseInt(b.slice(3, 5), 16);
  const bz = parseInt(b.slice(5, 7), 16);
  const hex = n => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0');
  return `#${hex(ax + (bx - ax) * t)}${hex(ay + (by - ay) * t)}${hex(az + (bz - az) * t)}`;
}

function rgba(hex, alpha) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

export function getSettlementPathNodes(buildings = [], sides = [], rotation = 0) {
  return buildings
    .filter(building => (
      building?.alive
      && building.complete
      && PATHABLE_TYPES.has(building.type)
      && BUILDING_TYPES[building.type]
    ))
    .map(building => {
      const def = BUILDING_TYPES[building.type];
      const nation = building.nation || sides[building.side]?.nation || '';
      const presentation = getBuildingPresentation(building.type, def, nation);
      const rx = Math.max(MIN_PATH_RADIUS, presentation.apronRx || def.w * 0.9);
      const ry = Math.max(MIN_PATH_RADIUS * 0.55, presentation.apronRy || def.h * 0.58);
      const station = building.type === 'hogwarts_station';
      const isHogwarts = nation === 'hogwarts' || station;
      const profile = isHogwarts && (getHogwartsBuildingGroundProfile(building) || {
        width: presentation.displayArtWidth * 0.85, depth: def.h * 0.7, centerX: 0, centerY: def.h * 0.12,
        doorX: 0, doorY: def.h * 0.44,
      });
      const site = isHogwarts ? getHogwartsPavingSite(building, profile, rotation,
        getHogwartsBuildingFacing(building.type, building.rotation, rotation)) : null;
      // Courtyard dimensions and the foundation offset are painted in view
      // space. Register both in world space before routing roads to the rim.
      const offset = screenVectorToWorld({ rotation }, 0, presentation.pavingCenterY);
      return {
        site,
        id: building.id,
        type: building.type,
        nation,
        side: building.side,
        x: site ? site.center.x : building.x + offset.x,
        y: site ? site.center.y : building.y + offset.y,
        pavingAngle: site ? site.angle : -rotation,
        placementRotation: building.rotation || 0,
        obstacleX: building.x,
        obstacleY: building.y,
        rx: site ? site.rx : rx,
        ry: site ? site.ry : ry,
        obstacleRadius: Math.max(def.w, def.h, rx) * 0.72 + BASE_PATH_WIDTH,
      };
    })
    .sort((a, b) => (a.side - b.side) || (a.id - b.id));
}

function edgeKey(a, b) {
  return a.id < b.id ? `${a.id}:${b.id}` : `${b.id}:${a.id}`;
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function endpointOnPaving(node, toward, blockers) {
  const dx = toward.x - node.x;
  const dy = toward.y - node.y;
  const angle = Math.atan2(dy, dx);
  const overshoot = BASE_PATH_WIDTH * 0.55;
  // If a deposit abuts the plaza, leave from the nearest clear edge instead.
  for (const offset of [0, 0.35, -0.35, 0.7, -0.7, 1.1, -1.1, 1.6, -1.6, 2.3, -2.3, Math.PI]) {
    const ux = Math.cos(angle + offset), uy = Math.sin(angle + offset);
    const radius = 1 / Math.hypot(Math.cos(angle + offset - node.pavingAngle) / node.rx,
      Math.sin(angle + offset - node.pavingAngle) / node.ry);
    const point = { x: node.x + ux * Math.max(10, radius - overshoot),
      y: node.y + uy * Math.max(8, radius - overshoot * 0.55) };
    if (!blockers.some(site => cutsFoundation(point, point, site))) return point;
  }
  return null;
}

function circleSite(center, radius) {
  return { center, rx: radius, ry: radius, cos: 1, sin: 0 };
}

export function buildSettlementPathNetwork(buildings = [], sides = [], rotation = 0, resources = [], visitScenery) {
  const nodes = getSettlementPathNodes(buildings, sides, rotation);
  if (nodes.length < 2 && !nodes[0]?.site) return { nodes, links: [] };
  const sites = nodes.map(node => node.site || {
    center: { x: node.x, y: node.y }, cos: Math.cos(node.pavingAngle), sin: Math.sin(node.pavingAngle),
    rx: node.rx, ry: node.ry, nodeId: node.id,
  });
  for (const b of buildings) {
    const def = BUILDING_TYPES[b?.type];
    if (!b?.alive || !def || def.rail) continue;
    if (b.type === 'gate' && b.complete) {
      for (const drum of gateGroundDrums(b, { buildings, sides })) sites.push(circleSite(drum, drum.radius));
      continue;
    }
    if (b.complete && PATHABLE_TYPES.has(b.type)) continue;
    const axis = def.fortification || def.wallAttachment
      ? fortificationAxis(b.orientation) : { x: Math.cos(b.rotation || 0), y: Math.sin(b.rotation || 0) };
    sites.push({ center: b, cos: axis.x, sin: axis.y,
      rx: (b.w || def.w) / Math.SQRT2 + 7, ry: (b.h || def.h) / Math.SQRT2 + 7 });
  }
  for (const node of nodes) {
    if (node.site) {
      const objects = getPathObjects(node, node, resources, 11, visitScenery);
      fitHogwartsLanding(node.site, sites.concat(objects));
    }
  }
  const candidates = [];
  for (let left = 0; left < nodes.length; left++) {
    for (let right = left + 1; right < nodes.length; right++) {
      const a = nodes[left], b = nodes[right];
      if (a.side !== b.side) continue;
      const span = distance(a, b);
      if (span <= MAX_LINK_DISTANCE) candidates.push({ a, b, distance: span });
    }
  }
  candidates.sort((a, b) => a.distance - b.distance);

  const parent = new Map(nodes.map(node => [node.id, node.id]));
  const find = id => {
    let root = parent.get(id);
    while (root !== parent.get(root)) root = parent.get(root);
    let cur = id;
    while (cur !== root) {
      const next = parent.get(cur);
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };
  const attempted = new Set();
  const links = [];
  const addLink = candidate => {
    const key = edgeKey(candidate.a, candidate.b);
    if (attempted.has(key)) return false;
    attempted.add(key);
    const { a, b } = candidate;
    const hogwarts = Boolean(a.site || b.site);
    const major = ['town_center', 'castle', 'school', 'hogwarts_station'];
    const width = hogwarts ? (major.includes(a.type) || major.includes(b.type) ? 17 : 14) : BASE_PATH_WIDTH;
    const clearance = width * 0.5 + 4;
    const objectSites = getPathObjects(a, b, resources, clearance, visitScenery);
    const blockers = [...objectSites];
    for (const site of sites) {
      if (site.nodeId === a.id || site.nodeId === b.id) continue;
      // Registered Hogwarts landings already include a shoulder around the foundation.
      blockers.push(hogwarts ? site : { ...site, rx: site.rx + clearance, ry: site.ry + clearance });
    }
    const start = a.site?.mouth || endpointOnPaving(a, b, blockers);
    const end = b.site?.mouth || endpointOnPaving(b, a, blockers);
    if (!start || !end) return false;
    const routed = routeSettlementLane(start, end, blockers);
    if (!routed) return false;
    links.push({ key, a: a.id, b: b.id, start, end, width, lane: prepareLane(routed),
      nation: hogwarts ? 'hogwarts' : a.nation, objectSites });
    return true;
  };

  for (const candidate of candidates) {
    if (find(candidate.a.id) === find(candidate.b.id)) continue;
    if (addLink(candidate)) parent.set(find(candidate.a.id), find(candidate.b.id));
  }
  for (const node of nodes) {
    // A garden gate needs a single walk. Public plazas can complete a circuit.
    if (node.site && !['town_center', 'marketplace', 'school', 'castle'].includes(node.type)) continue;
    const current = links.filter(link => link.a === node.id || link.b === node.id).length;
    if (current >= 2) continue;
    const candidate = candidates.find(entry => (
      (entry.a.id === node.id || entry.b.id === node.id) && !attempted.has(edgeKey(entry.a, entry.b))
    ));
    if (candidate) addLink(candidate);
  }
  return { nodes, links };
}

function networkSignature(world) {
  let key = '';
  for (const b of world?.buildings || []) {
    if (b.alive && !BUILDING_TYPES[b.type]?.rail) {
      key += `|${b.id}:${b.type}:${b.side}:${b.nation || world.sides?.[b.side]?.nation || ''}:${b.x}:${b.y}:${b.rotation || 0}:${b.visualVariant ?? b.id}:${b.complete ? 1 : 0}:${b.orientation || 0}:${b.w}:${b.h}:${b.millId ?? ''}:${b.fieldSlot ?? ''}`;
    }
  }
  for (const r of world?.resources || []) {
    if (r.alive && r.amount > 0) key += `|r${r.id}:${r.x}:${r.y}:${r.radius}`;
  }
  return key;
}

function isInsideNodeApron(x, y, node, margin = 16) {
  const dx = x - node.x;
  const dy = y - node.y;
  const rx = node.rx + margin;
  const ry = node.ry + margin * 0.58;
  const c = Math.cos(node.pavingAngle), s = Math.sin(node.pavingAngle);
  return ((dx * c + dy * s) / rx) ** 2 + ((dy * c - dx * s) / ry) ** 2 <= 1;
}

function isTooCloseToStructure(x, y, node, margin = 22) {
  const radius = Math.max(node.rx, node.obstacleRadius * 0.62) + margin;
  return Math.hypot(x - node.obstacleX, y - node.obstacleY) <= radius;
}

function lanternCandidate(link, nodes, t, side, index) {
  const point = pointOnLane(link.lane, t * link.lane.at(-1).length);
  const tangent = { x: point.dx, y: point.dy };
  const normal = { x: -tangent.y, y: tangent.x };
  const offset = (link.width * 0.5 + (link.nation === 'hogwarts' ? 7 : LANTERN_EDGE_OFFSET)) * side;
  const x = point.x + normal.x * offset;
  const y = point.y + normal.y * offset;
  const foot = { x, y };
  const tooClose = link.objectSites.some(site => cutsFoundation(foot, foot, site)) || nodes.some(node => {
    if (!node.site) return isInsideNodeApron(x, y, node, 20) || isTooCloseToStructure(x, y, node, 8);
    const dx = x - node.x, dy = y - node.y, s = node.site;
    return ((dx * s.cos + dy * s.sin) / (s.rx + 3)) ** 2 + ((-dx * s.sin + dy * s.cos) / (s.ry + 3)) ** 2 <= 1;
  });
  return {
    key: `${link.key}:lantern:${index}`,
    linkKey: link.key,
    x,
    y,
    baseX: point.x,
    baseY: point.y,
    tangent,
    side,
    t,
    tooClose,
  };
}

export function buildSettlementLanterns(network) {
  const nodes = network?.nodes || [];
  const lanterns = [];
  for (const link of network?.links || []) {
    const length = link.lane.at(-1).length;
    if (link.nation === 'hogwarts' && length < 60) continue;
    const count = Math.max(1, Math.floor((length - 72) / LANTERN_INTERVAL));
    const startSide = hashString(link.key) % 2 === 0 ? 1 : -1;
    for (let index = 0; index < count; index++) {
      const t = clamp((index + 1) / (count + 1), 0.14, 0.86);
      const primarySide = startSide * (index % 2 === 0 ? 1 : -1);
      let candidate = lanternCandidate(link, nodes, t, primarySide, index);
      if (candidate.tooClose) {
        const flipped = lanternCandidate(link, nodes, t, -primarySide, index);
        if (!flipped.tooClose) candidate = flipped;
      }
      if (candidate.tooClose) continue;
      lanterns.push({
        ...candidate,
        tooClose: undefined,
        nation: link.nation,
        height: (link.nation === 'hogwarts' ? 31 : 49) + (hashString(`${candidate.key}:height`) % 7),
        flamePhase: (hashString(candidate.key) % 6283) / 1000,
      });
    }
  }
  return lanterns;
}

function drawPathStroke(g, link, width) {
  g.beginPath();
  g.moveTo(link.start.x, link.start.y);
  for (const point of link.lane.slice(1)) g.lineTo(point.x, point.y);
  g.lineWidth = width;
  g.lineCap = 'butt';
  g.lineJoin = 'round';
  g.stroke();
}

function drawCobblestonePath(g, link) {
  const seed = hashString(link.key);
  const rnd = seeded(seed);
  const width = link.width;
  g.save();
  g.strokeStyle = 'rgba(83,66,46,.28)';
  drawPathStroke(g, link, width + 7);
  g.strokeStyle = '#81735c';
  drawPathStroke(g, link, width + 1);
  g.strokeStyle = '#635e50';
  drawPathStroke(g, link, width - 3);

  const length = link.lane.at(-1).length;
  const edge = sign => link.lane.map(sample => {
    const p = pointOnLane(link.lane, sample.length);
    return { x: p.x - p.dy * width * 0.5 * sign, y: p.y + p.dx * width * 0.5 * sign };
  });
  const outline = [...edge(1), ...edge(-1).reverse()];
  g.beginPath();
  g.moveTo(outline[0].x, outline[0].y);
  for (const point of outline.slice(1)) g.lineTo(point.x, point.y);
  g.closePath();
  g.clip();

  const palette = ['#787466', '#8e846e', '#716d61', '#837a68', '#918b78', '#787366'];
  const count = Math.max(1, Math.ceil(length / 6.4));
  const rowHeight = length / count;
  for (let row = 0; row < count; row++) {
    const p = pointOnLane(link.lane, (row + 0.5) * rowHeight);
    g.save();
    g.translate(p.x, p.y);
    g.rotate(Math.atan2(p.dy, p.dx));
    // Broken bond: successive rows of setts stagger by half a stone.
    let across = -width * 0.5 - (row % 2) * 4.2;
    while (across < width * 0.5) {
      const span = rnd(6.5, 10.5);
      const x = -rowHeight * 0.45 + rnd(-0.21, 0.21);
      const y = across + 0.4;
      const h = rowHeight * 0.88, w = span - 0.7;
      const shoulder = Math.abs(across + span * 0.5) / (width * 0.5);
      const stone = palette[Math.floor(rnd(0, palette.length))];
      g.fillStyle = mix(stone, '#685a44', shoulder * 0.19);
      g.beginPath();
      g.moveTo(x + 0.8, y); g.lineTo(x + h - 0.7, y + 0.2);
      g.lineTo(x + h, y + 0.8); g.lineTo(x + h - 0.3, y + w - 0.5);
      g.lineTo(x + h - 1.2, y + w); g.lineTo(x + 0.6, y + w - 0.2);
      g.lineTo(x, y + w - 1); g.lineTo(x + 0.2, y + 0.7);
      g.closePath(); g.fill();
      g.strokeStyle = rgba(mix(stone, '#efe5c5', 0.49), 0.54);
      g.lineWidth = 0.62;
      g.beginPath(); g.moveTo(x + 0.7, y + w - 1.1);
      g.lineTo(x + 0.6, y + 1); g.lineTo(x + h - 1.2, y + 0.7); g.stroke();
      across += span;
    }
    g.restore();
  }
  g.restore();
}

function groundLayer(points, margin, draw) {
  return {
    left: Math.min(...points.map(p => p.x)) - margin,
    right: Math.max(...points.map(p => p.x)) + margin,
    top: Math.min(...points.map(p => p.y)) - margin,
    bottom: Math.max(...points.map(p => p.y)) + margin,
    draw,
  };
}

function clearTiles() {
  for (const tile of tiles.values()) {
    if (tile) tile.width = tile.height = 1;
  }
  tiles.clear();
}

export function settlementGroundRevision(world, rotation) {
  const signature = networkSignature(world) + '|' + rotation;
  if (signature === cachedSignature) return groundRevision;
  cachedSignature = signature;
  clearTiles();
  const courts = [];
  for (const b of world.buildings) {
    const radius = b.alive && castleCourtRadius(b, world.sides);
    if (radius) courts.push({ x: b.x, y: b.y, radius });
  }
  clearCastleScenery(courts, world.trains);
  const network = buildSettlementPathNetwork(world.buildings, world.sides, rotation, world.resources, visitPathScenery);
  cachedCourtyards = network.nodes.filter(node => !node.site);
  cachedLanterns = buildSettlementLanterns(network);
  groundLayers = [];
  for (const node of network.nodes) {
    const yard = getWorkshopYard(node);
    if (yard) groundLayers.push(groundLayer([yard], yard.radius,
      workshopGroundLayer(yard, seeded(hashString(node.type + node.id)))));
  }
  for (const link of network.links) {
    const points = link.lane;
    groundLayers.push(groundLayer(points, link.width * 0.5 + 6, g => {
      if (link.nation === 'hogwarts') drawHogwartsLane(g, link, seeded(hashString(link.key)));
      else drawCobblestonePath(g, link);
    }));
  }
  for (const node of network.nodes) {
    if (!node.site || node.site.station) continue;
    groundLayers.push(groundLayer([node.site.door, node.site.mouth], 34,
      g => drawHogwartsForecourt(g, node, seeded(hashString(node.type + node.id)))));
  }
  for (const light of cachedLanterns) {
    groundLayers.push(groundLayer([light], 34,
      g => drawLanternGround(g, light)));
  }
  return ++groundRevision;
}

function groundTile(x, y) {
  const key = x + ',' + y;
  if (tiles.has(key)) {
    const tile = tiles.get(key);
    tiles.delete(key); tiles.set(key, tile);
    return tile;
  }
  const left = x * TILE_SIZE, top = y * TILE_SIZE;
  const layers = groundLayers.filter(layer => layer.left <= left + TILE_SIZE + 1 && layer.right >= left - 1
    && layer.top <= top + TILE_SIZE + 1 && layer.bottom >= top - 1);
  let tile = null;
  if (layers.length) {
    tile = document.createElement('canvas');
    tile.width = tile.height = TILE_SIZE + 2;
    const g = tile.getContext('2d');
    g.translate(1 - left, 1 - top);
    for (const layer of layers) layer.draw(g);
  }
  tiles.set(key, tile);
  if (tiles.size > MAX_TILES) {
    const oldest = tiles.keys().next().value;
    const old = tiles.get(oldest);
    if (old) old.width = old.height = 1;
    tiles.delete(oldest);
  }
  return tile;
}

export function resetSettlementPathCache() {
  clearTiles();
  cachedSignature = '';
  cachedLanterns = [];
  cachedCourtyards = [];
  groundLayers = [];
}

export function drawSettlementPaths(ctx, world, visibleWorld, rotation = 0) {
  if (!ctx || !world) return;
  settlementGroundRevision(world, rotation);
  const left = Math.max(0, Math.floor(visibleWorld?.left ?? 0));
  const top = Math.max(0, Math.floor(visibleWorld?.top ?? 0));
  const right = Math.min(WORLD.w, Math.ceil(visibleWorld?.right ?? WORLD.w));
  const bottom = Math.min(WORLD.h, Math.ceil(visibleWorld?.bottom ?? WORLD.h));
  for (let y = Math.floor(top / TILE_SIZE); y < Math.ceil(bottom / TILE_SIZE); y++) {
    for (let x = Math.floor(left / TILE_SIZE); x < Math.ceil(right / TILE_SIZE); x++) {
      const tile = groundTile(x, y);
      if (tile) ctx.drawImage(tile, 1, 1, TILE_SIZE, TILE_SIZE, x * TILE_SIZE, y * TILE_SIZE, TILE_SIZE, TILE_SIZE);
    }
  }
  for (const node of cachedCourtyards) {
    const extentY = node.pavingAngle ? Math.max(node.rx, node.ry) : node.ry;
    if (node.x + node.rx * 1.3 >= left && node.x - node.rx * 1.3 <= right
      && node.y + extentY * 1.3 >= top && node.y - extentY * 1.3 <= bottom) {
      drawBuildingCourtyard(ctx, node);
    }
  }
}

export function getVisibleSettlementLanterns(world, visibleWorld, rotation = 0) {
  if (!world) return [];
  settlementGroundRevision(world, rotation);
  const left = visibleWorld?.left ?? 0;
  const right = visibleWorld?.right ?? WORLD.w;
  const top = visibleWorld?.top ?? 0;
  const bottom = visibleWorld?.bottom ?? WORLD.h;
  return cachedLanterns
    .filter(lantern => lantern.x >= left - 64 && lantern.x <= right + 64
      && lantern.y >= top - 86 && lantern.y <= bottom + 86);
}

export function drawSettlementLanterns(ctx, world, visibleWorld, time = 0) {
  if (!ctx) return;
  const lanterns = getVisibleSettlementLanterns(world, visibleWorld);
  lanterns.sort((a, b) => a.y - b.y);
  for (const lantern of lanterns) drawSettlementLantern(ctx, lantern, time);
}
