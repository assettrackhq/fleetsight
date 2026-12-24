import { afterEach, expect, it, vi } from 'vitest';
import { paintVehicle, type VehicleLook, whenVehicle } from './vehicle';

const ctl = vi.hoisted(() => ({
  loads: new Map<string, { resolve: (model: unknown) => void; reject: (error: unknown) => void }>(),
  pictures: 0,
}));

vi.mock('./vehicle-model', () => {
  class WebGLRenderer {
    domElement = { width: 0, height: 0 };
    shadowMap = { enabled: false, type: 0 };
    setSize() {}
    setClearColor() {}
    render() {}
  }
  const THREE = {
    WebGLRenderer,
    Scene: class {
      add() {}
      remove() {}
    },
    HemisphereLight: class {},
    DirectionalLight: class {
      position = { set() {} };
      shadow = { mapSize: { set() {} }, camera: { left: 0, right: 0, top: 0, bottom: 0 } };
      target = {};
    },
    Mesh: class {
      rotation = { x: 0, y: 0, z: 0 };
    },
    PlaneGeometry: class {},
    ShadowMaterial: class {},
    OrthographicCamera: class {
      position = { set() {} };
      lookAt() {}
    },
    PCFShadowMap: 0,
    ACESFilmicToneMapping: 0,
    SRGBColorSpace: '',
  };
  return {
    three: () => Promise.resolve({ THREE }),
    loadModel: (kind: string) =>
      new Promise((resolve, reject) => ctl.loads.set(kind, { resolve, reject })),
  };
});

const model = () => ({ root: { rotation: { y: 0 } }, paint: { color: { set() {} } } });
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function marker() {
  const puts: unknown[] = [];
  const el = {
    width: 0,
    height: 0,
    style: {} as Record<string, string>,
    getContext: () => ({ putImageData: (image: unknown) => puts.push(image) }),
  };
  return { el: el as unknown as HTMLCanvasElement, puts };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it('does not repaint a pending look once the canvas shows a newer one', async () => {
  vi.stubGlobal('document', {
    createElement: () => {
      const ctx = {
        canvas: undefined as unknown,
        clearRect() {},
        drawImage() {},
        getImageData: () => {
          ctl.pictures += 1;
          return {
            id: ctl.pictures,
            width: 128,
            height: 128,
            data: new Uint8ClampedArray(128 * 128 * 4),
          };
        },
      };
      const canvas = { width: 0, height: 0, getContext: () => ctx };
      ctx.canvas = canvas;
      return canvas;
    },
  });

  const truckReady = new Promise<void>((resolve) => {
    whenVehicle('truck', resolve);
  });
  ctl.loads.get('truck')?.resolve(model());
  await truckReady;

  const { el, puts } = marker();
  const lookA: VehicleLook = { kind: 'van', body: '#fff', heading: 0, bearing: 0, pitch: 0 };
  const lookB: VehicleLook = { kind: 'truck', body: '#fff', heading: 0, bearing: 0, pitch: 0 };

  paintVehicle(el, lookA);
  paintVehicle(el, lookB);
  const shown = puts[0];
  if (!shown) throw new Error('the first paint put no image on the canvas');

  ctl.loads.get('van')?.resolve(model());
  await tick();

  expect(puts).toEqual([shown]);
});
