import type { SensorDef } from '@routly/contract';
import { describe, expect, it, vi } from 'vitest';
import { SENSOR_CONFIG } from '@/mock/sensors';
import { sensorQueue } from './api';
import { movedBefore, sensorStore } from './store';

const ids = (all: SensorDef[]) => all.map((s) => s.id);

describe('movedBefore', () => {
  it('puts the dragged sensor in the place of the one it is dropped on, system ones last', () => {
    const moved = movedBefore(SENSOR_CONFIG.sensors, 'odometer', 'ignition');
    expect(ids(moved)).toEqual([
      'odometer',
      'ignition',
      'signal',
      'speed',
      'satellites',
      'altitude',
      'heading',
    ]);
  });

  it('leaves the list as it is for a drop on itself or on a sensor gone', () => {
    expect(movedBefore(SENSOR_CONFIG.sensors, 'signal', 'signal')).toBe(SENSOR_CONFIG.sensors);
    expect(movedBefore(SENSOR_CONFIG.sensors, 'signal', 'gone')).toBe(SENSOR_CONFIG.sensors);
  });
});

/** A transport whose every call waits until the test answers or refuses it. */
function heldHttp() {
  const calls: {
    method: string;
    path: string;
    body: unknown;
    answer: (v: unknown) => void;
    refuse: (e: Error) => void;
  }[] = [];
  const call =
    (method: string) =>
    <T>(path: string, body?: unknown) =>
      new Promise<T>((answer, refuse) =>
        calls.push({ method, path, body, answer: answer as (v: unknown) => void, refuse }),
      );
  const http = {
    get: call('GET'),
    post: call('POST'),
    patch: call('PATCH'),
    put: call('PUT'),
    del: call('DELETE'),
  };
  /** The call in flight, once the queue has sent it. */
  const next = async () => {
    await vi.waitFor(() => expect(calls.length).toBeGreaterThan(0));
    return calls.shift() as (typeof calls)[number];
  };
  return { http, next };
}

const def = (id: string, name: string, type: SensorDef['type'] = 'custom'): SensorDef => ({
  ...(SENSOR_CONFIG.sensors.find((s) => s.type === 'custom') as SensorDef),
  id,
  name,
  type,
});
const A = def('a', 'A');
const B = def('b', 'B');
const C = def('c', 'C');
const SYS = def('s', 'S', 'system');

async function loaded(all: SensorDef[]) {
  const { http, next } = heldHttp();
  let shown: SensorDef[] = [];
  const said: string[] = [];
  const answers: unknown[] = [];
  const queue = sensorQueue({ kind: 'unit', id: 'u' }, http);
  const store = sensorStore(
    queue,
    (d) => {
      shown = d;
    },
    (t) => said.push(t),
    (l) => answers.push(l),
  );
  const loading = store.load();
  (await next()).answer({ sensors: all, parameters: [] });
  await loading;
  return { store, queue, next, said, answers, shown: () => shown };
}

