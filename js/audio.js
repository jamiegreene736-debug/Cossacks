import { UnitAudio } from './unit-audio.js';

// Layered campaign soundscape via Web Audio. Effects are pooled and throttled
// so a settlement with hundreds of workers and soldiers still sounds broad
// without creating one audio graph per visible animation.

export const AUDIO_KEY = 'empires1700.audio.v1';
const DEFAULT_AUDIO = Object.freeze({
  master: 0.7,
  effects: 0.72,
  music: 0.42,
  pauseMusic: 'duck',
  muted: false,
});
const VALID_PAUSE_MUSIC = new Set(['duck', 'mute']);
const NOTE = 2 ** (1 / 12);
const SIEGE_DAMAGE_MEMORY = 7;
const FIRE_HEARING_RADIUS = 720;

export function siegeSoundLevel(x, y, listenerX, listenerY) {
  const t = Math.min(1, Math.hypot(x - listenerX, y - listenerY) / FIRE_HEARING_RADIUS);
  return (1 - t) ** 2 * (1 + 2 * t);
}

const TRACKS = Object.freeze({
  dawn: { title: 'Banners at Dawn' },
  greenwich: {
    id: 'greenwich', title: 'Greenwich at First Light', nation: 'england', tempo: 82,
    root: 50, scale: [0, 2, 4, 5, 7, 9, 11], color: 'strings',
    chords: [[0, 2, 4], [3, 5, 0], [4, 6, 1], [0, 2, 4], [5, 0, 2], [3, 5, 0], [4, 6, 1], [0, 2, 4]],
    motif: [0, 2, 4, 2, 1, 3, 2, null, 4, 3, 2, 0, 1, 2, 0, null],
  },
  bosphorus: {
    id: 'bosphorus', title: 'Watch over the Bosphorus', nation: 'ottoman', tempo: 88,
    root: 50, scale: [0, 1, 4, 5, 7, 8, 10], color: 'lute',
    chords: [[0, 2, 4], [0, 3, 5], [1, 3, 5], [0, 2, 4], [4, 6, 1], [3, 5, 0], [1, 3, 5], [0, 2, 4]],
    motif: [0, 1, 2, 4, 3, 2, 1, null, 0, 4, 3, 2, 1, 0, 1, null],
  },
  lanterns: {
    id: 'lanterns', title: 'Lanterns in the Campaign Camp', nation: 'neutral', tempo: 76,
    root: 48, scale: [0, 2, 3, 5, 7, 8, 10], color: 'reed',
    chords: [[0, 2, 4], [5, 0, 2], [3, 5, 0], [4, 6, 1], [0, 2, 4], [3, 5, 0], [4, 6, 1], [0, 2, 4]],
    motif: [0, null, 2, 3, 4, null, 3, 2, 1, null, 3, 2, 0, null, 1, null],
  },
  banners: {
    id: 'banners', title: 'Powder and Banners', nation: 'battle', tempo: 104,
    root: 45, scale: [0, 2, 3, 5, 7, 8, 10], color: 'march',
    chords: [[0, 2, 4], [0, 2, 4], [3, 5, 0], [4, 6, 1], [0, 2, 4], [5, 0, 2], [4, 6, 1], [0, 2, 4]],
    motif: [0, 2, 3, 4, 3, 2, 0, 2, 4, 3, 2, 1, 2, 1, 0, null],
  },
  greatHall: {
    id: 'greatHall', title: 'Great Hall Lamps', nation: 'hogwarts', tempo: 72,
    root: 55, scale: [0, 2, 3, 5, 7, 8, 11], color: 'celesta',
    chords: [[0, 2, 5], [4, 6, 1], [5, 0, 2], [3, 5, 0], [0, 2, 5], [1, 3, 5], [4, 6, 1], [0, 2, 5]],
    motif: [0, 4, 3, null, 2, 5, 4, null, 0, 2, 3, 5, 4, 2, 1, null],
  },
  binarySuns: {
    id: 'binarySuns', title: 'Outer Rim Dispatch', nation: 'starwars', tempo: 92,
    root: 43, scale: [0, 2, 3, 5, 7, 9, 10], color: 'wire',
    chords: [[0, 4, 6], [2, 4, 0], [3, 5, 1], [4, 6, 2], [0, 4, 6], [5, 1, 3], [4, 6, 2], [0, 4, 6]],
    motif: [0, null, 4, 3, 2, null, 5, 4, 3, 2, 0, null, 2, 4, 3, null],
  },
});

function clampVolume(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : fallback;
}

export function normalizeAudioSettings(settings = {}) {
  return {
    master: clampVolume(settings.master, DEFAULT_AUDIO.master),
    effects: clampVolume(settings.effects, DEFAULT_AUDIO.effects),
    music: clampVolume(settings.music, DEFAULT_AUDIO.music),
    pauseMusic: VALID_PAUSE_MUSIC.has(settings.pauseMusic) ? settings.pauseMusic : DEFAULT_AUDIO.pauseMusic,
    muted: Boolean(settings.muted),
  };
}

export function campaignTrackOrder(playerNation, sideNations = []) {
  const factionTrack = playerNation === 'ottoman' ? 'bosphorus' : 'greenwich';
  const rivalTrack = factionTrack === 'greenwich' ? 'bosphorus' : 'greenwich';
  const accents = [];
  if (sideNations.includes('hogwarts')) accents.push('greatHall');
  if (sideNations.includes('starwars')) accents.push('binarySuns');
  return [factionTrack, 'lanterns', ...accents, rivalTrack];
}

export function pausedMusicMultiplier(paused, pauseMusic) {
  if (!paused) return 1;
  return pauseMusic === 'mute' ? 0 : 0.16;
}

export function audioBusLevels(settings, paused = false) {
  const normalized = normalizeAudioSettings(settings);
  return {
    master: normalized.muted ? 0 : normalized.master,
    effects: normalized.effects,
    music: normalized.music * pausedMusicMultiplier(paused, normalized.pauseMusic),
    ambience: normalized.effects * (paused ? 0.018 : 0.12),
  };
}

export function workerSoundKind(worker, target) {
  if (worker?.job?.kind === 'build' || worker?.job?.kind === 'repair') return 'build';
  if (worker?.job?.kind !== 'gather' && worker?.job?.kind !== 'workplace') return null;
  const kind = worker.job.resourceType || target?.resourceType;
  return kind === 'food' ? 'harvest' : ['wood', 'gold', 'stone'].includes(kind) ? kind : null;
}

export function commandSoundProfile(kind = 'move') {
  return {
    move: { body: 760, snap: 2100, thud: 180, volume: 0.028 },
    select: { body: 980, snap: 2600, thud: 220, volume: 0.022 },
    gather: { body: 640, snap: 1550, thud: 150, volume: 0.03 },
    build: { body: 520, snap: 1320, thud: 120, volume: 0.034 },
    rally: { body: 880, snap: 2350, thud: 180, volume: 0.027 },
    train: { body: 720, snap: 1900, thud: 150, volume: 0.026 },
    attack: { body: 420, snap: 1450, thud: 95, volume: 0.041 },
  }[kind] || { body: 760, snap: 2100, thud: 180, volume: 0.028 };
}

export function specialProjectileProfile(kind) {
  return {
    plasma: { body: 1850, end: 520, snap: 3900, volume: 0.105, twang: true },
    ion: { body: 620, end: 110, snap: 2450, volume: 0.22, twang: true, heavy: true },
    arcane: { body: 1568, end: 2350, snap: 5200, volume: 0.08, chime: true },
    spectral: { body: 740, end: 420, snap: 1800, volume: 0.075, whisper: true },
    nightmare: { body: 180, end: 96, snap: 850, volume: 0.09 },
    cotton_candy: { body: 420, end: 220, snap: 1250, volume: 0.13, heavy: true },
  }[kind] || { body: 1200, end: 520, snap: 2600, volume: 0.08 };
}

