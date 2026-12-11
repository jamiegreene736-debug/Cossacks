// Orthographic meshes baked by scripts/render_frontier.py. The ground plane
// is projected from the model origin; antennae do not move the paving.
export const FRONTIER = Object.freeze({
  town_center: { w: 940, h: 838, base: 0.7343, width: 350 },
  house:       { w: 894, h: 940, base: 0.7296, width: 165 },
  mill:        { w: 781, h: 940, base: 0.8294, width: 169 },
  lumber_camp: { w: 885, h: 940, base: 0.8140, width: 191 },
  mine:        { w: 764, h: 940, base: 0.7917, width: 172 },
  barracks:    { w: 940, h: 839, base: 0.7775, width: 254 },
  stable:      { w: 940, h: 797, base: 0.7707, width: 267 },
  foundry:     { w: 870, h: 940, base: 0.7779, width: 238 },
  tower:       { w: 339, h: 940, base: 0.9070, width: 140 },
  castle:      { w: 1320, h: 1294, base: 0.7882, width: 548 },
});

export function frontierProfile(building) {
  return building.nation === 'starwars' && FRONTIER[building.type];
}

export function frontierExtent(building) {
  const model = frontierProfile(building);
  return model ? Math.ceil(model.width * model.h / model.w * model.base) + 80
    : building.type === 'castle' ? 300 : 190;
}

export function facadeFacing(rotation, view) {
  return Math.cos((rotation || 0) + (view || 0)) < -0.001 ? -1 : 1;
}

const clamp = x => Math.min(1, Math.max(0, x));
export const assembly = progress => clamp((progress - 0.035) / 0.92);

// A pair of telescoping masts carries the welding head along the current
// deck. Its position follows the opaque cross section, even on narrow spires.
export function drawAssembly(g, sprite, progress, time, id, repair = false) {
  const { c, x, y, w, h, groundShadow } = sprite;
  const p = assembly(progress);
  const level = y + h * (1 - p);
  if (!repair && p > 0) {
    g.save();
    g.beginPath();
    g.rect(x, level, w, h * p);
    g.clip();
    g.drawImage(c, x, y, w, h);
    g.restore();
  }
  if (progress >= 1) return;
  const phase = time * 2.7 + id;
  const cols = groundShadow.columns;
  let left = 0, right = 0;
  for (const column of cols) {
    if (!column || column.roof > level || column.foot < level) continue;
    left = Math.min(left, column.x);
    right = Math.max(right, column.x);
  }
  const rail = Math.min(level, 0);
  const foot = y + h;
  g.save();
  g.globalAlpha *= clamp((1 - progress) * 14) * (repair ? 0.78 : 1);
  if (!repair) {
    g.fillStyle = 'rgba(44,51,56,.70)';
    g.beginPath();
    g.ellipse(0, 0, w * 0.51, foot, 0, 0, Math.PI * 2);
    g.strokeStyle = '#cc935c';
    g.lineWidth = 2.4;
    if (p < 0.27) {
      g.save();
      g.globalAlpha *= clamp(1 - p / 0.27);
      g.fill(); g.stroke();
      g.restore();
    }
  }
  for (const side of [-1, 1]) {
    const sx = side * w * 0.49;
    g.fillStyle = '#252e38';
    g.fillRect(sx - 3, rail - 8, 6, 15 - rail);
    g.fillStyle = '#bdc2b5';
    g.fillRect(sx - 2, rail - 7, 2, 11 - rail);
    for (let j = 0; j >= rail; j -= 24) {
      g.fillStyle = '#b75b2c'; g.fillRect(sx - 4, j, 8, 4);
    }
    g.fillStyle = '#3c4448'; g.fillRect(sx - 7, 0, 14, 9);
    g.fillStyle = '#ffb349'; g.fillRect(sx - 4, 2, 8, 2);
  }
  g.fillStyle = '#343d46'; g.fillRect(-w / 2, rail - 6, w, 6);
  g.fillStyle = '#dda65c'; g.fillRect(-w / 2, rail - 6, w, 1.7);
  const head = left + (right - left) * (0.5 + 0.5 * Math.sin(phase));
  g.fillStyle = '#374c56'; g.fillRect(head - 7, rail - 10, 14, 12);
  g.fillStyle = '#c1e8e9'; g.fillRect(head - 4, rail - 8, 8, 2);
  g.fillStyle = '#784629'; g.fillRect(head - 1.5, rail, 3, level - rail + 1);
  if (right > left) {
    g.globalCompositeOperation = 'lighter';
    const glow = g.createRadialGradient(head, level, 0, head, level, 12);
    glow.addColorStop(0, '#d1ffff'); glow.addColorStop(1, 'rgba(21,184,255,0)');
    g.fillStyle = glow;
    g.fillRect(head - 12, level - 12, 24, 24);
    for (let i = 0; i < 9; i++) {
      const t = (time * 2.8 + i * 0.37) % 1;
      g.fillStyle = i % 2 ? '#ffc269' : '#8eeaff';
      g.fillRect(head + Math.sin(i * 4) * t * 15, level + 22 * t * t - 10 * t, 1.2, 2);
    }
  }
  g.restore();
}

// Rigid facade sections drop independently. Local impact times tie flames,
// falling cladding and the last wisps of smoke to the same moving floor.
export function collapseDrop(progress, sector) {
  const t = clamp((progress - 0.06 - (sector * 7 % 5) * 0.047) / 0.58);
  return t * t;
}

export function drawCollapse(g, sprite, progress, id, built = 1) {
  const { c, x, y, w, h } = sprite;
  const ground = y + h;
  g.save();
  g.beginPath();
  g.rect(x - 40, y - 14, w + 80, h + 14);
  g.clip();
  g.globalAlpha *= clamp((1 - progress) * 4);
  for (let i = 0; i < 7; i++) {
    const fall = collapseDrop(progress, i);
    const center = x + (i + 0.5) * w / 7;
    const drift = Math.sin(i * 17 + id) * fall;
    g.save();
    g.translate(center + drift * 17, ground + fall * h * 0.96);
    g.rotate(drift * 0.18);
    g.translate(-center, -ground);
    g.beginPath();
    g.rect(center - w / 14 - 0.45, y + h * (1 - built), w / 7 + 0.9, h * built);
    g.clip();
    g.drawImage(c, x, y, w, h);
    g.restore();
  }
  g.restore();
  for (let i = 0; i < 30; i++) {
    const t = clamp((progress - 0.1 - (i % 9) * 0.044) * 1.62);
    if (t === 0 || t === 1) continue;
    const sign = Math.sin(i * 31 + id);
    const rise = h * built * (0.22 + 0.32 * (i % 5) / 4);
    g.save();
    g.globalAlpha *= clamp((1 - t) * 3);
    g.translate(sign * (0.26 * w + 53 * t), ground - rise * (1 - t * t) - 42 * t * (1 - t));
    g.rotate(sign * t * 8);
    g.fillStyle = ['#30343a', '#896048', '#ccac82'][i % 3];
    g.fillRect(-3, -2, 5 + i % 5, 4);
    g.fillStyle = '#e1b781'; g.fillRect(-3, -2, 5 + i % 5, 1);
    g.restore();
  }
}
