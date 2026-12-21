import type { ReactNode } from 'react';
import { LoadMore, type Me, type Media, type Units, useInfinite, useLoad } from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { CARD_GRID, IssueSkeletons } from '@/components/domain/IssueCard';
import { MediaCard } from '@/components/domain/media/card';
import { storyStatus } from '@/components/domain/story-media';
import { Reel } from '@/components/icons';
import { SplitView } from '@/components/layout/SplitView';
import { Link } from '@/components/nav';
import { Button, buttonStyles } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, Skeleton } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { ScrollArea } from '@/components/ui/scroll';
import { DataTable } from '@/components/ui/table';
import { month } from '@/format';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { StoryPanel } from './panel';
import { mediaColumns } from './row';

/** The library's list or gallery with the story open beside it; the page or a unit names the filters. */
export function LibraryBody({
  me,
  unit,
  source,
  view,
  fill = false,
  onClear,
}: {
  me: Me;
  unit: string | null;
  source: string | null;
  view: 'gallery' | 'list';
  /** Takes the rest of the sheet: only the list scrolls, the story stays beside it. */
  fill?: boolean;
  /** Clears the filters; without it an empty library is just empty. */
  onClear?: () => void;
}) {
  const { params, setMany } = useUrlFilters();

  const { data: units } = useLoad<Units>('/vehicles');
  const openId = params.get('open');
  const { items, total, error, more, reload } = useInfinite<Media>(
    `/media?${libraryQuery(unit, source)}`,
    'media',
    POLL_MS.slow,
  );
  const unitOf = (item: Media) => units?.vehicles.find((u) => u.id === item.vehicleId) ?? null;
  // The story beside the list is in the address, so a reload or a shared link keeps it open.
  // A link to a clip outside the loaded page is read on its own instead of opening an empty panel.
  const listed = items?.find((item) => item.id === openId) ?? null;
  const {
    data: fetched,
    error: openError,
    reload: reloadOpen,
  } = useLoad<Media>(openId && !listed ? `/media/${openId}` : null);
  const open = listed ?? fetched ?? null;
  const show = (item: Media | null) => setMany({ open: item?.id ?? '' });
  const columns = mediaColumns({
    unitOf,
    me,
    onChanged: reload,
  });

  return (
    <>
      <Problem error={error ?? openError} />

      <div className={fill ? 'min-h-0 flex-1' : undefined}>
        <SplitView
          fill={fill}
          // The library's own page lays the story over its sheet; a unit's video keeps it beside.
          overlay={!fill}
          // Laid over or beside, the width is a share of a different box, so each keeps its own.
          storageKey={fill ? 'fs.split.library' : 'fs.split.library.page'}
          aside={
            open ? (
              <StoryPanel
                item={open}
                unit={unitOf(open)}
                me={me}
                onClose={() => show(null)}
                onChanged={() => {
                  reload();
                  if (!listed) reloadOpen();
                }}
              />
            ) : null
          }
        >
          <ListBox fill={fill}>
            {items ? (
              <>
                <Stories
                  items={items}
                  view={view}
                  columns={columns}
                  open={open}
                  onShow={show}
                  onClear={onClear}
                  card={(item) => (
                    <MediaCard
                      key={item.id}
                      item={item}
                      onOpen={() => show(item)}
                      me={me}
                      onChanged={reload}
                      unit={unitOf(item)}
                      selected={open?.id === item.id}
                    />
                  )}
                />
                <LoadMore key={items.length} onMore={more} done={items.length >= total} />
              </>
            ) : (
              <Unloaded failed={Boolean(error)} view={view} columns={columns} onRetry={reload} />
            )}
          </ListBox>
        </SplitView>
      </div>
    </>
  );
}

function libraryQuery(unit: string | null, source: string | null) {
  const query = new URLSearchParams();
  if (unit) query.set('unit', unit);
  if (source) query.set('source', source);
  query.set('pageSize', '24');
  return query;
}

type Columns = ReturnType<typeof mediaColumns>;

/** Nothing has arrived: the failure with a retry, or the skeleton of the chosen view. */
function Unloaded({
  failed,
  view,
  columns,
  onRetry,
}: {
  failed: boolean;
  view: 'gallery' | 'list';
  columns: Columns;
  onRetry: () => void;
}) {
  if (failed)
    return (
      <EmptyState
        framed
        icon={<Reel />}
        title={m.video_empty_not_loaded()}
        text={m.video_text_not_loaded()}
        action={
          <Button variant="outline" size="sm" onClick={onRetry}>
            {m.common_button_try_again()}
          </Button>
        }
      />
    );
  if (view === 'list')
    return (
      <Card className="overflow-hidden p-0">
        <DataTable
          loading
          rows={undefined}
          columns={columns}
          groupOf={(item) => month(item.startedAt)}
        />
      </Card>
    );
  return (
    <section className="space-y-2">
      <Skeleton className="h-4 w-28" />
      <div className={CARD_GRID}>
        <IssueSkeletons n={8} frames />
      </div>
    </section>
  );
}

function Stories({
  items,
  view,
  columns,
  open,
  onShow,
  onClear,
  card,
}: {
  items: Media[];
  view: 'gallery' | 'list';
  columns: Columns;
  open: Media | null;
  onShow: (item: Media) => void;
  onClear?: () => void;
  card: (item: Media) => ReactNode;
}) {
  if (items.length === 0)
    return (
      <EmptyState
        framed
        icon={<Reel />}
        title={onClear ? m.common_empty_nothing_matches() : m.video_empty_library()}
        text={onClear ? m.common_text_nothing_matches() : m.video_text_library_empty()}
        action={
          onClear ? (
            <Button variant="outline" size="sm" onClick={onClear}>
              {m.common_button_clear_filters()}
            </Button>
          ) : (
            <Link to="/log/video-requests" className={buttonStyles('outline', 'sm')}>
              {m.video_button_pull_footage()}
            </Link>
          )
        }
      />
    );
  if (view === 'list')
    return (
      <Card className="overflow-hidden p-0">
        <DataTable
          rows={items}
          columns={columns}
          active={open?.id}
          groupOf={(item) => month(item.startedAt)}
          rowClassName={(item) =>
            storyStatus(item) === 'gone' ? 'text-muted-foreground' : undefined
          }
          onRowClick={(item) => (storyStatus(item) === 'gone' ? undefined : onShow(item))}
        />
      </Card>
    );
  return (
    <div className="space-y-2">
      {byMonth(items).map(([title, group]) => (
        <section key={title} className="space-y-2">
          <h2 className="text-body font-semibold text-muted-foreground">{title}</h2>
          <div className={CARD_GRID}>{group.map(card)}</div>
        </section>
      ))}
    </div>
  );
}

function ListBox({ fill, children }: { fill: boolean; children: ReactNode }) {
  const list = <div className="space-y-3">{children}</div>;
  return fill ? <ScrollArea className="h-full">{list}</ScrollArea> : list;
}

/** Stories in order, split where the month changes. */
function byMonth(items: Media[]): [string, Media[]][] {
  const out: [string, Media[]][] = [];
  for (const item of items) {
    const title = month(item.startedAt);
    const last = out.at(-1);
    if (last && last[0] === title) last[1].push(item);
    else out.push([title, [item]]);
  }
  return out;
}
