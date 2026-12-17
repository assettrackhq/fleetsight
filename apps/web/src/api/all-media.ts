// A period's media read whole, as one answer, for the lists that have no "load more".
import { api } from './client';
import type { Media, MediaPage } from './types';

/** Every page the path matches; a story that moves between pages is kept once. */
export async function allMedia(
  path: string,
  getPage: (where: string) => Promise<MediaPage> = (where) => api.get<MediaPage>(where),
): Promise<MediaPage> {
  const sep = path.includes('?') ? '&' : '?';
  const seen = new Map<string, Media>();
  for (let page = 1; ; page += 1) {
    const answer = await getPage(`${path}${sep}page=${page}`);
    for (const item of answer.media) seen.set(item.id, item);
    if (answer.media.length === 0 || seen.size >= answer.total)
      return { ...answer, media: [...seen.values()] };
  }
}
