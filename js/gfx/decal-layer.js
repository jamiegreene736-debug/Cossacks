// Battle damage occupies small patches of the board. Allocate backing pixels
// only in affected tiles and composite only those that meet the camera view.
import { BUILDING_TYPES, WORLD } from '../config.js';
import { decalOpacity, paintDecal } from './decals.js';

const SIZE = 512;
const COLS = Math.ceil(WORLD.w / SIZE);
const tiles = new Map();

export function rebuildDecalLayer(marks, time) {
  for (const tile of tiles.values()) tile.clearBeforeUse = true;
  for (const mark of marks) stampDecalLayer(mark, decalOpacity(mark, time), false);
  for (const [key, tile] of tiles) {
    if (tile.clearBeforeUse) {
      tile.canvas.width = tile.canvas.height = 1;
      tiles.delete(key);
    }
  }
}

export function stampDecalLayer(mark, opacity, wear) {
  if (opacity <= 0) return;
  // A rotated wreck fits in a 160px square. Ruins have a larger procedural
  // ash and rubble perimeter determined by their original building footprint.
  const def = BUILDING_TYPES[mark.type];
  const extent = mark.kind === 'ruin' ? Math.max(mark.w || def?.w || 80, mark.h || def?.h || 64) + 20 : 80;
  const firstX = Math.max(0, Math.floor((mark.x - extent) / SIZE));
  const lastX = Math.min(COLS - 1, Math.floor((mark.x + extent) / SIZE));
  const firstY = Math.max(0, Math.floor((mark.y - extent) / SIZE));
  const lastY = Math.min(Math.ceil(WORLD.h / SIZE) - 1, Math.floor((mark.y + extent) / SIZE));
  for (let row = firstY; row <= lastY; row++) {
    for (let col = firstX; col <= lastX; col++) {
      const key = row * COLS + col;
      let tile = tiles.get(key);
      if (!tile) {
        const x = col * SIZE, y = row * SIZE;
        const canvas = document.createElement('canvas');
        canvas.width = Math.min(SIZE, WORLD.w - x);
        canvas.height = Math.min(SIZE, WORLD.h - y);
        const ctx = canvas.getContext('2d');
        ctx.translate(-x, -y);
        tile = { x, y, canvas, ctx };
        tiles.set(key, tile);
      }
      if (tile.clearBeforeUse) {
        tile.ctx.clearRect(tile.x, tile.y, tile.canvas.width, tile.canvas.height);
        tile.clearBeforeUse = false;
      }
      paintDecal(mark, { opacity, stampWear: wear }, tile.ctx);
      wear = false; // The separate wear layer is shared by all these tiles.
    }
  }
}

export function drawDecalLayer(ctx, bounds) {
  for (const { x, y, canvas } of tiles.values()) {
    if (x + canvas.width <= bounds.left || y + canvas.height <= bounds.top
        || x >= bounds.right || y >= bounds.bottom) continue;
    ctx.drawImage(canvas, x, y);
  }
}
