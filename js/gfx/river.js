// Stone viaducts and moving water. Ground detail is baked once. Only the
// visible reaches of the current and the upright bridge furniture are live.
import { BANKS, BRIDGES, EAST, HALF_SPAN, NORTH, RIVER_STEP, SOUTH, WEST } from '../river.js';
import { WORLD } from '../config.js';
import { getProductionArt } from './art-assets.js';

const TAU = Math.PI * 2;
const span = HALF_SPAN;
let channel, surface;
function outline() {
  if (!channel) {
    channel = new Path2D();
    for (const p of BANKS) channel.lineTo(p.left, p.y);
    for (let i = BANKS.length - 1; i >= 0; i--) channel.lineTo(BANKS[i].right, BANKS[i].y);
    channel.closePath();
  }
  return channel;
}

function material(g, key, scale, fallback) {
  const image = getProductionArt(key);
  if (!image) return fallback;
  const pattern = g.createPattern(image, 'repeat');
  pattern.setTransform(new DOMMatrix().scaleSelf(scale));
  return pattern;
}

function band(g, path, width, color) {
  g.lineWidth = width;
  g.strokeStyle = color;
  g.stroke(path);
}

function wash(g, x, y, rx, ry, color) {
  g.save();
  g.translate(x, y);
  g.scale(rx, ry);
  const grad = g.createRadialGradient(0, 0, 0, 0, 0, 1);
  grad.addColorStop(0, color);
  grad.addColorStop(1, 'transparent');
  g.fillStyle = grad;
  g.fillRect(-1, -1, 2, 2);
  g.restore();
}

export function paintRiver(g, pebble, vegetation) {
  const path = outline();
  g.save();
  g.lineJoin = 'round';
  // Damp soil and gravel shelves under the reeds.
  for (const [width, color] of [[82,'#3a423332'],[57,'#433f2f48'],[36,'#897951b8'],
    [26,'#c2ab7e'],[18,'#8b8063'],[10,'#4c503b']]) band(g, path, width, color);
  g.globalAlpha = .56;
  band(g, path, 38, material(g, 'countrySoil', .28, '#817657'));
  g.globalAlpha = 1;
  g.save();
  g.clip(path);
  g.fillStyle = '#21506a';
  g.fill(path);
  // Glassy blue-green shallows, darker pools and reflected light from the sky.
  for (let i = 120; i >= 1; i -= 4) band(g, path, i * 2, '#54b6ae0d');
  for (const p of BANKS) {
    if (Math.random() < .24) wash(g, p.x + Math.random() * 240 - 120,
      p.y, 70 + Math.random() * 120, 150, Math.random() < .5 ? '#a9dce930' : '#09273342');
  }
  g.globalCompositeOperation = 'soft-light';
  g.fillStyle = material(g, 'countryWater', .55, '#728992');
  g.fill(path);
  g.globalCompositeOperation = 'source-over';
  for (let width = 88; width > 0; width -= 4) {
    band(g, path, width, width > 24 ? '#b6c29507' : '#26352523');
  }
  g.restore();

  const plants = getProductionArt('landscapeAccents');
  for (const p of BANKS) {
    for (const side of [-1, 1]) {
      const x = side < 0 ? p.left : p.right;
      const n = Math.sin(p.y / 50 + side) + Math.cos(p.y / 19);
      if (Math.random() < .58) {
        wash(g, x + 19 * side, p.y, 18 + 14 * Math.random(), 21, n > 0 ? '#516134ab' : '#b8a076a0');
      }
      for (let i = 0; i < 4; i++) {
        const offset = Math.random() * 37 - 12;
        pebble(g, x + offset * side, p.y + Math.random() * 9, 1 + Math.random() ** 3 * (n + 2) * 3,
          Math.random() * Math.PI, offset < 0);
      }
      if (plants && n > .1 && Math.random() < .64) {
        const size = 16 + Math.random() * 26;
        wash(g, x + side * 9, p.y, size * .58, size * .32, '#1c2419aa');
        vegetation(g, plants, 2, x + side * 9, p.y, size, side < 0);
      }
    }
  }
  for (const bridge of BRIDGES) paintDeck(g, bridge);
  // The same light falls across both parapets, even when the camera turns.
  for (const p of bridgeProps) {
    g.save();
    g.translate(p.x, p.y);
    g.transform(1, 0, -.4, -.54, 0, 0);
    g.fillStyle = '#1e1c2154';
    g.fill(new Path2D(p.tower
      ? 'M-14 0L-12 -54L-22 -63L-22 -82L0 -105L22 -82L22 -63L12 -54L14 0Z'
      : 'M-2 0V-42H-6V-53H6V-42H2V0Z'));
    g.restore();
  }
  g.restore();
}

