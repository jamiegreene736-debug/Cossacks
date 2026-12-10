// Ground-plane shadows for the whole visible curtain. Every silhouette in a
// layer is filled together so adjoining sockets and bends never darken twice.
import { GATE_ARCH, GATE_GALLERY, gatehouseDrums } from './gatehouse-geometry.js';
import {
  fortificationFrame, GATE_WALK_ELEVATION, getGateOpenProgress,
  isWallSegmentType, stairLandingLength, WALL_STAIR_GEOMETRY, WALL_WALK_ELEVATION,
} from '../fortifications.js';

// The terrain lighting points from the northwest. These offsets are fixed in
// world coordinates, so shadows turn with the map while the masonry stays upright.
const GATE_STEPS = 10; // Same hinge poses as the gatehouse sprite.
const LIGHT_X = 0.64 * 0.55;
const LIGHT_Y = 0.77 * 0.55 * 0.75;
const LAYERS = [
  { rise: 1.07, spread: 3.2, ink: 'rgba(29,35,47,0.045)' },
  { rise: 1.00, spread: 1.5, ink: 'rgba(29,35,47,0.075)' },
  { rise: 0.92, spread: 0.20, ink: 'rgba(26,32,43,0.13)' },
  { rise: 0.13, spread: 1.00, ink: 'rgba(29,27,29,0.15)' },
];

const partCache = new WeakMap();
let previous = [], current = [], combined = [];

function rectangle(left, right, back, front) {
  return [[left, back], [right, back], [right, front], [left, front]];
}

// Silhouette of a convex footprint extruded along the ground projection of
// the sunlight. Its outline follows each original or projected edge in order.
function cast(path, frame, contour, height, minAlong = -Infinity, maxAlong = Infinity) {
  const { axis, normal } = frame;
  const da = height * (LIGHT_X * axis.x + LIGHT_Y * axis.y);
  const db = height * (LIGHT_X * normal.x + LIGHT_Y * normal.y);
  const outside = contour.map(([a, b], i) => {
    const [nextA, nextB] = contour[(i + 1) % contour.length];
    return (nextA - a) * db - (nextB - b) * da < 0;
  });
  let first = true;
  function vertex(a, b, projected) {
    const along = Math.max(minAlong, Math.min(maxAlong, a + (projected ? da : 0)));
    const across = b + (projected ? db : 0);
    const x = frame.x + axis.x * along + normal.x * across;
    const y = frame.y + axis.y * along + normal.y * across;
    if (first) { path.moveTo(x, y); first = false; }
    else path.lineTo(x, y);
  }
  for (let i = 0; i < contour.length; i++) {
    const [a, b] = contour[i];
    const prev = outside[(i + contour.length - 1) % contour.length];
    vertex(a, b, prev);
    if (prev !== outside[i]) vertex(a, b, outside[i]);
  }
  path.closePath();
}

// The silhouette is the convex hull of the round foundation, projected eaves
// and projected roof finial. The eaves do not extrude to the tip as a cylinder.
function drumShadow(path, frame, drum, rise, spread, lo, hi) {
  const points = [];
  const add = (x, y, height) => {
    const dx = x + LIGHT_X * height * rise, dy = y + LIGHT_Y * height * rise;
    points.push([drum.along + dx * frame.axis.x + dy * frame.axis.y,
      drum.across + dx * frame.normal.x + dy * frame.normal.y]);
  };
  const tip = drum.height - drum.footOffset;
  for (let i = 0; i < 20; i++) {
    const a = i * Math.PI / 10;
    const cosine = Math.cos(a);
    const x = cosine * (drum.width * 0.45 + spread);
    const y = Math.sin(a) * (drum.footOffset + spread);
    add(cosine * (drum.baseRadius + spread), y, 0);
    add(x, y, tip - drum.roofHeight);
  }
  add(0, 0, tip);
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const chain = ordered => {
    const result = [];
    for (const p of ordered) {
      while (result.length >= 2 && cross(result[result.length - 2], result[result.length - 1], p) <= 0) result.pop();
      result.push(p);
    }
    result.pop();
    return result;
  };
  const lower = chain(points);
  cast(path, frame, lower.concat(chain(points.reverse())), 0, lo, hi);
}

