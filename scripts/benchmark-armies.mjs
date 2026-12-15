// Reproducible six-town stress scene. Measure only the simulation and AI,
// including the initial path searches. No rendering, wall clock or network input.
import { Commander } from '../js/ai.js';
import { SIM_STEP } from '../js/config.js';
import { createBuilding } from '../js/economy.js';
import { applyMoveOrder } from '../js/formations.js';
import { createWorld, spawnUnit, step } from '../js/sim.js';
import { OPENING_PEACE_SECONDS } from '../js/truce.js';

let seed = 41;
Math.random = () => {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

const world = createWorld({ difficulty: 'hard' });
world.time = OPENING_PEACE_SECONDS + 1;
const commanders = world.sides.map((_, i) => new Commander(world, i, world.difficulty)).slice(1);
const roster = ['musk', 'pike', 'musk', 'cav', 'musk', 'gun'];
for (const [side, town] of world.sides.entries()) {
  const x = side % 2 ? 8350 : 1250;
  const y = [3000, 3000, 1350, 4650, 4650, 1350][side];
  for (let i = 0; i < 72; i++) {
    const type = i % 12 === 0 ? 'tower' : i % 3 ? 'wall' : 'house';
    world.buildings.push(createBuilding(side, type, x - 400 + (i % 9) * 102,
      y - 400 + Math.floor(i / 9) * 105, true, { nation: town.nation }));
  }
  for (let i = 0; i < 30; i++) spawnUnit(world, side, 'villager', x + i * 9, y + 480);
  const troops = Array.from({ length: 500 }, (_, i) => spawnUnit(world, side,
    roster[i % roster.length], x + (side % 2 ? -1 : 1) * (520 + Math.floor(i / 26) * 16),
    y - 200 + (i % 26) * 16));
  applyMoveOrder(troops, side % 2 ? 1900 : 7700, 3000, 'line');
}

const times = [];
for (let i = 0; i < 240; i++) {
  const start = performance.now();
  step(world, SIM_STEP);
  for (const commander of commanders) commander.update(SIM_STEP);
  times.push(performance.now() - start);
}
const moving = world.active.filter(unit => unit.moving).length;
if (world.state !== 'running' || moving < 1500) throw new Error('Army march did not run');
times.sort((a, b) => a - b);
const mean = times.reduce((sum, ms) => sum + ms, 0) / times.length;
console.log(`${world.active.length} units, ${moving} moving, ${times.length} ticks`);
console.log(`Mean ${mean.toFixed(2)} ms, p95 ${times[Math.ceil(times.length * .95) - 1].toFixed(2)} ms, budget ${(1000 * SIM_STEP).toFixed(2)} ms`);
