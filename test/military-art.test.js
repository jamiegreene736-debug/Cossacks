import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { artilleryPoseFrames, CAVALRY_STRIDE_FRAMES } from '../js/military-animation.js';
import { BUILDING_TYPES, NATIONS } from '../js/config.js';
import {
  getProductionFrameSlice, MILITARY_ART_ROWS, MILITARY_ART_SPECS,
  FACTION_CHARACTER_ART_SPECS,
  VILLAGER_CARRY_ART_SPECS, VILLAGER_COMBAT_ART_SPEC,
  WOMAN_VILLAGER_ART_SPECS, WOMAN_VILLAGER_CANNON_ART_SPEC,
} from '../js/gfx/art-assets.js';

const MILITARY_BUILDINGS = ['barracks', 'stable', 'foundry'];
const CLASSIC_NATIONS = Object.keys(MILITARY_ART_ROWS);

function readLosslessWebpSize(data) {
  assert.equal(data.subarray(12, 16).toString(), 'VP8L');
  assert.equal(data[20], 0x2f, 'invalid VP8L signature');
  return {
    width: 1 + data[21] + ((data[22] & 0x3f) << 8),
    height: 1 + (data[22] >> 6) + (data[23] << 2) + ((data[24] & 0x0f) << 10),
  };
}

test('every trainable military unit has a production-art sheet', () => {
  const roster = MILITARY_BUILDINGS.flatMap(type => BUILDING_TYPES[type].trains);
  assert.deepEqual([...new Set(roster)].sort(), Object.keys(MILITARY_ART_SPECS).sort());

  for (const type of roster) {
    const spec = MILITARY_ART_SPECS[type];
    assert.equal(spec.ax, spec.w / 2, `${type} must mirror around the visual centre`);
    assert.ok(spec.ay > 0 && spec.ay < spec.h, `${type} needs an in-frame ground anchor`);
    assert.ok(spec.baseRadiusX > 0 && spec.baseRadiusX <= spec.w / 2);
    assert.ok(spec.baseRadiusY > 0 && spec.baseRadiusY < spec.h - spec.ay + 1);
    assert.ok(spec.columns >= (type === 'gun' ? 2 : 4));
    assert.equal(spec.rows, CLASSIC_NATIONS.length);
    if (type === 'gun') {
      assert.equal(spec.sourceW / spec.w, spec.sourceH / spec.h);
      assert.equal(spec.columns, artilleryPoseFrames().length);
    }
  }
});

test('each nation addresses a unique in-range military-art row', () => {
  const nationKeys = CLASSIC_NATIONS;
  assert.deepEqual(Object.keys(MILITARY_ART_ROWS).sort(), nationKeys.sort());
  assert.equal(new Set(Object.values(MILITARY_ART_ROWS)).size, nationKeys.length);

  for (const row of Object.values(MILITARY_ART_ROWS)) {
    for (const spec of Object.values(MILITARY_ART_SPECS)) {
      assert.ok(row >= 0 && row < spec.rows);
    }
  }
});

test('each detailed military pose has an isolated, in-range source bound', () => {
  for (const [type, spec] of Object.entries(MILITARY_ART_SPECS)) {
    if (!spec.frameXBounds) continue;

    for (const nationKey of CLASSIC_NATIONS) {
      const bounds = spec.frameXBounds[nationKey];
      assert.equal(bounds.length, spec.columns, `${type}/${nationKey} needs every pose bounded`);

      for (let frame = 0; frame < bounds.length; frame++) {
        const [sourceX, sourceEndX] = bounds[frame];
        assert.ok(sourceX >= 0 && sourceX < sourceEndX, `${type}/${nationKey}/${frame} has invalid bounds`);
        assert.ok(sourceEndX <= spec.sourceW * spec.columns, `${type}/${nationKey}/${frame} exceeds its sheet`);

        const cellCenter = (frame + 0.5) * spec.sourceW;
        assert.ok(
          sourceX < cellCenter && sourceEndX > cellCenter,
          `${type}/${nationKey}/${frame} must still target its own grid cell`,
        );
      }
    }
  }
});

