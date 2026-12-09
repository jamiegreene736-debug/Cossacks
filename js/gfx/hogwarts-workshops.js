// Working yards lie on the map, below lanes, building shadows and feet.
// Only the short dressed threshold follows the upright, camera-facing door.
import { getProductionArt } from './art-assets.js';

const TAU = 2 * Math.PI;
const WORKSHOPS = Object.freeze({
  foundry: { bed: '#625951', stone: ['#6b6760', '#766d60', '#8c7c68', '#675d51', '#78756d'],
    texture: 'countryRoad', draw: foundryFloor },
  mine: { bed: '#6e7168', stone: ['#6c716e', '#7b7e78', '#818278', '#777971', '#6f7474'],
    texture: 'countryRoad', draw: mineFloor },
  lumber_camp: { bed: '#9a8161', stone: ['#8b8170', '#8b7961', '#897961', '#9a8c73', '#776f5c'],
    texture: 'countrySoil', draw: lumberFloor },
  stable: { bed: '#8b795d', stone: ['#807467', '#847a69', '#8e8372', '#877662', '#8a7d68'],
    texture: 'countryRoad', draw: stableFloor },
});

export function workshopThresholdStones(type) {
  return WORKSHOPS[type]?.stone;
}

export function getWorkshopYard(node) {
  if (node.nation !== 'hogwarts' || !WORKSHOPS[node.type] || !node.site) return null;
  const angle = node.placementRotation || 0, cos = Math.cos(angle), sin = Math.sin(angle);
  // Offset the worn earth toward the original service side, so it can disappear
  // behind the roof when viewed from the other direction. Its centre and wear
  // marks stay fixed regardless of which side of the facade is on screen.
  const side = node.type === 'stable' || node.type === 'lumber_camp' ? 1 : -1;
  const across = side * node.site.width * 0.10, forward = node.site.depth * 0.32;
  const rx = Math.ceil(node.site.width * 0.48 + 7), ry = Math.ceil(node.site.depth * 0.52 + 17);
  return { type: node.type, x: node.x + cos * across - sin * forward,
    y: node.y + sin * across + cos * forward, angle, rx, ry, radius: Math.hypot(rx, ry) + 2 };
}

function line(g, ax, ay, bx, by, width, ink) {
  g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by);
  g.strokeStyle = ink; g.lineWidth = width; g.stroke();
}

function plate(g, x, y, w, h, tone) {
  // A weathered slab in the ground plane. Its dark rim is subpixel at battle zoom.
  g.fillStyle = '#514d42'; g.fillRect(x, y, w, h);
  g.fillStyle = tone; g.fillRect(x + 0.5, y + 0.5, w - 1, h - 1);
  line(g, x + 0.85, y + 0.72, x + w - 1, y + 0.72, 0.55, 'rgba(208,197,173,.5)');
}

function foundryFloor(g, rx, ry, random) {
  // Old casting floor, with pairs of shallow mould impressions and iron dust.
  g.save(); g.translate(-rx * 0.42, ry * 0.48); g.rotate(-0.14);
  const tones = ['#756d61', '#706960', '#68635c', '#7e7568'];
  for (let row = 0; row < 2; row++) for (let col = 0; col < 3; col++) {
    const x = -16 + col * 10.8, y = -5.6 + row * 5.7;
    plate(g, x, y, 10.6, 5.5, tones[Math.floor(random(0, tones.length))]);
    line(g, x + 1.4, y + 2, x + 8.6, y + 2, 0.95, '#554f45');
    line(g, x + 1.4, y + 3.6, x + 8.6, y + 3.6, 0.7, '#575247');
  }
  g.restore();
  for (let i = 0; i < 82; i++) {
    const x = random(-0.9, 0.40) * rx, y = random(-0.17, 0.88) * ry;
    g.fillStyle = i % 3 ? 'rgba(47,46,43,.48)' : 'rgba(149,108,75,.77)';
    g.fillRect(x, y, random(0.4, 1.25), random(0.35, 0.70));
  }
}

function mineFloor(g, rx, ry, random) {
  // Spoil grades from dark slate to small, split, freshly broken faces.
  for (let i = 0; i < 125; i++) {
    const lobe = i % 3 ? -0.64 : 0.52;
    const x = (lobe + (random() + random() - 1) * 0.38) * rx;
    const y = (0.32 + (random() + random() - 1) * 0.59) * ry;
    const w = random(0.55, 3.2), h = w * random(0.38, 0.72);
    g.fillStyle = ['#585c56', '#70746d', '#898b7e', '#68716d'][i % 4];
    g.beginPath(); g.moveTo(x - w, y + h * 0.2); g.lineTo(x - w * 0.5, y - h);
    g.lineTo(x + w * 0.46, y - h * 0.9); g.lineTo(x + w, y + h * 0.36);
    g.lineTo(x + w * 0.2, y + h); g.closePath(); g.fill();
    line(g, x - w * 0.68, y - h * 0.55, x + w * 0.3, y - h * 0.72,
      0.42, 'rgba(191,193,174,.66)');
  }
}

