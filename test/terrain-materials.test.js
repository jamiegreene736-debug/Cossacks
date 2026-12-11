import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { buildStream, buildRoadPath, findFord, createTerrainTreeIndex, drawTerrainTree } from '../js/gfx/terrain.js';

const TERRAIN_JPEGS = [
  'country-road.jpg',
  'country-soil.jpg',
  'country-stubble.jpg',
  'country-water.jpg',
  'english-meadow.jpg',
];

function readJpegSize(data) {
  assert.equal(data[0], 0xff);
  assert.equal(data[1], 0xd8);
  let offset = 2;
  while (offset + 8 < data.length) {
    if (data[offset] !== 0xff) { offset++; continue; }
    const marker = data[offset + 1];
    if (marker === 0xd8 || marker === 0xd9) { offset += 2; continue; }
    const length = data.readUInt16BE(offset + 2);
    if (marker >= 0xc0 && marker <= 0xc3) {
      return {
        width: data.readUInt16BE(offset + 7),
        height: data.readUInt16BE(offset + 5),
      };
    }
    offset += 2 + length;
  }
  throw new Error('JPEG size marker not found');
}

test('landscape material sources retain full-resolution surface detail', async () => {
  for (const filename of TERRAIN_JPEGS) {
    const data = await readFile(new URL(`../assets/terrain/${filename}`, import.meta.url));
    assert.ok(data.byteLength > 200_000, `${filename} unexpectedly lost source detail`);
    assert.deepEqual(readJpegSize(data), { width: 1024, height: 1024 }, filename);
  }
});

test('terrain keeps photographic material detail through inspection zoom', async () => {
  const source = await readFile(new URL('../js/gfx/terrain.js', import.meta.url), 'utf8');

  assert.match(source, /const TERRAIN_SCALE = 1\.5;/);
  assert.match(source, /function setPatternNativeScale\(pattern, scale\)/);
  assert.match(source, /pattern\.setTransform\(new DOMMatrix\(\)\.scaleSelf\(1 \/ scale, 1 \/ scale\)\)/);
  assert.match(source, /paintMeadowTexture\(g, S\)/);
  assert.match(source, /setPatternNativeScale\(pattern, scale\);/);
  assert.match(source, /setPatternNativeScale\(roadPattern, TERRAIN_SCALE\);/);
  assert.equal(
    source.match(/setPatternNativeScale\(waterPattern, TERRAIN_SCALE\);/g)?.length,
    2,
    'both puddle and stream water must retain native source density',
  );
});

test('terrain composition lights the ground before upright scenery', async () => {
  const source = await readFile(new URL('../js/gfx/terrain.js', import.meta.url), 'utf8');
  const build = source.slice(source.lastIndexOf('function buildTerrain('));

  const meadow = build.indexOf('paintMeadowTexture(g, S)');
  const relief = build.indexOf('paintGrassRelief(g, S)');
  const grass = build.indexOf('paintFlock(g)');
  const litter = build.indexOf('paintGroundLitter(g, 8200)');
  const boardLighting = build.indexOf('paintBoardAO(g, 260, 160, seed + 17)');
  const grain = build.indexOf('paintGrain(g, S)');
  const scenery = build.indexOf('placeWoods(g, road, stream, parcels)');

  for (const layer of [meadow, relief, grass, litter, boardLighting, grain, scenery]) {
    assert.ok(layer >= 0, 'every landscape-detail layer must remain wired into the terrain bake');
  }
  assert.ok(meadow < relief, 'micro-relief must shape the meadow material');
  assert.ok(relief < grass && grass < litter, 'grass depth layers must build from broad to fine');
  assert.ok(litter < boardLighting && boardLighting < grain, 'ground incidents must share the board lighting');
  assert.ok(grain < scenery, 'ground grain must not muddy upright trees and rock facets');
  assert.ok(litter < build.indexOf('paintParcel(g, p)'), 'meadow debris must be underneath farms');
  assert.ok(litter < build.indexOf('paintRiver(g, drawTerrainPebble, drawCountryVegetation)'), 'grass cannot overprint the river or bridge');
});

