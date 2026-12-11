import { lamp, drawClockHands, constructionHeight } from './hogwarts-village.js';

// Display width and ground contact in the finished cutout. The simulation
// keeps the original lots, so existing villages and worker routes still fit.
// prettier-ignore
export const britishLots = {
  town_center: [264, .84], house: [121, .86], english_cottage: [132, .81],
  english_townhouse: [149, .87], english_mansion: [205, .77], spooky_house: [174, .81],
  mill: [158, .88], dairy_barn: [228, .76], lumber_camp: [161, .75],
  mine: [151, .75], marketplace: [232, .76], barracks: [225, .78],
  stable: [237, .76], foundry: [205, .81], printer_shop: [173, .87],
  tower: [139, .92], castle: [465, .87], school: [254, .75], pool: [213, .72],
  beach: [234, .72], park: [240, .69], playground: [238, .69],
};

// Window and hearth positions in the painted elevations. The first openings
// catch first, then the rafters. Keep the animal pen and market yard clear.
// prettier-ignore
export const britishSites = {
  englishTownCenter: [[.38,.63],[.73,.55],[.18,.63],[.65,.36],[.35,.46],[.46,.26],[.85,.41],[.51,.73]],
  englishHouse: [[.40,.53],[.60,.77],[.20,.53],[.69,.39],[.38,.29]],
  englishGabledHouse: [[.35,.45],[.50,.76],[.18,.56],[.67,.47],[.44,.25]],
  englishAshlarHouse: [[.64,.57],[.26,.78],[.34,.47],[.71,.33],[.42,.26]],
  englishCottage: [[.46,.54],[.66,.77],[.14,.69],[.72,.35],[.27,.29]],
  englishTownhouse: [[.42,.52],[.56,.74],[.29,.49],[.58,.30],[.32,.20]],
  englishMansion: [[.33,.46],[.68,.60],[.54,.31],[.15,.45],[.75,.32],[.45,.54]],
  englishSpookyHouse: [[.60,.70],[.34,.36],[.19,.65],[.72,.55],[.42,.24]],
  englishMill: [[.71,.60],[.31,.55],[.86,.69],[.50,.38],[.66,.51]],
  englishDairyBarn: [[.43,.49],[.67,.51],[.27,.40],[.85,.53],[.52,.29]],
  englishLumberCamp: [[.41,.54],[.65,.61],[.23,.64],[.75,.40],[.33,.39]],
  englishMine: [[.42,.56],[.68,.46],[.26,.40],[.51,.28],[.71,.32]],
  englishMarketplace: [[.44,.53],[.27,.63],[.66,.53],[.54,.32],[.25,.31],[.75,.42]],
  englishBarracks: [[.179,.50],[.738,.53],[.46,.41],[.20,.32],[.81,.32],[.52,.24]],
  englishStable: [[.56,.61],[.24,.61],[.78,.58],[.48,.37],[.22,.39],[.69,.35]],
  englishFoundry: [[.33,.65],[.66,.65],[.25,.40],[.77,.49],[.51,.51],[.17,.57]],
  englishTower: [[.51,.19],[.28,.37],[.79,.32],[.52,.08],[.61,.71],[.32,.21]],
  englishCastle: [[.45,.58],[.74,.50],[.24,.44],[.52,.31],[.84,.30],[.19,.27],[.58,.76],[.34,.36],[.60,.46]],
};

// prettier-ignore
export const britishWindows = {
  englishTownCenter: [[.329,.66],[.730,.565],[.814,.636],[.111,.645],[.498,.24]],
  englishHouse: [[.197,.774],[.612,.78],[.40,.532]],
  englishGabledHouse: [[.167,.77],[.497,.774],[.35,.45]],
  englishAshlarHouse: [[.278,.772],[.64,.793],[.602,.577]],
  englishCottage: [[.137,.704],[.482,.785],[.324,.531]],
  englishTownhouse: [[.291,.49],[.564,.744],[.43,.52]],
  englishMansion: [[.213,.614],[.402,.45],[.61,.636],[.686,.454]],
  englishSpookyHouse: [[.212,.657],[.604,.70],[.34,.364]],
  englishMill: [[.31,.55],[.543,.42],[.817,.644]],
  englishDairyBarn: [[.39,.50],[.655,.52],[.867,.514]],
  englishLumberCamp: [[.416,.575],[.277,.76],[.69,.61]],
  englishMine: [[.414,.585],[.705,.495]],
  englishMarketplace: [[.28,.68],[.484,.687],[.694,.656],[.50,.19]],
  englishBarracks: [[.18,.51],[.74,.51],[.327,.87]],
  englishStable: [[.213,.605],[.508,.684],[.787,.61]],
  englishFoundry: [[.32,.674],[.65,.65]],
  englishTower: [[.453,.129],[.576,.129],[.499,.266]],
  englishCastle: [[.191,.484],[.435,.56],[.612,.552],[.813,.457],[.524,.397]],
};

