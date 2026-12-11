// Shared production-art registry. Buildings, civilians, natural-resource
// clusters, terrain accents and military units use pre-rendered sources; every
// consumer still bakes them into its own one-blit runtime cache.

import { CIRCUS_COLUMNS } from '../circus-animation.js';
import { STARWARS_CELL, STARWARS_COLUMNS, STARWARS_ROWS } from '../starwars-animation.js';
import { CAVALRY_STRIDE_FRAMES } from '../military-animation.js';

const MILITARY_ART_ROWS = Object.freeze({ england: 0, ottoman: 1 });
const VILLAGER_COMBAT_ART_SPEC = Object.freeze({
  key: 'villagerMuskets', file: 'villager-muskets.webp', columns: 4, rows: 2,
  sourceW: 384, sourceH: 512,
});

const VILLAGER_CARRY_ART_SPECS = Object.freeze({
  england: Object.freeze({
    key: 'englishVillagerCarry', file: 'english-villager-carry.webp', columns: 4, rows: 2,
    sourceW: 384, sourceH: 448,
  }),
  ottoman: Object.freeze({
    key: 'ottomanVillagerCarry', file: 'ottoman-villager-carry.webp', columns: 4, rows: 2,
    sourceW: 384, sourceH: 448,
  }),
});

const WOMAN_VILLAGER_ART_SPECS = Object.freeze({
  england: Object.freeze({
    key: 'englishWomanVillager', file: 'english-woman-villager.webp', columns: 4, rows: 1,
    sourceW: 384, sourceH: 448,
  }),
  ottoman: Object.freeze({
    key: 'ottomanWomanVillager', file: 'ottoman-woman-villager.webp', columns: 4, rows: 1,
    sourceW: 384, sourceH: 448,
  }),
});

const WOMAN_VILLAGER_CANNON_ART_SPEC = Object.freeze({
  key: 'womanVillagerCannon', file: 'woman-villager-cannon.webp', columns: 4, rows: 2,
  sourceW: 384, sourceH: 512,
});

const FACTION_CHARACTER_ART_SPECS = Object.freeze({
  hogwarts: Object.freeze({
    key: 'hogwartsMagic', file: 'hogwarts-magic.webp', columns: 4, rows: 3,
    sourceW: 362, sourceH: 362,
    unitRows: Object.freeze({
      wizard_worker: 0, witch_worker: 1,
      wizard_duelist: 0, witch_duelist: 1, broom_rider: 1, moaning_myrtle: 2,
    }),
  }),
  starwars: Object.freeze({
    key: 'starwarsCitizens', file: 'starwars-performers.webp', columns: STARWARS_COLUMNS, rows: STARWARS_ROWS,
    sourceW: STARWARS_CELL, sourceH: STARWARS_CELL,
    unitRows: Object.freeze({
      starwars_mechanic: 0, starwars_robed_villager: 1,
      starwars_sentinel: 2, starwars_blade_guard: 3,
      starwars_skiff_rider: 4, starwars_pulse_cannon: 5,
    }),
  }),
  nightmare_circus: Object.freeze({
    key: 'nightmareClowns', file: 'nightmare-circus-performers.webp', columns: CIRCUS_COLUMNS, rows: 6,
    sourceW: 256, sourceH: 256,
    unitRows: Object.freeze({
      circus_worker: 0, pennywise: 1, art_clown: 2, twisty_clown: 3,
      captain_spaulding: 4, killer_klown: 5,
    }),
  }),
});

const WITCH_BROOM_ART_SPEC = Object.freeze({
  key: 'witchBroomFlight', file: 'witch-broom-flight.webp', columns: 4, rows: 3,
  sourceW: 640, sourceH: 432,
});

const WALK_ART_SPECS = Object.freeze({
  musk: Object.freeze({
    key: 'musketeersWalk', file: 'musketeers-walk.webp', columns: 6, rows: 2,
    sourceW: 256, sourceH: 512,
  }),
  pike: Object.freeze({
    key: 'partisansWalk', file: 'partisans-walk.webp', columns: 6, rows: 2,
    sourceW: 256, sourceH: 512,
  }),
  cav: Object.freeze({
    key: 'cavalryWalk', file: 'cavalry-walk.webp', columns: CAVALRY_STRIDE_FRAMES, rows: 2,
    sourceW: 336, sourceH: 320,
  }),
});

