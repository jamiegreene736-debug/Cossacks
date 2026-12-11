// Offline animation bake. From the repo root with @napi-rs/canvas 1.2.1
// and sharp 0.34.5 installed, run node scripts/render_frontier_units.mjs.
// Each costume segment is a rigid link. Both knees and elbows are solved
// from the ankle and grip trajectories. No interpolation of painted frames.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  STARWARS_COLUMNS,
  STARWARS_ROWS,
  STARWARS_CELL,
  frontierCell,
  FRONTIER_POSE as P,
} from '../js/starwars-animation.js';

const require = createRequire(import.meta.url);
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const sharp = require('sharp');
const path = (name) => fileURLToPath(new URL(name, import.meta.url));
const [people, vehicles, gear] = await Promise.all(
  ['people', 'vehicles', 'gear'].map((name) => loadImage(path('./art/frontier-' + name + '.webp'))),
);
const TAU = Math.PI * 2,
  { sin, cos, atan2, hypot } = Math;
const add = ([x, y], [a, b]) => [x + a, y + b];
const turn = ([x, y], a) => [x * cos(a) - y * sin(a), x * sin(a) + y * cos(a)];
const sub = ([x, y], [a, b]) => [x - a, y - b];
const position = (pivot, point, angle) => add(pivot, turn(sub(point, pivot), angle));
const direction = ([x, y]) => atan2(y, x);
const length = ([x, y]) => hypot(x, y);
const rect = (l, t, r, b) => [
  [l, t],
  [r, t],
  [r, b],
  [l, b],
];

function cut(image, points) {
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  const x = Math.min(...xs),
    y = Math.min(...ys);
  const c = createCanvas(Math.max(...xs) - x, Math.max(...ys) - y);
  const g = c.getContext('2d');
  g.translate(-x, -y);
  g.beginPath();
  for (const p of points) g.lineTo(...p);
  g.closePath();
  g.clip();
  g.drawImage(image, 0, 0);
  return { c, x, y };
}

function paint(g, part, pivot, at, angle = 0, scale = 1) {
  g.save();
  g.translate(...at);
  g.rotate(angle);
  g.scale(scale, scale);
  g.drawImage(part.c, part.x - pivot[0], part.y - pivot[1]);
  g.restore();
}

function halo(g, [x, y], radius, color, alpha = 1) {
  g.save();
  g.globalAlpha *= alpha;
  const ramp = g.createRadialGradient(x, y, 0, x, y, radius);
  ramp.addColorStop(0, '#ffffff');
  ramp.addColorStop(0.17, color);
  ramp.addColorStop(0.46, color + '7d');
  ramp.addColorStop(1, color + '00');
  g.fillStyle = ramp;
  g.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
  g.restore();
}

function line(g, a, b, width, color) {
  g.strokeStyle = color;
  g.lineWidth = width;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(...a);
  g.lineTo(...b);
  g.stroke();
}

