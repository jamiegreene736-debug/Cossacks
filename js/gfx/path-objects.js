// The road shoulder and roadside furniture both need the stationary objects
// near a link. Terrain props come from the index built with the painted map.
export function getPathObjects(a, b, resources, clearance, visitScenery) {
  const margin = 200 + clearance;
  const bounds = { left: Math.min(a.x, b.x) - margin, right: Math.max(a.x, b.x) + margin,
    top: Math.min(a.y, b.y) - margin, bottom: Math.max(a.y, b.y) + margin };
  const sites = [];
  function add(center, radius) {
    const r = radius + clearance;
    sites.push({ center: { x: center.x, y: center.y }, rx: r, ry: r, cos: 1, sin: 0 });
  }
  for (const res of resources || []) {
    // Full ore sprites are 2.24 radii wide. Keep the road fixed as they shrink.
    const r = res.radius * 1.12 + 2;
    if (res.alive && res.amount > 0 && res.x + r >= bounds.left && res.x - r <= bounds.right
      && res.y + r >= bounds.top && res.y - r <= bounds.bottom) add(res, r);
  }
  visitScenery?.(bounds, prop => add(prop, prop.reach));
  return sites;
}
