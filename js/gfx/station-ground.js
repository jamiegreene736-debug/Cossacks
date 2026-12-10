// Station footprints are painted on the terrain before the train, architecture
// and people. All coordinates are relative to the same rails as the simulator.
import { STATION_CONSTRUCTOR_TYPE } from '../railways.js';
import { STATION_PLATFORM } from '../railway-geometry.js';
import { getProductionArt } from './art-assets.js';

export const STATION_STREET_ENTRANCE = Object.freeze({ x: -8, y: -73 });

const LEFT = STATION_PLATFORM.left,
  TOP = STATION_PLATFORM.back,
  WIDTH = STATION_PLATFORM.right - LEFT,
  HEIGHT = STATION_PLATFORM.front - TOP,
  SCALE = 3;
const platform = [
  [-162, -55],
  [-37, -55],
  [-31, -61],
  [-28, -76],
  [-23, -80],
  [8, -80],
  [13, -76],
  [16, -61],
  [22, -55],
  [175, -55],
  [184, -47],
  [184, 22],
  [180, 26],
  [-166, 26],
  [-170, 22],
  [-170, -47],
];
const clearance = [
  [-29, -17],
  [-20, -23],
  [18, -24],
  [31, -14],
  [33, 16],
  [19, 22],
  [-22, 20],
  [-31, 10],
];
let pavedStamp = null,
  chalkStamp = null,
  stampTexture = null;

function outline(g, points) {
  g.beginPath();
  g.moveTo(...points[0]);
  for (let i = 1; i < points.length; i++) g.lineTo(...points[i]);
  g.closePath();
}

function bakeStationYard(blueprint, flags) {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH * SCALE;
  canvas.height = HEIGHT * SCALE;
  const g = canvas.getContext('2d');
  g.scale(SCALE, SCALE);
  g.translate(-LEFT, -TOP);
  const perimeter = blueprint ? clearance : platform;
  g.lineJoin = 'round';
  outline(g, perimeter);
  // Thin layers soften only the shoulder into the grass. The straight coping
  // and the rails retain separate silhouettes.
  for (const [width, tint] of [
    [10, 'rgba(87,73,51,.09)'],
    [6, 'rgba(104,88,65,.17)'],
    [3, 'rgba(70,62,49,.38)'],
  ]) {
    g.lineWidth = width;
    g.strokeStyle = tint;
    g.stroke();
  }
  let seed = 38107;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  g.fillStyle = blueprint ? '#807059' : '#928a75';
  g.fill();
  g.save();
  g.clip();
  if (blueprint) {
    for (let i = 0; i < 900; i++) {
      const x = random() * 68 - 34,
        y = random() * 50 - 25;
      g.fillStyle = random() > 0.45 ? 'rgba(231,208,163,.21)' : 'rgba(47,42,31,.21)';
      g.fillRect(x, y, 0.4 + random() * 1.9, 0.3 + random() * 0.9);
    }
    g.strokeStyle = 'rgba(236,225,190,.68)';
    g.lineWidth = 0.8;
    g.setLineDash([5, 2]);
    g.strokeRect(-24, -14, 48, 28);
  } else {
    for (let row = 0; row < 22; row++) {
      const y = TOP + row * 5.8;
      let x = LEFT - (row % 2) * 5.6;
      while (x < LEFT + WIDTH) {
        const w = 8 + random() * 6,
          tone = Math.round(123 + random() * 35);
        g.fillStyle = 'rgb(' + (tone + 12) + ',' + (tone + 9) + ',' + (tone - 1) + ')';
        g.fillRect(x + 0.32, y + 0.25, w - 0.54, 5.3);
        g.fillStyle = 'rgba(241,234,208,.30)';
        g.fillRect(x + 0.3, y + 0.24, w - 0.65, 0.37);
        x += w;
      }
    }
    if (flags) {
      g.globalAlpha = 0.23;
      for (let y = TOP; y < TOP + HEIGHT; y += 62)
        for (let x = LEFT; x < LEFT + WIDTH; x += 122) g.drawImage(flags, x, y, 122, 62);
      g.globalAlpha = 1;
    }
    const contact = g.createLinearGradient(0, -11, 0, -4);
    contact.addColorStop(0, 'rgba(42,36,29,.43)');
    contact.addColorStop(1, 'rgba(42,36,29,0)');
    g.fillStyle = contact;
    g.fillRect(-130, -11, 252, 7);
    for (const [left, right] of [[-155, -68], [54, 153]]) {
      const shade = g.createLinearGradient(0, -5, 0, 19);
      shade.addColorStop(0, 'rgba(36,36,30,.23)');
      shade.addColorStop(1, 'rgba(49,48,37,.08)');
      g.fillStyle = shade;
      g.fillRect(left + 2, -5, right - left, 24);
    }
    for (const x of [-151, -111.5, -72, 58, 103.5, 149]) {
      g.beginPath();
      g.ellipse(x + 1, 17.5, 3.4, 1.5, -0.12, 0, Math.PI * 2);
      g.fillStyle = 'rgba(52,44,33,.28)';
      g.fill();
    }
    // Rainwater channel and coping stones along the passenger platform.
    g.fillStyle = '#756e5e';
    g.fillRect(-170, 22, 354, 4);
    for (let x = -170; x < 184; x += 14) {
      g.fillStyle = random() > 0.5 ? '#baaf98' : '#c2b6a0';
      g.fillRect(x + 0.3, 22.3, 13.4, 2.7);
    }
    for (const x of [-116, 75]) {
      g.fillStyle = '#554f44';
      g.fillRect(x, 19, 8, 1.6);
      g.fillStyle = '#b6ad95';
      for (let t = 1; t < 8; t += 1.5) g.fillRect(x + t, 19, 0.45, 1.6);
    }
    // A shallow doorstep meets the street entrance at (-8,-73).
    for (const y of [-57, -55]) {
      g.fillStyle = '#a59b85';
      g.fillRect(STATION_STREET_ENTRANCE.x - 17, y, 34, 2);
      g.fillStyle = '#c2b9a2';
      g.fillRect(STATION_STREET_ENTRANCE.x - 17, y, 34, 0.5);
    }
  }
  g.restore();
  return canvas;
}

export function drawStationGround(ctx, building) {
  const blueprint = building.type === STATION_CONSTRUCTOR_TYPE;
  const flags = getProductionArt('fortificationWalkway');
  if (!blueprint && (!pavedStamp || flags !== stampTexture)) {
    pavedStamp = bakeStationYard(false, flags);
    stampTexture = flags;
  }
  if (blueprint && !chalkStamp) chalkStamp = bakeStationYard(true, null);
  ctx.save();
  ctx.translate(building.x, building.y);
  ctx.rotate(building.rotation || 0);
  ctx.drawImage(blueprint ? chalkStamp : pavedStamp, LEFT, TOP, WIDTH, HEIGHT);
  ctx.restore();
}
