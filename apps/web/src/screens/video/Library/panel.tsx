// One story beside the list, read like an event: what it is in two lines, the footage on one clock
// with the map and the sensors, then its comments, what became of it and the unit's messages.
// Wherever footage is opened (the library, a unit's video on the map) it opens as this panel.

import { useState } from 'react';
import { can } from '@/access';
import type { Me, Media, Unit } from '@/api';
import type { Frame } from '@/components/domain/chrome';
import { Footage, type FootageSource, useEventClock, useMessages } from '@/components/domain/event';
import { useStoryActions } from '@/components/domain/media/actions';
import { EventChip, StoryChips, StoryWhen } from '@/components/domain/media/chips';
import { PaneTitle } from '@/components/domain/PaneTitle';
import { filesOf, spanOf, storyIcon } from '@/components/domain/story-media';
import { useLooks, WhoLooked } from '@/components/domain/WhoLooked';
import { ArrowDownToLine, Share } from '@/components/icons';
import { Button, buttonStyles } from '@/components/ui/button';
import { type MenuItem, MoreMenu } from '@/components/ui/menu';
import { Problem } from '@/components/ui/notice';
import { Panel } from '@/components/ui/panel';
import { LineTabs } from '@/components/ui/tabs';
import { m } from '@/paraglide/messages.js';
import { StoryThread } from './comments';
import { StoryName } from './name';
import { StoryTimeline } from './timeline';

type Tab = 'comments' | 'activity' | 'looked';

export function StoryPanel({
  item,
  unit,
  me,
  onClose,
  onChanged,
  narrow = false,
  className,
}: {
  item: Media;
  unit: Unit | null;
  me: Me;
  onClose: () => void;
  /** The story changed on the server: named, locked, shared, made an event of, or deleted. */
  onChanged: () => void;
  /** Beside the map, where only the ⋯ and close fit beside the name. */
  narrow?: boolean;
  className?: string;
}) {
  const [tab, setTab] = useState<Tab>('comments');
  // Held with the story it came from, so the next story shows none until its own video loads.
  const [frame, setFrame] = useState<{ of: string; frame: Frame | null } | null>(null);
  const all = filesOf(item);
  const files = all.filter((f) => f.status !== 'gone');
  const span = spanOf(item);
  const Icon = storyIcon(item);

  const source: FootageSource = { vehicleId: item.vehicleId, media: all, window: span, mark: null };
  const rows = useMessages(source);
  const clock = useEventClock();
  const looks = [item.id, ...all.map((f) => f.id), ...(item.eventId ? [item.eventId] : [])];
  const looked = useLooks(me, looks);

  const mayDownload = can(me, 'media.download') && files.length > 0;
  const package_ = `/v1/media/${item.id}/package`;
  const actions = useStoryActions({ item, unit, me, onChanged, onDeleted: onClose });
  const more = [actions.event, actions.lock, actions.drop].filter((x): x is MenuItem => x !== null);

  return (
    <Panel
      title={
        <PaneTitle
          icon={Icon}
          name={<StoryName item={item} may={can(me, 'card.write')} onChanged={onChanged} />}
          unit={{
            name: item.vehicleId ? (item.vehicleName ?? item.ident) : item.ident,
            to: item.vehicleId ? `/?unit=${item.vehicleId}` : null,
            id: item.vehicleId,
          }}
        />
      }
      onClose={onClose}
      foldable={false}
      className={className}
      actions={
        narrow ? undefined : (
          <>
            {actions.share ? (
              <Button
                variant="ghost"
                size="icon"
                onClick={actions.share.onSelect}
                aria-label={m.common_button_share()}
                title={m.common_button_share()}
              >
                <Share className="size-4" />
              </Button>
            ) : null}
            {mayDownload ? (
              <a
                href={package_}
                download
                aria-label={m.common_button_download()}
                title={m.common_button_download()}
                className={buttonStyles('ghost', 'icon')}
              >
                <ArrowDownToLine className="size-4" />
              </a>
            ) : null}
          </>
        )
      }
      menu={
        narrow ? (
          (full: MenuItem) => (
            <MoreMenu
              items={[
                ...(actions.share ? [actions.share] : []),
                ...(mayDownload
                  ? [
                      {
                        label: m.common_button_download(),
                        icon: <ArrowDownToLine />,
                        onSelect: () => {
                          window.location.href = package_;
                        },
                      },
                    ]
                  : []),
                full,
                ...more,
              ]}
            />
          )
        ) : (
          <MoreMenu items={more} />
        )
      }
    >
      <div className="space-y-4 p-3">
        <Problem error={actions.error} />
        <div className="flex flex-wrap items-center gap-1">
          <EventChip item={item} />
          <StoryWhen item={item} />
          <StoryChips item={item} unit={unit} frame={frame?.of === item.id ? frame.frame : null} />
        </div>

        {files.length > 0 ? (
          <Footage
            key={item.id}
            source={source}
            unit={unit}
            me={me}
            rows={rows}
            clock={clock}
            onFrame={(f) => setFrame({ of: item.id, frame: f })}
          />
        ) : (
          <p className="text-label text-muted-foreground">{m.video_text_files_gone()}</p>
        )}

        <div>
          <LineTabs<Tab>
            value={tab}
            onChange={setTab}
            tabs={[
              { key: 'comments', label: m.common_term_comments() },
              { key: 'activity', label: m.common_term_activity() },
              ...(looked
                ? [{ key: 'looked' as const, label: m.parts_tab_looked(), count: looked.total }]
                : []),
            ]}
          />
          <div className="pt-4">
            {tab === 'comments' ? (
              <StoryThread key={item.id} id={item.id} me={me} />
            ) : tab === 'looked' ? (
              <WhoLooked page={looked} targets={looks} />
            ) : (
              <StoryTimeline item={item} unit={unit} />
            )}
          </div>
        </div>
      </div>

      {actions.dialogs}
    </Panel>
  );
}
