// Settlement and battlefield AI. It uses the same costs, queues, construction,
// gathering and population rules as the player; only its decisions are scripted.

import {
  BUILDING_TYPES, CPU_DIFFICULTIES, UNIT_TYPES, getTrainableUnitTypes, normalizeCpuDifficulty,
} from './config.js';
import {
  applyAttackOrder, applyHomeGuardFormation, homeGuardRallyPoint,
} from './formations.js';
import {
  assignBuilders, assignGatherers, seekResourceWork, buildingsOf, findNearestResource, getTownCenter,
  getMillFieldSlots, hasResources, placeBuilding, queueUnit, setRallyPoint, unitsOf,
} from './economy.js';
import { isPeaceTime } from './truce.js';
import {
  hostileUnits, nearestHostileTownCenter, sideFrontDirection,
} from './teams.js';
import { manageRailwayVillagers, normalizeRailwayAiState, RAILWAY_AI_CONFIG } from './railway-ai.js';
import { STATION_CONSTRUCTOR_TYPE, TRACK_TYPE } from './railways.js';
import { assignInfantryToWall, canOccupyWall } from './fortifications.js';

function isMilitaryUnit(unit) {
  return Boolean(unit?.alive && !unit.trainRide && !UNIT_TYPES[unit.unitType || unit.type]?.worker);
}

function isHomeGuardCandidate(unit) {
  return isMilitaryUnit(unit)
    && unit.state !== 'flee'
    && unit.state !== 'wall'
    && !unit.wallTravel && !unit.wallOrder && !unit.wallMount
    && !unit.orderTarget
    && !unit.deferredAttack;
}

function centroid(units) {
  let x = 0, y = 0;
  for (const unit of units) { x += unit.x; y += unit.y; }
  const n = units.length || 1;
  return { x: x / n, y: y / n };
}

export class Commander {
  constructor(world, side = 1, difficulty = world?.difficulty) {
    this.world = world;
    this.side = side;
    this.difficulty = normalizeCpuDifficulty(difficulty);
    this.profile = CPU_DIFFICULTIES[this.difficulty].ai;
    this.thinkTimer = 0.5;
    this.attackTimer = this.profile.firstAttackDelay;
    this.committed = new Set();
    this.planCursor = {};
    this.resourceCursor = 0;
    this.railway = normalizeRailwayAiState();
  }

  update(dt) {
    if (this.world.state !== 'running') return;
    updateDeferredAiOrders(this.world);
    this.thinkTimer -= dt;
    const peaceActive = isPeaceTime(this.world);
    if (!peaceActive) this.attackTimer -= dt;
    if (this.thinkTimer > 0) return;
    this.thinkTimer = this.profile.planningInterval;
    this.manageEconomy();
    this.manageProduction();
    this.arrangeHomeGuard();
    if (!peaceActive) this.manageArmy();
  }

