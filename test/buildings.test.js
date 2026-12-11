import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';

import { BUILDING_TYPES } from '../js/config.js';
import {
  bdConstructionArtFrame, BUILDING_HUMAN_REFERENCE_HEIGHT,
  getBuildingConstructionArtWidth, getBuildingPresentation, getFortificationConstructionStage,
  getFortificationMasonryDetailProfile, getFortificationRenderProfile,
  getProductionBuildingVisibleSize, getFortificationStampLayerProfile,
  getHogwartsBuildingFacing, getHogwartsBuildingGroundProfile,
  quantizeFortificationVisualOrientation,
  usesFixedFortificationFrameArt,
} from '../js/gfx/buildings.js';
import { MILITARY_ART_SPECS } from '../js/gfx/art-assets.js';

const BUILT_STRUCTURE_TYPES = Object.keys(BUILDING_TYPES).filter(type => type !== 'farm');

test('Hogwarts entrance registration follows the saved facade through camera turns', () => {
  const variants = [0, 1, 2].map(visualVariant => ({ type: 'house', id: 9, visualVariant }));
  const profiles = variants.map(building => getHogwartsBuildingGroundProfile(building));
  assert.equal(new Set(profiles.map(profile => profile.doorX)).size, 3);
  // Legacy buildings selected their facade from the id.
  assert.equal(getHogwartsBuildingGroundProfile({ type: 'house', id: 5 }), profiles[2]);
  for (const profile of profiles) {
    assert.ok(Math.abs(profile.doorX) <= profile.width / 2);
    assert.ok(Math.abs(profile.doorY) <= profile.depth / 2);
    assert.ok(profile.top < -profile.depth);
  }
  const turn = Math.PI / 2;
  for (let n = 0; n < 4; n++) {
    assert.equal(getHogwartsBuildingFacing('house', turn, n * turn),
      getHogwartsBuildingFacing('house', 0, (n + 1) * turn));
  }
  assert.equal(getHogwartsBuildingFacing('house', 0, 2 * turn), -1);
  assert.equal(getHogwartsBuildingGroundProfile('wall'), null);
});

test('high-resolution observatory keeps its local crop and displayed size', () => {
  const original = getProductionBuildingVisibleSize('tower', 'hogwarts', 378, 465);
  const restored = getProductionBuildingVisibleSize('tower', 'hogwarts', 756, 930);
  assert.deepEqual(restored.sourceRect, { x: 10, y: 16, width: 530, height: 900 });
  assert.equal(restored.height, original.height);
  assert.equal(restored.width, original.width);
});

test('every completed structure has footprint-derived art and paving metrics', () => {
  for (const type of BUILT_STRUCTURE_TYPES) {
    const def = BUILDING_TYPES[type];
    const presentation = getBuildingPresentation(type);

    assert.ok(presentation, `${type} should have a presentation profile`);
    assert.ok(presentation.artWidth > def.w, `${type} art should include roof overhang`);
    assert.ok(presentation.apronRx >= def.radius, `${type} paving should surround its footprint`);
    assert.ok(presentation.apronRy >= def.h * 0.45, `${type} paving should remain visible in depth`);
  }
});

test('building silhouettes preserve the settlement scale hierarchy', () => {
  const width = type => getBuildingPresentation(type).displayArtWidth;

  assert.ok(width('town_center') > width('stable'));
  assert.ok(width('stable') > width('barracks'));
  assert.ok(width('foundry') > width('barracks'));
  assert.ok(width('stable') > width('mill') * 1.5);
  assert.ok(width('stable') > width('lumber_camp') * 1.5);
  assert.ok(width('barracks') > width('house') * 1.7);
  assert.ok(width('tower') < width('house') * 1.2);
  assert.ok(width('gate') > width('wall'));
});

