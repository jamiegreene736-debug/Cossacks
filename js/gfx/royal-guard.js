// Painted miniatures in local rig coordinates, facing east, y=0 at the soles.
// Each animation frame is baked once per regiment, shared across armies.
const TAU = 2 * Math.PI;
const { sin, cos } = Math;
const ink = '#1f1721',
  gold = '#ffc85a',
  ivory = '#fff1c9',
  navy = '#152643';
const specs = {
  foot_guard: { w: 58, h: 54, scale: 0.42, stride: 29 },
  royal_lancer: { w: 104, h: 84, scale: 0.41, stride: 54 },
  lion_bombard: { w: 92, h: 54, scale: 0.41, stride: 10.73 },
};

export function royalFrame(u, time) {
  const spec = specs[u.unitType];
  const melee = time - (u.guardMeleeAt ?? -Infinity);
  const volley = time - (u.performanceImpactAt ?? -Infinity);
  if (melee >= 0 && melee < 0.48 && melee <= volley) return 42 + Math.floor(melee * 25);
  if (!u.torchT && volley >= 0 && volley < 0.6) return 30 + Math.floor(volley * 20);
  if (u.moving) {
    const stride = (u.gaitDistance || 0) / spec.stride + (u.walkPhaseOffset || 0) / 6;
    const charging =
      u.unitType === 'royal_lancer' && u.target?.alive && Math.hypot(u.target.x - u.x, u.target.y - u.y) < 75;
    return (charging ? 54 : 8) + Math.floor((stride % 1) * 16);
  }
  if (u.target?.alive && u.range && u.reload < 0.48 && !u.torchT) {
    const dist = Math.hypot(u.x - u.target.x, u.y - u.target.y);
    if (dist <= u.range && dist >= (u.minRange || 0))
      return 24 + Math.min(5, Math.floor((0.48 - u.reload) * 12.5));
  }
  return Math.floor(time * 4 + u.id * 0.73) % 8;
}

function tools(g) {
  function gradient(x, y, dx, dy, ...colors) {
    const grad = g.createLinearGradient(x, y, x + dx, y + dy);
    colors.forEach((v, i) => grad.addColorStop(i / (colors.length - 1), v));
    return grad;
  }
  const brass = (y, h) =>
    gradient(0, y, 0, h, '#85501e', '#ffe490', '#fff4ba', '#d48a2f', '#673115', '#bd7928');
  const red = gradient(-12, 0, 25, 0, '#58172b', '#ad1830', '#ff493d', '#b21423', '#520f24');
  const steel = gradient(-10, 0, 21, 0, '#192340', '#879db2', '#fffae4', '#56708b', '#192037');
  function paint(path, fill, stroke = ink, w = 1) {
    if (fill) {
      g.fillStyle = fill;
      g.fill(path);
    }
    if (stroke) {
      g.strokeStyle = stroke;
      g.lineWidth = w;
      g.stroke(path);
    }
  }
  const p = (d, ...args) => paint(new Path2D(d), ...args);
  const l = (d, color, w = 1) => p(d, null, color, w);
  function e(x, y, rx, ry, ...args) {
    const path = new Path2D();
    path.ellipse(x, y, rx, ry, 0, 0, TAU);
    paint(path, ...args);
  }
  function at(x, y, r, fn, scale = 1) {
    g.save();
    g.translate(x, y);
    g.rotate(r);
    g.scale(scale, scale);
    fn();
    g.restore();
  }
  function bar(x, y, x1, y1, width, color, glint) {
    const d = 'M' + x + ' ' + y + 'L' + x1 + ' ' + y1;
    l(d, ink, width + 1.6);
    l(d, color, width);
    if (glint) l('M' + (x - 1) + ' ' + (y - 1) + 'L' + (x1 - 1) + ' ' + (y1 - 1), glint, width * 0.22);
  }
  function crown(x, y, s) {
    at(
      x,
      y,
      0,
      () => {
        p('M-6 -4L-3 -1L0 -6L3 -1L6 -4L4 2H-4Z', gold, '#67341c', 0.6);
        l('M-4 3H4', ivory, 1.3);
        e(0, 0, 1, 1, '#ba1627', null);
      },
      s,
    );
  }
  return { g, gradient, brass, red, steel, p, l, e, at, bar, crown };
}

