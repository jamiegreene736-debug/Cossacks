import assert from 'node:assert/strict';
import test from 'node:test';

import { BUILDING_TYPES } from '../js/config.js';
import {
  getBuildingPavingLayout,
  getBuildingPavingStyle,
  getBuildingPresentation,
} from '../js/gfx/buildings.js';

test('building paving is deterministic and forms a complete herringbone courtyard', () => {
  const first = getBuildingPavingLayout(84, 46, 1700);
  const repeated = getBuildingPavingLayout(84, 46, 1700);

  assert.deepEqual(repeated, first);
  assert.ok(first.pavers.length > 120, 'expected a dense field of individual pavers');

  const field = first.pavers.filter((paver) => paver.kind === 'field');
  const outerBorder = first.pavers.filter((paver) => paver.kind === 'border' && paver.ringIndex === 0);
  const innerBorder = first.pavers.filter((paver) => paver.kind === 'border' && paver.ringIndex === 1);
  assert.equal(outerBorder.length, first.borderCount);
  assert.equal(innerBorder.length, first.innerBorderCount);
  assert.ok(field.some((paver) => paver.angle > 0.70 && paver.angle < 0.88));
  assert.ok(field.some((paver) => paver.angle < -0.70 && paver.angle > -0.88));

  // Tangent header pavers must occupy every quadrant; this is the regression
  // guard against returning to a small entrance patch beneath the building.
  const occupiedQuadrants = new Set(outerBorder.map((paver) =>
    `${paver.x < 0 ? 'left' : 'right'}-${paver.y < 0 ? 'rear' : 'front'}`));
  assert.deepEqual(occupiedQuadrants,
    new Set(['left-rear', 'right-rear', 'left-front', 'right-front']));
});

test('building paving has continuous outer and inner brick rings', () => {
  const layout = getBuildingPavingLayout(118, 66, 9321);

  for (const ringIndex of [0, 1]) {
    const ring = layout.pavers
      .filter((paver) => paver.kind === 'border' && paver.ringIndex === ringIndex)
      .map((paver) => Math.atan2(paver.y, paver.x))
      .sort((a, b) => a - b);
    const gaps = ring.map((angle, index) => {
      const next = ring[(index + 1) % ring.length] + (index === ring.length - 1 ? Math.PI * 2 : 0);
      return next - angle;
    });

    assert.ok(ring.length >= 24, `ring ${ringIndex} should contain enough bricks for a full circle`);
    assert.ok(Math.max(...gaps) < Math.PI / 7,
      `ring ${ringIndex} should not have a missing arc`);
  }

  assert.ok(layout.perimeter.length >= 72, 'soft edge should be smooth enough to avoid clipped corners');
});

test('weathering remains detailed but moss is sparse', () => {
  const layout = getBuildingPavingLayout(96, 52, 77);
  const mossy = layout.pavers.filter((paver) => paver.moss);
  const chipped = layout.pavers.filter((paver) => paver.chip >= 0);
  const patinated = layout.pavers.filter((paver) => paver.patina);

  assert.ok(mossy.length > 4);
  assert.ok(mossy.length / layout.pavers.length < 0.24);
  assert.ok(chipped.length > mossy.length);
  assert.ok(patinated.length > mossy.length);
  assert.equal(new Set(layout.pavers.map((paver) => paver.tone)).size, 5);
});

test('every ordinary building receives paving beyond its gameplay footprint', () => {
  const pavedTypes = Object.entries(BUILDING_TYPES)
    .filter(([type, definition]) => type !== 'farm' && !definition.fortification);

  for (const [type, definition] of pavedTypes) {
    const presentation = getBuildingPresentation(type, definition);
    const layout = getBuildingPavingLayout(
      presentation.apronRx,
      presentation.apronRy,
      type.length * 1700,
    );

    assert.ok(layout.rx > definition.w * 0.75,
      `${type} paving should extend beyond both side walls`);
    assert.ok(layout.ry > definition.h * 0.5,
      `${type} paving should extend beyond both front and rear walls`);
    assert.ok(layout.borderCount >= 28, `${type} should have a continuous header course`);
  }
});

test('every courtyard shares the building selection footprint centre', () => {
  const pavedTypes = Object.entries(BUILDING_TYPES)
    .filter(([type, definition]) => type !== 'farm' && !definition.fortification);

  for (const [type, definition] of pavedTypes) {
    const presentation = getBuildingPresentation(type, definition);
    assert.equal(
      presentation.pavingCenterY,
      definition.h * 0.22,
      `${type} paving should remain centred beneath its building footprint`,
    );
  }
});

test('StarWars buildings use larger sci-fi paving under their full visual mass', () => {
  assert.equal(getBuildingPavingStyle('starwars'), 'starwars');
  assert.equal(getBuildingPavingStyle('hogwarts'), 'hogwarts');
  assert.equal(getBuildingPavingStyle('england'), 'brick');

  for (const type of [
    'town_center', 'house', 'mill', 'lumber_camp', 'mine',
    'barracks', 'stable', 'foundry', 'tower', 'castle',
  ]) {
    const def = BUILDING_TYPES[type];
    const normal = getBuildingPresentation(type, def);
    const starwars = getBuildingPresentation(type, def, 'starwars');
    assert.ok(
      starwars.apronRx >= normal.apronRx,
      `${type} StarWars paving should not be narrower than ordinary paving`,
    );
    assert.ok(
      starwars.apronRy >= normal.apronRy,
      `${type} StarWars paving should not be shallower than ordinary paving`,
    );
    assert.ok(
      starwars.apronRx >= starwars.displayArtWidth * 0.58 - 0.001,
      `${type} StarWars paving should reach under the broad rendered facade`,
    );
  }
});

test('Hogwarts village plazas are broad enough for a complete Hogsmeade-style brick circle', () => {
  for (const type of [
    'town_center', 'house', 'mill', 'lumber_camp', 'mine',
    'barracks', 'stable', 'foundry', 'tower', 'castle', 'school',
  ]) {
    const def = BUILDING_TYPES[type];
    const presentation = getBuildingPresentation(type, def, 'hogwarts');
    const layout = getBuildingPavingLayout(
      presentation.apronRx,
      presentation.apronRy,
      type.length * 2713,
    );

    assert.ok(
      presentation.apronRx >= presentation.displayArtWidth * 0.60 - 0.001,
      `${type} plaza should surround the rendered Hogwarts building width`,
    );
    assert.ok(
      layout.ry >= def.h * 0.82,
      `${type} plaza should wrap visibly in front of and behind the footprint`,
    );
    assert.equal(layout.pavers.filter((paver) => paver.kind === 'border').length,
      layout.borderCount + layout.innerBorderCount);
  }
});

test('herringbone brick bodies cover the field with narrow mortar joints', () => {
  const layout = getBuildingPavingLayout(105, 64, 1732);
  const bricks = layout.pavers.filter(paver => paver.kind === 'field');
  const bodyArea = bricks.reduce((area, brick) => area + brick.length * brick.width, 0);
  const coverage = bodyArea / (Math.PI * layout.fieldRadius ** 2);
  assert.ok(coverage > 0.76 && coverage < 0.91, `brick field coverage was ${coverage}`);
});
