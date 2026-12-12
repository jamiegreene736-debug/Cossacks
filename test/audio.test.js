import { COMMAND_CLIPS } from '../js/unit-audio.js';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  Soundscape,
  audioBusLevels,
  campaignTrackOrder,
  commandSoundProfile,
  findNearestBuildingSiege,
  findNearestAudibleEntity,
  findNearestAudibleMatch,
  normalizeAudioSettings,
  pausedMusicMultiplier,
  specialProjectileProfile,
  workerSoundKind,
} from '../js/audio.js';

function createAudioContext(state = 'running') {
  return {
    state,
    transitions: [],
    async suspend() {
      this.transitions.push('suspend');
      this.state = 'suspended';
    },
    async resume() {
      this.transitions.push('resume');
      this.state = 'running';
    },
    async close() {
      this.transitions.push('close');
      this.state = 'closed';
    },
  };
}

function createGain() {
  return {
    disconnected: false,
    gain: {
      value: 1,
      cancelScheduledValues() {},
      setValueAtTime(value) { this.value = value; },
      setTargetAtTime(value) { this.value = value; },
    },
    disconnect() { this.disconnected = true; },
  };
}

test('campaign track order starts with the player faction and retains three peaceful cues', () => {
  assert.deepEqual(campaignTrackOrder('england'), ['greenwich', 'lanterns', 'bosphorus']);
  assert.deepEqual(campaignTrackOrder('ottoman'), ['bosphorus', 'lanterns', 'greenwich']);
  assert.equal(new Set(campaignTrackOrder('england')).size, 3);
});

test('campaign track order can weave researched ally palettes into the score', () => {
  assert.deepEqual(campaignTrackOrder('england', ['england', 'hogwarts', 'starwars', 'ottoman']), [
    'greenwich', 'lanterns', 'greatHall', 'binarySuns', 'bosphorus',
  ]);
  assert.deepEqual(campaignTrackOrder('ottoman', ['ottoman', 'hogwarts']), [
    'bosphorus', 'lanterns', 'greatHall', 'greenwich',
  ]);
});

test('command and projectile profiles use physical layers instead of one beep', () => {
  assert.deepEqual(Object.keys(commandSoundProfile('gather')).sort(), ['body', 'snap', 'thud', 'volume']);
  assert.ok(commandSoundProfile('attack').thud < commandSoundProfile('select').thud);
  assert.equal(specialProjectileProfile('plasma').twang, true);
  assert.equal(specialProjectileProfile('arcane').chime, true);
  assert.equal(specialProjectileProfile('ion').heavy, true);
  assert.ok(specialProjectileProfile('spectral').whisper);
});

test('frequent feedback surfaces stay free of pitched beep oscillators', () => {
  for (const method of [
    'command', 'buildingPlaced', 'buildingComplete',
    'work', 'updateMovementSounds',
  ]) {
    assert.equal(
      Soundscape.prototype[method].toString().includes('this.tone('),
      false,
      `${method} should use noise/transients instead of tonal beeps`,
    );
  }
});

test('pause music can duck smoothly or become fully silent', () => {
  assert.equal(pausedMusicMultiplier(false, 'mute'), 1);
  assert.equal(pausedMusicMultiplier(true, 'duck'), 0.16);
  assert.equal(pausedMusicMultiplier(true, 'mute'), 0);
});

test('battlefield volume settings scale every audible bus', () => {
  assert.deepEqual(audioBusLevels({
    master: 0.35, effects: 0, music: 0.6, pauseMusic: 'duck', muted: false,
  }), {
    master: 0.35, effects: 0, music: 0.6, ambience: 0,
  });
  assert.deepEqual(audioBusLevels({
    master: 0.35, effects: 0.5, music: 0.6, pauseMusic: 'mute', muted: true,
  }, true), {
    master: 0, effects: 0.5, music: 0, ambience: 0.009,
  });
});