function head(t, role, wave) {
  const { p, l, e, at, brass, gradient, steel, crown } = t;
  p(
    'M-6 -9Q-3 -14 5 -10L7 -6L9 -3L7 -2L6 3L2 4L0 7L-6 5Z',
    gradient(-5, 0, 13, 0, '#8c4233', '#ec9b63', '#ffdab0'),
  );
  p('M-7 -8Q-12 -3 -9 3L-4 5L-2 -1L0 -6L3 -8Z', '#462734');
  l('M1 -6L6 -5M4 -4h1M4 0l3 0', ink, 1.1);
  p('M0 -2Q3 -1 5 -2L8 0L4 0L0 1Z', '#492128', null);
  e(-2, -3, 1.6, 2.1, '#e89763', '#863923', 0.7);
  if (role === 'foot') {
    p(
      'M-9 -6Q-16 -26 -4 -28Q10 -31 10 -15L8 -7L0 -9Z',
      gradient(-12, -22, 21, 8, '#101522', '#424253', '#171b29', '#070b16'),
    );
    for (let i = 0; i < 19; i++) {
      const x = -10 + (i % 9) * 2,
        y = -14 - 4 * Math.floor(i / 9) - 3 * cos(i * 0.9);
      l('M' + x + ' ' + y + 'l-1 -4', i % 3 ? '#666274' : '#131625', 0.7);
    }
    p('M2 -18L9 -19L8 -8L2 -9Z', brass(-19, 11), ink, 0.7);
    crown(5, -13, 0.51);
    l('M-10 -12Q-4 -3 6 -8', gold, 1.4);
    at(-9, -12, wave * 0.12, () => p('M0 0Q-9 -7 -6 -14Q-2 -18 1 -11L1 -2Z', '#ff513b'));
  } else if (role === 'horse') {
    at(-4, -15, wave * 0.13, () => {
      p(
        'M8 3Q-1 -19 -21 -1Q-29 6 -33 2Q-24 12 -14 5Q-18 10 -24 11Q-11 14 -6 3Z',
        gradient(0, -10, 0, 21, '#ffd379', '#e03024', '#77132c'),
      );
      l('M2 -4Q-6 -10 -17 -2M-1 -2Q-7 -7 -20 3', '#ff9171', 1);
    });
    p('M-10 -4Q-10 -18 1 -18Q10 -18 9 -8L13 -6L2 -6L-5 -1Z', steel);
    l('M-9 -6L10 -8M-5 -16Q1 -21 5 -16', gold, 1.8);
    p('M-7 -6L-1 -7L-3 2L-7 1Z', brass(-7, 9));
  } else {
    p('M-13 -14L-8 -13L-5 -18L5 -17L9 -12L15 -14L10 -6L-9 -6Z', navy);
    l('M-12 -13L-3 -9L14 -14', gold, 1.8);
    e(-5, -10, 2.6, 2.7, '#c51e2c');
    e(-5, -10, 1, 1, ivory, null);
  }
}

// Two-link legs reach a planted foot, then fold through the passing pose.
function boot(t, x, y, footX, footY, far) {
  const { bar, p, at, l } = t;
  const dx = footX - x,
    dy = footY - y;
  const bend = Math.sqrt(Math.max(0, 21 ** 2 - (dx * dx + dy * dy) / 4)) / Math.hypot(dx, dy);
  const kx = x + dx * 0.5 + dy * bend,
    ky = y + dy * 0.5 - dx * bend;
  bar(x, y, kx, ky, 9, far ? '#958471' : '#e6d9b0', far ? null : ivory);
  bar(kx, ky, footX, footY, 7, far ? '#111728' : '#222638', '#626278');
  at(kx, ky, 0, () => l('M-4 -1L4 -1', gold, 1.4));
  at(footX, footY, 0, () => {
    p('M-4 -5L2 -5L5 -1L10 1L10 4L-4 4Z', '#191929');
    l('M1 -2L7 1', '#8f8490', 1);
  });
}

