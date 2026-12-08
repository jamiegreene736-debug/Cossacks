import { drawRailSegment } from './rail-track.js';
export { drawRailSegment };
export { drawHogwartsTrain } from './train.js';
import {
  STATION_CONSTRUCTOR_TYPE, STATION_TYPE, TRACK_TYPE,
} from '../railways.js';

const TAU = Math.PI * 2;
const FOG_STEP_COUNT = 11;
const HOGWARTS_FOG_PROFILE = Object.freeze({
  day: Object.freeze({
    density: 0.34,
    heightFalloff: 0.018,
    groundBias: 0.72,
    scattering: Object.freeze({ r: 192, g: 211, b: 220 }),
    anisotropy: 0.28,
    magic: 0.18,
  }),
  night: Object.freeze({
    density: 0.72,
    heightFalloff: 0.026,
    groundBias: 1,
    scattering: Object.freeze({ r: 170, g: 198, b: 226 }),
    anisotropy: 0.62,
    magic: 0.42,
  }),
});

function clamp01(value) {
  return Math.max(0, Math.min(1, value));
}

function hashUnit(seed) {
  return Math.abs(Math.sin(seed * 12.9898) * 43758.5453) % 1;
}

function nightAmount(worldTime = 0) {
  return clamp01(0.48 + Math.sin((worldTime || 0) * 0.035 - 1.15) * 0.42);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function mixFogProfile(worldTime = 0) {
  const night = nightAmount(worldTime);
  const day = HOGWARTS_FOG_PROFILE.day;
  const dark = HOGWARTS_FOG_PROFILE.night;
  return {
    night,
    density: lerp(day.density, dark.density, night),
    heightFalloff: lerp(day.heightFalloff, dark.heightFalloff, night),
    groundBias: lerp(day.groundBias, dark.groundBias, night),
    anisotropy: lerp(day.anisotropy, dark.anisotropy, night),
    magic: lerp(day.magic, dark.magic, night),
    scattering: {
      r: lerp(day.scattering.r, dark.scattering.r, night),
      g: lerp(day.scattering.g, dark.scattering.g, night),
      b: lerp(day.scattering.b, dark.scattering.b, night),
    },
  };
}

function fogRgba(color, alpha) {
  return `rgba(${Math.round(color.r)},${Math.round(color.g)},${Math.round(color.b)},${alpha})`;
}

function ellipse(ctx, x, y, rx, ry, fill, stroke = null, width = 1) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

function roundedRect(ctx, x, y, w, h, r, fill, stroke = null, width = 1) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

function line(ctx, x0, y0, x1, y1, stroke, width = 1) {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.stroke();
}

function fillRadial(ctx, x, y, inner, outer, stops, scaleY = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, scaleY);
  const grad = ctx.createRadialGradient(0, 0, inner, 0, 0, outer);
  for (const [at, color] of stops) grad.addColorStop(at, color);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, outer, 0, TAU);
  ctx.fill();
  ctx.restore();
}



function drawGroundFog(ctx, seed, worldTime, x, y, w, h, intensity = 1) {
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (let i = 0; i < 9; i += 1) {
    const u = hashUnit(seed + i * 4.7);
    const drift = (worldTime * (7 + i * 0.8) + u * 80) % (w + 70);
    const alpha = (0.035 + u * 0.025) * intensity;
    ellipse(ctx, x - 35 + drift, y + hashUnit(seed + i * 8.2) * h, 38 + u * 28, 7 + u * 6,
      `rgba(206,219,218,${alpha})`);
  }
  ctx.restore();
}

function drawLanternPool(ctx, x, y, strength = 1) {
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  fillRadial(ctx, x, y, 3, 64 * strength, [
    [0, 'rgba(255,215,126,.28)'],
    [0.42, 'rgba(255,185,82,.11)'],
    [1, 'rgba(255,185,82,0)'],
  ], 0.45);
  ctx.restore();
}