// Source-space seams follow the apron, belt and shoulder plates. Adjacent
// links overlap inside the joint to keep knees and elbows covered in flexion.
// prettier-ignore
const costumes = [
  { center:202, hipY:493, split:191, knee:711, ankle:884, span:[55,357], waist:[102,306],
    legs:[[144,122,109],[251,249,246]],
    body:[[110,0],[314,0],[289,176],[292,320],[303,394],[304,453],[324,621],[186,624],[194,482],[94,477],[108,347],[128,230],[117,163]],
    arms:[
      [[89,224],[58,365],[61,490],[[2,225],[87,144],[135,174],[139,219],[99,325],[100,348],[82,386],[78,440],[105,588],[8,585]]],
      [[286,228],[320,358],[346,480],[[267,180],[345,189],[384,590],[327,584],[301,432],[282,328]]],
    ] },
  { center:575, hipY:501, split:574, knee:752, ankle:886, span:[427,729], waist:[479,681],
    legs:[[524,502,495],[627,623,621]],
    body:[[480,0],[687,0],[648,194],[644,349],[701,627],[678,632],[680,689],[598,675],[587,599],[440,670],[500,390],[518,272],[476,211]],
    arms:[
      [[485,252],[465,395],[447,513],[[423,337],[466,218],[504,205],[519,260],[503,372],[473,441],[464,484],[484,594],[410,587]]],
      [[639,243],[670,389],[704,510],[[619,204],[665,209],[735,567],[689,592],[676,503],[637,385]]],
    ] },
  { center:953, hipY:478, split:954, knee:693, ankle:879, span:[796,1120], waist:[853,1067],
    legs:[[911,892,869],[1001,1026,1001]],
    body:[[833,0],[1078,0],[1026,165],[1031,305],[1057,461],[1017,535],[931,558],[849,492],[869,357],[887,290],[845,215]],
    arms:[
      [[842,233],[815,368],[808,492],[[749,300],[805,179],[857,163],[889,191],[885,260],[849,300],[846,420],[864,581],[771,594]]],
      [[1037,237],[1053,356],[1091,489],[[999,160],[1078,197],[1137,577],[1074,585],[1030,413],[1013,323]]],
    ] },
  { center:1361, hipY:482, split:1360, knee:695, ankle:879, span:[1226,1520], waist:[1278,1465],
    legs:[[1314,1300,1287],[1412,1420,1417]],
    body:[[1204,0],[1475,0],[1433,201],[1443,359],[1481,613],[1464,615],[1471,673],[1347,673],[1349,620],[1240,651],[1288,367],[1310,251],[1264,197],[1201,197]],
    arms:[
      [[1264,243],[1227,375],[1228,497],[[1176,268],[1217,211],[1277,188],[1325,217],[1300,280],[1261,358],[1246,480],[1279,583],[1185,588]]],
      [[1445,248],[1466,380],[1501,493],[[1429,199],[1494,236],[1535,579],[1480,582],[1450,461],[1431,344]]],
    ] },
];

function makeRig(r) {
  const body = cut(people, r.body);
  const legs = r.legs.map(([hip, knee, ankle], side) => {
    const l = side ? r.split : r.span[0],
      h = side ? r.span[1] : r.split;
    return {
      a: [hip, r.hipY],
      b: [knee, r.knee],
      c: [ankle, r.ankle],
      first: cut(people, [
        [Math.max(l, r.waist[0]), r.hipY - 42],
        [Math.min(h, r.waist[1]), r.hipY - 42],
        [Math.min(h, r.waist[1]), 588],
        [h, 628],
        [h, r.knee + 25],
        [l, r.knee + 25],
        [l, 628],
        [Math.max(l, r.waist[0]), 588],
      ]),
      second: cut(people, rect(l, r.knee - 32, h, r.ankle + 27)),
      foot: cut(people, rect(l, r.ankle - 30, h, 988)),
    };
  });
  const arms = r.arms.map(([a, b, c, outline]) => {
    const piece = cut(people, outline);
    function portion(y1, y2) {
      const layer = createCanvas(piece.c.width, piece.c.height);
      const g = layer.getContext('2d');
      g.beginPath();
      g.rect(0, y1 - piece.y, layer.width, y2 - y1);
      g.clip();
      g.drawImage(piece.c, 0, 0);
      return { ...piece, c: layer };
    }
    return { a, b, c, first: portion(110, b[1] + 26), second: portion(b[1] - 26, 610) };
  });
  return { ...r, body, legs, arms, pivot: [r.center, r.hipY] };
}
const rigs = costumes.map(makeRig);

// Intersect the two joint circles. At full extension clamp the endpoint
// instead of lengthening a sleeve or stretching a boot.
function solve(link, origin, goal, bend) {
  const { a, b, c } = link;
  const r = length(sub(b, a)),
    s = length(sub(c, b)),
    v = sub(goal, origin);
  const d = Math.min(r + s - 0.1, Math.max(Math.abs(r - s) + 0.1, length(v)));
  const heading = direction(v);
  const angle = heading + bend * Math.acos((r * r + d * d - s * s) / (2 * r * d));
  const joint = add(origin, turn([r, 0], angle));
  const end = add(origin, turn([d, 0], heading));
  return {
    origin,
    joint,
    end,
    first: angle - direction(sub(b, a)),
    second: direction(sub(end, joint)) - direction(sub(c, b)),
  };
}

