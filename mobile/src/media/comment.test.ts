import { describe, expect, it, vi } from 'vitest';
import { postMediaComment } from './comment';

describe('media story comments', () => {
  it('sends the trimmed body through the typed callback and clears only after success', async () => {
    const send = vi.fn().mockResolvedValue({ id: 'comment-2' });
    const posted = vi.fn();
    await expect(postMediaComment('  A second camera angle.  ', send, posted)).resolves.toBe(true);
    expect(send).toHaveBeenCalledWith('A second camera angle.');
    expect(posted).toHaveBeenCalledOnce();
  });

  it('keeps the exact draft after a failed send and does not reload', async () => {
    const posted = vi.fn();
    await expect(postMediaComment('  Keep this draft.  ', async () => null, posted)).resolves.toBe(
      false,
    );
    expect(posted).not.toHaveBeenCalled();
    await expect(postMediaComment('   ', async () => null, posted)).resolves.toBe(false);
    expect(posted).not.toHaveBeenCalled();
  });
});