test('isolated production poses are centered without enlarging their source scale', () => {
  const spec = MILITARY_ART_SPECS.musk;
  const slice = getProductionFrameSlice(spec.sourceW, 2, spec.frameXBounds.england, spec.w);

  assert.equal(slice.sourceX, 837);
  assert.equal(slice.sourceW, 196);
  assert.equal(slice.destW, spec.w * (196 / spec.sourceW));
  assert.equal(slice.destX, (spec.w - slice.destW) / 2);
  assert.ok(slice.destX > 0, 'the detached neighboring attack pose must not fill the march frame');

  assert.deepEqual(getProductionFrameSlice(384, 2, undefined, 44), {
    sourceX: 768,
    sourceW: 384,
    destX: 0,
    destW: 44,
  });
});

test('military art assets are checked-in WebP files with substantial source detail', async () => {
  for (const spec of Object.values(MILITARY_ART_SPECS)) {
    const assetUrl = new URL(`../assets/units/${spec.file}`, import.meta.url);
    const data = await readFile(assetUrl);
    assert.equal(data.subarray(0, 4).toString(), 'RIFF', spec.file);
    assert.equal(data.subarray(8, 12).toString(), 'WEBP', spec.file);
    assert.ok(data.byteLength > 100_000, `${spec.file} unexpectedly lost its source detail`);
    assert.deepEqual(readLosslessWebpSize(data), {
      width: spec.sourceW * spec.columns,
      height: spec.sourceH * spec.rows,
    });
  }
});

test('foot and mounted troops have complete lossless walk sheets', async () => {
  for (const [type, spec] of Object.entries(MILITARY_ART_SPECS)) {
    if (type === 'gun') continue;
    const walk = spec.walk;
    assert.equal(walk.columns, type === 'cav' ? CAVALRY_STRIDE_FRAMES : 6);
    assert.equal(walk.rows, CLASSIC_NATIONS.length);

    const data = await readFile(new URL(`../assets/units/${walk.file}`, import.meta.url));
    assert.equal(data.subarray(0, 4).toString(), 'RIFF', walk.file);
    assert.equal(data.subarray(8, 12).toString(), 'WEBP', walk.file);
    assert.ok(data.byteLength > 500_000, `${walk.file} unexpectedly lost its source detail`);
    assert.deepEqual(readLosslessWebpSize(data), {
      width: walk.sourceW * walk.columns,
      height: walk.sourceH * walk.rows,
    });
  }
});

test('procedural fallbacks retain nation-specific headgear', () => {
  assert.equal(NATIONS.england.headgear, 'tricorn');
  assert.equal(NATIONS.ottoman.headgear, 'turban');
});

test('civilian musket poses provide a detailed nation-specific production sheet', async () => {
  const spec = VILLAGER_COMBAT_ART_SPEC;
  assert.equal(spec.columns, 4, 'ready, advance, fire and reload poses are all required');
  assert.equal(spec.rows, CLASSIC_NATIONS.length);
  const data = await readFile(new URL(`../assets/units/${spec.file}`, import.meta.url));
  assert.equal(data.subarray(0, 4).toString(), 'RIFF');
  assert.equal(data.subarray(8, 12).toString(), 'WEBP');
  assert.ok(data.byteLength > 300_000, 'civilian musket art unexpectedly lost source detail');
  assert.deepEqual(readLosslessWebpSize(data), {
    width: spec.sourceW * spec.columns,
    height: spec.sourceH * spec.rows,
  });
});

test('each nation has detailed firewood and resource carrying walk cycles', async () => {
  assert.deepEqual(Object.keys(VILLAGER_CARRY_ART_SPECS).sort(), [...CLASSIC_NATIONS].sort());

  for (const [nationKey, spec] of Object.entries(VILLAGER_CARRY_ART_SPECS)) {
    assert.equal(spec.columns, 4, `${nationKey} needs a complete four-pose carry cycle`);
    assert.equal(spec.rows, 2, `${nationKey} needs firewood and general-resource rows`);
    const data = await readFile(new URL(`../assets/units/${spec.file}`, import.meta.url));
    assert.equal(data.subarray(0, 4).toString(), 'RIFF', spec.file);
    assert.equal(data.subarray(8, 12).toString(), 'WEBP', spec.file);
    assert.ok(data.byteLength > 500_000, `${spec.file} unexpectedly lost its source detail`);
    assert.deepEqual(readLosslessWebpSize(data), {
      width: spec.sourceW * spec.columns,
      height: spec.sourceH * spec.rows,
    });
  }
});

