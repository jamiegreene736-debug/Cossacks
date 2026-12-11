// A single, deterministic shoreline for navigation, scenery and the tactical map.
// The three broad decks are ordinary walkable ground, with no queue or unit limit.
import { WORLD } from './config.js';

export const MID = WORLD.w / 2;
export const NORTH = 440, SOUTH = WORLD.h - NORTH;
export const BRIDGES = [
  { x: MID - 96, y: 1640, halfWidth: 88, color: '#286257' },
  { x: MID, y: WORLD.h / 2, halfWidth: 112, color: '#762d40' },
  { x: MID + 96, y: WORLD.h - 1640, halfWidth: 88, color: '#383f78' },
];
export const HALF_SPAN = 212;
export const RIVER_STEP = 8;
const STEP = RIVER_STEP;
const clamp = t => Math.min(1, Math.max(0, t));

function section(y) {
  const d = y - WORLD.h / 2;
  let x = MID + 116 * Math.sin(d / 292) + 52 * Math.sin(d / 145);
  let radius = 163 + 26 * Math.cos(d / 200) + 12 * Math.cos(d / 66) + 5 * Math.sin(d / 24);
  // Keep straight abutments, then blend back into the bends.
  for (const b of BRIDGES) {
    const t = clamp((Math.abs(y - b.y) - b.halfWidth - 32) / 320);
    const blend = 1 - t * t * (3 - 2 * t);
    x += (b.x - x) * blend;
    radius += (164 - radius) * blend;
  }
  const cap = clamp(Math.min(y - NORTH, SOUTH - y) / 175);
  radius *= Math.sqrt(cap * (2 - cap));
  return { y, x, left: x - radius, right: x + radius };
}

export const BANKS = Array.from({ length: (SOUTH - NORTH) / STEP + 1 },
  (_, i) => section(NORTH + STEP * i));
const strips = BANKS.slice(1).map((b, i) => {
  const a = BANKS[i];
  const midY = a.y + STEP / 2;
  // The masonry parapets and gate towers continue a little way past the
  // banks. Make diagonal approaches enter through the open end of the deck.
  for (const bridge of BRIDGES) {
    const distance = Math.abs(midY - bridge.y) - bridge.halfWidth;
    if (distance < -8) return { deck: true };
    if (distance < 32) {
      const edge = { left: bridge.x - HALF_SPAN, right: bridge.x + HALF_SPAN };
      return { a: { ...edge, y: a.y }, b: { ...edge, y: b.y }, left: 0, right: 0 };
    }
  }
  const left = (b.left - a.left) / STEP, right = (b.right - a.right) / STEP;
  return { a, b, left, right };
});
export const WEST = Math.min(...BANKS.map(b => b.left));
export const EAST = Math.max(...BANKS.map(b => b.right));

// Separating axes for a swept square against a trapezoid. Test the full
// segment, including long diagonals that just graze the lip of a bridge.
export function crossesWater(x, y, tx, ty, pad = 0) {
  if (Math.max(x, tx) + pad < WEST || Math.min(x, tx) - pad > EAST) return false;
  const first = Math.max(0, Math.ceil((Math.min(y, ty) - pad - NORTH) / STEP) - 1);
  const last = Math.min(strips.length - 1, Math.floor((Math.max(y, ty) + pad - NORTH) / STEP));
  const dx = tx - x, dy = ty - y;
  for (let i = first; i <= last; i++) {
    const { a, b, deck, left, right } = strips[i];
    if (deck) continue;
    if (Math.max(x, tx) + pad < Math.min(a.left, b.left)
      || Math.min(x, tx) - pad > Math.max(a.right, b.right)) continue;
    if (Math.max(x - left * (y - a.y), tx - left * (ty - a.y)) + pad * (1 + Math.abs(left)) < a.left
      || Math.min(x - right * (y - a.y), tx - right * (ty - a.y)) - pad * (1 + Math.abs(right)) > a.right) continue;
    const margin = pad * (Math.abs(dx) + Math.abs(dy));
    const a0 = dx * (a.y - y) - dy * (a.left - x), a1 = dx * (a.y - y) - dy * (a.right - x);
    const b0 = dx * (b.y - y) - dy * (b.left - x), b1 = dx * (b.y - y) - dy * (b.right - x);
    if (Math.min(a0, a1, b0, b1) <= margin && Math.max(a0, a1, b0, b1) >= -margin) return true;
  }
  return false;
}

export function riverReserve(x, y, radius = 0) {
  return crossesWater(x, y, x, y, radius + 20)
    || BRIDGES.some(b => Math.abs(x - b.x) < HALF_SPAN + 44 + radius
      && Math.abs(y - b.y) < b.halfWidth + 38 + radius);
}