// The production sheets are composed from detailed figures whose weapons and
// strides do not always stay inside the nominal 384 px grid. These exclusive
// x-bounds isolate each complete pose so an adjacent soldier cannot leak into
// the baked frame. Rows are keyed by nation because the silhouettes differ.
const MILITARY_FRAME_X_BOUNDS = Object.freeze({
  musk: Object.freeze({
    england: Object.freeze([[83, 388], [455, 662], [837, 1033], [1100, 1511]]),
    ottoman: Object.freeze([[68, 366], [443, 666], [806, 1018], [1078, 1516]]),
  }),
  pike: Object.freeze({
    england: Object.freeze([[115, 272], [348, 611], [699, 966], [1079, 1503]]),
    ottoman: Object.freeze([[115, 280], [350, 606], [692, 992], [1073, 1514]]),
  }),
});

const MILITARY_ART_SPECS = Object.freeze({
  musk: Object.freeze({
    key: 'musketeers', file: 'musketeers.webp', columns: 4, rows: 2,
    sourceW: 384, sourceH: 512, w: 44, h: 50, ax: 22, ay: 45.5,
    baseRadiusX: 13, baseRadiusY: 2.8,
    frameXBounds: MILITARY_FRAME_X_BOUNDS.musk,
    walk: WALK_ART_SPECS.musk,
  }),
  pike: Object.freeze({
    key: 'partisans', file: 'partisans.webp', columns: 4, rows: 2,
    sourceW: 384, sourceH: 512, w: 44, h: 50, ax: 22, ay: 45.5,
    baseRadiusX: 13, baseRadiusY: 2.8,
    frameXBounds: MILITARY_FRAME_X_BOUNDS.pike,
    walk: WALK_ART_SPECS.pike,
  }),
  cav: Object.freeze({
    key: 'cavalry', file: 'cavalry.webp', columns: 4, rows: 2,
    sourceW: 336, sourceH: 320, w: 60, h: 52, ax: 30, ay: 46.5,
    baseRadiusX: 25, baseRadiusY: 3.6,
    walk: WALK_ART_SPECS.cav,
  }),
  gun: Object.freeze({
    key: 'artillery', file: 'field-artillery.webp', columns: 21, rows: 2,
    sourceW: 336, sourceH: 224, w: 84, h: 56, ax: 42, ay: 49,
    baseRadiusX: 34, baseRadiusY: 4.2,
  }),
});

function getProductionFrameSlice(sourceW, sourceFrame, frameXBounds, destW) {
  const bounds = frameXBounds?.[sourceFrame];
  if (!bounds) {
    return {
      sourceX: sourceFrame * sourceW,
      sourceW,
      destX: 0,
      destW,
    };
  }

  const [sourceX, sourceEndX] = bounds;
  const isolatedSourceW = sourceEndX - sourceX;
  const isolatedDestW = Math.min(destW, destW * (isolatedSourceW / sourceW));
  return {
    sourceX,
    sourceW: isolatedSourceW,
    destX: (destW - isolatedDestW) / 2,
    destW: isolatedDestW,
  };
}