export function findNearestAudibleMatch(entities, listenerX, predicate) {
  let nearest = null;
  let nearestDistance = Infinity;
  let count = 0;
  for (const entity of entities || []) {
    if (!predicate(entity)) continue;
    count++;
    const distance = Math.abs(entity.x - listenerX);
    if (distance < nearestDistance) {
      nearest = entity;
      nearestDistance = distance;
    }
  }
  return { entity: nearest, count };
}

export function findNearestAudibleEntity(entities, listenerX, predicate) {
  return findNearestAudibleMatch(entities, listenerX, predicate).entity;
}

export function findNearestBuildingSiege(world, listenerX, damageMemory = SIEGE_DAMAGE_MEMORY, listenerY = 0) {
  const time = Number(world?.time) || 0;
  const sieges = new Map();
  for (const unit of world?.units || []) {
    if (!unit.alive || unit.type === 'villager') continue;
    const target = unit.target?.entityKind === 'building' ? unit.target
      : !unit.target && unit.orderTarget?.entityKind === 'building' ? unit.orderTarget : null;
    if (!target?.alive || !target.complete || target.side === unit.side || target.hp >= target.maxHp) continue;

    const recentDamage = Number.isFinite(target.lastHostileUnitDamageAt)
      && time - target.lastHostileUnitDamageAt <= damageMemory;
    if (!recentDamage && !(unit.fireT > 0)) continue;
    const distance = Math.hypot(target.x - unit.x, target.y - unit.y);
    const unitRadius = Number(unit.radius) || 0;
    const targetRadius = Number(target.radius) || 0;
    const engagementRange = unit.range > 0
      ? unit.range + 24 : unitRadius + targetRadius + 12;
    if (distance > engagementRange) continue;

    const siege = sieges.get(target) || { building: target, attackers: 0, severity: 0 };
    siege.attackers++;
    siege.severity = Math.max(0, Math.min(1, 1 - target.hp / Math.max(1, target.maxHp)));
    sieges.set(target, siege);
  }

  let nearest = null;
  let nearestDistance = FIRE_HEARING_RADIUS;
  for (const siege of sieges.values()) {
    const distance = Math.hypot(siege.building.x - listenerX, siege.building.y - listenerY);
    if (distance < nearestDistance) {
      nearest = siege;
      nearestDistance = distance;
    }
  }
  return nearest;
}

function midiToHz(midi) { return 440 * NOTE ** (midi - 69); }
function shuffled(values) {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index--) {
    const swap = Math.floor(Math.random() * (index + 1));
    [result[index], result[swap]] = [result[swap], result[index]];
  }
  return result;
}

export class Soundscape {
  constructor() {
    this.ctx = null;
    this.pageActive = globalThis.document?.visibilityState !== 'hidden';
    this.pageActivityTransition = Promise.resolve();
    this.pageActivityError = null;
    this.master = null;
    this.effects = null;
    this.music = null;
    this.ambience = null;
    this.effectsReverb = null;
    this.musicReverb = null;
    this.settings = this.readSettings();
    this.muted = this.settings.muted;
    this.paused = false;
    this.listenerX = 0;
    this.listenerY = 0;
    this.siegeEmitters = new Map();
    this.noise = null;
    this.fieldAmbienceSource = null;
    this.activeMusicNodes = new Set();
    this.unitAudio = new UnitAudio(this);
    this.theme = null;
    this.opening = false;
    this.musicNextTime = Infinity;
    this.trackBag = [];
    this.currentTrack = null;
    this.pendingTrack = null;
    this.scheduledTrack = null;
    this.lastScheduledTrack = null;
    this.playerNation = 'england';
    this.sideNations = [];
    this.musketQueue = 0;
    this.musketX = 0;
    this.workCooldown = 0;
    this.movementCooldown = 0;
    this.natureCooldown = 2 + Math.random() * 4;
    this.siegeScanCooldown = 0;
    this.siegeFireCooldown = 0;
    this.siegeShoutCooldown = 0;
    this.activeSiege = null;
    this.meleeCooldown = 0;
    this.cannonCooldown = 0;
    this.collapseCooldown = 0;
    this.structureHitCooldown = 0;
    this.commandCooldown = 0;
  }

  // Fetch during the menu, decode after the player's first audio gesture.
  // The procedural score and clicks remain available if either download fails.
  preload() {
    const load = name => fetch(new URL('../assets/audio/' + name + '.mp3', import.meta.url))
      .then(response => response.ok ? response.arrayBuffer() : null)
      .catch(() => null);
    this.recordings ??= { commands: load('commands'), theme: load('first-light') };
  }

  async decodeRecording(key) {
    const context = this.ctx;
    const bytes = await this.recordings[key];
    if (!bytes || context !== this.ctx) return;
    try {
      const buffer = await context.decodeAudioData(bytes);
      if (context !== this.ctx) return;
      if (key === 'theme') this.theme = buffer;
      else this.unitAudio.buffer = buffer;
    } catch {
      // Unsupported codec or incomplete cache entry. Use procedural audio.
    }
  }

  ensure() {
    if (this.ctx) {
      if (this.pageActive && this.ctx.state === 'suspended') this.setPageActive(true);
      return;
    }
    if (!this.pageActive) return;
    const AC = globalThis.window && (window.AudioContext || window.webkitAudioContext);
    if (!AC) return;
    this.ctx = new AC();
    this.preload();
    void this.decodeRecording('theme');
    void this.decodeRecording('commands');
    this.master = this.ctx.createGain();
    this.effects = this.ctx.createGain();
    this.music = this.ctx.createGain();
    this.ambience = this.ctx.createGain();
    const compressor = this.ctx.createDynamicsCompressor();
    compressor.threshold.value = -13;
    compressor.knee.value = 18;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.24;
    this.effectsReverb = this.createReverb();
    this.musicReverb = this.createReverb();
    const effectsReverbReturn = this.ctx.createGain();
    const musicReverbReturn = this.ctx.createGain();
    effectsReverbReturn.gain.value = 0.22;
    musicReverbReturn.gain.value = 0.22;
    this.effects.connect(this.master);
    this.music.connect(this.master);
    this.ambience.connect(this.master);
    // Wet signals return through their own buses so moving Effects or Music
    // to zero silences the complete sound, including its reverberation tail.
    this.effectsReverb.connect(effectsReverbReturn).connect(this.effects);
    this.musicReverb.connect(musicReverbReturn).connect(this.music);
    this.master.connect(compressor).connect(this.ctx.destination);
    this.noise = this.createNoiseBuffer(3);
    this.startFieldAmbience();
    this.syncGains(true);
  }

  setPageActive(active) {
    this.pageActive = Boolean(active);
    if (!this.pageActive && this.ctx && this.master) {
      const time = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(time);
      this.master.gain.setValueAtTime(0, time);
    }
    const reconcileContextState = async () => {
      const context = this.ctx;
      if (!context || context.state === 'closed') return;
      if (this.pageActive && context.state === 'suspended') await context.resume();
      else if (!this.pageActive && context.state === 'running') await context.suspend();
      if (this.pageActive && this.master) this.syncGains(true);
    };
    // Serialize browser lifecycle promises so the newest visibility state always wins.
    this.pageActivityTransition = this.pageActivityTransition
      .then(reconcileContextState, reconcileContextState)
      .then(
        () => { this.pageActivityError = null; },
        error => { this.pageActivityError = error?.message || String(error); },
      );
    return this.pageActivityTransition;
  }

  createNoiseBuffer(duration) {
    const length = Math.max(1, Math.floor(this.ctx.sampleRate * duration));
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let previous = 0;
    for (let index = 0; index < length; index++) {
      const white = Math.random() * 2 - 1;
      previous = previous * 0.72 + white * 0.28;
      data[index] = white * 0.72 + previous * 0.28;
    }
    return buffer;
  }

