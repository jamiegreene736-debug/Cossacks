import { constructionHeight } from './hogwarts-village.js';

// Ignition sequence, in cutout coordinates. Pick the eaves and openings
// individually so water, training yards and the sky between spires stay clear.
export const fireSites = {
  hogwartsTownCenter: [[.21,.68],[.68,.76],[.46,.51],[.78,.54],[.33,.50],[.46,.33],[.15,.85],[.61,.67]],
  hogwartsHouse: [[.41,.44],[.60,.40],[.32,.72],[.61,.75],[.27,.52]],
  hogwartsGabledApothecary: [[.40,.68],[.59,.42],[.29,.40],[.70,.53],[.44,.29]],
  hogwartsTurretHouse: [[.26,.50],[.58,.43],[.38,.73],[.72,.41],[.42,.32]],
  hogwartsMill: [[.34,.57],[.69,.40],[.22,.39],[.81,.60],[.50,.23]],
  hogwartsLumberCamp: [[.45,.44],[.75,.60],[.20,.46],[.79,.34],[.38,.28]],
  hogwartsMine: [[.51,.59],[.32,.49],[.74,.48],[.60,.79],[.50,.30]],
  hogwartsBarracks: [[.41,.31],[.69,.45],[.17,.36],[.82,.22],[.32,.50],[.53,.24]],
  hogwartsStable: [[.42,.59],[.77,.63],[.24,.43],[.55,.26],[.63,.49],[.18,.80]],
  hogwartsFoundry: [[.49,.81],[.72,.62],[.30,.51],[.49,.34],[.22,.19],[.70,.38]],
  hogwartsPrinterShop: [[.38,.68],[.67,.29],[.36,.31],[.69,.51],[.21,.53]],
  hogwartsTower: [[.47,.57],[.57,.31],[.45,.79],[.37,.27],[.50,.14]],
  hogwartsCastle: [[.46,.45],[.77,.49],[.22,.29],[.32,.68],[.59,.30],[.90,.40],[.13,.54],[.54,.69],[.31,.39]],
  hogwartsGreatHall: [[.30,.61],[.66,.46],[.13,.49],[.86,.44],[.50,.28],[.42,.64],[.75,.30],[.25,.29]],
  hogwartsPool: [[.39,.40],[.68,.42],[.53,.16],[.15,.34],[.82,.29]],
  hogwartsBeach: [[.36,.41],[.64,.46],[.55,.22],[.28,.35],[.78,.32]],
};

const clamp = n => Math.max(0, Math.min(1, n));

// Bake one looping sheet at startup. A periodic noise field rises through
// the heat plume, so wisps can separate, curl and dissipate above the source.
export function bakeVillageFlames() {
  const cell = 80, frames = 32;
  const tex = document.createElement('canvas');
  tex.width = frames * cell; tex.height = cell;
  const g = tex.getContext('2d');
  const pixels = g.createImageData(tex.width, cell);
  const noise = new Float32Array(32 * 32);
  let seed = 872;
  for (let i = 0; i < noise.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    noise[i] = seed / 4294967296 - .5;
  }
  function sample(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    let u = x - ix, v = y - iy;
    u *= u * (3 - 2 * u); v *= v * (3 - 2 * v);
    const a = (iy & 31) * 32, b = ((iy + 1) & 31) * 32;
    const l = ix & 31, r = (ix + 1) & 31;
    return (noise[a + l] * (1 - u) + noise[a + r] * u) * (1 - v)
      + (noise[b + l] * (1 - u) + noise[b + r] * u) * v;
  }
  for (let frame = 0; frame < frames; frame++) {
    const phase = frame / frames * Math.PI * 2;
    for (let row = 0; row < cell; row++) {
      const y = .80 - row / cell;
      const wind = y * (.11 + .105 * Math.sin(phase * 2 - y * 11) + .042 * Math.sin(phase * 5 - y * 19));
      for (let col = 0; col < cell; col++) {
        const x = col / cell - .5 - wind;
        const v = y * 12 - frame;
        const curl = sample(x * 9 + 11, v);
        const grain = sample(x * 32 + 3 * curl, v + 8) + .48 * sample(x * 58, v * 2);
        const edge = Math.abs(x + .11 * curl) * 3.15;
        const heat = .86 - edge - 1.35 * y + .53 * curl + .44 * grain;
        const base = clamp(1.2 + y * 10 + curl * .72 + grain * .56);
        const body = clamp(heat * 3.7) * base;
        const halo = clamp(1 - (x * x * 4.8 + (y - .14) ** 2 * 3.4));
        const opacity = (body + (1 - body) * .58 * halo ** 3)
          * clamp(10 * (.8 - y)) * clamp((y + .2) * 10) * clamp(Math.min(col, cell - col - 1) / 6);
        const j = ((row * frames + frame) * cell + col) * 4;
        pixels.data[j] = 255;
        pixels.data[j + 1] = 67 + 186 * clamp(heat + .07) * base;
        pixels.data[j + 2] = 9 + 182 * clamp((heat - .37) * 1.52) * base;
        pixels.data[j + 3] = 255 * opacity;
      }
    }
  }
  g.putImageData(pixels, 0, 0);
  return { tex, frames, cell };
}