  manageEconomy() {
    const world = this.world;
    const side = world.sides[this.side];
    const tc = getTownCenter(world, this.side);
    if (!tc) return;
    const villagers = unitsOf(world, this.side, 'villager');
    const queuedVillagers = tc.queue.filter(item => UNIT_TYPES[item.type]?.worker);

    // Keep the economy growing, but never bury military production beneath a
    // long villager queue.
    if (villagers.length + queuedVillagers.length
          < this.profile.villagerTarget
        && tc.queue.length < this.profile.villagerQueueLimit) {
      const workerRoster = getTrainableUnitTypes(side.nation, 'town_center')
        .filter(unitType => UNIT_TYPES[unitType]?.worker);
      const rosterIndex = (villagers.length + queuedVillagers.length) % Math.max(1, workerRoster.length);
      const preferred = workerRoster[rosterIndex];
      const unitType = [preferred, ...workerRoster].find(type => type && hasResources(side, UNIT_TYPES[type].cost));
      if (unitType) queueUnit(world, tc, unitType, 1);
    }

    // Staff the village, then draw construction and rail crews from the
    // remainder. Repeatedly taking the only farmers or miners can stall a
    // faction with thousands of one resource and no way to produce another.
    const sources = new Map([...world.resources, ...world.buildings].map(b => [b.id, b]));
    const resourceOf = u => u.job?.kind === 'workplace' ? u.job.resourceType
      : u.job?.kind === 'gather' ? sources.get(u.job.targetId)?.resourceType : null;
    const frontier = side.nation === 'starwars';
    // A new order replaces the job, including any cargo already harvested.
    // Leave these villagers on their route until the receiver credits it.
    const carrying = worker => (frontier || side.nation === 'pirates' || side.nation === 'ottoman') && worker.job?.carriedAmount > 0;
    const work = (worker, resource) => {
      if (frontier) return seekResourceWork(world, worker, resource);
      const workplace = buildingsOf(world, this.side, null, true)
        .find(b => BUILDING_TYPES[b.type].workResources?.includes(resource));
      const field = resource === 'food' && buildingsOf(world, this.side, 'farm', true)
        .find(b => b.amount > 0);
      const target = workplace || field || findNearestResource(world, worker.x, worker.y, resource, this.side);
      if (!target || !assignGatherers(world, [worker], target)) return false;
      if (workplace) worker.job.resourceType = resource;
      return true;
    };
    const essential = new Set();
    const shares = { food: 0.42, wood: 0.18, gold: 0.17, stone: 0.08 };
    for (const [resource, share] of Object.entries(shares)) {
      if (side.resources[resource] >= 180) continue;
      const count = Math.ceil(villagers.length * share);
      const assigned = villagers.filter(u => resourceOf(u) === resource);
      const available = villagers.filter(u => !essential.has(u) && !assigned.includes(u) && !carrying(u)
        && (!u.job || (resourceOf(u) && u.job.phase !== 'deliver')));
      for (const worker of available.slice(0, Math.max(0, count - assigned.length))) {
        if (work(worker, resource)) assigned.push(worker);
      }
      for (const worker of assigned.slice(0, count)) {
        if (essential.size < villagers.length - 1) essential.add(worker);
      }
    }
    const crew = villagers.filter(worker => !essential.has(worker) && !carrying(worker));
    const railCrew = crew.slice(-RAILWAY_AI_CONFIG.stationCrew);
    if (railCrew.length) manageRailwayVillagers(this, railCrew);

    const priorities = ['food', 'wood', 'food', 'gold', 'wood', 'stone'];
    for (const worker of villagers) {
      // Convert old saved direct employment once. On depleted maps the
      // fallback workplace is flagged autoGather, so it won't churn.
      if (frontier && worker.job?.kind === 'workplace' && !worker.job.autoGather) {
        work(worker, worker.job.resourceType);
        continue;
      }
      // A builder's automatic assignment keeps them earning between decisions.
      // The commander can rebalance that worker after they hand in their load.
      if (!worker.job || worker.job.kind === 'seek_work'
        || (!frontier && worker.job.autoGather && !essential.has(worker) && !(worker.job.carriedAmount > 0))) {
        if (!work(worker, priorities[this.resourceCursor++ % priorities.length]) && frontier) {
          seekResourceWork(world, worker);
        }
      }
    }

    // Finish one foundation before opening another. This prevents a tiny early
    // workforce from being reassigned across several abandoned building sites.
    // Rail construction has its own crew and schedule. One unfinished track
    // at the branch line must not prevent the town from ever building housing.
    const unfinished = buildingsOf(world, this.side).find(b => !b.complete
      && b.type !== TRACK_TYPE && b.type !== STATION_CONSTRUCTOR_TYPE);
    if (unfinished) {
      const builders = villagers.filter(u => u.job?.targetId === unfinished.id);
      const available = crew.filter(u => u.job?.targetId !== unfinished.id
        && u.job?.phase !== 'deliver' && !u.job?.kind?.startsWith('railway_'));
      // A whole crew can be stranded on the same side of a congested
      // settlement. Send a closer worker if nobody has a route to the site.
      const stalled = builders.length && builders.every(u => u.navigationFailedVersion === world.navigationVersion
        && u.state === 'move' && !u.navigationPath?.length);
      if (stalled) {
        const distance = u => Math.hypot(u.x - unfinished.x, u.y - unfinished.y);
        available.sort((a, b) => distance(a) - distance(b));
      }
      const needed = Math.max(stalled ? 1 : 0, this.profile.builderCount - builders.length);
      if (needed) assignBuilders(world, available.slice(0, needed), unfinished);
      return;
    }

    const usedPop = side.population + side.queuedPopulation;
    if (side.popCap - usedPop < this.profile.houseBuffer
        && buildingsOf(world, this.side, 'house').length < this.profile.houseLimit) {
      if (this.tryBuild('house', crew)) return;
    }

    const buildAt = this.profile.buildAt;
    if (villagers.length >= buildAt.lumber_camp && this.ensureBuilding('lumber_camp', crew)) return;
    if (villagers.length >= buildAt.mill && this.ensureBuilding('mill', crew)) return;
    if (villagers.length >= buildAt.barracks && this.ensureBuilding('barracks', crew)) return;
    if (villagers.length >= buildAt.mine && this.ensureBuilding('mine', crew)) return;
    if (villagers.length >= buildAt.stable && buildingsOf(world, this.side, 'barracks', true).length) {
      if (this.ensureBuilding('stable', crew)) return;
    }
    if (villagers.length >= buildAt.foundry && buildingsOf(world, this.side, 'stable', true).length) {
      if (this.ensureBuilding('foundry', crew)) return;
    }
    if (villagers.length >= buildAt.tower
        && buildingsOf(world, this.side, 'tower').length < this.profile.towerLimit) {
      if (this.tryBuild('tower', crew)) return;
    }
    if (villagers.length >= buildAt.castle
        && buildingsOf(world, this.side, 'foundry', true).length
        && buildingsOf(world, this.side, 'castle').length === 0) {
      if (this.tryBuild('castle', crew)) return;
    }
    if (villagers.length >= 2 && buildingsOf(world, this.side, 'farm').length
          < Math.ceil(villagers.length / this.profile.farmWorkerRatio)) {
      this.tryBuild('farm', crew);
    }
  }