test('each nation has detailed woman worker poses and a complete cannon sequence', async () => {
  assert.deepEqual(Object.keys(WOMAN_VILLAGER_ART_SPECS).sort(), [...CLASSIC_NATIONS].sort());

  for (const [nationKey, spec] of Object.entries(WOMAN_VILLAGER_ART_SPECS)) {
    assert.equal(spec.columns, 4, `${nationKey} needs idle, walk and construction poses`);
    assert.equal(spec.rows, 1);
    const data = await readFile(new URL(`../assets/units/${spec.file}`, import.meta.url));
    assert.equal(data.subarray(0, 4).toString(), 'RIFF', spec.file);
    assert.equal(data.subarray(8, 12).toString(), 'WEBP', spec.file);
    assert.ok(data.byteLength > 200_000, `${spec.file} unexpectedly lost its source detail`);
    assert.deepEqual(readLosslessWebpSize(data), {
      width: spec.sourceW * spec.columns,
      height: spec.sourceH,
    });
  }

  const cannon = WOMAN_VILLAGER_CANNON_ART_SPEC;
  assert.equal(cannon.columns, 4, 'deploy, aim, fire and reload poses are all required');
  assert.equal(cannon.rows, CLASSIC_NATIONS.length);
  const data = await readFile(new URL(`../assets/units/${cannon.file}`, import.meta.url));
  assert.ok(data.byteLength > 700_000, 'cannon art unexpectedly lost its source detail');
  assert.deepEqual(readLosslessWebpSize(data), {
    width: cannon.sourceW * cannon.columns,
    height: cannon.sourceH * cannon.rows,
  });
});

test('fantasy factions use dedicated complete character sheets instead of historical rows', async () => {
  const expectedRows = { hogwarts: 3, starwars: 10, nightmare_circus: 6 };
  for (const [nation, spec] of Object.entries(FACTION_CHARACTER_ART_SPECS)) {
    assert.equal(spec.columns, { hogwarts: 4, starwars: 32, nightmare_circus: 17 }[nation]);
    assert.equal(spec.rows, expectedRows[nation]);
    assert.ok(Object.keys(spec.unitRows).length >= 5);
    assert.ok(Object.values(spec.unitRows).every(row => row >= 0 && row < spec.rows));
    const data = await readFile(new URL(`../assets/units/${spec.file}`, import.meta.url));
    assert.equal(data.subarray(0, 4).toString(), 'RIFF', spec.file);
    assert.equal(data.subarray(8, 12).toString(), 'WEBP', spec.file);
    assert.ok(data.byteLength > 400_000, `${spec.file} should retain detailed character art`);
    assert.deepEqual(readLosslessWebpSize(data), {
      width: spec.sourceW * spec.columns,
      height: spec.sourceH * spec.rows,
    });
  }
});

test('each Nightmare Circus character owns a high-resolution animation row', () => {
  const spec = FACTION_CHARACTER_ART_SPECS.nightmare_circus;
  assert.equal(spec.sourceW, 256);
  assert.equal(spec.sourceH, 256);
  assert.deepEqual(spec.unitRows, {
    circus_worker: 0,
    pennywise: 1,
    art_clown: 2,
    twisty_clown: 3,
    captain_spaulding: 4,
    killer_klown: 5,
  });
  assert.equal(new Set(Object.values(spec.unitRows)).size, spec.rows);
});

