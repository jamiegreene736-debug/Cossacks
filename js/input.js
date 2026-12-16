// Mouse + keyboard control for selection, orders, building placement,
// formations, control groups, camera movement and minimap navigation.

import {
  camera, screenToWorld, screenPanToWorld, clampCamera, minimapToWorld,
} from './render.js';
import { paintedBuildingHit } from './gfx/buildings.js';
import { inspectionGroup } from './inspection.js';
import { WORLD, BUILDING_TYPES, UNIT_TYPES } from './config.js';
import { applyMoveOrder, applyAttackOrder, haltOrder } from './formations.js';
import {
  assignBuilders, assignGatherers, assignRepairers, clearWorkerJobs, findEntityAt,
  findResourceAt, isRepairableBuilding, setRallyPoint,
} from './economy.js';
import {
  assignInfantryToWall, canOccupyWall, dismountWallUnits, isGatePassable, pointInsideFortification,
  fortificationEndpoints, isFortificationType, isWallSegmentType, rotateFortificationOrientation,
} from './fortifications.js';
import { pickRampartSurface } from './rampart-picking.js';
import { formatPeaceTime, isPeaceTime } from './truce.js';
import { assignUnitPath, clearUnitPath, pointBlocksGround } from './navigation.js';
import {
  beginThreeFingerViewGesture, createViewGestureState, endThreeFingerViewGesture,
  readThreeFingerViewGesture, readTrackpadViewGesture,
} from './view-gesture.js';
import { clampCameraZoom } from './camera.js';
import { getWitchFlightVisual, isBroomWitch, unitElevation, WITCH_RIDER_CHEST } from './witch-flight.js';
import { areHostileSides, isPlayerTeam } from './teams.js';

import { trainOrder, trainStationAt, villageTrain } from './train-passengers.js';

let getWorld = () => null;
let callbacks = {};
let selection = [];
let inspection = null;
let currentFormation = 'line';
let controlledSide = 0;
let placement = null;
let wallDrag = null;
let primaryBuildingRallyArmed = false;
let selectAfterBuild = false;
const groups = {};
const keys = new Set();

let drag = null;
let panDrag = null;
let mmDown = false;
let mouseX = 0, mouseY = 0, mouseIn = false;
let inputCanvas = null;
let resourceHover = null;
let resourceHoverKind = null;
let movePreview = null;

const EDGE = 26;
const PAN_SPEED = 720;
const MOVE_FEEDBACK_LIFE = 2.8;
const BUILD_ROTATE_STEP = Math.PI / 12;
const BUILD_ROTATE_FINE_STEP = Math.PI / 36;
const BUILD_ROTATE_QUARTER_STEP = Math.PI / 2;
const FULL_TURN = Math.PI * 2;

function normalizePlacementRotation(rotation = 0) {
  if (!Number.isFinite(rotation)) return 0;
  const normalized = rotation % FULL_TURN;
  return normalized < 0 ? normalized + FULL_TURN : normalized;
}

function placementSupportsFreeRotation(activePlacement = placement) {
  return Boolean(activePlacement && !isFortificationType(activePlacement.type)
    && !BUILDING_TYPES[activePlacement.type]?.wallAttachment);
}

function applyPlacementRotation(rotation) {
  if (!placementSupportsFreeRotation()) return null;
  placement.rotation = normalizePlacementRotation(rotation);
  if (wallDrag) updateWallDrag(mouseX || window.innerWidth / 2, mouseY || window.innerHeight / 2);
  else updatePlacement(mouseX || window.innerWidth / 2, mouseY || window.innerHeight / 2);
  callbacks.onPlacement?.(placement);
  return placement.rotation;
}

export function isSecondaryPointerEvent(event) {
  return event?.button === 2 || (event?.button === 0 && Boolean(event.ctrlKey));
}

