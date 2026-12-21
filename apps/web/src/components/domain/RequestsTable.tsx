import { can } from '@/access';
import {
  api,
  LoadMore,
  type Me,
  type Media,
  type SdRequest,
  useInfinite,
  useLoad,
  useSend,
} from '@/api';
import { POLL_MS } from '@/api/rhythm';
import {
  byColumn,
  detailsColumn,
  stateColumn,
  timeColumn,
  typeColumn,
  unitColumn,
} from '@/components/domain/columns';
import { MetaBadge } from '@/components/domain/MetaBadge';
import { RotateCcw, SdCard, X } from '@/components/icons';
import { useGo } from '@/components/nav';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { type Column, DataTable } from '@/components/ui/table';
import { REQUEST_META } from '@/domain/meta';
import { clock, day, dayAt, month, seconds, size } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { STORY_STATE, storyStatus } from './story-media';

/** How many of the latest live recordings, event uploads and photos are listed. */
const OTHER_REQUESTS = 50;

const KIND: Record<string, string> = {
  recording: m.labels_term_live_recording(),
  event: m.video_term_event_upload(),
  file: m.video_term_upload(),
};

type Line = {
  id: string;
  at: string;
  unitId: string | null;
  unit: string;
  request: SdRequest | null;
  item: Media | null;
};

/** A pull's window, cameras and quality, as its details line names them. */
const pull = (r: SdRequest) => ({
  from: clock(r.from),
  to: clock(r.to),
  channels: r.channels.join(', '),
  quality: r.quality === 'hd' ? m.common_term_hd() : m.common_term_sd(),
});

/** The footage a row opens: its own file, or the first one a finished pull brought. */
const fileOf = (l: Line) => l.item?.id ?? l.request?.mediaIds[0];

/** Pulls offered the cancel action. */
export const cancellable = (status: SdRequest['status']) =>
  status === 'running' || status === 'queued' || status === 'waiting';

/** Whether both halves of the list have answered, with rows or with an error. */
export const tableReady = (
  queue: SdRequest[] | null,
  queueError: string | null,
  library: { media: Media[] } | null,
  libraryError: string | null,
) => (queue !== null || queueError !== null) && (library !== null || libraryError !== null);

