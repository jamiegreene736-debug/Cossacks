// Camera-facing facades have a different world-space doorstep at each view.
// The lane meets that surveyed point through a short, outward-facing landing.
import { workshopThresholdStones } from './hogwarts-workshops.js';
import { STATION_STREET_ENTRANCE } from './station-ground.js';

const TAU = Math.PI * 2;
const limit = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

export function getHogwartsPavingSite(building, profile, cameraRotation, mirror = 1) {
  const station = building.type === 'hogwarts_station';
  // The station and its forecourt are physical rail infrastructure. Its facing
  // stays fixed on the map when the player turns the camera.
  const angle = station ? building.rotation || 0 : -cameraRotation;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const point = (x, y) => ({
    x: building.x + cos * x - sin * y,
    y: building.y + sin * x + cos * y,
  });
  const width = station ? building.w : profile.width;
  const depth = station ? 100 : profile.depth;
  const centerX = station ? 0 : profile.centerX * mirror;
  const centerY = station ? 0 : profile.centerY;
  const doorX = station ? STATION_STREET_ENTRANCE.x : profile.doorX * mirror;
  const doorY = station ? STATION_STREET_ENTRANCE.y : profile.doorY;
  const rx = width * 0.5 + 11, ry = depth * 0.5 + 11;
  const vx = (doorX - centerX) / (rx * rx);
  const vy = (doorY - centerY) / (ry * ry);
  const length = Math.hypot(vx, vy);
  const dx = station ? 0 : length ? vx / length : 0;
  const dy = station ? -1 : length ? vy / length : 1;
  let reach = station ? 5 : 7;
  while (((doorX + dx * reach - centerX) / rx) ** 2
    + ((doorY + dy * reach - centerY) / ry) ** 2 < 1.13) reach += 2;
  const door = point(doorX, doorY);
  const mouth = point(doorX + dx * reach, doorY + dy * reach);
  const center = point(centerX, centerY);
  return { station, center, door, mouth, angle, cos, sin, rx, ry, width, depth,
    outward: { x: cos * dx - sin * dy, y: sin * dx + cos * dy } };
}

function ellipsePoint(p, site) {
  const x = p.x - site.center.x, y = p.y - site.center.y;
  return { x: (x * site.cos + y * site.sin) / site.rx, y: (-x * site.sin + y * site.cos) / site.ry };
}