// Draw once per damage tier inside the alpha mask. The earlier scorch marks
// persist as the fire spreads and disappear when the building is repaired.
export function bakeScorch(g, facade, stage) {
  const { left, top, w, h, artKey } = facade;
  const sites = facade.sites || fireSites[artKey];
  if (!sites) return;
  g.save();
  g.globalCompositeOperation = 'source-atop';
  g.fillStyle = stage === 2 ? 'rgba(30,20,26,.33)' : 'rgba(51,34,31,.10)';
  g.fillRect(left, top, w, h);
  const r = Math.min(52, Math.sqrt(w * h) * .23) * (stage === 2 ? 1 : .72);
  for (let i = 0; i < Math.ceil(sites.length * stage / 2); i++) {
    const [u, v] = sites[i];
    const x = left + u * w, y = top + v * h;
    const soot = g.createRadialGradient(x, y, 0, x + r * .12, y - r * .26, r);
    soot.addColorStop(0, '#130f14ef');
    soot.addColorStop(.41, '#2b1b1ac2');
    soot.addColorStop(1, '#371e1000');
    g.fillStyle = soot;
    g.fillRect(x - r, y - r * 1.3, r * 2.2, r * 2.3);
  }
  g.restore();
}

// The roof breaks away from the lower walls. Each bay drops under gravity
// after its supports fail. Fire uses the very same pivot and fall trajectory.
const BAYS = 5;
export function fallingBay(facade, index, roof, progress) {
  const { left, top, w, h } = facade;
  const seed = Math.sin(5.3 * index + (roof ? 1.9 : 0));
  const delay = .13 + .072 * seed + (roof ? .08 : 0);
  const t = clamp((progress - delay) / (roof ? .64 : .51));
  const x = left + w * (index + .5) / BAYS;
  const y = top + h * (roof ? .32 : .78);
  const floor = top + h;
  return { x, y, dx: -x * t * .14 + (1 - t) * Math.sin(progress * 56) * 1.2,
    dy: t * t * (floor - y), angle: t * (.26 * seed - x / w * .45),
    alpha: clamp((1 - t) * 3.25) };
}

export function drawFallingMasonry(g, sprite, progress, builtFraction = 1) {
  const { facade, c, x, y, w, h } = sprite;
  const built = constructionHeight(builtFraction);
  g.save();
  // Fragments disappear into the rubble bed instead of passing through it.
  g.beginPath(); g.rect(x - w, y - h, w * 3, 2 * h); g.clip();
  for (const roof of [false, true]) {
    for (let i = 0; i < BAYS; i++) {
      const bay = fallingBay(facade, i, roof, progress);
      if (!bay.alpha) continue;
      g.save();
      g.globalAlpha *= bay.alpha;
      g.translate(bay.x + bay.dx, bay.y + bay.dy); g.rotate(bay.angle); g.translate(-bay.x, -bay.y);
      // Both sides visit the same fracture vertices in opposite order.
      g.beginPath();
      for (const edge of [i, i + 1]) {
        for (let j = 0; j <= 6; j++) {
          const row = (roof ? 0 : 6) + (edge === i ? j : 6 - j);
          const offset = edge === 0 || edge === BAYS ? 0 : .022 * Math.sin(row * 13.7 + edge * 3.2);
          g.lineTo(x + w * (edge / BAYS + offset), y + h * (row / 12 + (row === 6 ? .043 * Math.cos(edge * 5) : 0)));
        }
      }
      g.closePath(); g.clip();
      if (built < 1) {
        g.beginPath(); g.rect(x, facade.top + (1 - built) * facade.h, w, h * built); g.clip();
      }
      g.drawImage(c, x, y, w, h);
      g.restore();
    }
  }
  g.restore();
  // Chips of dressed stone and splintered slate settle in front of the ruin.
  for (let i = 0; i < 24; i++) {
    const t = clamp((progress - .18 - .16 * Math.sin(i * 11)) / .62);
    if (!t || t === 1) continue;
    const across = Math.sin(i * 2.4), size = 2.7 + 1.9 * Math.cos(i * 3.4);
    const px = across * w * (.29 + .23 * t);
    const py = (facade.top + h * .96) - h * (.15 + .15 * Math.cos(i)) * (1 - t)
      - h * .13 * 4 * t * (1 - t);
    g.save(); g.translate(px, py); g.rotate(t * (6 + i * .8));
    g.globalAlpha *= clamp((1 - t) * 4);
    g.fillStyle = i % 3 ? '#735744' : '#292733'; g.fillRect(-size, 0, size * 2, size);
    g.fillStyle = i % 3 ? '#ceb18b' : '#655e62'; g.fillRect(-size, 0, size * 1.8, size * .42);
    g.restore();
  }
}

