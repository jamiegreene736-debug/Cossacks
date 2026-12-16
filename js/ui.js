import { royalPortrait } from './gfx/royal-guard.js';
import { PIRATE_PORT } from './gfx/pirate-village.js';
// DOM HUD and contextual command cards.

import {
  NATIONS, UNIT_TYPES, BUILDING_TYPES, CHEESE_BATCH, PRINTABLE_MODELS, RESOURCE_KEYS,
  CPU_DIFFICULTIES, DEFAULT_CPU_DIFFICULTY, getTrainableUnitTypes,
  canNationBuildBuilding,
} from './config.js';
import { WORLD_COUNTRIES, WORLD_COUNTRY_BY_CODE, countryFlag } from './countries.js';
import {
  formatCost, getBuildingEconomyStats, getEconomyBreakdown,
  getFieldAttachmentStatus, getGatherAssignmentStats, getRallyTarget,
  MARKET_TRADE_INPUT, MARKET_TRADE_OUTPUT,
} from './economy.js';
import { formatPeaceTime, isPeaceTime } from './truce.js';
import { areAlliedSides, isPlayerTeam, playerTeam } from './teams.js';
import { getVillagerStatus } from './villager-status.js';

import { passengers, TRAIN_SEATS, villageTrain } from './train-passengers.js';
import { circuitLength } from './railway-geometry.js';

const $ = id => document.getElementById(id);
let callbacks = {};
let selectedNation = 'england';
let selectedDifficulty = null;
let selectedStartMode = 'standard';
let selectedWorldCountry = 'GB';
let lastSelectionKey = '';
let lastEconomyCards = null;
let toastTimer = 0;
let activePlacementType = null;
let localSide = 0;

const START_MODES = Object.freeze({
  standard: Object.freeze({
    name: 'Standard',
    summary: 'Balanced start for every realm.',
    detail: 'Standard opening: every realm begins with the same resources.',
    startLabel: 'Found Your Empire',
  }),
  unlimited: Object.freeze({
    name: 'Unlimited Command',
    summary: 'Only your realm gets endless resources and ten villagers.',
    detail: 'Unlimited Command: your realm starts with endless resources and ten ready villagers. CPU realms stay standard.',
    startLabel: 'Found Unlimited Empire',
  }),
});

export function setLocalSide(sideIndex = 0) {
  localSide = Number.isInteger(sideIndex) && sideIndex >= 0 ? sideIndex : 0;
  lastSelectionKey = '';
  lastEconomyCards = null;
}

export function initMenu(menuCallbacks) {
  const difficultyOptions = $('difficulty-options');
  for (const [key, difficulty] of Object.entries(CPU_DIFFICULTIES)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.difficulty = key;
    button.setAttribute('aria-pressed', 'false');
    const name = document.createElement('b');
    name.textContent = difficulty.name;
    const summary = document.createElement('span');
    summary.textContent = difficulty.summary;
    button.append(name, summary);
    button.addEventListener('click', () => selectDifficulty(key));
    difficultyOptions.appendChild(button);
  }
  const startModeOptions = $('start-mode-options');
  for (const [key, mode] of Object.entries(START_MODES)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.startMode = key;
    button.setAttribute('aria-pressed', 'false');
    const name = document.createElement('b');
    name.textContent = mode.name;
    const summary = document.createElement('span');
    summary.textContent = mode.summary;
    button.append(name, summary);
    button.addEventListener('click', () => selectStartMode(key));
    startModeOptions.appendChild(button);
  }
  selectStartMode(selectedStartMode);

  const select = $('sel-player-nation');
  for (const [key, nation] of Object.entries(NATIONS)) {
    if (nation.playable === false) continue;
    const option = document.createElement('option');
    option.value = key;
    option.textContent = nation.name;
    select.appendChild(option);
  }
  select.value = selectedNation;
  updateNationPreview();
  select.addEventListener('change', () => {
    selectedNation = select.value;
    updateNationPreview();
  });
  const countrySelect = $('sel-world-country');
  for (const country of WORLD_COUNTRIES) {
    const option = document.createElement('option');
    option.value = country.code;
    option.textContent = `${countryFlag(country.code)} ${country.name}`;
    countrySelect.appendChild(option);
  }
  countrySelect.value = selectedWorldCountry;
  countrySelect.addEventListener('change', () => {
    selectedWorldCountry = countrySelect.value;
  });
  $('world-country-count').textContent = `${WORLD_COUNTRIES.length} countries represented`;
  const startButton = $('btn-start');
  startButton.addEventListener('click', async () => {
    if (!selectedDifficulty || startButton.getAttribute('aria-busy') === 'true') return;
    startButton.setAttribute('aria-busy', 'true');
    startButton.disabled = true;
    startButton.textContent = 'Preparing battlefield…';
    const enemyNation = selectedNation === 'england' ? 'ottoman' : 'england';
    try {
      await menuCallbacks.onStart({
        playerNation: selectedNation,
        enemyNation,
        allyNations: selectedNation === 'england' ? ['hogwarts', 'starwars'] : ['hogwarts'],
        enemyAllyNation: 'nightmare_circus',
        worldCountry: selectedWorldCountry,
        difficulty: selectedDifficulty,
        startMode: selectedStartMode,
      });
    } catch (error) {
      toast(error?.message || 'The battlefield could not be prepared.', 'danger');
    } finally {
      startButton.removeAttribute('aria-busy');
      startButton.textContent = START_MODES[selectedStartMode].startLabel;
      startButton.disabled = !selectedDifficulty;
    }
  });
  $('btn-host-multiplayer').addEventListener('click', () => {
    const role = document.querySelector('input[name="multiplayer-role"]:checked')?.value || 'ally';
    menuCallbacks.onMultiplayerHost?.(role);
  });
  $('btn-join-multiplayer').addEventListener('click', () => (
    menuCallbacks.onMultiplayerJoin?.($('multiplayer-offer').value)
  ));
  $('btn-apply-answer').addEventListener('click', () => (
    menuCallbacks.onMultiplayerAnswer?.($('multiplayer-answer').value)
  ));
  $('btn-load-save').addEventListener('click', () => menuCallbacks.onLoad?.());
  $('btn-delete-save').addEventListener('click', () => menuCallbacks.onDelete?.());
}

export function setMultiplayerStatus(message) {
  const status = $('multiplayer-status');
  if (status) status.textContent = message || 'Offline';
}

export function setMultiplayerOffer(value) {
  const field = $('multiplayer-offer');
  if (field) field.value = value || '';
}

export function setMultiplayerAnswer(value) {
  const field = $('multiplayer-answer');
  if (field) field.value = value || '';
}

function selectDifficulty(difficulty) {
  if (!CPU_DIFFICULTIES[difficulty]) return;
  selectedDifficulty = difficulty;
  for (const button of $('difficulty-options').querySelectorAll('button[data-difficulty]')) {
    const active = button.dataset.difficulty === difficulty;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  }
  const nationStep = $('nation-step');
  nationStep.classList.remove('locked');
  nationStep.setAttribute('aria-disabled', 'false');
  $('sel-player-nation').disabled = false;
  $('sel-world-country').disabled = false;
  $('btn-start').disabled = false;
  $('preview-difficulty').textContent = CPU_DIFFICULTIES[difficulty].name.toLowerCase();
}