test('effects and music reverberation stay on their volume-controlled buses', () => {
  const connectable = name => ({
    name,
    connections: [],
    connect(target) {
      this.connections.push(target);
      return target;
    },
  });
  const soundscape = new Soundscape();
  const sends = [];
  soundscape.ctx = {
    createGain() {
      const send = { ...connectable('send'), gain: { value: 1 } };
      sends.push(send);
      return send;
    },
  };
  soundscape.effects = connectable('effects');
  soundscape.music = connectable('music');
  soundscape.effectsReverb = connectable('effects-reverb');
  soundscape.musicReverb = connectable('music-reverb');
  const effectSource = connectable('effect-source');
  const musicSource = connectable('music-source');

  soundscape.route(effectSource, soundscape.effects, 0, 0.4);
  soundscape.route(musicSource, soundscape.music, 0, 0.25);

  assert.deepEqual(effectSource.connections, [soundscape.effects, sends[0]]);
  assert.deepEqual(sends[0].connections, [soundscape.effectsReverb]);
  assert.equal(sends[0].gain.value, 0.4);
  assert.deepEqual(musicSource.connections, [soundscape.music, sends[1]]);
  assert.deepEqual(sends[1].connections, [soundscape.musicReverb]);
  assert.equal(sends[1].gain.value, 0.25);
});

test('audio settings reject unknown pause behavior and clamp every bus', () => {
  assert.deepEqual(normalizeAudioSettings({
    master: -4, effects: 0.25, music: 9, pauseMusic: 'stop', muted: 1,
  }), {
    master: 0, effects: 0.25, music: 1, pauseMusic: 'duck', muted: true,
  });
});

test('page activity suspends all audio while hidden and resumes it when visible', async () => {
  const soundscape = new Soundscape();
  const context = createAudioContext();
  soundscape.ctx = context;

  await soundscape.setPageActive(false);
  assert.equal(context.state, 'suspended');
  assert.deepEqual(context.transitions, ['suspend']);
  assert.equal(soundscape.pageActive, false);

  await soundscape.setPageActive(true);
  assert.equal(context.state, 'running');
  assert.deepEqual(context.transitions, ['suspend', 'resume']);
  assert.equal(soundscape.pageActive, true);
});

test('rapid page activity changes converge on the latest requested state', async () => {
  const soundscape = new Soundscape();
  const context = createAudioContext();
  let releaseSuspend;
  context.suspend = async function suspend() {
    this.transitions.push('suspend');
    await new Promise(resolve => { releaseSuspend = resolve; });
    this.state = 'suspended';
  };
  soundscape.ctx = context;

  const hide = soundscape.setPageActive(false);
  await Promise.resolve();
  const show = soundscape.setPageActive(true);
  releaseSuspend();
  await Promise.all([hide, show]);

  assert.equal(context.state, 'running');
  assert.deepEqual(context.transitions, ['suspend', 'resume']);
  assert.equal(soundscape.pageActivityError, null);
});

test('audio initialization never revives a context while the page is hidden', async () => {
  const soundscape = new Soundscape();
  const context = createAudioContext('suspended');
  soundscape.ctx = context;
  soundscape.pageActive = false;

  soundscape.ensure();
  await soundscape.pageActivityTransition;

  assert.equal(context.state, 'suspended');
  assert.deepEqual(context.transitions, []);
});

test('page shutdown immediately silences sources, closes the context, and is idempotent', async () => {
  const soundscape = new Soundscape();
  const context = createAudioContext();
  const master = createGain();
  const ambience = createGain();
  const musicNode = { stops: 0, stop() { this.stops++; } };
  const fieldAmbience = { stops: 0, stop() { this.stops++; } };
  soundscape.ctx = context;
  soundscape.master = master;
  soundscape.ambience = ambience;
  soundscape.activeMusicNodes.add(musicNode);
  soundscape.fieldAmbienceSource = fieldAmbience;
  soundscape.musketQueue = 12;

  await soundscape.shutdown();

  assert.equal(master.gain.value, 0);
  assert.equal(master.disconnected, true);
  assert.equal(musicNode.stops, 1);
  assert.equal(fieldAmbience.stops, 1);
  assert.deepEqual(context.transitions, ['close']);
  assert.equal(soundscape.ctx, null);
  assert.equal(soundscape.musketQueue, 0);
  assert.equal(soundscape.pageActive, false);

  await soundscape.shutdown();
  assert.deepEqual(context.transitions, ['close']);
  assert.equal(fieldAmbience.stops, 1);
});

test('worker activities select distinct economic sounds', () => {
  const worker = { job: { kind: 'gather' } };
  assert.equal(workerSoundKind(worker, { resourceType: 'wood' }), 'wood');
  assert.equal(workerSoundKind(worker, { resourceType: 'stone' }), 'stone');
  assert.equal(workerSoundKind(worker, { resourceType: 'gold' }), 'gold');
  assert.equal(workerSoundKind(worker, { resourceType: 'food' }), 'harvest');
  assert.equal(workerSoundKind({ job: { kind: 'build' } }, {}), 'build');
  assert.equal(workerSoundKind({ job: { kind: 'repair' } }, {}), 'build');
  assert.equal(workerSoundKind({ job: { kind: 'workplace', resourceType: 'wood' } }, {}), 'wood');
  assert.equal(workerSoundKind({ job: null }, {}), null);
});