function drawVolumetricFogVolume(ctx, volume, worldTime, profile = mixFogProfile(worldTime)) {
  const {
    x, y, w, h, density = 1, heightFalloff = profile.heightFalloff,
    color = profile.scattering, anisotropy = profile.anisotropy, seed = 1,
    drift = 1, magic = 0, stepCount = FOG_STEP_COUNT,
  } = volume;
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (let i = 0; i < stepCount; i += 1) {
    const t = i / Math.max(1, stepCount - 1);
    const heightDensity = Math.exp(-t * h * heightFalloff) * (1 - t * 0.42);
    const forwardScatter = 0.62 + anisotropy * (1 - Math.abs(t - 0.34));
    const turbulence = 0.72 + hashUnit(seed + i * 17.1) * 0.48;
    const phase = worldTime * (0.17 + hashUnit(seed + i * 2.7) * 0.08) + i * 1.83;
    const dx = Math.sin(phase) * 9 * drift + (hashUnit(seed + i * 3.7) - 0.5) * 14;
    const dy = -t * h * 0.72 + Math.cos(phase * 0.7) * 3.5;
    const alpha = clamp01(density * profile.density * heightDensity * forwardScatter * turbulence * 0.16);
    ellipse(ctx, x + dx, y + dy, w * (0.42 + t * 0.34), h * (0.06 + t * 0.025), fogRgba(color, alpha));
    if (magic > 0) {
      ellipse(ctx, x + dx * 0.7, y + dy - 2, w * (0.22 + t * 0.18), h * 0.026,
        `rgba(255,211,110,${alpha * magic * profile.magic})`);
    }
  }
  ctx.restore();
}





function brickWall(ctx, x, y, w, h) {
  const grad = ctx.createLinearGradient(x, y, x + w, y + h);
  grad.addColorStop(0, '#7f2b24');
  grad.addColorStop(0.24, '#b64b38');
  grad.addColorStop(0.58, '#93342b');
  grad.addColorStop(1, '#54201c');
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = 'rgba(41,17,13,.55)';
  ctx.lineWidth = 0.75;
  const course = 6;
  for (let yy = y + course; yy < y + h; yy += course) line(ctx, x, yy, x + w, yy, ctx.strokeStyle, 0.75);
  for (let row = 0, yy = y; yy < y + h; row++, yy += course) {
    const offset = row % 2 ? 9 : 0;
    for (let xx = x - offset; xx < x + w; xx += 18) {
      line(ctx, xx, yy, xx, Math.min(y + h, yy + course), 'rgba(48,20,14,.48)', 0.65);
    }
  }
  ctx.strokeStyle = 'rgba(255,224,180,.24)';
  ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
}

function archedWindow(ctx, x, y, w, h) {
  const glass = ctx.createLinearGradient(x, y, x + w, y + h);
  glass.addColorStop(0, '#f2ecd0');
  glass.addColorStop(0.42, '#9bb0a9');
  glass.addColorStop(1, '#273737');
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  ctx.lineTo(x, y + w * 0.5);
  ctx.quadraticCurveTo(x + w * 0.5, y - w * 0.18, x + w, y + w * 0.5);
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
  ctx.fillStyle = glass;
  ctx.fill();
  ctx.strokeStyle = '#3b3028';
  ctx.lineWidth = 1;
  ctx.stroke();
  line(ctx, x + w * 0.5, y + 3, x + w * 0.5, y + h, 'rgba(40,35,30,.72)', 0.75);
  line(ctx, x + 3, y + h * 0.56, x + w - 3, y + h * 0.56, 'rgba(40,35,30,.72)', 0.75);
}



