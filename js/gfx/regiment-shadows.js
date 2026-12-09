// Troops receive the same northwest light as nearby trees. Project each
// painted pose from its feet onto the board once, shared by the whole regiment.
const shadows = new WeakMap();
const DENSITY = 2;
const ACROSS_X = 0.77 * 0.88, ACROSS_Y = -0.64 * 0.88;
const HEIGHT_X = -0.64 * 0.55, HEIGHT_Y = -0.77 * 0.55;

function bakeShadow(pose, sprite, density) {
  const left = pose.worldLeft ?? -sprite.ax, top = pose.worldTop ?? -sprite.ay;
  const w = pose.width / density, h = pose.height / density;
  const xs = [], ys = [];
  for (const x of [left, left + w]) {
    for (const y of [top, top + h]) {
      xs.push(ACROSS_X * x + HEIGHT_X * y);
      ys.push(ACROSS_Y * x + HEIGHT_Y * y);
    }
  }
  const x = Math.floor(Math.min(...xs)) - 1, y = Math.floor(Math.min(...ys)) - 1;
  const width = Math.ceil(Math.max(...xs)) - x + 1, height = Math.ceil(Math.max(...ys)) - y + 1;
  const canvas = document.createElement('canvas');
  canvas.width = width * DENSITY;
  canvas.height = height * DENSITY;
  const g = canvas.getContext('2d');
  g.setTransform(ACROSS_X * DENSITY, ACROSS_Y * DENSITY, HEIGHT_X * DENSITY,
    HEIGHT_Y * DENSITY, -x * DENSITY, -y * DENSITY);
  g.drawImage(pose, left, top, w, h);
  g.resetTransform();
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = 'rgba(38,41,57,0.32)';
  g.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, x, y, width, height };
}

export function drawRegimentShadow(g, pose, sprite, x, y, density) {
  let stamp = shadows.get(pose);
  if (!stamp) {
    stamp = bakeShadow(pose, sprite, density);
    shadows.set(pose, stamp);
  }
  g.drawImage(stamp.canvas, x + stamp.x, y + stamp.y, stamp.width, stamp.height);
}
