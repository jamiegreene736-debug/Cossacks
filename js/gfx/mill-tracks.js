// Cart traffic wears the meadow between a mill door and each field entrance.
import { getPathObjects } from './path-objects.js';
import { visitPathScenery } from './terrain.js';
import { TRACK_TYPE } from '../railways.js';
import { getProductionArt } from './art-assets.js';
import { fieldAccessPoint } from './field-geometry.js';
import { getHogwartsBuildingFacing, getHogwartsBuildingGroundProfile } from './buildings.js';
import { getHogwartsPavingSite, routeSettlementLane, prepareLane, pointOnLane } from './hogwarts-paving.js';

const stamps = new WeakMap();
const DENSITY = 2;

function obstacle(building, rotation, world) {
  const nation = building.nation || world.sides[building.side]?.nation;
  const profile = nation === 'hogwarts' && getHogwartsBuildingGroundProfile(building);
  if (profile && building.type !== 'farm') {
    const facing = getHogwartsBuildingFacing(building.type, building.rotation, rotation);
    return getHogwartsPavingSite(building, profile, rotation, facing);
  }
  const angle = building.rotation || 0;
  return { center: building, rx: building.w * 0.49 + 4, ry: building.h * 0.46 + 4,
    cos: Math.cos(angle), sin: Math.sin(angle) };
}

export function millTrackPoints(mill, field, world, rotation) {
  const end = fieldAccessPoint(field, mill);
  const millSite = obstacle(mill, rotation, world);
  const start = millSite.mouth || mill;
  const obstructions = getPathObjects(start, end, world.resources, 7, visitPathScenery);
  if (millSite.mouth) obstructions.push(millSite);
  // The eight attached plots sit in a single mill district. Only neighbours
  // within reach of its cart tracks can obstruct these short journeys.
  for (const b of world.buildings) {
    if (!b.alive || b === mill || b === field || b.type === TRACK_TYPE
        || Math.abs(b.x - mill.x) > 285 || Math.abs(b.y - mill.y) > 285) continue;
    if (b.w > 0 && b.h > 0) obstructions.push(obstacle(b, rotation, world));
  }
  const route = routeSettlementLane(start, end, obstructions);
  if (!route) return [];
  return millSite.door ? [millSite.door, ...route] : route;
}

function paintCartTrack(points, field, texture) {
  if (points.length < 2) return null;
  const lane = prepareLane(points);
  const length = lane[lane.length - 1].length;
  if (length < 1) return null;
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const left = Math.floor(Math.min(...xs) - 10), top = Math.floor(Math.min(...ys) - 10);
  const width = Math.ceil(Math.max(...xs) + 10 - left), height = Math.ceil(Math.max(...ys) + 10 - top);
  const canvas = document.createElement('canvas');
  canvas.width = width * DENSITY; canvas.height = height * DENSITY;
  const g = canvas.getContext('2d');
  g.scale(DENSITY, DENSITY); g.translate(-left, -top);
  let seed = field.id || 1;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const samples = [];
  const steps = Math.max(1, Math.ceil(length / 2.5));
  for (let i = 0; i <= steps; i++) {
    const distance = length * i / steps;
    const p = pointOnLane(lane, distance);
    const flare = Math.max(0, 1 - (length - distance) / 14);
    samples.push({ x: p.x, y: p.y, nx: -p.dy, ny: p.dx,
      width: 4.7 + Math.sin(distance / 13 + field.id) * 0.45 + random() * 0.75 + flare * 1.25,
      gauge: 2.65 + Math.sin(distance / 19) * 0.24 });
  }
  // Soft shoulders extend past the irregular border of the compacted ground.
  g.lineJoin = 'round'; g.lineCap = 'round';
  function strip(offset, color, strokeWidth) {
    g.beginPath();
    samples.forEach((p, i) => {
      const d = offset(p);
      const x = p.x + p.nx * d, y = p.y + p.ny * d;
      if (i) g.lineTo(x, y); else g.moveTo(x, y);
    });
    g.lineWidth = strokeWidth; g.strokeStyle = color; g.stroke();
  }
  strip(() => 0, 'rgba(115,99,69,.23)', 12.8);
  g.save(); g.beginPath();
  for (let i = 0; i < samples.length; i++) {
    const p = samples[i], x = p.x - p.nx * p.width, y = p.y - p.ny * p.width;
    if (i) g.lineTo(x, y); else g.moveTo(x, y);
  }
  for (let i = samples.length - 1; i >= 0; i--) {
    const p = samples[i]; g.lineTo(p.x + p.nx * p.width, p.y + p.ny * p.width);
  }
  g.closePath(); g.clip();
  g.fillStyle = 'rgba(147,128,90,.82)'; g.fillRect(left, top, width, height);
  if (texture) {
    g.globalAlpha = 0.34;
    // Anchor the material to the world so adjoining wheelways share its grain.
    const tile = 110;
    for (let y = Math.floor(top / tile) * tile; y < top + height; y += tile) {
      for (let x = Math.floor(left / tile) * tile; x < left + width; x += tile) {
        g.drawImage(texture, x, y, tile, tile);
      }
    }
    g.globalAlpha = 1;
  }
  for (const sign of [-1, 1]) {
    strip(p => sign * p.gauge, 'rgba(82,64,44,.30)', 1.75);
    strip(p => sign * p.gauge - 0.66, 'rgba(222,194,140,.42)', 0.6);
  }
  // Broken grass between the wheels, loose grit on the less-travelled edges.
  for (const p of samples) {
    const offset = (random() - 0.5) * 2.5;
    g.fillStyle = random() < 0.55 ? 'rgba(99,104,64,.5)' : 'rgba(141,138,87,.62)';
    g.fillRect(p.x + p.nx * offset, p.y + p.ny * offset, 0.7 + random() * 1.3, 0.6);
    const edge = (random() < 0.5 ? -1 : 1) * (p.width - random());
    g.fillStyle = random() < 0.5 ? '#8c816a' : '#c1b092';
    g.fillRect(p.x + p.nx * edge, p.y + p.ny * edge, 0.65 + random() * 0.48, 0.48);
  }
  g.restore();
  return { canvas, left, top, width, height };
}

export function drawMillTrack(g, mill, field, world, rotation) {
  const revision = world.navigationVersion || 0;
  const texture = getProductionArt('countryRoad');
  let entry = stamps.get(field);
  if (!entry || entry.mill !== mill || entry.rotation !== rotation || entry.revision !== revision
      || entry.size !== world.buildings.length || entry.texture !== texture
      || entry.fx !== field.x || entry.fy !== field.y || entry.fa !== field.rotation
      || entry.mx !== mill.x || entry.my !== mill.y || entry.ma !== mill.rotation) {
    const stamp = paintCartTrack(millTrackPoints(mill, field, world, rotation), field, texture);
    entry = { stamp, mill, rotation, revision, size: world.buildings.length, texture, fx: field.x,
      fy: field.y, fa: field.rotation, mx: mill.x, my: mill.y, ma: mill.rotation };
    stamps.set(field, entry);
  }
  const s = entry.stamp;
  if (s) g.drawImage(s.canvas, s.left, s.top, s.width, s.height);
}
