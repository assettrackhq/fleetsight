// Renders any enum through its meta map, so a status never gets a second hand-written label.
import { Badge } from '@/components/ui/badge';
import type { Tone } from '@/components/ui/tone';
import { m } from '@/paraglide/messages.js';

export function MetaBadge<T extends string>({
  map,
  value,
}: {
  map: Record<T, { label: string; tone: Tone }>;
  value: T;
}) {
  // The server can send a value this console has no entry for: a column it has not migrated
  // yet, or one added since. Show it raw rather than taking the whole page down with it.
  // note: the raw value is deliberately ugly, so the drift is visible instead of papered over.
  const entry = Object.hasOwn(map, value) ? map[value] : undefined;
  if (!entry) return <Badge tone="neutral">{value || m.parts_badge_unknown()}</Badge>;
  return <Badge tone={entry.tone}>{entry.label}</Badge>;
}