export function drawVillageFire(g, facade, b, time, intensity, fire, smoke) {
  const { artKey, left, top, w, h } = facade;
  const sites = facade.sites || fireSites[artKey];
  const progress = b.duration ? b.age / b.duration : 0;
  const seed = (b.fireSeed || b.id) % 137;
  const built = constructionHeight(b.builtFraction ?? b.progress ?? 1);
  const size = Math.min(94, Math.sqrt(w * h) * (facade.sites ? .365 : .43)) * (.52 + .78 * intensity);
  const alpha = g.globalAlpha;
  for (let i = 0; i < sites.length; i++) {
    const spread = b.duration ? 1 : clamp(intensity * sites.length - i);
    if (!spread) break;
    let [u, opening] = sites[i];
    const v = Math.max(opening, 1 - built);
    if (facade.courses && v > opening) {
      // During construction an upper opening may have no stone directly
      // beneath it. Keep the ignition on the nearest solid part of this lift.
      const row = facade.courses[Math.floor(v * facade.courses.length)];
      if (!row?.length) continue;
      u = row.reduce((a, b) => Math.abs(a - u) < Math.abs(b - u) ? a : b);
    }
    let x = left + u * w, y = top + v * h;
    if (progress) {
      const bay = fallingBay(facade, Math.floor(u * BAYS), v < .5, progress);
      const dx = x - bay.x, dy = y - bay.y;
      x = bay.x + bay.dx + dx * Math.cos(bay.angle) - dy * Math.sin(bay.angle);
      const falling = bay.y + bay.dy + dx * Math.sin(bay.angle) + dy * Math.cos(bay.angle);
      y = Math.min(top + h, falling * bay.alpha + (top + h * .95) * (1 - bay.alpha));
    }
    const phase = time * (.94 + .08 * Math.sin(i * 13)) + seed + i * 1.618;
    const d = size * (.89 + .15 * Math.sin(phase * 5) + .08 * Math.sin(phase * 11));
    const strength = spread * (.38 + .62 * built) * clamp(intensity * 3) * clamp((1 - progress) * 4);
    g.globalAlpha = alpha * strength;
    for (let k = 0; k < 3; k++) {
      const t = (phase * .59 + k / 3) % 1;
      const diameter = size * (.53 + 1.36 * t);
      const a = Math.floor(Math.sin(t * Math.PI) * (smoke.alphas - 1) * .88);
      g.drawImage(smoke.tex, a * smoke.cell, (k + i) % smoke.shapes * smoke.cell,
        smoke.cell, smoke.cell, x + size * t * t * .74 - diameter / 2,
        y - size * (.16 + t * 1.38) - diameter / 2, diameter, diameter);
    }
    const cell = fire.cell, frame = Math.floor(phase * fire.frames) % fire.frames;
    const height = d * (.99 + .24 * Math.sin(phase * 3.12 + i * 3.3));
    g.drawImage(fire.tex, frame * cell, 0, cell, cell, x - d / 2, y - .80 * height, d, height);
    for (let k = 0; k < 3; k++) {
      const t = (phase * .87 + k * .347) % 1;
      g.globalAlpha = alpha * strength * (1 - t * t);
      g.fillStyle = t < .36 ? '#fff8ae' : '#ff9b3d';
      g.fillRect(x + d * (.43 * t * t + .21 * Math.sin(t * 8 + i + k)), y - d * (.23 + .93 * t), 1.25, 2 - t);
    }
  }
  g.globalAlpha = alpha;
}
