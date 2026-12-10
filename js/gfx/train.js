// Rolling stock is depth-sorted at each vehicle's actual track position. Its
// plan rotates with the map, while its height and rising exhaust stay upright.
import { getTrainCarriagePoses } from '../railways.js';
import { LOCOMOTIVE_ANCHORS, drawSteamLocomotive } from './locomotive.js';
import { drawTrainCarriage } from './train-carriages.js';

const exhaustHistory = new WeakMap();
const cloudStamps = new Map();
const PUFF_INTERVAL = 0.16;
const PUFF_LIFE = 2.2;

function puffStamp(kind) {
  if (cloudStamps.has(kind)) return cloudStamps.get(kind);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 72;
  const g = canvas.getContext('2d');
  const shades = kind === 'steam' ? ['243,240,222', '185,190,187'] : ['151,144,132', '89,87,84'];
  // Small overlapping lobes keep a single soft outline as a puff expands.
  for (const [x, y, radius, tint] of [
    [39, 40, 27, 1],
    [23, 34, 19, 1],
    [47, 31, 20, 0],
    [33, 25, 20, 0],
    [23, 45, 15, 1],
    [42, 34, 15, 0],
  ]) {
    const grad = g.createRadialGradient(x - 2, y - 3, 0, x, y, radius);
    grad.addColorStop(0, 'rgba(' + shades[tint] + ',.66)');
    grad.addColorStop(0.48, 'rgba(' + shades[tint] + ',.45)');
    grad.addColorStop(1, 'rgba(' + shades[tint] + ',0)');
    g.fillStyle = grad;
    g.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }
  cloudStamps.set(kind, canvas);
  return canvas;
}

function drawPuff(ctx, stamp, x, y, radius, opacity, squash = 1) {
  ctx.globalAlpha = opacity;
  const height = radius * squash;
  ctx.drawImage(stamp, x - radius, y - height, radius * 2, height * 2);
}

function sampleExhaust(train, pose, time) {
  const stack = LOCOMOTIVE_ANCHORS.stack;
  const dx = Math.cos(pose.rotation),
    dy = Math.sin(pose.rotation);
  const x = pose.x + dx * stack.along,
    y = pose.y + dy * stack.along;
  const tick = Math.floor(time / PUFF_INTERVAL);
  const speed = train.paused ? 0 : train.visualSpeed || 0;
  let history = exhaustHistory.get(train);
  if (
    !history ||
    time < history.time ||
    time - history.time > PUFF_LIFE ||
    Math.hypot(x - history.x, y - history.y) > 120
  ) {
    // Seed an already-running engine when the train enters the viewport.
    history = { puffs: [], tick, x, y, time };
    for (let i = Math.ceil(PUFF_LIFE / PUFF_INTERVAL); i >= 0; i--) {
      const born = (tick - i) * PUFF_INTERVAL;
      history.puffs.push({
        born,
        x: x - dx * speed * (time - born),
        y: y - dy * speed * (time - born),
        serial: tick - i,
      });
    }
    exhaustHistory.set(train, history);
  } else {
    for (let step = history.tick + 1; step <= tick; step++) {
      const born = step * PUFF_INTERVAL;
      const fraction = Math.min(1, Math.max(0, (born - history.time) / (time - history.time)));
      history.puffs.push({
        born,
        x: history.x + (x - history.x) * fraction,
        y: history.y + (y - history.y) * fraction,
        serial: step,
      });
    }
    while (history.puffs.length && time - history.puffs[0].born > PUFF_LIFE) history.puffs.shift();
    Object.assign(history, { tick, time, x, y });
  }
  return history.puffs;
}

function drawStackExhaust(ctx, train, pose, time, rotation) {
  const cos = Math.cos(rotation),
    sin = Math.sin(rotation);
  const active = !train.paused && train.visualSpeed > 1;
  const steam = puffStamp('steam'),
    smoke = puffStamp('smoke');
  ctx.save();
  for (const puff of sampleExhaust(train, pose, time)) {
    const age = Math.max(0, time - puff.born);
    const t = age / PUFF_LIFE;
    if (t >= 1) continue;
    const n = Math.sin(puff.serial * 2.39 + (train.id || 1));
    const dx = puff.x - pose.x + age * (5.5 + n * 2);
    const dy = puff.y - pose.y + age * 1.8;
    const x = cos * dx - sin * dy;
    const y =
      sin * dx +
      cos * dy -
      LOCOMOTIVE_ANCHORS.stack.height -
      age * (active ? 20 : 16) -
      Math.sin(t * Math.PI) * 2.7;
    const radius = (active ? 4.2 : 2.8) + t * (active ? 20 : 13);
    const density = (1 - t) * (active ? 0.67 : 0.36);
    drawPuff(ctx, active && puff.serial % 4 !== 0 ? smoke : steam, x, y, radius, density, 0.92);
  }
  ctx.restore();
}