const tau = Math.PI * 2;
const clamp = (x) => Math.min(1, Math.max(0, x));
function path(g, points) {
  g.beginPath();
  for (let i = 0; i < points.length; i += 2) g.lineTo(points[i], points[i + 1]);
  g.closePath();
}

// Repeat two courses of the recessed shaft at its projecting string course.
// Door, parapet, slit windows and stone blocks all retain their proportions.
export const towerRise = 312 / 352;
function tower(g, image) {
  for (let i = 0; i < 3; i++) {
    g.save();
    g.translate(0, i * 156);
    // Clip away the original flared foot wherever another floor follows.
    if (i < 2) {
      path(g, [0, 0, 352, 0, 352, 377, 176, 472, 0, 377]);
      g.clip();
    }
    if (i) {
      path(g, [0, 216, 176, 311, 352, 216, 352, 600, 0, 600]);
      g.clip();
    }
    g.drawImage(image, 0, 0, 352, 600);
    g.restore();
  }
}

// The sails in the source painting are fixed. Rebuild the cap and windward
// side behind them once, retaining the original granary, door and foundation.
function mill(g, image) {
  g.save();
  path(g, [90, 480, 128, 200, 283, 190, 305, 277, 502, 298, 502, 600, 0, 600, 0, 475]);
  g.clip();
  g.drawImage(image, 0, 0, 502, 600);
  g.restore();
  g.save();
  path(g, [126, 190, 290, 190, 301, 287, 281, 334, 229, 368, 101, 400]);
  g.clip();
  // Reuse the painted masonry, keeping the courses at the same density.
  for (let i = 0; i < 4; i++) {
    g.drawImage(image, 230, 730, 218, 172, 104, 176 + i * 84, 118, 86);
    g.drawImage(image, 317, 720, 130, 150, 220, 174 + i * 84, 90, 86);
  }
  const shade = g.createLinearGradient(103, 0, 298, 0);
  shade.addColorStop(0, '#24190e88');
  shade.addColorStop(0.47, '#8f745240');
  shade.addColorStop(0.8, '#ffebc54a');
  shade.addColorStop(1, '#eddebe75');
  g.fillStyle = shade;
  g.fillRect(90, 180, 230, 225);
  for (const [x, y] of [
    [155, 333],
    [274, 251],
  ])
    g.drawImage(image, 520, 455, 50, 95, x - 12, y - 24, 25, 47);
  g.restore();
  g.save();
  // Replace the lower spar's tip over the brick gable, then retile the
  // near roof plane in perspective up to the dormer.
  path(g, [230, 363, 330, 392, 330, 447, 263, 423, 263, 399, 236, 393]);
  g.clip();
  g.drawImage(image, 579, 872, 66, 98, 222, 356, 113, 105);
  g.restore();
  g.save();
  path(g, [225, 365, 296, 312, 299, 326, 367, 348, 391, 334, 421, 348, 334, 430]);
  g.clip();
  g.transform(1, 0.35, -0.88, 0.65, 295, 307);
  for (let i = 0; i < 10; i++)
    for (let j = -1; j < 7; j++) {
      const x = j * 23 + (i % 2) * 11,
        y = i * 10;
      g.fillStyle = ['#423f3e', '#474445', '#4d4947', '#514d49'][(i * 5 + j * j) % 4];
      g.fillRect(x, y, 24, 11);
      g.fillStyle = '#292728';
      g.fillRect(x, y, 23, 1.5);
      g.fillRect(x, y, 1, 10);
      g.fillStyle = '#77706b';
      g.fillRect(x, y + 9, 23, 1);
    }
  g.restore();
  g.strokeStyle = '#937c68';
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(226, 366);
  g.lineTo(334, 430);
  g.lineTo(421, 348);
  g.stroke();
  // Slate courses follow the conical cap. The highlight breaks on each tile.
  for (let i = 15; i >= 0; i--) {
    const r = 9 + i * 5.1,
      y = 89 + i * 7.1;
    const slate = g.createLinearGradient(214 - r, y, 214 + r, y);
    slate.addColorStop(0, '#26232a');
    slate.addColorStop(0.48, '#46434a');
    slate.addColorStop(0.82, '#807771');
    slate.addColorStop(1, '#514c49');
    g.fillStyle = slate;
    g.strokeStyle = '#211b1b';
    g.lineWidth = 1.6;
    g.beginPath();
    g.ellipse(214, y, r, r * 0.345, 0, 0, tau);
    g.fill();
    g.stroke();
    g.strokeStyle = '#d0bda067';
    g.lineWidth = 1;
    for (let j = 0; j < r / 6; j++) {
      const a = ((j + (i % 2) * 0.5) * Math.PI * 6) / r;
      g.beginPath();
      g.moveTo(214 + r * Math.cos(a), y + r * 0.345 * Math.sin(a));
      g.lineTo(214 + (r - 6) * Math.cos(a), y - 7 + (r - 6) * 0.345 * Math.sin(a));
      g.stroke();
    }
  }
  g.drawImage(image, 416, 130, 41, 64, 204, 65, 20.5, 32);
}

