// A field has two projections: the ploughed earth follows the map while the
// stems rise vertically from their individual planting positions in every view.
import { BUILDING_TYPES } from '../config.js';
import { getProductionArt } from './art-assets.js';
import { fieldLocalEntrance } from './field-geometry.js';

const layouts = new Map();
const soilStamps = new Map();
const cropBands = new Map();
const constructionBeds = new Map();
const DENSITY = 3;
const TAU = Math.PI * 2;
const SIDE_MARKS = ['#536e98', '#a25d57', '#658978', '#a67f51', '#8773a1'];
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function remember(cache, key, create, maximum) {
  const present = cache.get(key);
  if (present) return present;
  const value = create();
  if (cache.size >= maximum) cache.delete(cache.keys().next().value);
  cache.set(key, value);
  return value;
}

export function resetFieldArt() {
  layouts.clear();
  soilStamps.clear();
  cropBands.clear();
  constructionBeds.clear();
}

function random(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function stamp(left, top, width, height, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(width * DENSITY));
  canvas.height = Math.max(1, Math.ceil(height * DENSITY));
  const g = canvas.getContext('2d');
  g.scale(DENSITY, DENSITY);
  g.translate(-left, -top);
  paint(g);
  return { canvas, x: left, y: top, w: canvas.width / DENSITY, h: canvas.height / DENSITY };
}

function blit(g, s) {
  g.drawImage(s.canvas, s.x, s.y, s.w, s.h);
}

function stageOf(field) {
  const fraction =
    (field.amount ?? BUILDING_TYPES.farm.amount) / (field.maxAmount || BUILDING_TYPES.farm.amount);
  return clamp(Math.round(fraction * 5), 0, 5);
}

function rowY(x, row, variant) {
  return row * 8.5 + (variant % 2 ? 0.11 : -0.13) * x + 1.15 * Math.sin(x * 0.035 + variant * 1.37);
}

function layoutFor(field, mill) {
  const w = field.w || BUILDING_TYPES.farm.w,
    h = field.h || BUILDING_TYPES.farm.h;
  const variant = Math.abs((field.id ?? 0) + (field.fieldSlot ?? 0) * 5) % 4;
  const entry = fieldLocalEntrance(field, mill);
  const herb = field.nation === 'hogwarts' || variant === 3;
  const key = [w, h, variant, entry.side, herb].join('|');
  return remember(
    layouts,
    key,
    () => {
      const rng = random(0xfa1234 + variant * 117);
      const plants = [];
      const sx = w / 108,
        sy = h / 82;
      for (let row = -4; row <= 4; row++) {
        for (let col = -6; col <= 6; col++) {
          const x = col * 8.3 + (row % 2) * 1.8 + (rng() - 0.5) * 2.3;
          const y = rowY(x, row, variant) + (rng() - 0.5) * 1.55;
          if ((Math.abs(x) / 46.1) ** 4 + (Math.abs(y) / 32.5) ** 4 > 1) continue;
          // Keep the headland and the immediate entrance bare enough for a
          // handcart. The remainder is harvested in coherent adjacent strips.
          const ex = x * sx - entry.x,
            ey = y * sy - entry.y;
          const toGate = Math.hypot(ex, ey);
          if (toGate < 14) continue;
          const across = entry.side === 'east' || entry.side === 'west' ? ex / (w * 0.88) : ey / (h * 0.86);
          const isHerb = herb && (row === -3 || (row === 3 && variant === 3));
          const kind = isHerb ? 2 : variant === 1 ? 1 : 0;
          plants.push({
            row,
            x: x * sx,
            y: y * sy,
            kind,
            width: (isHerb ? 11.5 : 10.3) * (0.83 + rng() * 0.35),
            height: (isHerb ? 8.5 : 15.8) * (0.79 + rng() * 0.41),
            mirror: rng() < 0.5,
            tilt: (rng() - 0.5) * 0.19,
            harvest: clamp(0.025 + Math.abs(across) * 0.94 + (rng() - 0.5) * 0.105, 0.015, 0.99),
          });
        }
      }
      return { key, w, h, variant, entry, plants };
    },
    64,
  );
}

