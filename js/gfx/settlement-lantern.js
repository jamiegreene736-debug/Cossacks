import { getProductionArt } from './art-assets.js';

// The metalwork and glass are shared high-resolution stamps. Only the oil
// flame and the light inside the front pane change with simulation time.
const STAMP = { width: 62, height: 61, footX: 31, footY: 57, resolution: 5 };
const stamps = new Map();
const TAU = Math.PI * 2;

function fill(g, outline, paint) {
  g.fillStyle = paint;
  g.fill(new Path2D(outline));
}

function gradient(g, x1, y1, x2, y2, stops) {
  const paint = g.createLinearGradient(x1, y1, x2, y2);
  for (const [position, color] of stops) paint.addColorStop(position, color);
  return paint;
}

function drawTimber(g) {
  const wood = gradient(g, -2.5, 0, 2.4, 0, [
    [0, '#322b23'], [.16, '#726044'], [.33, '#8c7653'], [.56, '#625039'], [.6, '#51422e'], [1, '#332b24'],
  ]);
  fill(g, 'M-2.65 0 L-2.15 -52.7 L.75 -54 L2.25 -52.5 L2.4 -.5 L.2 .7 Z', wood);
  fill(g, 'M-1.25 -45 Q-.55 -36 -1.25 -28 T-1.4 -11 Q-.45 -24 -.55 -31 Z', '#554633');
  fill(g, 'M.3 -41 Q-.3 -23 .35 -19 L.4 -5 Q.9 -20 .3 -41Z', '#4b3e31');
  const steel = gradient(g, -2.8, 0, 2.8, 0, [
    [0, '#343736'], [.25, '#838071'], [.5, '#515349'], [1, '#2b2c27'],
  ]);
  fill(g, 'M-2.7 -.1 L-2.55 -5.6 L.3 -5 L2.55 -5.8 L2.75 -.4 L.2 .8 Z', steel);
  for (const y of [-51, -44]) {
    g.fillStyle = steel;
    g.fillRect(-2.5, y, 5, 1.6);
  }
  // Forged bracket and curved brace meet at the eye above the vent.
  fill(g, 'M1.2 -50.2 Q6 -54.8 13 -52.7 Q16 -51.8 14.6 -48.8 L13.4 -48.8 Q14.2 -51.3 12.5 -51.5 Q6.7 -52.8 1.2 -48.3Z', steel);
  fill(g, 'M1.6 -44 Q5.6 -44.8 7.4 -48.6 Q8.1 -50.7 10.9 -51.8 L8.7 -51.8 Q6.7 -51.1 6 -49 Q4.9 -46.8 1.8 -46Z', '#3b3a30');
  g.strokeStyle = '#655f4d';
  g.lineWidth = .65;
  g.beginPath();
  g.ellipse(14, -48.5, .92, 1.65, .1, 0, TAU);
  g.stroke();
}

function drawIronPost(g) {
  const metal = gradient(g, -2.4, 0, 2.4, 0, [
    [0, '#242925'], [.2, '#62695f'], [.36, '#888b76'], [.5, '#565d52'], [.76, '#373e36'], [1, '#232724'],
  ]);
  fill(g, 'M-3.8 0 L-3.8 -1.1 L-2.65 -2 L-2.15 -7 Q-2.15 -8.4 -1.4 -9.5 L-.9 -28 L-1.65 -29.5 L-1.6 -31 L1.6 -31 L1.65 -29.5 L.9 -28 L1.4 -9.5 Q2.15 -8.4 2.15 -7 L2.65 -2 L3.8 -1.1 L3.8 0 Q0 1.3 -3.8 0Z', metal);
  g.fillStyle = '#747667';
  g.fillRect(-.64, -27.6, .3, 17.4);
  for (const [y, width] of [[-2.3, 6.1], [-8.8, 4.4], [-10.1, 3.3], [-28.7, 3.4]]) {
    g.fillStyle = '#353b33';
    g.fillRect(-width / 2, y, width, 1.1);
    g.fillStyle = '#999782';
    g.fillRect(-width / 2 + .3, y, width * .55, .32);
  }
}