export function initInput(canvas, minimap, worldGetter, cbs) {
  getWorld = worldGetter;
  callbacks = cbs || {};
  inputCanvas = canvas;
  const viewGesture = createViewGestureState();
  canvas.addEventListener('contextmenu', event => event.preventDefault());

  canvas.addEventListener('mousedown', event => {
    const world = getWorld();
    if (!world || world.state === 'ended') return;
    const secondaryClick = isSecondaryPointerEvent(event);
    if (placement) {
      if (secondaryClick) {
        event.preventDefault();
        cancelPlacement();
      }
      else if (event.button === 0 && placement.type === 'wall') beginWallDrag(event.clientX, event.clientY);
      else if (event.button === 0) placeAt(event.clientX, event.clientY, event);
      return;
    }
    if (secondaryClick) {
      event.preventDefault();
      selectAfterBuild = false;
      issueOrder(event.clientX, event.clientY);
      updateResourceHover(event.clientX, event.clientY);
      return;
    }
    if (event.button === 0) {
      if (keys.has(' ')) {
        panDrag = { sx: event.clientX, sy: event.clientY, camX: camera.x, camY: camera.y };
      } else {
        const point = screenToWorld(event.clientX, event.clientY);
        const inspect = inspectionTargetAt(world, point.x, point.y);
        if (inspect) {
          drag = { x0:event.clientX, y0:event.clientY, x1:event.clientX, y1:event.clientY, inspect, inspectOnly:event.altKey };
          return;
        }
        const rally = primaryBuildingRallyArmed
          ? setProductionBuildingPrimaryRallyAt(world, getSelection(), point.x, point.y) : null;
        if (rally) {
          primaryBuildingRallyArmed = false;
          announceBuildingRally(world, rally.buildings, point, rally);
          return;
        }
        if (!selectAfterBuild && gatherAt(event.clientX, event.clientY)) {
          return;
        }
        drag = { x0: event.clientX, y0: event.clientY, x1: event.clientX, y1: event.clientY };
      }
    } else if (event.button === 1) {
      event.preventDefault();
      panDrag = { sx: event.clientX, sy: event.clientY, camX: camera.x, camY: camera.y };
    }
  });

  canvas.addEventListener('dblclick', event => {
    const world = getWorld();
    if (!world || world.state === 'ended' || placement || event.button !== 0 || keys.has(' ')) return;
    const point = screenToWorld(event.clientX, event.clientY);
    if (isSecondaryPointerEvent(event)) return;
    const inspected = inspectionTargetAt(world, point.x, point.y);
    if (inspected) {
      // The click events already submitted the attack. A fast second click
      // must not discard the army selection or replace its order.
      if (!event.altKey && areHostileSides(world, controlledSide, inspected.side)
        && getSelection().some(u => u.entityKind !== 'building')) return;
      event.preventDefault();
      inspectEntity(inspected, inspected.entityKind !== 'building');
      return;
    }
    const entity = findPlayerSelectableEntityAt(world, point.x, point.y);
    const matchingUnits = findSelectableUnitsOfType(world, entity);
    if (!matchingUnits.length) return;
    event.preventDefault();
    const picked = event.shiftKey
      ? getSelection().concat(matchingUnits.filter(unit => !unit.selected))
      : matchingUnits;
    setSelection(picked);
  });

  document.addEventListener('mousedown', event => {
    if (!placement || event.button !== 0 || event.target === canvas) return;
    if (event.target.closest?.('button[data-action="build"]')) return;
    if (event.target.closest?.('#placement-tip')) return;
    cancelPlacement();
  }, true);

  window.addEventListener('mousemove', event => {
    mouseX = event.clientX;
    mouseY = event.clientY;
    if (drag) { drag.x1 = event.clientX; drag.y1 = event.clientY; }
    if (placement) {
      if (wallDrag && event.buttons === 0) cancelPlacement();
      else if (wallDrag) updateWallDrag(event.clientX, event.clientY);
      else updatePlacement(event.clientX, event.clientY);
    }
    else updateResourceHover(event.clientX, event.clientY);
    if (panDrag) {
      const delta = screenPanToWorld(
        (event.clientX - panDrag.sx) / camera.zoom,
        (event.clientY - panDrag.sy) / camera.zoom,
      );
      camera.x = panDrag.camX - delta.x;
      camera.y = panDrag.camY - delta.y;
      clampCamera();
    }
    if (mmDown) minimapJump(event);
  });

  window.addEventListener('mouseup', event => {
    if (event.button === 0 && wallDrag) {
      const target = document.elementFromPoint?.(event.clientX, event.clientY) ?? event.target;
      if (target === canvas || target === window) finishWallDrag(event.clientX, event.clientY, event);
      else cancelPlacement();
    }
    if (event.button === 0 && drag) { finishSelect(event.shiftKey); drag = null; }
    if (panDrag && (event.button === 0 || event.button === 1)) panDrag = null;
    if (event.button === 0) mmDown = false;
  });

  const cancelInterruptedDrag = () => { if (wallDrag || placement?.commandRepeat) cancelPlacement(); };
  window.addEventListener('blur', cancelInterruptedDrag);
  window.addEventListener('pointercancel', cancelInterruptedDrag);

  document.addEventListener('mouseleave', () => { mouseIn = false; clearResourceHover(); });
  document.addEventListener('mouseenter', () => { mouseIn = true; });
  window.addEventListener('mousemove', () => { mouseIn = true; }, { once: true });

  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    if (!getWorld()) return;
    const swipe = readTrackpadViewGesture(
      viewGesture,
      event,
      event.timeStamp,
      window.innerWidth,
    );
    if (swipe.handled) {
      if (swipe.direction) callbacks.onView?.(swipe.direction);
      return;
    }
    const before = screenToWorld(event.clientX, event.clientY);
    camera.zoom = clampCameraZoom(camera.zoom * Math.exp(-event.deltaY * 0.0013));
    const after = screenToWorld(event.clientX, event.clientY);
    camera.x += before.x - after.x;
    camera.y += before.y - after.y;
    clampCamera();
  }, { passive: false });

  canvas.addEventListener('touchstart', event => {
    if (!getWorld() || !beginThreeFingerViewGesture(viewGesture, event.touches)) return;
    event.preventDefault();
  }, { passive: false });

  canvas.addEventListener('touchmove', event => {
    const swipe = readThreeFingerViewGesture(viewGesture, event.touches);
    if (!swipe.handled) return;
    event.preventDefault();
    if (swipe.direction) callbacks.onView?.(swipe.direction);
  }, { passive: false });

  const finishTouchGesture = () => endThreeFingerViewGesture(viewGesture);
  canvas.addEventListener('touchend', finishTouchGesture);
  canvas.addEventListener('touchcancel', finishTouchGesture);

  minimap.addEventListener('mousedown', event => {
    if (event.button === 0) { mmDown = true; minimapJump(event); }
  });

  window.addEventListener('keydown', event => {
    if (placement && event.key === 'Escape') {
      event.preventDefault();
      cancelPlacement();
      return;
    }
    if (event.target.tagName === 'SELECT' || event.target.tagName === 'INPUT') return;
    keys.add(event.key.toLowerCase());
    if (event.key === ' ') event.preventDefault();
    if (!getWorld()) return;
    const key = event.key.toLowerCase();
    if (placement && (key === 'q' || key === 'e') && placementSupportsFreeRotation()) {
      event.preventDefault();
      const direction = key === 'q' ? -1 : 1;
      applyPlacementRotation(placement.rotation + direction
        * (event.shiftKey ? BUILD_ROTATE_FINE_STEP : BUILD_ROTATE_STEP));
    }
    else if (key === 'r' && placement) {
      if (isFortificationType(placement.type)) {
        placement.orientation = rotateFortificationOrientation(placement.orientation);
        if (wallDrag) {
          wallDrag.orientation = placement.orientation;
          updateWallDrag(mouseX || window.innerWidth / 2, mouseY || window.innerHeight / 2);
        }
        else updatePlacement(mouseX || window.innerWidth / 2, mouseY || window.innerHeight / 2);
        callbacks.onPlacement?.(placement);
      } else if (placementSupportsFreeRotation()) {
        event.preventDefault();
        applyPlacementRotation(placement.rotation + BUILD_ROTATE_QUARTER_STEP);
      }
    }
    else if (key === 'l') setFormation('line');
    else if (key === 'c') setFormation('column');
    else if (key === 'b' && !getSelection().some(entity => entity.type === 'villager')) setFormation('square');
    else if (key === 'h') haltSelection();
    else if (key === 'p') callbacks.onPause?.();
    else if (key === 'q') callbacks.onView?.(-1);
    else if (key === 'e') callbacks.onView?.(1);
    else if (key === '-' || key === '_') callbacks.onZoom?.(-1);
    else if (key === '=' || key === '+') callbacks.onZoom?.(1);
    else if (key === 'f' && !getSelection().some(entity => entity.type === 'villager')) selectAll();
    else if (/^[1-9]$/.test(event.key)) {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        groups[event.key] = getSelection().slice();
      } else {
        const group = (groups[event.key] || []).filter(entity => entity.alive);
        groups[event.key] = group;
        if (group.length) setSelection(group.slice());
      }
    }
  });

  window.addEventListener('keyup', event => {
    keys.delete(event.key.toLowerCase());
    if (event.key === 'Meta' && placement?.commandRepeat && !wallDrag) cancelPlacement();
  });
  window.addEventListener('blur', () => keys.clear());
}

export function setControlledSide(sideIndex = 0) {
  controlledSide = Number.isInteger(sideIndex) && sideIndex >= 0 ? sideIndex : 0;
  setSelection([]);
}

export function getControlledSide() {
  return controlledSide;
}

function minimapJump(event) {
  const minimap = document.getElementById('minimap');
  const rect = minimap.getBoundingClientRect();
  const point = minimapToWorld(
    (event.clientX - rect.left) * (minimap.width / rect.width),
    (event.clientY - rect.top) * (minimap.height / rect.height),
  );
  camera.x = point.x;
  camera.y = point.y;
  clampCamera();
}

export function canPlayerSelectEntity(world, entity) {
  if (!world || !entity?.alive || entity.trainRide) return false;
  if (entity.side === controlledSide) return true;
  const controlledTeam = world.sides[controlledSide]?.team;
  return entity.entityKind === 'building' && controlledTeam !== undefined
    && world.sides[entity.side]?.team === controlledTeam;
}

function visibleWallAt(world, x, y, side = null) {
  return pickRampartSurface(world, x, y, camera.rotation, side)?.building || null;
}