function buildPart(building, gateStep, interiorSide) {
  const { type, x, y, orientation, w } = building;
  const frame = fortificationFrame(type, x, y, orientation, 0, w);
  const length = frame.halfLength, thick = frame.halfThickness;
  const open = gateStep / GATE_STEPS, gate = type === 'gate';
  const aperture = Math.min(GATE_ARCH.clear, length * 0.65);
  const drums = gate ? gatehouseDrums(length, thick, interiorSide) : [];
  const paths = LAYERS.map(({ rise, spread }) => {
    const path = new Path2D();
    const halfDepth = thick + spread;
    if (type === 'wall_stairs') {
      const { steps, run } = WALL_STAIR_GEOMETRY;
      const side = building.stairSide || 1;
      const flight = run - stairLandingLength(building);
      for (let i = 0; i < steps; i++) {
        const a = side * (run / 2 - flight * i / steps);
        const b = i === steps - 1 ? -side * run / 2 : a - side * flight / steps;
        cast(path, frame, rectangle(-length - spread, length + spread,
          Math.min(a, b) - spread, Math.max(a, b) + spread), WALL_WALK_ELEVATION * (i + 1) / steps * rise);
      }
      return path;
    }
    if (!gate) {
      cast(path, frame, rectangle(-length - spread, length + spread, -halfDepth, halfDepth),
        WALL_WALK_ELEVATION * rise);
      // Taller merlons break the trailing silhouette without imprinting seams
      // at the joins between adjacent sections of wall.
      const count = Math.max(1, Math.round(length * 2 / 22));
      const pitch = length * 2 / count;
      const outer = -interiorSide;
      const edge = outer * (thick - 1);
      for (let i = 0; i < count; i++) {
        const a = -length + (i + 0.24) * pitch;
        cast(path, frame, rectangle(a, a + pitch * 0.48, edge - 2, edge + 2),
          (WALL_WALK_ELEVATION + 26) * rise);
      }
      return path;
    }

    for (const sign of [-1, 1]) {
      // The piers support the arch; its middle has no ground contact. Keep
      // daylight through the passage even at angles where a projected pier
      // would otherwise turn the whole aperture into a dark slab.
      const inner = aperture - spread * 0.55;
      const outer = length + spread;
      const lo = sign > 0 ? aperture * 0.53 : -Infinity;
      const hi = sign < 0 ? -aperture * 0.53 : Infinity;
      cast(path, frame, rectangle(sign > 0 ? inner : -outer, sign > 0 ? outer : -inner,
        -halfDepth, halfDepth), WALL_WALK_ELEVATION * rise, lo, hi);
      drumShadow(path, frame, drums[sign < 0 ? 0 : 1], rise, spread, lo, hi);

      // The hinged leaf narrows as it folds back into the passage. Its contact
      // sits on the threshold when shut; at full opening only the piers remain.
      if (gateStep < GATE_STEPS) {
        const tip = aperture * (1 - Math.cos(open * Math.PI / 2));
        const recess = Math.sin(open * Math.PI / 2) * aperture;
        for (const end of [-1, 1]) {
          const hinge = end * (thick - 2.6), free = hinge - end * recess;
          const leaf = [[sign * tip, free - 0.8], [sign * aperture, hinge - 0.8],
            [sign * aperture, hinge + 0.8], [sign * tip, free + 0.8]];
          cast(path, frame, sign < 0 ? leaf.reverse() : leaf, (GATE_ARCH.spring + 2) * rise);
        }
      }
    }
    // The elevated lintel casts a separate strip beyond the threshold. It
    // joins the pier silhouettes there without adding contact under the arch.
    if (rise > 0.2) {
      const da = GATE_WALK_ELEVATION * rise * (LIGHT_X * frame.axis.x + LIGHT_Y * frame.axis.y);
      const db = GATE_WALK_ELEVATION * rise * (LIGHT_X * frame.normal.x + LIGHT_Y * frame.normal.y);
      const edge = db + (db < 0 ? -1 : 1) * halfDepth * 0.79;
      const beam = 2.7 + spread;
      cast(path, frame, rectangle(da - aperture - 2, da + aperture + 2, edge - beam, edge + beam), 0);

      // Project just the elevated lookout roof. Extruding it from the
      // ground would fill the open gate with a solid rectangle of shadow.
      const roof = GATE_GALLERY;
      const height = (GATE_WALK_ELEVATION + 6.3 + roof.eave) * rise;
      const roofAlong = height * (LIGHT_X * frame.axis.x + LIGHT_Y * frame.axis.y);
      const roofAcross = -interiorSide * (thick + roof.outset)
        + height * (LIGHT_X * frame.normal.x + LIGHT_Y * frame.normal.y);
      cast(path, frame, rectangle(roofAlong - roof.halfLength, roofAlong + roof.halfLength,
        roofAcross - roof.halfDepth, roofAcross + roof.halfDepth), 0);
    }
    return path;
  });
  return { x, y, orientation, w, type, gateStep, interiorSide, paths };
}

export function drawFortificationGroundShadows(g, visibleBuildings, time, getInteriorSide) {
  if (typeof Path2D === 'undefined') return;
  current.length = 0;
  let changed = false;
  for (const b of visibleBuildings) {
    if (!b.alive || !b.complete || (!isWallSegmentType(b.type) && b.type !== 'gate' && b.type !== 'wall_stairs')
      || !Number.isFinite(b.x) || !Number.isFinite(b.y)) continue;
    const step = b.type === 'gate' ? Math.round(getGateOpenProgress(b, time) * GATE_STEPS) : 0;
    const interiorSide = b.type === 'wall_stairs' ? b.stairSide || 1
      : getInteriorSide ? getInteriorSide(b) : 1;
    let part = partCache.get(b);
    if (!part || part.x !== b.x || part.y !== b.y || part.w !== b.w
      || part.orientation !== b.orientation || part.type !== b.type || part.gateStep !== step
      || part.interiorSide !== interiorSide) {
      part = buildPart(b, step, interiorSide);
      partCache.set(b, part);
    }
    if (part !== previous[current.length]) changed = true;
    current.push(part);
  }
  if (changed || current.length !== previous.length) {
    combined = current.length ? LAYERS.map((_, i) => {
      const path = new Path2D();
      for (const part of current) path.addPath(part.paths[i]);
      return path;
    }) : [];
    const swap = previous; previous = current; current = swap;
  }
  if (!combined.length) return;
  g.save();
  for (let i = 0; i < combined.length; i++) {
    g.fillStyle = LAYERS[i].ink;
    g.fill(combined[i]);
  }
  g.restore();
}
