// All six paintings share the same column layout and ground registration.
export const CIRCUS_WALK_FRAMES = 8;
export const CIRCUS_COLUMNS = 17;

const performances = {
  circus_worker: { stride: 28, recovery: 0.28 },
  pennywise: { stride: 36, recovery: 0.34 },
  art_clown: { stride: 32, recovery: 0.38 },
  twisty_clown: { stride: 25, recovery: 0.5 },
  captain_spaulding: { stride: 28, recovery: 0.4 },
  killer_klown: { stride: 23, recovery: 0.56 },
};

export function getCircusFrame(unit, time, combatReady = false) {
  const { stride, recovery } = performances[unit.unitType];
  const sinceImpact = time - unit.performanceImpactAt;
  if (sinceImpact >= 0 && sinceImpact < recovery) {
    return 11 + Math.floor(4 * sinceImpact / recovery);
  }
  if (unit.moving) {
    const cycle = (unit.gaitDistance ?? (unit.animT || 0) * stride) / stride
      + (unit.walkPhaseOffset || 0) / 6;
    return 1 + Math.floor(((cycle % 1 + 1) % 1) * CIRCUS_WALK_FRAMES + 1e-9) % CIRCUS_WALK_FRAMES;
  }
  // The simulation sets this only while the performer can reach its target.
  if (Number.isFinite(unit.performanceWindup) && unit.performanceWindup <= 0.32) {
    return unit.performanceWindup <= 0.14 ? 10 : 9;
  }
  if (unit.unitType === 'circus_worker') {
    if (unit.state === 'work') return 15 + (Math.floor((unit.animT || 0) * 3.5) % 2);
    return combatReady ? 9 : 0;
  }
  const breath = Math.floor(time * 1.6 + (unit.id || 0) * 0.61) % 4;
  return breath === 1 ? 15 : breath === 3 ? 16 : 0;
}