function coat(t, role, wave) {
  const { p, l, e, red, at, brass, gradient, steel, crown } = t;
  const blue = role === 'crew';
  p('M-9 -14L-16 10L-4 7L2 -1L8 6L10 1L8 -15Z', blue ? navy : red);
  l('M-14 8L-6 5L1 -4', gold, 1.3);
  p(
    'M-9 0Q-8 -10 -13 -24Q-13 -31 -3 -32L6 -32Q13 -30 10 -18L8 0Z',
    blue ? gradient(-10, 0, 20, 0, '#112340', '#4165a1', '#112542') : red,
  );
  if (role === 'horse') p('M-9 -29L3 -26L10 -29Q14 -14 7 -6L-6 -6Z', steel);
  else {
    p('M1 -29L7 -30L7 -7H0Z', blue ? '#af192b' : navy, gold, 0.8);
    for (let j = 0; j < 5; j++) l('M1 ' + (-25 + j * 4) + 'h5', gold, 1.1);
    l('M-9 -27L8 -5M8 -28L-8 -3', '#693227', 5);
    l('M-9 -27L8 -5M8 -28L-8 -3', ivory, 3.6);
  }
  l('M-8 -3H8', ink, 5);
  l('M-8 -4H8', '#a07447', 1);
  p('M2 -6H8V-1H2Z', brass(-6, 5));
  at(0, -37, 0.05 * wave, () => head(t, role, wave));
  p('M-7 -34L6 -33L7 -28L-7 -29Z', blue ? '#be2031' : navy, gold, 0.85);
  p('M-14 -25Q-12 -33 -4 -28L-5 -24Z', brass(-30, 6));
  for (let i = 0; i < 5; i++) l('M' + (-14 + i * 2) + ' -25l-.7 3', gold, 0.95);
  if (role === 'horse') crown(3, -17, 0.86);
}

function arm(t, ex, ey, hx, hy, blue = false) {
  const { bar, e } = t;
  bar(-9, -24, ex, ey, 7.5, blue ? '#224173' : '#c5192c', blue ? '#6781ad' : '#ff6540');
  bar(ex, ey, hx, hy, 6.5, blue ? '#1a3359' : '#d21f32', blue ? '#8eabc9' : '#fc7255');
  bar(
    hx + (ex - hx) * 0.22,
    hy + (ey - hy) * 0.22,
    hx + (ex - hx) * 0.31,
    hy + (ey - hy) * 0.31,
    7,
    blue ? '#bb1733' : navy,
    gold,
  );
  e(hx, hy, 3.7, 3.3, '#ecd3a2');
}

function soldier(t, phase, moving, wave, aim, kick, thrust, crew = false) {
  const { at, p, l, bar, e, brass, steel } = t;
  const lift = moving ? 2.3 * Math.abs(sin(phase)) : 0;
  const hip = -45 - lift;
  for (const sign of [-1, 1]) {
    const x = moving ? sign * 16 * cos(phase) : sign * (crew ? 8 : 7);
    const y = moving ? Math.max(0, sign * sin(phase)) * 8 : 0;
    boot(t, sign * 3, hip, x, -4 - y, sign === -1);
  }
  at(0, hip, thrust * 0.24 - kick * 0.11 + wave * 0.018, () => {
    if (!crew) {
      p('M-18 -25L-9 -27L-9 -6L-19 -8Z', '#64341f');
      bar(-18, -26, -11, -26, 6, '#acb2a5', ivory);
      l('M-16 -23V-9', '#d1944c', 1.8);
    }
    coat(t, crew ? 'crew' : 'foot', wave);
    if (crew) {
      arm(t, -6, -12, 9 + 8 * wave, -12 - 6 * wave, true);
      return;
    }
    const angle = -1.04 * (1 - aim) + kick * 0.04;
    const gripX = 3 + thrust * 8 - kick * 3,
      gripY = -14 - 8 * aim;
    const handX = gripX + 14 * cos(angle),
      handY = gripY + 14 * sin(angle);
    bar(7, -24, 13, -13, 6, '#a2182b');
    bar(13, -13, handX, handY, 5, '#bc1b26');
    at(gripX, gripY, angle, () => {
      p('M-12 -2L24 -2L24 1H1L-10 5Z', '#894627');
      l('M-6 -2H36', ink, 3.7);
      l('M-6 -2.6H36', '#cbd1cc', 1.4);
      for (const x of [6, 21, 33]) l('M' + x + ' -3v4', gold, 1.7);
      p('M35 -2L37 -5L50 -5L38 -3Z', steel, ink, 0.65);
      e(0, 0, 3, 2, brass(-2, 5));
      e(14, 0, 3.1, 3, '#eed6a8');
    });
    arm(t, -11, -10 - 5 * aim, gripX, gripY);
  });
}

