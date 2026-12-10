// The track through the entrance is painted on the ground below the leaves.
// Long wheel ruts distinguish the open arch from the horizontal masonry courses.
import { fortificationAxis } from '../fortifications.js';
import { GATE_BODY_WIDTH } from '../fortification-dimensions.js';
import { GATE_ARCH } from './gatehouse-geometry.js';

const reach = GATE_BODY_WIDTH / 2 + 21;
const width = (GATE_ARCH.clear + 4) * 2, length = (reach + 2) * 2;
let threshold = null;

function bakeThreshold() {
  const canvas = document.createElement('canvas');
  canvas.width = width * 3;
  canvas.height = length * 3;
  const g = canvas.getContext('2d');
  g.scale(3, 3);
  g.translate(width / 2, length / 2);
  let seed = 194923;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  // A feathered grit shoulder lets both ends disappear into the terrain.
  const dirt = g.createLinearGradient(0, -reach, 0, reach);
  dirt.addColorStop(0, 'rgba(145,125,88,0)');
  dirt.addColorStop(0.14, 'rgba(145,125,88,.75)');
  dirt.addColorStop(0.34, '#87765c'); dirt.addColorStop(0.5, '#716650');
  dirt.addColorStop(0.66, '#87765c');
  dirt.addColorStop(0.86, 'rgba(145,125,88,.75)');
  dirt.addColorStop(1, 'rgba(145,125,88,0)');
  g.fillStyle = dirt;
  g.beginPath();
  const edge = GATE_ARCH.clear + 0.6;
  for (const sign of [-1, 1]) {
    for (let index = 0; index <= 30; index++) {
      const t = sign < 0 ? index / 30 : 1 - index / 30;
      const y = (t * 2 - 1) * reach;
      const flare = Math.max(0, Math.abs(y) - GATE_BODY_WIDTH / 2) * 0.10;
      const x = sign * (edge + random() + flare);
      if (!index && sign < 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
  }
  g.closePath(); g.fill();
  g.save(); g.clip();
  // Stagger hand-set cobbles through the entire vault. The irregular ends
  // settle into the approach gravel, while the wheel tracks polish the crowns.
  const stone = ['#aa987d', '#b3a187', '#a29077', '#b4a58e', '#958873'];
  for (let row = -10; row <= 10; row++) {
    const y = row * 4.55;
    let x = -edge - (row % 2 === 0 ? 4.3 : 0);
    while (x < edge + 2) {
      const span = 5.5 + random() * 3.8;
      const fade = Math.min(1, (reach - Math.abs(y)) / 11);
      g.globalAlpha = Math.max(0, fade - random() * (1 - fade));
      g.beginPath();
      g.roundRect(x + .24, y + .23 + random() * .27, span - .58, 3.94, .85);
      g.fillStyle = stone[Math.floor(random() * stone.length)]; g.fill();
      g.strokeStyle = '#756b59'; g.lineWidth = .36; g.stroke();
      g.fillStyle = 'rgba(232,214,177,.49)';
      g.fillRect(x + 1.2, y + .65, span - 2.5, .34);
      x += span;
    }
  }
  g.globalAlpha = 1;
  const vault = g.createLinearGradient(0, -reach, 0, reach);
  for (const [at, shade] of [[0,0],[.18,0],[.29,.26],[.5,.5],[.71,.29],[.82,0],[1,0]]) {
    vault.addColorStop(at, 'rgba(45,40,34,' + shade + ')');
  }
  g.fillStyle = vault; g.fillRect(-edge - 2, -reach, width, 2 * reach);
  for (let i = 0; i < 1700; i++) {
    const y = (random() * 2 - 1) * reach;
    const fade = Math.min(1, (reach - Math.abs(y)) / 13);
    g.globalAlpha = fade * (0.13 + 0.28 * random());
    g.fillStyle = random() < 0.48 ? '#504a39' : '#d1bd92';
    g.fillRect((random() * 2 - 1) * (edge + 2), y, 0.25 + random() * 0.65, 0.27 + random() * 0.82);
  }
  g.globalAlpha = 1;
  for (const sign of [-1, 1]) {
    // The approaches widen slightly on leaving the shelter of the vault.
    for (const [offset, size, tint] of [[0, 3.4, 'rgba(79,66,46,.24)'],
      [0.1, 1.05, 'rgba(76,63,45,.47)'], [-0.85, 0.6, 'rgba(217,192,145,.46)']]) {
      const trail = g.createLinearGradient(0, -reach, 0, reach);
      trail.addColorStop(0, 'transparent'); trail.addColorStop(0.13, tint);
      trail.addColorStop(0.87, tint); trail.addColorStop(1, 'transparent');
      g.strokeStyle = trail; g.lineWidth = size; g.lineJoin = 'round'; g.beginPath();
      for (let i = 0; i <= 36; i++) {
        const y = reach * (i / 18 - 1);
        const x = sign * (8 + 1.1 * (y / reach) ** 2) + 0.35 * Math.sin(y * 0.095) + offset;
        if (i) g.lineTo(x, y); else g.moveTo(x, y);
      }
      g.stroke();
    }
  }
  g.restore();
  return canvas;
}

export function drawGateThreshold(g, gate) {
  const axis = fortificationAxis(gate.orientation);
  threshold ||= bakeThreshold();
  g.save();
  g.transform(axis.x, axis.y, -axis.y, axis.x, gate.x, gate.y);
  g.drawImage(threshold, -width / 2, -length / 2, width, length);
  g.restore();
}
