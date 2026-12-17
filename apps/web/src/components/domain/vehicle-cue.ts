// A unit's state beside its vehicle, in two layers. A short road under it while it is on a trip:
// its dashes run while it drives and stand still while it stops. A sign on a post beside it: STOP
// while it stands with the engine on, P once the engine is off. A change of state plays out
// between them: brake puffs and the dashes slowing to a halt, a flip from one sign to the other,
// a puff of exhaust as it pulls off. Plain CSS on the marker's own element, so a fleet of them
// costs no work per frame; vehicle-cue.css holds the art and the motion.

import './vehicle-cue.css';
import type { UnitStatus } from '@/api';
import { type VehicleLook, vehicleFrame, vehicleScale, vehicleTilt } from './vehicle';

const SIGN: Partial<Record<UnitStatus, string>> = { idle: 'cue-stop', stopped: 'cue-park' };

/** Puffs on the ground, ahead being up: where each starts, where it drifts, and its delay in ms. */
const PUFFS = {
  // Dust kicked out sideways at the rear wheels as the vehicle pulls up.
  brake: [
    [-9, 12, -7, -3, 0],
    [9, 12, 7, -3, 0],
    [-8, 16, -4, 3, 70],
    [8, 16, 4, 3, 70],
  ],
  // Exhaust left behind as it pulls off.
  exhaust: [
    [-2, 19, -3, 10, 0],
    [3, 21, 3, 11, 90],
    [0, 18, 0, 13, 180],
  ],
} as const;

/** A ground cue at scale `s`, turned to the vehicle's heading on screen, then flattened as the
 *  camera's tilt at `pitch` flattens the ground. */
export function lieFlat(s: number, heading: number, pitch: number) {
  const lie = Math.cos((vehicleTilt(pitch) * Math.PI) / 180);
  return `scale(${s}) scaleY(${lie}) rotate(${heading}deg)`;
}

/** Sits a cue on the vehicle's ground point at the zoom's size; ground cues also turn and lie flat. */
function place(node: HTMLElement, look: VehicleLook, ground: boolean) {
  const f = vehicleFrame();
  const s = vehicleScale(look.zoom);
  node.style.left = `${f.x * s}px`;
  node.style.top = `${f.y * s}px`;
  node.style.transform = ground
    ? lieFlat(s, look.heading - look.bearing, look.pitch)
    : `scale(${s})`;
}

/** Takes a cue or a burst off its marker once its own animation ends. */
function leaveAfter(node: Element) {
  node.addEventListener('animationend', (e) => {
    if (e.target === node) node.remove();
  });
}

/** Sends a layer off the way `out` says; one already leaving goes at once, so none pile up. */
function leave(el: HTMLElement, node: Element, layer: string, out: string) {
  el.querySelector(`:scope > .${layer}.cue-gone`)?.remove();
  node.classList.add('cue-gone', out);
  leaveAfter(node);
}

function make(className: string, inside = 0) {
  const node = document.createElement('i');
  node.className = className;
  for (let i = 0; i < inside; i++) node.append(document.createElement('i'));
  return node;
}

function burst(el: HTMLElement, kind: keyof typeof PUFFS, look: VehicleLook) {
  el.querySelector(':scope > .cue-puff')?.remove();
  const puff = make('cue-puff');
  for (const [x, y, dx, dy, delay] of PUFFS[kind]) {
    const bit = make('');
    bit.style.cssText = `left:${x}px;top:${y}px;--dx:${dx}px;--dy:${dy}px;animation-delay:${delay}ms`;
    puff.append(bit);
  }
  place(puff, look, true);
  leaveAfter(puff);
  el.prepend(puff);
}

/** The dashes slow from wherever they are to a stop. */
export function halt(road: HTMLElement) {
  const strip = road.firstElementChild?.firstElementChild as HTMLElement | null;
  const at = strip ? Number.parseFloat(getComputedStyle(strip).translate.split(' ')[1] ?? '0') : 0;
  road.style.setProperty('--from', `${Number.isFinite(at) ? at : 0}px`);
  road.classList.remove('cue-run', 'cue-start');
  road.classList.add('cue-halt');
}

/** The road under a vehicle on a trip: running while it drives, still while it stops. */
function road(el: HTMLElement, status: UnitStatus, look: VehicleLook, was?: UnitStatus) {
  let node = el.querySelector<HTMLElement>(':scope > .cue-road:not(.cue-gone)');
  const run = status === 'moving';
  if (!run && status !== 'idle') {
    if (!node) return;
    if (was === 'moving') halt(node);
    leave(el, node, 'cue-road', 'cue-out-fade');
    return;
  }
  if (!node) {
    node = make('cue cue-road', 1);
    node.firstElementChild?.append(make(''));
    if (was) node.classList.add('cue-in');
    el.prepend(node);
  } else if (was === 'moving') halt(node);
  else if (was === 'idle' && run) {
    node.classList.remove('cue-halt');
    node.classList.add('cue-start');
  }
  node.classList.toggle('cue-run', run);
  place(node, look, true);
}

/** How a sign leaves: turns away into the other sign, shrinks as the vehicle pulls off, or fades. */
function signExit(kind: string | undefined, status: UnitStatus) {
  if (kind) return 'cue-out-flip';
  return status === 'moving' ? 'cue-out-shrink' : 'cue-out-fade';
}

/** A sign after braking waits for the puffs; a flip waits for the old sign to turn away. */
function signEntry(was: UnitStatus) {
  if (SIGN[was]) return { enter: 'cue-flip', delay: '150ms' };
  return { enter: 'cue-in', delay: was === 'moving' ? '380ms' : '0ms' };
}

function makeSign(kind: string, was?: UnitStatus) {
  const node = make(`cue cue-sign ${kind}`);
  node.dataset.kind = kind;
  if (was) {
    const { enter, delay } = signEntry(was);
    node.classList.add(enter);
    node.style.setProperty('--cue-delay', delay);
  }
  return node;
}

/** STOP or P on a post; one sign flips into the other, and pulling off shrinks it away. */
function sign(el: HTMLElement, status: UnitStatus, look: VehicleLook, was?: UnitStatus) {
  const kind = SIGN[status];
  let node = el.querySelector<HTMLElement>(':scope > .cue-sign:not(.cue-gone)');
  if (node && node.dataset.kind !== kind) {
    leave(el, node, 'cue-sign', signExit(kind, status));
    node = null;
  }
  if (!kind) return;
  if (!node) {
    node = makeSign(kind, was);
    el.prepend(node);
  }
  place(node, look, false);
}

/**
 * Puts `status`'s cues on a marker whose vehicle canvas sits at its top left; offline has none.
 * The marker remembers the state it last showed, so only a real change plays a transition: not the
 * first paint, nor a repaint for zoom or bearing.
 */
export function statusCue(el: HTMLElement, status: UnitStatus, look: VehicleLook) {
  const known = el.dataset.status as UnitStatus | undefined;
  el.dataset.status = status;
  const was = known !== status ? known : undefined;
  if (was === 'moving' && SIGN[status]) burst(el, 'brake', look);
  if (was && SIGN[was] && status === 'moving') burst(el, 'exhaust', look);
  road(el, status, look, was);
  sign(el, status, look, was);
}
