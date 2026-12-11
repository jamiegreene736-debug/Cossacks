// The street entrance is centred at x = -8. Roofs, ironwork and signage all
// use the station's rail-space projection so the platform stays on its tracks.
import { getProductionArt } from './art-assets.js';

import { drawClockHands } from './hogwarts-village.js';

export function drawStationHall(ctx, angle, project, worldTime = 0) {
  const art = getProductionArt('hogsmeadeMasonry');
  const platform = getProductionArt('hogsmeadePlatform');
  const cos = Math.cos(angle),
    sin = Math.sin(angle);
  const towardX = sin >= 0 ? 1 : -1,
    towardY = cos >= 0 ? 1 : -1;
  const ridgeY = -30;

  function face(points, color) {
    ctx.beginPath();
    ctx.moveTo(...project(...points[0]));
    for (const p of points.slice(1)) ctx.lineTo(...project(...p));
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  function stroke(a, b, color, width) {
    ctx.beginPath();
    ctx.moveTo(...project(...a));
    ctx.lineTo(...project(...b));
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  // Map a rectangle to a projected wall or roof plane. Use normalized UVs
  // here so the identical stone courses can also wrap the short gable ends.
  function panel(tl, tr, bl, crop, fallback, shade = 0) {
    const [x, y] = project(...tl);
    const [right, top] = project(...tr);
    const [left, bottom] = project(...bl);
    const a = right - x,
      b = top - y,
      c = left - x,
      d = bottom - y;
    if (Math.abs(a * d - b * c) < 0.01) return;
    ctx.save();
    ctx.transform(a, b, c, d, x, y);
    if (art) ctx.drawImage(art, ...crop, 0, 0, 1, 1);
    else {
      ctx.fillStyle = fallback;
      ctx.fillRect(0, 0, 1, 1);
    }
    if (shade) {
      ctx.fillStyle = 'rgba(22,24,28,' + shade + ')';
      ctx.fillRect(0, 0, 1, 1);
    }
    ctx.restore();
  }

  function roof(x0, x1, depth, eaves, peak) {
    // Paint both pitches: the far slope is visible from above at shallow yaw.
    for (const side of [-towardY, towardY]) {
      const edge = ridgeY + side * depth;
      const bays = Math.ceil((x1 - x0) / 42);
      for (let bay = 0; bay < bays; bay++) {
        const left = x0 + ((x1 - x0) * bay) / bays;
        const right = x0 + ((x1 - x0) * (bay + 1)) / bays;
        panel(
          [left, ridgeY, peak],
          [right, ridgeY, peak],
          [left, edge, eaves],
          [(bay % 3) * 448, 513, 448, 511],
          '#3b4245',
          side < 0 ? 0.18 : 0.03,
        );
      }
      stroke([x0, edge, eaves], [x1, edge, eaves], '#342f2a', 1.6);
    }
    stroke([x0, ridgeY, peak], [x1, ridgeY, peak], '#857562', 1.7);
  }

  function range(x0, x1, depth, eaves, peak, main) {
    const side = ridgeY + towardY * depth;
    const end = towardX > 0 ? x1 : x0;
    const [left, right] = towardY > 0 ? [x0, x1] : [x1, x0];
    panel(
      [left, side, eaves],
      [right, side, eaves],
      [left, side, 0],
      main ? [0, 0, 1536, 511] : [8, 0, 587, 511],
      '#766955',
    );
    if (main) {
      ctx.save();
      ctx.translate(...project((x0 + x1) / 2, side, 48.1));
      ctx.transform(cos * towardY, sin * towardY, 0, 1, 0, 0);
      // Keep the enamel nameboard legible at gameplay zoom.
      ctx.fillStyle = '#403b2f';
      ctx.fillRect(-19, 9, 38, 6.8);
      ctx.fillStyle = '#c4a575';
      ctx.fillRect(-18.8, 8.6, 37.6, 6.3);
      ctx.fillStyle = '#203a30';
      ctx.fillRect(-18.3, 9.1, 36.6, 5.3);
      ctx.fillStyle = '#f6e6be';
      ctx.textAlign = 'center';
      ctx.font = 'bold 4.85px Georgia, serif';
      ctx.fillText('HOGSMEADE', 0, 13.45, 33);
      ctx.restore();
    }
    const endLeft = ridgeY + towardX * depth,
      endRight = ridgeY - towardX * depth;
    panel(
      [end, endLeft, eaves],
      [end, endRight, eaves],
      [end, endLeft, 0],
      [15, 0, 280, 511],
      '#756953',
      0.12,
    );
    face(
      [
        [end, ridgeY - depth, eaves],
        [end, ridgeY, peak],
        [end, ridgeY + depth, eaves],
      ],
      '#635747',
    );
    for (const edge of [ridgeY - depth, ridgeY + depth]) {
      stroke([end, edge, eaves], [end, ridgeY, peak], '#b5a083', 1.65);
      stroke([end, edge, eaves - 0.1], [end, ridgeY, eaves + 7], '#423a32', 1);
    }
    roof(x0 - 1.5, x1 + 1.5, depth + 2, eaves, peak);
  }

  function chimney(x) {
    if (platform) {
      const [px, py] = project(x, ridgeY, 58.5);
      ctx.drawImage(platform, 184, 0, 96, 141, px - 6.8, py - 21, 13.6, 21);
      return;
    }
    const [px, py] = project(x, ridgeY, 58.5);
    ctx.fillStyle = '#726251';
    ctx.fillRect(px - 4.8, py - 14, 9.6, 14);
    ctx.fillStyle = '#a17b5b';
    ctx.fillRect(px - 3.9, py - 19, 2.8, 5);
    ctx.fillRect(px + 1.1, py - 19, 2.8, 5);
  }

  function clockGable() {
    const cx = -8,
      w = 13.5;
    const yy = ridgeY + towardY * 23,
      back = ridgeY;
    const spring = 45,
      peak = 71.5;
    face(
      [
        [cx - w, yy, spring],
        [cx + w, yy, spring],
        [cx, yy, peak],
      ],
      '#ad9777',
    );
    for (const side of [-1, 1]) {
      stroke([cx + side * w, yy, spring], [cx, yy, peak], '#493e32', 2.3);
      stroke([cx + side * (w - 2), yy, spring], [cx, yy, peak - 4], '#d1bc95', 1.1);
    }
    // Separate the clock face from the roof skin on both sides of the hall.
    const [px, py] = project(cx, yy, 54);
    ctx.save();
    ctx.translate(px, py);
    ctx.transform(cos * towardY, sin * towardY, 0, 1, 0, 0);
    ctx.fillStyle = '#493d32';
    ctx.fillRect(-w + 2, 7.8, w * 2 - 4, 1.5);
    for (const [r, tint] of [
      [6.9, '#483b2d'],
      [6.15, '#b6985d'],
      [5.45, '#f0d9a1'],
    ]) {
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fillStyle = tint;
      ctx.fill();
    }
    ctx.fillStyle = '#342b23';
    for (let i = 0; i < 12; i++) {
      ctx.rotate(Math.PI / 6);
      ctx.fillRect(-0.2, -5.05, 0.4, i % 3 === 2 ? 1.5 : 0.8);
    }
    ctx.scale(.39, .39);
    drawClockHands(ctx, worldTime);
    ctx.restore();
    for (const sign of [-towardX, towardX]) {
      const x = cx + sign * (w + 1);
      panel(
        [cx, yy, peak + 1],
        [cx, back, peak + 1],
        [x, yy, spring],
        [0, 513, 850, 511],
        '#41474a',
        sign < 0 ? 0.12 : 0.03,
      );
      stroke([cx, yy, peak + 1], [x, yy, spring], '#b8a588', 1.3);
    }
    stroke([cx, yy, peak + 1], [cx, back, peak + 1], '#8e806e', 1.3);
  }

  // Outside wings step down to the platform and reveal the taller central hall.
  const buildings = [
    { x: -102, paint: () => range(-130, -75, 16, 30, 45, false) },
    {
      x: -8,
      paint: () => {
        range(-77, 61, 21, 43, 64, true);
        // The near chimney can overlap the clock when seen along the track.
        const fixtures = [
          [-63, ridgeY, () => chimney(-63)],
          [48, ridgeY, () => chimney(48)],
          [-8, ridgeY + towardY * 12, clockGable],
        ];
        fixtures.sort((a, b) => (a[0] - b[0]) * sin + (a[1] - b[1]) * cos);
        fixtures.forEach((f) => f[2]());
      },
    },
    { x: 92, paint: () => range(59, 121, 16, 30, 45, false) },
  ];
  buildings.sort((a, b) => (a.x - b.x) * sin);
  buildings.forEach((b) => b.paint());
}
