// Cell order and sole registration are shared with scripts/render_wizard.py.
const WALK_START = 3;
const WALK_COUNT = 20;
const SOURCE_W = 300, SOURCE_H = 264;

// The planted boot travels 84 of the original 352 design pixels during
// half a cycle. Match that displacement to each role's rendered height.
export function wizardSpriteDef(image, frame, worker) {
  const h = frame.h, w = Math.round(h * SOURCE_W / SOURCE_H);
  return {
    w, h, ax: w / 2, ay: h * 320 / 352,
    wizardStride: h * 168 / 352,
    military: !worker, baseRadiusX: worker ? 12 : frame.baseRadiusX,
    baseRadiusY: 2.8,
    production: { image, sourceW: SOURCE_W, sourceH: SOURCE_H, sourceRow: 0 },
    frames: Array.from({ length: WALK_START + WALK_COUNT }, (_, i) =>
      ['idle', 0, null, i % 6, 'default', Math.floor(i / 6)]),
  };
}

export function getWizardFrame(unit, stride, alpha) {
  if (unit.fireT > 0) return 1;
  if (unit.moving) {
    const tickDistance = Math.hypot(unit.x - unit.px, unit.y - unit.py) || 0;
    const distance = (unit.gaitDistance ?? (unit.animT || 0) * stride) - (1 - alpha) * tickDistance;
    const cycles = distance / stride + (unit.walkPhaseOffset || 0) / 6;
    return WALK_START + Math.floor((cycles - Math.floor(cycles)) * WALK_COUNT);
  }
  if (unit.state === 'work' && (Math.floor(unit.animT * 2) & 1)) return 2;
  return 0;
}