function drawHousing(g) {
  // Local origin is the wick. Leave the middle pane clear for the live flame.
  const brass = gradient(g, -6, 0, 6, 1, [
    [0, '#34332c'], [.18, '#696149'], [.33, '#a28c5f'], [.48, '#665b46'], [.77, '#534935'], [1, '#2b2b25'],
  ]);
  const glow = g.createRadialGradient(0, -3, 1, 0, -3, 15);
  glow.addColorStop(0, 'rgba(255,170,68,.28)');
  glow.addColorStop(.5, 'rgba(254,161,57,.12)');
  glow.addColorStop(1, 'rgba(244,151,62,0)');
  g.fillStyle = glow;
  g.fillRect(-15, -18, 30, 30);

  fill(g, 'M-6.8 -9.1 L-.9 -10 L6.6 -9 L4.35 1.65 L.9 3.25 L-4.65 1.85Z', brass);
  const glass = gradient(g, 0, -9.2, 1.8, 2.3, [
    [0, '#67533f'], [.18, '#9c7141'], [.56, '#e6a644'], [.82, '#ffca63'], [1, '#ab7138'],
  ]);
  fill(g, 'M-3.35 -8.65 L4.8 -8.35 L3.26 1.4 L-2.65 1.05Z', glass);
  fill(g, 'M-6.12 -8.5 L-3.94 -8.78 L-3.14 .98 L-4.22 1.25Z', '#997d52');
  fill(g, 'M5.36 -8.4 L6.03 -8.65 L4.01 1.15 L3.76 1.28Z', '#9a6435');
  fill(g, 'M-2.98 -7.77 L-2.13 -7.7 L-2.72 -3.6Z M-5.78 -7.8 L-5.27 -7.95 L-4.78 -4.15Z', '#ddd0a0');

  // Pressed reservoir, burner cup and charred wick.
  fill(g, 'M-4.65 1.25 Q-.4 2.75 4.5 1.3 L4.35 2.4 L1.55 4.1 L-1.35 4.1 L-4.3 2.55Z', brass);
  fill(g, 'M-4.6 1.15 Q-.2 2.55 4.5 1.18 L4.4 1.78 Q-.3 3.05 -4.55 1.73Z', '#a28b5e');
  fill(g, 'M-2.25 1.33 Q-2.15 .13 -1.15 -.05 L-.95 -.65 L1.1 -.65 L1.3 -.05 Q2.25 .2 2.45 1.55Z', '#78522f');
  g.fillStyle = '#3f3023';
  g.fillRect(-.42, -1.2, .84, .8);

  // Folded copper roof, its overhanging lip and a perforated chimney.
  fill(g, 'M-7.5 -9 L-7.45 -10.15 Q-4.2 -11.2 -2 -14.1 L2 -14.1 Q3.75 -11.5 7.3 -10.1 L7.25 -9 L4.8 -8.5 L-3.75 -8.95Z', brass);
  fill(g, 'M-7.2 -10.2 Q-4 -11.5 -1.8 -13.9 L-.35 -14 L-3.55 -10.2Z', '#8c8a71');
  fill(g, 'M-3.55 -10.2 L-.35 -14 L1.42 -14 Q2.5 -11.7 4.9 -9.74Z', '#676a59');
  fill(g, 'M-7.5 -10.1 L-3.65 -10.44 L7.3 -10.05 L4.9 -9.63 L-3.65 -9.9 L-7.5 -9.65Z', '#a09774');
  fill(g, 'M-2.1 -13.9 L-1.85 -16.15 L-2.25 -16.4 L-2.25 -16.95 Q0 -17.85 2.1 -16.9 L2.1 -16.4 L1.7 -16.15 L1.9 -13.9Z', brass);
  g.fillStyle = '#39352c';
  for (const x of [-1.24, -.22, .81]) g.fillRect(x, -15.86, .52, 1.25);
}

function lampStamp(iron, direction) {
  const key = iron ? 'iron' : direction;
  if (stamps.has(key)) return stamps.get(key);
  const canvas = document.createElement('canvas');
  canvas.width = STAMP.width * STAMP.resolution;
  canvas.height = STAMP.height * STAMP.resolution;
  const g = canvas.getContext('2d');
  g.scale(STAMP.resolution, STAMP.resolution);
  g.translate(STAMP.footX, STAMP.footY);
  const wickX = iron ? 0 : direction * 14;
  const wickY = iron ? -34.7 : -30;
  if (iron) drawIronPost(g);
  else {
    g.save();
    g.scale(direction, 1);
    drawTimber(g);
    g.restore();
  }
  g.translate(wickX, wickY);
  drawHousing(g);
  const stamp = { canvas, wickX, wickY };
  stamps.set(key, stamp);
  return stamp;
}

