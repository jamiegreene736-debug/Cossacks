import { circuitLength, circuitPoint, TRACK_LENGTH, TRACK_BED_WIDTH as BED_WIDTH } from '../railway-geometry.js';

const stamps = new Map();
const SCALE = 3;

function bakeTrack(variant) {
  const image = document.createElement('canvas');
  image.width = TRACK_LENGTH * SCALE;
  image.height = BED_WIDTH * SCALE;
  const g = image.getContext('2d');
  g.scale(SCALE, SCALE);
  g.translate(0, BED_WIDTH / 2);
  let state = (variant + 1) * 69069;
  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  }
  // The shoulder thins into scattered ballast before reaching the grass.
  const bed = g.createLinearGradient(0, -18, 0, 18);
  for (const [at, color] of [
    [0, 'rgba(110,104,91,0)'],
    [0.13, 'rgba(107,100,89,.79)'],
    [0.32, '#6b635a'],
    [0.7, '#5b5650'],
    [0.88, 'rgba(91,85,75,.82)'],
    [1, 'rgba(97,91,79,0)'],
  ]) {
    bed.addColorStop(at, color);
  }
  g.fillStyle = bed;
  g.fillRect(0, -18, TRACK_LENGTH, 36);
  for (let i = 0; i < 2400; i++) {
    const x = random() * TRACK_LENGTH,
      y = random() * 36 - 18;
    const density = Math.min(1, (18 - Math.abs(y)) / 4);
    if (random() > density) continue;
    const r = 0.27 + random() * 0.93,
      tone = Math.round(77 + random() * 84);
    g.fillStyle = 'rgb(' + (tone + 5) + ',' + (tone + 2) + ',' + (tone - 2) + ')';
    g.beginPath();
    g.moveTo(x - r, y);
    g.lineTo(x - 0.25 * r, y - 0.65 * r);
    g.lineTo(x + 0.84 * r, y - 0.38 * r);
    g.lineTo(x + 0.51 * r, y + 0.58 * r);
    g.closePath();
    g.fill();
  }
  for (let x = 3; x < TRACK_LENGTH; x += 6) {
    const width = 2.0 + random() * 0.45;
    const len = 11.8 + random() * 1.0;
    const tone = Math.round(57 + random() * 19);
    g.fillStyle = 'rgba(31,28,25,.42)';
    g.fillRect(x - width / 2 + 0.6, -len + 0.9, width + 0.9, 2 * len);
    g.fillStyle = 'rgb(' + (tone + 15) + ',' + (tone + 3) + ',' + (tone - 8) + ')';
    g.fillRect(x - width / 2, -len, width, 2 * len);
    g.fillStyle = 'rgba(195,172,135,.38)';
    g.fillRect(x - width / 2, -len, 0.37, 2 * len - 0.5);
    g.fillStyle = 'rgba(32,27,22,.43)';
    g.fillRect(x + random() * 0.5, -len + random() * 2, 0.26, 5 + random() * 9);
    for (const y of [-7, 7]) {
      g.fillStyle = '#403b34';
      g.fillRect(x - 1.03, y - 1.88, 2.06, 3.76);
      g.fillStyle = '#9b927d';
      g.fillRect(x - 0.65, y - 1.76, 0.52, 0.49);
    }
  }
  for (const y of [-7, 7]) {
    g.fillStyle = 'rgba(32,28,27,.35)';
    g.fillRect(0, y - 0.72, TRACK_LENGTH, 2.75);
    g.fillStyle = '#53493d';
    g.fillRect(0, y - 1.1, TRACK_LENGTH, 2.17);
    g.fillStyle = '#948b77';
    g.fillRect(0, y - 0.83, TRACK_LENGTH, 1.08);
    g.fillStyle = '#d6cfc0';
    g.fillRect(0, y - 0.8, TRACK_LENGTH, 0.46);
    // One joint and its fishplate along each length of rail.
    const join = y < 0 ? 14 : 68;
    g.fillStyle = '#746e63';
    g.fillRect(join - 3, y + 0.36, 6, 0.56);
    g.fillStyle = '#4a4843';
    g.fillRect(join, y - 0.85, 0.5, 1.34);
  }
  return image;
}

export function drawRailSegment(ctx, track) {
  if (!track?.alive) return;
  const variant = Math.abs(track.id || 0) % 5;
  if (!stamps.has(variant)) stamps.set(variant, bakeTrack(variant));
  const fraction = track.complete === false ? Math.max(0, Math.min(1, track.progress || 0)) : 1;
  if (fraction <= 0) return;
  const width = TRACK_LENGTH * fraction;
  ctx.save();
  ctx.translate(track.x, track.y);
  ctx.rotate(track.rotation || 0);
  ctx.drawImage(
    stamps.get(variant),
    0,
    0,
    width * SCALE,
    BED_WIDTH * SCALE,
    -TRACK_LENGTH / 2,
    -BED_WIDTH / 2,
    width,
    BED_WIDTH,
  );
  ctx.restore();
}

// Cut the same detailed track stamps into short strips on the tangents and
// curves. A small overlap seals the outer rail at fractional camera zoom.
const circuits = new WeakMap();
export function drawCircuit(ctx, loop, view) {
  let strips = circuits.get(loop);
  if (!strips) {
    strips = [];
    const length = circuitLength(loop);
    const count = Math.round(length / TRACK_LENGTH) * 4;
    const stride = length / count;
    for (let i = 0; i < count; i++) {
      strips.push({ ...circuitPoint(loop, (i + 0.5) * stride), stride,
        variant: Math.floor(i / 4) % 5, crop: i % 4 * TRACK_LENGTH / 4 });
    }
    circuits.set(loop, strips);
  }
  for (const { x, y, rotation, stride, variant, crop } of strips) {
    if (x < view.left - 32 || x > view.right + 32 || y < view.top - 32 || y > view.bottom + 32) continue;
    if (!stamps.has(variant)) stamps.set(variant, bakeTrack(variant));
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rotation);
    ctx.drawImage(stamps.get(variant), crop * SCALE, 0, TRACK_LENGTH * SCALE / 4, BED_WIDTH * SCALE,
      -stride / 2 - 0.65, -BED_WIDTH / 2, stride + 1.3, BED_WIDTH);
    ctx.restore();
  }
}
