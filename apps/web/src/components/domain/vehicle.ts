// A unit on the map as a small 3D vehicle, seen at the map's own bearing and tilt. One offscreen
// three.js renderer draws every picture; each is drawn once per kind, paint, heading step and
// tilt step, and the markers show the cached pixels.

import type { DirectionalLight, OrthographicCamera, Scene, WebGLRenderer } from 'three';
import type { UnitIcon } from '@/api';
import { tokenHex } from '@/styles/tokens';
import { loadModel, type Model, three } from './vehicle-model';

export type VehicleKind = UnitIcon;

/** The picture's side in CSS px at scale 1, drawn at twice that for sharp screens. */
const SIDE = 64;
const DENSITY = 2;
/** Model units across the picture: a van, 2.75 long, comes out about 36 px. */
const SPAN = 4.9;
const TURNS = 72; // 5° steps: finer than a GPS heading is worth, and each step is drawn once
/** Degrees off straight down on a flat map; a tilted map tilts the view further. */
const TILT = 38;

/** Degrees the camera looks off straight down at a map tilted by `pitch`, in the drawn 5° steps. */
export const vehicleTilt = (pitch: number) => Math.min(70, TILT + Math.round(pitch / 5) * 5);

/** The picture's size and where the wheels touch the road; `reach` is about half a van. */
export function vehicleFrame() {
  return { w: SIDE, h: SIDE, x: SIDE / 2, y: SIDE / 2, reach: 19 };
}

const models = new Map<VehicleKind, Model>();
const waiting = new Map<VehicleKind, Set<() => void>>();

/** Calls `then` once three.js and the kind's model are in, at once if they are; returns the unsubscribe. */
export function whenVehicle(kind: VehicleKind, then: () => void): () => void {
  if (models.has(kind) && stage) {
    then();
    return () => {};
  }
  let queue = waiting.get(kind);
  if (!queue) {
    queue = new Set();
    waiting.set(kind, queue);
    Promise.all([loadModel(kind), makeStage()])
      .then(([model]) => {
        models.set(kind, model);
        for (const done of waiting.get(kind) ?? []) done();
        waiting.delete(kind);
      })
      // The models ship with the console, so this is a broken build: the units go undrawn.
      .catch((error) => console.error(error));
  }
  queue.add(then);
  return () => queue.delete(then);
}

type Stage = {
  renderer: WebGLRenderer;
  scene: Scene;
  camera: OrthographicCamera;
  sun: DirectionalLight;
  read: CanvasRenderingContext2D;
};
let stage: Stage | undefined;
let making: Promise<Stage> | undefined;

/** The one renderer, its light and the ground that takes the shadow. */
function makeStage() {
  making ??= three().then(({ THREE }) => {
    const px = SIDE * DENSITY;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setSize(px, px, false);
    renderer.setClearColor(0x000000, 0);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const scene = new THREE.Scene();
    scene.add(
      new THREE.HemisphereLight(
        tokenHex('light', 'vehicle-sky'),
        tokenHex('light', 'vehicle-ground'),
        1.6,
      ),
    );
    // The sun stays at the picture's upper left whatever the map's bearing, as the eye expects.
    const sun = new THREE.DirectionalLight(tokenHex('light', 'vehicle-sun'), 2.4);
    sun.castShadow = true;
    sun.shadow.mapSize.set(512, 512);
    sun.shadow.radius = 4;
    Object.assign(sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3 });
    scene.add(sun, sun.target);
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(12, 12),
      new THREE.ShadowMaterial({ opacity: 0.25 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);
    const half = SPAN / 2;
    const camera = new THREE.OrthographicCamera(-half, half, half, -half, 0.1, 50);
    const c = document.createElement('canvas');
    c.width = px;
    c.height = px;
    const read = c.getContext('2d', { willReadFrequently: true });
    if (!read) throw new Error('no 2d canvas');
    stage = { renderer, scene, camera, sun, read };
    return stage;
  });
  return making;
}

const drawn = new Map<string, ImageData>();

export interface VehicleLook {
  kind?: VehicleKind;
  /** The paint, as hex. */
  body: string;
  /** Compass heading in degrees, and the map's own bearing, pitch and zoom. */
  heading: number;
  bearing: number;
  pitch: number;
  zoom?: number;
}

/** Which of the drawn headings a vehicle facing `heading` on a map turned to `bearing` shows. */
const turnStep = (heading: number, bearing: number) =>
  Math.round((((heading - bearing) % 360) + 360) / (360 / TURNS)) % TURNS;

/** What a look draws: two looks with the same key are the same pixels at the same size. */
export function pictureKey({ kind = 'van', body, heading, bearing, pitch, zoom }: VehicleLook) {
  return `${kind}|${body}|${turnStep(heading, bearing)}|${vehicleTilt(pitch)}|${vehicleScale(zoom)}`;
}

