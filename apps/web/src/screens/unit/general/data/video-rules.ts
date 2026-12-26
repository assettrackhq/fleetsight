import type { Media, SdRequest, Unit } from '@/api';
import { filesOf, storyStatus } from '@/components/domain/story-media';
import { hasCamera } from '@/domain/camera';
import { usableChannels } from '@/domain/channels';
import { type Config, keeps } from './model';

/** A story the library keeps: not wholly gone, and some part that is still there on a kept camera. */
export const clipKept = (item: Media, config: Config) =>
  storyStatus(item) !== 'gone' &&
  filesOf(item).some(
    (f) =>
      f.status !== 'gone' && (f.channel === null || keeps(config, 'camera', String(f.channel))),
  );

export const requestKept = (item: SdRequest, config: Config) =>
  item.channels.some((n) => keeps(config, 'camera', String(n)));

/** The numbers of the unit's usable channels the card's filter keeps. */
export const liveChannels = (unit: Unit, config: Config) =>
  usableChannels(unit)
    .filter((c) => keeps(config, 'camera', String(c.n)))
    .map((c) => c.n);

export const liveConnected = (units: Unit[], most: number) => {
  const connected = units.filter((u) => hasCamera(u) && u.connected);
  return { shown: connected.slice(0, most), hidden: Math.max(0, connected.length - most) };
};

export function videoPath(
  part: 'library' | 'requests',
  open?: string,
  context?: { unit?: string; day?: string },
) {
  const q = new URLSearchParams();
  if (open) q.set('open', open);
  if (context?.unit) q.set('unit', context.unit);
  if (context?.day) q.set('day', context.day);
  const query = q.toString();
  const base = part === 'requests' ? '/log/video-requests' : '/video/library';
  return `${base}${query ? `?${query}` : ''}`;
}

export function videoTabParams(
  params: URLSearchParams,
  part: 'library' | 'requests',
  open?: string,
  day?: string,
) {
  const next = new URLSearchParams(params);
  next.set('tab', 'video');
  next.set('video', part);
  if (open) next.set('open', open);
  else next.delete('open');
  if (day) next.set('day', day);
  next.delete('view');
  return next;
}