function elevatedUnitAt(world, x, y) {
  const sin = Math.sin(camera.rotation || 0), cos = Math.cos(camera.rotation || 0);
  let best = null, bestDistance = Infinity;
  for (const unit of world.units) {
    if (!unit.alive || unit.trainRide) continue;
    const witch = isBroomWitch(unit);
    if (!witch && !unit.wallElevation) continue;
    const dx = x - unit.x, dy = y - unit.y;
    let across = dx * cos - dy * sin;
    let down = dx * sin + dy * cos + unitElevation(unit);
    if (witch) {
      if (Math.abs(across) > 48 || Math.abs(down + WITCH_RIDER_CHEST) > 44) continue;
      const { motion } = getWitchFlightVisual(unit);
      const bx = across - motion.shiftX, by = down - motion.shiftY;
      const bankCos = Math.cos(motion.rotation), bankSin = Math.sin(motion.rotation);
      across = (bankCos * bx + bankSin * by) / motion.scaleX;
      down = (-bankSin * bx + bankCos * by) / motion.scaleY + WITCH_RIDER_CHEST;
    } else {
      down += 5;
    }
    const radius = unit.radius + 7;
    const distance = (across / (witch ? 15 : radius)) ** 2 + (down / (witch ? 21 : radius)) ** 2;
    if (distance <= 1 && distance < bestDistance) { best = unit; bestDistance = distance; }
  }
  return best;
}

function visibleEntityAt(world, x, y) {
  return trainStationAt(world, x, y, camera.rotation) || elevatedUnitAt(world, x, y) || visibleWallAt(world, x, y) || findEntityAt(world, x, y);
}

export function findPlayerSelectableEntityAt(world, x, y) {
  const entity = visibleEntityAt(world, x, y);
  return canPlayerSelectEntity(world, entity) ? entity : null;
}

export function findSelectableUnitsOfType(world, entity) {
  if (!world?.units?.includes(entity) || entity.side !== controlledSide
    || !canPlayerSelectEntity(world, entity)) return [];
  // Worker variants intentionally share the villager gameplay type; military types remain distinct.
  return world.units.filter(unit => unit.alive && unit.side === controlledSide
    && unit.type === entity.type && (unit.type === 'villager'
      || (unit.unitType || unit.type) === (entity.unitType || entity.type)));
}

// Visible body width, centre height and vertical radius in world pixels.
const LARGE_TARGETS = { royal_lancer:[24,26,32], lion_bombard:[32,18,21], foot_guard:[10,21,24],
  phantom_ship:[46,41,48], kraken:[49,34,48],
  siege_crab:[42,19,25], undead_cavalry:[32,26,36] };

export function inspectionTargetAt(world,x,y) {
  if (!world?.units || !world.buildings) return null;
  const rotation = camera.rotation || 0, sin = Math.sin(rotation), cos = Math.cos(rotation);
  let target = elevatedUnitAt(world,x,y);
  if (!target) {
    // Pick the visible torso as well as the small ground collision circle.
    let best = Infinity;
    for (const unit of world.units) {
      if (!unit.alive || unit.trainRide?.aboard || isBroomWitch(unit)) continue;
      const dx = x-unit.x, dy = y-unit.y;
      const across = dx*cos-dy*sin, down = dx*sin+dy*cos+unitElevation(unit);
      const size = LARGE_TARGETS[unit.unitType || unit.type];
      const distance = size
        ? (across/size[0])**2 + ((down+size[1])/size[2])**2
        : (across/(unit.radius+7))**2 + ((down+16)/25)**2;
      if (distance <= 1 && distance < best) { best = distance; target = unit; }
    }
  }
  target ||= visibleWallAt(world,x,y);
  if (!target) {
    let depth = -Infinity;
    for (const b of world.buildings) {
      if (!b.alive) continue;
      const dx = x-b.x, dy = y-b.y, down = dx*sin+dy*cos;
      if (-down <= depth) continue;
      if (paintedBuildingHit(b,b.nation || world.sides[b.side]?.nation,dx*cos-dy*sin,down,rotation)) {
        target = b;
        depth = -down;
      }
    }
  }
  target ||= findEntityAt(world,x,y);
  return target && target.side !== controlledSide ? target : null;
}

export function inspectEntity(entity, group = false) {
  if (!entity?.alive || entity.side === controlledSide) return;
  setSelection([], { entity, group, members:[entity], refreshAt:-Infinity });
}

export function getInspection() {
  if (!inspection) return null;
  const world = getWorld();
  if (!world || !inspection.entity.alive || inspection.entity.side === controlledSide) {
    inspection = null;
    return null;
  }
  if (inspection.group && world.time >= inspection.refreshAt) {
    inspection.members = inspectionGroup(world,inspection.entity);
    inspection.refreshAt = world.time + .3;
  }
  return inspection;
}

function setSelection(entities, inspected = null, interactive = true) {
  inspection = inspected;
  selectAfterBuild = false;
  const world = getWorld();
  for (const entity of selection) entity.selected = false;
  selection = entities.filter(entity => entity.side === controlledSide && canPlayerSelectEntity(world, entity));
  for (const entity of selection) entity.selected = true;
  primaryBuildingRallyArmed = selection.length === 1
    && selection[0].side === controlledSide
    && selection[0].entityKind === 'building'
    && selection[0].complete
    && Boolean(BUILDING_TYPES[selection[0].type]?.trains);
  if (interactive && selection.length) callbacks.onOrder?.('select', selection);
  callbacks.onSelection?.(selection);
  updateResourceHover(mouseX, mouseY);
}

export function getSelection() {
  if (selection.some(entity => !entity.alive || entity.trainRide)) selection = selection.filter(entity => entity.alive && !entity.trainRide);
  return selection;
}

export function clearSelection() { setSelection([]); }

export function selectEntitiesById(world, ids = []) {
  const wanted = new Set(ids);
  const entities = [...(world?.units || []), ...(world?.buildings || [])]
    .filter(entity => wanted.has(entity.id));
  // A restored multiplayer snapshot is not another player click.
  setSelection(entities, null, false);
}