function lancer(t, phase, moving, wave, thrust) {
  const { bar, at, p, l, e, brass, gradient, steel, crown } = t;
  const bounce = moving ? 4 * sin(phase - 0.5) : 0.7 * wave;
  const y = -59 + bounce;
  function leg(front, far) {
    // Leading and trailing limbs land in sequence. The hock folds back
    // while the front knee breaks forward through recovery.
    const a = phase + (front ? 0 : 3.45) + (far ? 0.85 : 0);
    const reach = moving ? 23 * cos(a) : far ? 8 : -4;
    const lift = moving ? Math.max(0, sin(a)) : front && !far ? thrust * 0.65 : 0;
    const root = front ? 25 : -32;
    const fx = root + reach + (front ? 6 : -5) + lift * 7,
      fy = -6 - lift * 18 - (far ? 3 : 0);
    const kx = root + reach * 0.46 + (front ? 1 : -1) * (6 + lift * 16),
      ky = y + 29 + lift * 2;
    const ankle = fx - (front ? 2 : 4);
    const base = far ? '#616474' : '#c6c9c5',
      rim = far ? '#959eab' : '#fff9eb';
    bar(root, y + 1, kx, ky, front ? 10 : 13, base, rim);
    bar(kx, ky, ankle, fy - 6, 6, base, rim);
    bar(ankle, fy - 6, fx, fy, 5, '#565563', rim);
    e(kx, ky, 4.3, 4.6, base, null);
    at(fx, fy, 0, () => {
      p('M-3 -2H3L7 5L-5 5Z', '#282133');
      l('M-4 0H3', gold, 1.4);
    });
  }
  leg(false, true);
  leg(true, true);
  at(-44, y - 8, 0.14 * wave, () => {
    p(
      'M3 0C-27 -10 -19 28 -45 25Q-38 29 -31 27L-41 34Q-21 35 -12 17Q-14 25 -19 28Q-6 26 4 4Z',
      gradient(-34, 0, 19, 28, '#2a202e', '#50516b', '#0c162b'),
    );
    l('M-2 1C-19 0 -21 28 -37 27M-6 8Q-12 20 -22 26', '#9a93a0', 1.2);
  });
  leg(false, false);
  leg(true, false);
  at(0, y, 0, () => {
    const hide = gradient(-4, -24, 4, 45, '#7f8094', '#eff4e9', '#cecfce', '#939aa9', '#50516a');
    p('M-48 3Q-51 -22 -27 -19Q2 -14 23 -22Q41 -25 43 -3Q40 18 24 17Q3 13 -18 17Q-42 23 -48 3Z', hide);
    p('M-46 3Q-42 -20 -27 -15Q-40 -9 -36 6L-31 15Q-43 12 -46 3Z', '#fff8e4', null);
    l('M-41 10Q-35 17 -22 13M-27 13Q-34 7 -25 -4M17 11Q32 17 37 3', '#65687d', 1.6);
    for (let i = 0; i < 19; i++)
      e(-44 + ((i * 7) % 19), -8 + ((i * 9) % 18) + (i % 3), 1.2, 1.6, '#7a7b914f', null);
    at(25, -9, 0.05 * wave + 0.11 * thrust, () => {
      p(
        'M-11 -1Q0 -15 11 -35L8 -46L16 -41L24 -45L23 -36Q31 -34 35 -25L49 -13Q50 -6 41 -4L24 -10Q15 -17 16 -4Q18 14 5 22L-6 18Z',
        hide,
      );
      p('M13 -36Q-3 -40 -12 -18L-21 -7L-10 -10L-13 -3L-5 -7L-6 -1Q4 -9 15 -31Z', '#1d2236');
      for (let i = 0; i < 5; i++) l('M' + (10 - i * 2) + ' ' + (-34 + i * 4) + 'q-7 1 -11 10', '#73788b', 1);
      p('M37 -21Q35 -12 30 -8L43 -4Q51 -5 49 -13Z', '#62636d', ink, 0.6);
      e(44, -11, 2, 1.5, ink, null);
      p('M15 -35L25 -36L40 -18L34 -16L28 -24L16 -26Z', brass(-37, 19));
      e(24, -25, 3, 2, ink);
      e(25, -26, 0.95, 0.85, ivory, null);
      l('M13 -35L21 -13L41 -8M38 -19L34 -8', '#421829', 3.5);
      l('M13 -35L21 -13L41 -8M38 -19L34 -8', gold, 1);
      e(33, -9, 3.4, 3.4, null, gold, 1.6);
      l('M32 -7Q7 0 -18 -22M33 -6Q4 10 -16 -20', '#532b23', 1.5);
    });
    l('M14 -19Q14 0 37 9', navy, 6);
    l('M14 -19Q14 0 37 9', gold, 1.4);
    e(26, 3, 4.6, 5.2, brass(-2, 10));
    p('M-31 -20L9 -22L11 2L-10 12L-34 2Z', navy, gold, 2);
    p('M-29 -17H7L6 -1L-10 8L-30 0Z', '#b8162c', gold, 1);
    crown(-20, -6, 1.2);
    bar(-24, -21, 10, -23, 7, '#462428', '#b68556');
    at(-6, -22, 0.13 * thrust + (moving ? 0.06 * cos(phase) : 0), () => {
      at(-3, -20, wave * 0.12, () => {
        p('M1 -7Q-17 3 -46 -9L-35 0L-53 1Q-24 13 3 4Z', '#911d35');
        l('M-42 2Q-13 9 1 1', gold, 1.7);
      });
      coat(t, 'horse', wave);
      bar(-6, 0, 10, 8, 9, '#f2e1b8', ivory);
      bar(10, 8, 6, 26, 7, '#1e1b2b', '#6f7681');
      bar(6, 26, 14, 26, 5, ink, '#b7ac8c');
      l('M1 17L2 29H15L14 23', gold, 1.3);
      const lowered = thrust || (moving ? 0.24 + 0.04 * wave : 0);
      const handX = 11 + 5 * thrust;
      at(handX, -19, -1.01 + 1.18 * lowered + 0.025 * wave, () => {
        bar(-22, 0, 82, 0, 2.2, '#8d4222', ivory);
        p('M78 -3L99 0L78 3L72 0Z', steel);
        l('M78 0H97', ivory, 0.8);
        at(68, 1, 0.6 * (1 - lowered), () => {
          const f = wave * 4;
          p(`M0 0Q-13 6 -34 ${f + 2}L-24 10L-39 ${16 + f}Q-15 19 0 13Z`, '#d31732', '#f7ac4f', 1);
          l(`M0 8Q-14 12 -28 ${f + 8}`, ivory, 3.4);
        });
        for (const x of [-19, 64, 70]) l('M' + x + ' -2v4', gold, 2);
      });
      arm(t, -8, -10, handX, -19);
    });
  });
}