  createReverb() {
    const convolver = this.ctx.createConvolver();
    const length = Math.floor(this.ctx.sampleRate * 1.85);
    const impulse = this.ctx.createBuffer(2, length, this.ctx.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      const data = impulse.getChannelData(channel);
      for (let index = 0; index < length; index++) {
        const decay = (1 - index / length) ** 2.7;
        data[index] = (Math.random() * 2 - 1) * decay;
      }
    }
    convolver.buffer = impulse;
    return convolver;
  }

  startFieldAmbience() {
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const wind = this.ctx.createBiquadFilter();
    wind.type = 'bandpass';
    wind.frequency.value = 310;
    wind.Q.value = 0.34;
    const gain = this.ctx.createGain();
    gain.gain.value = 0.075;
    source.connect(wind).connect(gain).connect(this.ambience);
    source.start();
    this.fieldAmbienceSource = source;
  }

  readSettings() {
    try {
      const stored = globalThis.localStorage?.getItem(AUDIO_KEY);
      return stored ? normalizeAudioSettings(JSON.parse(stored)) : { ...DEFAULT_AUDIO };
    } catch (_error) {
      return { ...DEFAULT_AUDIO };
    }
  }

  persistSettings() {
    try { globalThis.localStorage?.setItem(AUDIO_KEY, JSON.stringify(this.settings)); } catch (_error) { /* optional */ }
  }

  syncGains(immediate = false) {
    if (!this.ctx) return;
    const time = this.ctx.currentTime;
    const levels = audioBusLevels(this.settings, this.paused);
    const values = [
      [this.master.gain, levels.master],
      [this.effects.gain, levels.effects],
      [this.music.gain, levels.music],
      [this.ambience.gain, levels.ambience],
    ];
    for (const [param, value] of values) {
      param.cancelScheduledValues(time);
      if (immediate) param.value = value;
      else param.setTargetAtTime(value, time, this.paused ? 0.12 : 0.035);
    }
    this.muted = this.settings.muted;
  }

  getSettings() { return { ...this.settings }; }
  getNowPlaying() { return this.currentTrack ? TRACKS[this.currentTrack].title : 'Campaign score preparing…'; }
  getDiagnostics() {
    return {
      context: this.ctx?.state || 'unavailable',
      pageActive: this.pageActive,
      pageActivityError: this.pageActivityError,
      track: this.getNowPlaying(),
      paused: this.paused,
      gains: this.ctx ? {
        master: this.master.gain.value,
        effects: this.effects.gain.value,
        music: this.music.gain.value,
        ambience: this.ambience.gain.value,
      } : null,
      siege: this.activeSiege ? {
        buildingId: this.activeSiege.building.id,
        attackers: this.activeSiege.attackers,
        severity: this.activeSiege.severity,
      } : null,
    };
  }

  setSettings(next) {
    this.settings = normalizeAudioSettings({ ...this.settings, ...next });
    this.muted = this.settings.muted;
    this.syncGains();
    this.persistSettings();
    return this.getSettings();
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
    if (this.paused) {
      this.clearSiegeEmitters();
      this.unitAudio.reset();
    }
    this.syncGains();
  }

  startBattle(world, side = 0) {
    this.ensure();
    if (!this.ctx) return;
    this.stopScheduledMusic();
    this.unitAudio.reset();
    this.opening = true;
    this.playerNation = world?.sides?.[side]?.nation || 'england';
    this.sideNations = [...new Set((world?.sides || []).map(side => side.nation).filter(Boolean))];
    this.trackBag = [];
    this.currentTrack = null;
    this.pendingTrack = null;
    this.scheduledTrack = null;
    this.lastScheduledTrack = null;
    this.musicNextTime = this.ctx.currentTime + 0.12;
    this.siegeScanCooldown = 0;
    this.siegeFireCooldown = 0;
    this.siegeShoutCooldown = 0;
    this.activeSiege = null;
    this.setPaused(false);
  }

  stopBattle() {
    this.opening = false;
    this.unitAudio.reset();
    this.clearSiegeEmitters();
    this.stopScheduledMusic();
    this.currentTrack = null;
    this.pendingTrack = null;
    this.scheduledTrack = null;
    this.lastScheduledTrack = null;
    this.musicNextTime = Infinity;
    this.activeSiege = null;
    if (this.ctx) {
      const time = this.ctx.currentTime;
      this.ambience.gain.cancelScheduledValues(time);
      this.ambience.gain.setTargetAtTime(0, time, 0.08);
    }
  }

  shutdown() {
    this.pageActive = false;
    const context = this.ctx;
    const master = this.master;

    // Silence synchronously before localStorage serialization or browser teardown
    // can delay the asynchronous AudioContext.close() call.
    if (context && master) {
      const time = context.currentTime;
      master.gain.cancelScheduledValues(time);
      master.gain.setValueAtTime(0, time);
    }
    this.stopBattle();
    this.recordings = null;
    this.unitAudio.buffer = this.theme = null;
    if (this.fieldAmbienceSource) {
      try { this.fieldAmbienceSource.stop(); } catch (_error) { /* already ended */ }
    }
    try { master?.disconnect(); } catch (_error) { /* graph already disconnected */ }

    this.ctx = null;
    this.master = null;
    this.effects = null;
    this.music = null;
    this.ambience = null;
    this.effectsReverb = null;
    this.musicReverb = null;
    this.noise = null;
    this.fieldAmbienceSource = null;
    this.musketQueue = 0;

    if (!context || context.state === 'closed') return Promise.resolve();
    let closeResult;
    try {
      closeResult = context.close();
    } catch (error) {
      this.pageActivityError = error?.message || String(error);
      return Promise.resolve();
    }
    this.pageActivityTransition = Promise.resolve(closeResult).then(
      () => { this.pageActivityError = null; },
      error => { this.pageActivityError = error?.message || String(error); },
    );
    return this.pageActivityTransition;
  }

  stopScheduledMusic() {
    for (const node of this.activeMusicNodes) {
      try { node.stop(); } catch (_error) { /* already ended */ }
    }
    this.activeMusicNodes.clear();
  }

  spatialPan(x) {
    if (!Number.isFinite(x)) return 0;
    return Math.max(-0.85, Math.min(0.85, (x - this.listenerX) / 900));
  }

  spatialLevel(x) {
    if (!Number.isFinite(x)) return 1;
    return Math.max(0.18, 1 / (1 + Math.abs(x - this.listenerX) / 1250));
  }

  route(node, bus, pan = 0, reverbAmount = 0) {
    let output = node;
    if (this.ctx.createStereoPanner) {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = pan;
      output.connect(panner);
      output = panner;
    }
    output.connect(bus);
    if (reverbAmount > 0) {
      const reverb = bus === this.music ? this.musicReverb : this.effectsReverb;
      if (reverb) {
        const send = this.ctx.createGain();
        send.gain.value = reverbAmount;
        output.connect(send).connect(reverb);
      }
    }
  }

