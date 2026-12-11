// The four tower feet, two pairs of lamps and three vaulted spans share a
// single set of masonry axes. Distances are measured along the bridge deck.
import { BRIDGES } from '../river.js';
import { getProductionArt } from './art-assets.js';

const BAY = 118;
export const TOWER = BAY * 1.5;
export const PIER = BAY / 2;
export const WALL_OFFSET = 10;
export const BRIDGE_POSTS = [-TOWER, -PIER, PIER, TOWER];
export const bridgeProps = BRIDGES.flatMap(b => [-1, 1].flatMap(s =>
  BRIDGE_POSTS.map(dx => ({
    x: b.x + dx, y: b.y + s * (b.halfWidth + WALL_OFFSET), side: Math.sign(dx),
    tower: Math.abs(dx) === TOWER, height: 46, flamePhase: dx + s, color: b.color,
  }))));

function fill(g, d, tone) {
  g.fillStyle = tone;
  g.fill(new Path2D(d));
}

function rect(g, x, y, width, height, tone) {
  g.fillStyle = tone;
  g.fillRect(x, y, width, height);
}

function gradient(g, y0, y1, ...tones) {
  const paint = g.createLinearGradient(0, y0, 0, y1);
  tones.forEach((tone, i) => paint.addColorStop(i / (tones.length - 1), tone));
  return paint;
}

// Build the opening, recessed soffit and radiating joints from the same
// ellipse so there is no daylight between the arch ring and the wall.
function vault(g, x, stone) {
  g.save();
  g.translate(x, 0);
  const spring = 56;
  const opening = new Path2D();
  opening.ellipse(0, spring, 47, 32, 0, Math.PI, Math.PI * 2);
  opening.lineTo(47, spring + 3);
  opening.lineTo(-47, spring + 3);
  opening.closePath();
  g.globalCompositeOperation = 'destination-out';
  g.fillStyle = '#000';
  g.fill(opening);
  g.globalCompositeOperation = 'source-over';
  g.save();
  g.clip(opening);
  const soffit = new Path2D();
  soffit.ellipse(0, spring + 4, 45, 31, 0, Math.PI, Math.PI * 2);
  g.strokeStyle = stone;
  g.lineWidth = 11;
  g.stroke(soffit);
  g.strokeStyle = gradient(g, 23, 55, '#171918f7', '#29251fdc', '#1d211ecb');
  g.lineWidth = 11.5;
  g.stroke(soffit);
  rect(g, -47, 32, 94, 24, gradient(g, 32, 56, '#10202999', '#10202900'));
  g.restore();

  const blocks = 21;
  for (let i = 0; i < blocks; i++) {
    const a = Math.PI + i * Math.PI / blocks;
    const b = a + Math.PI / blocks;
    const key = i === (blocks - 1) / 2;
    const inset = key ? 2 : 0, rise = key ? 11 : 8;
    const wedge = new Path2D();
    wedge.ellipse(0, spring, 47 + rise, 32 + rise, 0, a, b);
    wedge.ellipse(0, spring, 47 - inset, 32 - inset, 0, b, a, true);
    wedge.closePath();
    g.fillStyle = stone;
    g.fill(wedge);
    g.fillStyle = key ? '#ffe0a486' : i % 3 ? '#644a322b' : '#fff0b832';
    g.fill(wedge);
    g.lineWidth = .75;
    g.strokeStyle = '#493829bd';
    g.stroke(wedge);
  }
  g.restore();
}

// Continuous coping and projecting string course tie each bay to its neighbours.
function coping(g, stone, sideView) {
  const x = -TOWER, width = TOWER * 2;
  rect(g, x, -10, width, 21, stone);
  rect(g, x, -10, width, 21, gradient(g, -10, 11, '#35291988', '#fff0c74a', '#35271988'));
  rect(g, x, -10, width, 1, '#614f3b');
  rect(g, x, -9, width, 1, '#f9e3b7');
  rect(g, x, 8, width, 3, gradient(g, 8, 11, '#f0d6a6', '#7c654c', '#4a392d'));
  const lip = sideView ? 6 : -2;
  rect(g, x, lip, width, 2.4, gradient(g, lip, lip + 2.4, '#f2d9b0', '#614b37', '#34261a'));
  for (let i = 1; i < 24; i++) {
    const joint = x + width * i / 24;
    rect(g, joint, -9, .7, lip + 9, '#533e2cbb');
    rect(g, joint + .7, -9, .6, lip + 9, '#ffefc690');
  }
}