function remaining(plant, stage) {
  return stage > 0 && (stage === 5 || plant.harvest > 1 - stage / 5);
}

function stroke(g, x1, y1, x2, y2, colour, width) {
  g.beginPath();
  g.moveTo(x1, y1);
  g.lineTo(x2, y2);
  g.strokeStyle = colour;
  g.lineWidth = width;
  g.stroke();
}

function groundStamp(field, layout, stage) {
  const art = getProductionArt('fieldFurrows');
  const key = layout.key + '|' + stage + '|' + Boolean(art);
  return remember(
    soilStamps,
    key,
    () => {
      const { w, h, variant, plants, entry } = layout;
      const gw = (w * 120) / 108,
        gh = (h * 92) / 82;
      const rng = random(variant * 381 + 8790);
      return stamp(-gw / 2, -gh / 2, gw, gh, (g) => {
        if (art)
          g.drawImage(
            art,
            (variant % 2) * 480,
            Math.floor(variant / 2) * 368,
            480,
            368,
            -gw / 2,
            -gh / 2,
            gw,
            gh,
          );
        else {
          g.save();
          g.scale(w * 0.49, h * 0.47);
          const fade = g.createRadialGradient(0, 0, 0.55, 0, 0, 1);
          fade.addColorStop(0, 'rgba(86,69,47,.96)');
          fade.addColorStop(0.85, 'rgba(95,78,53,.85)');
          fade.addColorStop(1, 'rgba(93,77,48,0)');
          g.fillStyle = fade;
          g.fillRect(-1, -1, 2, 2);
          g.restore();
        }
        // Stones and stubble cluster in the worked soil; scattered cut stems
        // follow the original roots as a strip of the crop is taken.
        for (const p of plants) {
          const stones = rng();
          const lean = rng();
          if (remaining(p, stage)) {
            g.save();
            g.translate(p.x + 1.3, p.y + 1.2);
            g.scale(p.width * 0.56, p.kind === 2 ? 2.4 : 2.9);
            const contact = g.createRadialGradient(0, 0, 0.06, 0, 0, 1);
            contact.addColorStop(0, 'rgba(47,46,29,.43)');
            contact.addColorStop(1, 'rgba(53,51,36,0)');
            g.fillStyle = contact;
            g.fillRect(-1, -1, 2, 2);
            g.restore();
          } else {
            const straw = p.kind === 2 ? 'rgba(116,117,70,.6)' : 'rgba(181,155,96,.68)';
            for (let j = 0; j < 3; j++) {
              const x = p.x + (j - 1) * 1.72,
                y = p.y + Math.sin(j + lean) * 0.87;
              stroke(g, x, y, x + (j - 1) * 0.63, y - 0.73 - lean, straw, 0.57);
            }
            if (stones > 0.58)
              stroke(g, p.x - 2.4, p.y + 1.3, p.x + 1.9, p.y + 1.9 + lean, 'rgba(175,151,99,.56)', 0.49);
          }
        }
        // Two compressed wheel lines continue through the entrance and fade
        // before the first planting; there is no closed fence to drive through.
        const length = Math.hypot(entry.x, entry.y),
          nx = entry.x / length,
          ny = entry.y / length;
        for (const offset of [-2.55, 2.55]) {
          const x = entry.x - ny * offset,
            y = entry.y + nx * offset;
          const fade = g.createLinearGradient(x + nx * 3, y + ny * 3, x - nx * 10, y - ny * 10);
          fade.addColorStop(0, 'rgba(78,63,44,0)');
          fade.addColorStop(0.42, 'rgba(62,53,40,.37)');
          fade.addColorStop(1, 'rgba(85,68,45,0)');
          stroke(g, x + nx * 3, y + ny * 3, x - nx * 10, y - ny * 10, fade, 1.0);
        }
      });
    },
    64,
  );
}