/** Every request, or one unit's, newest first; a row opens the footage or the story it made. */
export function RequestsTable({
  me,
  unit,
  fill = false,
}: {
  me: Me;
  unit: string | null;
  /** Takes the rest of the sheet and scrolls inside, under its own header. */
  fill?: boolean;
}) {
  const navigate = useGo();
  const { send, busy, error: failed } = useSend();
  const {
    items: queue,
    total,
    error: queueError,
    more,
    reload,
  } = useInfinite<SdRequest>(
    `/sd/requests${unit ? `?units=${unit}` : ''}`,
    'requests',
    POLL_MS.live,
  );
  // Pulls are in the queue with their progress; the library adds what came any other way.
  const { data: library, error: libraryError } = useLoad<{ media: Media[] }>(
    `/media?pageSize=${OTHER_REQUESTS}${unit ? `&unit=${unit}` : ''}`,
    POLL_MS.near,
  );
  const mayAsk = can(me, 'sd.request');

  const lines: Line[] = [
    ...(queue ?? []).map((r) => ({
      id: r.id,
      at: r.askedAt,
      unitId: r.vehicleId,
      unit: r.vehicleName,
      request: r,
      item: null,
    })),
    ...(library?.media ?? [])
      .filter((item) => item.story.kind !== 'pull')
      .map((item) => ({
        id: item.id,
        at: item.story.at ?? item.startedAt,
        unitId: item.vehicleId,
        unit: item.vehicleName ?? item.ident,
        request: null,
        item,
      })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  const act = async (path: string, del = false) => {
    await send(() => (del ? api.del(path) : api.post(path)));
    reload();
  };

  const columns: Column<Line>[] = [
    timeColumn((l) => l.at, dayAt),
    ...(unit
      ? []
      : [
          unitColumn(
            (l: Line) => l.unit,
            (l) => l.unitId,
          ),
        ]),
    typeColumn((l) =>
      l.request
        ? m.video_term_footage_from_card()
        : l.item?.kind === 'photo'
          ? m.common_term_photo()
          : (KIND[l.item?.story.kind ?? ''] ?? m.video_term_upload()),
    ),
    detailsColumn((l) => {
      const r = l.request;
      if (r)
        return (
          <span className={r.error ? 'text-danger' : 'text-muted-foreground'}>
            {r.error ??
              (r.status === 'done'
                ? m.video_text_pull_details_size({ ...pull(r), size: size(r.sizeBytes) })
                : m.video_text_pull_details(pull(r)))}
          </span>
        );
      const item = l.item;
      if (!item) return null;
      const cams =
        item.parts && item.parts.length > 1
          ? m.video_text_cameras({ count: item.parts.length })
          : null;
      const len = item.kind === 'clip' ? seconds(item.durationMs) : null;
      return (
        <span className="text-muted-foreground">{[cams, len].filter(Boolean).join(' · ')}</span>
      );
    }),
    stateColumn((l) => {
      const r = l.request;
      if (r)
        return (
          <span className="flex items-center gap-2 whitespace-nowrap">
            <MetaBadge map={REQUEST_META} value={r.status} />
            {r.status === 'running' && r.progress > 0 ? (
              <span className="tabular-nums text-caption text-muted-foreground">
                {Math.round(r.progress <= 1 ? r.progress * 100 : r.progress)}%
              </span>
            ) : null}
          </span>
        );
      const s = l.item ? STORY_STATE[storyStatus(l.item)] : null;
      return s ? <Badge tone={s.tone}>{s.label}</Badge> : null;
    }),
    byColumn((l) => l.request?.askedBy ?? l.item?.story.by),
    {
      key: 'act',
      header: '',
      align: 'right',
      cell: (l) => {
        const r = l.request;
        if (!r || !mayAsk) return null;
        const running = cancellable(r.status);
        return (
          // biome-ignore lint/a11y/noStaticElementInteractions: keeps a button's click from opening the row
          // biome-ignore lint/a11y/useKeyWithClickEvents: the buttons inside answer the keyboard themselves
          <span className="inline-flex" onClick={(e) => e.stopPropagation()}>
            {r.status === 'failed' ? (
              <Button
                variant="ghost"
                size="icon"
                disabled={busy}
                aria-label={m.common_button_try_again()}
                title={m.common_button_try_again()}
                onClick={() => void act(`/sd/requests/${r.id}/retry`)}
              >
                <RotateCcw className="size-4" />
              </Button>
            ) : null}
            {running ? (
              <Button
                variant="ghost"
                size="icon"
                disabled={busy}
                aria-label={m.common_button_cancel()}
                title={m.common_button_cancel()}
                onClick={() => void act(`/sd/requests/${r.id}`, true)}
              >
                <X className="size-4" />
              </Button>
            ) : null}
          </span>
        );
      },
    },
  ];

  const ready = tableReady(queue, queueError, library, libraryError);
  return (
    <>
      <Problem error={queueError ?? libraryError ?? failed} />
      <Card className={cn('overflow-hidden p-0', fill && 'flex min-h-0 flex-1 flex-col')}>
        <DataTable
          height={fill ? 'min-h-0 flex-1' : undefined}
          rows={ready ? lines : undefined}
          loading={!ready}
          columns={columns}
          groupOf={(l) => month(l.at)}
          onRowClick={(l) =>
            fileOf(l)
              ? navigate(
                  unit
                    ? `/units/${unit}?tab=video&video=library&open=${fileOf(l)}`
                    : `/video/library?open=${fileOf(l)}`,
                )
              : l.request
                ? navigate(
                    `/units/${l.request.vehicleId}?tab=video&video=requests&day=${day(new Date(l.request.from))}`,
                  )
                : undefined
          }
          empty={<EmptyState icon={<SdCard />} title={m.common_empty_no_requests()} />}
          after={
            <LoadMore key={queue?.length} onMore={more} done={(queue?.length ?? 0) >= total} />
          }
        />
      </Card>
    </>
  );
}