test('displayed architecture remains decisively larger than human-scale units', () => {
  const infantryWidth = Math.max(MILITARY_ART_SPECS.musk.w, MILITARY_ART_SPECS.pike.w);
  // Short 2 m fillers are intentionally half-module; full curtain and civic
  // architecture must still read larger than a soldier.
  const architecturalTypes = BUILT_STRUCTURE_TYPES.filter(
    type => !BUILDING_TYPES[type].fortification && !BUILDING_TYPES[type].wallAttachment,
  );

  for (const type of architecturalTypes) {
    const presentation = getBuildingPresentation(type);
    assert.ok(
      presentation.displayArtWidth >= infantryWidth * 2,
      `${type} should read at no less than twice an infantryman's width`,
    );
    assert.ok(presentation.visualScale >= 1.25, `${type} should use the architectural scale tier`);
  }
  assert.ok(
    getBuildingPresentation('wall_short').displayArtWidth >= infantryWidth,
    'short wall modules should still read at least as wide as an infantryman',
  );
  for (const type of ['wall', 'wall_short', 'gate', 'wall_stairs']) {
    for (const nation of ['england', 'ottoman', 'starwars', 'hogwarts']) {
      assert.equal(getBuildingPresentation(type, undefined, nation).visualScale, 1,
        'the draw transform must preserve the world-space sockets and walkable deck');
    }
  }

  assert.ok(BUILDING_TYPES.town_center.visualScale > BUILDING_TYPES.house.visualScale);
});

test('Hogwarts and StarWars buildings use role-specific presentation scale', () => {
  for (const nation of ['hogwarts', 'starwars']) {
    const townCenter = getBuildingPresentation('town_center', undefined, nation);
    const castle = getBuildingPresentation('castle', undefined, nation);
    const house = getBuildingPresentation('house', undefined, nation);
    const tower = getBuildingPresentation('tower', undefined, nation);
    const defaultTownCenter = getBuildingPresentation('town_center');
    const defaultTower = getBuildingPresentation('tower');

    assert.ok(townCenter.visualScale < defaultTownCenter.visualScale);
    if (nation === 'hogwarts') assert.ok(townCenter.displayArtWidth < defaultTownCenter.displayArtWidth);
    else assert.equal(townCenter.displayArtWidth, townCenter.groundRadius * 2);
    assert.ok(townCenter.displayArtWidth > house.displayArtWidth * 2);
    assert.ok(castle.displayArtWidth > townCenter.displayArtWidth);
    assert.equal(tower.visualScale, defaultTower.visualScale);
    assert.ok(tower.visualScale > house.visualScale);
  }
});

test('themed production silhouettes preserve human-readable architectural proportions', () => {
  const hogwarts = {
    house: getProductionBuildingVisibleSize('house', 'hogwarts', 335, 424),
    tower: getProductionBuildingVisibleSize('tower', 'hogwarts', 378, 465),
    townCenter: getProductionBuildingVisibleSize('town_center', 'hogwarts', 531, 705),
    stable: getProductionBuildingVisibleSize('stable', 'hogwarts', 380, 451),
    castle: getProductionBuildingVisibleSize('castle', 'hogwarts', 1448, 1086),
  };
  const starwars = {
    house: getProductionBuildingVisibleSize('house', 'starwars', 720, 560),
    tower: getProductionBuildingVisibleSize('tower', 'starwars', 720, 560),
    townCenter: getProductionBuildingVisibleSize('town_center', 'starwars', 720, 560),
    stable: getProductionBuildingVisibleSize('stable', 'starwars', 720, 560),
    castle: getProductionBuildingVisibleSize('castle', 'starwars', 720, 560),
  };

  for (const [nation, sizes] of Object.entries({ hogwarts, starwars })) {
    assert.ok(sizes.house.height >= 85, `${nation} housing should exceed a human-scale unit`);
    assert.ok(sizes.tower.height > sizes.house.height * 1.1, `${nation} tower should rise above housing`);
    assert.ok(sizes.stable.width > sizes.house.width * 1.5, `${nation} stable should span more than housing`);
    assert.ok(sizes.townCenter.width > sizes.stable.width * 1.05, `${nation} civic core should dominate a stable`);
    assert.ok(sizes.castle.width > sizes.townCenter.width * 1.55, `${nation} fortress should dominate the civic core`);
  }
});

