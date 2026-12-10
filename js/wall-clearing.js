// Use the same oriented foundation for the hover preview and the paid order.
import { fortificationFrame } from './fortifications.js';
import { getResourceVisualProfile, resourceTreeLayout } from './resource-visuals.js';

export function wallClearingFootprint(section) {
  const f = fortificationFrame(section.type, section.x, section.y, section.orientation, 4, section.w);
  const rx = Math.abs(f.axis.x) * f.halfLength + Math.abs(f.normal.x) * f.halfThickness;
  const ry = Math.abs(f.axis.y) * f.halfLength + Math.abs(f.normal.y) * f.halfThickness;
  return {
    left: section.x - rx, right: section.x + rx, top: section.y - ry, bottom: section.y + ry,
    contains(x, y) {
      const dx = x - section.x, dy = y - section.y;
      return Math.abs(dx * f.axis.x + dy * f.axis.y) <= f.halfLength
        && Math.abs(dx * f.normal.x + dy * f.normal.y) <= f.halfThickness;
    },
  };
}

export function affectedResourceTrees(resources, footprints) {
  const hits = new Map();
  for (const r of resources) {
    if (!r.alive || r.amount <= 0 || !getResourceVisualProfile(r)?.treeCount) continue;
    for (const f of footprints) {
      const reach = (r.radius || 38) + 5;
      if (r.x + reach < f.left || r.x - reach > f.right || r.y + reach < f.top || r.y - reach > f.bottom) continue;
      for (const tree of resourceTreeLayout(r)) {
        if (!f.contains(r.x + tree.x, r.y + tree.y + 5)) continue;
        if (!hits.has(r)) hits.set(r, new Set());
        hits.get(r).add(tree.index);
      }
    }
  }
  return hits;
}

export function clearWallFoundations(world, sections) {
  const clearings = world.wallClearings ??= [];
  for (const { type, x, y, w, orientation } of sections) clearings.push({ type, x, y, w, orientation });
  const hits = affectedResourceTrees(world.resources, sections.map(wallClearingFootprint));
  for (const [r, indices] of hits) {
    const standing = resourceTreeLayout(r).filter(tree => tree.standing);
    const felled = standing.filter(tree => indices.has(tree.index)).length;
    const stock = standing.length ? Math.round(r.amount * felled / standing.length) : 0;
    r.amount -= stock;
    if (r.amount <= 0) r.alive = false;
    r.treeBaseline = { amount: r.amount, standing: standing.map(tree => tree.index).filter(index => !indices.has(index)) };
    r.removedTrees = [...(r.removedTrees || []), ...indices];
  }
}