export function cutsFoundation(a, b, site) {
  // Broad phase is important for large towns. Routes are baked once per layout.
  const r = Math.max(site.rx, site.ry);
  if (site.center.x + r < Math.min(a.x, b.x) || site.center.x - r > Math.max(a.x, b.x)
    || site.center.y + r < Math.min(a.y, b.y) || site.center.y - r > Math.max(a.y, b.y)) return false;
  const p = ellipsePoint(a, site), q = ellipsePoint(b, site);
  const dx = q.x - p.x, dy = q.y - p.y;
  const t = limit(-(p.x * dx + p.y * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return (p.x + t * dx) ** 2 + (p.y + t * dy) ** 2 < 1;
}

// Wide painted buildings can touch at one camera bearing while their gameplay
// footprints remain separate. Give the smaller doorway a short side approach.
export function fitHogwartsLanding(site, sites) {
  if (site.station || !sites.some(other => other !== site && cutsFoundation(site.mouth, site.mouth, other))) return;
  const angle = Math.atan2(site.outward.y, site.outward.x);
  let chosen = null;
  for (const offset of [0, 0.35, -0.35, 0.65, -0.65, 1.05, -1.05, 1.45, -1.45]) {
    const nx = Math.cos(angle + offset), ny = Math.sin(angle + offset);
    for (let reach = 10; reach <= 88; reach += 3) {
      const point = { x: site.door.x + nx * reach, y: site.door.y + ny * reach };
      if (sites.some(other => cutsFoundation(point, point, other))) continue;
      const cost = reach + Math.abs(offset) * 13;
      if (!chosen || cost < chosen.cost) chosen = { point, nx, ny, cost };
      break;
    }
  }
  if (chosen) {
    site.mouth = chosen.point;
    site.outward = { x: chosen.nx, y: chosen.ny };
  }
}

function perimeter(site) {
  return Array.from({ length: 10 }, (_, i) => {
    // A chord between adjacent waypoints stays outside the inflated footprint.
    const t = TAU * i / 10, x = Math.cos(t) * site.rx * 1.12, y = Math.sin(t) * site.ry * 1.12;
    return { x: site.center.x + x * site.cos - y * site.sin, y: site.center.y + x * site.sin + y * site.cos };
  });
}

function visibilityRoute(start, end, nearby) {
  const clear = (a, b) => !nearby.some(site => cutsFoundation(a, b, site));
  if (clear(start, end)) return [start, end];
  // Only introduce vertices for obstructions the selected route actually hits.
  // This keeps a lane skirting two houses independent of distant streets.
  const active = new Set(nearby.filter(site => cutsFoundation(start, end, site)));
  for (let pass = 0; pass < 4; pass++) {
    const blockers = [...active];
    const points = [start, end, ...blockers.flatMap(perimeter)];
    const costs = points.map(() => Infinity), prev = points.map(() => -1), done = new Set();
    costs[0] = 0;
    while (done.size < points.length) {
      let next = -1;
      for (let i = 0; i < points.length; i++) {
        if (!done.has(i) && Number.isFinite(costs[i]) && (next < 0 || costs[i] < costs[next])) next = i;
      }
      if (next < 0 || next === 1) break;
      done.add(next);
      for (let j = 1; j < points.length; j++) {
        if (done.has(j) || j === next) continue;
        const cost = costs[next] + distance(points[next], points[j]);
        if (cost >= costs[j] || blockers.some(site => cutsFoundation(points[next], points[j], site))) continue;
        costs[j] = cost; prev[j] = next;
      }
    }
    if (prev[1] < 0) return null;
    const routed = [];
    for (let j = 1; j !== -1; j = prev[j]) routed.unshift(points[j]);
    const count = active.size;
    for (let j = 1; j < routed.length; j++) {
      for (const site of nearby) if (cutsFoundation(routed[j - 1], routed[j], site)) active.add(site);
    }
    if (active.size === count) return routed;
  }
  return null;
}

export function routeSettlementLane(start, end, sites) {
  const padding = 175;
  const nearby = sites.filter(site => {
    const r = Math.max(site.rx, site.ry) + padding;
    return site.center.x >= Math.min(start.x, end.x) - r && site.center.x <= Math.max(start.x, end.x) + r
      && site.center.y >= Math.min(start.y, end.y) - r && site.center.y <= Math.max(start.y, end.y) + r;
  });
  if (nearby.some(site => cutsFoundation(start, start, site) || cutsFoundation(end, end, site))) return null;
  const points = visibilityRoute(start, end, nearby);
  if (!points) return null;
  if (points.length === 2 && distance(start, end) > 75) {
    const span = distance(start, end), dx = end.x - start.x, dy = end.y - start.y;
    const turn = Math.sin((start.x + end.x) * 0.091 + (start.y + end.y) * 0.063) < 0 ? -1 : 1;
    // A slight bow in an open footpath disappears where masonry constrains it.
    for (const amount of [1, -0.72, 0.36]) {
      const bow = Math.min(16, span * 0.048) * turn * amount;
      const curve = Array.from({ length: 13 }, (_, i) => {
        const t = i / 12, shift = Math.sin(t * Math.PI) * bow;
        return { x: start.x + dx * t - dy * shift / span, y: start.y + dy * t + dx * shift / span };
      });
      if (curve.slice(1).every((b, i) => !nearby.some(site => cutsFoundation(curve[i], b, site)))) return curve;
    }
  }
  const smooth = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1], b = points[i], c = points[i + 1];
    const rounding = Math.min(14, distance(a, b) * 0.25, distance(b, c) * 0.25);
    const p = { x: b.x + (a.x - b.x) * rounding / distance(a, b), y: b.y + (a.y - b.y) * rounding / distance(a, b) };
    const q = { x: b.x + (c.x - b.x) * rounding / distance(b, c), y: b.y + (c.y - b.y) * rounding / distance(b, c) };
    smooth.push(p);
    for (const t of [0.25, 0.5, 0.75, 1]) smooth.push({
      x: (1 - t) ** 2 * p.x + 2 * t * (1 - t) * b.x + t * t * q.x,
      y: (1 - t) ** 2 * p.y + 2 * t * (1 - t) * b.y + t * t * q.y,
    });
  }
  smooth.push(points[points.length - 1]);
  // Rounding a clear corner can clip a second obstacle on the inside of the turn.
  return smooth.slice(1).some((b, i) => nearby.some(site => cutsFoundation(smooth[i], b, site)))
    ? points : smooth;
}