function finishSelect(additive) {
  const world = getWorld();
  if (!world) return;
  const dx = Math.abs(drag.x1 - drag.x0);
  const dy = Math.abs(drag.y1 - drag.y0);
  const start = screenToWorld(Math.min(drag.x0, drag.x1), Math.min(drag.y0, drag.y1));
  const end = screenToWorld(Math.max(drag.x0, drag.x1), Math.max(drag.y0, drag.y1));
  let picked = [];

  if (dx < 6 && dy < 6) {
    if (drag.inspect) {
      const target = drag.inspect;
      if (!drag.inspectOnly && areHostileSides(world, controlledSide, target.side)) {
        const troops = getSelection().filter(u => u.entityKind !== 'building');
        if (attackUnits(world, troops, target)) return;
      }
      inspectEntity(target);
      return;
    }
    const point = screenToWorld(drag.x1, drag.y1);
    const entity = findPlayerSelectableEntityAt(world, point.x, point.y);
    if (entity && entity.side !== controlledSide) {
      inspectEntity(entity);
      return;
    }
    // Clicking a soldier still selects them. Clicking a tread or a deck with
    // infantry selected is a move order, just like clicking open ground.
    if (!selectAfterBuild && !additive && (!entity || entity.villageLine || isFortificationType(entity.type) || entity.type === 'wall_stairs')
        && issuePrimaryUnitCommand(world, getSelection(), point.x, point.y, currentFormation)) {
      callbacks.onSelection?.(getSelection());
      updateResourceHover(drag.x1, drag.y1);
      return;
    }
    if (entity) picked = [entity];
  } else {
    const left = Math.min(start.x, end.x), right = Math.max(start.x, end.x);
    const top = Math.min(start.y, end.y), bottom = Math.max(start.y, end.y);
    const sin = Math.sin(camera.rotation || 0), cos = Math.cos(camera.rotation || 0);
    picked = world.units.filter(unit => {
      if (!unit.alive || unit.side !== controlledSide) return false;
      let lift = unitElevation(unit), across = 0;
      if (isBroomWitch(unit)) {
        const { motion } = getWitchFlightVisual(unit);
        const chest = WITCH_RIDER_CHEST * motion.scaleY;
        lift += Math.cos(motion.rotation) * chest - motion.shiftY;
        across = Math.sin(motion.rotation) * chest + motion.shiftX;
      }
      const x = unit.x + cos * across - sin * lift;
      const y = unit.y - sin * across - cos * lift;
      return x >= left && x <= right && y >= top && y <= bottom;
    });
  }
  if (additive) picked = getSelection().concat(picked.filter(entity => !entity.selected));
  setSelection(picked);
}

export function selectAll() {
  const world = getWorld();
  if (!world) return;
  setSelection(world.units.filter(unit => unit.alive && unit.side === controlledSide && unit.type !== 'villager'));
}

function issueOrder(screenX, screenY) {
  const world = getWorld();
  const selected = getSelection();
  if (!world || selected.length === 0) return;
  const point = screenToWorld(screenX, screenY);
  const units = selected.filter(entity => entity.entityKind !== 'building');
  const workers = units.filter(unit => unit.type === 'villager');
  const selectedBuildings = selected.filter(entity => entity.entityKind === 'building'
    && entity.side === controlledSide);

  const enemy = inspectionTargetAt(world,point.x,point.y) || visibleEntityAt(world, point.x, point.y);
  if (boardAtStation(world, units, enemy)) return;
  if (enemy && attackUnits(world, units, enemy)) return;

  const surface = pickRampartSurface(world, point.x, point.y, camera.rotation, controlledSide);
  const ownEntity = surface?.building
    || findEntityAt(world, point.x, point.y, controlledSide);
  if (assignVillagersToConstruction(world, workers, ownEntity)) {
    selectAfterBuild = true;
    world.flags.push({ x: ownEntity.x, y: ownEntity.y, life: 1.2, max: 1.2 });
    callbacks.onOrder?.('build');
    return;
  }
  if (assignVillagersToRepair(world, workers, ownEntity)) {
    world.flags.push({
      x: ownEntity.x, y: ownEntity.y, life: 1.2, max: 1.2, repair: true,
    });
    callbacks.onOrder?.('build');
    return;
  }

  if (!surface && units.length && isOpenGateFloor(world, ownEntity, point.x, point.y)) {
    moveUnitsTo(world, units, point.x, point.y, currentFormation);
    return;
  }
  if (orderRampart(world, units, ownEntity, surface)) return;

  const resource = findResourceAt(world, point.x, point.y);
  if (workers.length && resource && assignGatherers(world, workers, resource)) {
    world.flags.push({ x: resource.x, y: resource.y, life: 1.2, max: 1.2, gather: true });
    callbacks.onOrder?.('gather');
    return;
  }

  if (selectedBuildings.length) {
    const rally = setBuildingRallyAt(world, selectedBuildings, point.x, point.y);
    if (rally) {
      announceBuildingRally(world, selectedBuildings, point, rally);
      return;
    }
  }

  if (units.length) {
    moveUnitsTo(world, units, point.x, point.y, currentFormation);
  }
}

export function setBuildingRallyAt(world, selected, x, y, requireTarget = false) {
  const buildings = selected.filter(entity => entity?.alive && entity.entityKind === 'building');
  if (!world || buildings.length === 0) return null;
  const side = buildings[0].side;
  const surface = pickRampartSurface(world, x, y, camera.rotation, side);
  const resource = findResourceAt(world, x, y);
  const ownEntity = findEntityAt(world, x, y, side);
  const target = surface?.building || (resource?.entityKind === 'resource' || resource?.side === side
    ? resource : ownEntity?.entityKind === 'building' ? ownEntity : null);
  if (requireTarget && !target) return null;
  const point = surface || { x, y };
  let changed = false;
  for (const building of buildings) {
    changed = setRallyPoint(building, point.x, point.y, target, Boolean(surface)) || changed;
  }
  return changed ? { target, surface } : null;
}

export function setTownCenterPrimaryRallyAt(world, selected, x, y) {
  const buildings = selected.filter(entity => entity?.alive && entity.entityKind === 'building'
    && entity.type === 'town_center');
  if (!world || buildings.length === 0) return null;
  const rally = setBuildingRallyAt(world, buildings, x, y, true);
  return rally ? { ...rally, buildings } : null;
}

export function setProductionBuildingPrimaryRallyAt(world, selected, x, y) {
  const buildings = selected.filter(entity => entity?.alive && entity.entityKind === 'building'
    && entity.complete && BUILDING_TYPES[entity.type]?.trains);
  if (!world || buildings.length !== 1) return null;
  if (buildings[0].type === 'town_center') return setTownCenterPrimaryRallyAt(world, buildings, x, y);
  const rally = setBuildingRallyAt(world, buildings, x, y);
  return rally ? { ...rally, buildings } : null;
}

function announceBuildingRally(world, selectedBuildings, point, rally) {
  const rallyTarget = rally.target;
  const targetX = rally.surface?.x ?? rallyTarget?.x ?? point.x;
  const targetY = rally.surface?.y ?? rallyTarget?.y ?? point.y;
  world.flags.push({ x: targetX, y: targetY, elevation: rally.surface?.elevation || 0, life: 1.2, max: 1.2, rally: true });
  const townCenterSelected = selectedBuildings.some(building => building.type === 'town_center');
  if (townCenterSelected) primaryBuildingRallyArmed = false;
  const targetDef = rallyTarget?.entityKind === 'building' ? BUILDING_TYPES[rallyTarget.type] : null;
  const autoWorks = townCenterSelected && rallyTarget && (
    rallyTarget.entityKind === 'resource'
    || !rallyTarget.complete
    || rallyTarget.type === 'farm'
    || targetDef?.workResources?.length
  );
  const label = rallyTarget?.entityKind === 'resource'
    ? rallyTarget.resourceType
    : targetDef?.label;
  callbacks.onToast?.(
    autoWorks
      ? `Rally set to ${label}. New villagers will work there automatically.`
      : label ? `Rally point set at ${label}.` : 'Rally point set.',
    'good',
  );
  callbacks.onOrder?.('rally');
  callbacks.onPlayerCommand?.({
    kind: 'rally',
    side: selectedBuildings[0]?.side,
    buildingIds: selectedBuildings.map(building => building.id),
    targetId: rallyTarget?.id ?? null, onWall: Boolean(rally.surface),
    x: rally.surface?.x ?? point.x, y: rally.surface?.y ?? point.y,
  });
}