  ensureBuilding(type, villagers) {
    return buildingsOf(this.world, this.side, type).length === 0
      ? this.tryBuild(type, villagers) : false;
  }

  tryBuild(type, villagers) {
    const crewSize = Math.min(3, this.profile.builderCount);
    const freeWorkers = villagers.filter(worker => !worker.job).slice(0, crewSize);
    const builders = freeWorkers.length ? freeWorkers : villagers.slice(0, crewSize);
    if (builders.length === 0) return false;
    const tc = getTownCenter(this.world, this.side);
    if (!tc) return false;
    if (type === 'farm') {
      const mills = buildingsOf(this.world, this.side, 'mill', true);
      for (const mill of mills) {
        for (const slot of getMillFieldSlots(mill)) {
          const result = placeBuilding(
            this.world, this.side, type, slot.x, slot.y, builders, { ai: true },
          );
          if (result.ok) return true;
          if (result.message?.startsWith('Need ')) return false;
        }
      }
      return false;
    }
    const dir = sideFrontDirection(this.world, this.side);
    const plans = {
      house: [[20, -185], [20, 185], [125, -205], [125, 205], [245, -260], [245, 275]],
      mill: [[145, -325]],
      lumber_camp: [[235, 75]],
      mine: [[245, 350]],
      barracks: [[260, -110]],
      stable: [[390, 190]],
      foundry: [[410, -205]],
      tower: [[520, -285], [520, 285]],
      castle: [[650, 20], [650, -180], [650, 220]],
    };
    const options = plans[type] || [[250, 0]];
    const cursor = this.planCursor[type] || 0;
    // The prebuilt Star Wars district already occupies the inner planning rings.
    const searchSites = tc.nation === 'starwars' ? 192 : 96;
    for (let attempt = 0; attempt < 8; attempt++) {
      const index = (cursor + attempt) % searchSites;
      const base = options[index % options.length];
      const ring = Math.floor(index / options.length);
      const angle = index * Math.PI * (3 - Math.sqrt(5));
      const x = tc.x + dir * (ring < 3 ? base[0] + ring * 95 : Math.cos(angle) * (240 + 45 * Math.sqrt(index)));
      const y = tc.y + (ring < 3 ? base[1] + (ring % 2 ? 70 : 0) : Math.sin(angle) * (240 + 45 * Math.sqrt(index)));
      const result = placeBuilding(this.world, this.side, type, x, y, builders, { ai: true });
      if (result.ok) {
        this.planCursor[type] = cursor + attempt + 1;
        return true;
      }
      // A resource shortage cannot be solved by trying another tile.
      if (result.message?.startsWith('Need ')) return false;
    }
    this.planCursor[type] = (cursor + 8) % searchSites;
    return false;
  }