test('registered historical poses keep the complete painting in frame at its native aspect ratio', async () => {
  const { characterBakeBox, getRegisteredCharacterPose } = await import('../js/gfx/character-registration.js');
  const workers = [
    ...Object.values(VILLAGER_CARRY_ART_SPECS),
    ...Object.values(WOMAN_VILLAGER_ART_SPECS),
    VILLAGER_COMBAT_ART_SPEC, WOMAN_VILLAGER_CANNON_ART_SPEC,
    ...['englishVillager', 'ottomanVillager'].map(key =>
      ({ key, rows: 1, columns: 4, sourceW: 384, sourceH: 448 })),
  ];
  const sheets = workers.map(spec => ({
    spec, w: 38, h: 44, ax: 19, ay: 36.5,
    type: /woman/i.test(spec.key) ? 'woman_villager' : 'villager',
  }));
  for (const [type, unit] of Object.entries(MILITARY_ART_SPECS)) {
    if (type === 'gun') continue; // The completed crew atlas uses fixed, ground-registered cells.
    for (const spec of [unit, unit.walk].filter(Boolean)) sheets.push({ ...unit, spec, type });
  }
  for (const { spec, w, h, ax, ay, type } of sheets) {
    for (let row = 0; row < spec.rows; row++) {
      for (let frame = 0; frame < spec.columns; frame++) {
        const p = getRegisteredCharacterPose(spec.key, row, frame, ax, ay);
        const label = `${spec.key} nation/row ${row}, pose ${frame}`;
        assert.ok(p, label);
        assert.ok(p.sourceX >= 0 && p.sourceX + p.sourceW <= spec.sourceW * spec.columns, label);
        assert.ok(p.sourceY >= 0 && p.sourceY + p.sourceH <= spec.sourceH * spec.rows, label);
        const box = characterBakeBox({ ...MILITARY_ART_SPECS[type], ax, ay, w, h }, p);
        assert.ok(p.destX >= box.x && p.destX + p.destW <= box.x + box.w, label);
        assert.ok(p.destY >= box.y && p.destY + p.destH <= box.y + box.h, label);
        assert.ok(Math.abs(p.destW / p.sourceW - p.destH / p.sourceH) < 1e-7, label);
      }
    }
  }
});

test('the Ottoman march keeps boots and hooves registered from ready through every stride', async () => {
  const { getRegisteredCharacterPose } = await import('../js/gfx/character-registration.js');
  for (const spec of [MILITARY_ART_SPECS.musk, MILITARY_ART_SPECS.cav]) {
    const ready = getRegisteredCharacterPose(spec.key, 1, 0, spec.ax, spec.ay);
    for (let frame = 0; frame < spec.walk.columns; frame++) {
      const walk = getRegisteredCharacterPose(spec.walk.key, 1, frame, spec.ax, spec.ay);
      assert.ok(Math.abs(walk.destY + walk.destH - spec.ay) < 1);
      assert.ok(Math.abs(walk.destH - ready.destH) < 2);
    }
  }
});

test('mounted ranks are sized against infantry and keep that scale through a trot', async () => {
  const { getRegisteredCharacterPose } = await import('../js/gfx/character-registration.js');
  for (const row of [0, 1]) {
    const rider = getRegisteredCharacterPose('cavalry', row, 0, 0, 0);
    const foot = getRegisteredCharacterPose('musketeers', row, 0, 0, 0);
    const ratio = rider.destH / foot.destH;
    assert.ok(ratio > 1.36 && ratio < 1.53);
    for (let i = 0; i < CAVALRY_STRIDE_FRAMES; i++) {
      const moving = getRegisteredCharacterPose('cavalryWalk', row, i, 0, 0);
      assert.ok(Math.abs(moving.destH - rider.destH) < rider.destH * 0.06);
    }
  }
});

test('the 288 frontier poses keep both boots and chassis registered across the work and cargo rows', async () => {
  const { getRegisteredCharacterPose } = await import('../js/gfx/character-registration.js');
  const { getFactionCharacterFrameSources } = await import('../js/render.js');
  const spec = FACTION_CHARACTER_ART_SPECS.starwars;
  const used = new Set();
  for (const [type, row] of Object.entries(spec.unitRows)) {
    const idle = getRegisteredCharacterPose(spec.key, row, 0, 0, 0);
    for (const frame of getFactionCharacterFrameSources(type)) {
      const p = getRegisteredCharacterPose(spec.key, row, frame, 0, 0);
      assert.equal(p.destX, idle.destX);
      assert.equal(p.destY, idle.destY);
      assert.equal(p.sourceW, spec.sourceW);
      assert.ok(p.sourceX >= 0 && p.sourceX + p.sourceW <= spec.columns * spec.sourceW);
      assert.ok(p.sourceY >= 0 && p.sourceY + p.sourceH <= spec.rows * spec.sourceH);
      used.add(p.sourceX + ',' + p.sourceY);
    }
  }
  assert.equal(used.size, 288);
});
