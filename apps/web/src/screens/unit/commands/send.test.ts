import { describe, expect, it, vi } from 'vitest';
import type { Unit } from '@/api';
import { useCommands } from './send';

// A refused call: `send` says why and answers undefined.
vi.mock('@/api', () => ({
  api: { post: vi.fn() },
  useSend: () => ({ send: async () => undefined, busy: false, error: null, clear: () => {} }),
}));

describe('a refused command', () => {
  const unit = { id: 'u1', connected: true } as Unit;

  it('leaves the history as it is when ordered', async () => {
    const done = vi.fn();
    await expect(useCommands(unit, done).order({ name: 'reboot' })).resolves.toBe(false);
    expect(done).not.toHaveBeenCalled();
  });

  it('asks the history again when withdrawn', async () => {
    const done = vi.fn();
    await useCommands(unit, done).withdraw('c1');
    expect(done).toHaveBeenCalledOnce();
  });
});
