import type { Me, Media, Unit } from '@/api';
import { detailsColumn, timeColumn, unitColumn } from '@/components/domain/columns';
import { StoryActions } from '@/components/domain/media/actions';
import { EventChip, StoryChips } from '@/components/domain/media/chips';
import { length, storyIcon, storyTitle } from '@/components/domain/story-media';
import { ClipStack } from '@/components/icons';
import type { Column } from '@/components/ui/table';
import { dayAt, seconds } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

/** The library as the shared table's columns: Time, Unit, Name, Details, then its actions. */
export function mediaColumns({
  unitOf,
  me,
  onChanged,
}: {
  unitOf: (item: Media) => Unit | null;
  me: Me;
  onChanged: () => void;
}): Column<Media>[] {
  return [
    timeColumn((item) => item.startedAt, dayAt),
    unitColumn(
      (item) => item.vehicleName ?? item.ident,
      (item) => item.vehicleId,
    ),
    {
      key: 'name',
      header: m.common_term_name(),
      cell: (item) => {
        const Icon = storyIcon(item);
        return (
          <span className="flex min-w-0 items-center gap-2">
            {Icon ? (
              <Icon
                className={cn(
                  'size-3.5 shrink-0',
                  Icon === ClipStack ? 'text-accent' : 'text-muted-foreground',
                )}
              />
            ) : null}
            <span className="truncate">{storyTitle(item)}</span>
          </span>
        );
      },
    },
    detailsColumn((item) => (
      // biome-ignore lint/a11y/noStaticElementInteractions: keeps a chip's click from opening the row
      // biome-ignore lint/a11y/useKeyWithClickEvents: the chips inside answer the keyboard themselves
      <span className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
        {item.kind === 'photo' ? null : (
          <span className="tabular-nums mr-1 text-foreground">{seconds(length(item))}</span>
        )}
        <StoryChips item={item} unit={unitOf(item)} withSize={false} />
        <EventChip item={item} />
      </span>
    )),
    {
      key: 'actions',
      header: '',
      align: 'right',
      cell: (item) => (
        <StoryActions item={item} unit={unitOf(item)} me={me} onChanged={onChanged} />
      ),
    },
  ];
}
