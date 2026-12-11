// Local-only inspection. No member of this set is selected or receives orders.
// Formations have no permanent regiment ID. Follow contiguous files of the
// same exact troop type and side, including riders in a wide formation.
const GAP = 90;
export function inspectionGroup(world, target) {
  if (!target?.alive) return [];
  if (target.entityKind === 'building') return [target];
  const cells = new Map();
  const kind = target.unitType || target.type;
  for (const unit of world.units) {
    if (!unit.alive || unit.trainRide?.aboard || unit === target || unit.side !== target.side
        || (unit.unitType || unit.type) !== kind) continue;
    const key = Math.floor(unit.x/GAP) + ',' + Math.floor(unit.y/GAP);
    if (!cells.has(key)) cells.set(key, new Set());
    cells.get(key).add(unit);
  }
  const members = [target];
  for (const unit of members) {
    const x = Math.floor(unit.x/GAP), y = Math.floor(unit.y/GAP);
    for (let i=x-1; i<=x+1; i++) for (let j=y-1; j<=y+1; j++) {
      const adjacent = cells.get(i+','+j);
      if (!adjacent) continue;
      for (const other of adjacent) {
        if ((unit.x-other.x)**2 + (unit.y-other.y)**2 > GAP*GAP) continue;
        members.push(other);
        adjacent.delete(other);
      }
    }
  }
  return members;
}