const ART_URLS = Object.freeze({
  pirate_barracks: new URL('../../assets/buildings/pirate-barracks.webp', import.meta.url).href,
  pirate_castle: new URL('../../assets/buildings/pirate-castle.webp', import.meta.url).href,
  pirate_dairy_barn: new URL('../../assets/buildings/pirate-dairy_barn.webp', import.meta.url).href,
  pirate_foundry: new URL('../../assets/buildings/pirate-foundry.webp', import.meta.url).href,
  pirate_house: new URL('../../assets/buildings/pirate-house.webp', import.meta.url).href,
  pirate_lumber_camp: new URL('../../assets/buildings/pirate-lumber_camp.webp', import.meta.url).href,
  pirate_marketplace: new URL('../../assets/buildings/pirate-marketplace.webp', import.meta.url).href,
  pirate_mill: new URL('../../assets/buildings/pirate-mill.webp', import.meta.url).href,
  pirate_mine: new URL('../../assets/buildings/pirate-mine.webp', import.meta.url).href,
  pirate_stable: new URL('../../assets/buildings/pirate-stable.webp', import.meta.url).href,
  pirate_tower: new URL('../../assets/buildings/pirate-tower.webp', import.meta.url).href,
  pirate_town_center: new URL('../../assets/buildings/pirate-town_center.webp', import.meta.url).href,

  universalPrinterShop: new URL('../../assets/buildings/universal-3d-printing-shop.png', import.meta.url).href,
  printedCollectibles: new URL('../../assets/items/printed-collectibles.png', import.meta.url).href,
  englishTownCenter: new URL('../../assets/buildings/english-town-center.png', import.meta.url).href,
  englishGabledHouse: new URL('../../assets/buildings/english-gabled-house.webp?v=village-homes', import.meta.url).href,
  englishAshlarHouse: new URL('../../assets/buildings/english-ashlar-house.webp?v=village-homes', import.meta.url).href,
  ottomanOrielHouse: new URL('../../assets/buildings/ottoman-oriel-house.webp', import.meta.url).href,
  ottomanMerchantHouse: new URL('../../assets/buildings/ottoman-merchant-house.webp', import.meta.url).href,
  englishHouse: new URL('../../assets/buildings/english-house.webp?v=village-homes', import.meta.url).href,
  englishCottage: new URL('../../assets/buildings/english-cottage.webp', import.meta.url).href,
  englishTownhouse: new URL('../../assets/buildings/english-townhouse.webp', import.meta.url).href,
  englishMansion: new URL('../../assets/buildings/english-mansion.webp', import.meta.url).href,
  englishSpookyHouse: new URL('../../assets/buildings/english-spooky-house.webp', import.meta.url).href,
  englishMill: new URL('../../assets/buildings/english-mill.webp', import.meta.url).href,
  englishLumberCamp: new URL('../../assets/buildings/english-lumber-camp.webp', import.meta.url).href,
  englishMine: new URL('../../assets/buildings/english-mine.webp', import.meta.url).href,
  dairyCattle: new URL('../../assets/units/dairy-cattle.webp', import.meta.url).href,
  englishDairyBarn: new URL('../../assets/buildings/english-dairy-yard.webp', import.meta.url).href,
  englishMarketplace: new URL('../../assets/buildings/english-marketplace.webp', import.meta.url).href,
  englishBarracks: new URL('../../assets/buildings/english-barracks.webp?v=regimental-hall', import.meta.url).href,
  englishStable: new URL('../../assets/buildings/english-stable.webp?v=royal-mews', import.meta.url).href,
  englishFoundry: new URL('../../assets/buildings/english-foundry.webp', import.meta.url).href,
  englishTower: new URL('../../assets/buildings/english-tower.webp', import.meta.url).href,
  estateLantern: new URL('../../assets/items/estate-lantern.webp', import.meta.url).href,
  englishCastle: new URL('../../assets/buildings/english-grand-artillery-castle.webp', import.meta.url).href,
  ottomanTownCenter: new URL('../../assets/buildings/ottoman-town-center.webp', import.meta.url).href,
  ottomanHouse: new URL('../../assets/buildings/ottoman-house.webp', import.meta.url).href,
  ottomanMill: new URL('../../assets/buildings/ottoman-mill.webp', import.meta.url).href,
  ottomanLumberCamp: new URL('../../assets/buildings/ottoman-lumber-camp.webp', import.meta.url).href,
  ottomanMine: new URL('../../assets/buildings/ottoman-mine.webp', import.meta.url).href,
  ottomanBarracks: new URL('../../assets/buildings/ottoman-barracks.webp', import.meta.url).href,
  ottomanStable: new URL('../../assets/buildings/ottoman-stable.webp', import.meta.url).href,
  ottomanFoundry: new URL('../../assets/buildings/ottoman-foundry.webp', import.meta.url).href,
  ottomanTower: new URL('../../assets/buildings/ottoman-tower.webp', import.meta.url).href,
  ottomanSchool: new URL('../../assets/buildings/ottoman-school.webp', import.meta.url).href,
  ottomanBath: new URL('../../assets/buildings/ottoman-bath.webp', import.meta.url).href,
  ottomanLanding: new URL('../../assets/buildings/ottoman-landing.webp', import.meta.url).href,
  ottomanCastle: new URL('../../assets/buildings/ottoman-grand-artillery-castle.webp', import.meta.url).href,
  hogwartsTownCenter: new URL('../../assets/buildings/hogwarts-town-center.webp', import.meta.url).href,
  hogwartsHouse: new URL('../../assets/buildings/hogwarts-house.webp', import.meta.url).href,
  hogwartsGabledApothecary: new URL('../../assets/buildings/hogwarts-gabled-apothecary.webp', import.meta.url).href,
  hogwartsTurretHouse: new URL('../../assets/buildings/hogwarts-turret-house.webp', import.meta.url).href,
  hogwartsPrinterShop: new URL('../../assets/buildings/hogwarts-printer-shop.webp', import.meta.url).href,
  hogwartsMill: new URL('../../assets/buildings/hogwarts-mill.webp', import.meta.url).href,
  hogwartsLumberCamp: new URL('../../assets/buildings/hogwarts-lumber-camp.webp', import.meta.url).href,
  hogwartsMine: new URL('../../assets/buildings/hogwarts-mine.webp', import.meta.url).href,
  hogwartsBarracks: new URL('../../assets/buildings/hogwarts-barracks.webp', import.meta.url).href,
  hogwartsStable: new URL('../../assets/buildings/hogwarts-stable.webp', import.meta.url).href,
  hogwartsFoundry: new URL('../../assets/buildings/hogwarts-foundry.webp', import.meta.url).href,
  hogwartsTower: new URL('../../assets/buildings/hogwarts-tower.webp', import.meta.url).href,
  hogwartsCastle: new URL('../../assets/buildings/hogwarts-castle.webp', import.meta.url).href,
  hogwartsGreatHall: new URL('../../assets/buildings/hogwarts-great-hall.webp', import.meta.url).href,
  hogwartsPool: new URL('../../assets/buildings/hogwarts-pool.webp', import.meta.url).href,
  hogwartsBeach: new URL('../../assets/buildings/hogwarts-beach.webp', import.meta.url).href,
  starwarsSchool: new URL('../../assets/buildings/starwars-school.webp?frontier=2', import.meta.url).href,
  starwarsPool: new URL('../../assets/buildings/starwars-pool.webp?frontier=2', import.meta.url).href,
  starwarsBeach: new URL('../../assets/buildings/starwars-beach.webp?frontier=2', import.meta.url).href,
  starwarsPrinterShop: new URL('../../assets/buildings/starwars-printer-shop.webp?frontier=2', import.meta.url).href,
  starwarsTownCenter: new URL('../../assets/buildings/starwars-town-center.webp?frontier=2', import.meta.url).href,
  starwarsHouse: new URL('../../assets/buildings/starwars-house.webp?frontier=2', import.meta.url).href,
  starwarsMill: new URL('../../assets/buildings/starwars-mill.webp?frontier=2', import.meta.url).href,
  starwarsLumberCamp: new URL('../../assets/buildings/starwars-lumber-camp.webp?frontier=2', import.meta.url).href,
  starwarsMine: new URL('../../assets/buildings/starwars-mine.webp?frontier=2', import.meta.url).href,
  starwarsBarracks: new URL('../../assets/buildings/starwars-barracks.webp?frontier=2', import.meta.url).href,
  starwarsStable: new URL('../../assets/buildings/starwars-stable.webp?frontier=2', import.meta.url).href,
  starwarsFoundry: new URL('../../assets/buildings/starwars-foundry.webp?frontier=2', import.meta.url).href,
  starwarsTower: new URL('../../assets/buildings/starwars-tower.webp?frontier=2', import.meta.url).href,
  starwarsCastle: new URL('../../assets/buildings/starwars-castle.webp?frontier=2', import.meta.url).href,
  circusTownCenter: new URL('../../assets/buildings/circus-town-center.webp', import.meta.url).href,
  circusHouse: new URL('../../assets/buildings/circus-house.webp', import.meta.url).href,
  circusMill: new URL('../../assets/buildings/circus-mill.webp', import.meta.url).href,
  circusLumberCamp: new URL('../../assets/buildings/circus-lumber-camp.webp', import.meta.url).href,
  circusMine: new URL('../../assets/buildings/circus-mine.webp', import.meta.url).href,
  circusBarracks: new URL('../../assets/buildings/circus-barracks.webp', import.meta.url).href,
  circusStable: new URL('../../assets/buildings/circus-stable.webp', import.meta.url).href,
  circusFoundry: new URL('../../assets/buildings/circus-foundry.webp', import.meta.url).href,
  circusTower: new URL('../../assets/buildings/circus-tower.webp', import.meta.url).href,
  circusCastle: new URL('../../assets/buildings/circus-castle.webp', import.meta.url).href,
  circusPrinterShop: new URL('../../assets/buildings/circus-printer-shop.webp', import.meta.url).href,
  circusSchool: new URL('../../assets/buildings/circus-school.webp', import.meta.url).href,
  circusPool: new URL('../../assets/buildings/circus-pool.webp', import.meta.url).href,
  circusBeach: new URL('../../assets/buildings/circus-beach.webp', import.meta.url).href,
  circusPark: new URL('../../assets/buildings/circus-park.webp', import.meta.url).href,
  circusPlayground: new URL('../../assets/buildings/circus-playground.webp', import.meta.url).href,
  parkEnglish: new URL('../../assets/buildings/park-english.webp', import.meta.url).href,
  parkEastAsian: new URL('../../assets/buildings/park-east-asian.webp', import.meta.url).href,
  parkTropical: new URL('../../assets/buildings/park-tropical.webp', import.meta.url).href,
  parkOasis: new URL('../../assets/buildings/park-oasis.webp', import.meta.url).href,
  parkAlpine: new URL('../../assets/buildings/park-alpine.webp', import.meta.url).href,
  hogwartsParkEnglish: new URL('../../assets/buildings/hogwarts-park-english.webp', import.meta.url).href,
  hogwartsParkEastAsian: new URL('../../assets/buildings/hogwarts-park-east-asian.webp', import.meta.url).href,
  hogwartsParkTropical: new URL('../../assets/buildings/hogwarts-park-tropical.webp', import.meta.url).href,
  hogwartsParkOasis: new URL('../../assets/buildings/hogwarts-park-oasis.webp', import.meta.url).href,
  hogwartsParkAlpine: new URL('../../assets/buildings/hogwarts-park-alpine.webp', import.meta.url).href,
  hogwartsFoundation: new URL('../../assets/buildings/hogwarts-foundation.webp', import.meta.url).href,
  hogwartsPlayground: new URL('../../assets/buildings/hogwarts-playground.webp', import.meta.url).href,
  hogwartsPlaygroundChildren: new URL('../../assets/units/hogwarts-playground-children.webp', import.meta.url).href,
  worldPlayground: new URL('../../assets/buildings/world-playground.webp', import.meta.url).href,
  englishConstruction: new URL('../../assets/buildings/english-construction.webp', import.meta.url).href,
  englishFortifications: new URL('../../assets/buildings/english-fortifications.webp', import.meta.url).href,
  fortificationMasonry: new URL('../../assets/buildings/fortification-masonry.webp', import.meta.url).href,
  englishFortificationMasonry: new URL('../../assets/buildings/curtain-limestone.webp', import.meta.url).href,
  ottomanFortificationMasonry: new URL('../../assets/buildings/curtain-ashlar.webp', import.meta.url).href,
  fortificationWalkway: new URL('../../assets/buildings/rampart-flagstones.webp', import.meta.url).href,
  gatehouseWatchtower: new URL('../../assets/buildings/gatehouse-watchtower.webp', import.meta.url).href,
  englishGateClosed: new URL('../../assets/buildings/english-gate-closed.png', import.meta.url).href,
  englishFortificationConstruction: new URL('../../assets/buildings/english-fortification-construction.webp', import.meta.url).href,
  ottomanConstruction: new URL('../../assets/buildings/ottoman-construction.webp', import.meta.url).href,
  ottomanFortifications: new URL('../../assets/buildings/ottoman-fortifications.webp', import.meta.url).href,
  ottomanGateClosed: new URL('../../assets/buildings/ottoman-gate-closed.webp', import.meta.url).href,
  ottomanFortificationConstruction: new URL('../../assets/buildings/ottoman-fortification-construction.webp', import.meta.url).href,
  berryBushes: new URL('../../assets/resources/berry-bushes.webp', import.meta.url).href,
  stoneOutcrop: new URL('../../assets/resources/stone-outcrop.webp', import.meta.url).href,
  goldOutcrop: new URL('../../assets/resources/gold-outcrop.webp', import.meta.url).href,
  englishMeadow: new URL('../../assets/terrain/english-meadow.jpg', import.meta.url).href,
  countryVegetation: new URL('../../assets/terrain/country-vegetation.webp', import.meta.url).href,
  countryTrees: new URL('../../assets/terrain/country-trees.webp', import.meta.url).href,
  landscapeAccents: new URL('../../assets/terrain/landscape-accents.webp', import.meta.url).href,
  countryRoad: new URL('../../assets/terrain/country-road.jpg', import.meta.url).href,
  countryWater: new URL('../../assets/terrain/country-water.jpg', import.meta.url).href,
  countrySoil: new URL('../../assets/terrain/country-soil.jpg', import.meta.url).href,
  fieldCrops: new URL('../../assets/terrain/field-crops.webp', import.meta.url).href,
  fieldFurrows: new URL('../../assets/terrain/field-furrows.webp', import.meta.url).href,
  countryStubble: new URL('../../assets/terrain/country-stubble.jpg', import.meta.url).href,
  englishVillager: new URL('../../assets/units/english-villager.webp', import.meta.url).href,
  ottomanVillager: new URL('../../assets/units/ottoman-villager.webp', import.meta.url).href,
  englishVillagerCarry: new URL('../../assets/units/english-villager-carry.webp', import.meta.url).href,
  ottomanVillagerCarry: new URL('../../assets/units/ottoman-villager-carry.webp', import.meta.url).href,
  villagerMuskets: new URL('../../assets/units/villager-muskets.webp', import.meta.url).href,
  englishWomanVillager: new URL('../../assets/units/english-woman-villager.webp', import.meta.url).href,
  ottomanWomanVillager: new URL('../../assets/units/ottoman-woman-villager.webp', import.meta.url).href,
  womanVillagerCannon: new URL('../../assets/units/woman-villager-cannon.webp', import.meta.url).href,
  hogsmeadePlatform: new URL('../../assets/railway/hogsmeade-platform.webp', import.meta.url).href,
  hogsmeadeMasonry: new URL('../../assets/railway/hogsmeade-masonry.webp', import.meta.url).href,
  hogwartsLocomotive: new URL('../../assets/railway/hogwarts-locomotive.webp', import.meta.url).href,
  hogwartsPassengerCoach: new URL('../../assets/railway/passenger-coach.webp', import.meta.url).href,
  hogwartsCoalTender: new URL('../../assets/railway/coal-tender.webp', import.meta.url).href,
  hogwartsWizard: new URL('../../assets/units/hogwarts-wizard.webp', import.meta.url).href,
  hogwartsMagic: new URL('../../assets/units/hogwarts-magic.webp', import.meta.url).href,
  witchBroomFlight: new URL('../../assets/units/witch-broom-flight.webp', import.meta.url).href,
  starwarsCitizens: new URL('../../assets/units/starwars-performers.webp?roster=3', import.meta.url).href,
  nightmareClowns: new URL('../../assets/units/nightmare-circus-performers.webp', import.meta.url).href,
  musketeers: new URL('../../assets/units/musketeers.webp', import.meta.url).href,
  musketeersWalk: new URL('../../assets/units/musketeers-walk.webp', import.meta.url).href,
  partisans: new URL('../../assets/units/partisans.webp', import.meta.url).href,
  partisansWalk: new URL('../../assets/units/partisans-walk.webp', import.meta.url).href,
  cavalry: new URL('../../assets/units/cavalry.webp', import.meta.url).href,
  cavalryWalk: new URL('../../assets/units/cavalry-walk.webp', import.meta.url).href,
  artillery: new URL('../../assets/units/field-artillery.webp', import.meta.url).href,
});