function limb(g, link, pose, footAngle) {
  const { origin, joint, end, first, second } = pose;
  line(g, origin, joint, link.foot ? 64 : 42, '#392c28');
  line(g, joint, end, link.foot ? 58 : 38, '#302827');
  if (link.foot) paint(g, link.foot, link.c, end, footAngle);
  paint(g, link.second, link.b, joint, second);
  paint(g, link.first, link.a, origin, first);
}

const caster = cut(gear, rect(0, 0, 765, 243));
const saber = cut(gear, rect(770, 0, 1536, 199));
const torch = cut(gear, rect(48, 245, 725, 501));
const pick = cut(gear, [
  [775, 211],
  [1499, 201],
  [1510, 535],
  [1376, 535],
  [1374, 470],
  [775, 468],
]);
const loads = [
  rect(78, 730, 685, 1024),
  rect(81, 502, 683, 728),
  rect(850, 735, 1433, 1024),
  rect(864, 481, 1376, 732),
].map((box) => cut(gear, box));

// The planted boot travels back at a constant speed relative to the hip,
// then rolls off its toe and swings forward on a smooth recovery arc.
function stride(phase, reach) {
  if (phase < 0.5) return [reach * (1 - 4 * phase), 0, 0];
  const t = (phase - 0.5) * 2;
  return [-reach * cos(t * Math.PI), -86 * sin(t * Math.PI), 0.38 * sin(t * TAU) * sin(t * Math.PI)];
}