test('production buildings enforce role-based human height floors across every faction', () => {
  const smallestFactionBuildings = [
    ['england', 'house', 1024, 1024],
    ['ottoman', 'house', 1278, 1230],
    ['hogwarts', 'house', 335, 424],
    ['starwars', 'house', 720, 560],
    ['nightmare_circus', 'house', 350, 439],
    ['hogwarts', 'tower', 378, 465],
    ['starwars', 'barracks', 720, 560],
    ['nightmare_circus', 'barracks', 391, 437],
    ['hogwarts', 'castle', 1448, 1086],
    ['nightmare_circus', 'castle', 380, 461],
  ];

  for (const [nation, type, naturalWidth, naturalHeight] of smallestFactionBuildings) {
    const presentation = getBuildingPresentation(type, undefined, nation);
    const visible = getProductionBuildingVisibleSize(type, nation, naturalWidth, naturalHeight);
    assert.ok(
      visible.height >= presentation.minimumDisplayHeight,
      `${nation} ${type} should stand at least ${presentation.minimumHumanHeights} people high`,
    );
    assert.ok(
      visible.humanHeightRatio >= presentation.minimumHumanHeights,
      `${nation} ${type} should report its enforced human-height ratio`,
    );
    assert.equal(
      presentation.minimumDisplayHeight,
      presentation.minimumHumanHeights * BUILDING_HUMAN_REFERENCE_HEIGHT,
    );
  }
});

test('StarWars village buildings stay proportional to human-scale soldiers', () => {
  const expectedHumanHeights = {
    town_center: 5.55,
    house: 3.45,
    mill: 3.55,
    lumber_camp: 3.55,
    mine: 3.55,
    barracks: 4.15,
    stable: 4.15,
    foundry: 4.25,
    tower: 5.15,
    castle: 8.60,
  };

  for (const [type, minimumHumanHeights] of Object.entries(expectedHumanHeights)) {
    const presentation = getBuildingPresentation(type, undefined, 'starwars');
    const visible = getProductionBuildingVisibleSize(type, 'starwars', 720, 560);

    assert.equal(presentation.minimumHumanHeights, minimumHumanHeights);
    assert.ok(
      visible.humanHeightRatio >= minimumHumanHeights - 0.001,
      `starwars ${type} should keep soldiers visibly smaller than the building`,
    );
  }

  const house = getProductionBuildingVisibleSize('house', 'starwars', 720, 560);
  const barracks = getProductionBuildingVisibleSize('barracks', 'starwars', 720, 560);
  const townCenter = getProductionBuildingVisibleSize('town_center', 'starwars', 720, 560);
  assert.ok(house.height > BUILDING_HUMAN_REFERENCE_HEIGHT * 3.4);
  assert.ok(barracks.height > house.height * 1.15);
  assert.ok(townCenter.height > barracks.height * 1.20);
});

test('construction art uses the completed building geometry instead of a fixed global minimum', () => {
  const cases = [
    ['england', 'house', 1024, 1024],
    ['hogwarts', 'tower', 378, 465],
    ['starwars', 'house', 720, 560],
    ['nightmare_circus', 'barracks', 391, 437],
  ];

  for (const [nation, type, naturalWidth, naturalHeight] of cases) {
    const presentation = getBuildingPresentation(type, undefined, nation);
    const visible = getProductionBuildingVisibleSize(type, nation, naturalWidth, naturalHeight);
    const constructionDisplayWidth = getBuildingConstructionArtWidth(
      type,
      nation,
      naturalWidth,
      naturalHeight,
    ) * presentation.visualScale;
    assert.ok(
      constructionDisplayWidth >= visible.width,
      `${nation} ${type} construction should cover the finished silhouette`,
    );
    assert.ok(
      constructionDisplayWidth <= visible.width * 1.16,
      `${nation} ${type} construction should not dwarf its finished silhouette`,
    );
  }
});

