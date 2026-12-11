// commands.mp3 is a single mono atlas. Each [offset, duration] in seconds is
// followed by a silent guard to tolerate decoder padding and variable rates.
export const COMMAND_CLIPS = Object.freeze({
  orders: [0.0, 1.52],
  ready: [1.68, 1.33],
  command: [3.17, 1.33],
  march: [4.66, 1.41],
  move: [6.23, 1.2],
  ranks: [7.59, 1.15],
  ride: [8.9, 1.13],
  advance: [10.19, 0.92],
  banner: [11.27, 1.17],
  charge: [12.6, 0.93],
  wheels: [13.69, 1.18],
  guns: [15.03, 1.11],
  neigh: [16.3, 1.71],
  whinny: [18.17, 1.89],
  snort: [20.22, 1.02],
  boot0: [21.4, 0.36],
  boot1: [21.92, 0.36],
  hoof0: [22.44, 0.36],
  hoof1: [22.96, 0.36],
  kit0: [23.48, 0.36],
  kit1: [24.0, 0.36],
  marching: [24.52, 1.73],
  gallop: [26.41, 1.7],
  muster: [28.27, 0.74],
});

export function troopProfile(units) {
  let horses = 0, foot = 0, crew = 0;
  for (const u of units) {
    if (!u.alive || u.entityKind === 'building' || u.type === 'villager' || u.trainRide?.aboard) continue;
    if (u.type === 'cav') horses++;
    else if (u.type === 'gun' || u.type === 'starwars_pulse_cannon') crew++;
    else foot++;
  }
  return { horses, foot, crew };
}

const RESPONSES = {
  select: ['orders', 'ready', 'command'],
  move: ['march', 'move', 'ranks', 'advance'],
  ride: ['ride', 'advance'],
  attack: ['charge', 'banner'],
  horse: ['neigh', 'whinny'],
};

// One reply per command regardless of formation size. Audio timing uses the
// hardware clock so changing simulation speed cannot double the chatter.
export class UnitAudio {
  constructor(soundscape) {
    this.sound = soundscape;
    this.buffer = null;
    this.active = new Set();
    this.reset();
  }

  reset() {
    for (const node of this.active) node.stop();
    this.active.clear();
    this.next = {};
    this.lastReply = -Infinity;
    this.lastKind = null;
    this.lastVoice = -Infinity;
    this.lastHorse = -Infinity;
    this.stepIndex = 0;
  }

  phrase(key) {
    const options = RESPONSES[key];
    const i = this.next[key] ?? 0;
    this.next[key] = (i + 1) % options.length;
    return options[i];
  }

  play(name, level, delay = 0, pan = 0) {
    const { ctx, effects } = this.sound;
    const [offset, duration] = COMMAND_CLIPS[name];
    const source = ctx.createBufferSource();
    source.buffer = this.buffer;
    source.playbackRate.value = .96 + Math.random() * .075;
    const gain = ctx.createGain();
    gain.gain.value = level;
    source.connect(gain);
    this.sound.route(gain, effects, pan, .13);
    this.active.add(source);
    source.addEventListener('ended', () => this.active.delete(source), { once: true });
    source.start(ctx.currentTime + delay, offset, duration);
  }

  respond(kind, units) {
    if (!this.buffer || !units?.length || !['select', 'move', 'attack'].includes(kind)) return;
    const now = this.sound.ctx.currentTime;
    const selecting = kind === 'select';
    // A quick destination click must still produce footfalls after selection.
    if (now - this.lastReply < .95 && (selecting || this.lastKind !== 'select')) return;
    const { horses, foot, crew } = troopProfile(units);
    const count = horses + foot + crew;
    if (!count) return;
    this.lastReply = now;
    this.lastKind = kind;
    const mounted = horses > 0 && horses >= foot + crew;
    const artillery = crew > foot + horses;
    const level = count === 1 ? .25 : .38;
    if (selecting) {
      if (horses && now - this.lastHorse > 4) {
        this.play(this.phrase('horse'), mounted ? .53 : .29, 0, .16);
        this.lastHorse = now;
        if (mounted) return;
      }
      if (mounted) {
        this.play('snort', .42);
        return;
      }
      this.play(count > 1 ? 'muster' : 'kit' + (this.stepIndex++ % 2), count > 1 ? .28 : .065);
    } else {
      if (horses) this.play('gallop', mounted ? level : .2, .02, .16);
      if (foot || crew) this.play('marching', mounted ? .18 : level, .07, -.12);
    }

    if (now - this.lastVoice < 1.65) return;
    const voice = kind === 'attack' ? this.phrase('attack')
      : selecting ? (artillery ? 'guns' : this.phrase('select'))
      : artillery ? 'wheels' : this.phrase(mounted ? 'ride' : 'move');
    this.play(voice, .70, .03);
    this.lastVoice = now;
  }

  // Keep ongoing movement below direct acknowledgements. A single shared
  // cadence is enough for nearby ranks even in a very large army.
  step(unit, count, x, y) {
    if (!this.buffer || unit.type === 'villager' || unit.type === 'gun') return false;
    const distance = Math.hypot(unit.x - x, unit.y - y);
    const horse = unit.type === 'cav';
    if (distance < 900 && this.sound.ctx.currentTime - this.lastReply > 1.6) {
      const level = (.08 + Math.min(count, 12) * .006) * (1 - distance / 900);
      const pan = this.sound.spatialPan(unit.x);
      this.play((horse ? 'hoof' : 'boot') + (this.stepIndex++ % 2), level, 0, pan);
      if (horse) this.play('hoof1', level * .75, .11, pan);
    }
    return true;
  }
}