// A brass compass rose laid into a ring of dark slate and limestone.
function compass(g, color) {
  g.save();
  for (const [radius, tone] of [[44,'#645843'],[42,'#c8b48b'],[39,'#4e4940'],[37,color],[31,'#ac9363'],[30,'#bcb095']]) {
    g.fillStyle = tone;
    g.beginPath(); g.arc(0, 0, radius, 0, TAU); g.fill();
  }
  for (let i = 0; i < 16; i++) {
    const length = i % 4 === 0 ? 36 : i % 2 ? 18 : 26;
    for (const s of [-1, 1]) {
      g.fillStyle = s === 1 ? '#484943' : '#71614b';
      g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -length); g.lineTo(5 * s, -9); g.fill();
    }
    g.fillStyle = '#e6c687'; g.fillRect(-1, -35, 2, 2);
    g.rotate(TAU / 16);
  }
  g.fillStyle = '#af8544'; g.beginPath(); g.arc(0, 0, 6, 0, TAU); g.fill();
  g.restore();
}

function paintDeck(g, b) {
  g.save();
  g.translate(b.x, b.y);
  const h = b.halfWidth;
  const flags = material(g, 'fortificationWalkway', .34, '#ae9f84');
  const stone = material(g, 'englishFortificationMasonry', .29, '#c1ae8a');
  for (const s of [-1, 1]) {
    // The apron narrows into the old coach road at each end.
    g.save();
    g.scale(s, 1);
    const end = new Path2D(`M ${span-1} ${-h} Q 233 -62 312 -33 L 312 33 Q 233 62 ${span-1} ${h}Z`);
    g.clip(end);
    g.fillStyle = flags;
    for (let i = 0; i < 50; i++) {
      g.globalAlpha = 1 - (i / 50) ** 1.7;
      g.fillRect(span + i * 2, -h, 2.1, h * 2);
    }
    g.restore();
  }
  wash(g, 6, h + 12, span * 1.45, 84, '#091b20cf');
  g.fillStyle = flags;
  g.fillRect(-span, -h, 2 * span, h * 2);
  const crown = g.createLinearGradient(0, -h, 0, h);
  for (const [t, color] of [[0,'#211d17bc'],[.12,'#443e3440'],[.48,'#fff3c230'],[.92,'#63523418'],[1,'#3e312585']]) crown.addColorStop(t, color);
  g.fillStyle = crown; g.fillRect(-span, -h, 2 * span, 2 * h);
  compass(g, b.color);
  g.save();
  g.globalCompositeOperation = 'soft-light';
  g.beginPath(); g.arc(0,0,44,0,TAU); g.clip();
  g.fillStyle = stone; g.fillRect(-45,-45,90,90);
  g.restore();
  for (const s of [-1, 1]) {
    g.save();
    g.scale(1, s);
    for (const [offset, w, tone] of [[-24,6,'#514638'],[-22,2,'#d2c2a2'],[-16,1,'#655847'],
      [-1,17,'#4d4335'],[0,13,stone],[0,2,'#f4dba8'],[10,2,'#826e51']]) {
      g.fillStyle = tone; g.fillRect(-span,h + offset,2 * span,w);
    }
    for (let x = -span; x < span; x += 14) {
      g.fillStyle = '#45372797'; g.fillRect(x,h,1,12);
      g.fillStyle = '#fff5cf66'; g.fillRect(x + 1,h,1,12);
    }
    for (const x of [-177,-66,66,177]) {
      const r = Math.abs(x) > 100 ? 24 : 12;
      wash(g,x+6,h+12,r*1.9,r*1.4,'#211d17dd');
      for (const [size, tone] of [[r,'#4b4237'],[r-2,stone],[r-5,'#75664d']]) {
        g.fillStyle = tone; g.beginPath(); g.arc(x,h+10,size,0,TAU); g.fill();
      }
    }
    g.restore();
  }
  g.restore();
}