function person(g, row, f) {
  const r = rigs[row],
    cx = r.center,
    pivot = r.pivot;
  const load = f >= P.food,
    walk = f >= P.walk && f < P.prepare;
  const moving = walk || load;
  const phase = walk ? (f - 1) / 12 : load ? (f % 8) / 8 : 0;
  const attack = f >= P.prepare && f < P.breathe ? f - P.prepare : -1;
  const job = f >= P.farm && !load ? Math.floor(f / 8) * 8 : 0;
  const step = f % 8,
    t = (step * TAU) / 8;
  const idle = f >= P.breathe && f < P.farm ? (f - 20) / 3 : 0;
  const swing = moving ? cos(phase * TAU) : 0;
  const strike = [0, 0.25, 0.57, 0.9, 1, 0.62, 0.24, 0.05][step];
  const effort = job === P.mine || job === P.chop;
  const harvest = job === P.farm || job === P.forage;
  let lean = moving ? (load ? -0.04 : 0.075) : idle * 0.015;
  let dx = 0,
    dy = moving ? 12 + 18 * swing * swing : 0;
  let grip,
    tool,
    tip,
    angle = 0,
    toolScale = 1;
  if (attack >= 0) {
    lean = [0.035, 0.05, 0.09, -0.065, -0.038, -0.01, 0.01, 0][attack];
    if (row === 3) lean = [-0.04, -0.1, -0.16, 0.18, 0.23, 0.15, 0.06, 0][attack];
    dy = [9, 19, 20, 31, 29, 20, 14, 6][attack];
    dx = row === 3 ? [-8, -26, -31, 31, 42, 30, 15, 6][attack] : [0, 3, 4, -16, -9, -3, 0, 0][attack];
  }
  if (job === P.build) {
    lean = 0.115 + 0.05 * cos(t);
    dy = 34 + 18 * cos(t);
  }
  if (effort) {
    lean = (job === P.mine ? 0.44 : 0.27) * strike - 0.085;
    dy = (job === P.mine ? 128 : 54) * strike;
  }
  if (harvest) {
    lean = (job === P.farm ? 0.72 : 0.56) * strike + 0.14;
    dy = 185 * strike + 26;
    dx = -72 * strike;
  }
  const bodyPoint = (p) => add(position(pivot, p, lean), [dx, dy - idle * 8]);
  const local = (x, y) => [cx + x, y];
  const legs = r.legs.map((leg, i) => {
    const footPhase = (phase + i * 0.5) % 1;
    const [x, y, roll] = moving ? stride(footPhase, load ? 167 : 177) : [0, 0, 0];
    const goal = add(leg.c, [x + (i ? 1 : -1) * (attack >= 0 ? dy : 0), y]);
    return [solve(leg, add(leg.a, [dx, dy]), goal, -1), roll];
  });
  // Grips are resolved before the tools, so the painted tool always
  // follows the wrist through the wind-up, contact and recovery.
  const targets = r.arms.map((arm, i) => {
    const side = i ? 1 : -1;
    return add(bodyPoint(arm.c), [side * swing * 124 + 12, -15 - 44 * Math.abs(swing)]);
  });
  if (load) {
    targets[0] = local(37, 458 + dy);
    targets[1] = local(175, 439 + dy);
  } else if (harvest) {
    targets[0] = local(76 + 142 * strike, 479 + 397 * strike);
    targets[1] = local(155 + 62 * strike, 413 + 344 * strike);
  } else if (job === P.build) {
    targets[0] = local(92 + 28 * cos(t), 366 + 74 * sin(t));
    targets[1] = local(185, 352 + 58 * sin(t));
    tool = torch;
    grip = [148, 414];
    tip = [677, 340];
    toolScale = 0.42;
    angle = 0.12 * sin(t);
  } else if (effort) {
    targets[0] = local(55 + 59 * strike, 316 + (job === P.mine ? 226 : 125) * strike);
    targets[1] = local(139 + 105 * strike, 217 + (job === P.mine ? 338 : 216) * strike);
    tool = pick;
    grip = [945, 354];
    tip = [1440, 356];
    toolScale = 0.704;
    angle = -1.34 + strike * (job === P.mine ? 2.36 : 1.71);
  } else if (row === 3) {
    tool = saber;
    grip = [892, 108];
    tip = [1510, 74];
    toolScale = 0.565;
    angle =
      attack < 0
        ? -0.96 + swing * 0.12 + idle * 0.055
        : [-1.32, -1.76, -2.06, -0.55, 0.17, 0.39, -0.14, -0.66][attack];
    targets[0] =
      attack < 0
        ? local(38 + 22 * swing, 431 + dy)
        : local(
            [30, 26, 31, 157, 141, 125, 73, 45][attack],
            [385, 351, 317, 356, 417, 444, 434, 420][attack],
          );
    targets[1] = local(162 - 75 * swing, 403 + dy);
  } else if (row === 2 || attack >= 0) {
    tool = caster;
    grip = [269, 175];
    tip = [744, 97];
    toolScale = row === 2 ? 0.59 : 0.51;
    angle =
      attack < 0
        ? 0.38 + 0.052 * swing - idle * 0.022
        : [0.23, 0.08, 0.015, -0.043, -0.02, 0.036, 0.155, 0.268][attack];
    const lift = attack < 0 ? 0 : [0.44, 0.82, 1, 1, 0.94, 0.75, 0.43, 0.18][attack];
    targets[0] = local(12 + 20 * lift + dx, 402 - 117 * lift + dy);
    targets[1] = add(targets[0], turn([153, -18], angle));
  }

  const arms = r.arms.map((arm, i) => solve(arm, bodyPoint(arm.a), targets[i], 1));
  const hand = add(arms[0].end, turn([0, 39], arms[0].second));
  g.save();
  g.translate(128, 235);
  g.scale(0.211, 0.211);
  g.translate(-cx, -977);
  limb(g, r.legs[1], ...legs[1]);
  limb(g, r.legs[0], ...legs[0]);
  limb(g, r.arms[1], arms[1]);
  paint(g, r.body, pivot, bodyPoint(pivot), lean);
  if (load) {
    const cargo = Math.floor((f - P.food) / 8);
    paint(
      g,
      loads[cargo],
      [375 + (cargo > 1 ? 760 : 0), cargo % 2 ? 674 : 962],
      local(140, 491 + dy),
      0.02 * swing,
      0.62,
    );
  }
  if (tool) {
    paint(g, tool, grip, hand, angle, toolScale);
    if (job === P.chop) {
      g.save();
      g.translate(...hand);
      g.rotate(angle);
      const edge = g.createLinearGradient(323, -12, 396, 109);
      edge.addColorStop(0, '#936837');
      edge.addColorStop(0.4, '#195054');
      edge.addColorStop(0.8, '#297381');
      edge.addColorStop(0.85, '#fef0ba');
      edge.addColorStop(1, '#bd965e');
      g.fillStyle = edge;
      g.beginPath();
      g.moveTo(301, -12);
      g.lineTo(364, -28);
      g.quadraticCurveTo(410, 28, 389, 100);
      g.lineTo(301, 128);
      g.quadraticCurveTo(338, 66, 301, -12);
      g.fill();
      g.restore();
    }
    const end = add(
      hand,
      turn(
        sub(tip, grip).map((v) => v * toolScale),
        angle,
      ),
    );
    if (tool === torch || (tool === caster && (attack === 2 || attack === 3))) {
      halo(g, end, tool === torch ? 100 + 35 * cos(3 * t) : attack === 3 ? 142 : 54, '#37dcff');
      if (tool === torch) {
        for (let n = 0; n < 10; n++) {
          const a = (step / 4 + n * 0.37) % 1;
          const point = add(end, [a * cos(n * 5) * 95, a * (150 * a - 59 + sin(n * 2) * 60)]);
          line(g, point, add(point, [3, 10]), 6, n % 2 ? '#ffd169' : '#e4ffff');
        }
      }
    }
    if (tool === saber && (attack === 3 || attack === 4)) {
      const radius = length(sub(hand, end));
      for (let k = 0; k < 7; k++) {
        g.beginPath();
        g.arc(...hand, radius - k * 23, angle - 1.02, angle);
        g.strokeStyle = 'rgba(70,231,255,' + (0.7 - k * 0.083) + ')';
        g.lineWidth = 14 - k;
        g.stroke();
      }
    }
    if (effort && step === 4) {
      const contact = add(hand, turn([363, 116], angle));
      for (let n = 0; n < 7; n++) {
        const a = turn([39 + 9 * n, 0], n * 2.38);
        line(
          g,
          add(contact, a),
          add(
            contact,
            a.map((x) => x * 1.19),
          ),
          8,
          job === P.mine ? '#c9e9fc' : '#edb478',
        );
      }
    }
  }
  if (harvest && step >= 4) {
    // Carry the picked crop with the hand on the return stroke.
    const v = job === P.farm ? '#efb852' : '#ba3721';
    for (let i = -1; i <= 1; i++) {
      const fruit = add(hand, [30 + i * 17, -24 + Math.abs(i) * 5]);
      line(g, add(hand, [12, 6]), fruit, 8, '#778337');
      line(g, fruit, add(fruit, [i * 7, job === P.farm ? -44 : -7]), 17, v);
      line(g, fruit, add(fruit, [i * 3, job === P.farm ? -33 : -4]), 5, '#ffdf8a');
    }
  }
  limb(g, r.arms[0], arms[0]);
  g.restore();
}