/** The picture at its drawn size, or null while three.js or the model is still loading. */
function picture({ kind = 'van', body, heading, bearing, pitch }: VehicleLook) {
  const step = turnStep(heading, bearing);
  const tilt = vehicleTilt(pitch);
  const key = `${kind}|${body}|${step}|${tilt}`;
  const hit = drawn.get(key);
  if (hit) return hit;
  const model = models.get(kind);
  if (!model || !stage) return null;
  const { renderer, scene, camera, sun, read } = stage;
  const t = (tilt * Math.PI) / 180;
  camera.position.set(0, 20 * Math.cos(t), 20 * Math.sin(t));
  camera.lookAt(0, 0, 0);
  sun.position.set(-4, 10, 5);
  // The kit's models face +z; a heading of north faces up the picture, away from the camera.
  model.root.rotation.y = Math.PI - (step * 2 * Math.PI) / TURNS;
  model.paint.color.set(body);
  scene.add(model.root);
  renderer.render(scene, camera);
  scene.remove(model.root);
  read.clearRect(0, 0, read.canvas.width, read.canvas.height);
  read.drawImage(renderer.domElement, 0, 0);
  const image = read.getImageData(0, 0, read.canvas.width, read.canvas.height);
  drawn.set(key, image);
  return image;
}

/** CSS px per picture px at scale 1: three quarters over the whole fleet, full size from street level. */
export const vehicleScale = (zoom = 12) => (zoom < 12 ? 0.75 : 1);

const shown = new WeakMap<HTMLCanvasElement, ImageData>();
const later = new WeakMap<HTMLCanvasElement, VehicleLook>();

/** Sizes a canvas of w × h pixels to `scale` CSS px each. */
export function showPixels(el: HTMLCanvasElement, w: number, h: number, scale: number) {
  if (el.width !== w || el.height !== h) {
    el.width = w;
    el.height = h;
    shown.delete(el);
  }
  el.style.width = `${w * scale}px`;
  el.style.height = `${h * scale}px`;
}

/** A marker element: a canvas the browser scales to the zoom's size. */
export function vehicle(look: VehicleLook): HTMLCanvasElement {
  const el = document.createElement('canvas');
  el.style.cursor = 'pointer';
  paintVehicle(el, look);
  return el;
}

/**
 * Repaints in place; a poll that changed nothing the eye can see draws nothing. Returns the
 * marker offset that keeps the wheels, not the picture's middle, on the unit's position.
 */
export function paintVehicle(el: HTMLCanvasElement, look: VehicleLook): [number, number] {
  const f = vehicleFrame();
  showPixels(el, f.w * DENSITY, f.h * DENSITY, vehicleScale(look.zoom) / DENSITY);
  const image = picture(look);
  if (!image) {
    if (!later.has(el)) whenVehicle(look.kind ?? 'van', () => repaintLater(el));
    later.set(el, look);
  } else {
    later.delete(el);
    if (shown.get(el) !== image) {
      shown.set(el, image);
      el.getContext('2d')?.putImageData(image, 0, 0);
    }
  }
  // The camera looks at the model's ground point, which is the picture's middle.
  return [0, 0];
}

const bottoms = new WeakMap<ImageData, number>();

/** CSS px from the canvas top to just under the van as drawn, which turns with its heading. */
export function vehicleBottom(el: HTMLCanvasElement): number {
  const image = shown.get(el);
  if (!image) return el.offsetHeight;
  let rows = bottoms.get(image);
  if (rows === undefined) {
    const a = image.data;
    // A shadow's faint edge is not the van: only fairly solid pixels count.
    const solid = (y: number) => {
      for (let x = 0; x < image.width; x++)
        if ((a[(y * image.width + x) * 4 + 3] ?? 0) > 160) return true;
      return false;
    };
    rows = image.height;
    while (rows > 0 && !solid(rows - 1)) rows--;
    bottoms.set(image, rows);
  }
  return (rows * Number.parseFloat(el.style.height)) / image.height;
}

function repaintLater(el: HTMLCanvasElement) {
  const look = later.get(el);
  later.delete(el);
  if (look) paintVehicle(el, look);
}

/** The map pitch a still picture is seen at. */
export const STILL_PITCH = 20;

/** A still picture of a kind, cropped to the vehicle and its shadow, for places off the map. */
export function vehicleStill(kind: VehicleKind, body: string, heading: number) {
  const image = picture({ kind, body, heading, bearing: 0, pitch: STILL_PITCH });
  if (!image) return null;
  const a = image.data;
  let [x0, y0, x1, y1] = [image.width, image.height, -1, -1];
  for (let i = 0; i < image.width * image.height; i++) {
    if (!a[i * 4 + 3]) continue;
    const x = i % image.width;
    const y = Math.floor(i / image.width);
    [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  }
  if (x1 < 0) return null;
  const crop = new ImageData(x1 - x0 + 1, y1 - y0 + 1);
  for (let y = y0; y <= y1; y++) {
    const row = a.subarray((y * image.width + x0) * 4, (y * image.width + x1 + 1) * 4);
    crop.data.set(row, (y - y0) * crop.width * 4);
  }
  return crop;
}
