// The painted building is a billboard, but its shadow belongs to the land.
// Sample the roof and sill at each column of the registered cutout. This
// keeps turrets, stacks and steep roof breaks visible in the projected edge.
let masks = new WeakMap();
export function resetHogwartsShadows() { masks = new WeakMap(); }
const DENSITY = 1.5;
const SUN_X = 0.64 * 0.55, SUN_Y = 0.77 * 0.55 * 0.75;

function surface(width, height) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(width));
  c.height = Math.max(1, Math.ceil(height));
  return c;
}

export function registerHogwartsShadow(image, source, left, top, width, height, type, traceCourses = false) {
  let variants = masks.get(image);
  if (!variants) { variants = new Map(); masks.set(image, variants); }
  const key = [source.x, source.y, source.width, source.height, left, top, width, height, type, traceCourses].join('|');
  if (variants.has(key)) return variants.get(key);
  // Match the keep's outline to the baked shadow density. A village-sized
  // sample averages away fine crenellations on this much larger silhouette.
  const columnsNeeded = type === 'castle' ? Math.ceil(width * DENSITY) : 216;
  const rowsNeeded = type === 'castle' ? Math.ceil(height * DENSITY) : 256;
  const sample = surface(Math.min(columnsNeeded, source.width), Math.min(rowsNeeded, source.height));
  const read = sample.getContext('2d', { willReadFrequently: true });
  read.drawImage(image, source.x, source.y, source.width, source.height, 0, 0, sample.width, sample.height);
  const pixels = read.getImageData(0, 0, sample.width, sample.height).data;
  const columns = [];
  // For welding, the outer bounds alone would bridge gaps between towers.
  // Store solid samples once, reusing the alpha read for the shadow.
  const courses = traceCourses ? [] : null;
  if (courses) {
    for (let y = 0; y < sample.height; y++) {
      const row = [];
      for (let x = 0; x < sample.width; x++) {
        if (pixels[(y * sample.width + x) * 4 + 3] < 176) continue;
        row.push((x + .5) / sample.width);
      }
      courses.push(row);
    }
  }
  let maxFoot = 0;
  for (let x = 0; x < sample.width; x++) {
    let roof = sample.height, foot = -1;
    let run = 0, solid = 0, sill = 0;
    for (let y = 0; y < sample.height; y++) {
      // Exclude prepainted translucent haze and feathered ground shadows.
      if (pixels[(y * sample.width + x) * 4 + 3] < 176) {
        run = 0;
        continue;
      }
      if (++run > solid) { solid = run; sill = y + 1; }
      roof = Math.min(roof, y);
      foot = y;
    }
    if (roof >= foot) { columns.push(null); continue; }
    columns.push({ x: left + (x + 0.5) / sample.width * width,
      roof: top + roof / sample.height * height,
      // Keep flames within a solid stretch of masonry even when this
      // column crosses a gap between the balcony and a flared base.
      lintel: top + (sill - solid) / sample.height * height,
      sill: top + sill / sample.height * height,
      foot: top + (foot + 1) / sample.height * height });
    maxFoot = Math.max(maxFoot, (foot + 1) / sample.height);
  }
  const baseline = top + maxFoot * height;
  // A projecting eave may end well above the floor. Its shadow still starts
  // on the ground; the low, opaque masonry supplies the actual contact edge.
  const baseDepth = Math.min(width * 0.24, height * 0.27);
  for (const column of columns) if (column) {
    column.contact = column.foot >= baseline - baseDepth;
    column.foot = Math.max(column.foot, baseline - baseDepth);
  }
  const lowRelief = { farm: 0, beach: 0.42, pool: 0.52, park: 0.39, playground: 0.52 };
  const profile = { columns, courses, heightScale: lowRelief[type] ?? 1, stamps: new Map() };
  variants.set(key, profile);
  return profile;
}

// Sum the sun's world vector in the camera-facing, possibly mirrored local
// basis. Mirroring the building itself never moves the light to another sky.
export function hogwartsLocalSun(rotation, facing = 1) {
  const cos = Math.cos(rotation), sin = Math.sin(rotation);
  return { x: facing * (cos * SUN_X - sin * SUN_Y), y: sin * SUN_X + cos * SUN_Y };
}

function appendTriangle(path, a, b, c) {
  // All strips must have the same winding. Sloping eaves can fold across a
  // neighbouring strip when the sunlight runs nearly along the roof ridge.
  const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (cross < 0) [b, c] = [c, b];
  path.moveTo(...a); path.lineTo(...b); path.lineTo(...c); path.closePath();
}

function bakeProjection(profile, light, fraction) {
  const umbra = new Path2D(), sill = new Path2D();
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let lastBase, lastPeak, lastContact = false;
  for (const column of profile.columns) {
    if (!column) { lastBase = null; lastContact = false; continue; }
    const { x, foot, roof, contact } = column;
    const rise = (foot - roof) * profile.heightScale * fraction;
    const base = [x, foot - 1], peak = [x + rise * light.x, foot + rise * light.y];
    minX = Math.min(minX, x, peak[0]); maxX = Math.max(maxX, x, peak[0]);
    minY = Math.min(minY, foot, peak[1]); maxY = Math.max(maxY, foot, peak[1]);
    if (lastBase) {
      appendTriangle(umbra, lastBase, base, peak);
      appendTriangle(umbra, lastBase, peak, lastPeak);
    }
    if (contact) {
      if (lastContact) sill.lineTo(x, foot);
      else sill.moveTo(x, foot);
    }
    lastBase = base; lastPeak = peak; lastContact = contact;
  }
  if (!Number.isFinite(minX)) return null;
  const x = Math.floor(minX - 10), y = Math.floor(minY - 10);
  const width = Math.ceil(maxX + 10 - x), height = Math.ceil(maxY + 10 - y);
  const mask = surface(width * DENSITY, height * DENSITY);
  const m = mask.getContext('2d');
  m.scale(DENSITY, DENSITY); m.translate(-x, -y);
  m.fillStyle = '#202433'; m.fill(umbra);
  const c = surface(mask.width, mask.height), g = c.getContext('2d');
  g.globalAlpha = 0.16;
  g.filter = 'blur(4px)';
  g.drawImage(mask, 0, 0);
  g.globalAlpha = 0.20;
  g.filter = 'blur(1px)';
  g.drawImage(mask, 0, 0);
  g.globalAlpha = 0.34;
  g.filter = 'blur(1.5px)';
  g.scale(DENSITY, DENSITY); g.translate(-x, -y);
  g.strokeStyle = '#272622'; g.lineWidth = 3.2;
  g.lineJoin = 'round'; g.lineCap = 'round'; g.stroke(sill);
  return { c, x, y, width: mask.width / DENSITY, height: mask.height / DENSITY };
}

export function drawHogwartsShadow(ctx, profile, rotation, facing, height = 1) {
  if (!profile || height <= 0) return;
  // Share a bounded set of intermediate silhouettes across all building sites.
  const stage = Math.ceil(height * 6);
  const turn = ((rotation % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const key = Math.round(turn * 10000) * 16 + stage * 2 + (facing < 0 ? 1 : 0);
  if (!profile.stamps.has(key)) {
    profile.stamps.set(key, bakeProjection(profile, hogwartsLocalSun(rotation, facing), stage / 6));
  }
  const stamp = profile.stamps.get(key);
  if (stamp) ctx.drawImage(stamp.c, stamp.x, stamp.y, stamp.width, stamp.height);
}