// Raised downstream face. Rotate the plan with the camera but always expose
// the side facing the viewer. The recesses show the water moving underneath.
let arcade;
function arcadeStamp() {
  if (arcade) return arcade;
  arcade = document.createElement('canvas');
  arcade.width = 864; arcade.height = 120;
  const g = arcade.getContext('2d');
  g.scale(2,2); g.translate(216,0);
  const face = new Path2D();
  face.rect(-span,0,span*2,49);
  for (const x of [-121,0,121]) {
    face.moveTo(x-50,49);
    face.bezierCurveTo(x-48,26,x-24,20,x,13);
    face.bezierCurveTo(x+24,20,x+48,26,x+50,49);
    face.closePath();
  }
  g.save(); g.clip(face, 'evenodd');
  g.fillStyle = material(g, 'englishFortificationMasonry', .27, '#9e896c');
  g.fillRect(-span,0,span*2,49);
  const shade = g.createLinearGradient(0,0,0,49);
  shade.addColorStop(0,'#201609aa'); shade.addColorStop(.22,'#3b302636'); shade.addColorStop(1,'#121a1cdb');
  g.fillStyle = shade; g.fillRect(-span,0,span*2,49);
  for (const x of [-121,0,121]) {
    g.save(); g.translate(x,0);
    const edge = new Path2D('M-50 49 Q-48 25 0 13 Q48 25 50 49');
    band(g,edge,16,'#5a4934'); band(g,edge,13,'#c6ae84');
    g.setLineDash([6,1]); band(g,edge,11,'#97805c'); g.setLineDash([]);
    band(g,edge,4,'#362d25');
    g.restore();
  }
  g.restore();
  for (const x of [-181,-60,60,181]) {
    g.save(); g.translate(x,0);
    g.fillStyle = '#574938'; g.fill(new Path2D('M-10 0H10L14 46L0 55L-14 46Z'));
    g.fillStyle = material(g, 'englishFortificationMasonry', .26, '#af9979');
    g.fill(new Path2D('M-9 0H0V54L-13 45Z'));
    g.fillStyle = '#d6c39e'; g.fillRect(-12,0,24,3);
    g.restore();
  }
  return arcade;
}

export const bridgeProps = BRIDGES.flatMap(b => [-1,1].flatMap(s =>
  [-177,-66,66,177].map(dx => ({
    x: b.x + dx, y: b.y + s * (b.halfWidth + 10), side: Math.sign(dx),
    tower: Math.abs(dx) > 100, height: 46, flamePhase: dx + s, color: b.color,
  }))));

export function drawBridgeTower(g, prop, rotation, time) {
  const tower = getProductionArt('gatehouseWatchtower');
  if (!tower) return;
  g.save();
  g.translate(prop.x, prop.y); g.rotate(-rotation);
  g.drawImage(tower, -24, -106, 48, 116);
  const flutter = Math.sin(time * 3 + prop.x) * 2;
  g.fillStyle = '#684f2c'; g.fillRect(-.7,-119,1.4,17);
  g.fillStyle = prop.color; g.strokeStyle = '#efcb7b'; g.lineWidth = .7;
  g.beginPath(); g.moveTo(0,-118);
  g.quadraticCurveTo(10,-122+flutter,23,-114+flutter);
  g.quadraticCurveTo(11,-113+flutter,0,-107); g.closePath(); g.fill(); g.stroke();
  g.fillStyle = '#ffda87'; g.fillRect(5,-116,2,6); g.fillRect(3,-114,6,2);
  g.restore();
}

