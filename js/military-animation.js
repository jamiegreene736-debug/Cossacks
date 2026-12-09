import {
  CHARACTER_WALK_FRAME_COUNT, getCharacterGaitPhase, getCharacterWalkFrame,
} from './character-animation.js';

// Cached military atlases keep locomotion separate from combat presentation.
// Foot and mounted units use authored six-pose cycles, then return to ready as
// soon as movement ends. Field guns append four wheel phases to idle/fire.

export const ARTILLERY_ROLL_FRAMES = 4;
export const MILITARY_WALK_FRAME_COUNT = CHARACTER_WALK_FRAME_COUNT;

const WALK_BOB = Object.freeze({
  musk: 0.38,
  pike: 0.34,
  cav: 0.58,
});

export const MILITARY_FRAME = Object.freeze({
  READY: 0,
  WALK_START: 1,
  WALK_END: MILITARY_WALK_FRAME_COUNT,
  ATTACK: MILITARY_WALK_FRAME_COUNT + 1,
});

function getWalkPhase(unit) {
  return getCharacterGaitPhase(unit) * MILITARY_WALK_FRAME_COUNT;
}

export function getMilitaryFrame(unit) {
  if (unit.unitType === 'starwars_pulse_cannon') return unit.fireT > 0 ? 1 : 0;
  if ((unit.unitType || unit.type) === 'gun') {
    if (unit.fireT > 0 || !unit.moving) return unit.fireT > 0 ? 1 : 0;
    // The foreground tyre is about 10 world units in radius with 12 spokes.
    const distance = unit.gaitDistance ?? ((unit.animT || 0) * 54);
    const spokePitch = 2 * Math.PI * 10 / 12;
    return 2 + Math.floor(distance * ARTILLERY_ROLL_FRAMES / spokePitch) % ARTILLERY_ROLL_FRAMES;
  }

  if (unit.moving) {
    return MILITARY_FRAME.WALK_START + getCharacterWalkFrame(unit);
  }

  // The firing painting also depicts a levelled musket. Shoulder the piece
  // just before the next volley, while its bearing and target are settled.
  if ((unit.unitType || unit.type) === 'musk' && unit.reload <= 0.52 && unit.target?.alive
      && unit.target.entityKind !== 'building') {
    const dx = unit.target.x - unit.x, dy = unit.target.y - unit.y;
    const distanceSq = dx * dx + dy * dy;
    if (distanceSq <= unit.range * unit.range && distanceSq >= (unit.minRange || 0) ** 2) {
      return MILITARY_FRAME.ATTACK;
    }
  }

  return unit.fireT > 0 ? MILITARY_FRAME.ATTACK : MILITARY_FRAME.READY;
}

export function getMilitaryVerticalOffset(unit) {
  if (!unit.moving || unit.type === 'gun') return 0;

  // Contact poses are authored at phases 0 and 3. The whole cached sprite only
  // rises between contacts, keeping boots and hooves grounded at each footfall.
  const phase = getWalkPhase(unit);
  const lift = Math.abs(Math.sin(phase * Math.PI / 3));
  return lift < 1e-9 ? 0 : -lift * (WALK_BOB[unit.type] || 0.35);
}
