// Physical mounts in rail coordinates, shared with the exhaust and headlamp.
import { getProductionArt } from './art-assets.js';

export const LOCOMOTIVE_ANCHORS = Object.freeze({
  stack: Object.freeze({ along: 34, height: 42 }),
  lamp: Object.freeze({ along: 47, height: 25.5 }),
  cylinders: Object.freeze({ along: 26, across: 9.4, height: 7 }),
});

const TAU = Math.PI * 2;
const FRAME_COUNT = 32;
const COLUMNS = 8;
const TILE_W = 304;
const TILE_H = 366;
const ART_SCALE = 2.5;
const AXLE_CENTRES = [-32, -12, 8];

function point(c, s, along, across, height) {
  return [along * c - across * s, along * s + across * c - height];
}

function line(g, from, to, width, color) {
  g.strokeStyle = color;
  g.lineWidth = width;
  g.beginPath();
  g.moveTo(...from);
  g.lineTo(...to);
  g.stroke();
}

function paintedDrivers(g, c, s, phase, side) {
  for (const axle of AXLE_CENTRES) {
    const [x, y] = point(c, s, axle, side * 7.2, 9.35);
    g.save();
    // A wheel lives in the engine's vertical plane, even on northbound track.
    g.transform(c, s, 0, -1, x, y);
    g.strokeStyle = '#514045';
    g.lineWidth = .89;
    g.beginPath();
    for (let i = 0; i < 14; i++) {
      const a = phase + i * TAU / 14;
      g.moveTo(Math.cos(a) * 1.35, Math.sin(a) * 1.35);
      g.lineTo(Math.cos(a) * 8.55, Math.sin(a) * 8.55);
    }
    g.stroke();
    g.fillStyle = '#4b4443';
    g.beginPath();
    g.arc(0, 0, 8.39, phase + 2.32, phase + 3.96);
    g.closePath();
    g.fill();
    g.restore();
  }
}

function movingRods(g, c, s, phase, side) {
  const sideVisibility = Math.min(1, Math.max(0, (Math.abs(c) - .18) / .4));
  if (!sideVisibility) return;
  g.save();
  g.globalAlpha *= sideVisibility;
  g.lineCap = 'round';
  const across = side * 9.0;
  const dx = Math.cos(phase) * 3.9, dz = Math.sin(phase) * 3.9;
  const pins = AXLE_CENTRES.map(x => point(c, s, x + dx, across, 9.35 + dz));
  line(g, pins[0], pins[2], 1.7, '#343737');
  line(g, pins[0], pins[2], .89, '#a8aaa1');
  const sliderX = -12 + dx + Math.sqrt(30 * 30 - Math.pow(2.35 + dz, 2));
  const slider = point(c, s, sliderX, side * 9.5, 7);
  const cylinder = point(c, s, LOCOMOTIVE_ANCHORS.cylinders.along - 3.7, side * 9.5, 7);
  line(g, slider, cylinder, 1.02, '#b1afa4');
  line(g, pins[1], slider, 1.65, '#565957');
  line(g, pins[1], slider, .72, '#bab9ab');
  for (const [x, y] of pins) {
    g.fillStyle = '#413e37';
    g.beginPath();
    g.arc(x, y, 1.06, 0, TAU);
    g.fill();
    g.fillStyle = '#c3a372';
    g.beginPath();
    g.arc(x - .12, y - .18, .58, 0, TAU);
    g.fill();
  }
  g.restore();
}

// Makes the train legible while the production sheet decodes, or when an
// offline client has the game code cached without its railway art.
function fallback(g, c, s) {
  const p = (along, across, z) => point(c, s, along, across, z);
  function panel(points, color) {
    g.fillStyle = color;
    g.beginPath();
    points.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y));
    g.closePath();
    g.fill();
  }
  for (const x of AXLE_CENTRES) {
    const [px, py] = p(x, c >= 0 ? 7 : -7, 9.35);
    g.save();
    g.transform(c, s, 0, -1, px, py);
    g.strokeStyle = '#484a47';
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(0, 0, 8.65, 0, TAU);
    g.stroke();
    g.restore();
  }
  panel([p(-47,-11,14),p(47,-11,14),p(47,11,14),p(-47,11,14)], '#3f423e');
  g.lineCap = 'round';
  line(g, p(-28,0,23), p(32,0,23), 15, '#812b34');
  line(g, p(27,0,23), p(42,0,23), 15.5, '#292d2c');
  line(g, p(34,0,30), p(34,0,40), 5.3, '#272a28');
  line(g, p(34,0,40), p(34,0,41.4), 7.0, '#a3724c');
  const side = c < 0 ? -10 : 10;
  panel([p(-46,side,15),p(-24,side,15),p(-24,side,34),p(-46,side,34)], '#772c33');
  panel([p(-43,side,25),p(-36,side,25),p(-36,side,32),p(-43,side,32)], '#292d2a');
  panel([p(-34,side,25),p(-26,side,25),p(-26,side,32),p(-34,side,32)], '#657674');
  panel([p(-47,-11,34),p(-23,-11,34),p(-23,11,34),p(-47,11,34)], '#383d3e');
}

export function drawSteamLocomotive(ctx, viewAngle, phase = 0) {
  const index = Math.round(viewAngle * FRAME_COUNT / TAU);
  const frame = (index % FRAME_COUNT + FRAME_COUNT) % FRAME_COUNT;
  const renderedAngle = index * TAU / FRAME_COUNT;
  const c = Math.cos(renderedAngle), s = Math.sin(renderedAngle);
  const nearSide = c < 0 ? -1 : 1;
  // The bottom of a forward-rolling wheel moves back relative to the axle.
  const rotation = -phase;
  const nearPhase = rotation + (nearSide < 0 ? Math.PI / 2 : 0);
  ctx.save();
  // Sub-frame yaw keeps the wheels and buffers pointed down the rail on bends.
  ctx.translate(0, -19);
  ctx.rotate(viewAngle - renderedAngle);
  ctx.translate(0, 19);
  if (Math.abs(c) > .001) {
    paintedDrivers(ctx, c, s, rotation + (nearSide > 0 ? Math.PI / 2 : 0), -nearSide);
    paintedDrivers(ctx, c, s, nearPhase, nearSide);
  }
  const art = getProductionArt('hogwartsLocomotive');
  if (art) {
    ctx.drawImage(art, (frame % COLUMNS) * TILE_W, Math.floor(frame / COLUMNS) * TILE_H,
      TILE_W, TILE_H, -152 / ART_SCALE, -229.5 / ART_SCALE, TILE_W / ART_SCALE, TILE_H / ART_SCALE);
  } else {
    fallback(ctx, c, s);
  }
  movingRods(ctx, c, s, nearPhase, nearSide);
  ctx.restore();
}
