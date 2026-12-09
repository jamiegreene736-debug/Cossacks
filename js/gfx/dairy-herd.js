import { getProductionArt } from './art-assets.js';

const QUARTER_TURN = Math.PI / 2;
const LEG_SECONDS = 7;
const WALK_SECONDS = 4.8;
const WALK_FRAMES = [0, 2, 1, 2];

// Coordinates are fractions of the dairy sprite, measured at hoof level.
// Three staggered cows share an oval inside the rails. Each walks a quarter
// of a lap, then stops to graze while her neighbours continue around the yard.
export function dairyCowPose(buildingId, index, time) {
  const elapsed = time + (buildingId % 31) * 0.73 + index * (4 * LEG_SECONDS / 3);
  const leg = Math.floor(elapsed / LEG_SECONDS);
  const local = elapsed - leg * LEG_SECONDS;
  const progress = Math.min(local / WALK_SECONDS, 1);
  const angle = (leg + progress) * QUARTER_TURN + 0.3;
  const along = Math.cos(angle);
  const across = Math.sin(angle);
  const x = 0.382 + 0.232 * along - 0.041 * across;
  const y = 0.743 + 0.061 * along + 0.045 * across;
  const facing = -0.232 * across - 0.041 * along > 0 ? 1 : -1;
  const walking = local < WALK_SECONDS;
  const frame = walking ? WALK_FRAMES[Math.floor(local * 5) % 4] : 3;
  return { x, y, facing, frame, index };
}

export function drawDairyHerd(ctx, pen, buildingId, time) {
  const sheet = getProductionArt('dairyCattle');
  if (!sheet) return;
  const cows = [0, 1, 2].map(index => dairyCowPose(buildingId, index, time));
  cows.sort((a, b) => a.y - b.y);
  const frameW = sheet.naturalWidth / 4;
  const frameH = sheet.naturalHeight / 2;
  for (const cow of cows) {
    const width = pen.w * (cow.index === 2 ? 0.153 : 0.165);
    const height = width * frameH / frameW;
    ctx.save();
    ctx.translate(pen.x + cow.x * pen.w, pen.y + cow.y * pen.h);
    ctx.scale(-cow.facing, 1); // The source poses face left.
    ctx.fillStyle = 'rgba(53, 40, 24, 0.25)';
    ctx.beginPath();
    ctx.ellipse(0, -height * 0.035, width * 0.36, height * 0.085, 0, 0, Math.PI * 2);
    ctx.fill();
    const row = cow.index === 0 ? 0 : 1;
    ctx.drawImage(sheet, cow.frame * frameW, row * frameH, frameW, frameH,
      -width / 2, -height, width, height);
    ctx.restore();
  }
}
