// Distances on the ground, measured in world units about a module's centerline.
export const WALL_BODY_WIDTH = 48;
export const GATE_BODY_WIDTH = 52;
export const WALL_WALK_HALF_WIDTH = 18;
export const WALL_LANE_OFFSET = 9;
export const WALL_WALK_ELEVATION = 40;
export const GATE_WALK_ELEVATION = 57;
export const WALL_STAIR_GEOMETRY = Object.freeze({
  width: 36, run: 64, steps: 12, landingInset: 8, clearHalfWidth: 14,
});

// A side-entry landing has space to turn onto the curtain. Old and short
// transverse stairs retain their original footprint and eight-unit landing.
export function stairLandingLength(stair) {
  return stair?.parallelStair ? 24 : WALL_STAIR_GEOMETRY.landingInset;
}

export const GATE_PASSAGE_HALF_WIDTH = 16.5;

// The towers flank the aperture outside the paved bridge. Their round bases
// are shared by the movement solver, the gatehouse painter and its shadows.
export function gateDrumFootprints(halfLength, depth, interiorSide) {
  const radius = Math.max(15.4, Math.min(20.1, (halfLength - 16.8) * 0.58));
  const across = -interiorSide * Math.max(depth + radius * 0.38, WALL_WALK_HALF_WIDTH + radius + 0.6);
  const offset = GATE_PASSAGE_HALF_WIDTH + 0.3 + radius;
  return [-offset, offset].map(along => ({ along, across, radius }));
}
