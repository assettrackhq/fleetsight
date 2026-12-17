import type { Me, Media, Unit } from '@/api';
import { IssueCard } from '@/components/domain/IssueCard';
import {
  filesOf,
  length,
  STORY_STATE,
  storyStatus,
  storyTitle,
} from '@/components/domain/story-media';
import { seconds } from '@/format';
import { StoryActions } from './actions';
import { EventChip, StoryChips } from './chips';

/** A story as the board shows an event, with its cameras' first frames on top. */
export function MediaCard({
  item,
  onOpen,
  onChanged,
  me,
  unit,
  selected = false,
}: {
  item: Media;
  unit: Unit | null;
  onOpen: () => void;
  onChanged: () => void;
  me: Me;
  selected?: boolean;
}) {
  const status = storyStatus(item);
  const gone = status === 'gone';
  const pending = status === 'pending';
  // One frame per camera, the first file of each, four at the most.
  const seen = new Set<string | number>();
  const frames = filesOf(item)
    .filter((f) => {
      const key = f.channel ?? f.id;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 4);
  return (
    <IssueCard
      frames={gone ? [] : frames}
      overlay={
        <>
          {pending ? (
            <span className="absolute inset-0 flex items-center justify-center bg-black/50">
              <span className="rounded-md bg-black/70 px-2 py-0.5 text-caption font-medium text-white">
                {STORY_STATE.pending.label}
              </span>
            </span>
          ) : null}
          {item.kind !== 'photo' ? (
            // White text with a dark stroke drawn behind it: readable on a bright or a dark frame,
            // with no box, fade or blur over the picture.
            <span className="tabular-nums absolute right-2 bottom-1.5 text-caption leading-4 font-medium text-white [-webkit-text-stroke:2.5px_rgb(0_0_0/0.7)] [paint-order:stroke_fill]">
              {seconds(length(item))}
            </span>
          ) : null}
        </>
      }
      unit={{ name: item.vehicleName ?? item.ident, id: unit?.id }}
      at={item.startedAt}
      title={storyTitle(item)}
      onOpen={gone ? undefined : onOpen}
      footer={
        <>
          <StoryChips item={item} unit={unit} withSize={false} />
          <EventChip item={item} />
        </>
      }
      end={<StoryActions item={item} unit={unit} me={me} onChanged={onChanged} />}
      selected={selected}
      dimmed={gone}
    />
  );
}