function drawPlatformTiles(ctx, x, y, w, h) {
  const stone = ctx.createLinearGradient(x, y, x, y + h);
  stone.addColorStop(0, '#c5b99c');
  stone.addColorStop(1, '#786b55');
  ctx.fillStyle = stone;
  ctx.fillRect(x, y, w, h);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.beginPath();
  for (let row = 0; row * 9 < h; row++) {
    const yy = y + row * 9;
    for (let col = -1; col * 18 < w; col++) {
      const xx = x + col * 18 + (row % 2) * 9;
      const shade = hashUnit(row * 47 + col * 113);
      ctx.fillStyle = shade > 0.5 ? 'rgba(255,242,210,.065)' : 'rgba(69,57,43,.065)';
      ctx.fillRect(xx + 0.6, yy + 0.6, 17.2, 8.2);
      ctx.moveTo(xx, yy);
      ctx.lineTo(xx, yy + 9);
    }
    ctx.moveTo(x, yy);
    ctx.lineTo(x + w, yy);
  }
  ctx.strokeStyle = 'rgba(73,64,49,.34)';
  ctx.lineWidth = 0.65;
  ctx.stroke();
  ctx.restore();
  line(ctx, x, y, x + w, y, 'rgba(255,240,190,.44)', 1.1);
}

function drawLamp(ctx, x, y, worldTime) {
  line(ctx, x, y, x, y - 64, '#1d2224', 2.1);
  line(ctx, x - 8, y - 43, x + 8, y - 43, '#1d2224', 1.1);
  const glow = 0.68 + Math.sin(worldTime * 2.1 + x) * 0.08;
  drawLanternPool(ctx, x, y - 28, 0.86 + nightAmount(worldTime) * 0.44);
  ellipse(ctx, x, y - 68, 7, 9, `rgba(255,224,138,${glow})`, '#5a421d', 1);
  ctx.globalCompositeOperation = 'screen';
  ellipse(ctx, x, y - 68, 29, 23, `rgba(255,212,104,${0.12 + nightAmount(worldTime) * 0.1})`);
  ellipse(ctx, x, y - 58, 18, 40, `rgba(255,188,85,${0.045 + nightAmount(worldTime) * 0.045})`);
  ctx.globalCompositeOperation = 'source-over';
}

function drawLuggage(ctx, x, y) {
  roundedRect(ctx, x, y, 15, 11, 2, '#6d3b1e', 'rgba(22,12,6,.65)', 0.8);
  roundedRect(ctx, x + 18, y - 5, 18, 15, 2, '#4d2a19', 'rgba(22,12,6,.65)', 0.8);
  line(ctx, x + 22, y - 5, x + 22, y + 10, 'rgba(230,174,92,.48)', 0.8);
  line(ctx, x + 31, y - 5, x + 31, y + 10, 'rgba(230,174,92,.48)', 0.8);
}