function selectStartMode(startMode) {
  if (!START_MODES[startMode]) return;
  selectedStartMode = startMode;
  for (const button of $('start-mode-options').querySelectorAll('button[data-start-mode]')) {
    const active = button.dataset.startMode === startMode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  }
  $('start-mode-summary').textContent = START_MODES[startMode].detail;
  $('btn-start').textContent = START_MODES[startMode].startLabel;
}

function updateNationPreview() {
  const player = NATIONS[selectedNation];
  const enemyKey = selectedNation === 'england' ? 'ottoman' : 'england';
  $('preview-name').textContent = player.name;
  $('preview-blurb').textContent = player.blurb;
  $('preview-enemy').textContent = NATIONS[enemyKey].name;
  $('scenario-allies').textContent = player.name + ' + Hogwarts' + (selectedNation === 'england' ? ' + StarWars' : '');
  $('scenario-rivals').textContent = [enemyKey, 'nightmare_circus', 'pirates'].map(key => NATIONS[key].name).join(' + ');
  $('preview-crest').textContent = player.name[0];
  $('preview-crest').style.background = player.coat;
}

export function bindControls(cbs) {
  callbacks = cbs;
  $('btn-pause').addEventListener('click', cbs.onPause);
  $('btn-speed').addEventListener('click', cbs.onSpeed);
  $('btn-view-left').addEventListener('click', () => cbs.onView?.(-1));
  $('btn-view-right').addEventListener('click', () => cbs.onView?.(1));
  $('btn-zoom-out').addEventListener('click', () => cbs.onZoom?.(-1));
  $('btn-zoom-in').addEventListener('click', () => cbs.onZoom?.(1));
  $('btn-idle-villager').addEventListener('click', () => cbs.onSelectIdleVillager?.());
  $('btn-halt').addEventListener('click', cbs.onHalt);
  $('btn-again').addEventListener('click', cbs.onAgain);
  $('btn-resume').addEventListener('click', cbs.onPause);
  $('btn-save').addEventListener('click', () => cbs.onSave?.(false));
  $('btn-save-exit').addEventListener('click', () => cbs.onSave?.(true));
  $('volume-master').addEventListener('input', event => cbs.onAudio?.({ master: Number(event.target.value) / 100 }));
  $('volume-effects').addEventListener('input', event => cbs.onAudio?.({ effects: Number(event.target.value) / 100 }));
  $('volume-music').addEventListener('input', event => cbs.onAudio?.({ music: Number(event.target.value) / 100 }));
  $('pause-music').addEventListener('change', event => cbs.onAudio?.({ pauseMusic: event.target.value }));
  $('btn-mute').addEventListener('click', () => cbs.onMute?.());
  $('btn-cancel-placement').addEventListener('click', () => cbs.onCancelPlacement?.());
  $('btn-rotate-placement-left').addEventListener('click', () => cbs.onRotatePlacement?.(-15));
  $('btn-rotate-placement-right').addEventListener('click', () => cbs.onRotatePlacement?.(15));
  $('btn-reset-placement-rotation').addEventListener('click', () => cbs.onSetPlacementRotation?.(0));
  $('placement-rotation').addEventListener('input', event => cbs.onSetPlacementRotation?.(Number(event.target.value)));
  $('command-grid').addEventListener('click', event => {
    const button = event.target.closest('button[data-action]');
    if (!button || button.disabled) return;
    cbs.onCommand?.({
      action: button.dataset.action,
      type: button.dataset.type,
      fromResource: button.dataset.fromResource,
      toResource: button.dataset.toResource,
      amount: Number(button.dataset.amount || 0),
      count: Number(button.dataset.count || 1),
    });
  });
  for (const button of $('formation-buttons').querySelectorAll('button[data-formation]')) {
    button.addEventListener('click', () => cbs.onFormation(button.dataset.formation));
  }
}

export function showBattleHud(world) {
  $('overlay-start').classList.add('hidden');
  $('overlay-end').classList.add('hidden');
  hidePauseMenu();
  for (const id of ['hud-top', 'btn-idle-villager', 'time-controls', 'panel', 'minimap', 'hint-bar']) {
    $(id).classList.remove('hidden');
  }
  const localTeam = world.sides[localSide]?.team ?? playerTeam(world);
  const playerAllies = world.sides
    .filter((_side, sideIndex) => sideIndex !== localSide && world.sides[sideIndex]?.team === localTeam)
    .map(side => NATIONS[side.nation].name);
  const playerNames = [NATIONS[world.sides[localSide].nation].name, ...playerAllies];
  const playerTeamLabel = playerNames.join(' + ');
  $('hud-player-nation').textContent = playerTeamLabel;
  $('hud-player-nation').title = playerTeamLabel;
  const rivals = world.sides
    .filter((_side, sideIndex) => world.sides[sideIndex]?.team !== localTeam)
    .map(side => NATIONS[side.nation].name);
  const rivalTeamLabel = rivals.join(' + ');
  $('hud-enemy-nation').textContent = rivals.map(name => name === NATIONS.pirates.name ? 'Pirates'
    : name === NATIONS.nightmare_circus.name ? 'Circus' : name.replace(' Empire','')).join(' + ');
  $('hud-enemy-nation').title = rivalTeamLabel;
  const difficulty = CPU_DIFFICULTIES[world.difficulty] || CPU_DIFFICULTIES[DEFAULT_CPU_DIFFICULTY];
  const rivalRoleLabel = `${difficulty.name} CPU rival team`;
  $('hud-enemy-role').textContent = rivalRoleLabel;
  $('hud-enemy-role').title = rivalRoleLabel;
  $('player-crest').textContent = NATIONS[world.sides[localSide].nation].name[0];
  $('player-crest').style.background = NATIONS[world.sides[localSide].nation].coat;
  const country = WORLD_COUNTRY_BY_CODE[world.worldCountry];
  $('hud-world-country').textContent = country
    ? `${countryFlag(country.code)} World Park: ${country.name}` : 'World Park';
  $('enemy-crest').textContent = NATIONS[world.sides[1].nation].name[0];
  $('enemy-crest').style.background = NATIONS[world.sides[1].nation].coat;
  lastSelectionKey = '';
  lastEconomyCards = null;
}

export function setPauseLabel(paused) {
  $('btn-pause').innerHTML = paused ? '&#9654;' : '&#10074;&#10074;';
}

export function setViewDirection(label) {
  $('view-direction').textContent = label;
}

export function showPauseMenu(audioSettings) {
  $('pause-save-status').textContent = '';
  setAudioControls(audioSettings);
  $('overlay-pause').classList.remove('hidden');
  $('btn-resume').focus();
}

export function hidePauseMenu() { $('overlay-pause').classList.add('hidden'); }

export function setPauseSaveStatus(message, tone = 'good') {
  const status = $('pause-save-status');
  status.textContent = message;
  status.className = tone;
}