describe('sensorStore', () => {
  it('ends on the newest edits when older answers come back after them', async () => {
    const { store, next, shown } = await loaded([A, B, C, SYS]);
    const renamed = store.patch('a', { name: 'A2' });
    const moved = store.reorder('c', 'a');
    const united = store.patch('b', { unit: 'V' });
    const newest = shown();
    expect(newest.map((s) => [s.id, s.name, s.unit])).toEqual([
      ['c', 'C', ''],
      ['a', 'A2', ''],
      ['b', 'B', 'V'],
      ['s', 'S', ''],
    ]);
    // Each answer is what the server had when it answered: the order predates B's unit.
    (await next()).answer({ ...A, name: 'A2' });
    const put = await next();
    expect(put.body).toEqual({ ids: ['c', 'a', 'b', 's'] });
    put.answer({ sensors: [C, { ...A, name: 'A2' }, B, SYS], parameters: [] });
    (await next()).answer({ ...B, unit: 'V' });
    await Promise.all([renamed, moved, united]);
    expect(shown()).toEqual(newest);
  });

  it('reloads once idle after a patch answered while another write waited', async () => {
    const { store, next, shown } = await loaded([A, B]);
    const renamedA = store.patch('a', { name: 'A2' });
    const renamedB = store.patch('b', { name: 'B2' });
    (await next()).answer({ ...A, name: 'A2', unit: 'V' });
    (await next()).answer({ ...B, name: 'B2' });
    await renamedA;
    await renamedB;
    const reload = await next();
    expect(reload.method).toBe('GET');
    reload.answer({
      sensors: [
        { ...A, name: 'A2', unit: 'V' },
        { ...B, name: 'B2' },
      ],
      parameters: [],
    });
    await vi.waitFor(() => expect(shown()[0]?.unit).toBe('V'));
  });

  it('does not reorder when the drop changes nothing', async () => {
    const { store, shown } = await loaded([A, B, C]);
    const before = shown();
    await store.reorder('a', 'b');
    expect(shown()).toBe(before);
  });

  it('drops a load that began while a write was in flight, even as the write finishes', async () => {
    const { store, next, shown } = await loaded([A]);
    const renamed = store.patch('a', { name: 'A2' });
    const patch = await next();
    const reading = store.load();
    const get = await next();
    patch.answer({ ...A, name: 'A2' });
    await renamed;
    get.answer({ sensors: [A], parameters: [] });
    await reading;
    expect(shown()[0]?.name).toBe('A2');
    const again = await next();
    expect(again.method).toBe('GET');
    again.answer({ sensors: [{ ...A, name: 'A2', unit: 'V' }], parameters: [] });
    await vi.waitFor(() => expect(shown()[0]?.unit).toBe('V'));
  });

  it('keeps the newest load when two overlap', async () => {
    const { store, next, shown } = await loaded([A]);
    const older = store.load();
    const first = await next();
    const newer = store.load();
    const second = await next();
    second.answer({ sensors: [B], parameters: [] });
    await newer;
    expect(ids(shown())).toEqual(['b']);
    first.answer({ sensors: [C], parameters: [] });
    await older;
    expect(ids(shown())).toEqual(['b']);
  });

  it('reloads once idle after a write refused while another waited', async () => {
    const { store, next, shown, said } = await loaded([A, B]);
    const refused = store.patch('a', { name: 'Taken' });
    const kept = store.patch('b', { name: 'B2' });
    (await next()).refuse(new Error('name taken'));
    expect(await refused).toBe(false);
    expect(shown()[0]?.name).toBe('A');
    (await next()).answer({ ...B, name: 'B2' });
    expect(await kept).toBe(true);
    const reload = await next();
    expect(reload.method).toBe('GET');
    reload.answer({ sensors: [A, { ...B, name: 'B2' }], parameters: [] });
    await vi.waitFor(() => expect(shown()[0]?.name).toBe('A'));
    expect(shown()[1]?.name).toBe('B2');
    expect(said).toEqual(['name taken']);
  });

  it('takes a failed edit back when the reload after it fails too', async () => {
    const { store, next, shown } = await loaded([A, B]);
    const lost = store.patch('a', { unit: 'V' });
    expect(shown()[0]?.unit).toBe('V');
    (await next()).refuse(new Error('offline'));
    expect(await lost).toBe(false);
    (await next()).refuse(new Error('offline'));
    expect(shown()).toEqual([A, B]);
  });

  it('takes back only the refused one of several edits to a sensor', async () => {
    const { store, next, shown } = await loaded([A]);
    const first = store.patch('a', { name: 'A2' });
    const refused = store.patch('a', { name: 'Taken', unit: 'V' });
    const last = store.patch('a', { icon: 'key' });
    (await next()).answer({ ...A, name: 'A2' });
    expect(await first).toBe(true);
    (await next()).refuse(new Error('name taken'));
    expect(await refused).toBe(false);
    expect(shown()).toEqual([{ ...A, name: 'A2', icon: 'key' }]);
    (await next()).refuse(new Error('offline'));
    expect(await last).toBe(false);
    expect(shown()).toEqual([{ ...A, name: 'A2' }]);
  });

  it('puts the order back when a move and the reload after it fail', async () => {
    const { store, next, shown } = await loaded([A, B, C, SYS]);
    const moved = store.reorder('c', 'a');
    const again = store.reorder('b', 'c');
    expect(ids(shown())).toEqual(['b', 'c', 'a', 's']);
    (await next()).refuse(new Error('offline'));
    (await next()).refuse(new Error('offline'));
    await vi.waitFor(() => expect(ids(shown())).toEqual(['a', 'b', 'c', 's']));
    (await next()).refuse(new Error('offline'));
    await Promise.all([moved, again]);
  });

  it('drops a load that a write began and finished under, and reads again', async () => {
    const { store, next, shown } = await loaded([A]);
    const reading = store.load();
    const get = await next();
    const renamed = store.patch('a', { name: 'A2' });
    (await next()).answer({ ...A, name: 'A2' });
    expect(await renamed).toBe(true);
    get.answer({ sensors: [A], parameters: [] });
    await reading;
    expect(shown()[0]?.name).toBe('A2');
    const again = await next();
    expect(again.method).toBe('GET');
    again.answer({ sensors: [{ ...A, name: 'A2', unit: 'V' }], parameters: [] });
    await vi.waitFor(() => expect(shown()[0]?.unit).toBe('V'));
  });

  it('shows the whole list a template write answers with, once no write waits behind it', async () => {
    const { store, queue, next, shown, said } = await loaded([A, SYS]);
    const T = { ...B, id: 't.e.1', template: { id: 't', name: 'T' } };
    const following = store.replace(() => queue.follow('t'), 'Applied.');
    const put = await next();
    expect([put.method, put.path, put.body]).toEqual([
      'PUT',
      '/vehicles/u/sensors/template',
      { templateId: 't' },
    ]);
    put.answer({ sensors: [T, A, SYS], template: T.template, parameters: [] });
    expect((await following)?.template).toEqual(T.template);
    expect(ids(shown())).toEqual(['t.e.1', 'a', 's']);
    const detaching = store.replace(() => queue.detach('t.e.1'), 'Detached.');
    const post = await next();
    expect([post.method, post.path]).toEqual(['POST', '/vehicles/u/sensors/config/t.e.1/detach']);
    post.refuse(new Error('Fuel reads it'));
    expect(await detaching).toBeUndefined();
    expect(said).toEqual(['Applied.', 'Fuel reads it']);
  });

  it('ends on the server list when a write waited behind a template write', async () => {
    const { store, queue, next, shown, answers } = await loaded([A, SYS]);
    const ref = { id: 't', name: 'T' };
    const T = { ...B, id: 't.e.1', template: ref };
    const following = store.replace(() => queue.follow('t'), 'Applied.');
    const renamed = store.patch('a', { name: 'A2' });
    (await next()).answer({ sensors: [T, A, SYS], template: ref, parameters: [] });
    await following;
    (await next()).answer({ ...A, name: 'A2' });
    await renamed;
    const reload = await next();
    expect(reload.method).toBe('GET');
    reload.answer({ sensors: [T, { ...A, name: 'A2' }, SYS], template: ref, parameters: [] });
    await vi.waitFor(() => expect(ids(shown())).toEqual(['t.e.1', 'a', 's']));
    expect(shown()[1]?.name).toBe('A2');
    expect(answers.at(-1)).toMatchObject({ template: ref });
  });
});