const skiff = cut(vehicles, [
  [0, 210],
  [280, 210],
  [349, 190],
  [390, 143],
  [454, 131],
  [466, 0],
  [1254, 0],
  [1254, 565],
  [0, 565],
]);
const scarf = cut(vehicles, [
  [0, 60],
  [473, 60],
  [473, 122],
  [387, 151],
  [337, 189],
  [0, 203],
]);
const pilot = cut(vehicles, [
  [448, 18],
  [648, 18],
  [653, 197],
  [584, 191],
  [532, 174],
  [487, 104],
]);
const rover = cut(vehicles, [
  [0, 571],
  [306, 571],
  [306, 804],
  [401, 808],
  [393, 843],
  [485, 811],
  [703, 811],
  [716, 841],
  [845, 846],
  [1254, 856],
  [1254, 1254],
  [0, 1254],
]);
const crown = cut(vehicles, [
  [297, 580],
  [1203, 580],
  [1203, 842],
  [738, 840],
  [707, 821],
  [486, 819],
  [406, 864],
  [388, 852],
  [404, 815],
  [297, 808],
]);

function vehicle(g, row, f) {
  const move = f > 0 && f < P.prepare;
  const phase = move ? ((f - 1) * TAU) / 12 : 0;
  const idle = f >= P.breathe ? (f - 20) / 3 : 0;
  const shot = f >= P.prepare && f < P.breathe ? f - P.prepare : -1;
  g.save();
  if (row === 4) {
    const pitch =
      shot < 0
        ? 0.024 * sin(phase) - idle * 0.012
        : [-0.018, -0.045, -0.072, 0.069, 0.079, 0.052, 0.014, 0][shot];
    const lift = shot < 0 ? 5 * cos(phase) + idle * 5 : [4, 6, 11, 1, -4, -3, 1, 3][shot];
    const boost = shot < 0 ? 0 : [-2, -5, -8, 8, 9, 5, 2, 0][shot];
    g.translate(131 + boost, 158 - lift);
    g.rotate(pitch);
    g.scale(0.167, 0.167);
    g.translate(-627, -285);
    for (const [x, y] of [
      [48, 361],
      [98, 469],
    ]) {
      const d = move ? 85 + 13 * sin(phase * 3) : shot >= 0 ? 71 : 44;
      line(g, [x, y], [x - d, y - 7], 32, '#189ab6');
      line(g, [x, y], [x - d * 0.82, y - 6], 13, '#cfffff');
      halo(g, [x - 8, y], 92, '#0fe6ff');
    }
    const flutter = move ? 0.1 * sin(phase * 2) : shot >= 0 ? pitch * 1.3 : 0.082 * idle;
    paint(g, scarf, [438, 125], [438, 125], flutter);
    paint(g, skiff, [0, 0], [0, 0]);
    // The helmet counters the dive as the pilot looks ahead.
    paint(g, pilot, [520, 144], [520, 144], -pitch * 0.7);
    for (const p of [
      [273, 496],
      [218, 372],
      [591, 445],
    ])
      halo(g, p, 67, '#24e6f8', 0.74 + 0.24 * cos(phase * 2 + idle * 3));
    if (shot === 3 || shot === 4) halo(g, [1203, 462], 122, '#68edff');
  } else {
    g.translate(128, 235);
    g.scale(0.18, 0.18);
    g.translate(-628, -1240);
    paint(g, rover, [0, 0], [0, 0]);
    for (const [x, y] of [
      [123, 1097],
      [413, 1107],
      [699, 1112],
    ]) {
      g.save();
      g.translate(x, y);
      g.scale(0.84, 1);
      g.beginPath();
      g.arc(0, 0, 78, 0, TAU);
      g.clip();
      g.rotate(phase);
      g.scale(1 / 0.84, 1);
      g.drawImage(vehicles, -x, -y);
      g.restore();
    }
    const slide = shot < 0 ? 0 : [0, 0, 0, -70, -45, -19, -7, -1][shot];
    const pitch =
      shot < 0 ? 0.009 * cos(phase * 2) : [-0.021, -0.046, -0.067, -0.079, -0.051, -0.021, -0.012, 0][shot];
    const origin = [586 + slide, 814 + 6 * sin(phase)];
    paint(g, crown, [586, 814], origin, pitch);
    halo(g, [221, 657], 54, '#ff4d22', 0.28 + 0.7 * idle);
    halo(
      g,
      add(origin, turn([519, -83], pitch)),
      shot === 3 ? 218 : shot === 2 ? 140 : 82,
      '#ba58ff',
      shot >= 1 ? 1 : 0.55,
    );
  }
  g.restore();
}

