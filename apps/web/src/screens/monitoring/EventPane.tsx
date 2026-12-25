// One event beside the map or the events board, read and handled without leaving it.

import { useSearchParams } from 'react-router-dom';
import { can } from '@/access';
import { type EventDetails, type Me, type TripRef, useLoad } from '@/api';
import {
  EVENT_REFRESH_MS,
  EventBody,
  EventTitle,
  hasFootage,
  SectionsMenu,
  useEventSections,
} from '@/components/domain/event';
import { ArrowDownToLine } from '@/components/icons';
import { buttonStyles } from '@/components/ui/button';
import { FailedState, Skeletons } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { Panel } from '@/components/ui/panel';
import { mergeShown } from '@/lib/persist';
import { m } from '@/paraglide/messages.js';

export function EventPane({
  id,
  me,
  onClose,
  onTrip,
  narrow = false,
  camera = true,
  className,
}: {
  id: string;
  me: Me;
  onClose: () => void;
  onTrip?: (trip: TripRef) => void;
  /**
   * Beside the map, where only the ⋯ and close fit beside the name, and the map shows where it
   * happened; at full screen it covers that map, so the card shows its own.
   */
  narrow?: boolean;
  /** False for a unit without a camera: no video part, unless footage was kept with the event. */
  camera?: boolean;
  className?: string;
}) {
  const { data, error, reload } = useLoad<EventDetails>(`/events/${id}`, EVENT_REFRESH_MS);
  const download = data && can(me, 'media.download') ? `/v1/events/${data.event.id}/package` : null;
  const [stored, setStored] = useEventSections();
  const filmed = camera || (data !== null && hasFootage(data.media));
  const sections = filmed ? stored : stored.filter((s) => s.key !== 'video');
  const full = useSearchParams()[0].get('full') === 'card';
  return (
    <Panel
      title={data ? <EventTitle data={data} /> : m.common_term_event()}
      // The trip card has the same name: the two take turns in one slot, and full screen stays.
      pane="card"
      // The head reads like the library's story: the download beside the name, in the ⋯ on the map.
      actions={
        download && !narrow ? (
          <a
            href={download}
            download
            aria-label={m.common_button_download()}
            title={m.common_button_download()}
            className={buttonStyles('ghost', 'icon')}
          >
            <ArrowDownToLine className="size-4" />
          </a>
        ) : undefined
      }
      menu={
        <SectionsMenu
          sections={sections}
          onChange={(next) => setStored(mergeShown(stored, next))}
          items={
            download && narrow
              ? [
                  {
                    label: m.common_button_download(),
                    icon: <ArrowDownToLine />,
                    onSelect: () => {
                      window.location.href = download;
                    },
                  },
                ]
              : []
          }
        />
      }
      onClose={onClose}
      foldable={false}
      className={className}
    >
      {data ? (
        <>
          <Problem error={error} />
          <div className="p-3">
            <EventBody
              data={data}
              me={me}
              reload={reload}
              onTrip={onTrip}
              mapBeside={narrow && !full}
              sections={sections}
            />
          </div>
        </>
      ) : error ? (
        <FailedState title={m.common_error_unreachable()} error={error} onRetry={reload} />
      ) : (
        <div className="space-y-2 p-3">
          <Skeletons n={5} className="h-row w-full" />
        </div>
      )}
    </Panel>
  );
}
