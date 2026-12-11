import { getProductionArt } from './art-assets.js';
import { drawStationHall } from './hogsmeade-station.js';
import { drawStationGround } from './station-ground.js';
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





function drawLamp(ctx, x, y, worldTime, art) {
  if (art) {
    const night = nightAmount(worldTime);
    drawLanternPool(ctx, x, y, 0.35 + night * 0.5);
    ctx.drawImage(art, 0, 0, 52, 192, x-9.75, y-72, 19.5, 72);
    if (night > .25) {
      fillRadial(ctx,x,y-58,1,14,[[0,'rgba(255,216,140,.18)'],[1,'rgba(255,202,120,0)']]);
    }
    return;
  }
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

function drawLuggage(ctx, x, y, art) {
  if (art) {
    ctx.drawImage(art, 54, 0, 128, 139, x-4, y-20, 27, 29);
    return;
  }
  roundedRect(ctx, x, y, 15, 11, 2, '#6d3b1e', 'rgba(22,12,6,.65)', 0.8);
  roundedRect(ctx, x + 18, y - 5, 18, 15, 2, '#4d2a19', 'rgba(22,12,6,.65)', 0.8);
  line(ctx, x + 22, y - 5, x + 22, y + 10, 'rgba(230,174,92,.48)', 0.8);
  line(ctx, x + 31, y - 5, x + 31, y + 10, 'rgba(230,174,92,.48)', 0.8);
}

// Project the station footprint with the rails, while heights stay vertical
// on screen. A rotated flat elevation puts the sign and lamps upside down.
export function drawHogwartsStation(ctx, station, worldTime = 0, cameraRotation = 0, groundPainted = false) {
  if (!station?.alive) return;
  if (!groundPainted) drawStationGround(ctx, station);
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
  drawGroundFog(ctx, (station.id || 0) * 21, worldTime, -175, 8, 356, 31, 0.4);
  drawVolumetricFogVolume(ctx, {
    x: 5, y: 20, w: 325, h: 35, density: 0.6, seed: station.id || 0,
  }, worldTime);
  ctx.restore();

  const hall = () => drawStationHall(ctx, angle, project, worldTime);

  const art = getProductionArt('hogsmeadePlatform');
  const canopy = () => {
    for (const x of [-118, 97]) {
      const [px, py] = project(x, 17);
      ctx.save();
      ctx.translate(px, py);
      ctx.scale(0.6, 0.6);
      drawLuggage(ctx, 0, -8, art);
      ctx.restore();
    }
    // A short glazed shelter at each end leaves the entrance and clock visible.
    for (const [left, right] of [[-155,-68],[54,153]]) {
      for (const x of [left+4,(left+right)/2,right-4]) {
        stroke([x,17,0],[x,17,27], '#353c33', 1.8);
        stroke([x-.4,16.8,1],[x-.4,16.8,26], '#89937c', .55);
        for (const dx of [-5,5]) stroke([x,17,18.5],[x+dx,17,26], '#475145', 1.05);
      }
      const from = project(left,-10,34), to = project(right,18,27);
      const glass = ctx.createLinearGradient(...from, ...to);
      glass.addColorStop(0, 'rgba(61,85,81,.82)');
      glass.addColorStop(.42, 'rgba(153,169,157,.60)');
      glass.addColorStop(.55, 'rgba(100,126,120,.68)');
      glass.addColorStop(1, 'rgba(65,88,82,.80)');
      face([[left,-10,34],[right,-10,34],[right,18,27],[left,18,27]],
        glass, '#343d38');
      for (let x=left+1; x<right; x+=7.6) {
        stroke([x,-10,34],[x,18,27], '#39483f', .8);
        stroke([x+.7,-10,34],[x+.7,18,27], '#bdc4ab', .53);
      }
      for (let x=left; x+3<right; x+=3) {
        face([[x,18,27],[x+3,18,27],[x+1.5,18,24.7]], '#c4ba9c');
      }
      stroke([left,18,27],[right,18,27], '#334335', 1.4);
    }
  };

  const lamps = () => {
    for (const x of [-152, -76, 67, 150]) {
      const [px, py] = project(x, 24);
      ctx.save();
      ctx.translate(px, py);
      ctx.scale(0.44, 0.44);
      drawLamp(ctx, 0, 0, worldTime, art);
      ctx.restore();
    }

  };

  if (cos >= 0) { hall(); canopy(); lamps(); }
  else { lamps(); canopy(); hall(); }
  ctx.restore();
}

export function drawStationConstructor(ctx, building, worldTime = 0, cameraRotation = 0, groundPainted = false) {
  if (!groundPainted) drawStationGround(ctx, building);
  const angle = (building.rotation || 0) + cameraRotation;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const project = (x, y, z = 0) => [x * cos - y * sin, x * sin + y * cos - z];
  const peg = (x, y, height, width, tint) => line(ctx, ...project(x, y), ...project(x, y, height), tint, width);
  ctx.save();
  ctx.translate(building.x, building.y);
  ctx.rotate(-cameraRotation);
  for (const [x,y] of [[-24,-14],[24,-14],[-24,14],[24,14]]) {
    peg(x,y,3.2,1.5,'#69523e');
    ellipse(ctx,...project(x,y,3.3),.95,.58,'#d9c7a6');
  }
  // A real pegged survey plot with a trestle table and a rolled drawing.
  for (const x of [-11,11]) for (const y of [-5,6]) peg(x,y,8,1.8,'#584637');
  ctx.save();
  ctx.translate(0,-8);
  ctx.rotate(angle);
  roundedRect(ctx,-16,-10,32,20,1.3,'#826448','#504233',.8);
  roundedRect(ctx,-12,-7,24,14,0.8,'#d5c9a8','#806c51',.5);
  ctx.strokeStyle='#697d80';ctx.lineWidth=.7;
  ctx.strokeRect(-8,-4,16,8);line(ctx,-3,-4,-3,4,'#697d80',.6);
  roundedRect(ctx,-13,-8,2.8,16,1.4,'#ede0c0','#8e7e61',.5);
  ctx.restore();
  ctx.restore();
}

export function drawRailwayEntity(ctx, entity, worldTime = 0, cameraRotation = 0, groundPainted = false) {
  if (entity.type === TRACK_TYPE) drawRailSegment(ctx, entity, worldTime);
  else if (entity.type === STATION_TYPE) drawHogwartsStation(ctx, entity, worldTime, cameraRotation, groundPainted);
  else if (entity.type === STATION_CONSTRUCTOR_TYPE) drawStationConstructor(ctx, entity, worldTime, cameraRotation, groundPainted);
}
