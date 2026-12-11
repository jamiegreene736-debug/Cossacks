import { constructionHeight, courseOffset } from './hogwarts-village.js';

// Preserve the village's existing world sizes and ground pivots. Decorations
// and ignition points are in unmirrored, normalized cutout coordinates.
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
  school:      { w: 1152, h: 635, base: .80, width: 317.48 },
  printer_shop:{ w: 1200, h: 800, base: .76, width: 252.12 },
  pool:        { w: 900, h: 722, base: .67, width: 200.84 },
  beach:       { w: 900, h: 724, base: .65, width: 238.05 },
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

const clamp = x => Math.min(1, Math.max(0, x));
const TAU = Math.PI * 2;

export const frontierFireSites = {
  starwarsTownCenter: [[.22,.80],[.81,.76],[.52,.46],[.15,.32],[.63,.33],[.69,.56],[.38,.32],[.87,.40]],
  starwarsHouse: [[.65,.59],[.34,.61],[.39,.40],[.82,.70],[.18,.49]],
  starwarsMill: [[.48,.70],[.76,.51],[.19,.64],[.46,.21],[.72,.30]],
  starwarsMine: [[.25,.76],[.60,.54],[.31,.46],[.81,.68],[.40,.20]],
  starwarsLumberCamp: [[.39,.45],[.71,.54],[.26,.69],[.86,.30],[.48,.29]],
  starwarsBarracks: [[.26,.62],[.68,.63],[.31,.40],[.85,.52],[.63,.42],[.54,.28]],
  starwarsStable: [[.26,.52],[.70,.58],[.34,.77],[.82,.34],[.45,.42],[.13,.63]],
  starwarsFoundry: [[.49,.74],[.22,.69],[.78,.49],[.47,.39],[.19,.40],[.64,.63]],
  starwarsTower: [[.41,.69],[.48,.43],[.66,.21],[.36,.22],[.55,.83]],
  starwarsSchool: [[.48,.62],[.72,.52],[.26,.47],[.58,.56],[.40,.40],[.52,.26]],
  starwarsPool: [[.38,.36],[.69,.36],[.30,.27],[.80,.31],[.52,.16]],
  starwarsBeach: [[.37,.43],[.63,.35],[.77,.26],[.27,.47],[.56,.29]],
  starwarsCastle: [[.23,.67],[.48,.68],[.37,.52],[.68,.45],[.21,.39],[.46,.25],[.62,.22],[.82,.54],[.33,.31]],
};

const windows = {
  starwarsTownCenter: [[.32,.77],[.76,.77],[.52,.36],[.53,.60]],
  starwarsHouse: [[.33,.60],[.39,.40],[.67,.72]],
  starwarsMill: [[.49,.75],[.73,.30]],
  starwarsMine: [[.24,.78],[.50,.64]],
  starwarsLumberCamp: [[.58,.60],[.82,.30]],
  starwarsBarracks: [[.29,.41],[.67,.42]],
  starwarsStable: [[.31,.62],[.63,.63]],
  starwarsFoundry: [[.21,.72],[.49,.36]],
  starwarsTower: [[.42,.65],[.44,.42]],
  starwarsSchool: [[.478,.51],[.26,.33],[.737,.32],[.37,.58],[.616,.58]],
  starwarsPrinterShop: [[.24,.55],[.59,.52],[.36,.33],[.73,.34]],
  starwarsPool: [[.196,.42],[.80,.42],[.34,.75],[.754,.65]],
  starwarsBeach: [[.39,.45],[.74,.28],[.24,.58]],
  starwarsCastle: [[.46,.25],[.45,.52],[.27,.41],[.62,.21],[.42,.67]],
};

// Cache the soft falloff; only position, radius and brightness change.
const lights = new Map();
function light(g, x, y, radius, strength, color = '#ff941c') {
  if (!lights.has(color)) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const pen = c.getContext('2d');
    const halo = pen.createRadialGradient(32, 32, 0, 32, 32, 32);
    halo.addColorStop(0, '#ffffed');
    halo.addColorStop(.19, color + 'b9');
    halo.addColorStop(.52, color + '52');
    halo.addColorStop(1, color + '00');
    pen.fillStyle = halo;
    pen.fillRect(0, 0, 64, 64);
    lights.set(color, c);
  }
  const alpha = g.globalAlpha;
  g.globalAlpha *= clamp(strength);
  g.drawImage(lights.get(color), x - radius, y - radius, 2 * radius, 2 * radius);
  g.globalAlpha = alpha;
}

