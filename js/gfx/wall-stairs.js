// The treads, landings and handrails occupy the same local frame as a guard
// climbing the stair. Only the ground axes rotate; height always projects up.
import { WALL_STAIR_GEOMETRY, WALL_WALK_ELEVATION } from '../fortification-dimensions.js';
import { getProductionArt } from './art-assets.js';

const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
const TAU = Math.PI * 2;

function polygon(g, points, fill) {
  g.beginPath();
  for (const [i, p] of points.entries()) {
    if (i === 0) g.moveTo(p.x, p.y);
    else g.lineTo(p.x, p.y);
  }
  g.closePath();
  g.fillStyle = fill;
  g.fill();
}

function stroke(g, a, b, colour, width) {
  g.strokeStyle = colour;
  g.lineWidth = width;
  g.beginPath();
  g.moveTo(a.x, a.y);
  g.lineTo(b.x, b.y);
  g.stroke();
}

// Apply a piece of the original scanned wall or walkway material to a plane.
// Its UV frame stays plumb on sloping cheek walls, so the block courses remain
// horizontal, while the coping and treads have their own stone grain.
function textured(g, surface, colour, art, uv, opacity, frame = surface) {
  polygon(g, surface, colour);
  if (!art) return;
  const [a, b, , d] = frame;
  const dx = b.x - a.x,
    dy = b.y - a.y,
    ex = d.x - a.x,
    ey = d.y - a.y;
  if (Math.abs(dx * ey - dy * ex) < 0.008) return;
  g.save();
  g.clip();
  g.transform(dx, dy, ex, ey, a.x, a.y);
  const w = art.naturalWidth || art.width,
    h = art.naturalHeight || art.height;
  g.globalAlpha *= opacity;
  g.drawImage(art, uv[0] * w, uv[1] * h, uv[2] * w, uv[3] * h, 0, 0, 1, 1);
  g.restore();
}

function groundShadow(g, axis, normal, width, run) {
  g.save();
  g.transform(axis.x, axis.y, normal.x, normal.y, 2.2, 3);
  g.scale(width * 0.67, run * 0.61);
  const fade = g.createRadialGradient(0, 0, 0.08, 0, 0, 1);
  fade.addColorStop(0, 'rgba(35,36,29,.45)');
  fade.addColorStop(0.67, 'rgba(35,36,29,.31)');
  fade.addColorStop(1, 'rgba(35,36,29,0)');
  g.fillStyle = fade;
  g.fillRect(-1, -1, 2, 2);
  g.restore();
}

// Size each foreground stamp to its actual projected rail or abutment, instead
// of reserving three full fortification-sized canvases per climbing direction.
export function wallStairCoverBounds(axis, normal, layer, landingInset = WALL_STAIR_GEOMETRY.landingInset) {
  const { width, run } = WALL_STAIR_GEOMETRY;
  const half = width / 2;
  const xs = layer === 'head' ? [-half, half] : [layer * (half - 5), layer * (half + 1)];
  const ds = layer === 'head' ? [-run / 2, -run / 2 + landingInset] : [-run / 2, run / 2];
  const points = xs.flatMap((x) =>
    ds.flatMap((d) =>
      [0, WALL_WALK_ELEVATION + 10].map((z) => [x * axis.x + d * normal.x, x * axis.y + d * normal.y - z]),
    ),
  );
  const left = Math.floor(Math.min(...points.map((p) => p[0]))) - 2;
  const top = Math.floor(Math.min(...points.map((p) => p[1]))) - 2;
  const right = Math.ceil(Math.max(...points.map((p) => p[0]))) + 2;
  const bottom = Math.ceil(Math.max(...points.map((p) => p[1]))) + 2;
  return [left, top, right - left, bottom - top];
}

