// Each trimmed cutout is measured from its footing, not the tip of its flag.
// The aspect ratio stays native. Fire sockets (u,v) follow the fabric, eaves
// and galleries in the painting, in order of ignition.
function landmark(key, pixelsW, pixelsH, width, baseV, sockets) {
  const height = width * pixelsH / pixelsW;
  return Object.freeze({
    art: Object.freeze({ key }), pixelsW, pixelsH, width, height, baseV,
    top: -height * baseV, depth: 2 * height * (1 - baseV), sockets,
  });
}

export const CIRCUS_BUILDINGS = Object.freeze({
  town_center: landmark('circusTownCenter', 618, 569, 264, 0.85,
    [[.24,.62],[.76,.63],[.49,.47],[.12,.8],[.88,.79],[.35,.43],[.62,.41]]),
  house: landmark('circusHouse', 482, 443, 130, 0.80,
    [[.31,.43],[.73,.5],[.5,.73],[.62,.26]]),
  mill: landmark('circusMill', 485, 592, 146, 0.83,
    [[.64,.64],[.29,.73],[.43,.38],[.54,.23],[.8,.82]]),
  lumber_camp: landmark('circusLumberCamp', 634, 478, 162, 0.82,
    [[.24,.56],[.72,.48],[.46,.72],[.83,.82],[.5,.4]]),
  mine: landmark('circusMine', 588, 623, 151, 0.82,
    [[.29,.62],[.65,.66],[.56,.36],[.18,.8],[.67,.16]]),
  barracks: landmark('circusBarracks', 609, 547, 195, 0.88,
    [[.2,.42],[.8,.43],[.49,.49],[.2,.8],[.76,.74],[.51,.28]]),
  stable: landmark('circusStable', 616, 539, 204, 0.87,
    [[.32,.54],[.78,.51],[.54,.29],[.16,.76],[.86,.77]]),
  foundry: landmark('circusFoundry', 640, 605, 206, 0.86,
    [[.31,.75],[.69,.53],[.27,.46],[.75,.81],[.57,.32],[.49,.64]]),
  tower: landmark('circusTower', 239, 659, 113, 0.95,
    [[.48,.35],[.4,.7],[.61,.24],[.56,.49],[.35,.86]]),
  castle: landmark('circusCastle', 667, 644, 424, 0.88,
    [[.3,.54],[.72,.57],[.49,.42],[.13,.69],[.89,.72],[.32,.32],[.73,.33],[.52,.25],[.6,.8]]),
  printer_shop: landmark('circusPrinterShop', 607, 601, 185, 0.86, []),
  school: landmark('circusSchool', 595, 632, 204, 0.86,
    [[.24,.48],[.75,.47],[.49,.32],[.8,.76],[.23,.77]]),
  pool: landmark('circusPool', 600, 555, 172, 0.68,
    [[.26,.3],[.76,.33],[.51,.18]]),
  beach: landmark('circusBeach', 608, 563, 183, 0.67,
    [[.6,.34],[.8,.42],[.24,.33]]),
  park: landmark('circusPark', 609, 598, 205, 0.71, []),
  playground: landmark('circusPlayground', 615, 597, 204, 0.72, []),
});

export function circusProfile(building, nation = building.nation) {
  return nation === 'nightmare_circus' ? CIRCUS_BUILDINGS[building.type] : null;
}

const clamp = x => Math.max(0, Math.min(1, x));

export function circusLift(progress) {
  const rise = clamp((progress - 0.04) / 0.89);
  return {
    rise, shell: Math.pow(rise, 0.82),
    scaffold: clamp(0.20 + rise * 1.08),
    rigging: clamp((1 - progress) / 0.14),
  };
}

// Break away the wings independently of the central mast. Use the same
// rigid transforms for fire sockets and facade pieces, even when mirrored.
export function circusFall(section, progress, width, height) {
  const t = clamp((progress - [0.16, 0.07, 0.22, 0.12, 0.19][section]) / 0.62);
  const gravity = t * t;
  const pivot = (section - 2) * width / 5;
  const angle = [0.27, -0.18, 0.09, 0.22, -0.25][section] * gravity;
  return { pivot, angle, dx: pivot * 0.22 * t, dy: height * gravity };
}

export function drawCircusCollapse(g, sprite, profile, scale, destruction) {
  const p = clamp(destruction.age / destruction.duration);
  const width = profile.width / scale, height = profile.height / scale;
  const bottom = profile.depth / (2 * scale);
  const built = circusLift(destruction.builtFraction ?? 1).shell;
  const top = bottom - height * built;
  g.save();
  g.globalAlpha *= clamp((0.87 - p) / 0.29);
  g.beginPath();
  g.rect(-width, top, width * 2, bottom - top);
  g.clip();
  // Fractures share their jagged edges until the adjacent spans part.
  function edge(i, j) {
    const roughness = i === 0 || i === 5 ? 0 : Math.sin(i * 23 + j * 11) * 0.023;
    return (i / 5 - 0.5 + roughness) * width;
  }
  for (let i = 0; i < 5; i++) {
    const { pivot, angle, dx, dy } = circusFall(i, p, width, height * built);
    g.save();
    g.translate(pivot + dx, dy);
    g.rotate(angle);
    g.translate(-pivot, 0);
    g.beginPath();
    for (let j = 0; j <= 12; j++) g.lineTo(edge(i, j) - 0.5, top + j * (bottom - top) / 12);
    for (let j = 12; j >= 0; j--) g.lineTo(edge(i + 1, j) + 0.5, top + j * (bottom - top) / 12);
    g.clip();
    g.drawImage(sprite.c, sprite.x, sprite.y, sprite.w, sprite.h);
    g.restore();
  }
  g.restore();
}

// Keep an unfinished site below its working deck. Flames settle on the
// rubble as the section disappears, then fade with the remaining embers.
export function circusFirePoint(profile, socket, progress, completion) {
  const [u, v] = socket;
  const built = circusLift(completion).shell;
  const x = (u - 0.5) * profile.width;
  const y = profile.depth / 2 - (1 - v) * profile.height * built;
  if (!progress) return { x, y };
  const { pivot, angle, dx, dy } = circusFall(Math.floor(u * 5), progress, profile.width, profile.height * built);
  return {
    x: pivot + dx + (x - pivot) * Math.cos(angle) - y * Math.sin(angle),
    y: Math.min(profile.depth * 0.35, dy + (x - pivot) * Math.sin(angle) + y * Math.cos(angle)),
  };
}
