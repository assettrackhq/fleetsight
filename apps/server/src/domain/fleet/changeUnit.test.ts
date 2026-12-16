// A trip change whose recompute cannot be asked for: the change stands and the failure is logged,
// so the caller is not told the write failed when it is already saved.
import { expect, it, vi } from 'vitest';

vi.mock('../../adapters/engine/index.js', async (original) => ({
  ...(await original<typeof import('../../adapters/engine/index.js')>()),
  requestReplay: async () => {
    throw new Error('calc_state is away');
  },
}));
const log = await import('../../infra/log.js');
const failed = vi.spyOn(log, 'failed').mockImplementation(() => undefined);

const { db } = await import('../../db/client.js');
const { vehicle } = await import('../../db/schema.js');
const { changeUnit } = await import('./index.js');

it('keeps a trip change whose recompute could not be queued, and logs it', async () => {
  await db.insert(vehicle).values({ id: 'no-replay', ident: 'no-replay', name: 'N' });
  const changed = await changeUnit('no-replay', { trip: { movingKmh: 9 } });
  expect((changed as { trip?: unknown } | undefined)?.trip).toEqual({ movingKmh: 9 });
  expect(failed).toHaveBeenCalledWith(
    'recompute of a unit not asked for',
    expect.any(Error),
    expect.objectContaining({ vehicleId: 'no-replay' }),
  );
});
