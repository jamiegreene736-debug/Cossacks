// The painter registers objects as it visits them from back to front. A building
// can therefore reveal only objects already drawn behind it. All scratch work
// is in CSS pixels, including the stroke width, at every zoom and display DPR.
function surface() {
  const canvas = document.createElement('canvas');
  return canvas.getContext('2d');
}

function prepare(g, w, h) {
  const c = g.canvas;
  if (c.width < w) c.width = Math.ceil(w / 32) * 32;
  if (c.height < h) c.height = Math.ceil(h / 32) * 32;
  g.resetTransform();
  g.clearRect(0, 0, w, h);
}

function localTransform(g, matrix, dpr, x, y) {
  g.setTransform(matrix.a / dpr, matrix.b / dpr, matrix.c / dpr, matrix.d / dpr,
    matrix.e / dpr - x, matrix.f / dpr - y);
}

const COLUMN = 128;
const NEIGHBOURS = [[-1, 0], [1, 0], [0, -1], [0, 1]];

export class BuildingOutlines {
  columns = [];
  overlaps = [];
  serial = 0;

  begin(ctx, dpr, paintObject) {
    this.view = ctx.getTransform();
    this.dpr = dpr;
    const zoom = Math.hypot(this.view.a, this.view.b) / dpr;
    if (this.zoom !== zoom) {
      this.zoom = zoom;
      this.poseCache = new WeakMap();
    }
    this.width = Math.ceil(ctx.canvas.width / dpr);
    this.height = Math.ceil(ctx.canvas.height / dpr);
    this.paintObject = paintObject;
    for (const column of this.columns) if (column) column.length = 0;
    this.count = 0;
  }

  track(item, x, y, elevation, halfWidth, above, below) {
    const m = this.view, scale = Math.hypot(m.a, m.b) / this.dpr;
    const cx = (m.a * x + m.c * y + m.e) / this.dpr;
    const cy = (m.b * x + m.d * y + m.f) / this.dpr - elevation * scale;
    const left = Math.max(0, Math.floor(cx - halfWidth * scale - 3));
    const right = Math.min(this.width, Math.ceil(cx + halfWidth * scale + 3));
    const top = Math.max(0, Math.floor(cy - above * scale - 3));
    const bottom = Math.min(this.height, Math.ceil(cy + below * scale + 3));
    if (left >= right || top >= bottom) return;
    Object.assign(item, { left, right, top, bottom });
    for (let i = Math.floor(left / COLUMN); i <= Math.floor((right - 1) / COLUMN); i++) {
      (this.columns[i] ??= []).push(item);
    }
    this.count++;
  }

