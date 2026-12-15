// Static game data for the 18th-century settlement skirmish.

import { WALL_BODY_WIDTH, GATE_BODY_WIDTH, WALL_STAIR_GEOMETRY } from './fortification-dimensions.js';

export const WORLD = { w: 9600, h: 6000 };
export const UNIT_MAP_MARGIN = 30;
export const SIM_STEP = 1 / 30;
export const MAX_POPULATION = 1200;

export const RESOURCE_KEYS = ['food', 'wood', 'gold', 'stone'];
export const STARTING_RESOURCES = { food: 240, wood: 320, gold: 120, stone: 120 };

export const PRINTABLE_MODELS = Object.freeze({
  trex: Object.freeze({
    label: 'T-Rex', icon: '🦖', cost: Object.freeze({ wood: 20, gold: 10 }),
    printTime: 5, color: '#df6845',
  }),
  stegosaurus: Object.freeze({
    label: 'Stegosaurus', icon: '◆', cost: Object.freeze({ wood: 16, gold: 8 }),
    printTime: 4.2, color: '#73ad5b',
  }),
  robot: Object.freeze({
    label: 'Friendly Robot', icon: '◉', cost: Object.freeze({ wood: 14, gold: 12 }),
    printTime: 3.8, color: '#54a6cd',
  }),
  rocket: Object.freeze({
    label: 'Retro Rocket', icon: '▲', cost: Object.freeze({ wood: 12, gold: 16 }),
    printTime: 4.5, color: '#d8dde2',
  }),
});

const PLAYER_TEAM_ID = 0;
const RIVAL_TEAM_ID = 1;

export const TEAM_START_SLOTS = Object.freeze({
  player: Object.freeze([
    Object.freeze({ x: 1920, y: 0.50 }),
    Object.freeze({ x: 3130, y: 0.21 }),
    Object.freeze({ x: 3130, y: 0.79 }),
  ]),
  rival: Object.freeze([
    Object.freeze({ x: WORLD.w - 1920, y: 0.50 }),
    Object.freeze({ x: WORLD.w - 3130, y: 0.79 }),
    Object.freeze({ x: WORLD.w - 3130, y: 0.21 }),
  ]),
});

export function defaultStartPositionForSlot(team, slot) {
  const rival = team === RIVAL_TEAM_ID;
  const starts = rival ? TEAM_START_SLOTS.rival : TEAM_START_SLOTS.player;
  const start = starts[slot] || {
    x: rival ? WORLD.w - 1920 : 1920,
    y: Math.min(0.86, 0.20 + slot * 0.16),
  };
  return { x: start.x, y: WORLD.h * start.y };
}

function legacyTeamForSideIndex(sideIndex) {
  return sideIndex % 2 === 0 ? PLAYER_TEAM_ID : RIVAL_TEAM_ID;
}

export function defaultStartPositionForSide(sides, sideIndex) {
  const side = sides?.[sideIndex];
  const team = Number.isInteger(side?.team) ? side.team : legacyTeamForSideIndex(sideIndex);
  const slot = (sides || []).slice(0, sideIndex).filter((previousSide, previousIndex) => {
    const previousTeam = Number.isInteger(previousSide?.team)
      ? previousSide.team : legacyTeamForSideIndex(previousIndex);
    return previousTeam === team;
  }).length;
  return defaultStartPositionForSlot(team, slot);
}

const EVEN_PRODUCTION_BATCH = Object.freeze({ barracks: 4, stable: 2, foundry: 1 });
const EVEN_PRODUCTION_QUEUE_LIMIT = 8;