export function setAudioControls(settings) {
  const master = Math.round((settings?.master ?? 0.7) * 100);
  const effects = Math.round((settings?.effects ?? 0.72) * 100);
  const music = Math.round((settings?.music ?? 0.42) * 100);
  $('volume-master').value = String(master);
  $('volume-effects').value = String(effects);
  $('volume-music').value = String(music);
  $('volume-master-value').textContent = `${master}%`;
  $('volume-effects-value').textContent = `${effects}%`;
  $('volume-music-value').textContent = `${music}%`;
  $('pause-music').value = settings?.pauseMusic === 'mute' ? 'mute' : 'duck';
  $('btn-mute').textContent = settings?.muted ? 'Unmute' : 'Mute';
  $('btn-mute').setAttribute('aria-pressed', String(Boolean(settings?.muted)));
}

export function setMusicStatus(title, paused = false) {
  const status = $('music-status');
  const next = paused ? `${title} · paused` : title;
  if (status.textContent !== next) status.textContent = next;
}

function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function formatCampaignTime(seconds) {
  const value = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${Math.floor(value / 60)}m ${String(value % 60).padStart(2, '0')}s`;
}

export function setSavedCampaign(summary) {
  const card = $('saved-game-card');
  card.classList.toggle('hidden', !summary);
  if (!summary) return;
  if (summary.corrupt) {
    $('saved-game-title').textContent = 'Unreadable campaign';
    $('saved-game-date').textContent = '';
    $('saved-game-summary').textContent = 'This local save cannot be resumed. Discard it to begin a clean campaign.';
    $('btn-load-save').disabled = true;
    return;
  }
  $('btn-load-save').disabled = false;
  const playerNations = [summary.nation, ...(summary.allyNations || [])];
  const enemyNations = summary.enemyNations?.length
    ? summary.enemyNations
    : [summary.enemyNation];
  const playerLabel = playerNations
    .map(nation => NATIONS[nation]?.name || 'Unknown realm')
    .join(' + ');
  const enemyLabel = enemyNations
    .map(nation => NATIONS[nation]?.name || 'Unknown rival')
    .join(' + ');
  const difficulty = CPU_DIFFICULTIES[summary.difficulty] || CPU_DIFFICULTIES[DEFAULT_CPU_DIFFICULTY];
  $('saved-game-title').textContent = `${playerLabel} vs ${enemyLabel}`;
  const date = new Date(summary.savedAt);
  $('saved-game-date').textContent = date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  $('saved-game-date').dateTime = date.toISOString();
  $('saved-game-summary').textContent = `${difficulty.name} CPU · ${formatCampaignTime(summary.elapsed)} campaign · ${summary.population.toLocaleString()} population · ${summary.military.toLocaleString()} soldiers · ${summary.buildings.toLocaleString()} buildings`;
}

export function setSpeedLabel(speed) { $('btn-speed').textContent = `${speed}×`; }

export function markFormation(formation) {
  for (const button of $('formation-buttons').querySelectorAll('button[data-formation]')) {
    button.classList.toggle('active', button.dataset.formation === formation);
  }
}

function countMilitary(world, side) {
  let count = 0;
  for (const unit of world.units) {
    if (unit.alive && unit.side === side && unit.type !== 'villager') count++;
  }
  return count;
}

function countTeamMilitary(world, wantPlayerTeam) {
  let count = 0;
  const localTeam = world.sides[localSide]?.team ?? playerTeam(world);
  for (const unit of world.units) {
    if (!unit.alive || unit.type === 'villager') continue;
    if ((world.sides[unit.side]?.team === localTeam) === wantPlayerTeam) count++;
  }
  return count;
}

function sumTeam(world, wantPlayerTeam, key) {
  return world.sides.reduce((sum, side, sideIndex) => (
    isPlayerTeam(world, sideIndex) === wantPlayerTeam ? sum + (side[key] || 0) : sum
  ), 0);
}

function formatHourly(value) {
  const amount = Math.max(0, Number(value) || 0);
  if (amount >= 1_000_000) return `+${(amount / 1_000_000).toFixed(amount >= 10_000_000 ? 0 : 1)}m/hr`;
  if (amount >= 1000) return `+${(amount / 1000).toFixed(amount >= 100_000 ? 0 : 1)}k/hr`;
  return `+${Math.round(amount).toLocaleString()}/hr`;
}

let hudTime = 0;
export function updateHud(world, selection, inspection = null) {
  const now = performance.now();
  const inspectKey = inspection ? 'inspect/' + inspection.entity.id + '/' + inspection.group + '/' : null;
  const changed = inspectKey ? !lastSelectionKey.startsWith(inspectKey) : lastSelectionKey.startsWith('inspect/');
  if (!changed && now - hudTime < 200) return;
  hudTime = now;
  const player = world.sides[localSide] || world.sides[0];
  const villagerStatus = getVillagerStatus(world, localSide);
  const idleButton = $('btn-idle-villager');
  setText($('hud-villager-total'), villagerStatus.total.toLocaleString());
  setText($('hud-villager-idle'), villagerStatus.idle.toLocaleString());
  if (idleButton.disabled !== (villagerStatus.idle === 0)) idleButton.disabled = villagerStatus.idle === 0;
  const idleDescription = villagerStatus.idle
    ? `Select and center the next idle villager; click again to cycle. ${villagerStatus.idle} of ${villagerStatus.total} idle.`
    : villagerStatus.total
      ? `All ${villagerStatus.total} villagers are assigned or moving.`
      : 'No villagers have been trained yet.';
  if (idleButton.title !== idleDescription) {
    idleButton.title = idleDescription;
    idleButton.setAttribute('aria-label', idleDescription);
  }
  setText($('hud-player-count'), countTeamMilitary(world, true).toLocaleString());
  setText($('hud-enemy-count'), countTeamMilitary(world, false).toLocaleString());
  for (const key of RESOURCE_KEYS) {
    setText($(`res-${key}`), player.unlimitedResources
      ? '∞'
      : Math.floor(player.resources[key]).toLocaleString());
    const rate = $(`rate-${key}`);
    setText(rate, player.unlimitedResources ? 'Player only' : formatHourly(player.incomePerHour[key]));
    rate.classList.toggle('active', player.incomePerHour[key] > 0.5);
  }
  setText($('res-pop'), `${player.population + player.queuedPopulation} / ${player.popCap}`);
  const seconds = world.time | 0;
  setText($('hud-timer'), `${(seconds / 60) | 0}:${String(seconds % 60).padStart(2, '0')}`);
  const truce = $('hud-truce');
  const peaceActive = isPeaceTime(world);
  truce.classList.toggle('hidden', !peaceActive);
  const combatHint = $('combat-hint');
  if (combatHint) setText(combatHint, peaceActive
    ? 'Opening peace · Build, train and move until the timer ends'
    : 'Combat active · Select troops and click or right-click an enemy to attack');
  if (peaceActive) setText(truce.querySelector('b'), formatPeaceTime(world));

  while (world.events.length) {
    const event = world.events.shift();
    if (event.side === localSide) toast(event.text, event.tone);
  }

  if (inspection) {
    const { entity, members } = inspection;
    const key = inspectKey + [members.length,Math.ceil(entity.hp),
      Math.floor((entity.progress || 0)*100)].join('/');
    if (lastSelectionKey !== key) {
      renderInspection(world, inspection);
      lastSelectionKey = key;
    }
    updateObjective(world);
    return;
  }
  const hasLiveEconomy = selection.length === 0 || selection.some(entity => entity.type === 'villager'
    || (entity.entityKind === 'building'
      && (entity.resourceType || BUILDING_TYPES[entity.type].boost || BUILDING_TYPES[entity.type].market)));
  const key = selection.map(entity => {
    const train = villageTrain(world, entity);
    const express = train ? String(Math.floor(world.time)) + passengers(world, train)
      .map(u => '/' + u.id + (u.trainRide.exit ? 'exit' : u.trainRide.aboard ? 'in' : 'wait')).join('') : '';
    const first = entity.queue?.[0];
    const queueProgress = first ? Math.floor((1 - first.remaining / first.total) * 100) : '';
    const cheeseProgress = entity.complete && entity.type === 'dairy_barn' ? Math.floor(entity.cheeseElapsed || 0) : '';
    const buildProgress = entity.complete === false ? Math.floor(entity.progress * 100) : '';
    const job = entity.job
      ? `${entity.job.kind}:${entity.job.targetId || ''}:${entity.job.resourceType || ''}` : '';
    const wallState = entity.wallMount
      ? `mounted:${entity.wallMount.wallId}`
      : entity.wallOrder ? `${entity.wallOrder.ticket ? 'queued' : 'mounting'}:${entity.wallOrder.wallId}` : '';
    const rally = entity.entityKind === 'building'
      ? `${entity.rallyTargetId ?? ''}:${entity.rallyX ?? ''}:${entity.rallyY ?? ''}` : '';
    return `${express}:${entity.entityKind || 'unit'}:${entity.id}:${entity.queue?.length || 0}:${queueProgress}`
      + `:${entity.complete ?? ''}:${buildProgress}:${cheeseProgress}:${Math.ceil(entity.hp || 0)}:${job}:${wallState}`
      + `:${rally}:${entity.type === 'gate' ? entity.gateOpen !== false : ''}`;
  }).join('|');
  // Economy telemetry changes every 0.75 seconds. Rebuilding its cards faster
  // only creates DOM/layout work without showing the player newer information.
  const renderKey = `${key}:${hasLiveEconomy ? Math.floor(world.time / 0.75) : ''}`;
  if (renderKey !== lastSelectionKey) {
    renderSelection(world, selection);
    lastSelectionKey = renderKey;
  }
  const castle = selection.length === 1 && selection[0].type === 'castle' && selection[0].complete
    ? selection[0] : null;
  if (castle) {
    const def = BUILDING_TYPES.castle;
    const state = peaceActive ? 'Ceasefire · ' + formatPeaceTime(world)
      : castle.nextCastleShot ? 'Firing'
      : castle.reload > 0 ? 'Reloading · ' + castle.reload.toFixed(1) + 's' : 'Ready';
    setText($('sel-info'), `Auto-fire · ${def.range} radius · ${def.volley} shots · ${state}`);
  }
  updateObjective(world);
}

// The overview and build palette poll for economic changes. Keep the existing
// DOM (including keyboard focus) while the card values and commands still match.
function refreshEconomyCards(grid, panel, economy, showActual) {
  const rates = RESOURCE_KEYS.map(key => {
    const row = economy[key];
    return [row.workers, formatHourly(row.projectedPerHour), showActual ? formatHourly(row.actualPerHour) : ''].join('/');
  });
  const signature = [panel, ...rates].join('|');
  if (signature === lastEconomyCards) return false;
  lastEconomyCards = signature;
  grid.replaceChildren();
  return true;
}

function renderInspection(world, { entity, group, members }) {
  const building = entity.entityKind === 'building';
  const def = building ? BUILDING_TYPES[entity.type] : UNIT_TYPES[entity.unitType || entity.type];
  const nation = NATIONS[world.sides[entity.side].nation];
  const relation = areAlliedSides(world,localSide,entity.side) ? 'Ally' : 'Enemy';
  const status = building && !entity.complete ? ' · ' + Math.floor(entity.progress*100) + '% built' : '';
  const health = Math.ceil(entity.hp) + ' / ' + entity.maxHp + (building ? ' integrity' : ' HP');
  lastEconomyCards = null;
  $('formation-buttons').classList.add('hidden');
  $('command-grid').replaceChildren();
  const pirateSite = building && nation === NATIONS.pirates && PIRATE_PORT[entity.type];
  const title = def.short || def.label;
  setText($('sel-title'), group ? members.length + ' × ' + title : pirateSite ? pirateSite.name + ' · ' + title : title);
  setText($('sel-info'), relation + ' · ' + nation.name + status);
  setText($('sel-detail'), group ? 'In this group · ' + health + ' for inspected unit' : health);
  setText($('command-context'), 'Inspection only');
  const note = document.createElement('div');
  note.className = 'inspection-note';
  note.textContent = building ? def.description : group
    ? 'Count includes nearby troops of the same type and side. Click open ground to close.'
    : 'Double-click this unit to count its type in the group. Click open ground to close.';
  if (!building && def.combatRole && !group) note.textContent = def.description;
  if (pirateSite) {
    const recruits = getTrainableUnitTypes('pirates', entity.type);
    if (recruits.length) note.textContent = 'Trains ' + recruits.map(type => UNIT_TYPES[type].label).join(', ') + '.';
  } else if (!building && nation === NATIONS.pirates && !group) {
    note.textContent = ({
      pirate_captain: 'Nearby crew deal 15% more damage. Multiple captains do not stack.',
      siege_crab: 'Armored claws deal quadruple damage to buildings.',
      phantom_ship: 'Floats across open water and fires explosive broadsides.',
      kraken: 'Strikes groups with its tentacles. Only one can be summoned at a time.',
      undead_cavalry: 'Spectral riders deal extra damage on the charge.',
      cursed_musketeer: 'Fires balefire at range.',
      skeleton_pirate: 'The fleet has a 15% chance to raise fallen enemy troops as skeletons if there is room.',
      deckhand: 'Gathers supplies and builds the pirate settlement.',
    })[entity.unitType] || note.textContent;
  }
  $('command-grid').appendChild(note);
}

function renderSelection(world, selection) {
  const title = $('sel-title');
  const info = $('sel-info');
  const detail = $('sel-detail');
  const grid = $('command-grid');
  const context = $('command-context');
  const formations = $('formation-buttons');
  formations.classList.add('hidden');

  if (selection.length === 0) {
    const economy = getEconomyBreakdown(world, localSide);
    const gathering = RESOURCE_KEYS.reduce((sum, resourceType) => sum + economy[resourceType].workers, 0);
    setText(title, 'Settlement');
    setText(info, 'Live economy overview');
    setText(detail, `${world.units.filter(unit => unit.alive && unit.side === localSide && unit.type === 'villager').length} villagers · ${gathering} assigned to the economy · ${world.buildings.filter(b => b.alive && b.side === localSide).length} buildings`);
    setText(context, 'Assigned output / actual income per hour');
    if (refreshEconomyCards(grid, 'overview', economy, true)) {
      for (const resourceType of RESOURCE_KEYS) addEconomyMetric(grid, economy[resourceType], { showActual: true });
    }
    return;
  }

  const building = selection.length === 1 && selection[0].entityKind === 'building' ? selection[0] : null;
  if (building) {
    lastEconomyCards = null;
    grid.replaceChildren();
    const def = BUILDING_TYPES[building.type];
    const economy = getBuildingEconomyStats(world, building);
    const ownBuilding = building.side === localSide;
    const ownerNation = NATIONS[world.sides[building.side]?.nation]?.name || 'Allied';
    title.textContent = ownBuilding ? def.label : `${ownerNation} ${def.label}`;
    info.textContent = building.complete ? def.description : `Under construction — ${Math.floor(building.progress * 100)}%`;
    const trainable = getTrainableUnitTypes(world.sides[building.side].nation, building.type);
    const rally = ownBuilding && building.complete && trainable.length ? rallyDescription(world, building) : '';
    const status = economy
      ? `${Math.ceil(building.hp).toLocaleString()} / ${building.maxHp.toLocaleString()} integrity · ${economy.workers} assigned · ${formatHourly(economy.projectedPerHour)} projected`
      : `${Math.ceil(building.hp).toLocaleString()} / ${building.maxHp.toLocaleString()} integrity`;
    detail.textContent = rally ? `${status} · ${rally}` : status;
    context.textContent = building.complete
      ? (economy
        ? (building.type === 'town_center'
          ? 'Routed output / rolling stockpile income per hour'
          : 'Building output per hour')
        : 'Production')
      : 'Construction';
    if (!building.complete) return;
    if (building.type === 'dairy_barn') {
      const seconds = Math.ceil(CHEESE_BATCH.seconds - (building.cheeseElapsed || 0));
      detail.textContent = `${status} · Next cheese batch in ${seconds}s`;
      context.textContent = 'Cheese production';
      return;
    }
    const train = villageTrain(world, building);
    if (train && (building.villageLine || !ownBuilding)) {
      if (building.villageLine) title.textContent = def.label;
      const riders = passengers(world, train);
      const aboard = riders.filter(u => u.trainRide.aboard).length;
      const seconds = Math.ceil((circuitLength(train.loop) - (train.lapDistance || 0)) / train.speed + train.visualSpeed / 84);
      const timing = train.dwell > 0 ? 'At platform' : 'Next stop in ~' + seconds + 's';
      info.textContent = 'Select troops and click the train or station to board. Moving trains kill anyone on the rails.';
      detail.textContent = timing + ' · ' + aboard + ' aboard · ' + (riders.length - aboard) + ' waiting · '
        + (TRAIN_SEATS - riders.length) + ' free seats';
      context.textContent = 'Hogwarts Express · ' + (isPeaceTime(world) ? 'Spells unlock after the truce' : 'Riders fire automatically');
      if (ownBuilding || world.sides[building.side].controller === 'ai') {
        for (const type of ['wizard', 'witch']) addCommand(grid, {
          action: 'passengers', type, icon: type === 'wizard' ? '✦' : '☾',
          label: type === 'wizard' ? 'Board wizard' : 'Board witch',
          meta: 'Call nearest fighter', disabled: riders.length >= TRAIN_SEATS,
        });
      }
      addCommand(grid, {
        action: 'passengers', type: 'unload', icon: '⇩', label: 'Unload / cancel',
        meta: riders.some(u => u.trainRide.exit) ? 'Leaving at station' : 'Your passengers',
        disabled: !riders.some(u => u.trainRide.requestedBy === localSide && !u.trainRide.exit),
      });
      return;
    }
    if (!ownBuilding) {
      detail.textContent = `Allied ${ownerNation} structure · ${status}`;
      context.textContent = economy ? 'Allied building output per hour' : 'Allied building info';
      if (building.type === 'tower') {
        info.textContent = 'Garrisoned defensive cannon — measured fire with no splash damage.';
        detail.textContent = `Allied ${ownerNation} structure · ${status} · ${def.attack} damage · ${def.range} attack radius · ${def.reload.toFixed(1)}s reload`;
        context.textContent = 'Allied artillery coverage';
      }
      if (economy) {
        for (const row of economy.resources) {
          addEconomyMetric(grid, row, {
            bonusPerHour: row.bonusPerHour,
            remaining: building.resourceType === row.resourceType ? economy.remaining : null,
          });
        }
      }
      return;
    }
    if (building.type === 'tower') {
      info.textContent = 'Garrisoned defensive cannon — measured fire with no splash damage.';
      detail.textContent = `${status} · ${def.attack} damage · ${def.range} attack radius · ${def.reload.toFixed(1)}s reload`;
      context.textContent = 'Artillery coverage · exact radius shown on the map';
    }
    if (economy) {
      for (const row of economy.resources) {
        addEconomyMetric(grid, row, {
          showActual: building.type === 'town_center',
          bonusPerHour: row.bonusPerHour,
          remaining: building.resourceType === row.resourceType ? economy.remaining : null,
        });
      }
    }
    if (building.type === 'gate') {
      const open = building.gateOpen !== false;
      info.textContent = open ? 'Gate open — troops may pass' : 'Gate closed — passage barred';
      context.textContent = 'Fortification controls';
      addCommand(grid, {
        action: 'gate', type: 'gate', icon: open ? '▥' : '∩',
        label: open ? 'Close Gate' : 'Open Gate',
        meta: open ? 'Bar the passage' : 'Clear the passage',
      });
    }
    if (def.market) {
      const labels = { food: 'Food', wood: 'Wood', gold: 'Gold', stone: 'Stone' };
      context.textContent = 'Marketplace trade';
      for (const fromResource of RESOURCE_KEYS) {
        for (const toResource of RESOURCE_KEYS) {
          if (fromResource === toResource) continue;
          const available = world.sides[localSide].resources[fromResource] || 0;
          addCommand(grid, {
            action: 'trade',
            type: `${fromResource}:${toResource}`,
            fromResource,
            toResource,
            amount: MARKET_TRADE_INPUT,
            icon: `${resourceIcon(fromResource)}→${resourceIcon(toResource)}`,
            label: `${labels[fromResource]} to ${labels[toResource]}`,
            meta: `${MARKET_TRADE_INPUT} for ${MARKET_TRADE_OUTPUT}`,
            disabled: available + 1e-6 < MARKET_TRADE_INPUT,
          });
        }
      }
    }
    if (def.printable) {
      context.textContent = 'Choose a model to fabricate';
      for (const [modelType, model] of Object.entries(PRINTABLE_MODELS)) {
        addCommand(grid, {
          action: 'print',
          type: modelType,
          icon: model.icon,
          label: `Print ${model.label}`,
          meta: `${formatCost(model.cost)} · ${model.printTime.toFixed(1)}s`,
        });
      }
    }
    const regiments = trainable.some(type => UNIT_TYPES[type].combatRole);
    for (const unitType of trainable) {
      if (regiments) {
        addRegiment(grid, unitType);
        continue;
      }
      const counts = UNIT_TYPES[unitType].worker ? [1, 5] : [1, 5, 20];
      for (const count of counts) addCommand(grid, {
        action: 'train', type: unitType, count,
        icon: unitIcon(unitType),
        label: `${UNIT_TYPES[unitType].short} ×${count}`,
        meta: multiplyCost(UNIT_TYPES[unitType].cost, count),
      });
    }
    if (building.queue.length) {
      const first = building.queue[0];
      const percent = Math.floor((1 - first.remaining / first.total) * 100);
      const queue = document.createElement('div');
      queue.className = 'queue-summary';
      queue.textContent = `${UNIT_TYPES[first.type].short} ${percent}% · ${building.queue.length} queued`;
      grid.appendChild(queue);
    }
    if (building.printQueue?.length) {
      const first = building.printQueue[0];
      const percent = Math.floor((1 - first.remaining / first.total) * 100);
      const queue = document.createElement('div');
      queue.className = 'queue-summary';
      queue.textContent = `${PRINTABLE_MODELS[first.type]?.label || 'Model'} ${percent}% · ${building.printQueue.length} queued`;
      grid.appendChild(queue);
    }
    return;
  }

  const units = selection.filter(entity => entity.entityKind !== 'building');
  const villagers = units.filter(unit => unit.type === 'villager');
  if (villagers.length) {
    const economy = getEconomyBreakdown(world, localSide, villagers);
    const gatherers = RESOURCE_KEYS.reduce((sum, resourceType) => sum + economy[resourceType].workers, 0);
    const projected = RESOURCE_KEYS.reduce((sum, resourceType) => sum + economy[resourceType].projectedPerHour, 0);
    const women = villagers.filter(worker => worker.unitType === 'woman_villager').length;
    setText(title, villagers.length === 1 && women === 1
      ? 'Woman Villager'
      : `${villagers.length} Villager${villagers.length === 1 ? '' : 's'}`);
    const working = villagers.filter(worker => worker.job && worker.job.kind !== 'seek_work').length;
    const carrying = villagers.filter(worker => (Number(worker.job?.carriedAmount) || 0) > 0).length;
    setText(info, `${working} working · ${villagers.length - working} ready for orders${carrying ? ` · ${carrying} carrying` : ''}${women ? ` · ${women} cannon-trained` : ''}`);
    const attackInstruction = women
      ? 'click an enemy to wheel out their cannon'
      : 'click an enemy to draw muskets';
    setText(detail, gatherers
      ? `${gatherers} working · ${formatHourly(projected)} assigned · ${attackInstruction}`
      : `Click ground to move or a worksite to gather or build · ${attackInstruction}`);
    setText(context, gatherers ? 'Selected output and construction' : 'Construct a building');
    const nation = world.sides[localSide]?.nation;
    const field = getFieldAttachmentStatus(world, localSide);
    if (!refreshEconomyCards(grid, `build:${nation}:${field.ok ? 'open' : field.message}`, economy, false)) return;
    for (const resourceType of RESOURCE_KEYS) {
      if (economy[resourceType].workers) addEconomyMetric(grid, economy[resourceType]);
    }
    for (const [type, def] of Object.entries(BUILDING_TYPES)) {
      if (type === 'town_center') continue;
      if (!canNationBuildBuilding(nation, type)) continue;
      const fieldStatus = type === 'farm' ? field : null;
      addCommand(grid, {
        action: 'build', type, icon: buildingIcon(type), label: def.label,
        meta: fieldStatus && !fieldStatus.ok ? fieldStatus.message : formatCost(def.cost),
        disabled: Boolean(fieldStatus && !fieldStatus.ok),
      });
    }
    return;
  }

  lastEconomyCards = null;
  grid.replaceChildren();
  const byType = {};
  for (const unit of units) {
    const key = unit.unitType || unit.type;
    byType[key] = (byType[key] || 0) + 1;
  }
  const wallDefenders = units.filter(unit => unit.wallMount).length;
  title.textContent = `${units.length.toLocaleString()} Soldiers`;
  info.textContent = Object.entries(byType).map(([type, count]) => `${count} ${UNIT_TYPES[type].label}`).join(' · ');
  detail.textContent = wallDefenders
    ? `${wallDefenders} defending the wall · click ground to descend or right-click an enemy to focus fire.`
    : 'Click ground to march · Click an enemy to attack · Option/Alt-click to inspect';
  const waiting = units.filter(unit => unit.wallOrder?.ticket).length;
  if (waiting) detail.textContent = `${waiting} waiting at the stairs · ${wallDefenders} on the wall walk`;
  context.textContent = 'Formation and movement';
  formations.classList.remove('hidden');
}

function rallyDescription(world, building) {
  if (!Number.isFinite(building.rallyX) || !Number.isFinite(building.rallyY)) {
    return building.type === 'town_center'
      ? 'Click a resource, workplace, or construction to rally new villagers · two-finger or Control-click ground for a waypoint.'
      : world.sides[building.side].nation === 'ottoman'
        ? 'Recruits assemble outside the village. Click ground to set a custom rally point.'
        : 'Recruits form up nearby. Click ground to choose their rally point.';
  }
  const target = getRallyTarget(world, building);
  if (!target) return 'Rally: ground waypoint';
  if (target.entityKind === 'resource') return `Rally: ${target.resourceType} · new villagers auto-gather`;
  const def = BUILDING_TYPES[target.type];
  if (building.rallyOnWall) return 'Wall walk · recruits climb the stairs and queue when full';
  if (!target.complete) return `Rally: ${def.label} construction · new villagers auto-build`;
  if (target.type === 'farm' || def.workResources?.length) {
    return `Rally: ${def.label} · new villagers auto-work`;
  }
  return `Rally: ${def.label} waypoint`;
}

function addEconomyMetric(grid, row, options = {}) {
  const labels = { food: 'Food', wood: 'Wood', gold: 'Gold', stone: 'Stone' };
  const icons = { food: '●', wood: '▥', gold: '◆', stone: '⬟' };
  const card = document.createElement('div');
  card.className = `economy-card ${row.resourceType}`;
  const icon = document.createElement('span');
  icon.className = 'economy-icon';
  icon.textContent = icons[row.resourceType];
  const copy = document.createElement('span');
  copy.className = 'economy-copy';
  const label = document.createElement('b');
  label.textContent = labels[row.resourceType];
  const output = document.createElement('strong');
  output.textContent = formatHourly(row.projectedPerHour);
  const meta = document.createElement('small');
  const parts = [`${row.workers} worker${row.workers === 1 ? '' : 's'}`];
  if (options.showActual) parts.push(`${formatHourly(row.actualPerHour)} actual`);
  if (options.bonusPerHour > 0.5) parts.push(`${formatHourly(options.bonusPerHour)} building bonus`);
  if (options.remaining !== null && options.remaining !== undefined) {
    parts.push(`${Math.floor(options.remaining).toLocaleString()} remaining`);
  }
  meta.textContent = parts.join(' · ');
  copy.append(label, output, meta);
  card.append(icon, copy);
  grid.appendChild(card);
}

// Keep one row of batch controls with each British recruit, including at
// the castle where 21 separate buttons would bury the specialist units.
function addRegiment(grid, type) {
  const def = UNIT_TYPES[type];
  const card = document.createElement('div');
  card.className = 'regiment-card' + (def.combatRole ? ' royal-recruit' : '');
  const icon = document.createElement('span');
  icon.className = 'command-icon';
  if (def.combatRole) icon.append(royalPortrait(type));
  else icon.textContent = unitIcon(type);
  const name = document.createElement('b');
  name.textContent = def.short;
  const price = document.createElement('small');
  price.textContent = formatCost(def.cost);
  const batch = document.createElement('div');
  batch.className = 'regiment-batch';
  for (const count of [1, 5, 20]) {
    const button = document.createElement('button');
    button.type = 'button';
    Object.assign(button.dataset, { action: 'train', type, count });
    button.textContent = '×' + count;
    const label = def.short + ' ×' + count + ' · ' + multiplyCost(def.cost, count);
    button.setAttribute('aria-label', label);
    button.title = label + ' · ' + def.pop * count + ' population';
    batch.appendChild(button);
  }
  card.title = (def.description || def.label) + ' · ' + def.trainTime + 's each';
  card.append(icon, name, price, batch);
  grid.append(card);
}

function addCommand(grid, command) {
  const button = document.createElement('button');
  button.className = 'command-card';
  button.dataset.action = command.action;
  button.dataset.type = command.type;
  if (command.fromResource) button.dataset.fromResource = command.fromResource;
  if (command.toResource) button.dataset.toResource = command.toResource;
  if (command.amount) button.dataset.amount = String(command.amount);
  if (command.action === 'build') {
    const active = command.type === activePlacementType;
    button.classList.toggle('placement-active', active);
    button.setAttribute('aria-pressed', String(active));
  }
  if (command.count) button.dataset.count = String(command.count);
  button.disabled = Boolean(command.disabled);
  const icon = document.createElement('span');
  icon.className = 'command-icon';
  icon.textContent = command.icon;
  const text = document.createElement('span');
  text.className = 'command-copy';
  const label = document.createElement('b');
  label.textContent = command.label;
  const meta = document.createElement('small');
  meta.textContent = command.meta;
  text.append(label, meta);
  button.append(icon, text);
  grid.appendChild(button);
}

function multiplyCost(cost, count) {
  return formatCost(Object.fromEntries(Object.entries(cost).map(([key, amount]) => [key, amount * count])));
}

function unitIcon(type) {
  return {
    villager: '⚒', woman_villager: '⚒◉', musk: '♟', pike: '†', cav: '♞', gun: '◉',
    wizard_worker: '⚒✦', witch_worker: '⚒✧', circus_worker: '⚒☠',
    starwars_mechanic: '⚒◇', starwars_robed_villager: '⚒◈',
    wizard_duelist: '✦', witch_duelist: '✧', broom_rider: '✧♞', moaning_myrtle: '◌',
    pennywise: '●', art_clown: '◐', twisty_clown: '♣',
    captain_spaulding: '※', killer_klown: '◎',
    starwars_sentinel: '◇', starwars_blade_guard: '◈',
    starwars_skiff_rider: '⬦', starwars_pulse_cannon: '◉◇',
  }[type] || '•';
}

function resourceIcon(type) {
  return { food: '●', wood: '▥', gold: '◆', stone: '⬟' }[type] || '•';
}

function buildingIcon(type) {
  return {
    house: '⌂', english_cottage: '⌂', english_townhouse: '▤',
    english_mansion: '▣', spooky_house: '☾',
    farm: '≋', mill: '✣', dairy_barn: '🧀', lumber_camp: '♣', mine: '◆', marketplace: '⚖',
    barracks: '⚔', stable: '♞', foundry: '◉', printer_shop: '⬡', tower: '♜', castle: '♛',
    hogwarts_station_constructor: '▣', hogwarts_station: '⚑', hogwarts_track: '═',
    school: '⌘', pool: '≈', beach: '≋', park: '♧', playground: '☆',
    wall: '▥', wall_short: '▤', gate: '∩', wall_stairs: '▰',
  }[type] || '▦';
}

function updateObjective(world) {
  const villagers = world.units.filter(unit => unit.alive && unit.side === localSide && unit.type === 'villager');
  const ownBuildings = world.buildings.filter(building => building.alive && building.side === localSide);
  const military = countMilitary(world, localSide);
  let titleText, body;
  const hasFarm = ownBuildings.some(building => building.type === 'farm' && building.complete);
  const hasMill = ownBuildings.some(building => building.type === 'mill' && building.complete);
  if (villagers.length === 0) {
    titleText = 'The first resident';
    body = 'Your Town Center is preparing a free first villager.';
  } else if (!hasFarm && !villagers.some(worker => ['gather', 'workplace'].includes(worker.job?.kind))) {
    titleText = 'Stock the storehouses';
    body = 'Select your villager, then click a resource or completed economic building.';
  } else if (!hasMill) {
    titleText = 'Establish the mill';
    body = 'Build and complete a Mill before laying out cultivated fields.';
  } else if (!hasFarm) {
    titleText = 'Lay out the fields';
    body = 'Select a villager, choose Field, then place it beside the Mill to attach it.';
  } else if (!ownBuildings.some(building => building.type === 'barracks')) {
    titleText = 'Prepare for war';
    body = 'Raise houses for population and a Barracks for infantry.';
  } else if (military < 20) {
    titleText = 'Muster the first regiment';
    body = 'Select a completed military building and train soldiers in batches.';
  } else {
    titleText = 'Defeat the rival alliance';
    body = 'Build an army at massive scale and destroy every enemy Town Center.';
  }
  const title = $('objective-title');
  const text = $('objective-text');
  if (title.textContent !== titleText) title.textContent = titleText;
  if (text.textContent !== body) text.textContent = body;
}

export function setWallStatus(message) {
  if (activePlacementType === 'wall') setText($('placement-message'), message);
}

export function setPlacement(active, label = '', type = '', orientation = '', rotation = null) {
  activePlacementType = active ? type : null;
  $('placement-tip').classList.toggle('hidden', !active);
  const canRotate = active && type && !BUILDING_TYPES[type]?.fortification && !BUILDING_TYPES[type]?.wallAttachment;
  const angle = Number.isFinite(rotation) ? Math.round(rotation * 180 / Math.PI) % 360 : 0;
  const displayAngle = angle < 0 ? angle + 360 : angle;
  $('placement-rotation-controls').classList.toggle('hidden', !canRotate);
  $('placement-rotation').value = String(displayAngle);
  $('placement-rotation-value').textContent = `${displayAngle} deg`;
  if (active && label) {
    $('placement-message').textContent = type === 'farm'
      ? 'Field: move beside a completed Mill · slider or Q/E turns · HUD or Esc cancels'
      : BUILDING_TYPES[type]?.wallAttachment
      ? `${label}: move beside a completed Stone Wall · snaps only to the settlement-facing inner side · HUD or Esc cancels`
      : BUILDING_TYPES[type]?.fortification
      ? type === 'wall'
        ? `${label} · drag back around to close · red trees will be cleared · amber needs stone · right-click or Esc to cancel`
        : type === 'wall_short'
          ? `${label}: click near a wall end to snap a 2 m filler · red trees will be cleared · R turns · HUD or Esc cancels`
          : 'Stone Gate · click a completed wall to refit it, or snap to a wall end · R turns · Esc cancels'
      : `${label}: click to build · hold ⌘ or Shift to repeat · Q/E turns · Esc cancels`;
  }
  for (const button of $('command-grid').querySelectorAll('button[data-action="build"]')) {
    const selected = active && button.dataset.type === type;
    button.classList.toggle('placement-active', selected);
    button.setAttribute('aria-pressed', String(selected));
  }
}

export function setResourceHover(world, hover) {
  const tooltip = $('resource-tooltip');
  const attack = hover?.kind === 'attack' && hover.target?.alive && hover.workers?.length;
  const repair = hover?.kind === 'repair' && hover.target?.alive && hover.workers?.length;
  tooltip.classList.toggle('attack', Boolean(attack));
  tooltip.classList.toggle('repair', Boolean(repair));
  if (world && attack) {
    const targetDef = hover.target.entityKind === 'building'
      ? BUILDING_TYPES[hover.target.type] : UNIT_TYPES[hover.target.unitType || hover.target.type];
    const villager = UNIT_TYPES.villager;
    const title = document.createElement('strong');
    title.textContent = `Attack Enemy ${targetDef?.short || targetDef?.label || 'Target'}`;
    const output = document.createElement('span');
    output.textContent = `${hover.workers.length} villager${hover.workers.length === 1 ? '' : 's'} · ${villager.dmg} damage · ${villager.range} range · ${Math.round(villager.acc * 100)}% accuracy`;
    const instruction = document.createElement('small');
    instruction.textContent = 'Click to attack. Option/Alt-click to inspect.';
    tooltip.replaceChildren(title, output, instruction);
    tooltip.style.left = `${Math.max(12, Math.min(window.innerWidth - 294, hover.screenX + 18))}px`;
    tooltip.style.top = `${Math.max(90, Math.min(window.innerHeight - 235, hover.screenY + 18))}px`;
    tooltip.classList.remove('hidden');
    return;
  }
  if (world && repair) {
    const def = BUILDING_TYPES[hover.target.type];
    const integrity = Math.max(0, Math.ceil(hover.target.hp / hover.target.maxHp * 100));
    const title = document.createElement('strong');
    title.textContent = `Repair ${def?.label || 'Building'}`;
    const output = document.createElement('span');
    output.textContent = `${hover.workers.length} villager${hover.workers.length === 1 ? '' : 's'} selected · ${integrity}% integrity${hover.target.ignited ? ' · burning' : ''}`;
    const instruction = document.createElement('small');
    instruction.textContent = 'Click to assign the selected villagers, suppress the fire, and rebuild the structure.';
    tooltip.replaceChildren(title, output, instruction);
    tooltip.style.left = `${Math.max(12, Math.min(window.innerWidth - 294, hover.screenX + 18))}px`;
    tooltip.style.top = `${Math.max(90, Math.min(window.innerHeight - 235, hover.screenY + 18))}px`;
    tooltip.classList.remove('hidden');
    return;
  }
  const construction = hover?.target?.entityKind === 'building' && !hover.target.complete;
  if (world && construction && hover.workers?.length) {
    const title = document.createElement('strong');
    title.textContent = `Continue ${BUILDING_TYPES[hover.target.type].label}`;
    const output = document.createElement('span');
    output.textContent = `${hover.workers.length} villager${hover.workers.length === 1 ? '' : 's'} selected · ${Math.floor(hover.target.progress * 100)}% built`;
    const instruction = document.createElement('small');
    instruction.textContent = 'Click to assign the selected villagers and finish this construction.';
    tooltip.replaceChildren(title, output, instruction);
    tooltip.style.left = `${Math.max(12, Math.min(window.innerWidth - 294, hover.screenX + 18))}px`;
    tooltip.style.top = `${Math.max(90, Math.min(window.innerHeight - 235, hover.screenY + 18))}px`;
    tooltip.classList.remove('hidden');
    return;
  }
  const stats = world && hover?.target
    ? getGatherAssignmentStats(world, hover.workers || [], hover.target) : null;
  if (!stats || stats.workers === 0) {
    tooltip.classList.add('hidden');
    tooltip.classList.remove('attack');
    tooltip.classList.remove('repair');
    return;
  }
  const labels = {
    food: hover.target.type === 'farm' ? 'Field' : 'Food source',
    wood: 'Forest', gold: 'Gold deposit', stone: 'Stone deposit',
  };
  const title = document.createElement('strong');
  const workplace = hover.target.entityKind === 'building' && stats.renewable;
  title.textContent = workplace
    ? BUILDING_TYPES[hover.target.type].label : labels[stats.resourceType] || 'Resource';
  const output = document.createElement('span');
  output.textContent = `${stats.workers} selected · ${formatHourly(stats.projectedPerHour)}`;
  const instruction = document.createElement('small');
  instruction.textContent = stats.renewable
    ? `Click to work here · renewable ${stats.resourceType} · ${stats.assignedWorkers} already assigned`
    : `Click to gather · ${Math.floor(stats.amount).toLocaleString()} remaining · ${stats.assignedWorkers} already assigned`;
  tooltip.replaceChildren(title, output, instruction);
  tooltip.style.left = `${Math.max(12, Math.min(window.innerWidth - 294, hover.screenX + 18))}px`;
  tooltip.style.top = `${Math.max(90, Math.min(window.innerHeight - 235, hover.screenY + 18))}px`;
  tooltip.classList.remove('hidden');
}

export function toast(message, tone = '') {
  const element = $('toast');
  element.textContent = message;
  element.className = tone || 'neutral';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.add('hidden'), 2600);
}

export function showEnd(world) {
  const victory = world.winner === playerTeam(world);
  $('end-title').textContent = victory ? 'Rainbow Over the Empire' : world.winner === -2 ? 'Mutual Ruin' : 'The Realm Has Fallen';
  $('end-verdict').textContent = victory
    ? 'All rival towns have fallen. Your allied settlements command the field beneath a sudden rainbow.'
    : 'Your team Town Centers have fallen. Rebuild the plan and return stronger.';
  const player = world.sides[0];
  const seconds = world.time | 0;
  $('end-stats').innerHTML = `
    <span>Campaign length</span><b>${(seconds / 60) | 0}m ${String(seconds % 60).padStart(2, '0')}s</b>
    <span>Your units raised</span><b>${player.unitsCreated.toLocaleString()}</b>
    <span>Allied team units raised</span><b>${sumTeam(world, true, 'unitsCreated').toLocaleString()}</b>
    <span>Enemy units defeated</span><b>${sumTeam(world, true, 'kills').toLocaleString()}</b>
    <span>Allied team losses</span><b>${sumTeam(world, true, 'losses').toLocaleString()}</b>
    <span>Rival team units raised</span><b>${sumTeam(world, false, 'unitsCreated').toLocaleString()}</b>`;
  const overlay = $('overlay-end');
  overlay.classList.toggle('victory', victory);
  overlay.classList.remove('hidden');
}

export function showStartMenu() {
  for (const id of [
    'hud-top', 'btn-idle-villager', 'time-controls', 'panel', 'minimap', 'hint-bar', 'placement-tip',
  ]) $(id).classList.add('hidden');
  $('overlay-end').classList.add('hidden');
  $('overlay-end').classList.remove('victory');
  hidePauseMenu();
  $('overlay-start').classList.remove('hidden');
}
