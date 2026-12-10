import {
  CHARACTER_WALK_FRAME_COUNT, getCharacterGaitPhase, getCharacterWalkFrame,
} from './character-animation.js';

// Cached military atlases keep locomotion separate from combat presentation.
// Foot and mounted units use authored six-pose cycles, then return to ready as
// soon as movement ends. Field guns use a full crew stride and a separate stationary cycle.

export const ARTILLERY_WALK_FRAMES = 12;
export const ARTILLERY_IDLE_FRAMES = 8;
export const ARTILLERY_STRIDE = 24;

// Source columns are ready, fire, twelve marching poses, then the seven
// remaining idle poses. Column zero is shared with the idle loop.
export function artilleryPoseFrames() {
  return [
    ['idle', 0, null, 0], ['fire', 0, null, 1],
    ...Array.from({ length: ARTILLERY_WALK_FRAMES }, (_, i) =>
      ['roll', i / ARTILLERY_WALK_FRAMES, null, i + 2]),
    ...Array.from({ length: ARTILLERY_IDLE_FRAMES - 1 }, (_, i) =>
      ['idle', (i + 1) / ARTILLERY_IDLE_FRAMES, null, 2 + ARTILLERY_WALK_FRAMES + i]),
  ];
}
export const MILITARY_WALK_FRAME_COUNT = CHARACTER_WALK_FRAME_COUNT;

export const CAVALRY_STRIDE_FRAMES = 12;
export const CAVALRY_ATTACK_FRAME = 1 + CAVALRY_STRIDE_FRAMES;

export function cavalryPoseFrames() {
  return [
    ['idle', 0, null, 0],
    ...Array.from({ length: CAVALRY_STRIDE_FRAMES }, (_, i) =>
      ['ride', i < CAVALRY_STRIDE_FRAMES / 2 ? 1 : 2, null, i, 'walk']),
    ['attack', 0, null, 3],
  ];
}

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

export function getMilitaryFrame(unit, worldTime = 0) {
  if ((unit.unitType || unit.type) === 'cav') {
    if (unit.moving) return 1 + getCharacterWalkFrame(unit, CAVALRY_STRIDE_FRAMES);
    return unit.fireT > 0 ? CAVALRY_ATTACK_FRAME : MILITARY_FRAME.READY;
  }
  if (unit.unitType === 'starwars_pulse_cannon') return unit.fireT > 0 ? 1 : 0;
  if ((unit.unitType || unit.type) === 'gun') {
    if (unit.fireT > 0) return 1;
    if (unit.moving) {
      const distance = unit.gaitDistance ?? ((unit.animT || 0) * ARTILLERY_STRIDE);
      const offset = (unit.walkPhaseOffset || 0) / CHARACTER_WALK_FRAME_COUNT;
      const cycle = distance / ARTILLERY_STRIDE + offset;
      return 2 + Math.floor((cycle % 1) * ARTILLERY_WALK_FRAMES);
    }
    const idlePhase = Math.floor(worldTime * 2.5 + (unit.id || 0) * 0.618) % ARTILLERY_IDLE_FRAMES;
    return idlePhase ? 1 + ARTILLERY_WALK_FRAMES + idlePhase : 0;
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