  // Bounds are local to the building painter, which may rotate, reflect or
  // scale its art around a separate anchor. Paint the same alpha into the mask.
  cover(ctx, x, y, w, h, paintMask) {
    if (!this.count) return;
    const m = ctx.getTransform(), d = this.dpr;
    const cx = m.a * (x + w / 2) + m.c * (y + h / 2) + m.e;
    const cy = m.b * (x + w / 2) + m.d * (y + h / 2) + m.f;
    const rx = (Math.abs(m.a) * w + Math.abs(m.c) * h) / 2;
    const ry = (Math.abs(m.b) * w + Math.abs(m.d) * h) / 2;
    const left = Math.max(0, Math.floor((cx - rx) / d)), right = Math.min(this.width, Math.ceil((cx + rx) / d));
    const top = Math.max(0, Math.floor((cy - ry) / d)), bottom = Math.min(this.height, Math.ceil((cy + ry) / d));
    const hits = this.overlaps;
    hits.length = 0;
    this.serial++;
    let x0 = right, y0 = bottom, x1 = left, y1 = top;
    for (let i = Math.floor(left / COLUMN); i <= Math.floor((right - 1) / COLUMN); i++) {
      const column = this.columns[i];
      if (!column) continue;
      for (const item of column) {
        if (item.seen === this.serial || item.right <= left || item.left >= right ||
            item.bottom <= top || item.top >= bottom) continue;
        item.seen = this.serial;
        hits.push(item);
        x0 = Math.min(x0, Math.max(left, item.left));
        x1 = Math.max(x1, Math.min(right, item.right));
        y0 = Math.min(y0, Math.max(top, item.top));
        y1 = Math.max(y1, Math.min(bottom, item.bottom));
      }
    }
    if (!hits.length) return;
    const width = x1 - x0, height = y1 - y0;
    const layer = this.layer ??= surface(), mask = this.mask ??= surface();
    prepare(layer, width, height);
    prepare(mask, width, height);
    localTransform(mask, m, d, x0, y0);
    mask.save();
    paintMask(mask);
    mask.restore();
    for (const item of hits) {
      if (item.kind === 'unit') {
        localTransform(layer, this.view, d, x0, y0);
        this.paintObject(layer, item);
      } else {
        layer.resetTransform();
        this.stroke(layer, item, x0, y0);
      }
    }
    layer.resetTransform();
    layer.shadowColor = 'transparent';
    layer.globalCompositeOperation = 'destination-in';
    layer.drawImage(mask.canvas, 0, 0, width, height, 0, 0, width, height);
    layer.globalCompositeOperation = 'source-over';
    ctx.save();
    ctx.setTransform(d, 0, 0, d, x0 * d, y0 * d);
    ctx.drawImage(layer.canvas, 0, 0, width, height, 0, 0, width, height);
    ctx.restore();
  }

  // Most soldiers share an atlas pose. Make its contour once at this zoom,
  // then apply the same motion, facing and elevation as the visible sprite.
  sprite(ctx, image, x, y, w, h, sx = 0, sy = 0, sw = image.width, sh = image.height) {
    let frames = this.poseCache.get(image);
    if (!frames) this.poseCache.set(image, frames = new Map());
    const key = sx + sy * image.width;
    let stamp = frames.get(key);
    const z = this.zoom, pad = 4;
    if (!stamp) {
      const width = Math.ceil(w * z) + pad * 2, height = Math.ceil(h * z) + pad * 2;
      const body = this.body ??= surface(), rim = this.rim ??= surface();
      prepare(body, width, height);
      body.drawImage(image, sx, sy, sw, sh, pad, pad, w * z, h * z);
      this.makeRim(body, rim, width, height);
      const baked = surface();
      baked.canvas.width = width;
      baked.canvas.height = height;
      baked.shadowColor = '#193743';
      baked.shadowBlur = 2;
      baked.drawImage(rim.canvas, 0, 0, width, height, 0, 0, width, height);
      stamp = baked.canvas;
      frames.set(key, stamp);
    }
    ctx.drawImage(stamp, x - pad / z, y - pad / z, stamp.width / z, stamp.height / z);
  }

  stroke(layer, item, x, y) {
    const body = this.body ??= surface(), rim = this.rim ??= surface();
    const w = item.right - item.left, h = item.bottom - item.top;
    prepare(body, w, h);
    localTransform(body, this.view, this.dpr, item.left, item.top);
    this.paintObject(body, item);
    this.makeRim(body, rim, w, h);
    layer.save();
    layer.shadowColor = '#193743';
    layer.shadowBlur = 2;
    layer.drawImage(rim.canvas, 0, 0, w, h, item.left - x, item.top - y, w, h);
    layer.restore();
  }

  makeRim(body, rim, w, h) {
    prepare(rim, w, h);
    for (const [dx, dy] of NEIGHBOURS) {
      rim.drawImage(body.canvas, 0, 0, w, h, dx * 1.5, dy * 1.5, w, h);
    }
    rim.globalCompositeOperation = 'destination-out';
    rim.drawImage(body.canvas, 0, 0, w, h, 0, 0, w, h);
    rim.globalCompositeOperation = 'source-in';
    rim.fillStyle = '#dcffff';
    rim.fillRect(0, 0, w, h);
    rim.globalCompositeOperation = 'source-over';
  }
}