test('ambient sound selection finds the closest matching entity without sorting the army', () => {
  const entities = [
    { id: 1, x: 900, moving: true },
    { id: 2, x: 120, moving: false },
    { id: 3, x: 260, moving: true },
  ];
  assert.equal(findNearestAudibleEntity(entities, 100, entity => entity.moving)?.id, 3);
  assert.equal(findNearestAudibleEntity(entities, 100, entity => entity.id === 99), null);
  assert.equal(findNearestAudibleMatch(entities, 100, entity => entity.moving).count, 2);
});

test('siege ambience selects the nearest recently attacked building and counts engaged soldiers', () => {
  const near = {
    id: 20, entityKind: 'building', side: 0, x: 500, y: 400, radius: 60,
    hp: 640, maxHp: 1000, alive: true, complete: true, lastHostileUnitDamageAt: 96,
  };
  const far = {
    id: 21, entityKind: 'building', side: 1, x: 1800, y: 400, radius: 60,
    hp: 300, maxHp: 1000, alive: true, complete: true, lastHostileUnitDamageAt: 99,
  };
  const melee = { alive: true, type: 'pike', side: 1, x: 550, y: 400, radius: 7, range: 0, target: near };
  const musketeer = { alive: true, type: 'musk', side: 1, x: 650, y: 400, radius: 7, range: 190, orderTarget: near };
  const distant = { alive: true, type: 'musk', side: 0, x: 1800, y: 400, radius: 7, range: 190, target: far };
  const world = { time: 100, units: [melee, musketeer, distant] };

  const siege = findNearestBuildingSiege(world, 480);
  assert.equal(siege.building, near);
  assert.equal(siege.attackers, 2);
  assert.ok(Math.abs(siege.severity - 0.36) < 0.001);
});

test('siege ambience ignores stale, friendly, idle, villager, and out-of-range attacks', () => {
  const building = {
    id: 30, entityKind: 'building', side: 0, x: 500, y: 400, radius: 60,
    hp: 500, maxHp: 1000, alive: true, complete: true, lastHostileUnitDamageAt: 80,
  };
  const base = { alive: true, type: 'pike', x: 545, y: 400, radius: 7, range: 0, target: building };
  const world = {
    time: 100,
    units: [
      { ...base, side: 0 },
      { ...base, side: 1, type: 'villager' },
      { ...base, side: 1, target: null },
      { ...base, side: 1, x: 900 },
    ],
  };
  assert.equal(findNearestBuildingSiege(world, 500), null);

  building.lastHostileUnitDamageAt = 99;
  world.units.push({ ...base, side: 1, fireT: 0.1 });
  assert.equal(findNearestBuildingSiege(world, 500)?.attackers, 1);
});

test('siege sound scheduling is layered, rate-limited, and silenced when muted', () => {
  const building = {
    id: 40, ignited: true, entityKind: 'building', side: 0, x: 500, y: 400, radius: 60,
    hp: 420, maxHp: 1000, alive: true, complete: true, lastHostileUnitDamageAt: 99,
  };
  const attacker = {
    alive: true, type: 'pike', side: 1, x: 545, y: 400,
    radius: 7, range: 0, target: building,
  };
  const world = { time: 100, state: 'running', units: [attacker] };
  const soundscape = new Soundscape();
  const calls = [];
  soundscape.buildingFire = (...args) => calls.push(['fire', ...args]);
  soundscape.siegeShouts = (...args) => calls.push(['shout', ...args]);

  soundscape.updateSiegeSounds(0.2, world);
  assert.deepEqual(calls.map(call => call[0]), ['fire']);
  soundscape.updateSiegeSounds(0.9, world);
  assert.deepEqual(calls.map(call => call[0]), ['fire', 'fire', 'shout']);
  soundscape.updateSiegeSounds(0.01, world);
  assert.deepEqual(calls.map(call => call[0]), ['fire', 'fire', 'shout']);
  assert.ok(soundscape.siegeFireCooldown > 0.5);
  assert.ok(soundscape.siegeShoutCooldown > 1.5);

  soundscape.muted = true;
  soundscape.updateSiegeSounds(10, world);
  assert.equal(soundscape.activeSiege, null);
  assert.deepEqual(calls.map(call => call[0]), ['fire', 'fire', 'shout']);
});

