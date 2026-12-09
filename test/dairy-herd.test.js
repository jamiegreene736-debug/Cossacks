import test from 'node:test';
import assert from 'node:assert/strict';
import { dairyCowPose } from '../js/gfx/dairy-herd.js';

test('each cow walks both ways and stops to graze inside the painted pen', () => {
  // Ground footprint measured independently on the 540 × 493 barn thumbnail.
  const corners = [[52, 287], [432, 369], [324, 461], [10, 378]];
  for (let cow = 0; cow < 3; cow++) {
    const frames = new Set();
    const directions = new Set();
    for (let tick = 0; tick < 30 * 28; tick++) {
      const t = tick / 30;
      const pose = dairyCowPose(17, cow, t);
      const next = dairyCowPose(17, cow, t + 0.001);
      frames.add(pose.frame);
      // Keep both ends of the cow's stance behind the rails.
      for (const hoofX of [pose.x - 0.05, pose.x + 0.05]) {
        for (let i = 0; i < corners.length; i++) {
          const [x, y] = corners[i];
          const [bx, by] = corners[(i + 1) % corners.length];
          assert.ok((bx - x) * (pose.y * 493 - y) - (by - y) * (hoofX * 540 - x) > 0);
        }
      }
      if (pose.frame === 3 && next.frame === 3) {
        assert.equal(pose.x, next.x);
        assert.equal(pose.y, next.y);
      } else if (Math.abs(next.x - pose.x) > 0.000001) {
        assert.equal(pose.facing, Math.sign(next.x - pose.x));
        directions.add(pose.facing);
      }
    }
    assert.equal(frames.size, 4);
    assert.equal(directions.size, 2);
  }
});
