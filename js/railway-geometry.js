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