test('camera distance silences scheduled siege sounds on either axis and releases expired sources', () => {
  const audio = new Soundscape();
  audio.ctx = {
    currentTime: 5, createGain: () => ({ gain: { value: 0 }, connect() {}, disconnect() {} }),
  };
  audio.listenerX = 1000;
  audio.listenerY = 1000;
  const source = audio.siegeBus(1000, 1000, 1);
  assert.equal(source.gain.value, 1);
  audio.listenerY += 360;
  audio.updateSiegeEmitters();
  assert.equal(source.gain.value, 0.5);
  audio.listenerX += 720;
  audio.updateSiegeEmitters();
  assert.equal(source.gain.value, 0);
  audio.listenerX = 1000;
  audio.listenerY += 360;
  audio.updateSiegeEmitters();
  assert.equal(source.gain.value, 0);
  assert.equal(audio.siegeBus(1000, 1000, 1), null);
  audio.listenerY = 1000;
  audio.updateSiegeEmitters();
  assert.equal(source.gain.value, 1);
  audio.ctx.currentTime += 2;
  audio.updateSiegeEmitters();
  assert.equal(audio.siegeEmitters.size, 0);
});

test('a distant fight does not drown out a nearby burning wall', () => {
  const audio = new Soundscape();
  const distant = {
    id: 4, entityKind: 'building', side: 1, x: 0, y: 1400, alive: true, complete: true,
    ignited: true, hp: 100, maxHp: 600, lastHostileUnitDamageAt: 9,
  };
  const local = { ...distant, id: 5, x: 70, y: 40 };
  const unit = { alive: true, side: 0, type: 'musk', x: 0, y: 1350, range: 120, target: distant };
  const world = { time: 10, state: 'running', buildings: [distant, local], units: [unit] };
  audio.updateSiegeSounds(0.2, world);
  assert.equal(audio.activeSiege.building, local);
  local.ignited = false;
  audio.updateSiegeSounds(0.2, world);
  assert.equal(audio.activeSiege, null);
});

function recordedSoundscape() {
  const sound = new Soundscape();
  const nodes = [];
  sound.ctx = {
    currentTime: 0, state: 'running',
    createGain: () => ({ ...createGain(), connect(target) { return target; } }),
    createBufferSource() {
      const node = {
        playbackRate: {}, connect(target) { return target; },
        start(...args) { this.startArgs = args; nodes.push(this); },
        stop() { this.stopped = true; }, addEventListener() {},
      };
      return node;
    },
  };
  sound.master = createGain();
  sound.effects = createGain();
  sound.music = createGain();
  sound.ambience = createGain();
  sound.unitAudio.buffer = { duration: 29.17 };
  return { sound, nodes };
}

test('the orchestral opening hands off to the local faction and stops on exit', () => {
  const { sound, nodes } = recordedSoundscape();
  const world = { sides: [{ nation: 'england' }, { nation: 'ottoman' }] };
  sound.theme = { duration: 84.5 };
  sound.startBattle(world, 1);
  sound.scheduleNextMusicBar(world);
  assert.equal(sound.getNowPlaying(), 'Banners at Dawn');
  assert.equal(nodes[0].buffer, sound.theme);
  assert.ok(sound.musicNextTime > 83 && sound.musicNextTime < 85);
  sound.ctx.currentTime = sound.musicNextTime - .3;
  sound.scheduleTrackBar = id => assert.equal(id, 'bosphorus');
  sound.scheduleNextMusicBar(world);
  assert.equal(nodes.length, 1);
  sound.stopBattle();
  assert.equal(nodes[0].stopped, true);
});

test('a slow or missing theme falls back to the existing score without late overlap', () => {
  const { sound, nodes } = recordedSoundscape();
  const world = { sides: [{ nation: 'england' }] };
  sound.startBattle(world);
  const tracks = [];
  sound.scheduleTrackBar = id => tracks.push(id);
  sound.scheduleNextMusicBar(world);
  assert.deepEqual(tracks, []);
  sound.ctx.currentTime = 2;
  sound.scheduleNextMusicBar(world);
  sound.theme = { duration: 84.5 };
  sound.scheduleNextMusicBar(world);
  assert.deepEqual(tracks, ['greenwich', 'greenwich']);
  assert.equal(nodes.length, 0);
});

