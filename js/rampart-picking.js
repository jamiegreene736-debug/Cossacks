// Resolve a pointer on an elevated surface back to its supporting world point.
// The same projection works for flat paving, inclined gate wings and stairs.
import { deckHeight, fortificationFrame, isFortificationType, wallStairPoint,
  stairLandingLength, WALL_STAIR_GEOMETRY, WALL_WALK_HALF_WIDTH } from './fortifications.js';

export function pickRampartSurface(world, x, y, rotation = 0, side = null) {
  const sx = Math.sin(rotation), sy = Math.cos(rotation);
  let hit = null;
  function testStrip(building, start, end, lateral, halfWidth) {
    const rise = end.elevation - start.elevation;
    const dx = end.x - start.x - sx * rise, dy = end.y - start.y - sy * rise;
    const px = x - start.x + sx * start.elevation, py = y - start.y + sy * start.elevation;
    const det = dx * lateral.y - dy * lateral.x;
    if (Math.abs(det) < 0.001) return;
    const t = (px * lateral.y - py * lateral.x) / det;
    const across = (dx * py - dy * px) / det;
    if (t < -0.0001 || t > 1.0001 || Math.abs(across) > halfWidth + 0.001) return;
    const elevation = start.elevation + t * rise;
    if (!hit || elevation > hit.elevation) {
      hit = { building, x: x + sx * elevation, y: y + sy * elevation, elevation };
    }
  }

  for (const b of world?.buildings || []) {
    if (!b.alive || !b.complete || (side !== null && b.side !== side)) continue;
    if (!isFortificationType(b.type) && b.type !== 'wall_stairs') continue;
    if (Math.abs(x - b.x) > 140 || Math.abs(y - b.y) > 140) continue;
    const frame = fortificationFrame(b.type, b.x, b.y, b.orientation, 0, b.w);
    if (b.type === 'wall_stairs') {
      const foot = wallStairPoint(b, null, 0), top = wallStairPoint(b, null, 1);
      const landing = wallStairPoint(b, null, 1 - stairLandingLength(b) / WALL_STAIR_GEOMETRY.run);
      testStrip(b, foot, landing, frame.axis, WALL_STAIR_GEOMETRY.clearHalfWidth);
      testStrip(b, landing, top, frame.axis, WALL_STAIR_GEOMETRY.clearHalfWidth);
      continue;
    }
    const edge = frame.halfLength;
    const station = along => ({ x: b.x + frame.axis.x * along, y: b.y + frame.axis.y * along,
      elevation: deckHeight(b, along) });
    const plateau = Math.min(32, edge);
    const breaks = b.type === 'gate' ? [-edge, -plateau, plateau, edge] : [-edge, edge];
    for (let i = 1; i < breaks.length; i++) {
      testStrip(b, station(breaks[i - 1]), station(breaks[i]), frame.normal, WALL_WALK_HALF_WIDTH);
    }
  }
  return hit;
}