// Build the blades in the plane of the wheel. Their bevels catch the sun
// according to the current angle while the shaft and rim stay fixed.
function wheel(g, x, y, rx, ry, angle, blades) {
  g.save();
  g.translate(x, y);
  g.scale(rx, ry);
  function disc(r, fill) {
    g.fillStyle = fill;
    g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill();
  }
  disc(1, '#372219');
  disc(.95, '#1e1715');
  g.save();
  g.rotate(angle);
  for (let i = 0; i < blades; i++) {
    const sun = Math.sin(angle + TAU * i / blades);
    g.fillStyle = sun > .2 ? '#bd8555' : sun < -.3 ? '#704633' : '#935f3a';
    g.beginPath();
    g.moveTo(.14, -.08); g.lineTo(.94, -.17);
    g.lineTo(.91, .03); g.lineTo(.19, .12); g.fill();
    g.fillStyle = sun > -.4 ? '#f3ca89' : '#bc8657';
    g.fillRect(.23, -.094, .69, .042);
    g.rotate(TAU / blades);
  }
  g.restore();
  disc(.31, '#442c22'); disc(.25, '#c28d5d'); disc(.18, '#63402c');
  g.translate(-.045, -.045); disc(.095, '#ecc68b');
  g.restore();
}

function pennant(g, x, y, width, phase) {
  g.save();
  g.translate(x, y);
  // A fixed hoist, a traveling fold and a forked fly. Shade the folds as
  // they pass behind the embroidered edge.
  const a = width * .12 * Math.sin(phase * 3);
  const b = width * .13 * Math.cos(phase * 3);
  const h = width * .44;
  const silk = g.createLinearGradient(0, 0, width, 0);
  for (let i = 0; i <= 10; i++) {
    const value = Math.round(106 + 40 * Math.cos(i * .86 - phase * 3));
    silk.addColorStop(i / 10, 'rgb(' + value + ',27,35)');
  }
  g.fillStyle = silk;
  g.strokeStyle = '#d39853'; g.lineWidth = .75;
  g.beginPath(); g.moveTo(0, 0);
  g.bezierCurveTo(.34 * width, a, .66 * width, -a, width, b);
  g.lineTo(.81 * width, h * .5 + b * .6);
  g.lineTo(width, h + b);
  g.bezierCurveTo(.66 * width, h - a, .34 * width, h + a, 0, h);
  g.closePath(); g.fill(); g.stroke();
  g.translate(width * .33, h / 2 + a * .22);
  g.fillStyle = '#eab965';
  g.beginPath();
  for (let i = 0; i < 12; i++) {
    const r = h * (i % 2 ? .14 : .34);
    g.lineTo(Math.sin(i * TAU / 12) * r, Math.cos(i * TAU / 12) * r);
  }
  g.fill();
  g.restore();
}

function sparks(g, x, y, t, span, wood = false) {
  const alpha = g.globalAlpha;
  for (let i = 0; i < 12; i++) {
    const age = (t + i * .38197) % 1;
    const dx = span * Math.sin(i * 41) * age;
    const dy = span * age * (age * (wood ? 1.45 : .47) - 1 - .52 * Math.cos(i * 7));
    g.globalAlpha = alpha * (1 - age * age);
    g.fillStyle = wood ? '#ffcf87' : age < .35 ? '#fffabc' : '#ff8e23';
    g.fillRect(x + dx, y + dy, 1.1, 1.9);
  }
  g.globalAlpha = alpha;
}

