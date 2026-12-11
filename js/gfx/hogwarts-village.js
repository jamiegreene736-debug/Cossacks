// Coordinates are relative to the visible cutout, after trimming, before
// mirroring. All motion is driven by the battle clock (including replays).
const TAU = Math.PI * 2;
const clamp = n => Math.max(0, Math.min(1, n));
const lights = {
  hogwartsTownCenter: [[.19,.69], [.68,.82], [.44,.55]],
  hogwartsHouse: [[.56,.69], [.42,.43]],
  hogwartsGabledApothecary: [[.77,.68], [.34,.66], [.45,.77]],
  hogwartsTurretHouse: [[.49,.73], [.27,.52], [.56,.41]],
  hogwartsLumberCamp: [[.39,.68], [.5,.44]],
  hogwartsMill: [[.32,.60], [.70,.41]],
  hogwartsMine: [[.323,.54], [.745,.53], [.55,.56]],
  hogwartsBarracks: [[.37,.55], [.49,.51]],
  hogwartsStable: [[.415,.68], [.625,.67], [.801,.66]],
  hogwartsFoundry: [[.49,.84], [.73,.73], [.48,.48]],
  hogwartsPrinterShop: [[.364,.521], [.465,.722], [.67,.30]],
  hogwartsTower: [[.472,.68], [.47,.46]],
  hogwartsCastle: [[.308,.765], [.46,.47], [.604,.45]],
  hogwartsGreatHall: [[.132,.52], [.30,.68], [.55,.59], [.788,.51]],
  hogwartsPool: [[.402,.43], [.68,.47], [.546,.14]],
  hogwartsBeach: [[.37,.49], [.642,.51], [.56,.205]],
  hogwartsPlayground: [[.35,.30], [.70,.345]],
};

const gardenLamps = [[.296,.732], [.566,.75], [.61,.30]];
let glow;
export function lamp(g, x, y, r, opacity) {
  if (!glow) {
    glow = document.createElement('canvas');
    glow.width = glow.height = 64;
    const c = glow.getContext('2d');
    const light = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    light.addColorStop(0, '#fff9ca');
    light.addColorStop(.23, '#ffbd53a6');
    light.addColorStop(.56, '#ff861933');
    light.addColorStop(1, '#ff861900');
    c.fillStyle = light;
    c.fillRect(0, 0, 64, 64);
  }
  const alpha = g.globalAlpha;
  g.globalAlpha *= opacity;
  g.drawImage(glow, x - r, y - r, r * 2, r * 2);
  g.globalAlpha = alpha;
}

function clock(g, w, h, time, facing) {
  // Preserve the numerals, bezel and shadow around the old painted hands.
  g.save();
  g.translate(.442 * w, .437 * h);
  g.scale(facing * w / 380, h / 410);
  g.fillStyle = '#ecd5a2';
  g.beginPath(); g.arc(0, 0, 10.9, 0, TAU); g.fill();
  drawClockHands(g, time);
  g.restore();
}

export function drawClockHands(g, time) {
  g.strokeStyle = '#412815';
  g.lineCap = 'round';
  const minute = (time / 60 + 8 / 60) * TAU;
  for (const [angle, length, width] of [[minute, 11, 1.5], [minute / 12 - TAU / 6, 7.5, 2.1]]) {
    g.lineWidth = width;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.sin(angle) * length, -Math.cos(angle) * length); g.stroke();
  }
}

function water(g, w, h, time, key) {
  const mill = key === 'hogwartsMill', pool = key === 'hogwartsPool';
  const cx = w * (mill ? .704 : pool ? .516 : .436);
  const cy = h * (mill ? .84 : pool ? .61 : .88);
  const alpha = g.globalAlpha;
  g.strokeStyle = '#e1ffff';
  g.lineWidth = .72;
  for (let i = 0; i < 3; i++) {
    const t = (time * (mill ? 1.45 : .61) + i / 3) % 1;
    const r = w * (mill ? .048 : pool ? .083 : .126) * t;
    g.globalAlpha = alpha * (1 - t) * .93;
    g.beginPath(); g.ellipse(cx, cy, r, r * .26, 0, .24, Math.PI * 1.12); g.stroke();
  }
  g.fillStyle = '#fffbe3';
  for (let i = 0; i < 10; i++) {
    const t = (time * (mill ? 2.8 : .48) + .38197 * i) % 1;
    g.globalAlpha = alpha * Math.sin(t * Math.PI) * .86;
    if (mill) {
      g.fillRect(cx + w * (.03 * Math.cos(i * 4) + .012 * (1 - t)), cy - h * .15 * (1 - t * t), .75, 2.4);
    } else {
      const u = .5 + .19 * Math.sin(i * 3.8 + t * .32);
      const v = (pool ? .675 : .911) + .043 * Math.cos(i * 1.9 + t * .46);
      g.fillRect(w * u, h * v, 1.8 + 3.2 * t, .74);
    }
  }
  g.globalAlpha = alpha;
}