function moveUnitsTo(world, units, x, y, formation) {
  if (!units.length) return false;
  dismountWallUnits(world, units, { x, y });
  let fromX = 0;
  let fromY = 0;
  for (const unit of units) {
    fromX += unit.x;
    fromY += unit.y;
  }
  fromX /= units.length;
  fromY /= units.length;
  clearWorkerJobs(units);
  applyMoveOrder(units, x, y, formation);
  // Large groups use the simulation's shared route planner on the next
  // tick. Never block the mouse handler on hundreds of full-map searches.
  if (units.length <= 8) {
    for (const unit of units) assignUnitPath(world, unit, unit.orderX, unit.orderY);
  }
  world.flags.push({
    kind: 'move', route: true,
    x, y, fromX, fromY,
    life: MOVE_FEEDBACK_LIFE, max: MOVE_FEEDBACK_LIFE,
  });
  callbacks.onOrder?.('move', units);
  callbacks.onPlayerCommand?.({
    kind: 'move',
    side: units[0]?.side,
    unitIds: units.map(unit => unit.id),
    x,
    y,
    formation,
  });
  return true;
}

function attackUnits(world, units, target) {
  if (!units.length || !target?.alive || !areHostileSides(world, units[0].side, target.side)) return false;
  if (isPeaceTime(world)) {
    callbacks.onToast?.(
      `The opening peace lasts ${formatPeaceTime(world)} longer. Combat orders are locked.`,
      'good',
    );
    return true;
  }
  if (target.entityKind === 'building' && BUILDING_TYPES[target.type]?.peacefulCivic) {
    callbacks.onToast?.('This civilian building is protected. Choose another target.', 'good');
    return true;
  }
  clearWorkerJobs(units);
  const villagers = units.filter(unit => unit.type === 'villager');
  applyAttackOrder(units, target);
  world.flags.push({
    kind: 'attack', attack: true,
    x: target.x, y: target.y,
    life: 1.2, max: 1.2,
  });
  const def = target.entityKind === 'building' ? BUILDING_TYPES[target.type] : UNIT_TYPES[target.unitType || target.type];
  if (villagers.length) {
    const women = villagers.filter(villager => villager.unitType === 'woman_villager').length;
    const men = villagers.length - women;
    const groups = [];
    if (men) groups.push(`${men} villager${men === 1 ? '' : 's'} armed`);
    if (women) {
      groups.push(`${women} woman villager${women === 1 ? '' : 's'} wheeling out ${women === 1 ? 'a cannon' : 'cannons'}`);
    }
    callbacks.onToast?.(
      `${groups.join(' and ')} to attack ${def?.short || def?.label || 'the enemy'}.`,
      'danger',
    );
  } else {
    const count = units.length;
    callbacks.onToast?.(
      'Attack order · ' + count + (count === 1 ? ' soldier' : ' soldiers') + ' → ' + (def?.short || def?.label || 'enemy'),
      'good',
    );
  }
  callbacks.onOrder?.('attack', units);
  callbacks.onPlayerCommand?.({
    kind: 'attack',
    side: units[0]?.side,
    unitIds: units.map(unit => unit.id),
    targetId: target.id,
  });
  return true;
}

function isOpenGateFloor(world, building, x, y) {
  return building?.type === 'gate' && building.complete && isGatePassable(building, world.time)
    && pointInsideFortification(building, x, y) && !pointBlocksGround(world, x, y, 7);
}

export function isOpenGroundMoveTarget(world, x, y) {
  if (!world || x < 0 || x > WORLD.w || y < 0 || y > WORLD.h || findResourceAt(world, x, y)) return false;
  const entity = findEntityAt(world, x, y);
  return entity ? isOpenGateFloor(world, entity, x, y) : !pointBlocksGround(world, x, y, 7);
}

export function issueVillagerGroundMove(world, selected, x, y, formation = 'line') {
  const side = selected.find(entity => entity?.alive && entity.entityKind !== 'building')?.side ?? controlledSide;
  const units = selected.filter(entity => entity.alive && entity.side === side
    && entity.entityKind !== 'building');
  if (!units.some(unit => unit.type === 'villager') || !isOpenGroundMoveTarget(world, x, y)) return false;
  return moveUnitsTo(world, units, x, y, formation);
}

function orderRampart(world, units, building, point) {
  if (!building?.complete || (!isFortificationType(building.type) && building.type !== 'wall_stairs')) return false;
  const infantry = units.filter(unit => unit.side === building.side && canOccupyWall(unit));
  if (!infantry.length) return false;
  const result = assignInfantryToWall(world, infantry, building, point);
  if (result.assigned || result.queued) {
    const mark = point || { x: building.x, y: building.y, elevation: 0 };
    world.flags.push({ x: mark.x, y: mark.y, elevation: mark.elevation, life: 1.2, max: 1.2, rally: true });
    callbacks.onPlayerCommand?.({ kind: 'mount-wall', side: building.side,
      unitIds: infantry.map(unit => unit.id), targetId: building.id,
      ...(point && { x: point.x, y: point.y }) });
    callbacks.onOrder?.('move', infantry);
  }
  callbacks.onToast?.(result.message, result.assigned || result.queued ? 'good' : 'danger');
  return true;
}

function boardAtStation(world, units, building) {
  if (!units.length || !building?.villageLine || areHostileSides(world, units[0].side, building.side)) return false;
  const train = villageTrain(world, building);
  if (!train) return false;
  const side = units[0].side, unitIds = units.map(u => u.id);
  const result = trainOrder(world, side, train.id, 'board', unitIds);
  if (result.ok) {
    callbacks.onPlayerCommand?.({ kind: 'passengers', trainId: train.id, side, action: 'board', unitIds });
    callbacks.onOrder?.('move', units);
  }
  callbacks.onToast?.(result.message, result.ok ? 'good' : 'danger');
  return true;
}

export function issuePrimaryUnitCommand(world, selected, x, y, formation = 'line') {
  const side = selected.find(entity => entity?.alive && entity.entityKind !== 'building')?.side ?? controlledSide;
  const units = selected.filter(entity => entity.alive && entity.side === side
    && entity.entityKind !== 'building');
  if (!world || units.length === 0) return false;
  const surface = pickRampartSurface(world, x, y, camera.rotation, side);
  if (surface && !elevatedUnitAt(world, x, y) && orderRampart(world, units, surface.building, surface)) return true;
  const enemy = inspectionTargetAt(world,x,y) || visibleEntityAt(world, x, y);
  if (boardAtStation(world, units, enemy)) return true;
  if (!surface && isOpenGateFloor(world, enemy, x, y) && !areHostileSides(world, side, enemy.side)) {
    return moveUnitsTo(world, units, x, y, formation);
  }
  if (enemy && !areHostileSides(world, units[0].side, enemy.side)) return false;
  if (enemy) return attackUnits(world, units, enemy);
  if (!isOpenGroundMoveTarget(world, x, y)) return false;
  return moveUnitsTo(world, units, x, y, formation);
}