function wheel(t, x, y, angle, far) {
  const { at, e, bar, brass, l } = t;
  at(x, y, angle, () => {
    for (let i = 0; i < 6; i++)
      at(0, 0, (i * Math.PI) / 6, () => bar(0, -22, 0, 22, 3, far ? '#422c23' : '#875022', '#efbd77'));
    e(0, 0, 21, 21, null, ink, 8);
    e(0, 0, 21, 21, null, far ? '#55352d' : '#a8652e', 4);
    e(0, 0, 24, 24, null, '#65738b', 1.2);
    for (let i = 0; i < 12; i++) e(21 * sin((i * TAU) / 12), 21 * cos((i * TAU) / 12), 1, 1, gold, null);
    e(0, 0, 7, 7, brass(-7, 14));
    e(0, 0, 3, 3, '#26283b');
    l('M-2 -1L1 -2', ivory, 1.1);
  });
}

function bombard(t, phase, moving, wave, aim, kick) {
  const { at, p, l, e, gradient, brass, crown, bar } = t;
  // One turn per wheel circumference, sampled modulo the six paired spokes.
  const rotation = moving ? phase / 6 : 0;
  at(14, -6, 0, () => soldier(t, phase + Math.PI, moving, wave, 0, kick, 0, true), 0.82);
  wheel(t, 28, -30, rotation, true);
  p('M-72 -11L6 -39L42 -39L44 -24L-68 -3Z', gradient(0, -35, 0, 31, '#446c88', '#142344', '#081932'), ink, 2);
  l('M-71 -10L9 -35H39', gold, 2);
  at(12 - 9 * kick, -43, -0.27 - 0.07 * aim - 0.12 * kick, () => {
    p('M-36 -14L-25 -19L38 -13L54 -15L57 12L34 10L-29 15L-39 8Z', brass(-18, 34), ink, 2);
    for (const x of [-29, -18, 26, 32, 50]) {
      const h = x < 0 ? 18 : 14;
      e(x, -1, 4.3, h, brass(-h, h * 2), '#6b341c', 1.3);
    }
    p('M-14 -10H21L18 5Q4 14 -12 5Z', navy, gold, 1.4);
    crown(3, -2, 1.75);
    e(57, -1, 6.8, 15, brass(-16, 30));
    e(59, -1, 4, 11, ink);
    l('M58 -11Q64 -5 61 5', '#9a5e39', 1.2);
    e(-38, 1, 5, 6, brass(-5, 10));
  });
  p('M-38 -20L-26 -40L32 -43L44 -25L6 -22Z', navy, gold, 1.6);
  for (let i = 0; i < 6; i++) e(-24 + i * 11, -34, 1.7, 1.7, gold, null);
  wheel(t, 8, -25, rotation, false);
  crown(8, -25, 0.83);
  at(-51, 0, 0, () => soldier(t, phase, moving, wave, 0, kick, 0, true), 0.86);
  bar(-48, -45, -33 - 4 * kick, -53 - 6 * wave, 2.6, '#904824', gold);
}

