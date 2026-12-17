import type { Media, MediaRow } from '@/api';
import { ClipStack, type Icon, Radio, RotateCcwClock } from '@/components/icons';
import type { Tone } from '@/components/ui/tone';
import { eventName, SOURCE_META } from '@/domain/meta';
import { m } from '@/paraglide/messages.js';

/** A live recording of several cameras, shown and played as one item. */
export const many = (item: Media) => (item.parts?.length ?? 0) > 1;
export const total = (item: Media) =>
  many(item) ? (item.parts ?? []).reduce((sum, p) => sum + p.sizeBytes, 0) : item.sizeBytes;
/** From the first camera's start to the last one's end. */
export function length(item: Media) {
  if (!many(item)) return item.durationMs;
  const parts = item.parts ?? [];
  const from = Math.min(...parts.map((p) => Date.parse(p.startedAt)));
  return Math.max(...parts.map((p) => Date.parse(p.startedAt) + p.durationMs)) - from;
}

/** The mark beside its name: Live, History, or an event. */
export function storyIcon(item: Media): Icon | null {
  if (item.story.kind === 'recording' || item.eventType === 'live_recording') return Radio;
  if (item.story.kind === 'pull') return RotateCcwClock;
  if (item.eventType) return ClipStack;
  // A lone file is named by its source, so it takes that source's mark.
  return item.source === 'live' ? Radio : item.source === 'sd' ? RotateCcwClock : null;
}

/** What a story is called: the event's type when it is one, else where its files came from. */
export function storyTitle(item: Media): string {
  if (item.title) return item.title;
  // Live and History pair up as the two ways footage reaches the server; History is also the
  // page a pull is asked for on.
  if (item.story.kind === 'recording' || item.eventType === 'live_recording')
    return m.common_badge_live();
  if (item.eventType) return eventName(item.eventType);
  if (item.story.kind === 'pull') return m.common_term_history();
  return SOURCE_META[item.source]?.label ?? m.video_term_file();
}

/** Its files, the story's own or the item alone. */
export const filesOf = (item: Media): MediaRow[] => (item.parts?.length ? item.parts : [item]);

/** The first file of the story under a hold; a removed lead cannot be held, so it may not be it. */
export const heldOf = (item: Media): MediaRow | null =>
  filesOf(item).find((f) => f.heldUntil) ?? null;

/** From the first frame of any camera to the last. */
export function spanOf(item: Media) {
  const files = filesOf(item);
  const from = Math.min(...files.map((p) => Date.parse(p.startedAt)));
  return { from, to: Math.max(...files.map((p) => Date.parse(p.startedAt) + p.durationMs)) };
}

/**
 * Where a story stands, read off every file it holds: the first file alone would call a
 * recording ready while another camera's file is still arriving.
 */
export function storyStatus(item: Media): Media['status'] {
  const files = filesOf(item);
  if (files.every((f) => f.status === 'gone')) return 'gone';
  return files.some((f) => f.status === 'pending') ? 'pending' : 'ready';
}

export const STORY_STATE: Record<Media['status'], { tone: Tone; label: string }> = {
  pending: { tone: 'warning', label: m.video_badge_uploading() },
  ready: { tone: 'success', label: m.common_badge_ready() },
  gone: { tone: 'neutral', label: m.video_badge_removed() },
};