// Difficulty changes the commander's decisions, never combat stats, production
// cost, training speed or starting resources.
export const DEFAULT_CPU_DIFFICULTY = 'hard';
export const CPU_DIFFICULTIES = {
  low: {
    name: 'Low',
    summary: 'A patient rival with a smaller economy and lighter attacks.',
    ai: {
      planningInterval: 1.75,
      villagerTarget: 14,
      villagerQueueLimit: 1,
      builderCount: 2,
      houseBuffer: 12,
      houseLimit: 20,
      farmWorkerRatio: 5,
      towerLimit: 1,
      buildAt: {
        lumber_camp: 4, mill: 6, barracks: 8, mine: 10,
        stable: 12, foundry: 14, tower: 14, castle: 14,
      },
      productionQueueLimit: EVEN_PRODUCTION_QUEUE_LIMIT,
      productionBatch: EVEN_PRODUCTION_BATCH,
      cavalryFallbackTime: 320,
      firstAttackDelay: 160,
      defenseRadius: 560,
      defenseLimit: 60,
      earlyWaveUntil: 270,
      earlyWaveMinimum: 14,
      lateWaveMinimum: 24,
      waveFraction: 0.55,
      maxWaveSize: 100,
      waveRetryDelay: 20,
      earlyAttackInterval: 76,
      lateAttackInterval: 60,
      stagingDelay: 11,
    },
  },
  medium: {
    name: 'Medium',
    summary: 'A balanced rival that expands steadily and attacks in measured waves.',
    ai: {
      planningInterval: 1.25,
      villagerTarget: 18,
      villagerQueueLimit: 2,
      builderCount: 3,
      houseBuffer: 15,
      houseLimit: 24,
      farmWorkerRatio: 4,
      towerLimit: 2,
      buildAt: {
        lumber_camp: 3, mill: 5, barracks: 6, mine: 8,
        stable: 10, foundry: 14, tower: 15, castle: 17,
      },
      productionQueueLimit: EVEN_PRODUCTION_QUEUE_LIMIT,
      productionBatch: EVEN_PRODUCTION_BATCH,
      cavalryFallbackTime: 280,
      firstAttackDelay: 125,
      defenseRadius: 640,
      defenseLimit: 90,
      earlyWaveUntil: 255,
      earlyWaveMinimum: 20,
      lateWaveMinimum: 32,
      waveFraction: 0.7,
      maxWaveSize: 170,
      waveRetryDelay: 16,
      earlyAttackInterval: 62,
      lateAttackInterval: 48,
      stagingDelay: 9,
    },
  },
  hard: {
    name: 'Hard',
    summary: 'The original relentless rival with rapid growth and massed assaults.',
    ai: {
      planningInterval: 1,
      villagerTarget: 22,
      villagerQueueLimit: 2,
      builderCount: 4,
      houseBuffer: 18,
      houseLimit: 29,
      farmWorkerRatio: 4,
      towerLimit: 2,
      buildAt: {
        lumber_camp: 3, mill: 4, barracks: 5, mine: 6,
        stable: 9, foundry: 13, tower: 12, castle: 20,
      },
      productionQueueLimit: EVEN_PRODUCTION_QUEUE_LIMIT,
      productionBatch: EVEN_PRODUCTION_BATCH,
      cavalryFallbackTime: 240,
      firstAttackDelay: 92,
      defenseRadius: 720,
      defenseLimit: 120,
      earlyWaveUntil: 240,
      earlyWaveMinimum: 24,
      lateWaveMinimum: 40,
      waveFraction: 0.8,
      maxWaveSize: 240,
      waveRetryDelay: 12,
      earlyAttackInterval: 52,
      lateAttackInterval: 38,
      stagingDelay: 8,
    },
  },
};

export function normalizeCpuDifficulty(value, fallback = DEFAULT_CPU_DIFFICULTY) {
  const normalized = typeof value === 'string' ? value.toLowerCase() : '';
  if (CPU_DIFFICULTIES[normalized]) return normalized;
  return CPU_DIFFICULTIES[fallback] ? fallback : DEFAULT_CPU_DIFFICULTY;
}

export const NATIONS = {
  england: {
    name: 'England', adjective: 'English',
    coat: '#b33a38', trim: '#f0e7d0', skin: '#e0ad82', roof: '#536274',
    headgear: 'tricorn',
    blurb: 'Field Foot Guards, Royal Lancers and Lion Bombards alongside the regular army.',
    mults: {},
  },
  ottoman: {
    name: 'Ottoman Empire', adjective: 'Ottoman',
    coat: '#2f7768', trim: '#d7b64b', skin: '#c99669', roof: '#397466',
    headgear: 'turban',
    blurb: 'A balanced 1700s realm with the same economy and troop strength as every side.',
    mults: {},
  },
  hogwarts: {
    name: 'Hogwarts', adjective: 'Hogwarts', playable: false,
    coat: '#243b68', trim: '#d9b84f', skin: '#d7ad8c', roof: '#313845',
    headgear: 'wizard_hat',
    blurb: 'An allied school of witchcraft and wizardry protected by ancient magic.',
    mults: {},
  },
  starwars: {
    name: 'StarWars', adjective: 'StarWars', playable: false,
    coat: '#233d63', trim: '#66d9ff', skin: '#d9aa82', roof: '#5b6473',
    headgear: 'visor',
    blurb: 'An allied galactic frontier town of moisture engineers, robed travelers, and luminous defenders.',
    mults: {},
  },
  pirates: {
    name: 'Undead Pirate Empire', adjective: 'Undead Pirate', playable: false,
    coat: '#163835', trim: '#79ffd4', skin: '#e5d4af', roof: '#315654', headgear: 'tricorn',
    blurb: 'The drowned fleet sails across the river and raises fallen foes to join its crew.',
    mults: {},
  },
  nightmare_circus: {
    name: 'Nightmare Circus', adjective: 'Nightmare Circus', playable: false,
    coat: '#7f151d', trim: '#d6c7a5', skin: '#c9a184', roof: '#241e24',
    headgear: 'clown',
    blurb: 'A hostile carnival whose tents produce a curated legion of creepy clowns.',
    mults: {},
  },
};