export function finishBritishArt(g, image, facade) {
  const { artKey: key, left, top, w, h } = facade;
  g.save();
  g.translate(left, top);
  if (key === 'englishTower') {
    g.scale(w / 352, h / 912);
    tower(g, image);
  } else if (key === 'englishMill') {
    g.scale(w / 502, h / 600);
    mill(g, image);
  } else g.drawImage(image, 0, 0, w, h);
  g.restore();
  // A common honey-coloured sun and a cool slate bounce across the base.
  g.save();
  g.globalCompositeOperation = 'source-atop';
  const light = g.createLinearGradient(left + w, top, left, top + h);
  light.addColorStop(0, '#ffe2a52b');
  light.addColorStop(0.54, '#efbf7910');
  light.addColorStop(1, '#29223c33');
  g.fillStyle = light;
  g.fillRect(left, top, w, h);
  g.restore();
}

let rotor;
function sails(g, w, h, t) {
  if (!rotor) {
    rotor = document.createElement('canvas');
    rotor.width = rotor.height = 512;
    const c = rotor.getContext('2d');
    c.translate(256, 256);
    for (let i = 0; i < 4; i++) {
      c.rotate(Math.PI / 2);
      c.fillStyle = '#321e16';
      c.fillRect(-6, -246, 13, 249);
      c.fillStyle = '#89603b';
      c.fillRect(-4, -244, 9, 242);
      c.fillStyle = '#d6aa71';
      c.fillRect(-3, -244, 2, 242);
      c.fillStyle = '#e8d5a98c';
      c.fillRect(4, -243, 40, 164);
      for (let j = 0; j < 4; j++) {
        c.fillStyle = '#593823';
        c.fillRect(5 + j * 13, -246, 3, 170);
      }
      for (let j = 0; j <= 12; j++) {
        c.fillStyle = '#442a1d';
        c.fillRect(-7, -246 + j * 14, 55, 3);
        c.fillStyle = '#e6c997';
        c.fillRect(-7, -246 + j * 14, 55, 1.3);
      }
      c.fillStyle = '#292429';
      c.fillRect(-7, -35, 14, 6);
    }
    for (const [r, color] of [
      [20, '#261e1a'],
      [16, '#ad8052'],
      [10, '#563523'],
      [6, '#d3aa66'],
    ]) {
      c.fillStyle = color;
      c.beginPath();
      c.arc(0, 0, r, 0, tau);
      c.fill();
    }
  }
  g.save();
  g.scale(w / 502, h / 600);
  g.translate(185, 222);
  g.transform(0.79, 0.12, 0, 1, 0, 0);
  g.rotate(t * 0.72 + 0.09 * Math.sin(t * 0.8));
  g.drawImage(rotor, -248, -248, 496, 496);
  g.restore();
}

