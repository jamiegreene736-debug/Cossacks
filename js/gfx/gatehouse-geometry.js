import { GATE_PASSAGE_HALF_WIDTH, gateDrumFootprints } from '../fortification-dimensions.js';

// The doors and irons retract into the same cut as the ground passage.
// The narrow timber rebate leaves a shadow line under the dressed stone.
export const GATE_ARCH = Object.freeze({
  clear: GATE_PASSAGE_HALF_WIDTH, spring: 35.5, rise: 10.5, ring: 5.2,
});
export function gateArchLip(along) {
  const u = along / GATE_ARCH.clear;
  return GATE_ARCH.spring + GATE_ARCH.rise * Math.sqrt(Math.max(0, 1 - u * u));
}
// Lift the grille slightly before the doors finish swinging. At the collision
// release point even its lowest tooth clears a walking soldier's hat.
export function gateGrilleBottom(open) {
  return 0.65 + Math.min(1, open / 0.76) * (GATE_ARCH.spring + GATE_ARCH.rise + 0.6);
}

// Offsets above the gallery sill, on the exterior parapet.
export const GATE_GALLERY = Object.freeze({
  outset: 5, halfLength: 32, halfDepth: 7.4, ridgeHalfLength: 21.5, eave: 14.6, ridge: 24,
});

// Use one uniform scale from the cropped sprite so the stone courses, watch
// windows and slate all keep their proportions on narrower replacement gates.
export function gatehouseDrums(halfLength, depth, interiorSide) {
  return gateDrumFootprints(halfLength, depth, interiorSide).map(({ along, across, radius }) => {
    // The corbelled watch chamber projects above the three-quarter-width plinth.
    const width = radius * 2 / 0.75;
    const height = width * 1022 / 435;
    return { along, across, width, height, footOffset: radius * 0.24, roofHeight: height * 0.35, baseRadius: radius };
  });
}