function hoverableWorkerTargetAt(screenX, screenY) {
  const world = getWorld();
  const workers = getSelection().filter(entity => entity.type === 'villager');
  if (!world || placement || workers.length === 0) return null;
  const point = screenToWorld(screenX, screenY);
  if (elevatedUnitAt(world, point.x, point.y)) return null;
  const surface = visibleWallAt(world, point.x, point.y, controlledSide);
  if (surface) return isRepairableBuilding(surface, workers[0].side) ? surface : null;
  const construction = findEntityAt(world, point.x, point.y, controlledSide);
  if (construction?.entityKind === 'building' && !construction.complete) return construction;
  if (isRepairableBuilding(construction, workers[0].side)) return construction;
  const target = findResourceAt(world, point.x, point.y);
  if (target?.entityKind === 'building' && !workers.some(worker => worker.side === target.side)) return null;
  return target;
}

export function getVillagerRepairTargetAt(world, selected, x, y) {
  const workers = selected.filter(entity => entity?.alive && entity.type === 'villager');
  if (!world || workers.length === 0) return null;
  const side = workers[0].side;
  if (workers.some(worker => worker.side !== side)) return null;
  const target = findEntityAt(world, x, y, side);
  return isRepairableBuilding(target, side) ? target : null;
}

export function getVillagerAttackTargetAt(world, selected, x, y) {
  const workers = selected.filter(entity => entity?.alive && entity.type === 'villager');
  if (!world || isPeaceTime(world) || workers.length === 0) return null;
  const side = workers[0].side;
  if (workers.some(worker => worker.side !== side)) return null;
  const target = inspectionTargetAt(world, x, y) || visibleEntityAt(world, x, y);
  return target?.alive && areHostileSides(world, side, target.side) ? target : null;
}

function hoverableVillagerAttackTargetAt(screenX, screenY) {
  if (placement) return null;
  const world = getWorld();
  const point = world ? screenToWorld(screenX, screenY) : null;
  return point ? getVillagerAttackTargetAt(world, getSelection(), point.x, point.y) : null;
}

export function issueVillagerAttack(world, selected, target) {
  const workers = selected.filter(entity => entity?.alive && entity.type === 'villager'
    && target?.alive && areHostileSides(world, entity.side, target.side));
  if (!world || isPeaceTime(world) || !target?.alive || workers.length === 0) return 0;
  clearWorkerJobs(workers);
  for (const worker of workers) clearUnitPath(worker);
  applyAttackOrder(workers, target);
  world.flags.push({
    kind: 'attack', attack: true,
    x: target.x, y: target.y,
    life: 1.2, max: 1.2,
  });
  return workers.length;
}

function updateResourceHover(screenX, screenY) {
  if (selectAfterBuild) {
    clearResourceHover();
    return;
  }
  const attackTarget = hoverableVillagerAttackTargetAt(screenX, screenY);
  const target = attackTarget || hoverableWorkerTargetAt(screenX, screenY);
  const repair = !attackTarget && target?.entityKind === 'building'
    && isRepairableBuilding(target, target.side);
  resourceHover = target;
  resourceHoverKind = attackTarget ? 'attack' : repair ? 'repair' : target ? 'work' : null;
  const selected = getSelection();
  const hasMobileSelection = selected.some(entity => entity.alive && entity.side === controlledSide
    && entity.entityKind !== 'building');
  const point = !target && hasMobileSelection
    ? screenToWorld(screenX, screenY) : null;
  const enemy = point && !isPeaceTime(getWorld()) ? inspectionTargetAt(getWorld(), point.x, point.y) : null;
  const hostileEnemy = enemy && areHostileSides(getWorld(), controlledSide, enemy.side) ? enemy : null;
  const deck = point && !hostileEnemy && selected.some(unit => unit.alive && canOccupyWall(unit))
    && !elevatedUnitAt(getWorld(), point.x, point.y)
    ? pickRampartSurface(getWorld(), point.x, point.y, camera.rotation, controlledSide) : null;
  movePreview = deck ? { kind: 'rampart', x: deck.x, y: deck.y, elevation: deck.elevation }
    : hostileEnemy
    ? { kind: 'attack', x: hostileEnemy.x, y: hostileEnemy.y, radius: hostileEnemy.radius, target: hostileEnemy }
    : point && isOpenGroundMoveTarget(getWorld(), point.x, point.y)
      ? { kind: 'move', x: point.x, y: point.y }
      : null;
  const construction = target?.entityKind === 'building' && !target.complete;
  const buildWork = construction || repair;
  inputCanvas?.classList.toggle('cursor-gather', Boolean(target) && !attackTarget && !buildWork);
  inputCanvas?.classList.toggle('cursor-build', Boolean(buildWork) && !attackTarget);
  inputCanvas?.classList.toggle('cursor-move', movePreview?.kind === 'move' || movePreview?.kind === 'rampart');
  inputCanvas?.classList.toggle('cursor-attack', Boolean(attackTarget)
    || movePreview?.kind === 'attack');
  callbacks.onResourceHover?.({
    target, kind: resourceHoverKind,
    workers: getSelection().filter(entity => entity.type === 'villager'),
    screenX,
    screenY,
  });
}

function clearResourceHover() {
  if (!resourceHover && !movePreview
      && !inputCanvas?.classList.contains('cursor-gather')
      && !inputCanvas?.classList.contains('cursor-build')
      && !inputCanvas?.classList.contains('cursor-move')
      && !inputCanvas?.classList.contains('cursor-attack')) return;
  resourceHover = null;
  resourceHoverKind = null;
  movePreview = null;
  inputCanvas?.classList.remove('cursor-attack');
  inputCanvas?.classList.remove('cursor-gather');
  inputCanvas?.classList.remove('cursor-build');
  inputCanvas?.classList.remove('cursor-move');
  callbacks.onResourceHover?.({ target: null, kind: null, workers: [], screenX: mouseX, screenY: mouseY });
}