export function drawVillageLife(g, facade, id, time, zoom, facing = 1) {
  if (zoom < .42) return;
  const { artKey: key, left, top, w, h } = facade;
  const phase = time + id * .731;
  g.save();
  g.translate(left, top);
  if (key === 'hogwartsTownCenter') clock(g, w, h, time, facing);
  const lamps = key.startsWith('hogwartsPark') ? gardenLamps : lights[key];
  if (lamps) {
    for (let i = 0; i < lamps.length; i++) {
      const [u, v] = lamps[i];
      const pulse = .43 + .18 * Math.sin(phase * 3 + i * 4) + .09 * Math.cos(phase * 7 - i);
      lamp(g, w * u, h * v, Math.min(23, w * .11), pulse);
    }
  }
  if (key === 'hogwartsPool' || key === 'hogwartsBeach' || key === 'hogwartsMill') {
    water(g, w, h, phase, key);
  }
  if (key === 'hogwartsTower') {
    // A bright planet travels along the inclined meridian of the armillary.
    const t = time * .94, x = w * (.476 + .132 * Math.cos(t)), y = h * (.137 - .046 * Math.cos(t) + .032 * Math.sin(t));
    lamp(g, x, y, 12, .83);
    g.fillStyle = '#fff6b9';
    g.beginPath(); g.arc(x, y, 1.65, 0, TAU); g.fill();
  }
  if (key === 'hogwartsGreatHall' || key === 'hogwartsCastle') {
    const hall = key === 'hogwartsGreatHall';
    for (let i = 0; i < (hall ? 6 : 3); i++) {
      const x = w * (hall ? .30 + .12 * i : .456 + .076 * i);
      const y = h * (hall ? .678 - i * .034 : .471) + 3 * Math.sin(phase * 1.5 + i * 1.97);
      g.fillStyle = '#fff2bf';
      g.fillRect(x - .62, y, 1.24, 3.6);
      lamp(g, x, y - 1, 6.7, .91);
    }
  }
  if (key === 'hogwartsFoundry' || key === 'hogwartsPrinterShop' || key.startsWith('hogwartsPark') || key === 'hogwartsPlayground') {
    const green = key === 'hogwartsFoundry', shop = key === 'hogwartsPrinterShop';
    const alpha = g.globalAlpha;
    for (let i = 0; i < 6; i++) {
      const t = (phase * .47 + i / 6) % 1;
      const u = (green ? .754 : shop ? .416 : .5) + (green || shop ? .071 : .325) * Math.cos(i * 4 + t * 3);
      const v = (green ? .79 : shop ? .804 : .72) - (green || shop ? .205 : .36) * t;
      g.globalAlpha = alpha * Math.sin(t * Math.PI);
      g.fillStyle = green ? '#9bffda' : '#fff6ac';
      g.fillRect(w * u - .7, h * v - .7, 1.4, 1.4);
      if (!green) lamp(g, w * u, h * v, 5, .8);
    }
  }
  g.restore();
}

export function constructionHeight(progress) {
  return clamp((progress - .055) / .91);
}

// Raise neighbouring sections at slightly different rates. The blocks travel
// from the material pile to a real column of the silhouette, even on spires.
export function courseOffset(index, id, rise) {
  return Math.sin(index * 3.7 + id) * 6 * Math.sin(rise * Math.PI);
}

export function drawRisingCourses(g, sprite, p, time, id, levitate = true) {
  const { left, top, w, h } = sprite.facade;
  const rise = constructionHeight(p);
  const count = Math.ceil(w / 12), step = w / count;
  const y = top + h * (1 - rise);
  g.save();
  g.beginPath();
  g.moveTo(left, sprite.y + sprite.h);
  for (let i = 0; i < count; i++) {
    const lip = y + courseOffset(i, id, rise);
    g.lineTo(left + i * step, lip); g.lineTo(left + (i + 1) * step, lip);
  }
  g.lineTo(left + w, sprite.y + sprite.h); g.closePath(); g.clip();
  g.drawImage(sprite.c, sprite.x, sprite.y, sprite.w, sprite.h);
  g.restore();
  if (!levitate || rise <= 0 || rise >= 1) return;
  const columns = sprite.groundShadow.columns;
  const clock = time * .87 + id * .23;
  const active = columns.filter(c => c && c.roof <= y && c.foot >= y);
  if (!active.length) return;
  for (let i = 0; i < 4; i++) {
    const phase = clock + i * .25, t = phase % 1;
    const slot = (Math.floor(phase) * 17 + i * 43) % active.length;
    const x = active[slot].x;
    const u = t * t * (3 - 2 * t);
    const bx = (i % 2 ? 1 : -1) * w * .39 * (1 - u) + u * x;
    const by = (top + h - 5) * (1 - u) + u * y - Math.sin(t * Math.PI) * (13 + h * .16);
    g.save();
    g.globalAlpha *= Math.min(1, t * 8, (1 - t) * 12, rise * 12, (1 - rise) * 12);
    g.translate(bx, by); g.rotate(.4 * Math.sin(t * TAU + i) * (1 - u));
    lamp(g, 0, 0, 13, .84);
    g.fillStyle = '#624632'; g.fillRect(-4, -2, 8, 4.5);
    g.fillStyle = rise > .68 ? '#5b6274' : '#d4b587'; g.fillRect(-4, -2, 6.6, 3.5);
    g.fillStyle = '#ffe7b1'; g.fillRect(-4, -2, 7.6, .85);
    g.fillRect(-2, 5 + 1.7 * Math.sin(phase * 9), 1, 1);
    g.restore();
  }
}
