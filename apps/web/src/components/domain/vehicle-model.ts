// A vehicle as a 3D model: Kenney's Car Kit (CC0, https://kenney.nl/assets/car-kit), loaded on
// first use, with the body's paint split off into a material of its own so a unit's colour can
// replace it. public/vehicles holds the kit's GLB files and their colour map, renamed to the kinds:
// car is the kit's sedan, pickup its truck, truck its delivery, flatbed its delivery-flat,
// pickup-flat its truck-flat, hatchback and sports its hatchback-sports and sedan-sports, loader
// its tractor-shovel; the rest keep their names.

import type { Material, Mesh, MeshStandardMaterial, Object3D } from 'three';
import type { UnitIcon } from '@/api';

export type Three = typeof import('three');
export type Model = { root: Object3D; paint: MeshStandardMaterial };

/** Painted white: the white is the paint, the red and blue on them are lights. */
const WHITE = new Set<UnitIcon>(['police', 'tractor-police', 'pickup-flat']);

let lib: Promise<{ THREE: Three; load: (url: string) => Promise<Object3D> }> | undefined;

/** three.js and its glTF loader, fetched once and only when a vehicle is first drawn. */
export function three() {
  lib ??= Promise.all([import('three'), import('three/addons/loaders/GLTFLoader.js')]).then(
    ([THREE, { GLTFLoader }]) => {
      const loader = new GLTFLoader();
      return { THREE, load: (url: string) => loader.loadAsync(url).then((g) => g.scene) };
    },
  );
  return lib;
}

const hsv = (r: number, g: number, b: number) => {
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const h =
    d === 0 ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h / 6, s: max ? d / max : 0, v: max / 255 };
};

type Tri = { paint: boolean; rgb: [number, number, number]; area: number };

/** Each triangle's colour: the kit paints a face with one swatch of its colour map. */
function triangles(THREE: Three, mesh: Mesh, texels: ImageData): Tri[] {
  const g = mesh.geometry;
  const uv = g.getAttribute('uv');
  const pos = g.getAttribute('position');
  const index = g.getIndex();
  const n = index ? index.count : pos.count;
  const at = (i: number) => (index ? index.getX(i) : i);
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const out: Tri[] = [];
  for (let t = 0; t < n; t += 3) {
    const [i, j, k] = [at(t), at(t + 1), at(t + 2)];
    const u = ((((uv.getX(i) + uv.getX(j) + uv.getX(k)) / 3) % 1) + 1) % 1;
    // glTF puts v = 0 at the image's top, so no flip.
    const v = ((((uv.getY(i) + uv.getY(j) + uv.getY(k)) / 3) % 1) + 1) % 1;
    const x = Math.min(texels.width - 1, Math.floor(u * texels.width));
    const y = Math.min(texels.height - 1, Math.floor(v * texels.height));
    const p = (y * texels.width + x) * 4;
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, j);
    c.fromBufferAttribute(pos, k);
    const area = new THREE.Triangle(a, b, c).getArea();
    const d = texels.data;
    out.push({ paint: false, rgb: [d[p] ?? 0, d[p + 1] ?? 0, d[p + 2] ?? 0], area });
  }
  return out;
}

/** The hue most of the body is painted in, as a twelfth of the wheel. */
function paintHue(tris: Tri[]) {
  const hist = new Array<number>(12).fill(0);
  for (const { rgb, area } of tris) {
    const { h, s, v } = hsv(...rgb);
    const bin = Math.round(h * 12) % 12;
    if (s > 0.3 && v > 0.35) hist[bin] = (hist[bin] ?? 0) + area;
  }
  return hist.indexOf(Math.max(...hist)) / 12;
}

function isPaint([r, g, b]: [number, number, number], hue: number | null) {
  if (hue === null) return Math.abs(r - g) <= 2 && r >= 185; // white, where glass leans blue
  const { h, s, v } = hsv(r, g, b);
  const d = Math.min(Math.abs(h - hue), 1 - Math.abs(h - hue));
  return s > 0.3 && v > 0.3 && d <= 1 / 12 + 1e-6;
}

function texelsOf(map: { image: CanvasImageSource & { width: number; height: number } }) {
  const c = document.createElement('canvas');
  c.width = map.image.width;
  c.height = map.image.height;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('no 2d canvas');
  ctx.drawImage(map.image, 0, 0);
  return ctx.getImageData(0, 0, c.width, c.height);
}

/** Loads the kind's model and gives its body paint a material of its own, first in each mesh's groups. */
export async function loadModel(kind: UnitIcon): Promise<Model> {
  const { THREE, load } = await three();
  const root = await load(`${import.meta.env.BASE_URL}vehicles/${kind}.glb`);
  const body: { mesh: Mesh; tris: Tri[] }[] = [];
  let paint: MeshStandardMaterial | undefined;
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    const own = mesh.material as MeshStandardMaterial;
    own.flatShading = true;
    own.needsUpdate = true;
    paint ??= new THREE.MeshStandardMaterial({
      flatShading: true,
      roughness: own.roughness,
      metalness: own.metalness,
    });
    if (!mesh.name.startsWith('wheel') && own.map)
      body.push({ mesh, tris: triangles(THREE, mesh, texelsOf(own.map as never)) });
  });
  if (!paint) throw new Error(`${kind}.glb has no meshes`);
  const hue = WHITE.has(kind) ? null : paintHue(body.flatMap((b) => b.tris));
  for (const { mesh, tris } of body) {
    const g = mesh.geometry;
    const index = g.getIndex();
    const at = (i: number) => (index ? index.getX(i) : i);
    const painted: number[] = [];
    const rest: number[] = [];
    tris.forEach((t, n) => {
      (isPaint(t.rgb, hue) ? painted : rest).push(at(n * 3), at(n * 3 + 1), at(n * 3 + 2));
    });
    g.setIndex([...painted, ...rest]);
    g.clearGroups();
    g.addGroup(0, painted.length, 0);
    g.addGroup(painted.length, rest.length, 1);
    mesh.material = [paint, mesh.material as Material];
  }
  return { root, paint };
}