test('group orders have one reply, rapid movement still sounds and repeated clicks are limited', () => {
  const { sound, nodes } = recordedSoundscape();
  const infantry = Array.from({ length: 500 }, () => ({ alive: true, type: 'musk' }));
  const cavalry = [{ alive: true, type: 'cav' }];
  const clips = () => nodes.map(n => Object.keys(COMMAND_CLIPS).find(k => COMMAND_CLIPS[k][0] === n.startArgs[1]));
  sound.command('select', infantry);
  assert.deepEqual(clips(), ['muster', 'orders']);
  sound.ctx.currentTime = .12;
  sound.command('move', infantry);
  for (let i = 0; i < 20; i++) sound.command('move', infantry);
  assert.deepEqual(clips(), ['muster', 'orders', 'marching']);
  sound.ctx.currentTime = 2;
  sound.command('select', cavalry);
  sound.command('move', cavalry);
  assert.deepEqual(clips().slice(-3), ['neigh', 'gallop', 'ride']);
  sound.ctx.currentTime = 5;
  sound.command('move', infantry.concat(cavalry));
  assert.deepEqual(clips().slice(-3), ['gallop', 'marching', 'march']);
  sound.setPaused(true);
  assert.ok(nodes.every(n => n.stopped));
  const before = nodes.length;
  sound.ctx.currentTime = 9;
  sound.command('move', cavalry);
  sound.setPaused(false);
  sound.command('select', [{ alive: true, type: 'villager' }, { alive: true, entityKind: 'building' }]);
  sound.muted = true;
  sound.command('move', infantry);
  assert.equal(nodes.length, before);
});

test('finishing a military training queue is silent and still rallies the soldier', async t => {
  const { createWorld, step } = await import('../js/sim.js');
  const { createBuilding } = await import('../js/economy.js');
  const { sfx } = await import('../js/audio.js');
  const world = createWorld({});
  const barracks = createBuilding(0, 'barracks', 1400, 2400, true);
  world.buildings.push(barracks);
  barracks.queue.push({ type: 'musk', remaining: 0 });
  const sounds = ['noiseBurst', 'tone', 'command'].map(name => t.mock.method(sfx, name, () => {}));
  step(world, 1 / 30);
  const recruit = world.units.find(u => u.type === 'musk' && u.side === 0);
  assert.ok(recruit && Number.isFinite(recruit.orderX));
  assert.ok(sounds.every(sound => !sound.mock.callCount()));
});

test('gunfire plays on the first frame, groups volleys and discards muted shots', t => {
  const sound = new Soundscape();
  sound.ctx = createAudioContext();
  sound.muted = false;
  const bursts = t.mock.method(sound, 'playMusketBurst', () => {});
  sound.musket(200);
  sound.update(1 / 60);
  assert.equal(bursts.mock.callCount(), 1);
  assert.equal(sound.musketQueue, 0);
  for (let i = 0; i < 100; i++) sound.musket(300);
  sound.update(1 / 60);
  assert.equal(bursts.mock.callCount(), 1);
  sound.update(0.15);
  assert.equal(bursts.mock.calls[1].arguments[0], 100);
  sound.muted = true;
  sound.musket(400);
  sound.update(0.15);
  sound.muted = false;
  sound.update(0.15);
  assert.equal(bursts.mock.callCount(), 2);
});

test('pirate volleys and close combat have bounded layers without metallic ringing', t => {
  const sound = new Soundscape();
  sound.ctx = { ...createAudioContext(), currentTime: 0 };
  sound.muted = false;
  const tones = t.mock.method(sound, 'tone', () => {});
  const bursts = t.mock.method(sound, 'noiseBurst', () => {});
  sound.melee(300);
  assert.equal(tones.mock.callCount(), 0);
  assert.ok(bursts.mock.callCount() > 0);
  bursts.mock.resetCalls();
  for (let i = 0; i < 500; i++) sound.specialShot('balefire', 300);
  sound.update(1 / 30);
  assert.equal(sound.musketQueue, 0);
  assert.ok(bursts.mock.callCount() <= 6);
  assert.equal(tones.mock.callCount(), 1);
  assert.ok(tones.mock.calls[0].arguments[0] < 200);
  for (let i = 0; i < 50; i++) {
    sound.specialShot('broadside', 400);
    sound.specialImpact('broadside', 300);
  }
  assert.equal(tones.mock.callCount(), 3);
});
