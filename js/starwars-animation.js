// Atlas columns 1–8 follow distance travelled. During combat the final
// windup and the release correspond to the simulation's real attack clock.
export const STARWARS_COLUMNS = 22;
const WALK_COUNT = 8;
const PERFORMANCE = Object.freeze({
  starwars_mechanic: [26, 0.32],
  starwars_robed_villager: [29, 0.34],
  starwars_sentinel: [30, 0.4],
  starwars_blade_guard: [33, 0.37],
  starwars_skiff_rider: [51, 0.42],
  starwars_pulse_cannon: [22, 0.52],
});

export function getStarWarsFrame(unit, time, combatReady = false) {
  const [stride, recovery] = PERFORMANCE[unit.unitType];
  const elapsed = time - unit.performanceImpactAt;
  if (elapsed >= 0 && elapsed < recovery) return 11 + Math.floor(3 * elapsed / recovery);

  if (unit.moving) {
    const distance = unit.gaitDistance ?? ((unit.animT || 0) * stride);
    const cycle = distance / stride + (unit.walkPhaseOffset || 0) / 6;
    const phase = cycle - Math.floor(cycle);
    if (unit.job?.carriedAmount > 0 && unit.type === 'villager') {
      return 18 + Math.floor(phase * 4);
    }
    return 1 + Math.floor(phase * WALK_COUNT);
  }
  if (Number.isFinite(unit.performanceWindup) && unit.performanceWindup <= 0.35) {
    return unit.performanceWindup <= 0.16 ? 10 : 9;
  }
  if (unit.type === 'villager') {
    // A pause at a door, a shift at a depleted mine, or a hand-in
    // must never borrow the overhead tool swing from construction.
    if (unit.job?.phase === 'deliver') return unit.job.carriedAmount > 0 ? 18 : 0;
    if (unit.state === 'work') {
      if (unit.job?.kind === 'workplace') return 0;
      if (unit.workAction === 'farm' || unit.workAction === 'forage') {
        return [0, 17, 16, 17][Math.floor(unit.animT * 3) % 4];
      }
      const rate = unit.workAction === 'build' ? 4 : 5;
      return 14 + Math.floor((unit.animT || 0) * rate) % 4;
    }
    if (combatReady) return 9;
  }
  return 0;
}