function drawFlame(g, time, phase) {
  const flutter = Math.sin(time * 8.3 + phase);
  const lean = .58 * Math.sin(time * 4.6 + phase) + .24 * flutter;
  const height = 5.45 + .62 * flutter + .27 * Math.sin(time * 13.7 - phase);
  g.fillStyle = 'rgba(255,190,69,.24)';
  g.beginPath();
  g.ellipse(.1, -3.55, 2.6 + .15 * flutter, 3.6, -.06, 0, TAU);
  g.fill();
  g.fillStyle = '#ffab35';
  g.beginPath();
  g.moveTo(0, -.7);
  g.bezierCurveTo(-2.95, -1.6, -.9 + lean, -4.2, lean, -1.1 - height);
  g.bezierCurveTo(lean + .25, -4.8, 2.25, -3.45, 1.32, -1.85);
  g.quadraticCurveTo(.85, -.95, 0, -.7);
  g.fill();
  g.fillStyle = '#fff1a8';
  g.beginPath();
  g.moveTo(0, -.95);
  g.bezierCurveTo(-1.65, -1.73, -.37, -3.45, lean * .6, -height + .05);
  g.bezierCurveTo(.2, -3.55, 1.93, -2.08, 0, -.95);
  g.fill();
}

export function drawSettlementLantern(g, lantern, time = 0, rotation = 0) {
  const height = lantern.height;
  const direction = lantern.side > 0 ? -1 : 1;
  const phase = lantern.flamePhase ?? 0;
  g.save();
  g.translate(lantern.x, lantern.y);
  g.rotate(-rotation);
  g.scale(height / 53, height / 53);

  const image = getProductionArt('estateLantern');
  if (image) {
    // Registration in the 344 × 768 master: pedestal contact and oil wick.
    g.scale(direction, 1);
    const pixel = 53 / 760;
    g.drawImage(image, -100 * pixel, -758 * pixel, 344 * pixel, 768 * pixel);
    g.translate((271 - 100) * pixel, (294 - 758) * pixel);
    g.scale(0.46, 0.46);
    g.globalAlpha *= 0.67 + 0.16 * Math.sin(time * 7.1 + phase);
    drawFlame(g, time, phase);
  } else {
    const stamp = lampStamp(lantern.nation === 'hogwarts', direction);
    g.drawImage(stamp.canvas, -STAMP.footX, -STAMP.footY, STAMP.width, STAMP.height);
    g.translate(stamp.wickX, stamp.wickY);
    drawFlame(g, time, phase);
  }
  g.restore();
}

export function drawLanternGround(g, lantern) {
  const scale = lantern.height / 53;
  g.save();
  g.translate(lantern.x, lantern.y);
  g.scale(scale, scale);
  // This layer follows the terrain when the view rotates.
  g.save();
  g.scale(1, .52);
  const glow = g.createRadialGradient(0, 0, 1, 0, 0, 30);
  glow.addColorStop(0, 'rgba(255,184,74,.16)');
  glow.addColorStop(.45, 'rgba(250,167,55,.075)');
  glow.addColorStop(1, 'rgba(245,155,52,0)');
  g.fillStyle = glow;
  g.fillRect(-30, -30, 60, 60);
  g.restore();
  g.strokeStyle = 'rgba(47,38,29,.17)';
  g.lineWidth = 1.7;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(10, 7);
  g.stroke();
  g.fillStyle = 'rgba(47,38,29,.14)';
  g.beginPath();
  g.ellipse(11.4, 8, 3.8, 1.7, .57, 0, TAU);
  g.fill();
  g.fillStyle = 'rgba(35,30,24,.31)';
  g.beginPath();
  g.ellipse(0, .55, 3.9, 1.4, 0, 0, TAU);
  g.fill();
  g.restore();
}