// Distances are world pixels and times are seconds. Costs are deliberately
// generous: the economy should support Cossacks-sized armies, not a 200-pop cap.
export const UNIT_TYPES = {
  villager: {
    label: 'Villager', short: 'Villager', hp: 38, speed: 54, radius: 5,
    worker: true,
    // Civilian militia only fire when explicitly ordered. Their shorter range,
    // slower reload, lower accuracy and lower damage keep trained musketeers
    // decisively superior in every sustained fight.
    range: 160, acquire: 0, reload: 6, dmg: 5, acc: 0.27,
    meleeDmg: 2, meleeRate: 1.5, chase: 0,
    cost: { food: 50 }, trainTime: 6, pop: 1,
  },
  woman_villager: {
    label: 'Women Villagers', short: 'Woman Villager', hp: 38, speed: 52, radius: 5,
    // Women share the full economy/construction role while their explicit
    // combat order wheels out a compact falconet. The projectile owns the
    // soldier-only lethal rule; these baseline numbers cover buildings and
    // other civilians without turning the cannon into an area wipe.
    worker: true, cannonWorker: true,
    range: 390, minRange: 60, acquire: 0, reload: 11, dmg: 12, acc: 1,
    meleeDmg: 2, meleeRate: 1.5, chase: 0,
    cost: { food: 75, wood: 25, gold: 15 }, trainTime: 8, pop: 1,
  },
  wizard_worker: {
    label: 'Wizards', short: 'Wizard', hp: 38, speed: 54, radius: 5,
    worker: true, projectileKind: 'arcane',
    range: 160, acquire: 0, reload: 6, dmg: 5, acc: 0.27,
    meleeDmg: 2, meleeRate: 1.5, chase: 0,
    cost: { food: 50 }, trainTime: 6, pop: 1,
  },
  witch_worker: {
    label: 'Witches', short: 'Witch', hp: 38, speed: 54, radius: 5,
    worker: true, projectileKind: 'arcane',
    range: 160, acquire: 0, reload: 6, dmg: 5, acc: 0.27,
    meleeDmg: 2, meleeRate: 1.5, chase: 0,
    cost: { food: 50 }, trainTime: 6, pop: 1,
  },
  circus_worker: {
    label: 'Circus Hands', short: 'Circus Hand', hp: 38, speed: 54, radius: 5,
    worker: true,
    range: 160, acquire: 0, reload: 6, dmg: 5, acc: 0.27,
    meleeDmg: 2, meleeRate: 1.5, chase: 0,
    cost: { food: 50 }, trainTime: 6, pop: 1,
  },
  starwars_mechanic: {
    label: 'StarWars Mechanics', short: 'Mechanic', hp: 38, speed: 54, radius: 5,
    worker: true, projectileKind: 'plasma',
    range: 160, acquire: 0, reload: 6, dmg: 5, acc: 0.27,
    meleeDmg: 2, meleeRate: 1.5, chase: 0,
    cost: { food: 50 }, trainTime: 6, pop: 1,
  },
  starwars_robed_villager: {
    label: 'StarWars Villagers', short: 'Robed Villager', hp: 38, speed: 54, radius: 5,
    worker: true, projectileKind: 'plasma',
    range: 160, acquire: 0, reload: 6, dmg: 5, acc: 0.27,
    meleeDmg: 2, meleeRate: 1.5, chase: 0,
    cost: { food: 50 }, trainTime: 6, pop: 1,
  },
  musk: {
    label: 'Musketeers', short: 'Musketeer', hp: 34, speed: 46, radius: 5,
    range: 190, acquire: 275, reload: 4.2, dmg: 11, acc: 0.4,
    meleeDmg: 4, meleeRate: 1.3, chase: 0,
    cost: { food: 28, gold: 18 }, trainTime: 3.2, pop: 1,
  },
  pike: {
    label: 'Polearm Guards', short: 'Guard', hp: 48, speed: 45, radius: 5,
    range: 0, acquire: 210, reload: 0, dmg: 0, acc: 0,
    meleeDmg: 10, meleeRate: 1.05, chase: 160,
    cost: { food: 24, wood: 16 }, trainTime: 2.8, pop: 1,
  },
  cav: {
    label: 'Cavalry', short: 'Cavalryman', hp: 68, speed: 108, radius: 7,
    range: 0, acquire: 340, reload: 0, dmg: 0, acc: 0,
    meleeDmg: 12, meleeRate: 0.92, chase: 260,
    cost: { food: 55, gold: 44 }, trainTime: 5.5, pop: 2,
  },
  gun: {
    label: 'Cannon', short: 'Cannon', hp: 90, speed: 27, radius: 11,
    range: 670, minRange: 105, acquire: 730, reload: 9.5, dmg: 48, acc: 1,
    meleeDmg: 2, meleeRate: 1.6, chase: 0, splash: 34,
    cost: { wood: 70, gold: 105 }, trainTime: 12, pop: 5,
  },
  foot_guard: {
    label: 'Foot Guards', short: 'Foot Guard', combatRole: 'musk',
    description: 'Armored infantry with accurate volleys and a strong close attack.',
    hp: 53, speed: 43, radius: 5, range: 205, acquire: 285, reload: 4.6, dmg: 14, acc: .53,
    meleeDmg: 8, meleeRate: 1.12, chase: 0,
    cost: { food: 44, gold: 34 }, trainTime: 5, pop: 2,
  },
  royal_lancer: {
    label: 'Royal Lancers', short: 'Royal Lancer', combatRole: 'cav',
    description: 'Fast shock cavalry with a powerful first charge. Vulnerable to formed squares.',
    hp: 84, speed: 121, radius: 8, range: 0, acquire: 355, reload: 0, dmg: 0, acc: 0,
    meleeDmg: 17, meleeRate: 1.14, chase: 300,
    cost: { food: 78, gold: 72 }, trainTime: 8, pop: 3,
  },
  lion_bombard: {
    label: 'Lion Bombards', short: 'Lion Bombard', combatRole: 'gun',
    description: 'Slow heavy artillery with a wider impact area and a long reload.',
    hp: 125, speed: 22, radius: 12, range: 740, minRange: 135, acquire: 795,
    reload: 12, dmg: 68, acc: 1, splash: 49, meleeDmg: 2, meleeRate: 1.8, chase: 0,
    cost: { wood: 125, gold: 170 }, trainTime: 18, pop: 7,
  },
  wizard_duelist: {
    label: 'Wizard Duelists', short: 'Wizard Duelist', hp: 34, speed: 46, radius: 5,
    projectileKind: 'arcane', range: 190, acquire: 275, reload: 4.2, dmg: 11, acc: 0.4,
    meleeDmg: 4, meleeRate: 1.3, chase: 0,
    cost: { food: 28, gold: 18 }, trainTime: 3.2, pop: 1,
  },
  witch_duelist: {
    label: 'Witch Duelists', short: 'Witch Duelist', hp: 48, speed: 45, radius: 5,
    projectileKind: 'arcane', range: 0, acquire: 210, reload: 0, dmg: 0, acc: 0,
    meleeDmg: 10, meleeRate: 1.05, chase: 160,
    cost: { food: 24, wood: 16 }, trainTime: 2.8, pop: 1,
  },
  broom_rider: {
    label: 'Broom Riders', short: 'Broom Rider', hp: 68, speed: 108, radius: 7,
    projectileKind: 'arcane', range: 0, acquire: 340, reload: 0, dmg: 0, acc: 0,
    meleeDmg: 12, meleeRate: 0.92, chase: 260,
    cost: { food: 55, gold: 44 }, trainTime: 5.5, pop: 2,
  },
  moaning_myrtle: {
    label: 'Moaning Myrtles', short: 'Moaning Myrtle', hp: 90, speed: 27, radius: 11,
    projectileKind: 'spectral', range: 670, minRange: 105, acquire: 730,
    reload: 9.5, dmg: 48, acc: 1, splash: 34,
    meleeDmg: 2, meleeRate: 1.6, chase: 0,
    cost: { wood: 70, gold: 105 }, trainTime: 12, pop: 5,
  },
  pennywise: {
    label: 'Pennywises', short: 'Pennywise', hp: 68, speed: 108, radius: 7,
    range: 0, acquire: 340, reload: 0, dmg: 0, acc: 0,
    meleeDmg: 12, meleeRate: 0.92, chase: 260,
    cost: { food: 55, gold: 44 }, trainTime: 5.5, pop: 2,
  },
  art_clown: {
    label: 'Art Clowns', short: 'Art the Clown', hp: 48, speed: 45, radius: 5,
    range: 0, acquire: 210, reload: 0, dmg: 0, acc: 0,
    meleeDmg: 10, meleeRate: 1.05, chase: 160,
    cost: { food: 24, wood: 16 }, trainTime: 2.8, pop: 1,
  },
  twisty_clown: {
    label: 'Twisty Clowns', short: 'Twisty', hp: 48, speed: 45, radius: 5,
    range: 0, acquire: 210, reload: 0, dmg: 0, acc: 0,
    meleeDmg: 10, meleeRate: 1.05, chase: 160,
    cost: { food: 24, wood: 16 }, trainTime: 2.8, pop: 1,
  },
  captain_spaulding: {
    label: 'Captain Spauldings', short: 'Captain Spaulding', hp: 34, speed: 46, radius: 5,
    projectileKind: 'nightmare', range: 190, acquire: 275, reload: 4.2, dmg: 11, acc: 0.4,
    meleeDmg: 4, meleeRate: 1.3, chase: 0,
    cost: { food: 28, gold: 18 }, trainTime: 3.2, pop: 1,
  },
  killer_klown: {
    label: 'Killer Klowns', short: 'Killer Klown', hp: 90, speed: 27, radius: 11,
    projectileKind: 'cotton_candy', range: 670, minRange: 105, acquire: 730,
    reload: 9.5, dmg: 48, acc: 1, splash: 34,
    meleeDmg: 2, meleeRate: 1.6, chase: 0,
    cost: { wood: 70, gold: 105 }, trainTime: 12, pop: 5,
  },
  deckhand: {
    label: 'Undead Deckhands', short: 'Undead Deckhand', hp: 38, speed: 54, radius: 5,
    worker: true, projectileKind: 'balefire', range: 160, acquire: 0, reload: 6, dmg: 5, acc: .27,
    meleeDmg: 2, meleeRate: 1.5, chase: 0, cost: { food: 50 }, trainTime: 6, pop: 1,
  },
  skeleton_pirate: {
    label: 'Skeleton Pirates', short: 'Skeleton Pirate', hp: 36, speed: 51, radius: 5,
    range: 0, acquire: 210, reload: 0, dmg: 0, acc: 0, meleeDmg: 8, meleeRate: 1, chase: 175,
    cost: { food: 18, wood: 12 }, trainTime: 2.6, pop: 1,
  },
  cursed_musketeer: {
    label: 'Cursed Musketeers', short: 'Cursed Musketeer', hp: 34, speed: 46, radius: 5,
    projectileKind: 'balefire', range: 190, acquire: 275, reload: 4.2, dmg: 11, acc: .4,
    meleeDmg: 4, meleeRate: 1.3, chase: 0, cost: { food: 28, gold: 18 }, trainTime: 3.2, pop: 1,
  },
  pirate_captain: {
    label: 'Pirate Captains', short: 'Pirate Captain', hp: 88, speed: 48, radius: 6,
    range: 0, acquire: 225, reload: 0, dmg: 0, acc: 0, meleeDmg: 15, meleeRate: 1.15, chase: 190,
    cost: { food: 60, gold: 65 }, trainTime: 9, pop: 3,
  },
  undead_cavalry: {
    label: 'Undead Cavalry', short: 'Undead Cavalry', hp: 68, speed: 108, radius: 7,
    range: 0, acquire: 340, reload: 0, dmg: 0, acc: 0, meleeDmg: 12, meleeRate: .92, chase: 260,
    cost: { food: 55, gold: 44 }, trainTime: 5.5, pop: 2,
  },
  siege_crab: {
    label: 'Giant Siege Crabs', short: 'Giant Siege Crab', hp: 185, speed: 34, radius: 13,
    range: 0, acquire: 300, reload: 0, dmg: 0, acc: 0, meleeDmg: 19, meleeRate: 1.6, chase: 280,
    cost: { food: 60, wood: 50, gold: 60 }, trainTime: 12, pop: 5,
  },
  phantom_ship: {
    label: 'Phantom Ships', short: 'Phantom Ship', hp: 108, speed: 44, radius: 13,
    projectileKind: 'broadside', range: 490, minRange: 75, acquire: 545, reload: 8, dmg: 43,
    acc: .92, splash: 34, meleeDmg: 3, meleeRate: 1.6, chase: 0,
    cost: { wood: 100, gold: 105 }, trainTime: 16, pop: 6,
  },
  kraken: {
    label: 'Krakens', short: 'The Kraken', hp: 460, speed: 39, radius: 15,
    range: 0, acquire: 390, reload: 0, dmg: 0, acc: 0, meleeDmg: 42, meleeRate: 1.9, chase: 390,
    cost: { food: 150, gold: 160 }, trainTime: 25, pop: 10,
  },
  starwars_sentinel: {
    label: 'StarWars Sentinels', short: 'Sentinel', hp: 34, speed: 46, radius: 5,
    projectileKind: 'plasma', range: 190, acquire: 275, reload: 4.2, dmg: 11, acc: 0.4,
    meleeDmg: 4, meleeRate: 1.3, chase: 0,
    cost: { food: 28, gold: 18 }, trainTime: 3.2, pop: 1,
  },
  starwars_blade_guard: {
    label: 'StarWars Blade Guards', short: 'Blade Guard', hp: 48, speed: 45, radius: 5,
    range: 0, acquire: 210, reload: 0, dmg: 0, acc: 0,
    meleeDmg: 10, meleeRate: 1.05, chase: 160,
    cost: { food: 24, wood: 16 }, trainTime: 2.8, pop: 1,
  },
  starwars_skiff_rider: {
    label: 'StarWars Skiff Riders', short: 'Skiff Rider', hp: 68, speed: 108, radius: 7,
    projectileKind: 'plasma', range: 0, acquire: 340, reload: 0, dmg: 0, acc: 0,
    meleeDmg: 12, meleeRate: 0.92, chase: 260,
    cost: { food: 55, gold: 44 }, trainTime: 5.5, pop: 2,
  },
  starwars_pulse_cannon: {
    label: 'StarWars Pulse Cannons', short: 'Pulse Cannon', hp: 90, speed: 27, radius: 11,
    projectileKind: 'ion', range: 670, minRange: 105, acquire: 730,
    reload: 9.5, dmg: 48, acc: 1, splash: 34,
    meleeDmg: 2, meleeRate: 1.6, chase: 0,
    cost: { wood: 70, gold: 105 }, trainTime: 12, pop: 5,
  },
};

