// The sensors of a unit, or the entries of a template, over their routes. Writes go through one
// queue per target, so the list and the panel never cross: each waits for the one before it to answer.

import type {
  SensorBody,
  SensorDef,
  SensorDefs,
  SensorPatch,
  SensorPreview,
  SensorPreviewBody,
  SensorTemplate,
  SensorTemplateEntry,
  SensorTemplateEntryBody,
  SensorTemplateEntryPatch,
  SensorTemplates,
} from '@fleetsight-core/contract';
import { api } from '@/api';
import { m } from '@/paraglide/messages.js';

export type SensorTarget = { kind: 'unit'; id: string } | { kind: 'template'; id: string };

type Http = Pick<typeof api, 'get' | 'post' | 'patch' | 'del' | 'put'>;

/** What the store reads and writes, whichever target it is. */
export interface SensorQueue<T, B, P, L extends { sensors: T[] } = { sensors: T[] }> {
  load: () => Promise<L>;
  create: (body: B) => Promise<T>;
  patch: (id: string, patch: P) => Promise<T>;
  remove: (id: string) => Promise<{ ok: true }>;
  order: (ids: string[]) => Promise<{ sensors: T[] }>;
  /** No write waits in the queue: an answer that holds the whole list is the newest there is. */
  idle: () => boolean;
}

export type SensorApi = SensorQueue<SensorDef, SensorBody, SensorPatch, SensorDefs> & {
  /** A read, so it waits for no write. */
  preview: (body: SensorPreviewBody) => Promise<SensorPreview>;
  /** Puts the unit on a template, or with null takes it off. */
  follow: (templateId: string | null) => Promise<SensorDefs>;
  /** Makes a template sensor's entry the unit's own. */
  detach: (id: string) => Promise<SensorDefs>;
};

export type EntryApi = SensorQueue<
  SensorTemplateEntry,
  SensorTemplateEntryBody,
  SensorTemplateEntryPatch,
  { sensors: SensorTemplateEntry[]; template: SensorTemplate }
>;

function writeQueue() {
  let tail: Promise<unknown> = Promise.resolve();
  let waiting = 0;
  // Counted down before the caller hears the answer, so `idle()` there says whether one waits behind.
  const queue = <T>(run: () => Promise<T>): Promise<T> => {
    waiting += 1;
    const next = tail.then(async () => {
      try {
        return await run();
      } finally {
        waiting -= 1;
      }
    });
    tail = next.catch(() => undefined);
    return next;
  };
  return { queue, idle: () => waiting === 0 };
}

/** The queue over `http`; the console's own client unless a test hands one in. */
export function sensorQueue(target: { kind: 'unit'; id: string }, http?: Http): SensorApi;
export function sensorQueue(target: { kind: 'template'; id: string }, http?: Http): EntryApi;
export function sensorQueue(target: SensorTarget, http?: Http): SensorApi | EntryApi;
export function sensorQueue(target: SensorTarget, http: Http = api): SensorApi | EntryApi {
  const { queue, idle } = writeQueue();
  if (target.kind === 'template') {
    const base = `/sensor-templates/${target.id}/entries`;
    // No route reads one template: the list holds each with its entries.
    const load = async () => {
      const got = await http.get<SensorTemplates>('/sensor-templates');
      const template = got.templates.find((t) => t.id === target.id);
      if (!template) throw new Error(m.settings_error_template_gone());
      return { sensors: template.entries, template };
    };
    return {
      load,
      create: (body) => queue(() => http.post<SensorTemplateEntry>(base, body)),
      patch: (id, patch) => queue(() => http.patch<SensorTemplateEntry>(`${base}/${id}`, patch)),
      remove: (id) => queue(() => http.del<{ ok: true }>(`${base}/${id}`)),
      order: (ids) =>
        queue(async () => ({
          sensors: (await http.put<SensorTemplate>(`${base}/order`, { ids })).entries,
        })),
      idle,
    } satisfies EntryApi;
  }
  const base = `/vehicles/${target.id}/sensors/config`;
  return {
    load: () => http.get<SensorDefs>(base),
    preview: (body) => http.post<SensorPreview>(`${base}/preview`, body),
    create: (body) => queue(() => http.post<SensorDef>(base, body)),
    patch: (id, patch) => queue(() => http.patch<SensorDef>(`${base}/${id}`, patch)),
    remove: (id) => queue(() => http.del<{ ok: true }>(`${base}/${id}`)),
    order: (ids) => queue(() => http.put<SensorDefs>(`${base}/order`, { ids })),
    follow: (templateId) =>
      queue(() => http.put<SensorDefs>(`/vehicles/${target.id}/sensors/template`, { templateId })),
    detach: (id) => queue(() => http.post<SensorDefs>(`${base}/${id}/detach`)),
    idle,
  } satisfies SensorApi;
}

const byTarget = new Map<string, SensorApi | EntryApi>();

export function sensorApi(target: { kind: 'unit'; id: string }): SensorApi;
export function sensorApi(target: { kind: 'template'; id: string }): EntryApi;
export function sensorApi(target: SensorTarget): SensorApi | EntryApi {
  const key = `${target.kind}:${target.id}`;
  let one = byTarget.get(key);
  if (!one) {
    one = sensorQueue(target);
    byTarget.set(key, one);
  }
  return one;
}