// Project the station footprint with the rails, while heights stay vertical
// on screen. A rotated flat elevation puts the sign and lamps upside down.
export function drawHogwartsStation(ctx, station, worldTime = 0, cameraRotation = 0) {
  if (!station?.alive) return;
  const angle = cameraRotation + (station.rotation || 0);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const project = (x, y, z = 0) => [x * cos - y * sin, x * sin + y * cos - z];
  const stroke = (a, b, color, width) => line(ctx, ...project(...a), ...project(...b), color, width);
  const face = (vertices, fill, edge = null) => {
    ctx.beginPath();
    ctx.moveTo(...project(...vertices[0]));
    for (let i = 1; i < vertices.length; i++) ctx.lineTo(...project(...vertices[i]));
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (edge) {
      ctx.strokeStyle = edge;
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
  };
  ctx.save();
  ctx.translate(station.x, station.y);
  ctx.rotate(-cameraRotation);
  ctx.save();
  ctx.rotate(angle);
  ellipse(ctx, 6, -4, 178, 46, 'rgba(28,25,23,.25)');
  // The outside rail sits at y=37. Keep the platform and coping clear.
  drawPlatformTiles(ctx, -170, -55, 354, 81);
  line(ctx, -170, 25, 184, 25, '#dccea9', 3);
  drawGroundFog(ctx, (station.id || 0) * 21, worldTime, -175, 8, 356, 31, 0.4);
  drawVolumetricFogVolume(ctx, {
    x: 5, y: 20, w: 325, h: 35, density: 0.6, seed: station.id || 0,
  }, worldTime);
  ctx.restore();

  const hall = () => {
    const xMin = -130, xMax = 121, rear = -51, front = -10, ridge = (rear + front) / 2;
    const eaves = 48, peak = 65;
    const y = cos >= 0 ? front : rear;
    const x = sin >= 0 ? xMax : xMin;
    const paintWall = (a, b, width, main) => {
      let start = project(...a), end = project(...b);
      // A wall that faces away shows its reverse elevation. Keep the local
      // façade axis left-to-right so letters always read correctly.
      if (start[0] > end[0]) [start, end] = [end, start];
      if (end[0] - start[0] < 0.2) return;
      ctx.save();
      ctx.transform((end[0] - start[0]) / width, (end[1] - start[1]) / width, 0, 1, ...start);
      ctx.beginPath();
      ctx.rect(0, -eaves, width, eaves);
      ctx.clip();
      brickWall(ctx, 0, -eaves, width, eaves);
      ctx.fillStyle = '#c0ac8c';
      ctx.fillRect(0, -eaves, width, 3);
      ctx.fillRect(0, -4, width, 4);
      ctx.fillStyle = '#8b7768';
      ctx.fillRect(0, -40, width, 1.2);
      if (main) {
        for (const u of [14, 45, 77, 156, 188, 220]) archedWindow(ctx, u, -36, 15, 26);
        roundedRect(ctx, 108, -30, 25, 30, 3, '#3b312a', '#ba9e74', 2);
        roundedRect(ctx, 81, -48, 92, 13, 1, '#25312b', '#d6b575', 1);
        ctx.fillStyle = '#f2e5bd';
        ctx.textAlign = 'center';
        ctx.font = 'bold 8px Georgia, serif';
        ctx.fillText('HOGWARTS EXPRESS', 127, -38);
        roundedRect(ctx, 178, -47, 40, 10, 1, '#632e24', '#bd9d66', 0.8);
        ctx.font = 'bold 6px Georgia, serif';
        ctx.fillText('PLAT. 9¾', 198, -40);
        ellipse(ctx, 143, -22, 6.5, 6.5, '#eee3bd', '#785e35', 1.3);
        line(ctx, 143, -22, 143, -26.5, '#493e34', 0.85);
        line(ctx, 143, -22, 146, -20, '#493e34', 0.85);
      } else {
        archedWindow(ctx, width / 2 - 8, -36, 16, 25);
      }
      ctx.restore();
    };
    paintWall([xMin, y], [xMax, y], xMax - xMin, true);
    paintWall([x, rear], [x, front], front - rear, false);
    face([[x, rear, eaves], [x, ridge, peak], [x, front, eaves]], '#8c503a', '#594737');
    const slopes = [rear - 2, front + 2].sort((a, b) => cos * (a - b));
    for (const edge of slopes) {
      face([[xMin - 3, edge, eaves], [xMax + 3, edge, eaves],
        [xMax + 3, ridge, peak], [xMin - 3, ridge, peak]], edge < ridge ? '#424a4a' : '#57605d', '#323c3b');
      for (let t = 0.18; t < 1; t += 0.19) {
        const yy = edge + (ridge - edge) * t, zz = eaves + (peak - eaves) * t;
        stroke([xMin - 3, yy, zz], [xMax + 3, yy, zz], '#707571', 0.6);
        const gap = Math.min(0.19, 1 - t);
        ctx.beginPath();
        for (let x = xMin + Math.round(t * 10) % 2 * 4; x < xMax; x += 9) {
          ctx.moveTo(...project(x, yy, zz));
          ctx.lineTo(...project(x, yy + (ridge - edge) * gap, zz + (peak - eaves) * gap));
        }
        ctx.strokeStyle = 'rgba(30,40,38,.35)';
        ctx.lineWidth = 0.65;
        ctx.stroke();
      }
    }
    stroke([xMin - 4, ridge, peak], [xMax + 4, ridge, peak], '#938477', 2);
    for (const cx of [-97, 86]) {
      const end = cx + (sin >= 0 ? 5 : -5);
      const side = ridge + (cos >= 0 ? 4 : -4);
      face([[cx - 5, side, 60], [cx + 5, side, 60], [cx + 5, side, 79], [cx - 5, side, 79]], '#8c5446');
      face([[end, ridge - 4, 60], [end, ridge + 4, 60], [end, ridge + 4, 79], [end, ridge - 4, 79]], '#694436');
      face([[cx - 6, ridge - 5, 79], [cx + 6, ridge - 5, 79], [cx + 6, ridge + 5, 79], [cx - 6, ridge + 5, 79]], '#a08062', '#654d3e');
      face([[cx - 3, ridge - 2, 79], [cx + 3, ridge - 2, 79], [cx + 3, ridge + 2, 79], [cx - 3, ridge + 2, 79]], '#413b35');
    }
  };

  const canopy = () => {
    for (const x of [-151, -91, -31, 29, 89, 149]) {
      stroke([x, 17], [x, 17, 32], '#313b37', 2.7);
      stroke([x, 17, 22], [x + 8, 17, 32], '#424d46', 1.5);
    }
    face([[-159, -9, 38], [157, -9, 38], [157, 18, 32], [-159, 18, 32]], '#4b5c59', '#283a36');
    for (let x = -150; x < 157; x += 9) {
      stroke([x, -9, 38], [x, 18, 32], '#70807b', 0.65);
    }
    face([[-159, 18, 32], [157, 18, 32], [157, 18, 29], [-159, 18, 29]], '#354841');
    stroke([-159, 18, 32], [157, 18, 32], '#b4ab8c', 1.1);
  };

  const lamps = () => {
    for (const x of [-152, -76, 67, 150]) {
      const [px, py] = project(x, 24);
      ctx.save();
      ctx.translate(px, py);
      ctx.scale(0.44, 0.44);
      drawLamp(ctx, 0, 0, worldTime);
      ctx.restore();
    }
    for (const x of [-118, 97]) {
      const [px, py] = project(x, 17);
      ctx.save();
      ctx.translate(px, py);
      ctx.scale(0.6, 0.6);
      drawLuggage(ctx, 0, -8);
      ctx.restore();
    }
  };

  if (cos >= 0) { hall(); canopy(); lamps(); }
  else { lamps(); canopy(); hall(); }
  ctx.restore();
}

export function drawStationConstructor(ctx, building, worldTime = 0) {
  ctx.save();
  ctx.translate(building.x, building.y);
  ctx.rotate(building.rotation || 0);
  const pulse = 0.5 + Math.sin(worldTime * 5) * 0.5;
  ellipse(ctx, 0, 10, 34, 14, 'rgba(35,25,18,.24)');
  roundedRect(ctx, -21, -22, 42, 31, 3, '#253a57', '#d7b64b', 2);
  roundedRect(ctx, -14, -15, 28, 19, 1.5, '#eadca9', '#6b4d2c', 0.9);
  line(ctx, -10, -9, 10, -9, '#33547e', 0.8);
  line(ctx, -10, -4, 10, -4, '#33547e', 0.8);
  line(ctx, -6, -14, -6, 4, '#b44735', 0.8);
  ctx.globalCompositeOperation = 'screen';
  ellipse(ctx, 0, -8, 26 + pulse * 8, 18 + pulse * 4, `rgba(107,158,255,${0.18 + pulse * 0.14})`);
  ctx.restore();
}

export function drawRailwayEntity(ctx, entity, worldTime = 0, cameraRotation = 0) {
  if (entity.type === TRACK_TYPE) drawRailSegment(ctx, entity, worldTime);
  else if (entity.type === STATION_TYPE) drawHogwartsStation(ctx, entity, worldTime, cameraRotation);
  else if (entity.type === STATION_CONSTRUCTOR_TYPE) drawStationConstructor(ctx, entity, worldTime);
}