const cyan = '#39deff';
export function drawFrontierLife(g, facade, id, time, zoom) {
  if (zoom < .38) return;
  const { left, top, w, h, artKey } = facade;
  const t = time + id * .773, pulse = .75 + .24 * Math.sin(t * 4);
  g.save();
  g.translate(left, top);
  for (const [u, v] of windows[artKey]) {
    light(g, u * w, v * h, Math.min(17, w * .071), .55 + .17 * Math.sin(t * 3 + v * 17));
  }
  switch (artKey) {
    case 'starwarsTownCenter':
      pennant(g, .868 * w, .035 * h, .135 * w, t);
      light(g, .868 * w, .027 * h, 5, pulse, cyan);
      for (const u of [.453, .62]) light(g, w * u, h * .755, 6, pulse, cyan);
      break;
    case 'starwarsHouse':
      light(g, w * .79, h * .017, 5, Math.pow(Math.cos(t * 2), 8), '#ff5425');
      light(g, w * .293, h * .685, 6, pulse);
      break;
    case 'starwarsMill':
      wheel(g, w * .762, h * .509, w * .117, h * .14, t * .92, 10);
      break;
    case 'starwarsMine':
      wheel(g, w * .405, h * .061, w * .043, h * .047, Math.sin(t) * 2.5, 7);
      light(g, w * .60, h * .545, 11, pulse, cyan);
      for (let i = 0; i < 4; i++) {
        light(g, w * (.72 + i * .039), h * (.839 - .025 * Math.sin(i * 8)), 4,
          Math.pow(Math.cos(t * 1.8 + i * 1.2), 12));
      }
      break;
    case 'starwarsLumberCamp':
      g.save();
      g.beginPath(); g.rect(.28 * w, .55 * h, .2 * w, .115 * h); g.clip();
      wheel(g, w * .374, h * .663, w * .069, h * .099, t * 3.6, 14);
      g.restore();
      if (Math.sin(t * 2.7) > -.65) sparks(g, .323 * w, .66 * h, t * 2.1, 12, true);
      break;
    case 'starwarsBarracks':
      light(g, w * .56, h * .019, 8, Math.pow(Math.cos(t * 2.4), 8), '#ff4621');
      light(g, w * (.455 + .067 * Math.sin(t * 2.6)), h * .658, 9, .94, cyan);
      for (const u of [.297, .59]) light(g, w * u, h * .797, 6, pulse, cyan);
      break;
    case 'starwarsStable':
      for (const [u, v] of [[.26,.849],[.362,.815],[.586,.884],[.694,.85]]) {
        const power = .75 + .23 * Math.sin(t * 8 + u * 21);
        light(g, w * u, h * v, w * .057 * power, power, cyan);
        g.save();
        g.translate(w * u, h * (v + .033)); g.scale(1, .22);
        light(g, 0, 0, w * .096, power * .76, cyan);
        g.restore();
      }
      break;
    case 'starwarsFoundry':
      wheel(g, .737 * w, .51 * h, w * .064, h * .077, t * .84, 8);
      wheel(g, .802 * w, .67 * h, w * .056, h * .069, -t * .94, 7);
      light(g, .492 * w, .749 * h, w * (.15 + .024 * Math.cos(t * 7)), pulse, '#ff5909');
      sparks(g, .492 * w, .786 * h, t * 1.2, 20);
      break;
    case 'starwarsTower': {
      // The lens passes behind the watch room once per revolution.
      const angle = t * 1.34;
      const x = w * (.478 + .225 * Math.sin(angle)), y = h * (.205 + .006 * Math.cos(angle));
      const power = clamp(2 * Math.cos(angle));
      light(g, x, y, w * .22, power, cyan);
      g.save(); g.translate(x, y); g.scale(1, .08);
      light(g, 0, 0, w * .51, power, cyan);
      g.restore();
      light(g, w * .49, h * .01, 6, Math.pow(Math.cos(t * 2.1), 10), '#ff4621');
      break;
    }
    case 'starwarsSchool': {
      const a = t * 1.5;
      // A moving glint on the tilted brass meridian of the observatory.
      light(g, w * (.517 + .105 * Math.cos(a)), h * (.138 + .049 * Math.sin(a) + .028 * Math.cos(a)), 8, .95);
      light(g, w * .523, h * .146, 13, pulse);
      break;
    }
    case 'starwarsPrinterShop': {
      const y = h * (.662 + .087 * Math.sin(t * 2.3));
      g.strokeStyle = '#bcfaff'; g.lineWidth = 1;
      g.beginPath(); g.ellipse(.454 * w, y, .066 * w, .012 * h, 0, 0, TAU); g.stroke();
      light(g, .454 * w + w * .064 * Math.cos(t * 6), y, 10, .95, cyan);
      break;
    }
    case 'starwarsPool':
    case 'starwarsBeach': {
      const pool = artKey === 'starwarsPool';
      const alpha = g.globalAlpha;
      g.lineWidth = .9;
      g.strokeStyle = '#efffff';
      for (let i = 0; i < 5; i++) {
        const age = (t * .6 + .2 * i) % 1;
        g.globalAlpha = alpha * Math.sin(age * Math.PI) * .78;
        const radius = w * (.03 + .24 * age);
        g.beginPath();
        g.ellipse(w * (pool ? .50 : .76), h * (pool ? .51 : .69) + radius * .55,
          radius, radius * .30, -.18, .28, 2.74);
        g.stroke();
      }
      if (pool) {
        g.globalAlpha = alpha * pulse;
        g.fillStyle = '#ddffff';
        for (let i = 0; i < 9; i++) {
          const f = (t * 2.6 + i * .317) % 1;
          g.fillRect(.50 * w + f * Math.sin(i * 8) * 6, h * (.444 + .062 * f * f), 1, 2);
        }
      }
      break;
    }
    case 'starwarsCastle':
      pennant(g, .509 * w, .013 * h, .101 * w, t);
      pennant(g, .225 * w, .222 * h, .065 * w, t + 1.2);
      for (let i = 0; i < 7; i++) {
        const p = i / 7;
        const power = Math.pow(.5 + .5 * Math.cos(TAU * (p - t * .68)), 4);
        light(g, w * (.194 + .071 * p), h * (.94 - .117 * p), 7, power, cyan);
        light(g, w * (.365 + .073 * p), h * (.951 - .12 * p), 7, power, cyan);
      }
      break;
  }
  g.restore();
}