// Supersample the joint boundaries before packing. Row indexing is shared
// with the game, including the two extension banks for worker actions.
const atlas = createCanvas(STARWARS_CELL * STARWARS_COLUMNS, STARWARS_CELL * STARWARS_ROWS);
const out = atlas.getContext('2d');
const tile = createCanvas(512, 512),
  pen = tile.getContext('2d');
pen.scale(2, 2);
out.imageSmoothingQuality = 'high';
for (let row = 0; row < 6; row++) {
  for (let f = 0; f < (row < 2 ? 96 : 24); f++) {
    pen.clearRect(0, 0, 256, 256);
    if (row < 4) person(pen, row, f);
    else vehicle(pen, row, f);
    const pixels = pen.getImageData(0, 0, 512, 512).data;
    for (let k = 0; k < 512; k++) {
      for (const i of [k, 511 * 512 + k, 512 * k, 512 * k + 511]) {
        if (pixels[i * 4 + 3] > 100) throw Error('Clipped artwork in row ' + row + ', pose ' + f);
      }
    }
    const cell = frontierCell(row, f);
    out.drawImage(tile, cell.column * STARWARS_CELL, cell.row * STARWARS_CELL, STARWARS_CELL, STARWARS_CELL);
  }
}
await sharp(atlas.toBuffer('image/png'))
  .webp({ lossless: true, effort: 4 })
  .toFile(path('../assets/units/starwars-performers.webp'));