const artImages = new Map();
let preloadPromise = null;

// Trunk contacts in the four repaired 512px tree cells.
export const COUNTRY_TREE_ROOT_X = Object.freeze([268, 256, 264, 252]);
export const COUNTRY_TREE_ROOT_Y = 502;

// The first two photographs end in a vertical cut through live foliage,
// inside their transparent cells. Build the missing crown from a leafy bough
// of the same specimen. Keep the trunk on the placement anchor and keep the
// same 512px atlas cells for scenery, orchards and harvestable woods.
function completeTreeCrowns(image) {
  const size = 512;
  const sheet = document.createElement('canvas');
  sheet.width = size * 4; sheet.height = size;
  const g = sheet.getContext('2d');
  const part = document.createElement('canvas');
  part.width = part.height = size;
  const pg = part.getContext('2d');
  if (!g || !pg) return image;
  g.drawImage(image, size * 2, 0, size * 2, size, size * 2, 0, size * 2, size);
  for (const [frame, trunk, edge, scale] of [[0, 319, 450, 0.89], [1, 274, 383, 1.03]]) {
    const x = frame * size;
    const anchor = frame === 0 ? size / 2 + 8 : size / 2;
    const shift = anchor - trunk;
    const join = edge + shift;
    // The far bough is slightly narrower and lower than its sunward counterpart.
    pg.save();
    pg.translate(anchor, 7); pg.scale(-scale, 0.97);
    pg.drawImage(image, x, 0, size, size, -trunk, 0, size, size);
    pg.restore();
    const enter = pg.createLinearGradient(join - 82, 0, join - 39, 0);
    enter.addColorStop(0, 'transparent'); enter.addColorStop(1, 'black');
    pg.globalCompositeOperation = 'destination-in';
    pg.fillStyle = enter; pg.fillRect(0, 0, size, size);
    g.drawImage(part, x, 0);

    pg.globalCompositeOperation = 'source-over';
    pg.clearRect(0, 0, size, size);
    pg.drawImage(image, x, 0, size, size, shift, 0, size, size);
    const fade = pg.createLinearGradient(join - 30, 0, join - 2, 0);
    fade.addColorStop(0, 'black'); fade.addColorStop(1, 'transparent');
    pg.globalCompositeOperation = 'destination-in';
    pg.fillStyle = fade; pg.fillRect(0, 0, size, size);
    g.drawImage(part, x, 0);
    pg.globalCompositeOperation = 'source-over';
    pg.clearRect(0, 0, size, size);
  }
  part.width = part.height = 1;
  return sheet;
}