const STONES = ['#807b69', '#878171', '#827b6a', '#767768', '#8b8575', '#7c786b', '#8a8170'];
const BRICKS = ['#83665b', '#876b5b', '#817061', '#796353', '#927565', '#8a7562'];

export function prepareLane(points) {
  let length = 0;
  return points.map((p, i) => {
    if (i > 0) length += distance(points[i - 1], p);
    return { ...p, length };
  });
}

export function pointOnLane(samples, requested) {
  let lo = 0, hi = samples.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].length < requested) lo = mid; else hi = mid;
  }
  const a = samples[lo], b = samples[hi], span = b.length - a.length || 1;
  const f = limit((requested - a.length) / span, 0, 1);
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f,
    dx: (b.x - a.x) / span, dy: (b.y - a.y) / span };
}

function roadLine(g, lane, width, color) {
  g.beginPath();
  lane.forEach((point, i) => i ? g.lineTo(point.x, point.y) : g.moveTo(point.x, point.y));
  g.lineWidth = width; g.strokeStyle = color; g.stroke();
}

function sett(g, x0, x1, y0, y1, color, random) {
  const bevel = random(0.35, 0.8);
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(x0 + bevel, y0); g.lineTo(x1 - 0.4, y0 + random(-0.2, 0.15));
  g.lineTo(x1 + 0.15, y0 + bevel); g.lineTo(x1, y1 - bevel);
  g.lineTo(x1 - bevel, y1); g.lineTo(x0 + 0.35, y1 - 0.1);
  g.lineTo(x0, y1 - 0.65); g.lineTo(x0 - 0.1, y0 + bevel);
  g.closePath(); g.fill();
  g.strokeStyle = 'rgba(226,216,183,.23)'; g.lineWidth = 0.44;
  g.beginPath(); g.moveTo(x0 + bevel, y0 + 0.35);
  g.lineTo(x1 - bevel - 0.15, y0 + 0.35); g.stroke();
  if (random() < 0.24) {
    g.fillStyle = 'rgba(49,51,40,.20)';
    g.fillRect(random(x0 + 0.6, x1 - 0.65), random(y0 + 0.6, y1 - 0.6), 0.62, 0.40);
  }
}

