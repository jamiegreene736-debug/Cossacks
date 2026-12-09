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

// The gatehouse art and its ground shadows use the same drum centres, roof
// pitch and extra wall storey. Distances are game-world units.
export function gatehouseDrums(halfLength, depth, interiorSide) {
  return gateDrumFootprints(halfLength, depth, interiorSide).map(({ along, across, radius }) => {
    const width = radius * 2;
    const naturalHeight = width * 700 / 373;
    const extraHeight = 23, eaves = 0.377, plinth = 0.80;
    return { along, across, width, naturalHeight, extraHeight, height: naturalHeight + extraHeight,
      footOffset: width * 0.14, roofHeight: naturalHeight * eaves, eaves, plinth };
  });
}