test('frontier meshes keep their full silhouettes and their architectural hierarchy', () => {
  const tower = getProductionBuildingVisibleSize('tower', 'starwars', 339, 940);
  const house = getProductionBuildingVisibleSize('house', 'starwars', 894, 940);
  const hall = getProductionBuildingVisibleSize('town_center', 'starwars', 940, 838);
  const castle = getProductionBuildingVisibleSize('castle', 'starwars', 1320, 1294);
  assert.deepEqual(tower.sourceRect, { x: 0, y: 0, width: 339, height: 940 });
  assert.ok(tower.width < house.width);
  assert.ok(house.height < hall.height * 0.6);
  assert.ok(tower.height > hall.height * 1.2);
  assert.ok(castle.height > tower.height && castle.width > hall.width * 1.55);
});

test('the Hogwarts castle uses its full cutout and meets the lane at its lowest tread', () => {
  const castle = getProductionBuildingVisibleSize('castle', 'hogwarts', 1448, 1086);
  const registration = getHogwartsBuildingGroundProfile('castle');
  assert.deepEqual(castle.sourceRect, { x: 0, y: 0, width: 1448, height: 1086 });
  assert.ok(castle.width > 360 && castle.height < 280, 'the keep fits the existing village footprint');
  assert.ok(castle.height > castle.minimumDisplayHeight);
  const pixelsPerUnit = castle.sourceRect.width / castle.width;
  assert.equal(Math.round(724 + registration.doorX * pixelsPerUnit), 414);
  assert.equal(Math.round((registration.doorY - registration.top) * pixelsPerUnit), 1039);
});

test('Hogwarts mine source trimming removes detached cut-off fragments', () => {
  const mine = getProductionBuildingVisibleSize('mine', 'hogwarts', 379, 487);

  assert.deepEqual(mine.sourceRect, { x: 14, y: 20, width: 310, height: 402 });
  assert.ok(mine.sourceRect.width < 326, 'right-side severed architecture should be cropped out');
  assert.ok(mine.sourceRect.y + mine.sourceRect.height < 435, 'bottom severed fragment should be cropped out');
  assert.ok(mine.width > 120, 'trimmed mine should keep a substantial village-scale footprint');
  assert.ok(mine.height > mine.minimumDisplayHeight, 'trimmed mine should still read as a building');
  assert.ok(mine.humanHeightRatio > 3, 'trimmed mine should still stand several people high');
});

test('production construction art advances continuously through four authored stages', () => {
  assert.deepEqual(bdConstructionArtFrame(-1), { from: 0, to: 1, mix: 0 });
  assert.deepEqual(bdConstructionArtFrame(1), { from: 3, to: 3, mix: 0 });

  const firstHandoff = bdConstructionArtFrame(0.25);
  assert.equal(firstHandoff.from, 1);
  assert.equal(firstHandoff.to, 2);
  assert.equal(firstHandoff.mix, 0);

  const blend = bdConstructionArtFrame(0.49);
  assert.equal(blend.from, 1);
  assert.equal(blend.to, 2);
  assert.ok(blend.mix > 0 && blend.mix < 1);
});

