// Logical frames 0–23 are shared by the whole roster. The two workers
// continue onto their own work and delivery rows in the same atlas.
export const STARWARS_COLUMNS = 32;
export const STARWARS_CELL = 208;
export const STARWARS_ROWS = 10;
export const FRONTIER_POSE = Object.freeze({
  idle: 0, walk: 1, prepare: 13, release: 16, breathe: 21,
  farm: 24, build: 32, chop: 40, mine: 48, forage: 56,
  food: 64, wood: 72, stone: 80, gold: 88,
});

export function frontierCell(row, frame) {
  return { column: frame % STARWARS_COLUMNS,
    row: frame < 32 ? row : frame < 64 ? row + 6 : row + 8 };
}

// Stride in world units, then seconds spent following through on contact.
const PERFORMANCE = Object.freeze({
  starwars_mechanic: [26, .35],
  starwars_robed_villager: [27, .36],
  starwars_sentinel: [29, .42],
  starwars_blade_guard: [30, .38],
  starwars_skiff_rider: [58, .42],
  starwars_pulse_cannon: [39, .54],
});
const idleFrames = [0, 21, 22, 23, 22, 21];
const workRate = { build: .88, chop: .78, mine: .69, farm: .60, forage: .54 };
const cycle = (value, count) => Math.floor((value - Math.floor(value)) * count);

export function getStarWarsFrame(unit, time, combatReady = false) {
  const [stride, recovery] = PERFORMANCE[unit.unitType];
  const elapsed = time - (unit.performanceImpactAt ?? -Infinity);
  const pose = FRONTIER_POSE;
  if (elapsed >= 0 && elapsed < recovery) return pose.release + Math.floor(5 * elapsed / recovery);
  const worker = unit.type === 'villager';
  const job = unit.job;
  const distance = unit.gaitDistance ?? ((unit.animT || 0) * stride);
  const phase = distance / stride + (unit.walkPhaseOffset || 0) / 6;
  if (worker && job?.carriedAmount > 0 && (unit.moving || job.phase === 'deliver')) {
    const load = pose[job.resourceType] ?? pose.food;
    return load + (unit.moving ? cycle(phase, 8) : 2);
  }
  if (unit.moving) return pose.walk + cycle(phase, 12);
  if (Number.isFinite(unit.performanceWindup) && unit.performanceWindup <= .35) {
    return pose.prepare + (unit.performanceWindup <= .11 ? 2 : unit.performanceWindup <= .23 ? 1 : 0);
  }
  if (worker) {
    if (job?.phase === 'deliver' || job?.kind === 'workplace') return pose.idle;
    if (unit.state === 'work') {
      const action = job?.kind === 'repair' || job?.kind === 'build' ? 'build' : unit.workAction;
      if (!workRate[action]) return pose.idle;
      return pose[action] + cycle((unit.animT || 0) * workRate[action], 8);
    }
    if (combatReady) return pose.prepare;
  }
  // Stagger the breath, hover and running-light cycles across the formation.
  if (!unit.id) return pose.idle;
  const step = cycle(time * .44 + unit.id * .381966, 6);
  return idleFrames[step];
}
