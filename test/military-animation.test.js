import assert from 'node:assert/strict';
import test from 'node:test';

import {
  cavalryPoseFrames, CAVALRY_ATTACK_FRAME, CAVALRY_STRIDE_FRAMES, artilleryPoseFrames, ARTILLERY_STRIDE, getMilitaryFrame, getMilitaryVerticalOffset, MILITARY_FRAME, MILITARY_WALK_FRAME_COUNT,
} from '../js/military-animation.js';

test('moving troops advance through all six secured-weapon walk poses by distance', () => {
  const unit = { type: 'musk', moving: true, fireT: 1, animT: 0, gaitDistance: 0 };
  const frames = [];
  for (let index = 0; index < MILITARY_WALK_FRAME_COUNT; index++) {
    unit.gaitDistance = index * (31 / MILITARY_WALK_FRAME_COUNT);
    frames.push(getMilitaryFrame(unit));
  }

  assert.deepEqual(frames, [1, 2, 3, 4, 5, 6]);
  unit.gaitDistance = 31;
  assert.equal(getMilitaryFrame(unit), MILITARY_FRAME.WALK_START);
});

test('formation offsets produce coordinated stride cohorts without changing speed', () => {
  const unit = {
    type: 'pike', moving: true, fireT: 0, animT: 0, gaitDistance: 0, walkPhaseOffset: 2,
  };
  assert.equal(getMilitaryFrame(unit), 3);

  unit.walkPhaseOffset = 4;
  assert.equal(getMilitaryFrame(unit), 5);
});

test('horse cavalry cycles only through registered riding poses and has a separate saber attack', () => {
  const unit = { type: 'cav', unitType: 'cav', moving: true, fireT: 0, gaitDistance: 0 };
  const poses = cavalryPoseFrames();
  for (let i = 0; i < CAVALRY_STRIDE_FRAMES; i++) {
    unit.gaitDistance = 30 * (i + 0.1) / CAVALRY_STRIDE_FRAMES;
    const [pose, , , column, sheet] = poses[getMilitaryFrame(unit)];
    assert.equal(pose, 'ride');
    assert.equal(sheet, 'walk');
    assert.equal(column, i);
  }
  unit.gaitDistance += 30 / CAVALRY_STRIDE_FRAMES;
  assert.equal(getMilitaryFrame(unit), 1);
  unit.moving = false;
  assert.equal(poses[getMilitaryFrame(unit)][0], 'idle');
  unit.fireT = 0.1;
  assert.equal(getMilitaryFrame(unit), CAVALRY_ATTACK_FRAME);
  assert.deepEqual(poses[getMilitaryFrame(unit)], ['attack', 0, null, 3]);
});

test('a stationed musketeer levels his piece before the volley only for a target in reach', () => {
  const unit = { type: 'musk', x: 10, y: 0, fireT: 0, reload: 0.48, range: 120,
    target: { alive: true, x: 105, y: 0 } };
  assert.equal(getMilitaryFrame(unit), MILITARY_FRAME.ATTACK);
  unit.target.x = 140;
  assert.equal(getMilitaryFrame(unit), MILITARY_FRAME.READY);
  unit.target.x = 105;
  unit.reload = 2;
  assert.equal(getMilitaryFrame(unit), MILITARY_FRAME.READY);
});

test('field gun crews stride by distance, shift at rest on simulation time, and keep the firing pose', () => {
  const unit = { id: 3, type: 'gun', moving: true, fireT: 0, gaitDistance: 0 };
  const poses = artilleryPoseFrames();
  for (let index = 0; index < 12; index++) {
    unit.gaitDistance = (index + 0.1) * ARTILLERY_STRIDE / 12;
    assert.equal(getMilitaryFrame(unit, 6), 2 + index);
    assert.equal(poses[getMilitaryFrame(unit, 90)][0], 'roll');
  }
  unit.gaitDistance += ARTILLERY_STRIDE / 12;
  assert.equal(getMilitaryFrame(unit), 2);
  unit.moving = false;
  const idle = Array.from({ length: 8 }, (_, i) => getMilitaryFrame(unit, i / 2.5));
  assert.equal(new Set(idle).size, 8);
  assert.ok(idle.every(frame => poses[frame][0] === 'idle'));
  assert.notEqual(getMilitaryFrame({ ...unit, id: 5 }, 0), idle[0]);
  unit.fireT = 0.1;
  assert.equal(getMilitaryFrame(unit, 25), 1);
  assert.equal(getMilitaryFrame({ ...unit, unitType: 'starwars_pulse_cannon', fireT: 0 }, 25), 0);
});

test('walk bob is continuous between grounded contact poses', () => {
  const unit = { type: 'musk', moving: true, animT: 0, gaitDistance: 0, walkPhaseOffset: 0 };
  assert.equal(getMilitaryVerticalOffset(unit), 0);

  unit.gaitDistance = 31 / 4;
  assert.ok(getMilitaryVerticalOffset(unit) < -0.3);

  unit.gaitDistance = 31 / 2;
  assert.ok(Math.abs(getMilitaryVerticalOffset(unit)) < 1e-9);
  unit.moving = false;
  assert.equal(getMilitaryVerticalOffset(unit), 0);
});
