import { describe, expect, it, vi } from 'vitest';
import { allMedia } from './all-media';
import type { MediaPage } from './types';

const pageOf = (total: number, ...ids: string[]) =>
  ({ total, media: ids.map((id) => ({ id })) }) as unknown as MediaPage;

describe('a period read whole', () => {
  it('reads on to the last page and keeps a story that moved between pages once', async () => {
    const get = vi
      .fn()
      .mockResolvedValueOnce(pageOf(3, 'a', 'b'))
      .mockResolvedValueOnce(pageOf(3, 'b', 'c'));
    const all = await allMedia('/media?unit=v1', get);
    expect(all.media.map((item) => item.id)).toEqual(['a', 'b', 'c']);
    expect(get).toHaveBeenLastCalledWith('/media?unit=v1&page=2');
  });

  it('stops at an empty page when the list shrank under it', async () => {
    const get = vi.fn().mockResolvedValueOnce(pageOf(2, 'a')).mockResolvedValueOnce(pageOf(2));
    expect((await allMedia('/media', get)).media).toHaveLength(1);
    expect(get).toHaveBeenCalledTimes(2);
  });
});