test('flock selection follows the local turf-to-straw material field', async () => {
  const source = await readFile(new URL('../js/gfx/terrain.js', import.meta.url), 'utf8');
  const flock = source.slice(source.indexOf('function paintFlock(g)'), source.indexOf('function paintHeroTufts(g, count)'));

  assert.match(flock, /sampleField\(x \+ TILE \* 0\.5, y \+ TILE \* 0\.5\)/);
  assert.match(flock, /field > 0\.74/);
  assert.match(flock, /calmness\(x \+ TILE \* 0\.5, y \+ TILE \* 0\.5\)/);
});

test('the bridge marks an actual bank-to-bank crossing across randomized landscapes', t => {
  let seed = 1;
  t.mock.method(Math, 'random', () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  });
  for (let sample = 0; sample < 96; sample++) {
    const stream = buildStream(), road = buildRoadPath(stream);
    const ford = findFord(road, stream);
    assert.ok(ford && ford.crossingSin > 0.48, 'the road must cross at a viable bridge angle');
    let crossings = 0;
    for (let i = 1; i < road.length; i++) {
      if (findFord([road[i - 1], road[i]], stream)) crossings++;
    }
    assert.equal(crossings, 1, 'every generated road has exactly one river crossing');
  }
  assert.equal(findFord([[0, 0], [10, 0]], [[0, 5], [10, 5]]), null);
});

test('trees overhanging a viewport enter the scene once even across grid boundaries', () => {
  const nearby = { x: 370, y: 370, reach: 112 }, distant = { x: 980, y: 500, reach: 95 };
  const visit = createTerrainTreeIndex([nearby, distant]);
  const hits = [];
  visit({ left: 405, right: 510, top: 405, bottom: 520 }, tree => hits.push(tree));
  assert.deepEqual(hits, [nearby]);
  const offscreen = [];
  visit({ left: 1600, right: 1800, top: 20, bottom: 200 }, tree => offscreen.push(tree));
  assert.deepEqual(offscreen, []);
});

test('each camera direction draws one upright canopy at its trunk anchor', () => {
  const tree = { x: 325, y: 278, image: {}, sourceX: 512, sourceSize: 512, width: 120, foot: 4, flip: true };
  for (const rotation of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    let angle = rotation, draws = 0;
    drawTerrainTree({
      save() {}, restore() {},
      translate(x, y) { assert.deepEqual([x, y], [tree.x, tree.y]); },
      rotate(delta) { angle += delta; },
      scale(x, y) { assert.deepEqual([x, y], [-1, 1]); },
      drawImage(image, sx, sy, sw, sh, dx, dy, dw, dh) {
        assert.ok(Math.abs(angle) < 1e-10);
        assert.equal(image, tree.image);
        assert.deepEqual([sx, sy, sw, sh], [512, 0, 512, 512]);
        assert.deepEqual([dx + dw / 2, dy + dh], [0, tree.foot]);
        draws++;
      },
    }, tree, rotation);
    assert.equal(draws, 1);
  }
});

test('off-center trunk pixels and shrub roots stay planted as scenery turns and mirrors', () => {
  for (const [cellX, cellY] of [[268, 502], [264, 502], [256, 397]]) {
    for (const flip of [false, true]) {
      for (const rotation of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
        const width = 110, rootX = cellX / 512, foot = width * (1 - cellY / 512);
        let angle = rotation, mirror = 1;
        const ctx = {
          save() {}, restore() {}, translate() {},
          rotate(a) { angle += a; }, scale(k) { mirror = k; },
          drawImage(image, sx, sy, sw, sh, left, top, w, h) {
            const rootOffset = mirror * (left + cellX * w / sw);
            assert.ok(Math.abs(rootOffset) < 1e-9);
            assert.ok(Math.abs(top + cellY * h / sh) < 1e-9);
            assert.equal(angle, 0);
            assert.equal(mirror, flip ? -1 : 1);
          },
        };
        drawTerrainTree(ctx, { x: 82, y: 67, rootX, foot, flip, width, sourceSize: 512, sourceX: 0 }, rotation);
      }
    }
  }
});