export function drawWallStairMasonry(g, axis, normal, nation, built, layer = null, landingInset = WALL_STAIR_GEOMETRY.landingInset) {
  const { width, run, steps, clearHalfWidth } = WALL_STAIR_GEOMETRY;
  const half = width / 2;
  const foot = run / 2,
    upper = -run / 2;
  const rise = WALL_WALK_ELEVATION / steps;
  const flight = run - landingInset;
  const tread = flight / steps;
  const head = foot - flight;
  const nearSide = axis.y >= 0 ? 1 : -1;
  const nearFoot = normal.y >= 0;
  const masonry = getProductionArt(
    nation === 'ottoman' ? 'ottomanFortificationMasonry' : 'englishFortificationMasonry',
  );
  const paving = getProductionArt('fortificationWalkway');
  const pt = (x, d, z) => ({ x: x * axis.x + d * normal.x, y: x * axis.y + d * normal.y - z });
  const level = (d) => WALL_WALK_ELEVATION * clamp((foot - d) / flight, 0, built);
  const stageDepth = foot - flight * built;
  const at = (side, d, z) => pt(side * half, d, z);

  function platform(from, to, z, seed) {
    for (let i = 0; i < 3; i++) {
      const x1 = -half + (i * width) / 3,
        x2 = x1 + width / 3;
      const top = [pt(x1, from, z), pt(x2, from, z), pt(x2, to, z), pt(x1, to, z)];
      textured(
        g,
        top,
        '#ada791',
        paving,
        [0.16 + seed * 0.06 + i * 0.16, 0.11 + seed * 0.07, 0.11, 0.07],
        0.64,
      );
      if (i) stroke(g, top[0], top[3], 'rgba(51,54,49,.49)', 0.42);
    }
  }

  // The back of the stair is solid all the way to its footing. This face is
  // particularly visible at end-on/rear views and on an unfinished staircase.
  function headWall() {
    const depth = built >= 1 ? upper : stageDepth;
    const height = WALL_WALK_ELEVATION * built;
    const face = [pt(-half, depth, height), pt(half, depth, height), pt(half, depth, 0), pt(-half, depth, 0)];
    textured(g, face, '#6e6c60', masonry, [0.09, 0.13, 0.41, 0.66 * built], 0.63);
    polygon(g, face, 'rgba(40,44,45,.24)');
  }

  function vault(side) {
    const d0 = foot - flight * 0.73,
      hw = 7.5,
      spring = 6.4,
      crown = 9.3;
    const outward = side * (half + 0.05);
    const facePt = (depth, z) => pt(outward, depth, z);
    const arc = (radius, height, a) => facePt(d0 + Math.cos(a) * radius, spring + Math.sin(a) * height);
    const opening = [facePt(d0 + hw, 0.45), facePt(d0 - hw, 0.45)];
    for (let i = 12; i >= 0; i--) opening.push(arc(hw, crown, (i * Math.PI) / 12));
    polygon(g, opening, '#484a43');
    const inner = opening.map((p) => ({ x: p.x - side * axis.x * 1.4, y: p.y - side * axis.y * 1.4 }));
    g.save();
    g.clip();
    const recess = [facePt(d0 - hw, 16.2), facePt(d0 + hw, 16.2), facePt(d0 + hw, 0), facePt(d0 - hw, 0)];
    textured(g, inner, '#4d514e', masonry, [0.42, 0.63, 0.23, 0.23], 0.34, recess);
    polygon(g, inner, 'rgba(42,45,48,.31)');
    g.restore();
    // The recessed return and the narrow separation below its arch cast a
    // shadow even where daylight grazes the lower masonry.
    for (let i = 0; i < 12; i++) {
      stroke(
        g,
        arc(hw - 0.25, crown - 0.25, (i * Math.PI) / 12),
        arc(hw - 0.25, crown - 0.25, ((i + 1) * Math.PI) / 12),
        'rgba(38,39,34,.63)',
        0.65,
      );
    }
    const stoneFrame = [
      facePt(d0 - hw - 3, 19),
      facePt(d0 + hw + 3, 19),
      facePt(d0 + hw + 3, 0),
      facePt(d0 - hw - 3, 0),
    ];
    // Separate voussoirs let the load read across the arch to two square piers.
    for (let i = 0; i < 9; i++) {
      const a = (i * Math.PI) / 9 + 0.014,
        b = ((i + 1) * Math.PI) / 9 - 0.014;
      const key = i === 4 ? 0.7 : 0;
      const stone = [
        arc(hw, crown, a),
        arc(hw, crown, b),
        arc(hw + 1.8, crown + 1.9 + key, b),
        arc(hw + 1.8, crown + 1.9 + key, a),
      ];
      textured(
        g,
        stone,
        ['#968e78', '#b3ab94', '#a09a86'][i % 3],
        paving,
        [0.28, 0.32, 0.19, 0.2],
        0.38,
        stoneFrame,
      );
      stroke(g, stone[0], stone[3], 'rgba(57,56,47,.6)', 0.35);
      stroke(g, stone[2], stone[3], 'rgba(232,222,191,.58)', 0.38);
    }
    for (const sign of [-1, 1]) {
      const inside = d0 + sign * hw,
        outside = d0 + sign * (hw + 2.35);
      const impost = [facePt(inside, 6.4), facePt(outside, 6.4), facePt(outside, 5.65), facePt(inside, 5.65)];
      polygon(g, impost, '#9f9782');
      stroke(g, impost[0], impost[1], 'rgba(225,218,192,.74)', 0.35);
      for (let i = 0; i < 2; i++) {
        const z = i * 3.2 + 0.3,
          d = d0 + sign * hw;
        polygon(
          g,
          [facePt(d, z), facePt(d + sign * 1.85, z), facePt(d + sign * 1.85, z + 2.96), facePt(d, z + 2.96)],
          i ? '#a9a18b' : '#989480',
        );
      }
    }
  }

  function outerFace(side) {
    if (!built || side * axis.y < 0) return;
    const end = built >= 1 ? upper : stageDepth;
    const deep = at(side, end, 0),
      low = at(side, foot, 0);
    const back = at(side, end, level(end)),
      top = built >= 1 ? at(side, head, WALL_WALK_ELEVATION) : back;
    const skin = [at(side, foot, 1.4), top, back, deep, low];
    const frame = [at(side, foot, WALL_WALK_ELEVATION), at(side, end, WALL_WALK_ELEVATION), deep, low];
    textured(g, skin, '#8c8878', masonry, [0.13, 0.12, 0.73, 0.66], 0.76, frame);
    polygon(g, skin, side * axis.x <= 0 ? 'rgba(105,101,79,.06)' : 'rgba(41,50,52,.21)');
    if (built > 0.94 && Math.abs(axis.y) > 0.1) vault(side);
    // Battered plinth, finished with a narrow water-shedding drip course.
    const ledge = side * (half + 0.55);
    const plinth = [
      pt(ledge, foot - tread, 2.3),
      pt(ledge, end, 2.3),
      pt(ledge, end, 0.25),
      pt(ledge, foot - tread, 0.25),
    ];
    textured(g, plinth, '#8c8a79', masonry, [0.12, 0.8, 0.66, 0.036], 0.55);
    stroke(g, plinth[0], plinth[1], 'rgba(217,209,177,.56)', 0.45);
  }

  function step(index) {
    const part = clamp(built * steps - index, 0, 1);
    if (!part) return;
    const front = foot - index * tread,
      back = front - tread;
    const z = (index + part) * rise,
      bottom = index * rise;
    const left = -half + 0.12,
      right = half - 0.12;
    const cuts = index % 3 === 0 ? [left, -5.4, 8.3, right] : [left, index % 3 === 1 ? -1.8 : 5.3, right];
    for (let k = 0; k + 1 < cuts.length; k++) {
      const x1 = cuts[k],
        x2 = cuts[k + 1],
        overhang = 0.38;
      const a = pt(x1, back, z),
        b = pt(x2, back, z),
        c = pt(x2, front + overhang, z);
      const d = pt(x1, front + overhang, z);
      const u = 0.08 + ((9 * index + 4 * k) % 33) * 0.014;
      const v = 0.1 + ((5 * index + k) % 9) * 0.077;
      if (nearFoot) {
        const l = pt(x1, front, bottom - 0.04),
          r = pt(x2, front, bottom - 0.04);
        const bed = [d, c, r, l];
        textured(g, bed, '#747369', masonry, [u, v, (x2 - x1) / 97, 0.047], 0.63);
        const shade = g.createLinearGradient(d.x, d.y, l.x, l.y);
        shade.addColorStop(0, 'rgba(34,40,41,.48)');
        shade.addColorStop(0.55, 'rgba(60,59,53,.12)');
        shade.addColorStop(1, 'rgba(40,43,42,.20)');
        polygon(g, bed, shade);
      }
      textured(
        g,
        [a, b, c, d],
        ['#b4ae98', '#aba995', '#beb69e', '#a7a697'][(index + k) % 4],
        paving,
        [u, v, (x2 - x1) / 102, 0.055],
        0.55,
      );
      const worn = [pt(x1, front - 0.52, z), pt(x2, front - 0.52, z), c, d];
      polygon(g, worn, 'rgba(232,220,183,.27)');
      stroke(g, d, c, 'rgba(237,228,202,.64)', 0.44);
      if (k) stroke(g, a, d, 'rgba(73,73,65,.64)', 0.42);
      if ((index + k) % 4 === 2) {
        const cx = x1 + (x2 - x1) * 0.68;
        polygon(
          g,
          [pt(cx - 0.6, front + 0.38, z), pt(cx + 0.9, front + 0.38, z), pt(cx + 0.16, front - 0.3, z)],
          'rgba(86,86,75,.72)',
        );
      }
    }
  }

  function newel(side, d, z, large) {
    const x = side * (clearHalfWidth + 1.85);
    // The capital is wider than the shaft; all its corners stay out of the
    // clear troop lane. Grounded blocks support both ends of the iron rail.
    function block(halfX, halfD, base, height, fixedShade) {
      const sx = axis.y >= 0 ? 1 : -1,
        sd = normal.y >= 0 ? 1 : -1;
      const a = pt(x - halfX, d - halfD, height),
        b = pt(x + halfX, d - halfD, height);
      const c = pt(x + halfX, d + halfD, height),
        e = pt(x - halfX, d + halfD, height);
      const xA = pt(x + sx * halfX, d - halfD, height),
        xB = pt(x + sx * halfX, d + halfD, height);
      const dA = pt(x - halfX, d + sd * halfD, height),
        dB = pt(x + halfX, d + sd * halfD, height);
      textured(
        g,
        [xA, xB, pt(x + sx * halfX, d + halfD, base), pt(x + sx * halfX, d - halfD, base)],
        fixedShade ? '#777667' : '#888573',
        masonry,
        [0.42, 0.41, 0.038, 0.065],
        0.36,
      );
      textured(
        g,
        [dA, dB, pt(x + halfX, d + sd * halfD, base), pt(x - halfX, d + sd * halfD, base)],
        fixedShade ? '#9e9680' : '#aaa18b',
        masonry,
        [0.56, 0.39, 0.045, 0.09],
        0.34,
      );
      textured(g, [a, b, c, e], fixedShade ? '#bbb49d' : '#b8af97', paving, [0.57, 0.34, 0.065, 0.06], 0.48);
      stroke(g, a, b, 'rgba(242,232,199,.65)', 0.33);
    }
    const h = large ? 7.5 : 6.5;
    block(1.95, 2.0, z, z + 1.45, false);
    block(1.51, 1.55, z + 1.4, z + h - 0.95, false);
    block(1.92, 1.9, z + h - 1.25, z + h - 0.62, true);
    block(2.03, 2.02, z + h - 0.65, z + h, true);
  }

  function edging(side) {
    const x = side * (half - 1.5);
    const low = 0.9;
    const n = steps;
    for (let j = 0; j < n; j++) {
      const index = nearFoot ? n - 1 - j : j;
      const f = index / n,
        e = Math.min((index + 1) / n, built);
      if (f >= e) continue;
      const d0 = foot - f * flight,
        d1 = foot - e * flight;
      const z0 = f * WALL_WALK_ELEVATION + low,
        z1 = e * WALL_WALK_ELEVATION + low;
      const out = x + side * 1.54,
        inside = x - side * 1.52;
      const top = [
        pt(inside, d0, z0 + 1.15),
        pt(inside, d1, z1 + 1.15),
        pt(out, d1, z1 + 1.15),
        pt(out, d0, z0 + 1.15),
      ];
      polygon(g, [top[2], top[3], pt(out, d0, z0 - 0.55), pt(out, d1, z1 - 0.55)], '#8d8774');
      polygon(g, [top[0], top[1], pt(inside, d1, z1 - 0.55), pt(inside, d0, z0 - 0.55)], '#a39b84');
      textured(g, top, '#b6af98', paving, [0.14 + (index % 4) * 0.12, 0.62, 0.06, 0.035], 0.42);
      stroke(g, top[0], top[1], 'rgba(246,230,195,.55)', 0.39);
      stroke(g, top[0], top[3], 'rgba(69,71,63,.57)', 0.48);
    }
    if (built < 0.99) return;
    const railX = side * (clearHalfWidth + 1.85);
    const lowerD = foot - 2.1,
      upperD = head + 1.65;
    const iron = '#454b48';
    const light = '#93958a';
    const ends = [pt(railX, lowerD, level(lowerD) + 7.6), pt(railX, upperD, level(upperD) + 7.6)];
    for (const fraction of [0.25, 0.5, 0.75]) {
      const d = lowerD + (upperD - lowerD) * fraction,
        z = level(d);
      const base = pt(railX, d, z + 1.7),
        cap = pt(railX, d, z + 7.55);
      stroke(g, base, cap, iron, 0.9);
      stroke(g, { x: base.x - 0.17, y: base.y }, { x: cap.x - 0.17, y: cap.y }, light, 0.23);
      const collar = pt(railX, d, z + 2.4);
      g.fillStyle = '#535950';
      g.beginPath();
      g.ellipse(collar.x, collar.y, 0.79, 0.42, 0, 0, TAU);
      g.fill();
    }
    stroke(g, ends[0], ends[1], iron, 1.13);
    stroke(
      g,
      { x: ends[0].x - 0.08, y: ends[0].y - 0.27 },
      { x: ends[1].x - 0.08, y: ends[1].y - 0.27 },
      light,
      0.35,
    );
    for (const d of nearFoot ? [upperD, lowerD] : [lowerD, upperD]) newel(side, d, level(d), d === upperD);
  }

  if (layer === 'head') {
    if (!nearFoot) {
      headWall();
      platform(upper, head, WALL_WALK_ELEVATION, 3);
    }
    return;
  }
  if (layer === -1 || layer === 1) {
    edging(layer);
    return;
  }
  groundShadow(g, axis, normal, width, run);
  platform(foot, foot + 3.8, 0.16, 0);
  if (!built) return;
  if (nearFoot) headWall();
  outerFace(nearSide);
  edging(-nearSide);
  if (nearFoot && built >= 1) platform(upper, head, WALL_WALK_ELEVATION, 3);
  for (let j = 0; j < steps; j++) step(nearFoot ? steps - 1 - j : j);
  if (!nearFoot) {
    headWall();
    if (built >= 1) platform(upper, head, WALL_WALK_ELEVATION, 3);
  }
  edging(nearSide);
}
