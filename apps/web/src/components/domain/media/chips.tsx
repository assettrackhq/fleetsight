// What a story holds and when, as small icon chips; the words are in the tooltips.

import type { Media, Unit } from '@/api';
import { CameraChip, WhenChips } from '@/components/domain/chips';
import type { Frame } from '@/components/domain/chrome';
import { filesOf, spanOf, total } from '@/components/domain/story-media';
import {
  ClipStack,
  HardDrive,
  Link2,
  Lock,
  MonitorPlay,
  Timer,
  UserRound,
} from '@/components/icons';
import { Link } from '@/components/nav';
import { InfoChip as Chip, PRESSABLE_CHIP } from '@/components/ui/chip';
import { channelName } from '@/domain/channels';
import { iso } from '@/domain/time';
import { seconds, size } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

/**
 * The day, the clock range and the length; in the pane also who made it. A card says the
 * minute, short enough to sit on one line; the pane says the second.
 */
export function StoryWhen({ item, compact = false }: { item: Media; compact?: boolean }) {
  const span = spanOf(item);
  return (
    <>
      <WhenChips from={iso(span.from)} to={iso(span.to)} compact={compact} />
      {item.kind === 'photo' ? null : (
        <Chip title={m.video_tip_length()}>
          <Timer /> {seconds(span.to - span.from)}
        </Chip>
      )}
      {!compact && item.story.by ? (
        <Chip
          title={
            item.story.kind === 'pull' ? m.video_tip_asked_history() : m.video_tip_recorded_live()
          }
        >
          <UserRound /> {item.story.by}
        </Chip>
      ) : null}
    </>
  );
}

/**
 * The cameras as one chip, the size unless asked not to, the picture once the player knows it, a
 * lock when held, a link when shared.
 */
export function StoryChips({
  item,
  unit,
  withSize = true,
  frame = null,
}: {
  item: Media;
  unit: Unit | null;
  withSize?: boolean;
  frame?: Frame | null;
}) {
  const files = filesOf(item);
  const channels = [...new Set(files.map((f) => f.channel))].sort((a, b) => (a ?? 0) - (b ?? 0));
  const names = channels.map((ch) => (ch ? channelName(unit, ch) : m.common_term_camera()));
  const shared = files.some((f) => f.shared);
  return (
    <>
      <CameraChip
        names={names}
        title={withSize ? undefined : `${names.join(', ')} · ${size(total(item))}`}
      />
      {withSize ? (
        <Chip title={m.video_tip_size()}>
          <HardDrive /> {size(total(item))}
        </Chip>
      ) : null}
      {frame ? (
        <Chip title={`${frame.width}×${frame.height}`}>
          <MonitorPlay /> {frame.height}p
        </Chip>
      ) : null}
      {item.heldUntil ? (
        <Chip
          title={m.video_tip_locked_by({ name: item.heldByName ?? m.video_text_someone() })}
          tone="bg-warning/15 text-warning"
        >
          <Lock />
        </Chip>
      ) : null}
      {shared ? (
        <Chip title={m.video_tip_shared()} tone="bg-accent/15 text-accent">
          <Link2 />
        </Chip>
      ) : null}
    </>
  );
}

/** A link to the event the story is; nothing when it is none. */
export function EventChip({ item }: { item: Media }) {
  if (!item.eventId) return null;
  return (
    <Link
      to={`/events/${item.eventId}`}
      title={m.video_tip_open_event()}
      className={cn(PRESSABLE_CHIP, 'text-accent')}
    >
      <ClipStack /> {m.common_term_event()}
    </Link>
  );
}
