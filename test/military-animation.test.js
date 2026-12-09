import assert from 'node:assert/strict';
import test from 'node:test';

import {
  getMilitaryFrame, getMilitaryVerticalOffset, MILITARY_FRAME, MILITARY_WALK_FRAME_COUNT,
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

test('stopped troops return to ready and attack presentation', () => {
  const unit = { type: 'cav', moving: false, fireT: 0, animT: 0 };
  assert.equal(getMilitaryFrame(unit), MILITARY_FRAME.READY);

  unit.fireT = 0.1;
  assert.equal(getMilitaryFrame(unit), MILITARY_FRAME.ATTACK);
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

test('field guns rotate their cached spokes by ground covered and keep their fire pose', () => {
  const unit = { type: 'gun', moving: true, fireT: 0, gaitDistance: 0 };
  const steps = [];
  for (let i = 0; i <= 4; i++) {
    unit.gaitDistance = (i + 0.1) * Math.PI * 20 / 48;
    steps.push(getMilitaryFrame(unit));
  }
  assert.deepEqual(steps, [2, 3, 4, 5, 2]);
  unit.fireT = 0.1;
  assert.equal(getMilitaryFrame(unit), 1);
  unit.moving = false;
  unit.fireT = 0;
  assert.equal(getMilitaryFrame(unit), 0);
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