  tone(frequency, time, duration, options = {}) {
    if (!this.ctx) return null;
    const oscillator = this.ctx.createOscillator();
    oscillator.type = options.type || 'sine';
    oscillator.frequency.setValueAtTime(Math.max(20, frequency), time);
    if (options.endFrequency) oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, options.endFrequency), time + duration);
    const filter = this.ctx.createBiquadFilter();
    filter.type = options.filterType || 'lowpass';
    filter.frequency.value = options.filter || 8000;
    filter.Q.value = options.q || 0.4;
    const gain = this.ctx.createGain();
    const attack = Math.min(duration * 0.45, options.attack ?? 0.004);
    const releaseStart = Math.max(time + attack, time + duration - (options.release ?? duration * 0.7));
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, options.volume ?? 0.05), time + attack);
    gain.gain.setValueAtTime(Math.max(0.0002, options.volume ?? 0.05), releaseStart);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
    oscillator.connect(filter).connect(gain);
    this.route(gain, options.bus || this.effects, options.pan || 0, options.reverb || 0);
    oscillator.start(time);
    oscillator.stop(time + duration + 0.02);
    if (options.bus === this.music) this.trackMusicNode(oscillator);
    return oscillator;
  }

  noiseBurst(time, duration, options = {}) {
    if (!this.ctx || !this.noise) return;
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = options.filterType || 'bandpass';
    filter.frequency.value = options.filter || 1000;
    filter.Q.value = options.q || 0.7;
    const gain = this.ctx.createGain();
    const attack = Math.min(duration * 0.25, options.attack ?? 0.002);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, options.volume ?? 0.05), time + attack);
    // Give sustained textures a short plateau and overlap their releases.
    if (options.sustain) gain.gain.setValueAtTime(options.volume, time + duration * options.sustain);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
    source.connect(filter).connect(gain);
    this.route(gain, options.bus || this.effects, options.pan || 0, options.reverb || 0);
    const maxOffset = Math.max(0, this.noise.duration - duration - 0.01);
    source.start(time, Math.random() * maxOffset, duration);
    if (options.bus === this.music) this.trackMusicNode(source);
  }

  trackMusicNode(node) {
    this.activeMusicNodes.add(node);
    node.addEventListener?.('ended', () => this.activeMusicNodes.delete(node), { once: true });
  }

  musket(x) {
    this.musketX = (this.musketX * this.musketQueue + (Number.isFinite(x) ? x : this.listenerX)) / (this.musketQueue + 1);
    this.musketQueue++;
  }

  playMusketBurst(count) {
    const time = this.ctx.currentTime;
    const pan = this.spatialPan(this.musketX);
    const level = this.spatialLevel(this.musketX);
    const volume = Math.min(0.46, (0.07 + Math.log2(count + 1) * 0.075) * level);
    this.noiseBurst(time, 0.028, { filter: 3400, q: 0.42, volume: volume * 1.08, pan, reverb: 0.08 });
    this.noiseBurst(time + 0.009, 0.16, { filter: 760, q: 0.48, volume: volume * 0.62, pan, reverb: 0.26 });
    this.tone(96, time, 0.16, { type: 'triangle', endFrequency: 48, volume: volume * 0.22, pan, reverb: 0.18 });
    this.noiseBurst(time + 0.07, 0.54, { filter: 1180, q: 0.22, volume: volume * 0.15, pan, reverb: 0.58 });
    if (count >= 5) this.noiseBurst(time + 0.16, 0.26, { filter: 2200, q: 0.7, volume: volume * 0.08, pan, reverb: 0.42 });
  }

  specialShot(kind, x) {
    if (!this.ctx || this.muted) return;
    const profile = specialProjectileProfile(kind);
    const time = this.ctx.currentTime;
    const pan = this.spatialPan(x);
    const level = this.spatialLevel(x);
    this.noiseBurst(time, profile.heavy ? 0.16 : 0.055, {
      filter: profile.snap, q: profile.twang ? 1.8 : 1.1,
      volume: profile.volume * level, pan, reverb: profile.chime ? 0.38 : 0.18,
    });
    this.tone(profile.body, time, profile.heavy ? 0.36 : 0.18, {
      type: profile.twang ? 'sawtooth' : profile.chime ? 'triangle' : 'square',
      endFrequency: profile.end,
      filterType: 'bandpass',
      filter: profile.twang ? 1900 : profile.snap,
      q: profile.twang ? 2.1 : 1,
      volume: profile.volume * (profile.heavy ? 0.52 : 0.42) * level,
      pan,
      reverb: profile.chime ? 0.48 : 0.22,
    });
    if (profile.chime) {
      this.tone(profile.body * 1.5, time + 0.04, 0.42, {
        type: 'sine', volume: profile.volume * 0.18 * level, pan, reverb: 0.65,
      });
    }
    if (profile.twang) {
      this.tone(profile.body * 0.48, time + 0.018, 0.28, {
        type: 'triangle', endFrequency: profile.end * 0.55,
        volume: profile.volume * 0.18 * level, pan, reverb: 0.28,
      });
    }
  }

  specialImpact(kind, x) {
    if (!this.ctx || this.muted) return;
    const profile = specialProjectileProfile(kind);
    const time = this.ctx.currentTime;
    const pan = this.spatialPan(x);
    const level = this.spatialLevel(x);
    this.noiseBurst(time, profile.heavy ? 0.22 : 0.08, {
      filterType: profile.heavy ? 'lowpass' : 'bandpass',
      filter: profile.heavy ? 720 : profile.snap * 0.74,
      q: profile.heavy ? 0.42 : 1.3,
      volume: profile.volume * (profile.heavy ? 1.15 : 0.72) * level,
      pan,
      reverb: profile.chime ? 0.42 : 0.2,
    });
    this.tone(profile.end, time, profile.heavy ? 0.42 : 0.16, {
      type: profile.chime ? 'triangle' : 'sine',
      endFrequency: Math.max(48, profile.end * 0.52),
      volume: profile.volume * 0.28 * level,
      pan,
      reverb: profile.whisper ? 0.75 : 0.28,
    });
    if (profile.whisper) this.noiseBurst(time + 0.06, 0.38, { filter: 1250, q: 0.65, volume: 0.028 * level, pan, reverb: 0.7 });
  }

  melee(x, heavy = false) {
    if (!this.ctx || this.muted || this.meleeCooldown > 0) return;
    this.meleeCooldown = 0.075 + Math.random() * 0.075;
    const time = this.ctx.currentTime;
    const pan = this.spatialPan(x);
    const level = this.spatialLevel(x) * (heavy ? 1.18 : 1);
    const ring = 860 + Math.random() * 1050;
    this.noiseBurst(time, 0.045, { filter: 1900, q: 1.2, volume: 0.08 * level, pan, reverb: 0.12 });
    this.tone(ring, time, 0.13, { type: 'triangle', endFrequency: ring * 0.64, volume: 0.045 * level, pan, reverb: 0.22 });
    this.tone(ring * 1.47, time + 0.004, 0.09, { type: 'sine', volume: 0.025 * level, pan, reverb: 0.25 });
  }

  torchThrow(x, mounted = false) {
    if (!this.ctx || this.muted) return;
    const time = this.ctx.currentTime;
    const pan = this.spatialPan(x);
    const level = this.spatialLevel(x) * (mounted ? 1.08 : 1);
    this.noiseBurst(time, 0.16, {
      filterType: 'bandpass', filter: mounted ? 920 : 1180, q: 0.55,
      volume: 0.075 * level, pan, reverb: 0.12,
    });
    this.noiseBurst(time + 0.045, 0.11, {
      filter: 3400, q: 1.4, volume: 0.035 * level, pan, reverb: 0.16,
    });
    this.tone(138, time, 0.18, {
      type: 'triangle', endFrequency: 86, volume: 0.025 * level, pan, reverb: 0.1,
    });
  }

  torchImpact(x, y) {
    if (this.structureHitCooldown > 0) return;
    const bus = this.siegeBus(x, y, .32);
    if (!bus) return;
    this.structureHitCooldown = .09;
    const time = this.ctx.currentTime;
    const pan = this.spatialPan(x);
    this.noiseBurst(time, .11, { filterType: 'lowpass', filter: 980, volume: .12, pan, bus });
    this.noiseBurst(time + .015, .2, { filter: 3900, q: 1.2, volume: .075, pan, bus });
    this.tone(76, time, .24, { endFrequency: 42, volume: .045, pan, bus });
  }

  structureHit(type, x, y) {
    if (this.structureHitCooldown > 0) return;
    const bus = this.siegeBus(x, y, .65);
    if (!bus) return;
    this.structureHitCooldown = .16;
    const timber = ['mill', 'lumber_camp', 'dairy_barn', 'english_cottage', 'marketplace'].includes(type);
    const now = this.ctx.currentTime, pan = this.spatialPan(x);
    const pitch = .91 + Math.random() * .18;
    this.tone((timber ? 173 : 104) * pitch, now, .17,
      { type: 'triangle', endFrequency: timber ? 82 : 43, volume: .094, bus, pan });
    this.noiseBurst(now, .19, { filter: timber ? 1620 : 870, q: .62, volume: .16, bus, pan });
    for (let i = 0; i < 3; i++) {
      this.noiseBurst(now + .09 + i * .103 + Math.random() * .045, timber ? .04 : .09,
        { filter: (timber ? 3100 : 1250) * pitch + Math.random() * 920,
          q: timber ? 1.9 : .75, volume: .06 / (i + 1), bus, pan });
    }
  }

  cannonFire(x) {
    if (!this.ctx || this.muted || this.cannonCooldown > 0) return;
    this.cannonCooldown = 0.055;
    const time = this.ctx.currentTime;
    const pan = this.spatialPan(x);
    const level = this.spatialLevel(x);
    this.noiseBurst(time, 0.48, { filterType: 'lowpass', filter: 760, q: 0.35, volume: 0.55 * level, pan, reverb: 0.3 });
    this.tone(72, time, 0.72, { endFrequency: 25, volume: 0.55 * level, pan, reverb: 0.34 });
    this.noiseBurst(time + 0.16, 0.82, { filter: 260, q: 0.3, volume: 0.13 * level, pan, reverb: 0.62 });
  }

  cannonImpact(x) {
    if (!this.ctx || this.muted) return;
    const time = this.ctx.currentTime;
    const pan = this.spatialPan(x);
    const level = this.spatialLevel(x);
    this.tone(54, time, 0.52, { endFrequency: 24, volume: 0.44 * level, pan, reverb: 0.28 });
    this.noiseBurst(time, 0.28, { filterType: 'lowpass', filter: 1150, volume: 0.4 * level, pan, reverb: 0.24 });
    for (let index = 0; index < 4; index++) {
      const delay = 0.025 + Math.random() * 0.14;
      this.noiseBurst(time + delay, 0.04 + Math.random() * 0.06, {
        filter: 1000 + Math.random() * 1800, q: 1.4, volume: 0.055 * level, pan, reverb: 0.3,
      });
    }
  }

  towerShot(x) {
    if (!this.ctx || this.muted) return;
    const time = this.ctx.currentTime;
    const pan = this.spatialPan(x);
    const level = this.spatialLevel(x);
    this.noiseBurst(time, 0.27, {
      filterType: 'lowpass', filter: 920, q: 0.45,
      volume: 0.31 * level, pan, reverb: 0.26,
    });
    this.tone(84, time, 0.44, {
      endFrequency: 32, volume: 0.24 * level, pan, reverb: 0.29,
    });
    this.noiseBurst(time + 0.11, 0.36, {
      filter: 320, q: 0.35, volume: 0.075 * level, pan, reverb: 0.48,
    });
  }

  towerImpact(x) {
    if (!this.ctx || this.muted) return;
    const time = this.ctx.currentTime;
    const pan = this.spatialPan(x);
    const level = this.spatialLevel(x);
    this.noiseBurst(time, 0.16, {
      filterType: 'lowpass', filter: 1250,
      volume: 0.23 * level, pan, reverb: 0.18,
    });
    this.tone(62, time, 0.28, {
      endFrequency: 34, volume: 0.14 * level, pan, reverb: 0.20,
    });
  }

  work(kind, x) {
    if (!this.ctx || this.muted) return;
    const time = this.ctx.currentTime;
    const pan = this.spatialPan(x);
    const level = this.spatialLevel(x);
    if (kind === 'wood') {
      this.noiseBurst(time, 0.055, { filterType: 'lowpass', filter: 540, q: 0.55, volume: 0.14 * level, pan, reverb: 0.06 });
      this.noiseBurst(time + 0.018, 0.06, { filter: 1700, q: 0.85, volume: 0.058 * level, pan, reverb: 0.05 });
      this.noiseBurst(time + 0.052, 0.045, { filter: 950, q: 0.72, volume: 0.046 * level, pan, reverb: 0.04 });
    } else if (kind === 'stone' || kind === 'gold') {
      this.noiseBurst(time, 0.052, { filter: kind === 'gold' ? 1900 : 1450, q: 1.05, volume: 0.09 * level, pan, reverb: 0.12 });
      this.noiseBurst(time + 0.034, 0.08, { filter: 680, q: 0.62, volume: 0.052 * level, pan, reverb: 0.1 });
      this.noiseBurst(time + 0.08, 0.035, { filter: 2600, q: 1.25, volume: 0.028 * level, pan, reverb: 0.08 });
    } else if (kind === 'build') {
      this.noiseBurst(time, 0.04, { filter: 980, q: 0.85, volume: 0.085 * level, pan, reverb: 0.08 });
      this.noiseBurst(time + 0.026, 0.055, { filter: 2100, q: 1.0, volume: 0.04 * level, pan, reverb: 0.08 });
      this.noiseBurst(time + 0.054, 0.055, { filterType: 'lowpass', filter: 360, q: 0.5, volume: 0.062 * level, pan, reverb: 0.08 });
    } else {
      this.noiseBurst(time, 0.18, { filter: 2100, q: 0.35, volume: 0.05 * level, pan, reverb: 0.04 });
      this.noiseBurst(time + 0.07, 0.12, { filter: 3200, q: 0.4, volume: 0.03 * level, pan, reverb: 0.03 });
    }
  }

  clearSiegeEmitters() {
    for (const { bus } of this.siegeEmitters.values()) bus.disconnect();
    this.siegeEmitters.clear();
  }

  // Scheduled crackles and tumbling stones share the gain at their map position.
  // Moving the camera therefore changes even sounds that are already playing.
  siegeBus(x, y, duration) {
    const level = siegeSoundLevel(x, y, this.listenerX, this.listenerY);
    if (!level || !this.ctx || this.muted || this.paused) return null;
    const key = x + ',' + y;
    let emitter = this.siegeEmitters.get(key);
    if (!emitter) {
      const bus = this.ctx.createGain();
      bus.gain.value = level;
      bus.connect(this.effects);
      emitter = { bus, x, y, until: 0 };
      this.siegeEmitters.set(key, emitter);
    }
    emitter.until = Math.max(emitter.until, this.ctx.currentTime + duration);
    return emitter.bus;
  }

  updateSiegeEmitters() {
    for (const [key, emitter] of this.siegeEmitters) {
      if (emitter.until <= this.ctx.currentTime) {
        emitter.bus.disconnect();
        this.siegeEmitters.delete(key);
      } else {
        emitter.bus.gain.value = siegeSoundLevel(emitter.x, emitter.y, this.listenerX, this.listenerY);
      }
    }
  }

  wallImpact(x, y) {
    const bus = this.siegeBus(x, y, 0.5);
    if (!bus) return;
    const now = this.ctx.currentTime;
    const pan = this.spatialPan(x);
    this.noiseBurst(now, 0.13, { bus, pan, filter: 1050, q: 0.65, volume: 0.13 });
    this.tone(124, now, 0.14, { bus, pan, type: 'triangle', endFrequency: 53, volume: 0.08 });
    for (let i = 0; i < 3; i++) {
      this.noiseBurst(now + 0.15 + i * 0.082, 0.055, {
        bus, pan, filter: 1550 + Math.random() * 1300, q: 1.1, volume: 0.06 / (1 + i),
      });
    }
  }

  buildingFire(x, severity, attackers, y) {
    const bus = this.siegeBus(x, y, 1.3);
    if (!bus) return;
    const time = this.ctx.currentTime;
    const pan = this.spatialPan(x);
    const level = Math.min(1.35, Math.sqrt(severity) * 1.26
      + Math.log2(Math.max(1, attackers)) * 0.08);
    const duration = 1.02 + Math.random() * .14;

    // Two overlapping noise bands form a continuous flame bed: low turbulent
    // air below, dry timber hiss above. Short randomized pops keep it alive.
    this.noiseBurst(time, duration, {
      filterType: 'lowpass', filter: 460 + Math.random() * 180, q: 0.28,
      attack: .14, sustain: .7, volume: .071 * level, pan, bus,
    });
    this.noiseBurst(time + 0.025, duration * 0.78, {
      filter: 1250 + Math.random() * 650, q: 0.52,
      attack: .095, sustain: .68, volume: .028 * level, pan, bus,
    });
    const crackles = 2 + Math.min(3, Math.floor(severity * 5));
    for (let index = 0; index < crackles; index++) {
      const delay = 0.06 + Math.random() * duration * 0.72;
      this.noiseBurst(time + delay, 0.025 + Math.random() * 0.04, {
        filter: 2650 + Math.random() * 2100, q: 1.7,
        volume: (0.042 + Math.random() * 0.035) * level, pan, bus,
      });
    }
    if (Math.random() < 0.42) {
      this.tone(68 + Math.random() * 22, time, 0.42, {
        type: 'triangle', endFrequency: 34, volume: 0.027 * level, pan, bus,
      });
    }
  }

  siegeShouts(x, attackers) {
    if (!this.ctx || this.muted) return;
    const time = this.ctx.currentTime;
    const pan = this.spatialPan(x);
    const level = this.spatialLevel(x) * Math.min(1.2, 0.72 + Math.log2(attackers + 1) * 0.14);
    const voices = Math.min(3, 1 + Math.floor(Math.log2(Math.max(1, attackers))));
    for (let index = 0; index < voices; index++) {
      const delay = index * (0.08 + Math.random() * 0.1);
      const base = 112 + Math.random() * 58;
      const duration = 0.25 + Math.random() * 0.22;
      const voicePan = Math.max(-0.9, Math.min(0.9, pan + (Math.random() - 0.5) * 0.18));
      // A sawtooth carrier through two vocal-formant bands makes a short,
      // distant human cry without shipping or repeatedly looping a sample.
      this.tone(base, time + delay, duration, {
        type: 'sawtooth', endFrequency: base * (0.68 + Math.random() * 0.18),
        filterType: 'bandpass', filter: 680 + Math.random() * 260, q: 1.15,
        volume: 0.028 * level, pan: voicePan, reverb: 0.62,
      });
      this.tone(base * 1.015, time + delay, duration * 0.92, {
        type: 'sawtooth', endFrequency: base * 0.74,
        filterType: 'bandpass', filter: 1380 + Math.random() * 520, q: 1.45,
        volume: 0.014 * level, pan: voicePan, reverb: 0.68,
      });
      this.noiseBurst(time + delay, duration * 0.7, {
        filter: 980 + Math.random() * 620, q: 0.72,
        volume: 0.011 * level, pan: voicePan, reverb: 0.58,
      });
    }
  }

  buildingPlaced(x) {
    if (!this.ctx || this.muted) return;
    const time = this.ctx.currentTime;
    const pan = this.spatialPan(x);
    this.noiseBurst(time, 0.12, { filterType: 'lowpass', filter: 680, volume: 0.13, pan, reverb: 0.08 });
    this.noiseBurst(time + 0.045, 0.08, { filterType: 'lowpass', filter: 260, volume: 0.075, pan, reverb: 0.06 });
  }

  buildingComplete(_type, x, nation = 'england') {
    if (!this.ctx || this.muted) return;
    const time = this.ctx.currentTime;
    const pan = this.spatialPan(x);
    const level = this.spatialLevel(x);
    this.work('build', x);
    if (nation === 'ottoman') {
      this.noiseBurst(time + 0.08, 0.09, { filterType: 'lowpass', filter: 340, volume: 0.07 * level, pan, reverb: 0.26 });
      this.noiseBurst(time + 0.13, 0.08, { filter: 1250, q: 0.7, volume: 0.035 * level, pan, reverb: 0.24 });
    } else if (nation === 'hogwarts') {
      this.noiseBurst(time + 0.06, 0.18, { filter: 4200, q: 0.55, volume: 0.025 * level, pan, reverb: 0.62 });
      this.noiseBurst(time + 0.16, 0.2, { filter: 2600, q: 0.42, volume: 0.018 * level, pan, reverb: 0.66 });
    } else if (nation === 'starwars') {
      this.noiseBurst(time + 0.06, 0.12, { filter: 1750, q: 1.25, volume: 0.039 * level, pan, reverb: 0.24 });
      this.noiseBurst(time + 0.1, 0.08, { filter: 3600, q: 1.7, volume: 0.036 * level, pan, reverb: 0.18 });
    } else {
      this.noiseBurst(time + 0.08, 0.08, { filterType: 'lowpass', filter: 420, volume: 0.055 * level, pan, reverb: 0.22 });
      this.noiseBurst(time + 0.13, 0.055, { filter: 1850, q: 0.8, volume: 0.022 * level, pan, reverb: 0.18 });
    }
  }

  buildingDestroyed(type, x, y) {
    if (this.collapseCooldown > 0) return;
    const bus = this.siegeBus(x, y, 1.55);
    if (!bus) return;
    this.collapseCooldown = .16;
    const time = this.ctx.currentTime, pan = this.spatialPan(x);
    const mass = type === 'castle' || type === 'town_center' ? 1 : type === 'tower' ? .86 : .68;
    // Supports crack, then the roof hits its rubble bed late in the 1.45s fall.
    this.tone(76, time, .85, { endFrequency: 24, volume: .33 * mass, pan, bus });
    this.noiseBurst(time, .72, { filterType: 'lowpass', filter: 920, volume: .33 * mass, pan, bus });
    this.noiseBurst(time + .76, .68, { filterType: 'lowpass', filter: 540, attack: .09, volume: .42 * mass, pan, bus });
    this.tone(90, time + .84, .49, { endFrequency: 31, volume: .29 * mass, pan, bus });
    for (let i = 0; i < 9; i++) {
      const delay = .08 + i * .145 + Math.random() * .08;
      this.noiseBurst(time + delay, .10, { filter: 520 + Math.random() * 1700, q: .8, volume: .095 * mass, pan, bus });
      if (i % 2 === 0) this.tone(95 + Math.random() * 90, time + delay, .12,
        { type: 'triangle', endFrequency: 58, volume: .045 * mass, pan, bus });
    }
  }

  unitDeath(type, x) {
    if (!this.ctx || this.muted || this.commandCooldown > 0) return;
    this.commandCooldown = 0.045;
    const time = this.ctx.currentTime;
    const pan = this.spatialPan(x);
    const level = this.spatialLevel(x);
    this.noiseBurst(time, 0.12, { filterType: 'lowpass', filter: type === 'gun' ? 620 : 940, volume: 0.055 * level, pan, reverb: 0.08 });
    this.tone(type === 'cav' ? 82 : 112, time, 0.16, { endFrequency: 54, volume: 0.035 * level, pan, reverb: 0.07 });
  }

  command(kind = 'move', units = []) {
    if (!this.ctx || !this.pageActive || this.paused || this.muted || !this.settings.effects) return;
    this.unitAudio.respond(kind, units);
    if (this.commandCooldown > 0) return;
    this.commandCooldown = 0.035;
    const time = this.ctx.currentTime;
    const profile = commandSoundProfile(kind);
    this.noiseBurst(time, 0.045, { filterType: 'lowpass', filter: profile.body, volume: profile.volume, reverb: 0.045 });
    this.noiseBurst(time + 0.012, 0.026, { filter: profile.snap, q: 0.9, volume: profile.volume * 0.58, reverb: 0.055 });
    if (kind === 'attack' || kind === 'build' || kind === 'gather') {
      this.noiseBurst(time + 0.028, 0.055, {
        filterType: 'lowpass', filter: profile.thud, q: 0.5,
        volume: profile.volume * 0.72, reverb: 0.05,
      });
    }
  }

  unitReady(x, nation = 'england', unitType = 'villager') {
    if (!this.ctx || this.muted) return;
    const time = this.ctx.currentTime;
    const pan = this.spatialPan(x);
    const level = this.spatialLevel(x);
    this.noiseBurst(time, 0.07, { filterType: 'lowpass', filter: 720, volume: 0.035 * level, pan, reverb: 0.08 });
    if (nation === 'ottoman') {
      this.noiseBurst(time + 0.05, 0.08, { filterType: 'lowpass', filter: 300, volume: 0.05 * level, pan, reverb: 0.2 });
      this.noiseBurst(time + 0.09, 0.07, { filter: 1200, q: 0.75, volume: 0.026 * level, pan, reverb: 0.24 });
    } else if (nation === 'hogwarts') {
      this.noiseBurst(time + 0.025, 0.15, { filter: 3900, q: 0.5, volume: 0.024 * level, pan, reverb: 0.62 });
      this.noiseBurst(time + 0.12, 0.16, { filter: 2600, q: 0.42, volume: 0.018 * level, pan, reverb: 0.64 });
    } else if (nation === 'starwars') {
      this.noiseBurst(time + 0.025, 0.08, { filter: 1750, q: 1.3, volume: 0.034 * level, pan, reverb: 0.18 });
      this.noiseBurst(time + 0.05, 0.045, { filter: 4200, q: 1.8, volume: 0.025 * level, pan, reverb: 0.14 });
    } else {
      const military = !unitType.includes('villager') && unitType !== 'wizard_worker' && unitType !== 'starwars_mechanic';
      this.noiseBurst(time + 0.05, 0.08, { filter: military ? 1220 : 940, q: 0.7, volume: 0.036 * level, pan, reverb: 0.12 });
      this.noiseBurst(time + 0.1, 0.055, { filter: military ? 620 : 460, q: 0.55, volume: 0.024 * level, pan, reverb: 0.1 });
    }
  }

  updateWorkSounds(dt, world) {
    this.workCooldown -= dt;
    if (this.workCooldown > 0 || world?.state !== 'running') return;
    const workers = findNearestAudibleMatch(world.units, this.listenerX,
      unit => unit.alive && unit.type === 'villager' && unit.state === 'work' && unit.job);
    const worker = workers.entity;
    if (!worker) {
      this.workCooldown = 0.35;
      return;
    }
    const target = world.resources.find(resource => resource.id === worker.job.targetId)
      || world.buildings.find(building => building.id === worker.job.targetId);
    const kind = workerSoundKind(worker, target);
    if (kind) this.work(kind, worker.x);
    this.workCooldown = Math.max(0.22, 0.78 / Math.sqrt(Math.min(9, workers.count)))
      + Math.random() * 0.12;
  }

  updateMovementSounds(dt, world) {
    this.movementCooldown -= dt;
    if (this.muted || !this.settings.effects || this.movementCooldown > 0 || world?.state !== 'running') return;
    // A distant column at the same horizontal position must not drown out
    // the group beside the camera. Scan once, then mix just one cadence.
    let unit = null, nearest = 900, count = 0;
    for (const candidate of world.units) {
      if (!candidate.alive || !candidate.moving || candidate.trainRide?.aboard) continue;
      const distance = Math.hypot(candidate.x - this.listenerX, candidate.y - this.listenerY);
      if (distance >= 900) continue;
      count++;
      if (distance < nearest) { unit = candidate; nearest = distance; }
    }
    if (!unit) {
      this.movementCooldown = 0.18;
      return;
    }
    if (this.unitAudio.step(unit, count, this.listenerX, this.listenerY)) {
      this.movementCooldown = unit.type === 'cav' ? .43 : .38;
      return;
    }
    const time = this.ctx.currentTime;
    const pan = this.spatialPan(unit.x);
    const level = this.spatialLevel(unit.x);
    if (unit.type === 'cav') {
      this.noiseBurst(time, 0.055, { filterType: 'lowpass', filter: 680, volume: 0.045 * level, pan, reverb: 0.04 });
      this.noiseBurst(time + 0.11, 0.05, { filterType: 'lowpass', filter: 520, volume: 0.04 * level, pan, reverb: 0.04 });
    } else if (unit.type === 'gun') {
      this.noiseBurst(time, 0.16, { filter: 520, q: 1.1, volume: 0.045 * level, pan, reverb: 0.06 });
      this.noiseBurst(time + 0.08, 0.1, { filterType: 'lowpass', filter: 300, q: 0.5, volume: 0.032 * level, pan, reverb: 0.06 });
    } else {
      this.noiseBurst(time, 0.07, { filterType: 'lowpass', filter: 820, volume: 0.026 * level, pan, reverb: 0.025 });
    }
    this.movementCooldown = Math.max(0.095, 0.42 / Math.sqrt(Math.min(16, count)))
      + Math.random() * 0.045;
  }

  updateNatureSounds(dt, world) {
    this.natureCooldown -= dt;
    if (this.natureCooldown > 0 || world?.state !== 'running') return;
    if (this.combatIntensity(world) >= 5) {
      this.natureCooldown = 1.5;
      return;
    }
    const time = this.ctx.currentTime;
    const pan = Math.random() * 1.4 - 0.7;
    const start = 1850 + Math.random() * 750;
    this.tone(start, time, 0.11, { type: 'sine', endFrequency: start * 1.22, volume: 0.012, pan, reverb: 0.55 });
    this.tone(start * 1.08, time + 0.16, 0.13, { type: 'sine', endFrequency: start * 1.34, volume: 0.01, pan, reverb: 0.6 });
    this.natureCooldown = 5 + Math.random() * 11;
  }

  updateSiegeSounds(dt, world) {
    this.siegeScanCooldown -= dt;
    this.siegeFireCooldown -= dt;
    this.siegeShoutCooldown -= dt;
    if (world?.state !== 'running' || this.muted) {
      this.activeSiege = null;
      return;
    }

    if (this.siegeScanCooldown <= 0) {
      const previousId = this.activeSiege?.building.id;
      this.activeSiege = findNearestBuildingSiege(world, this.listenerX, SIEGE_DAMAGE_MEMORY, this.listenerY);
      const active = this.activeSiege?.building;
      let nearestDistance = active
        ? Math.hypot(active.x - this.listenerX, active.y - this.listenerY) : FIRE_HEARING_RADIUS;
      for (const building of world.buildings || []) {
        if (!building.alive || !building.ignited) continue;
        const distance = Math.hypot(building.x - this.listenerX, building.y - this.listenerY);
        if (distance >= FIRE_HEARING_RADIUS || (this.activeSiege?.building.ignited && distance >= nearestDistance)) continue;
        nearestDistance = distance;
        this.activeSiege = {
          building, attackers: 1, severity: Math.max(0.3, 1 - building.hp / building.maxHp),
          ambientOnly: true,
        };
      }
      this.siegeScanCooldown = 0.18;
      if (this.activeSiege && this.activeSiege.building.id !== previousId) {
        this.siegeFireCooldown = 0;
        this.siegeShoutCooldown = 0.35 + Math.random() * 0.45;
      }
    }

    const siege = this.activeSiege;
    if (!siege?.building.alive || (siege.ambientOnly && !siege.building.ignited)
      || !siegeSoundLevel(siege.building.x, siege.building.y, this.listenerX, this.listenerY)) return;
    if (this.siegeFireCooldown <= 0 && siege.building.ignited) {
      const b = siege.building;
      const suppression = b.repairing ? Math.min(1, (b.repairProgress || 0) / .72) : 0;
      const intensity = Math.min(1, .3 + .9 * (1 - b.hp / b.maxHp)) * (1 - suppression);
      this.buildingFire(b.x, intensity, siege.attackers, b.y);
      this.siegeFireCooldown = .56 + Math.random() * .12;
    }
    if (!siege.ambientOnly && this.siegeShoutCooldown <= 0) {
      this.siegeShouts(siege.building.x, siege.attackers);
      this.siegeShoutCooldown = Math.max(1.55, 4.4 / Math.sqrt(Math.min(16, siege.attackers)))
        + Math.random() * 1.55;
    }
  }

  combatIntensity(world) {
    let engaged = world?.projectiles?.length || 0;
    for (const unit of world?.units || []) {
      if (unit.alive && (unit.target?.alive || unit.fireT > 0)) engaged++;
      if (engaged >= 18) break;
    }
    return engaged;
  }

  nextTrack(world) {
    const battle = this.combatIntensity(world) >= 10;
    if (battle) return 'banners';
    if (!this.trackBag.length) {
      const order = campaignTrackOrder(this.playerNation, this.sideNations);
      this.trackBag = this.lastScheduledTrack ? shuffled(order) : order;
      if (this.trackBag.length > 1 && this.trackBag[0] === this.lastScheduledTrack) {
        [this.trackBag[0], this.trackBag[1]] = [this.trackBag[1], this.trackBag[0]];
      }
    }
    return this.trackBag.shift();
  }

  scheduleTrackBar(trackId, barIndex, startTime) {
    const track = TRACKS[trackId];
    const beat = 60 / track.tempo;
    const bar = beat * 4;
    const scaleNote = (degree, octave = 0) => midiToHz(track.root + track.scale[((degree % 7) + 7) % 7] + 12 * octave);
    const chord = track.chords[barIndex];
    for (let voice = 0; voice < chord.length; voice++) {
      const degree = chord[voice];
      const options = track.color === 'lute' || track.color === 'celesta'
        ? { type: 'triangle', attack: 0.006, release: bar * 0.7, filter: 1900, volume: 0.017 }
        : { type: 'sawtooth', attack: track.color === 'wire' ? 0.018 : 0.32, release: 0.75, filter: track.color === 'march' ? 1250 : track.color === 'wire' ? 1650 : 980, volume: 0.011 };
      this.tone(scaleNote(degree, voice === 2 ? 0 : -1), startTime, bar * 0.96, {
        ...options, bus: this.music, pan: (voice - 1) * 0.28, reverb: 0.56,
      });
    }
    this.tone(scaleNote(chord[0], -2), startTime, beat * 1.75, {
      type: 'triangle', attack: 0.035, release: 0.6, filter: 620, volume: 0.027,
      bus: this.music, pan: -0.08, reverb: 0.18,
    });
    this.tone(scaleNote(chord[0], -2), startTime + beat * 2, beat * 1.7, {
      type: 'triangle', attack: 0.025, release: 0.55, filter: 580, volume: 0.022,
      bus: this.music, pan: 0.08, reverb: 0.16,
    });
    for (let step = 0; step < 8; step++) {
      const degree = track.motif[(barIndex * 2 + step) % track.motif.length];
      if (degree === null) continue;
      const noteTime = startTime + step * beat / 2;
      const isLute = track.color === 'lute';
      const isCelesta = track.color === 'celesta';
      const isWire = track.color === 'wire';
      this.tone(scaleNote(degree, 0), noteTime, isLute ? beat * 0.72 : beat * 0.92, {
        type: isLute || isCelesta ? 'triangle' : track.color === 'reed' || isWire ? 'square' : 'triangle',
        attack: isLute || isCelesta ? 0.005 : isWire ? 0.012 : 0.045,
        release: isLute ? 0.48 : isCelesta ? 0.62 : 0.28,
        filter: isLute ? 2400 : isCelesta ? 5200 : track.color === 'reed' ? 1250 : isWire ? 1750 : 1800,
        volume: isLute ? 0.028 : isCelesta ? 0.019 : isWire ? 0.017 : 0.021,
        bus: this.music, pan: step % 2 ? 0.2 : -0.2, reverb: isCelesta ? 0.72 : isLute ? 0.36 : isWire ? 0.28 : 0.5,
      });
      if (isCelesta && step % 3 === 0) {
        this.tone(scaleNote(degree, 1), noteTime + beat * 0.08, beat * 0.8, {
          type: 'sine', attack: 0.004, release: 0.7, filter: 6200,
          volume: 0.009, bus: this.music, pan: step % 2 ? 0.28 : -0.28, reverb: 0.78,
        });
      }
      if (isWire && step % 4 === 0) {
        this.noiseBurst(noteTime + beat * 0.04, 0.045, {
          filter: 3100, q: 1.8, volume: 0.0085, bus: this.music,
          pan: step % 2 ? 0.32 : -0.32, reverb: 0.2,
        });
      }
    }
    if (track.color === 'lute' || track.color === 'march') {
      for (const drumBeat of track.color === 'march' ? [0, 1, 2, 3] : [0, 1.5, 2.75]) {
        const drumTime = startTime + drumBeat * beat;
        this.noiseBurst(drumTime, 0.1, { filterType: 'lowpass', filter: 480, volume: track.color === 'march' ? 0.035 : 0.022, bus: this.music, pan: -0.12, reverb: 0.18 });
        this.tone(track.color === 'march' ? 92 : 118, drumTime, 0.12, { endFrequency: 62, volume: 0.024, bus: this.music, pan: -0.12, reverb: 0.12 });
      }
    }
    this.lastScheduledTrack = trackId;
    if (barIndex === 0) {
      if (startTime <= this.ctx.currentTime + 0.12) this.currentTrack = trackId;
      else this.pendingTrack = { id: trackId, startTime };
    }
    this.musicNextTime = startTime + bar + (barIndex === track.chords.length - 1 ? 0.9 : 0);
  }

  scheduleNextMusicBar(world) {
    if (this.opening && !this.scheduledTrack) {
      // Give asynchronous decoding a short head start on the first bar.
      // A missing recording never blocks gameplay or leaves the score silent.
      if (!this.theme && this.ctx.currentTime < this.musicNextTime + 1.5) return;
      if (this.theme) {
        const source = this.ctx.createBufferSource();
        const gain = this.ctx.createGain();
        gain.gain.value = .52;
        source.buffer = this.theme;
        source.connect(gain).connect(this.music);
        this.trackMusicNode(source);
        const when = this.ctx.currentTime + .045;
        source.start(when);
        this.currentTrack = 'dawn';
        this.musicNextTime = when + this.theme.duration - .55;
        this.opening = false;
        return;
      }
      this.opening = false;
    }
    if (!this.scheduledTrack || this.scheduledTrack.bar >= TRACKS[this.scheduledTrack.id].chords.length) {
      this.scheduledTrack = { id: this.nextTrack(world), bar: 0 };
    }
    const startTime = Math.max(this.ctx.currentTime + 0.08, this.musicNextTime);
    this.scheduleTrackBar(this.scheduledTrack.id, this.scheduledTrack.bar, startTime);
    this.scheduledTrack.bar++;
  }

  update(dt, world, listenerX = this.listenerX, listenerY = this.listenerY) {
    if (!this.ctx || !this.pageActive || this.ctx.state !== 'running') return;
    this.listenerX = Number.isFinite(listenerX) ? listenerX : this.listenerX;
    this.listenerY = Number.isFinite(listenerY) ? listenerY : this.listenerY;
    this.updateSiegeEmitters();
    if (this.pendingTrack && this.ctx.currentTime >= this.pendingTrack.startTime) {
      this.currentTrack = this.pendingTrack.id;
      this.pendingTrack = null;
    }
    this.musketCooldown -= dt;
    this.meleeCooldown -= dt;
    this.cannonCooldown -= dt;
    this.collapseCooldown -= dt;
    this.structureHitCooldown -= dt;
    this.commandCooldown -= dt;
    if (!this.muted && this.musketQueue > 0 && this.musketCooldown <= 0) {
      this.playMusketBurst(this.musketQueue);
      this.musketQueue = 0;
      this.musketCooldown = 0.055 + Math.random() * 0.055;
    } else if (this.muted) {
      this.musketQueue = 0;
    }
    this.updateWorkSounds(dt, world);
    this.updateMovementSounds(dt, world);
    this.updateSiegeSounds(dt, world);
    this.updateNatureSounds(dt, world);
    if (world && this.musicNextTime <= this.ctx.currentTime + 1) {
      this.scheduleNextMusicBar(world);
    }
  }
}

export const sfx = new Soundscape();