  manageProduction() {
    const world = this.world;
    const side = world.sides[this.side];
    const nation = side.nation;
    const military = unitsOf(world, this.side).filter(isMilitaryUnit);
    const tc = getTownCenter(world, this.side);
    const dir = sideFrontDirection(world, this.side);
    const hasFoundry = buildingsOf(world, this.side, 'foundry').length > 0;
    const workers = unitsOf(world, this.side).filter(unit => UNIT_TYPES[unit.unitType || unit.type]?.worker);
    const queuedWorkers = tc?.queue.filter(item => UNIT_TYPES[item.type]?.worker).length || 0;
    const workerRoster = getTrainableUnitTypes(nation, 'town_center')
      .filter(unitType => UNIT_TYPES[unitType]?.worker);
    const workerFoodReserve = Math.min(...workerRoster.map(unitType => (
      UNIT_TYPES[unitType].cost?.food ?? Number.POSITIVE_INFINITY
    )));
    const needsWorkers = workers.length + queuedWorkers < this.profile.villagerTarget;
    const reserveFoodForWorkers = needsWorkers && Number.isFinite(workerFoodReserve)
      && side.resources.food < workerFoodReserve * 3;
    const facilities = buildingsOf(world, this.side, null, true);
    // Keep the last ten berths free for the first summon, even if the fleet
    // would otherwise fill every house before the opening truce expires.
    const reserveKraken = nation === 'pirates' && !side.nextKraken
      && facilities.some(b => b.type === 'castle') && !military.some(u => u.type === 'kraken')
      && !facilities.some(b => b.queue.some(q => q.type === 'kraken'));
    for (const building of facilities) {
      const trains = getTrainableUnitTypes(nation, building.type)
        .filter(unitType => !UNIT_TYPES[unitType]?.worker);
      if (trains.length === 0 || building.type === 'town_center'
          || building.queue.length >= this.profile.productionQueueLimit) continue;
      if (building.type === 'castle' && isPeaceTime(world)) continue;
      if (nation === 'pirates') {
        // Cycle by successful orders, not army size. A batch of four must
        // not lock a shipyard into producing only one of its two crews.
        const cursor = building.musterIndex || 0;
        const callKraken = building.type === 'castle' && world.time >= (side.nextKraken || 0)
          && !military.some(u => u.type === 'kraken') && !building.queue.some(q => q.type === 'kraken');
        const cycle = building.type === 'barracks'
          ? ['skeleton_pirate', 'cursed_musketeer', 'skeleton_pirate', 'cursed_musketeer', 'pirate_captain']
          : trains.filter(type => type !== 'kraken');
        const type = callKraken ? 'kraken' : cycle[cursor % cycle.length];
        if (reserveFoodForWorkers && UNIT_TYPES[type].cost.food) continue;
        let count = building.type === 'stable' ? this.profile.productionBatch.stable
          : UNIT_TYPES[type].pop === 1 ? this.profile.productionBatch.barracks : 1;
        if (reserveKraken && !callKraken) {
          const berths = side.popCap - side.population - side.queuedPopulation - UNIT_TYPES.kraken.pop;
          count = Math.min(count, Math.floor(berths / UNIT_TYPES[type].pop));
          if (count <= 0) continue;
        }
        if (!queueUnit(world, building, type, count).ok) continue;
        if (!callKraken) building.musterIndex = cursor + 1;
      } else if (building.type === 'barracks') {
        const preferred = trains[(military.length + building.queue.length) % trains.length];
        const unitType = [preferred, ...trains].find(type => hasResources(side, UNIT_TYPES[type].cost));
        if (!unitType || (reserveFoodForWorkers && UNIT_TYPES[unitType].cost?.food)) continue;
        queueUnit(world, building, unitType, this.profile.productionBatch.barracks);
      } else if (building.type === 'stable') {
        if (hasFoundry || world.time > this.profile.cavalryFallbackTime) {
          const unitType = trains[military.length % trains.length];
          if (reserveFoodForWorkers && UNIT_TYPES[unitType].cost?.food) continue;
          queueUnit(world, building, unitType, this.profile.productionBatch.stable);
        }
      } else if (building.type === 'foundry') {
        const unitType = trains[(military.length + building.queue.length) % trains.length];
        const count = unitType === 'killer_klown' ? 1 : this.profile.productionBatch.foundry;
        if (reserveFoodForWorkers && UNIT_TYPES[unitType].cost?.food) continue;
        queueUnit(world, building, unitType, count);
      } else if (building.type === 'castle') {
        const unitType = trains[(military.length + building.queue.length) % trains.length];
        const count = UNIT_TYPES[unitType].splash ? 1 : UNIT_TYPES[unitType].pop > 1 ? 2 : 3;
        if (reserveFoodForWorkers && UNIT_TYPES[unitType].cost?.food) continue;
        queueUnit(world, building, unitType, count);
      }
      if (tc) {
        const rally = homeGuardRallyPoint(tc, dir, { world });
        setRallyPoint(building, rally.x, rally.y);
        if (nation === 'ottoman' || nation === 'pirates') building.autoMuster = true;
      }
    }
  }

