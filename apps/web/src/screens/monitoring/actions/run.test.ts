import type { CommandTemplate } from '@routly/contract';
import { afterEach, expect, it, vi } from 'vitest';
import { runSaved } from './run';

const saved = { id: 't1', command: 'reboot', revision: 4 } as CommandTemplate;
const answer = (target: unknown) => {
  const fetch = vi.fn(async (_path: string, _init?: RequestInit) =>
    Response.json({ targets: [target] }),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
};
afterEach(() => vi.unstubAllGlobals());

it('runs a saved command at the revision that was read, on this unit alone', async () => {
  const fetch = answer({ compatible: true, state: 'queued' });
  await expect(runSaved('u1', saved)).resolves.toBe('queued');
  const [path, init] = fetch.mock.calls[0]!;
  expect(path).toBe('/v1/commands/templates/t1/run');
  expect(JSON.parse(String(init?.body))).toEqual({ kind: 'unit', unitId: 'u1', revision: 4 });
});

it('never calls a refused or failed command sent', async () => {
  answer({ compatible: false, state: null, refusal: 'Van is another model.' });
  await expect(runSaved('u1', saved)).rejects.toThrow('Van is another model.');
  answer({ compatible: true, state: 'failed', error: 'The gateway is away.' });
  await expect(runSaved('u1', saved)).rejects.toThrow('The gateway is away.');
});

it('does not call a cancelled or expired command sent', async () => {
  for (const state of ['cancelled', 'expired']) {
    answer({ compatible: true, state });
    await expect(runSaved('u1', saved)).rejects.toThrow(
      'The command did not go through. Try again.',
    );
  }
});

it('resolves once a command was sent or answered', async () => {
  for (const state of ['sent', 'answered']) {
    answer({ compatible: true, state });
    await expect(runSaved('u1', saved)).resolves.toBe(state);
  }
});