export function drawFieldSoil(g, field, mill = null) {
  const layout = layoutFor(field, mill);
  blit(g, groundStamp(field, layout, stageOf(field)));
}

function plantSprite(g, p, x, y, art) {
  g.save();
  g.translate(x, y);
  g.rotate(p.tilt);
  if (p.mirror) g.scale(-1, 1);
  if (art) {
    g.drawImage(art, p.kind * 256, 0, 256, 256, -p.width / 2, (-p.height * 251) / 256, p.width, p.height);
  } else {
    const leaf = p.kind === 0 ? '#a99047' : p.kind === 1 ? '#829649' : '#758764';
    for (let i = -2; i <= 2; i++) {
      const ex = i * p.width * 0.21,
        ey = -p.height * (0.77 + 0.19 * Math.cos(i));
      stroke(g, 0, 0, ex, ey, leaf, 0.62);
      g.fillStyle = p.kind === 0 ? '#d1b771' : p.kind === 1 ? '#adbb74' : '#9da582';
      g.beginPath();
      g.ellipse(ex, ey, 0.7, 1.7, i * 0.15, 0, TAU);
      g.fill();
    }
  }
  g.restore();
}

function fieldStake(g, p) {
  stroke(g, p.sx + 0.4, p.sy + 1, p.sx + 0.3, p.sy - 5.6, '#554b36', 1.45);
  stroke(g, p.sx - 0.28, p.sy, p.sx - 0.28, p.sy - 5.35, '#b1a078', 0.43);
  if (!p.colour) return;
  g.fillStyle = p.colour;
  g.beginPath();
  g.moveTo(p.sx, p.sy - 5.4);
  g.lineTo(p.sx + 3.6, p.sy - 5);
  g.lineTo(p.sx + 2.5, p.sy - 3.55);
  g.lineTo(p.sx, p.sy - 3.8);
  g.closePath();
  g.fill();
}

export function getFieldCropBands(field, rotation, mill = null) {
  const layout = layoutFor(field, mill),
    stage = stageOf(field);
  const view = rotation + (field.rotation || 0);
  const art = getProductionArt('fieldCrops');
  const key = [layout.key, view.toFixed(4), stage, field.side, Boolean(art)].join('|');
  return remember(
    cropBands,
    key,
    () => {
      const cs = Math.cos(view),
        sn = Math.sin(view),
        groups = new Map();
      const project = (x, y) => ({ sx: x * cs - y * sn, sy: x * sn + y * cs });
      function add(p) {
        const depth = Math.round(p.sy / 4) * 4;
        if (!groups.has(depth)) groups.set(depth, []);
        groups.get(depth).push(p);
      }
      for (const p of layout.plants) if (remaining(p, stage)) add({ ...p, ...project(p.x, p.y) });
      const { entry } = layout,
        d = Math.hypot(entry.x, entry.y),
        nx = entry.x / d,
        ny = entry.y / d;
      for (const offset of [-9.3, 9.3]) {
        const x = entry.x - ny * offset - nx * 1.3,
          y = entry.y + nx * offset - ny * 1.3;
        add({
          ...project(x, y),
          stake: true,
          width: 8,
          height: 6,
          colour: offset < 0 ? SIDE_MARKS[(field.side || 0) % SIDE_MARKS.length] : null,
        });
      }
      return [...groups]
        .sort((a, b) => a[0] - b[0])
        .map(([depth, plants]) => {
          const left = Math.floor(Math.min(...plants.map((p) => p.sx - p.width * 0.71))) - 1;
          const top = Math.floor(Math.min(...plants.map((p) => p.sy - p.height * 1.05))) - 1;
          const right = Math.ceil(Math.max(...plants.map((p) => p.sx + p.width * 0.71))) + 1;
          const bottom = Math.ceil(Math.max(...plants.map((p) => p.sy))) + 2;
          const layer = stamp(left, top, right - left, bottom - top, (g) => {
            for (const p of plants.sort((a, b) => a.sy - b.sy)) {
              if (p.stake) fieldStake(g, p);
              else plantSprite(g, p, p.sx, p.sy, art);
            }
          });
          return { depth, layer };
        });
    },
    64,
  );
}

