// World-space dimensions shared by railway construction, placement and art.
export const TRACK_LENGTH = 96;
export const TRACK_BED_WIDTH = 38;
export const STATION_TRACK_OFFSETS = Object.freeze([
  Object.freeze({ x: -120, y: 44 }),
  Object.freeze({ x: -24, y: 44 }),
  Object.freeze({ x: 72, y: 44 }),
  Object.freeze({ x: 168, y: 44 }),
]);

export const STATION_PLATFORM = Object.freeze({ left: -180, right: 193, back: -87, front: 35 });

// Include the platform's stone shoulder and the full bed of every starter rail.
export const STATION_YARD = Object.freeze({
  left: Math.min(STATION_PLATFORM.left, ...STATION_TRACK_OFFSETS.map(p => p.x - TRACK_LENGTH / 2)),
  right: Math.max(STATION_PLATFORM.right, ...STATION_TRACK_OFFSETS.map(p => p.x + TRACK_LENGTH / 2)),
  back: STATION_PLATFORM.back,
  front: Math.max(STATION_PLATFORM.front, ...STATION_TRACK_OFFSETS.map(p => p.y + TRACK_BED_WIDTH / 2)),
});

// Two semicircles joined by short tangents so the whole train can pull up
// beside a straight platform. Distance zero is the station stop, heading east.
export const LOOP_HALF_STRAIGHT = 190;
export const STOP_OFFSET = 50;
export function circuitLength(loop) {
  return 4 * LOOP_HALF_STRAIGHT + 2 * Math.PI * loop.radius;
}

export function circuitPoint(loop, distance) {
  const { x, y, radius } = loop;
  const half = LOOP_HALF_STRAIGHT, arc = Math.PI * radius;
  const length = circuitLength(loop);
  let d = ((distance + STOP_OFFSET + half) % length + length) % length;
  if (d < 2 * half) return { x: x - half + d, y: y - radius, rotation: 0 };
  d -= 2 * half;
  if (d < arc) {
    const rotation = d / radius;
    return { x: x + half + radius * Math.sin(rotation), y: y - radius * Math.cos(rotation), rotation };
  }
  d -= arc;
  if (d < 2 * half) return { x: x + half - d, y: y + radius, rotation: Math.PI };
  const rotation = Math.PI + (d - 2 * half) / radius;
  return { x: x - half + radius * Math.sin(rotation), y: y - radius * Math.cos(rotation), rotation };
}

export function circuitClearance(loop, x, y) {
  const dx = Math.max(0, Math.abs(x - loop.x) - LOOP_HALF_STRAIGHT);
  return Math.abs(Math.hypot(dx, y - loop.y) - loop.radius);
}

export function nearVillageRail(world, x, y, margin) {
  return world.trains?.some(train => train.loop && circuitClearance(train.loop, x, y) < margin
    && world.buildings.some(b => b.alive && b.id === train.stationId));
}