function gatherAt(screenX, screenY) {
  const world = getWorld();
  const workers = getSelection().filter(entity => entity.type === 'villager');
  const target = hoverableWorkerTargetAt(screenX, screenY);
  if (!world || !target || workers.length === 0) return false;
  if (assignVillagersToConstruction(world, workers, target)) {
    selectAfterBuild = true;
    world.flags.push({ x: target.x, y: target.y, life: 1.2, max: 1.2 });
    callbacks.onToast?.(`${workers.length} villager${workers.length === 1 ? '' : 's'} continuing ${BUILDING_TYPES[target.type].label}.`, 'good');
    callbacks.onOrder?.('build');
    callbacks.onPlayerCommand?.({
      kind: 'assign-builders',
      side: workers[0]?.side,
      unitIds: workers.map(worker => worker.id),
      targetId: target.id,
    });
    callbacks.onSelection?.(getSelection());
    updateResourceHover(screenX, screenY);
    return true;
  }
  if (assignVillagersToRepair(world, workers, target)) {
    world.flags.push({
      x: target.x, y: target.y, life: 1.2, max: 1.2, repair: true,
    });
    const label = BUILDING_TYPES[target.type].label;
    callbacks.onToast?.(`${workers.length} villager${workers.length === 1 ? '' : 's'} repairing ${label}.`, 'good');
    callbacks.onOrder?.('build');
    callbacks.onPlayerCommand?.({
      kind: 'repair',
      side: workers[0]?.side,
      unitIds: workers.map(worker => worker.id),
      targetId: target.id,
    });
    callbacks.onSelection?.(getSelection());
    updateResourceHover(screenX, screenY);
    return true;
  }
  if (!assignGatherers(world, workers, target)) return false;
  world.flags.push({ x: target.x, y: target.y, life: 1.2, max: 1.2, gather: true });
  const workplace = target.entityKind === 'building' && BUILDING_TYPES[target.type]?.workResources?.length;
  const resourceType = workplace
    ? workers.find(worker => worker.job?.targetId === target.id)?.job?.resourceType
    : target.resourceType;
  const label = resourceType === 'wood' ? 'timber' : resourceType;
  const action = workplace ? `working at ${BUILDING_TYPES[target.type].label}` : `gathering ${label}`;
  callbacks.onToast?.(`${workers.length} villager${workers.length === 1 ? '' : 's'} ${action}.`, 'good');
  callbacks.onOrder?.('gather');
  callbacks.onPlayerCommand?.({
    kind: 'gather',
    side: workers[0]?.side,
    unitIds: workers.map(worker => worker.id),
    targetId: target.id,
  });
  callbacks.onSelection?.(getSelection());
  updateResourceHover(screenX, screenY);
  return true;
}

export function assignVillagersToConstruction(world, workers, target) {
  const side = workers.find(worker => worker?.alive)?.side;
  return Boolean(world && target?.alive && target.entityKind === 'building' && !target.complete
    && target.side === side && assignBuilders(world, workers, target));
}

export function assignVillagersToRepair(world, workers, target) {
  const repairers = workers.filter(worker => worker?.alive && worker.type === 'villager');
  const side = repairers[0]?.side;
  return Boolean(world && side !== undefined && repairers.every(worker => worker.side === side)
    && isRepairableBuilding(target, side) && assignRepairers(world, repairers, target));
}

export function setFormation(formation) {
  currentFormation = formation;
  const units = getSelection().filter(entity => entity.entityKind !== 'building' && entity.type !== 'villager');
  if (units.length) {
    let x = 0, y = 0;
    for (const unit of units) { x += unit.x; y += unit.y; }
    applyMoveOrder(units, x / units.length, y / units.length, formation);
  }
  callbacks.onFormation?.(formation);
}

export function haltSelection() {
  const units = getSelection().filter(entity => entity.entityKind !== 'building');
  clearWorkerJobs(units);
  haltOrder(units);
}

export function beginPlacement(type) {
  clearResourceHover();
  placement = {
    type, x: camera.x, y: camera.y, valid: false, message: '',
    orientation: isFortificationType(type) ? 'horizontal' : null,
    rotation: isFortificationType(type) || BUILDING_TYPES[type]?.wallAttachment ? null : 0,
    millId: null,
    fieldSlot: null,
    wallId: null,
    stairSide: null,
    stairAlong: null,
  };
  updatePlacement(mouseX || window.innerWidth / 2, mouseY || window.innerHeight / 2);
  callbacks.onPlacement?.(placement);
}

export function cancelPlacement() {
  if (!placement) return;
  if (isWallSegmentType(placement.type)) selectAfterBuild = true;
  wallDrag = null;
  placement = null;
  callbacks.onPlacement?.(null);
  updateResourceHover(mouseX, mouseY);
}

// At a raised parapet end the cursor is above the foundation. Convert that
// visible socket back to ground coordinates for both hover and drag orders.
function wallPlacementPoint(point) {
  const surface = pickRampartSurface(getWorld(), point.x, point.y, camera.rotation, controlledSide);
  if (!surface || !isFortificationType(surface.building.type)) return point;
  const end = fortificationEndpoints(surface.building).find(p =>
    Math.hypot(p.x - surface.x, p.y - surface.y) <= BUILDING_TYPES.wall.h / 2);
  return end || point;
}

function updatePlacement(screenX, screenY) {
  if (!placement) return;
  let point = screenToWorld(screenX, screenY);
  if (isWallSegmentType(placement.type)) point = wallPlacementPoint(point);
  if (placement.type === 'gate') {
    const wall = visibleWallAt(getWorld(), point.x, point.y, controlledSide);
    if (wall?.type === 'wall') point = { x: wall.x, y: wall.y };
  }
  const validation = callbacks.onValidatePlacement?.(
    placement.type,
    point.x,
    point.y,
    { orientation: placement.orientation, rotation: placement.rotation },
  )
    || { ok: true, message: '' };
  placement.x = Number.isFinite(validation.x) ? validation.x : point.x;
  placement.y = Number.isFinite(validation.y) ? validation.y : point.y;
  if (validation.orientation != null) placement.orientation = validation.orientation;
  placement.snappedToId = validation.snappedToId ?? null;
  placement.w = validation.w;
  placement.millId = validation.millId ?? null;
  placement.fieldSlot = validation.fieldSlot ?? null;
  placement.wallId = validation.wallId ?? null;
  placement.stairSide = validation.stairSide ?? null;
  placement.stairAlong = validation.stairAlong ?? null;
  placement.valid = validation.ok;
  placement.message = validation.message;
  placement.blockers = validation.blocker ? [validation.blocker] : [];
  if (Number.isFinite(validation.rotation)) placement.rotation = normalizePlacementRotation(validation.rotation);
  placement.segments = null;
}

function beginWallDrag(screenX, screenY) {
  const point = wallPlacementPoint(screenToWorld(screenX, screenY));
  wallDrag = {
    orientation: placement.orientation,
    startX: point.x,
    startY: point.y,
    endX: point.x,
    endY: point.y,
    points: [{ x: point.x, y: point.y }],
  };
  updateWallDrag(screenX, screenY);
}