// Each buttress flares toward the water. A chamfered plinth overlaps the
// coping and the pier, with the door sill seated just inside the top course.
function support(g, x, stone, view) {
  const front = view === 'front';
  const tower = Math.abs(x) === TOWER;
  const w = tower ? 21 : 10;
  const h = tower ? 10 : 7;
  const nearEnd = view === 'end' && x === TOWER;
  const foot = front ? 57 : nearEnd ? 22 : 11;
  g.save();
  g.translate(x, 0);
  // The towers stay upright as the map turns, so their seats must too.
  if (view === 'end') g.rotate(-Math.PI / 2);
  const shape = new Path2D(`M${-w} 0 H${w} L${w+3} ${foot-5} L${w*.55} ${foot+2}
    H${-w*.55} L${-w-3} ${foot-5} Z`);
  g.save();
  g.clip(shape);
  rect(g, -w-3, 0, 2*w+6, foot+2, stone);
  fill(g, `M${-w} 0 H${-w*.56} V${foot+2} L${-w-3} ${foot-5} Z`, '#fff2cb44');
  fill(g, `M${w} 0 H${w*.56} V${foot+2} L${w+3} ${foot-5} Z`, '#34281d80');
  rect(g, -w-3, 0, 2*w+6, foot+2, gradient(g, 0, foot+2,
    '#221b14a8', '#65483036', '#1f231f26', front ? '#20281edb' : '#37281999'));
  if (front) {
    rect(g, -w-3, 48, w*2+6, 12, gradient(g, 48, 60, '#29342300', '#2e342799'));
    for (const y of [16, 45]) {
      const course = new Path2D(`M${-w-3} ${y-5} L${-w*.55} ${y} H${w*.55} L${w+3} ${y-5}`);
      g.strokeStyle = '#493b2a'; g.lineWidth = 2.8; g.stroke(course);
      g.translate(0, -1);
      g.strokeStyle = '#d2b98c'; g.lineWidth = 1.55; g.stroke(course);
      g.translate(0, 1);
    }
  }
  g.restore();

  const cap = new Path2D(`M${-w} -5 L${-w*.55} ${-h} H${w*.55} L${w} -5 V4
    L${w*.55} ${h} H${-w*.55} L${-w} 4 Z`);
  for (const [y, tone] of [[3, '#483627'], [1.6, '#987d5c'], [0, stone]]) {
    g.save(); g.translate(0, y);
    g.fillStyle = tone; g.fill(cap);
    g.restore();
  }
  g.strokeStyle = '#f2dab1'; g.lineWidth = .85; g.stroke(cap);
  const shadow = g.createRadialGradient(0, 1, w*.15, 0, 1, w);
  shadow.addColorStop(0, '#271c12cf'); shadow.addColorStop(1, '#271c1200');
  g.scale(1, .46); rect(g, -w, -w, w*2, w*2, shadow);
  g.restore();
}

// Bake three small stamps, shared by all bridges. Only the near wall has
// visible foundations. The far wall and end views show the parapet instead.
const stamps = new Map();
const left = 216, top = 28, height = 100;
function masonry(view) {
  if (stamps.has(view)) return stamps.get(view);
  const canvas = document.createElement('canvas');
  canvas.width = left * 2 * 3; canvas.height = height * 3;
  const g = canvas.getContext('2d');
  g.scale(3, 3); g.translate(left, top);
  const image = getProductionArt('englishFortificationMasonry');
  const stone = image ? g.createPattern(image, 'repeat') : '#c3a67e';
  if (image) stone.setTransform(new DOMMatrix().scaleSelf(.17));
  const front = view === 'front';
  if (front) {
    rect(g, -TOWER, 0, 2*TOWER, 56, stone);
    rect(g, -TOWER, 0, 2*TOWER, 56, gradient(g, 0, 56,
      '#1a110b99', '#49332222', '#342c2355', '#232117cc'));
    for (const x of [-BAY, 0, BAY]) vault(g, x, stone);
  }
  coping(g, stone, view === 'end');
  for (const x of BRIDGE_POSTS) support(g, x, stone, view);
  stamps.set(view, canvas);
  return canvas;
}

export function drawBridgeMasonry(g, b, rotation) {
  const facing = Math.cos(rotation);
  const endOn = Math.abs(facing) < .5;
  for (const s of [-1, 1]) {
    g.save();
    g.translate(b.x, b.y + s * (b.halfWidth + WALL_OFFSET));
    g.rotate((endOn ? Math.PI / 2 : 0) - rotation);
    const view = endOn ? 'end' : s * facing > 0 ? 'front' : 'back';
    g.drawImage(masonry(view), -left, -top, left * 2, height);
    g.restore();
  }
}