export function paintRoyalPose(g, type, frame) {
  const moving = (frame >= 8 && frame < 24) || frame >= 54;
  const phase = moving ? ((frame - (frame >= 54 ? 54 : 8)) * TAU) / 16 : (frame * TAU) / 8;
  const wave = sin(phase);
  const strike = frame >= 42 ? (frame - 42) / 12 : 0;
  const shot = frame >= 30 && frame < 42 ? (frame - 30) / 12 : 0;
  const aim =
    frame < 24
      ? 0
      : frame < 30
        ? (frame - 23) / 6
        : frame < 42
          ? Math.min(1, 1.5 * (1 - shot))
          : Math.min(1, 2 * (1 - strike));
  const kick = frame >= 30 && frame < 42 ? Math.exp(-5 * shot) * cos(shot * 5) : 0;
  const thrust = frame >= 54 ? 0.78 : frame >= 42 ? Math.min(1, (1 - strike) * 1.6) : 0;
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.scale(specs[type].scale, specs[type].scale);
  const t = tools(g);
  if (type === 'royal_lancer') lancer(t, phase, moving, wave, thrust);
  else if (type === 'lion_bombard') bombard(t, phase, moving, wave, aim, kick);
  else soldier(t, phase, moving, wave, aim, kick, thrust);
  g.restore();
}

// Cache the east-facing pose at four times world resolution. Bake a
// reflection only when that pose enters the camera facing west.
const sprites = {};
export function royalSprite(type) {
  if (sprites[type]) return sprites[type];
  const { w, h } = specs[type],
    ax = w / 2,
    ay = h - 3;
  const poses = [],
    reverse = [];
  return (sprites[type] = {
    w,
    h,
    ax,
    ay,
    royal: true,
    getPose(frame, mirrored = false) {
      if (!poses[frame]) {
        const c = document.createElement('canvas');
        c.width = w * 4;
        c.height = h * 4;
        const g = c.getContext('2d');
        g.setTransform(4, 0, 0, 4, ax * 4, ay * 4);
        paintRoyalPose(g, type, frame);
        poses[frame] = c;
      }
      if (!mirrored) return poses[frame];
      if (!reverse[frame]) {
        const c = document.createElement('canvas');
        c.width = w * 4;
        c.height = h * 4;
        const g = c.getContext('2d');
        g.setTransform(-1, 0, 0, 1, c.width, 0);
        g.drawImage(poses[frame], 0, 0);
        reverse[frame] = c;
      }
      return reverse[frame];
    },
  });
}

export function royalPortrait(type) {
  const c = document.createElement('canvas');
  c.width = c.height = 96;
  const g = c.getContext('2d');
  const [scale, x, y] =
    type === 'royal_lancer' ? [1.85, 39, 119] : type === 'lion_bombard' ? [1.7, 45, 101] : [3.7, 43, 171];
  g.setTransform(scale, 0, 0, scale, x, y);
  const sp = royalSprite(type);
  g.drawImage(sp.getPose(0), -sp.ax, -sp.ay, sp.w, sp.h);
  return c;
}