const ART_BACKUP_URLS = Object.freeze({
  englishBarracks: new URL('../../assets/buildings/english-barracks-small.png', import.meta.url).href,
  englishStable: new URL('../../assets/buildings/english-cavalry-stable-small.png', import.meta.url).href,
});

function loadArtImage(key, url, backupUrl = ART_BACKUP_URLS[key]) {
  return new Promise(resolve => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      artImages.set(key, key === 'countryTrees' ? completeTreeCrowns(image) : image);
      resolve(true);
    };
    image.onerror = () => {
      if (backupUrl) {
        resolve(loadArtImage(key, backupUrl, null));
        return;
      }
      console.warn(`Production art could not be loaded (${key}); using the procedural fallback.`);
      resolve(false);
    };
    image.src = url;
  });
}

function preloadProductionArt() {
  if (preloadPromise) return preloadPromise;
  if (typeof Image === 'undefined') return Promise.resolve({ loaded: 0, failed: 0 });

  preloadPromise = Promise.all(
    Object.entries(ART_URLS).map(([key, url]) => loadArtImage(key, url)),
  ).then(results => ({
    loaded: results.filter(Boolean).length,
    failed: results.filter(result => !result).length,
  }));
  return preloadPromise;
}

function getProductionArt(key) {
  return artImages.get(key) || null;
}

export {
  MILITARY_ART_ROWS,
  MILITARY_ART_SPECS,
  VILLAGER_COMBAT_ART_SPEC,
  VILLAGER_CARRY_ART_SPECS,
  WOMAN_VILLAGER_ART_SPECS,
  WOMAN_VILLAGER_CANNON_ART_SPEC,
  FACTION_CHARACTER_ART_SPECS,
  WITCH_BROOM_ART_SPEC,
  getProductionFrameSlice,
  preloadProductionArt,
  getProductionArt,
};