  arrangeHomeGuard(units = null) {
    const world = this.world;
    const tc = getTownCenter(world, this.side);
    if (!tc) return [];
    const guards = (units || unitsOf(world, this.side))
      .filter(unit => isHomeGuardCandidate(unit) && !this.committed.has(unit.id));
    const stairs = world.buildings.filter(b => b.alive && b.complete
      && b.side === this.side && b.type === 'wall_stairs');
    if (stairs.length) {
      const soldiers = unitsOf(world, this.side).filter(isMilitaryUnit);
      const holding = soldiers.filter(u => u.wallOrder || u.wallMount).length;
      const available = Math.min(4, Math.floor(soldiers.length / 4)) - holding;
      if (available > 0) {
        const access = stairs.reduce((a, b) =>
          Math.hypot(a.x - tc.x, a.y - tc.y) <= Math.hypot(b.x - tc.x, b.y - tc.y) ? a : b);
        const candidates = guards.filter(u => u.range > 0 && canOccupyWall(u))
          .sort((a, b) => Math.hypot(a.x - access.x, a.y - access.y)
            - Math.hypot(b.x - access.x, b.y - access.y));
        assignInfantryToWall(world, candidates.slice(0, available), access);
      }
    }
    // Reissuing the same parade order clears every soldier's route and
    // reshuffles ranks while they are still walking to their assigned slots.
    const ground = guards.filter(u => !u.wallOrder);
    const prior = this.homeGuard;
    if (prior && prior.version === world.navigationVersion && prior.town === tc
      && ground.length === prior.slots.length && ground.every((unit, i) => {
        const slot = prior.slots[i];
        return slot.unit === unit && ((unit.orderX === slot.x && unit.orderY === slot.y)
          || (unit.state === 'idle' && Math.hypot(unit.x - slot.x, unit.y - slot.y) <= 6));
      })) return prior.assignments;
    const assignments = applyHomeGuardFormation(ground, tc, sideFrontDirection(world, this.side), { world });
    this.homeGuard = { version: world.navigationVersion, town: tc, assignments,
      slots: ground.map(unit => ({ unit, x: unit.orderX, y: unit.orderY })) };
    return assignments;
  }

