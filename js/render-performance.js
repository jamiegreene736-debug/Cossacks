// Small helpers for keeping the canvas renderer inside a predictable
// pixel budget and excluding world objects that cannot affect this frame.

import { rotatedViewHalfExtents } from './camera.js';
import { UNIT_TYPES } from './config.js';

export const MAX_RENDER_DPR = 1.5;

// Retina scaling costs up to 2.25 times as many pixels. Separate entry
// and exit thresholds avoid resizing on every small change in army size.
export function useWideBattleScale(zoom, livingUnits, active = false) {
  return active ? zoom < .85 && livingUnits >= 600 : zoom < .70 && livingUnits >= 800;
}

export function chooseRenderDpr(devicePixelRatio) {
  const value = Number(devicePixelRatio);
  if (!Number.isFinite(value) || value <= 0) return 1;
  return Math.max(1, Math.min(MAX_RENDER_DPR, value));
}

export function getVisibleWorldBounds(
  camera, viewWidth, viewHeight, margin = 0, worldWidth = Infinity, worldHeight = Infinity,
) {
  const extents = rotatedViewHalfExtents(camera, viewWidth, viewHeight);
  const halfWidth = extents.x + margin;
  const halfHeight = extents.y + margin;
  return {
    left: Math.max(0, camera.x - halfWidth),
    right: Math.min(worldWidth, camera.x + halfWidth),
    top: Math.max(0, camera.y - halfHeight),
    bottom: Math.min(worldHeight, camera.y + halfHeight),
  };
}

export function circleIntersectsBounds(entity, bounds, extraRadius = 0) {
  const radius = Math.max(0, Number(entity?.radius) || 0) + Math.max(0, extraRadius);
  return entity.x + radius >= bounds.left && entity.x - radius <= bounds.right
    && entity.y + radius >= bounds.top && entity.y - radius <= bounds.bottom;
}

export function shouldRenderUnitHealthBar(unit) {
  if (!unit?.alive || !Number.isFinite(unit.hp) || !Number.isFinite(unit.maxHp)
      || unit.maxHp <= 0) {
    return false;
  }
  const unitType = unit.unitType || unit.type;
  if (unit.type === 'villager' || UNIT_TYPES[unitType]?.worker) return false;
  return Boolean(
    unit.selected
    || unit.hp < unit.maxHp - 0.01
    || unit.state === 'flee'
    || unit.fireT > 0
    || unit.healthBarT > 0,
  );
}

// Settlements have large, immutable high-resolution stamps. When the camera
// pulls back, resize each once per resolution tier instead of asking the GPU
// to filter the full-size source on every frame. Weak keys follow the lifetime
// of the original stamp, including depleted resources and damage variants.
const reducedStamps = new WeakMap();
export function zoomStamp(ctx, source, worldWidth, pixelsPerUnit) {
  if (source.width < 180) return source;
  if (pixelsPerUnit === undefined) {
    if (!ctx.getTransform) return source;
    const matrix = ctx.getTransform();
    pixelsPerUnit = Math.hypot(matrix.a, matrix.b);
  }
  const pixels = Math.ceil(worldWidth * pixelsPerUnit);
  if (!pixels || pixels * 2 > source.width) return source;
  const divisor = Math.min(8, 2 ** Math.floor(Math.log2(source.width / pixels)));
  let levels = reducedStamps.get(source);
  if (!levels) reducedStamps.set(source, levels = new Map());
  if (levels.has(divisor)) return levels.get(divisor);
  const small = document.createElement('canvas');
  small.width = Math.ceil(source.width / divisor);
  small.height = Math.max(1, Math.ceil(source.height / divisor));
  const g = small.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(source, 0, 0, small.width, small.height);
  levels.set(divisor, small);
  return small;
}