export function drawCurrent(g, bounds, time, rotation) {
  if (bounds.right < WEST - 180 || bounds.left > EAST + 180 || bounds.bottom < NORTH || bounds.top > SOUTH) return;
  const top = Math.max(bounds.top - 32, NORTH), bottom = Math.min(bounds.bottom + 32, SOUTH);
  g.save();
  g.clip(outline());
  if (!surface) {
    surface = new Path2D();
    surface.rect(WEST, NORTH, EAST - WEST, SOUTH - NORTH);
    for (const b of BRIDGES) surface.rect(b.x - span, b.y - b.halfWidth - 14, span * 2, b.halfWidth * 2 + 28);
  }
  g.clip(surface, 'evenodd');
  const water = getProductionArt('countryWater');
  if (water) {
    const pattern = g.createPattern(water, 'repeat');
    for (const [speed, scale, angle, alpha] of [[23,.44,8,.32],[12,.29,-16,.2]]) {
      pattern.setTransform(new DOMMatrix().translateSelf(0,time * speed).rotateSelf(angle).scaleSelf(scale,scale*.68));
      g.fillStyle = pattern; g.globalAlpha = alpha;
      g.fillRect(WEST, top, EAST-WEST, bottom-top);
    }
  }
  // Short broken crests travel down the channel. Fade each before recycling.
  g.lineCap = 'round';
  for (let i = Math.floor((top - NORTH) / 4) - 17; i < (bottom - NORTH) / 4; i++) {
    const age = (time * .34 + (i + 20) * .618034) % 1;
    const y = NORTH + i * 4 + age * 66;
    if (y < NORTH || y >= SOUTH) continue;
    const index = (y - NORTH) / RIVER_STEP;
    const p = BANKS[Math.floor(index)], q = BANKS[Math.floor(index) + 1];
    const hash = Math.sin(i * 29.37) * 23479.3;
    const fraction = hash - Math.floor(hash);
    const x = p.left + fraction * (p.right - p.left)
      + (index % 1) * (q.left - p.left + fraction * (q.right - q.left - p.right + p.left));
    const r = 4 + 3 * Math.sin(i * 35) + age * 4;
    const crest = Math.sin(i * 12 + time * 2) * 1.6;
    g.globalAlpha = Math.sin(age * Math.PI) ** 2 * (.29 + .16 * Math.cos(i));
    g.strokeStyle = '#d2f7fa'; g.lineWidth = .95;
    g.beginPath(); g.moveTo(x-r,y); g.quadraticCurveTo(x,y+crest,x+r,y-1);
    g.moveTo(x-1,y+2); g.lineTo(x+r*.6,y+1.5); g.stroke();
    g.fillStyle = '#fffad9'; g.fillRect(x-r-3,y-1,1.8,1.2);
  }
  // Broken wakes catch the light just downstream of the central piers.
  for (const b of BRIDGES) {
    if (b.y + b.halfWidth < top - 125 || b.y + b.halfWidth > bottom) continue;
    for (const dx of [-60, 60]) {
      const x = b.x + dx, y = b.y + b.halfWidth + 16;
      for (let i = 0; i < 9; i++) {
        const t = (i / 9 + time * .52) % 1;
        g.globalAlpha = .45 * (1 - t);
        g.strokeStyle = '#c6eddf';
        g.beginPath();
        const r = 6 + t * 16, v = y + 90 * t;
        g.moveTo(x - r, v); g.quadraticCurveTo(x + 3 * Math.sin(i), v + 10, x + r, v + 2); g.stroke();
      }
    }
  }
  g.restore();
  for (const b of BRIDGES) {
    if (bounds.top > b.y + b.halfWidth + 90 || bounds.bottom < b.y - b.halfWidth - 90) continue;
    g.save(); g.translate(b.x,b.y);
    if (Math.abs(Math.cos(rotation)) > .9) {
      g.rotate(-rotation);
      g.drawImage(arcadeStamp(), -216,b.halfWidth + 11,432,60);
    }
    g.restore();
  }
}

export function drawRiverMap(g, width, height) {
  g.save(); g.scale(width / WORLD.w, height / WORLD.h);
  g.fillStyle = '#367688'; g.fill(outline());
  band(g,outline(),28,'#233f48');
  for (const b of BRIDGES) {
    g.fillStyle = '#403727'; g.fillRect(b.x-span-32,b.y-b.halfWidth-38,span*2+64,b.halfWidth*2+76);
    g.fillStyle = '#e8cb91'; g.fillRect(b.x-span,b.y-b.halfWidth,span*2,b.halfWidth*2);
  }
  g.restore();
}