export const CHEESE_BATCH = Object.freeze({ food: 255, seconds: 10 });

export const BUILDING_TYPES = {
  town_center: {
    label: 'Town Center', description: 'Heart of the settlement. Trains villagers and accepts every carried resource.',
    w: 132, h: 104, radius: 70, visualScale: 1.35, hp: 3200, buildTime: 0,
    cost: {}, popCap: 40, trains: ['villager', 'woman_villager'], hotkey: 'T',
  },
  house: {
    label: 'House',
    description: '+40 population capacity. A home for local families.',
    w: 62, h: 52, radius: 34, visualScale: 1.28, hp: 650, buildTime: 9,
    cost: { wood: 70 }, popCap: 40, hotkey: 'H',
  },
  english_cottage: {
    label: 'Country Cottage',
    description: '+40 population capacity. Limewashed rural stone cottage beneath hand-laid thatch.',
    w: 66, h: 54, radius: 36, visualScale: 1.28, hp: 650, buildTime: 9,
    cost: { wood: 70 }, popCap: 40, hotkey: 'V',
    buildNations: ['england'], housingChoice: true,
  },
  english_townhouse: {
    label: 'Brick Townhouse',
    description: '+40 population capacity. Tall Georgian town house with gauged brickwork and sash windows.',
    w: 76, h: 62, radius: 42, visualScale: 1.28, hp: 700, buildTime: 10,
    cost: { wood: 80, stone: 10 }, popCap: 40, hotkey: 'R',
    buildNations: ['england'], housingChoice: true,
  },
  english_mansion: {
    label: 'Palladian Manor',
    description: '+40 population capacity. Symmetrical early-Georgian country manor in classical ashlar.',
    w: 106, h: 84, radius: 58, visualScale: 1.26, hp: 850, buildTime: 12,
    cost: { wood: 100, stone: 35 }, popCap: 40, hotkey: 'Q',
    buildNations: ['england'], housingChoice: true,
  },
  spooky_house: {
    label: 'Spooky House',
    description: '+40 population capacity. Weathered Georgian Gothick villa with battlements, pinnacles and tracery.',
    w: 92, h: 78, radius: 52, visualScale: 1.28, hp: 760, buildTime: 11,
    cost: { wood: 90, stone: 25 }, popCap: 40, hotkey: 'Z',
    buildNations: ['england'], housingChoice: true,
  },
  farm: {
    label: 'Field', description: 'A cultivated plot attached to a completed Mill. Villagers work within its crop rows.',
    w: 108, h: 82, radius: 52, visualScale: 1, hp: 420, buildTime: 7,
    cost: { wood: 55 }, resource: 'food', amount: 5000, hotkey: 'F',
  },
  mill: {
    label: 'Mill', description: 'Accepts food, anchors up to eight fields, and boosts nearby food gathering by 20%.',
    w: 70, h: 60, radius: 38, visualScale: 1.25, hp: 900, buildTime: 11,
    cost: { wood: 120 }, boost: 'food', hotkey: 'M',
  },
  dairy_barn: {
    label: 'Dairy Barn',
    description: `Cows supply milk for cheese. Each finished batch adds ${CHEESE_BATCH.food} food every ${CHEESE_BATCH.seconds} seconds automatically.`,
    w: 116, h: 88, radius: 62, visualScale: 1.26, hp: 1250, buildTime: 18,
    cost: { wood: 240, stone: 60 }, buildNations: ['england'],
  },
  lumber_camp: {
    label: 'Lumber Camp', description: 'Accepts wood, employs woodcutters, and boosts nearby wood gathering by 20%.',
    w: 72, h: 58, radius: 39, visualScale: 1.28, hp: 900, buildTime: 10,
    cost: { wood: 105 }, boost: 'wood', workResources: ['wood'], hotkey: 'L',
  },
  mine: {
    label: 'Mining Camp', description: 'Accepts gold and stone, employs miners, and boosts nearby mineral gathering.',
    w: 74, h: 58, radius: 40, visualScale: 1.26, hp: 950, buildTime: 12,
    cost: { wood: 110, stone: 20 }, boost: 'mineral', workResources: ['gold', 'stone'], hotkey: 'N',
  },
  marketplace: {
    label: 'Marketplace',
    description: 'English market house where merchants trade one stockpiled resource for another.',
    w: 118, h: 86, radius: 64, visualScale: 1.26, hp: 1450, buildTime: 14,
    cost: { wood: 180, stone: 60 }, buildNations: ['england'], market: true, hotkey: 'K',
  },
  barracks: {
    label: 'Barracks', description: 'Trains musketeers and pikemen in large batches.',
    w: 104, h: 76, radius: 56, visualScale: 1.26, hp: 1700, buildTime: 15,
    cost: { wood: 220, stone: 40 }, trains: ['musk', 'pike'], hotkey: 'B',
  },
  stable: {
    label: 'Stable', description: 'Trains fast shock cavalry.',
    w: 112, h: 78, radius: 60, visualScale: 1.26, hp: 1650, buildTime: 17,
    cost: { wood: 280, gold: 70 }, trains: ['cav'], hotkey: 'S',
  },
  foundry: {
    label: 'Artillery Foundry', description: 'Builds long-range cannon.',
    w: 116, h: 84, radius: 62, visualScale: 1.26, hp: 1900, buildTime: 20,
    cost: { wood: 320, gold: 150, stone: 90 }, trains: ['gun'], hotkey: 'A',
  },
  printer_shop: {
    label: '3D Printing Shop',
    description: 'A universal maker workshop that prints collectible dinosaurs, robots, and rockets.',
    w: 124, h: 92, radius: 68, visualScale: 1.30, hp: 1650, buildTime: 18,
    cost: { wood: 260, gold: 140, stone: 60 },
    printable: true, peacefulCivic: true, hotkey: 'I',
  },
  hogwarts_station_constructor: {
    label: 'Hogwarts Station Blueprint',
    description: 'A villager-placed constructor that unfolds into a complete Hogwarts Express station.',
    w: 64, h: 48, radius: 38, visualScale: 1.25, hp: 520, buildTime: 9,
    cost: { wood: 120, gold: 80, stone: 50 },
    stationConstructor: true, peacefulCivic: true, buildNations: ['england', 'hogwarts'], hotkey: 'E',
  },
  hogwarts_station: {
    label: 'Hogwarts Express Station',
    description: 'Red-brick Victorian station with platform, canopy, lamps, signage, and a train ready to depart.',
    w: 292, h: 150, radius: 152, visualScale: 1.25, hp: 3200, buildTime: 0,
    cost: {}, station: true, peacefulCivic: true, generatedOnly: true,
  },
  hogwarts_track: {
    label: 'Hogwarts Rail Segment',
    description: 'Modular rail bed that snaps to the station or another completed rail segment.',
    w: 96, h: 22, radius: 50, visualScale: 1.25, hp: 430, buildTime: 5,
    cost: { wood: 30, stone: 20 }, rail: true, peacefulCivic: true, hotkey: 'T',
  },
  tower: {
    label: 'Watch Tower', description: 'A garrisoned defensive gun position.',
    w: 52, h: 52, radius: 29, visualScale: 1.28, hp: 1400, buildTime: 14,
    cost: { wood: 130, stone: 180 },
    attack: 14, range: 320, reload: 4.0, accuracy: 0.78, hotkey: 'W',
  },
  castle: {
    label: 'Grand Artillery Castle',
    description: 'A bastioned late-game fortress that fires cannon volleys and musters every military arm.',
    w: 216, h: 168, radius: 118, visualScale: 1.25, hp: 8500, buildTime: 52,
    cost: { wood: 900, gold: 650, stone: 1400 },
    trains: ['musk', 'pike', 'cav', 'gun'],
    attackKind: 'cannon', attack: 30, splash: 30, volley: 3,
    range: 590, reload: 8.5, hotkey: 'C',
  },
  school: {
    label: 'Great Hall School', description: 'A grand allied school where magical residents study together.',
    w: 132, h: 92, radius: 70, visualScale: 1.34, hp: 2400, buildTime: 22,
    cost: { wood: 260, stone: 420 }, hotkey: 'D',
  },
  pool: {
    label: 'Enchanted Pool', description: 'A carved-stone bath and swimming pool for the allied settlement.',
    w: 118, h: 88, radius: 64, visualScale: 1.25, hp: 1700, buildTime: 18,
    cost: { wood: 140, stone: 260 }, hotkey: 'O',
  },
  beach: {
    label: 'Black Lake Beach', description: 'A lakeside beach, dock and boathouse for peaceful recreation.',
    w: 138, h: 96, radius: 74, visualScale: 1.25, hp: 1500, buildTime: 16,
    cost: { wood: 180, stone: 80 }, hotkey: 'J',
  },
  park: {
    label: 'World Park', description: 'A peaceful park whose regional design follows the selected world country.',
    w: 156, h: 112, radius: 82, visualScale: 1.25, hp: 999999, buildTime: 13,
    cost: { wood: 90, stone: 30 }, peacefulCivic: true, variants: 5, hotkey: 'P',
  },
  playground: {
    label: 'Inclusive Playground',
    description: 'A protected civic playground where wizard boys and girls play as non-combatants.',
    w: 158, h: 116, radius: 84, visualScale: 1.25, hp: 999999, buildTime: 13,
    cost: { wood: 110, stone: 20 }, peacefulCivic: true, hotkey: 'Y',
  },
  wall: {
    label: 'Stone Wall',
    description: '4 m rubble curtain with a walkable terreplein that blocks troops and musket fire.',
    w: 88, h: WALL_BODY_WIDTH, radius: 51, visualScale: 1.32, hp: 1250, buildTime: 7,
    cost: { stone: 25 }, fortification: true, blocksUnits: true, hotkey: 'U',
    wallModule: 'straight_4m',
  },
  wall_short: {
    label: 'Short Stone Wall',
    description: '2 m rubble filler for tight corners, gate flanks and uneven curtain runs.',
    w: 44, h: WALL_BODY_WIDTH, radius: 33, visualScale: 1.32, hp: 700, buildTime: 4,
    cost: { stone: 14 }, fortification: true, blocksUnits: true, hotkey: 'J',
    wallModule: 'straight_2m',
  },
  gate: {
    label: 'Stone Gate',
    description: 'Place at a wall end or over a completed full wall to fit a gate into the curtain. Select the finished gate to open or close it.',
    w: 104, h: GATE_BODY_WIDTH, radius: 59, visualScale: 1.32, hp: 1650, buildTime: 10,
    cost: { wood: 20, stone: 45 }, fortification: true, gate: true, hotkey: 'G',
    wallModule: 'gate',
  },
  wall_stairs: {
    label: 'Stone Staircase',
    description: 'All units can climb these steps and form ranks on connected walls and gates. When the walk fills, units wait at the foot of the stairs.',
    w: WALL_STAIR_GEOMETRY.width, h: WALL_STAIR_GEOMETRY.run, radius: 37, visualScale: 1.05, hp: 760, buildTime: 9,
    cost: { wood: 15, stone: 55 }, wallAttachment: true, hotkey: 'X',
    wallModule: 'ramp',
  },
};