// Hovering welders follow the exposed stone course. Sample actual
// columns at this height so they converge on narrow roofs instead of welding air.
export function drawWelders(g, sprite, progress, time, id) {
  const { left, top, w, h } = sprite.facade;
  const rise = constructionHeight(progress);
  const level = top + h * (1 - rise);
  const { courses } = sprite.facade;
  const active = courses[Math.floor((1 - rise) * courses.length)];
  if (!active?.length) return;
  g.save();
  g.globalAlpha *= clamp((1 - progress) * 15);
  const count = active.length < 52 ? 1 : w > 205 ? 3 : 2;
  for (let i = 0; i < count; i++) {
    const t = time + id * .27 + i * 1.8;
    const u = (i + .5 + .44 * Math.sin(t * 2)) / count;
    const joint = active[Math.floor(u * active.length)];
    const x = left + w * joint;
    const y = level + courseOffset(Math.floor(joint * Math.ceil(w / 12)), id, rise);
    const dx = 10 * Math.cos(t * 2) + (i ? 7 : -7);
    const dy = -23 + 4 * Math.sin(t * 4);
    g.strokeStyle = '#91f7ff'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(x + dx, y + dy + 2); g.lineTo(x, y); g.stroke();
    light(g, x, y, 15 + Math.sin(t * 24) * 3, 1, cyan);
    sparks(g, x, y, t * 3, 12, true);
    g.save();
    g.translate(x + dx, y + dy); g.rotate(.14 * Math.cos(t * 2));
    g.fillStyle = '#282329'; g.fillRect(-9, -2, 18, 4);
    g.fillStyle = '#92502b'; g.fillRect(-5, -4, 10, 7);
    g.fillStyle = '#e2c298'; g.fillRect(-4, -4, 8, 3);
    for (const side of [-1, 1]) {
      g.fillRect(side * 8 - 2, -3, 4, 4);
      light(g, side * 8, 3, 5, .9, cyan);
    }
    light(g, 0, 1, 3, 1, cyan);
    g.restore();
  }
  g.restore();
}

export function drawImpactDust(g, facade, progress) {
  const { w, h, top } = facade;
  const ground = top + h;
  // Dust rolls out along the contact line as the heavy courses land.
  for (let i = 0; i < 10; i++) {
    const t = clamp((progress - 0.22 - (i * 7 % 4) * 0.06) / 0.58);
    if (!t || t === 1) continue;
    const px = (i / 9 - 0.5) * (w + 48 * t);
    const py = ground * (0.4 + Math.sin(i) * 0.23) - 45 * t;
    const r = (25 + w * 0.12) * (0.58 + t);
    g.save();
    g.globalAlpha *= Math.sin(Math.PI * t);
    const cloud = g.createRadialGradient(px, py, 0, px, py, r);
    cloud.addColorStop(0, 'rgba(139,113,87,0.93)');
    cloud.addColorStop(1, 'rgba(183,158,122,0)');
    g.fillStyle = cloud;
    g.fillRect(px - r, py - r, 2 * r, 2 * r);
    g.restore();
  }
}