function drawSteamAtWheels(ctx, angle, phase, speed) {
  if (speed < 1) return;
  const cylinder = LOCOMOTIVE_ANCHORS.cylinders;
  const front = Math.cos(angle) >= 0 ? 1 : -1;
  const steam = puffStamp('steam');
  ctx.save();
  for (const side of [-front, front]) {
    for (let i = 0; i < 4; i++) {
      const t = (((phase / (2 * Math.PI) + i / 4 + (side > 0 ? 0.42 : 0)) % 1) + 1) % 1;
      const along = cylinder.along - 14 * t;
      const across = side * (cylinder.across + 7 * t);
      drawPuff(
        ctx,
        steam,
        Math.cos(angle) * along - Math.sin(angle) * across,
        Math.sin(angle) * along + Math.cos(angle) * across - cylinder.height - 4 * t,
        2.2 + t * 6.4,
        (1 - t) * 0.29,
        0.68,
      );
    }
  }
  ctx.restore();
}

function drawLampLight(ctx, angle, time) {
  const dusk = Math.max(0, Math.sin(time * 0.035 - 1.15));
  if (dusk < 0.1) return;
  const lamp = LOCOMOTIVE_ANCHORS.lamp;
  ctx.save();
  ctx.translate(lamp.along * Math.cos(angle), lamp.along * Math.sin(angle) - lamp.height);
  ctx.rotate(angle);
  const light = ctx.createLinearGradient(0, 0, 81, 0);
  light.addColorStop(0, 'rgba(255,227,146,' + 0.18 * dusk + ')');
  light.addColorStop(1, 'rgba(255,233,183,0)');
  ctx.fillStyle = light;
  ctx.beginPath();
  ctx.moveTo(0, -1);
  ctx.lineTo(81, -14);
  ctx.lineTo(81, 14);
  ctx.lineTo(0, 1);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function drawTrainGround(ctx, poses, rotation) {
  ctx.save();
  for (let i = 0; i < poses.length; i++) {
    const p = poses[i];
    const length = Math.hypot(p.frontCoupler.x - p.rearCoupler.x, p.frontCoupler.y - p.rearCoupler.y);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rotation);
    const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    shadow.addColorStop(0, 'rgba(24,21,21,.41)');
    shadow.addColorStop(0.74, 'rgba(30,25,24,.26)');
    shadow.addColorStop(1, 'rgba(30,25,24,0)');
    ctx.translate(2.5, 3);
    ctx.scale(Math.max(10, length * 0.59), 15.5);
    ctx.fillStyle = shadow;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
    if (i === 0) continue;
    const a = poses[i - 1].frontCoupler,
      b = p.rearCoupler;
    // World offset that becomes a vertical lift when the view turns.
    const xLift = -Math.sin(rotation) * 5,
      yLift = -Math.cos(rotation) * 5;
    ctx.strokeStyle = '#32302b';
    ctx.lineWidth = 2.3;
    ctx.beginPath();
    ctx.moveTo(a.x + xLift, a.y + yLift);
    ctx.lineTo(b.x + xLift, b.y + yLift);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawTrainVehicle(ctx, pose, train, time, rotation, bodyOnly = false) {
  ctx.save();
  ctx.translate(pose.x, pose.y);
  ctx.rotate(-rotation);
  const angle = pose.rotation + rotation;
  const phase = (Number(train.distanceTravelled) || 0) / 9.4;
  if (pose.role === 'locomotive') {
    const speed = train.paused ? 0 : train.visualSpeed || 0;
    if (!bodyOnly) drawLampLight(ctx, angle, time);
    drawSteamLocomotive(ctx, angle, phase, speed, time);
    if (!bodyOnly) {
      drawSteamAtWheels(ctx, angle, phase, speed);
      drawStackExhaust(ctx, train, pose, time, rotation);
    }
  } else {
    drawTrainCarriage(ctx, pose.role, angle, phase, pose.index, time);
  }
  ctx.restore();
}

// Also used by standalone previews where the world may not be present.
export function drawHogwartsTrain(ctx, train, time = 0, world = null, rotation = null) {
  if (!train) return;
  if (rotation === null) {
    const transform = ctx.getTransform();
    rotation = Math.atan2(transform.b, transform.a);
  }
  const poses = getTrainCarriagePoses(world, train);
  drawTrainGround(ctx, poses, rotation);
  const depth = (p) => Math.sin(rotation) * p.x + Math.cos(rotation) * p.y;
  for (const pose of poses.slice().sort((a, b) => depth(a) - depth(b))) {
    drawTrainVehicle(ctx, pose, train, time, rotation);
  }
}