test('wall construction starts as a surveyed trench before masonry and scaffold rise', () => {
  assert.deepEqual(getFortificationConstructionStage(0), {
    length: 0, height: 0, scaffold: 0, crown: 0,
  });

  const footing = getFortificationConstructionStage(0.10);
  assert.ok(footing.length > 0 && footing.length < 0.5);
  assert.equal(footing.height, 0);
  assert.ok(footing.scaffold > 0 && footing.scaffold < 0.2);

  const masonry = getFortificationConstructionStage(0.50);
  assert.equal(masonry.length, 1);
  assert.ok(masonry.height > 0.5 && masonry.height < 0.6);
  assert.equal(masonry.scaffold, 1);
  assert.equal(masonry.crown, 0);

  assert.deepEqual(getFortificationConstructionStage(1), {
    length: 1, height: 1, scaffold: 1, crown: 1,
  });
});

test('freehand walls bypass fixed frames while snapped orientations can use them', () => {
  assert.equal(usesFixedFortificationFrameArt({ orientation: 'horizontal' }), true);
  assert.equal(usesFixedFortificationFrameArt({ orientation: 'diagonal' }), true);
  assert.equal(usesFixedFortificationFrameArt({ orientation: 0 }), false);
  assert.equal(usesFixedFortificationFrameArt({ orientation: Math.PI / 7 }), false);
});

test('connected wall frames expose only the two ends of the complete run', () => {
  const left = {
    type: 'wall', x: 0, y: 0, orientation: 'horizontal',
    side: 0, alive: true, complete: true,
  };
  const right = {
    ...left, x: BUILDING_TYPES.wall.w,
  };
  const world = { buildings: [left, right] };

  const leftProfile = getFortificationRenderProfile(left, world);
  assert.deepEqual(leftProfile.joinedEnds, [false, true]);
  assert.equal(leftProfile.useProductionFrame, false);
  assert.equal(leftProfile.interiorSide, 1);
  assert.equal(leftProfile.nation, 'england');
  assert.equal(leftProfile.connectedWall, true);
  assert.equal(leftProfile.pieceId, 'end');
  assert.ok(leftProfile.topology);
  assert.equal(typeof leftProfile.worldUvAlong, 'number');

  const rightProfile = getFortificationRenderProfile(right, world);
  assert.deepEqual(rightProfile.joinedEnds, [true, false]);
  assert.equal(rightProfile.useProductionFrame, false);
  assert.equal(rightProfile.connectedWall, true);
  assert.equal(rightProfile.pieceId, 'end');

  assert.equal(getFortificationRenderProfile(left, { buildings: [left] }).useProductionFrame, false);
  const ottomanProfile = getFortificationRenderProfile(left, {
    buildings: [left],
    sides: [{ nation: 'ottoman' }],
  });
  assert.equal(ottomanProfile.useProductionFrame, false);
  assert.equal(ottomanProfile.nation, 'ottoman');
});

test('fortification visuals preserve the gameplay socket axis', () => {
  for (const angle of [-2.7319274, -0.52, -0.04, 0.413, 2.4181237]) {
    assert.ok(Math.abs(quantizeFortificationVisualOrientation(angle) - angle) <= 0.0000005);
  }
});

test('connected wall stamps cannot overpaint neighboring modules with background layers', () => {
  assert.deepEqual(getFortificationStampLayerProfile('wall', [false, false]), {
    drawGrounding: true,
    drawSilhouetteLining: true,
  });
  assert.deepEqual(getFortificationStampLayerProfile('wall', [false, true]), {
    drawGrounding: false,
    drawSilhouetteLining: false,
  });
  assert.deepEqual(getFortificationStampLayerProfile('wall_short', [true, true]), {
    drawGrounding: false,
    drawSilhouetteLining: false,
  });
  assert.deepEqual(getFortificationStampLayerProfile('gate', [true, true]), {
    drawGrounding: false,
    drawSilhouetteLining: false,
  });
});

test('connected wall bodies keep nominal length so joints do not double-paint', async () => {
  const source = await readFile(new URL('../js/gfx/buildings.js', import.meta.url), 'utf8');
  const paintStart = source.indexOf('function bdPaintFortification(');
  const paintEnd = source.indexOf('/* ---------------------------------------------------------------------------\n   9. BAKE AND CACHE');
  assert.ok(paintStart >= 0 && paintEnd > paintStart);
  const paint = source.slice(paintStart, paintEnd);
  assert.match(paint, /const halfLength = nominalHalfLength;/);
  assert.match(paint, /crownSeam/);
  assert.match(paint, /masonryHalfLength \+ crownSeam/);
});

