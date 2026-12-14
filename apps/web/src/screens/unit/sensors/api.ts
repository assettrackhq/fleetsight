// A unit's sensor definitions over the config routes. Writes go through one queue per unit, so the
// list and the panel never cross: each waits for the one before it to answer.

import type { SensorBody, SensorDef, SensorDefs, SensorPatch } from '@fleetsight-core/contract';
import { api } from '@/api';

export type SensorApi = ReturnType<typeof make>;

function make(unitId: string) {
  const base = `/vehicles/${unitId}/sensors/config`;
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
  return {
    load: () => api.get<SensorDefs>(base),
    create: (body: SensorBody) => queue(() => api.post<SensorDef>(base, body)),
    patch: (id: string, patch: SensorPatch) =>
      queue(() => api.patch<SensorDef>(`${base}/${id}`, patch)),
    remove: (id: string) => queue(() => api.del<{ ok: true }>(`${base}/${id}`)),
    order: (ids: string[]) => queue(() => api.put<SensorDefs>(`${base}/order`, { ids })),
    /** No write waits in the queue: an answer that holds the whole list is the newest there is. */
    idle: () => waiting === 0,
  };
}

const byUnit = new Map<string, SensorApi>();

export function sensorApi(unitId: string): SensorApi {
  let one = byUnit.get(unitId);
  if (!one) {
    one = make(unitId);
    byUnit.set(unitId, one);
  }
  return one;
}