function lumberFloor(g, rx, ry, random) {
  // Two low timber skids under a small drying stack. The painted camp already
  // has roundwood and stacked short billets at its doorway.
  g.save(); g.translate(rx * 0.48, ry * 0.37); g.rotate(-0.27);
  for (const x of [-8, 6]) plate(g, x, -6, 2.8, 12.8, '#645642');
  const tones = ['#967855', '#b19870', '#a48b64', '#8f795c'];
  for (let j = 0; j < 4; j++) {
    const left = -16 + random(-1.3, 1.1), y = -4.5 + j * 2.5;
    const end = 16 + random(-1.9, 1.3);
    plate(g, left, y, end - left, 2.5, tones[j]);
    line(g, left + random(1, 5), y + 1.25, end - random(2, 7), y + 1.56,
      0.4, 'rgba(90,66,45,.64)');
  }
  g.restore();
  for (let i = 0; i < 98; i++) {
    const x = (0.28 + (random() + random() - 1) * 0.61) * rx;
    const y = (0.40 + (random() + random() - 1) * 0.5) * ry;
    line(g, x, y, x + random(-1.5, 2.6), y + random(-1.4, 1.3), random(0.35, 0.8),
      i % 3 ? '#b49d75' : '#77674f');
  }
}

function stableFloor(g, rx, ry, random) {
  // Hoofprints follow two overlapping turns through the yard. Each shoe is
  // pressed into the earth with a worn opening, rather than a solid oval.
  // Wash water drains into this flush slip-resistant grate by the stalls.
  g.save(); g.translate(rx * 0.49, ry * 0.47); g.rotate(-0.31);
  plate(g, -12, -3.8, 24, 7.6, '#847b65');
  g.fillStyle = '#484840'; g.fillRect(-10.7, -2.55, 21.4, 5.1);
  for (let x = -9.6; x < 10; x += 2.35) {
    line(g, x, -2.45, x + 0.25, 2.35, 1.1, '#928879');
  }
  g.restore();
  for (let trail = 0; trail < 2; trail++) {
    for (let i = 0; i < 12; i++) {
      const t = i / 11, side = i % 2 ? 1 : -1;
      const x = rx * (-0.65 + 1.28 * t);
      const y = (0.1 + trail * 0.31 + Math.sin(t * Math.PI) * 0.36) * ry + side * 2.4;
      g.strokeStyle = 'rgba(70,60,47,.64)'; g.lineWidth = random(0.65, 1);
      g.beginPath(); g.ellipse(x, y, 1.17, 1.55, 1.25 - t * 1.2, 0.48, 5.76); g.stroke();
    }
  }
  for (let i = 0; i < 96; i++) {
    const x = (0.52 + (random() + random() - 1) * 0.4) * rx;
    const y = (0.35 + (random() + random() - 1) * 0.50) * ry;
    line(g, x, y, x + random(-2.9, 2.7), y + random(-2.0, 2.0), 0.48,
      i % 3 ? '#b09c70' : '#877957');
  }
}

function bakeWorkshopYard(yard, random) {
  const { rx, ry } = yard, material = WORKSHOPS[yard.type], scale = 1.5;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(rx * 2 * scale); canvas.height = Math.ceil(ry * 2 * scale);
  const g = canvas.getContext('2d');
  g.scale(scale, scale); g.translate(rx, ry);
  // Build the worn footprint from overlapping soft patches, including an
  // irregular feathered edge. Source-atop keeps all grit inside that footprint.
  for (let i = 0; i < 21; i++) {
    const t = i * TAU / 21;
    g.save();
    g.translate(Math.cos(t) * rx * random(0.31, 0.52), Math.sin(t) * ry * random(0.30, 0.54));
    g.scale(rx * random(0.39, 0.60), ry * random(0.34, 0.60));
    const fade = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    fade.addColorStop(0, '#fff'); fade.addColorStop(0.59, 'rgba(255,255,255,.92)');
    fade.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = fade;
    g.fillRect(-1, -1, 2, 2); g.restore();
  }
  g.globalCompositeOperation = 'source-atop';
  g.fillStyle = material.bed; g.fillRect(-rx, -ry, rx * 2, ry * 2);
  const tex = getProductionArt(material.texture);
  if (tex) {
    const w = tex.naturalWidth || tex.width, h = tex.naturalHeight || tex.height;
    const sw = Math.min(w, rx * 5), sh = Math.min(h, ry * 5);
    g.globalAlpha = 0.57;
    g.drawImage(tex, random(0, w - sw), random(0, h - sh), sw, sh, -rx, -ry, rx * 2, ry * 2);
    g.globalAlpha = 1;
  }
  material.draw(g, rx, ry, random);
  return canvas;
}

// A tile may bisect a workshop. Both halves use the very same stamp and seed.
export function workshopGroundLayer(yard, random) {
  let stamp;
  return g => {
    stamp ||= bakeWorkshopYard(yard, random);
    g.save(); g.translate(yard.x, yard.y); g.rotate(yard.angle);
    g.drawImage(stamp, -yard.rx, -yard.ry, yard.rx * 2, yard.ry * 2);
    g.restore();
  };
}