export function drawBritishLife(g, facade, id, time, zoom, facing) {
  const { artKey: key, left, top, w, h } = facade;
  const t = time + id * 0.731;
  g.save();
  g.translate(left, top);
  if (key === 'englishMill') sails(g, w, h, t);
  if (zoom < 0.42) {
    g.restore();
    return;
  }
  if (key === 'englishTownCenter') {
    g.save();
    g.translate(w * 0.405, h * 0.351);
    g.scale((facing * w) / 480, h / 480);
    g.fillStyle = '#e5d6b1';
    g.beginPath();
    g.arc(0, 0, 10.5, 0, tau);
    g.fill();
    for (let i = 0; i < 12; i++) {
      g.rotate(tau / 12);
      g.fillStyle = '#653e21';
      g.fillRect(-0.48, -10, 0.96, i % 3 === 0 ? 2.5 : 1.4);
    }
    drawClockHands(g, time);
    g.restore();
  }
  const lights = britishWindows[key];
  if (lights)
    for (let i = 0; i < lights.length; i++) {
      const [x, y] = lights[i];
      const pulse = 0.47 + 0.13 * Math.cos(t * 2 + i * 4) + 0.06 * Math.sin(t * 6 + i * 3);
      lamp(g, x * w, y * h, Math.min(17, w * 0.095), pulse);
    }
  if (key === 'englishFoundry') {
    const x = 0.32 * w,
      y = 0.674 * h;
    lamp(g, x, y, w * 0.18, 0.7 + 0.18 * Math.sin(t * 8));
    const alpha = g.globalAlpha;
    for (let i = 0; i < 9; i++) {
      const a = (t * 0.83 + i * 0.379) % 1;
      g.globalAlpha = alpha * (1 - a);
      g.fillStyle = a < 0.34 ? '#ffed9b' : '#ff8a39';
      g.fillRect(x + (0.034 * Math.sin(i * 17) + a * a * 0.109) * w, y - a * h * 0.21, 1, 1.9);
    }
  }
  if (key === 'englishTower' || key === 'englishMarketplace') {
    // Hanging regimental colours with a narrow gilt hem, fixed at the lintel.
    const tower = key === 'englishTower';
    const width = w * (tower ? 0.105 : 0.067),
      height = width * (tower ? 3.4 : 1.87);
    g.save();
    g.translate(w * (tower ? 0.405 : 0.5), h * (tower ? 0.323 : 0.535));
    g.transform(1, 0.18, 0.037 * Math.sin(t * 2.5), 1, 0, 0);
    g.fillStyle = '#51351d';
    g.fillRect(-width * 0.64, -1.3, width * 1.28, 2.1);
    g.fillStyle = '#dfbd72';
    g.fillRect(-width * 0.64, -1.3, width * 1.28, 0.8);
    path(g, [-width / 2, 0, width / 2, 0, width / 2, height * 0.84, 0, height, -width / 2, height * 0.84]);
    const dye = g.createLinearGradient(-width / 2, 0, width / 2, 0);
    dye.addColorStop(0, '#602329');
    dye.addColorStop(0.36 + 0.1 * Math.cos(t * 2.1), '#af3931');
    dye.addColorStop(1, '#611723');
    g.fillStyle = dye;
    g.fill();
    g.strokeStyle = '#efc779';
    g.lineWidth = 0.53;
    g.stroke();
    g.fillStyle = '#eabf72';
    g.fillRect(-width * 0.07, height * 0.18, width * 0.14, width * 0.78);
    g.fillRect(-width * 0.31, height * 0.18 + width * 0.23, width * 0.62, width * 0.14);
    g.restore();
  }
  if (key === 'englishLumberCamp') {
    const y = h * (0.106 + 0.081 * (1 - Math.cos(t * 1.38)));
    g.strokeStyle = '#402c21';
    g.lineWidth = 0.8;
    g.beginPath();
    g.moveTo(w * 0.493, h * 0.068);
    g.lineTo(w * 0.493, y);
    g.stroke();
    g.fillStyle = '#996638';
    g.fillRect(w * 0.493 - 2, y, 4, 4);
    g.beginPath();
    g.arc(w * 0.493, y + 5, 1.7, -1.57, 2.96);
    g.stroke();
  }
  g.restore();
}

// A rope lift follows the leading course. A full load rises, the empty
// cradle returns, and a short puff of lime marks the unload.
export function drawHoist(g, facade, p, time, id) {
  const { left, top, w, h } = facade;
  const rise = constructionHeight(p);
  if (!rise || rise === 1) return;
  const t = (time * 0.455 + id * 0.31) % 1;
  const travel = clamp((1 - Math.cos(t * tau)) * 0.6);
  const x = left + w * 0.145,
    floor = top + h - 6,
    beam = floor - h * rise - 13;
  const y = floor - (floor - beam - 7) * travel;
  g.save();
  g.globalAlpha *= Math.min(1, rise * 8, (1 - rise) * 9);
  g.fillStyle = '#513822';
  g.fillRect(x - 6, beam, 22, 2.8);
  g.fillRect(x + 10, beam, 2.5, floor - beam);
  g.fillStyle = '#c7a572';
  g.fillRect(x - 6, beam, 22, 0.8);
  g.fillRect(x + 10, beam, 0.8, floor - beam);
  g.strokeStyle = '#3b271c';
  g.lineWidth = 0.85;
  g.beginPath();
  g.moveTo(x, beam);
  g.lineTo(x, y - 6);
  g.lineTo(x - 6, y);
  g.moveTo(x, y - 6);
  g.lineTo(x + 6, y);
  g.stroke();
  g.fillStyle = '#513822';
  g.fillRect(x - 7, y, 14, 2);
  if (t < 0.5) {
    g.fillStyle = rise > 0.73 ? '#5c5960' : '#c2a27e';
    g.fillRect(x - 4, y - 3.5, 8, 3.5);
    g.fillStyle = '#edd6ac';
    g.fillRect(x - 4, y - 3.5, 8, 0.9);
  } else if (t < 0.72) {
    const a = (t - 0.5) / 0.22;
    g.globalAlpha *= 1 - a;
    g.fillStyle = '#eedcbc';
    for (let i = 0; i < 6; i++) g.fillRect(x + Math.sin(i * 9) * a * 11, y - 3 - a * (i + 4), 1.4, 1.4);
  }
  g.restore();
}