test('detailed wall masonry keeps curved, gate and stair attachment contracts explicit', () => {
  const openRun = getFortificationMasonryDetailProfile('wall', [false, false]);
  const connectedRun = getFortificationMasonryDetailProfile('wall', [true, false]);
  const gate = getFortificationMasonryDetailProfile('gate');

  assert.equal(openRun.supportsCurvedRuns, true);
  assert.equal(openRun.supportsGateAttachment, true);
  assert.equal(openRun.supportsStairAttachment, true);
  assert.deepEqual(openRun.exposedEnds, [true, true]);
  assert.deepEqual(connectedRun.exposedEnds, [false, true]);
  assert.ok(openRun.reliefBlocks >= 20);
  assert.equal(openRun.hasBatteredPlinth, true);
  assert.equal(openRun.hasPbrLayering, true);
  assert.ok(openRun.jointOcclusion > 0.9);

  assert.equal(gate.supportsGateAttachment, true);
  assert.equal(gate.supportsStairAttachment, false);
  assert.ok(gate.faceCourses > openRun.faceCourses);
});

test('wall crown coping joints declare a finite spacing before use', async () => {
  // Regression: an undefined `capWidth` threw once the parapet stage began,
  // making the completed wall vanish and freezing the frame loop.
  const source = await readFile(new URL('../js/gfx/buildings.js', import.meta.url), 'utf8');
  const crownStart = source.indexOf('function bdFortWallCrown(');
  const crownEnd = source.indexOf('export function getFortificationConstructionStage');
  assert.ok(crownStart >= 0 && crownEnd > crownStart);
  const crown = source.slice(crownStart, crownEnd);
  assert.match(crown, /const capWidth\s*=\s*[0-9]+(?:\.[0-9]+)?\s*;/);
  assert.match(crown, /joint\s*\+=\s*capWidth/);
  assert.ok(
    crown.indexOf('const capWidth') < crown.indexOf('joint += capWidth'),
    'capWidth must be defined before the parapet joint loop',
  );
});

test('the closed gate uses a substantial transparent production render', async () => {
  const url = new URL('../assets/buildings/english-gate-closed.png', import.meta.url);
  const [metadata, header] = await Promise.all([stat(url), readFile(url)]);
  assert.ok(metadata.size > 1_000_000, 'closed-gate source should retain high-resolution masonry detail');
  assert.deepEqual([...header.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(header[25], 6, 'closed-gate source must preserve an RGBA transparency channel');
});

test('curved walls use a substantial high-resolution masonry material', async () => {
  const sources = [
    ['fortification-masonry.webp', 500_000],
    ['fortification-walkway.webp', 450_000],
  ];
  for (const [file, minimumBytes] of sources) {
    const url = new URL(`../assets/buildings/${file}`, import.meta.url);
    const [metadata, header] = await Promise.all([stat(url), readFile(url)]);
    assert.ok(metadata.size > minimumBytes, `${file} should retain weathered source detail`);
    assert.equal(header.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(header.subarray(8, 12).toString('ascii'), 'WEBP');
  }
});

test('both nations ship substantial high-resolution fortification masonry', async () => {
  for (const nation of ['english', 'ottoman']) {
    const url = new URL(
      `../assets/buildings/${nation}-fortification-masonry.png`,
      import.meta.url,
    );
    const [metadata, bytes] = await Promise.all([stat(url), readFile(url)]);
    assert.ok(metadata.size > 750_000, `${nation} masonry should retain gameplay detail`);
    assert.deepEqual([...bytes.subarray(1, 4)], [80, 78, 71]);
  }
});