export function drawFieldBand(g, field, band, rotation) {
  g.save();
  g.translate(field.x, field.y);
  g.rotate(-rotation);
  blit(g, band.layer);
  g.restore();
}

function turnedRows(layout, soil, worked) {
  if (worked >= 1) return soil;
  const pass = Math.floor(worked * 36);
  return remember(
    constructionBeds,
    layout.key + '|' + pass + '|' + Boolean(getProductionArt('fieldFurrows')),
    () =>
      stamp(soil.x, soil.y, soil.w, soil.h, (g) => {
        const progress = (pass / 36) * 11;
        g.scale(layout.w / 108, layout.h / 82);
        g.lineCap = 'round';
        for (let row = -5; row <= 5; row++) {
          const length = clamp(progress - row - 5, 0, 1);
          if (!length) continue;
          const sign = row % 2 ? -1 : 1;
          const start = sign * 56,
            end = sign * (56 - 112 * length);
          g.beginPath();
          g.moveTo(start, rowY(start, row, layout.variant));
          for (let i = 1; i <= 12; i++) {
            const x = start + ((end - start) * i) / 12;
            g.lineTo(x, rowY(x, row, layout.variant));
          }
          for (const [lineWidth, opacity] of [
            [12, 0.18],
            [10, 0.51],
            [8.5, 0.97],
          ]) {
            g.lineWidth = lineWidth;
            g.strokeStyle = 'rgba(255,255,255,' + opacity + ')';
            g.stroke();
          }
        }
        g.scale(108 / layout.w, 82 / layout.h);
        g.globalCompositeOperation = 'source-in';
        blit(g, soil);
      }),
    30,
  );
}

export function drawFieldConstruction(g, field, mill, rotation) {
  const p = clamp(field.progress || 0, 0, 1);
  const layout = layoutFor(field, mill),
    { w, h, variant } = layout;
  const worked = clamp((p - 0.025) / 0.88, 0, 1);
  const soil = groundStamp(field, layout, 0);
  if (worked > 0) blit(g, turnedRows(layout, soil, worked));
  // Workers survey a plot, turn the soil and sow it. The last half of the
  // build shows emerging seed rows behind the current plough line.
  if (p > 0.48) {
    const plantedRows = ((p - 0.48) / 0.52) * 11 - 5;
    for (const plant of layout.plants) {
      if (plant.row > plantedRows) continue;
      g.save();
      g.translate(plant.x, plant.y);
      g.rotate(-rotation - (field.rotation || 0));
      stroke(g, 0, 0, -1.1, -1.9 - (p - 0.48) * 2, '#7d8a54', 0.65);
      stroke(g, 0, 0, 1.35, -2.0, '#9aa36b', 0.54);
      g.restore();
    }
  }
  for (const sign of [-1, 1]) {
    const y = rowY(0, sign * 3.8, variant),
      x = w * 0.455;
    stroke(g, -x, y, x, y, 'rgba(198,180,138,.40)', 0.42);
    for (const end of [-1, 1]) {
      g.save();
      g.translate(x * end, y);
      g.rotate(-rotation - (field.rotation || 0));
      stroke(g, 0, 0, 0, -4.8, '#746044', 1.05);
      g.restore();
    }
  }
  if (p > 0.12 && p < 0.95) {
    const active = worked * 11,
      row = Math.min(5, Math.floor(active) - 5);
    const direction = row % 2 ? -1 : 1;
    const localX = direction * (47 - 94 * (active % 1));
    const x = (localX * w) / 108,
      y = (rowY(localX, row, variant) * h) / 82;
    stroke(g, x - 5, y + 2, x + 4.5, y - 4, '#806447', 1.2);
    stroke(g, x - 3, y + 4, x + 4.5, y - 4, '#66503c', 0.8);
    stroke(g, x + 1, y - 1, x + 4.8, y + 0.5, '#686a60', 1.5);
  }
}