export function drawHogwartsLane(g, link, random) {
  const lane = link.lane, length = lane[lane.length - 1].length;
  if (length < 0.5) return;
  const width = link.width;
  g.save(); g.lineCap = 'round'; g.lineJoin = 'round';
  roadLine(g, lane, width + 5, 'rgba(91,77,52,.16)');
  roadLine(g, lane, width + 2.5, 'rgba(90,82,59,.32)');
  roadLine(g, lane, width - 0.4, 'rgba(105,98,78,.89)');
  const rows = Math.max(1, Math.round(length / 3.55)), pitch = length / rows;
  for (let i = 0; i < rows; i++) {
    const p = pointOnLane(lane, (i + 0.5) * pitch);
    g.save(); g.transform(p.dx, p.dy, -p.dy, p.dx, p.x, p.y);
    const edge = width * 0.5 + random(-0.65, 0.45);
    let across = -edge, count = 0;
    while (across < edge - 1.1) {
      const span = count === 0 && i % 2 ? random(2.5, 4.2) : random(4.6, 7.1);
      const next = Math.min(edge, across + span);
      const isEdge = (count === 0 || next === edge) && width >= 16;
      const palette = isEdge && random() < 0.65 ? BRICKS : STONES;
      sett(g, -pitch * 0.47, pitch * 0.44, across + 0.22, next - 0.22,
        palette[Math.floor(random(0, palette.length))], random);
      across = next; count++;
    }
    // The shoulder breaks into individual stones and soil outside the wheelway.
    if (random() < 0.44) {
      const side = random() < 0.5 ? -1 : 1;
      g.fillStyle = random() < 0.5 ? 'rgba(109,108,82,.54)' : 'rgba(136,126,99,.53)';
      g.beginPath(); g.ellipse(random(-1.1, 1), side * (edge + random(0.5, 2.2)), random(0.5, 1.4), 0.5, 0.2, 0, TAU); g.fill();
    }
    g.restore();
  }
  g.restore();
}

export function drawHogwartsForecourt(g, node, random) {
  const site = node.site;
  if (site.station) return;
  const dx = site.outward.x, dy = site.outward.y;
  const reach = distance(site.door, site.mouth);
  // A small area of laid brick at the gate blends into stone setts at the road.
  // Its inner edge overlaps the painted steps, with a scale set by the doorway.
  const workStones = workshopThresholdStones(node.type);
  const half = workStones ? limit(site.width * 0.11, 9, 17) : limit(site.width * 0.205, 10, 29);
  const extent = reach + 4;
  g.save(); g.transform(-dy, dx, dx, dy, site.door.x, site.door.y);
  g.fillStyle = 'rgba(88,77,54,.27)';
  g.beginPath(); g.moveTo(-half + 2, -5); g.lineTo(half - 1, -5);
  g.quadraticCurveTo(half + 3, extent * 0.45, 8, extent + 2);
  g.quadraticCurveTo(0, extent + 4, -8, extent + 2);
  g.quadraticCurveTo(-half - 3, extent * 0.45, -half + 2, -5); g.fill();
  const pitch = 3.45;
  for (let row = 0, y = -4; y < extent; y += pitch, row++) {
    const t = limit((y + 2) / extent, 0, 1);
    const width = half * (1 - t) + 8 * t + 1.3 * Math.sin(Math.PI * t);
    const left = -width + random(-0.8, 0.35), right = width + random(-0.35, 0.8);
    let x = left, count = 0;
    while (x < right - 1.05) {
      const end = Math.min(right, x + (count === 0 && row % 2 ? 3 : random(5.6, 7.9)));
      const palette = t < 0.65 ? workStones || BRICKS : STONES;
      sett(g, x + 0.18, end - 0.18, y + 0.14, Math.min(y + pitch - 0.18, extent + 0.55),
        palette[Math.floor(random(0, palette.length))], random);
      x = end; count++;
    }
  }
  if (node.type === 'mine') {
    // Short iron runners are let into the flagstones where ore tubs leave
    // the painted loading stage. The public lane begins beyond their tips.
    for (const across of [-4.0, 4.0]) {
      g.fillStyle = '#514e45'; g.fillRect(across - 0.75, -3.8, 1.5, reach + 2.8);
      g.fillStyle = '#a3a397'; g.fillRect(across - 0.43, -3.8, 0.45, reach + 2.8);
      for (let y = 1; y < reach - 0.8; y += 7.5) {
        g.fillStyle = '#5c574a'; g.fillRect(across - 1.32, y, 2.64, 0.63);
      }
    }
  }
  g.restore();
}
