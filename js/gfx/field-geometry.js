import { BUILDING_TYPES } from '../config.js';
import { MILL_FIELD_OFFSETS } from '../economy.js';

// Bounds of the worked loam, inside the few loose clods at the field edge.
export function fieldLocalEntrance(field, mill) {
  const slot = MILL_FIELD_OFFSETS[field.fieldSlot];
  const dx = mill ? mill.x - field.x : -(slot?.x || 0);
  const dy = mill ? mill.y - field.y : -(slot?.y ?? -1);
  const rotation = field.rotation || 0;
  const cos = Math.cos(rotation),
    sin = Math.sin(rotation);
  const u = dx * cos + dy * sin,
    v = -dx * sin + dy * cos;
  const rx = (field.w || BUILDING_TYPES.farm.w) * 0.46;
  const ry = (field.h || BUILDING_TYPES.farm.h) * 0.445;
  if (Math.abs(u) / rx > Math.abs(v) / ry) {
    return { x: Math.sign(u) * rx, y: 0, side: u < 0 ? 'west' : 'east' };
  }
  return { x: 0, y: (v < 0 ? -1 : 1) * ry, side: v < 0 ? 'north' : 'south' };
}

export function fieldAccessPoint(field, mill) {
  const entry = fieldLocalEntrance(field, mill),
    rotation = field.rotation || 0;
  const cos = Math.cos(rotation),
    sin = Math.sin(rotation);
  return { x: field.x + entry.x * cos - entry.y * sin, y: field.y + entry.x * sin + entry.y * cos };
}