function updateWallDrag(screenX, screenY) {
  if (!placement || !wallDrag) return;
  const point = wallPlacementPoint(screenToWorld(screenX, screenY));
  wallDrag.endX = point.x;
  wallDrag.endY = point.y;
  const distance = Math.hypot(point.x - wallDrag.startX, point.y - wallDrag.startY) * camera.zoom;
  if (distance > 18) wallDrag.extended = true;
  // Preserve closed curtain walls. A retraced stroke encloses almost no area.
  placement.cancelOnRelease = false;
  if (wallDrag.extended && distance < 9) {
    let doubleArea = 0, length = 0;
    let previous = wallDrag.points[0];
    for (const next of [...wallDrag.points.slice(1), point]) {
      doubleArea += (previous.x - wallDrag.startX) * (next.y - wallDrag.startY)
        - (next.x - wallDrag.startX) * (previous.y - wallDrag.startY);
      length += Math.hypot(next.x - previous.x, next.y - previous.y);
      previous = next;
    }
    placement.cancelOnRelease = Math.abs(doubleArea) * camera.zoom <= length * 8;
  }
  if (placement.cancelOnRelease) {
    placement.valid = false;
    placement.segments = [];
    callbacks.onWallStatus?.('Release to cancel');
    return;
  }
  const lastPoint = wallDrag.points.at(-1);
  if (Math.hypot(point.x - lastPoint.x, point.y - lastPoint.y) >= 12) {
    wallDrag.points.push({ x: point.x, y: point.y });
  }
  const plan = callbacks.onPlanWallRun?.(
    wallDrag.startX, wallDrag.startY, point.x, point.y, wallDrag.orientation, wallDrag.points,
  ) || { ok: false, segments: [], message: 'Wall planning is unavailable.' };
  const last = plan.segments?.at(-1);
  placement.valid = plan.ok;
  placement.message = plan.message;
  placement.blockers = plan.blockers || (plan.blocker ? [plan.blocker] : []);
  placement.pending = plan.pending;
  placement.closed = plan.closed;
  placement.joined = plan.joined;
  callbacks.onWallStatus?.(plan.message);
  placement.segments = plan.segments || [];
  placement.requestedCount = plan.requestedCount || 0;
  placement.limitedByResources = Boolean(plan.limitedByResources);
  placement.limitedByObstacle = Boolean(plan.limitedByObstacle);
  placement.dragEndX = point.x;
  placement.dragEndY = point.y;
  if (!last) {
    placement.x = plan.x ?? point.x;
    placement.y = plan.y ?? point.y;
    placement.w = plan.w;
  } else {
    placement.x = last.x;
    placement.y = last.y;
    placement.orientation = last.orientation;
  }
}

function finishWallDrag(screenX, screenY, event) {
  if (!placement || !wallDrag) return;
  updateWallDrag(screenX, screenY);
  const dragState = wallDrag;
  wallDrag = null;
  if (placement.cancelOnRelease) return cancelPlacement();
  if (!placement.valid) {
    callbacks.onToast?.(placement.message || 'Cannot build that wall run.', 'danger');
    cancelPlacement();
    return;
  }
  const workers = getSelection().filter(entity => entity.type === 'villager');
  const result = callbacks.onPlaceWallRun?.(
    dragState.startX, dragState.startY, dragState.endX, dragState.endY,
    workers, dragState.orientation, dragState.points,
  );
  if (!result?.ok) {
    callbacks.onToast?.(result?.message || 'Wall construction failed.', 'danger');
    cancelPlacement();
    return;
  }
  callbacks.onToast?.(result.message, 'good');
  callbacks.onPlayerCommand?.({
    kind: 'place-wall-run',
    side: workers[0]?.side ?? controlledSide,
    workerIds: workers.map(worker => worker.id),
    startX: dragState.startX,
    startY: dragState.startY,
    endX: dragState.endX,
    endY: dragState.endY,
    orientation: dragState.orientation,
    pathPoints: dragState.points,
  });
  selectAfterBuild = workers.length > 0;
  finishPlacement(event);
}

function finishPlacement(event) {
  if (!event.metaKey && !event.shiftKey) return cancelPlacement();
  placement.commandRepeat = event.metaKey;
  updatePlacement(event.clientX, event.clientY);
}

function placeAt(screenX, screenY, event) {
  if (!placement) return;
  updatePlacement(screenX, screenY);
  if (!placement.valid) {
    callbacks.onToast?.(placement.message || 'Cannot build there.', 'danger');
    return;
  }
  const workers = getSelection().filter(entity => entity.type === 'villager');
  const result = callbacks.onPlaceBuilding?.(
    placement.type,
    placement.x,
    placement.y,
    workers,
    {
      orientation: placement.orientation,
      rotation: placement.rotation,
      millId: placement.millId,
      fieldSlot: placement.fieldSlot,
      wallId: placement.wallId,
      stairSide: placement.stairSide,
      stairAlong: placement.stairAlong,
    },
  );
  if (!result?.ok) {
    callbacks.onToast?.(result?.message || 'Construction failed.', 'danger');
    return;
  }
  callbacks.onToast?.(result.message, 'good');
  callbacks.onPlayerCommand?.({
    kind: 'place-building',
    side: workers[0]?.side ?? controlledSide,
    workerIds: workers.map(worker => worker.id),
    type: placement.type,
    x: placement.x,
    y: placement.y,
    options: {
      orientation: placement.orientation,
      rotation: placement.rotation,
      millId: placement.millId,
      fieldSlot: placement.fieldSlot,
      wallId: placement.wallId,
      stairSide: placement.stairSide,
      stairAlong: placement.stairAlong,
    },
  });
  selectAfterBuild = workers.length > 0;
  finishPlacement(event);
}

export function rotatePlacement(deltaRadians) {
  if (!placementSupportsFreeRotation()) return null;
  return applyPlacementRotation((placement.rotation || 0) + deltaRadians);
}

export function rotatePlacementDegrees(deltaDegrees) {
  return rotatePlacement((Number(deltaDegrees) || 0) * Math.PI / 180);
}

export function setPlacementRotationDegrees(degrees) {
  if (!placementSupportsFreeRotation()) return null;
  return applyPlacementRotation((Number(degrees) || 0) * Math.PI / 180);
}

export function resetPlacementRotation() {
  return setPlacementRotationDegrees(0);
}

export function getPlacementPreview() { return placement; }
export function getResourceHoverTarget() { return resourceHover; }
export function getResourceHoverKind() { return resourceHoverKind; }
export function getMovePreview() { return movePreview; }

export function getDragRect() {
  if (!drag) return null;
  return {
    x: Math.min(drag.x0, drag.x1), y: Math.min(drag.y0, drag.y1),
    w: Math.abs(drag.x1 - drag.x0), h: Math.abs(drag.y1 - drag.y0),
  };
}

export function resetForBattle() {
  inspection = null;
  selectAfterBuild = false;
  selection = [];
  placement = null;
  wallDrag = null;
  for (const key of Object.keys(groups)) delete groups[key];
  drag = null;
  panDrag = null;
  clearResourceHover();
}

export function updateInput(dt) {
  if (!getWorld()) return;
  let vx = 0, vy = 0;
  if (keys.has('w') || keys.has('arrowup')) vy -= 1;
  if (keys.has('s') || keys.has('arrowdown')) vy += 1;
  if (keys.has('a') || keys.has('arrowleft')) vx -= 1;
  if (keys.has('d') || keys.has('arrowright')) vx += 1;
  if (mouseIn && !drag && !panDrag) {
    if (mouseX <= EDGE) vx -= 1;
    else if (mouseX >= window.innerWidth - EDGE) vx += 1;
    if (mouseY <= EDGE) vy -= 1;
    else if (mouseY >= window.innerHeight - EDGE) vy += 1;
  }
  if (vx || vy) {
    const beforeX = camera.x, beforeY = camera.y;
    const length = Math.hypot(vx, vy);
    const delta = screenPanToWorld(vx / length, vy / length);
    camera.x += delta.x * PAN_SPEED / camera.zoom * dt;
    camera.y += delta.y * PAN_SPEED / camera.zoom * dt;
    clampCamera();
    if (wallDrag && (camera.x !== beforeX || camera.y !== beforeY)) updateWallDrag(mouseX, mouseY);
  }
}