  manageArmy() {
    const world = this.world;
    const tc = getTownCenter(world, this.side);
    if (!tc) return;
    const enemyUnits = hostileUnits(world, this.side);
    const defenders = unitsOf(world, this.side)
      .filter(u => isMilitaryUnit(u) && u.state !== 'flee' && !u.wallMount && !u.wallOrder && !u.wallTravel);
    const nearbyEnemy = enemyUnits.find(unit => (
      Math.hypot(unit.x - tc.x, unit.y - tc.y) < this.profile.defenseRadius
    ));
    if (nearbyEnemy && defenders.length) {
      applyAttackOrder(defenders.slice(0, this.profile.defenseLimit), nearbyEnemy);
      return;
    }

    for (const id of [...this.committed]) {
      if (!world.units.some(unit => unit.id === id && unit.alive)) this.committed.delete(id);
    }
    if (this.attackTimer > 0) return;
    const ready = defenders.filter(unit => !this.committed.has(unit.id));
    const minimumWave = world.time < this.profile.earlyWaveUntil
      ? this.profile.earlyWaveMinimum : this.profile.lateWaveMinimum;
    if (ready.length < minimumWave) {
      this.attackTimer = this.profile.waveRetryDelay;
      return;
    }
    const waveSize = Math.min(
      this.profile.maxWaveSize,
      Math.max(minimumWave, Math.floor(ready.length * this.profile.waveFraction)),
    );
    // Guarantee a mixed vanguard even when hundreds of older recruits are waiting.
    if (tc.nation === 'pirates') {
      let front = 0;
      for (const type of ['kraken', 'pirate_captain', 'phantom_ship', 'siege_crab']) {
        const i = ready.findIndex(unit => unit.type === type);
        if (i < 0) continue;
        [ready[front], ready[i]] = [ready[i], ready[front]];
        front++;
      }
    }
    const wave = ready.slice(0, waveSize);
    const center = centroid(wave);
    const enemyTc = nearestHostileTownCenter(world, this.side, center.x, center.y);
    if (!enemyTc) return;
    for (const unit of wave) this.committed.add(unit.id);
    // Dress the wave at home before the final attack order. The staging delay
    // keeps the settlement guard readable instead of piling troops mid-map.
    applyHomeGuardFormation(wave, tc, sideFrontDirection(world, this.side), { world });
    for (const unit of wave) {
      unit.deferredAttack = { target: enemyTc, at: world.time + this.profile.stagingDelay };
    }
    this.attackTimer = world.time < 300
      ? this.profile.earlyAttackInterval : this.profile.lateAttackInterval;
    if (world.sides[this.side]?.team !== world.sides[0]?.team) {
      world.events.push({ side: 0, text: 'Enemy formations are marching on our towns!', tone: 'danger' });
    }
  }
}

export function updateDeferredAiOrders(world) {
  if (isPeaceTime(world)) {
    for (const unit of world.units) unit.deferredAttack = null;
    return;
  }
  for (const unit of world.units) {
    if (!unit.alive || !unit.deferredAttack || world.time < unit.deferredAttack.at) continue;
    const target = unit.deferredAttack.target;
    unit.deferredAttack = null;
    if (target.alive && unit.state !== 'flee') applyAttackOrder([unit], target);
  }
}