export function canNationBuildBuilding(nation, buildingType) {
  const def = BUILDING_TYPES[buildingType];
  if (!def) return false;
  if (def.generatedOnly) return false;
  if (!def.buildNations) return true;
  return def.buildNations.includes(nation);
}

const DEFAULT_TRAINING_ROSTER = Object.freeze({
  town_center: Object.freeze(['villager', 'woman_villager']),
  barracks: Object.freeze(['musk', 'pike']),
  stable: Object.freeze(['cav']),
  foundry: Object.freeze(['gun']),
  castle: Object.freeze(['musk', 'pike', 'cav', 'gun']),
});

export const NATION_TRAINING_ROSTERS = Object.freeze({
  england: Object.freeze({
    ...DEFAULT_TRAINING_ROSTER,
    barracks: Object.freeze(['musk', 'pike', 'foot_guard']),
    stable: Object.freeze(['cav', 'royal_lancer']),
    foundry: Object.freeze(['gun', 'lion_bombard']),
    castle: Object.freeze([...DEFAULT_TRAINING_ROSTER.castle, 'foot_guard', 'royal_lancer', 'lion_bombard']),
  }),
  pirates: Object.freeze({
    town_center: Object.freeze(['deckhand']),
    barracks: Object.freeze(['skeleton_pirate', 'cursed_musketeer', 'pirate_captain']),
    stable: Object.freeze(['undead_cavalry']),
    foundry: Object.freeze(['siege_crab', 'phantom_ship']),
    castle: Object.freeze(['kraken', 'phantom_ship', 'pirate_captain']),
  }),
  hogwarts: Object.freeze({
    town_center: Object.freeze(['wizard_worker', 'witch_worker', 'moaning_myrtle']),
    barracks: Object.freeze(['wizard_duelist', 'witch_duelist']),
    stable: Object.freeze(['broom_rider']),
    foundry: Object.freeze(['moaning_myrtle']),
    castle: Object.freeze(['wizard_duelist', 'witch_duelist', 'broom_rider', 'moaning_myrtle']),
  }),
  starwars: Object.freeze({
    town_center: Object.freeze(['starwars_mechanic', 'starwars_robed_villager']),
    barracks: Object.freeze(['starwars_sentinel', 'starwars_blade_guard']),
    stable: Object.freeze(['starwars_skiff_rider']),
    foundry: Object.freeze(['starwars_pulse_cannon']),
    castle: Object.freeze([
      'starwars_sentinel', 'starwars_blade_guard', 'starwars_skiff_rider',
      'starwars_pulse_cannon',
    ]),
  }),
  nightmare_circus: Object.freeze({
    town_center: Object.freeze(['circus_worker']),
    barracks: Object.freeze(['pennywise', 'art_clown', 'twisty_clown']),
    stable: Object.freeze(['pennywise']),
    foundry: Object.freeze(['captain_spaulding', 'killer_klown']),
    castle: Object.freeze([
      'pennywise', 'art_clown', 'twisty_clown', 'captain_spaulding', 'killer_klown',
    ]),
  }),
});

export function getTrainableUnitTypes(nation, buildingType) {
  return NATION_TRAINING_ROSTERS[nation]?.[buildingType]
    || DEFAULT_TRAINING_ROSTER[buildingType]
    || BUILDING_TYPES[buildingType]?.trains
    || [];
}

export const GATHER_RATES = { food: 8.5, wood: 7.5, gold: 5.8, stone: 5.2 };

export const PIKE_VS_CAV = 2.8;
export const CAV_CHARGE_BONUS = 1.8;
export const SQUARE_VS_CAV = 0.35;
