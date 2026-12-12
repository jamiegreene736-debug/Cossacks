import { zoomStamp } from '../render-performance.js';
// Directional passenger stock. The atlas cells share one ground anchor so a
// coach turns around its bogies without folding its roof into the track plane.
import { getProductionArt } from './art-assets.js';

const HEADINGS = 32;
const CELL = 320;
const WORLD_SIZE = 104;
const ANCHOR_X = 52;
const ANCHOR_Y = 67;

function point(angle, along, across, height) {
  return [Math.cos(angle) * along - Math.sin(angle) * across,
    Math.sin(angle) * along + Math.cos(angle) * across - height];
}

function fallback(g, role, bearing) {
  const half = role === 'tender' ? 23.5 : 33.6, roof = role === 'tender' ? 21 : 27;
  const quad = (corners, colour) => {
    g.beginPath();
    corners.forEach(([u, v, z], index) => {
      const [x, y] = point(bearing, u, v, z);
      if (!index) g.moveTo(x, y); else g.lineTo(x, y);
    });
    g.closePath(); g.fillStyle = colour; g.fill();
  };
  const side = Math.cos(bearing) >= 0 ? 9.5 : -9.5;
  const end = Math.sin(bearing) >= 0 ? half : -half;
  for (const pivot of (role === 'tender' ? [-15, 15] : [-23.5, 23.5])) {
    for (const offset of [-3.6, 3.6]) {
      const [x, y] = point(bearing, pivot + offset, Math.sign(side) * 7, 3.45);
      g.beginPath();
      g.ellipse(x, y, Math.max(0.8, 3.35 * Math.abs(Math.cos(bearing))), 3.45, 0, 0, Math.PI * 2);
      g.fillStyle = '#393d3e';
      g.fill();
    }
  }
  quad([[-half, side, 7], [half, side, 7], [half, side, roof], [-half, side, roof]], '#7d2633');
  quad([[end, -9.5, 7], [end, 9.5, 7], [end, 9.5, roof], [end, -9.5, roof]], '#51232c');
  quad([[-half, -9.5, roof], [half, -9.5, roof], [half, 9.5, roof], [-half, 9.5, roof]], '#535453');
  if (role !== 'tender') for (let x = -29; x < 29; x += 9.2) {
    quad([[x, side, 17], [x + 6, side, 17], [x + 6, side, 23], [x, side, 23]], '#99a6a1');
  }
}

// Oil-lit compartments brighten individually as the locomotive headlamp comes on.
function drawLitWindows(ctx, bearing, index, time) {
  const side = Math.cos(bearing);
  const dusk = Math.max(0, Math.sin(time * 0.035 - 1.15));
  if (dusk < 0.12 || Math.abs(side) < 0.35) return;
  const glass = Math.sign(side) * 10.78;
  ctx.fillStyle = 'rgba(255,194,109,' + dusk * 0.24 + ')';
  const compartments = index % 2 === 0 ? [-21.6, -4.4, 13.1] : [-13.1, 4.4, 21.6];
  for (const along of compartments) {
    ctx.beginPath();
    // Leave the upper ventilator, wooden mullions and brass sill in shadow.
    for (const [i, [dx, z]] of [[-2.8, 15.6], [2.8, 15.6], [2.8, 20.4], [-2.8, 20.4]].entries()) {
      const [x, y] = point(bearing, along + dx, glass, z);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
  }
}

function drawRollingJournals(ctx, bearing, tender, phase) {
  const side = Math.cos(bearing);
  if (Math.abs(side) < 0.45) return;
  const half = tender ? 15 : 23.5, axle = tender ? 3.5 : 3.8;
  // Only the exposed lower arc of each wheel clears the bogie side frame.
  const spin = phase * (9.4 / 3.45);
  const height = 3.45 + Math.sin(spin) * 1.95;
  if (height > 2.9) return;
  ctx.fillStyle = 'rgba(204,205,191,.62)';
  for (const pivot of [-half, half]) {
    for (const offset of [-axle, axle]) {
      const [x, y] = point(bearing, pivot + offset + 1.95 * Math.cos(spin), Math.sign(side) * 7.74, height);
      ctx.fillRect(x - 0.23, y - 0.23, 0.46, 0.46);
    }
  }
}

export function drawTrainCarriage(ctx, role, viewAngle, phase = 0, styleIndex = 0, worldTime = 0) {
  const tender = role === 'tender';
  const art = getProductionArt(tender ? 'hogwartsCoalTender' : 'hogwartsPassengerCoach');
  const angle = Number.isFinite(viewAngle) ? viewAngle : 0;
  const frame = (Math.round(angle * HEADINGS / (Math.PI * 2)) % HEADINGS + HEADINGS) % HEADINGS;
  ctx.save();
  if (art) {
    const sheet = zoomStamp(ctx, art, WORLD_SIZE * 8);
    const cell = sheet === art ? CELL : CELL * sheet.width / art.width;
    ctx.drawImage(sheet, frame % 8 * cell, Math.floor(frame / 8) * cell, cell, cell,
      -ANCHOR_X, -ANCHOR_Y, WORLD_SIZE, WORLD_SIZE);
    const frameAngle = frame * Math.PI * 2 / HEADINGS;
    if (!tender) drawLitWindows(ctx, frameAngle, styleIndex, worldTime);
    drawRollingJournals(ctx, frameAngle, tender, phase);
  } else {
    fallback(ctx, role, angle);
  }
  ctx.restore();
}
