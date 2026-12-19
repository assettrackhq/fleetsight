// Log → Alerts: every time an alert fired, newest first, one alert's when it is picked. Each
// action shows how it came out, its error in the hover; a task links to its card, a clip to its
// card or the pull list, a still to the library.

import type {
  ALERT_ACTION_STATUS,
  AlertFiring,
  AlertFirings,
  Alerts,
  FIRING_STATUS,
} from '@fleetsight/contract';
import { useLoad } from '@/api';
import { FindBar } from '@/components/domain/FindBar';
import { ArrowUpRight, History } from '@/components/icons';
import { Link } from '@/components/nav';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { PAGE_SIZE, Pager } from '@/components/ui/pager';
import { type Column, DataTable } from '@/components/ui/table';
import type { Tone } from '@/components/ui/tone';
import { dayAt } from '@/format';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { ACTION_NAME } from '@/screens/settings/Alerts/model';

type ActionStatus = (typeof ALERT_ACTION_STATUS)[number];
const ACTION_TONE: Record<ActionStatus, Tone> = {
  waiting: 'info',
  done: 'success',
  failed: 'danger',
  skipped: 'neutral',
  cancelled: 'neutral',
};
const ACTION_STATUS_NAME: Record<ActionStatus, () => string> = {
  waiting: m.settings_badge_action_waiting,
  done: m.settings_badge_action_done,
  failed: m.settings_badge_action_failed,
  skipped: m.settings_badge_action_skipped,
  cancelled: m.settings_badge_action_cancelled,
};
export const FIRING_NAME: Record<(typeof FIRING_STATUS)[number], () => string> = {
  fired: m.settings_badge_firing_fired,
  late: m.settings_badge_firing_late,
  cooled: m.settings_badge_firing_cooled,
  capped: m.settings_badge_firing_capped,
};

/** The zone a zone trigger fired for, or empty for any other trigger. */
export const zoneOf = (f: { trigger: Record<string, unknown> }) =>
  typeof f.trigger.zone === 'string' ? f.trigger.zone : '';

/** Shown only when a listed firing carries a zone. */
export const zoneColumn = <
  T extends { id: string; trigger: Record<string, unknown> },
>(): Column<T> => ({
  key: 'zone',
  header: m.settings_table_zone(),
  hide: 'sm',
  cell: (f) => <span className="text-muted-foreground">{zoneOf(f)}</span>,
});

/** The card a task action put on the board, once the job has made it. */
export const cardOf = (f: AlertFiring): string | null => {
  for (const a of f.actions) {
    const id = a.kind === 'task' ? a.result?.eventId : undefined;
    if (typeof id === 'string') return id;
  }
  return null;
};

/** Where a clip or a still an action pulled is seen: its card, the pull list, the library item. */
export function linkOf(a: AlertFiring['actions'][number]): string | null {
  const r = a.result ?? {};
  if (a.kind === 'video') {
    if (typeof r.eventId === 'string') return `/events/${r.eventId}`;
    return typeof r.requestId === 'string' ? '/log/video-requests' : null;
  }
  const media = a.kind === 'image' && Array.isArray(r.mediaIds) ? r.mediaIds[0] : undefined;
  return typeof media === 'string' ? `/video/library?open=${encodeURIComponent(media)}` : null;
}

function Result({ firing }: { firing: AlertFiring }) {
  if (firing.status !== 'fired')
    return <Badge tone="warning">{FIRING_NAME[firing.status]()}</Badge>;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {firing.actions.map((a) => {
        const to = linkOf(a);
        const badge = (
          <Badge key={a.index} tone={ACTION_TONE[a.status]}>
            <span title={[ACTION_STATUS_NAME[a.status](), a.error].filter(Boolean).join(': ')}>
              {ACTION_NAME[a.kind]()}
              {/* The hover alone reaches neither a screen reader nor a keyboard. */}
              <span className="sr-only">
                : {[ACTION_STATUS_NAME[a.status](), a.error].filter(Boolean).join(': ')}
              </span>
            </span>
          </Badge>
        );
        return to ? (
          <Link key={a.index} to={to} className="inline-flex hover:opacity-80">
            {badge}
          </Link>
        ) : (
          badge
        );
      })}
    </span>
  );
}

export function AlertFiringsPage() {
  const { params, set } = useUrlFilters();
  const alertId = params.get('alert');
  const page = Math.max(1, Number(params.get('page')) || 1);
  const { data: list } = useLoad<Alerts>('/alerts');
  const query = `page=${page}&pageSize=${PAGE_SIZE}`;
  const { data, error } = useLoad<AlertFirings>(
    alertId ? `/alerts/${encodeURIComponent(alertId)}/firings?${query}` : `/firings?${query}`,
  );
  const alerts = list?.alerts ?? [];
  const firings = data?.firings ?? [];
  const picked = alerts.find((a) => a.id === alertId);

  const columns: Column<AlertFiring>[] = [
    {
      key: 'at',
      header: m.common_term_time(),
      cell: (f) => <span className="tabular-nums">{dayAt(f.at)}</span>,
    },
    ...(alertId
      ? []
      : [
          {
            key: 'alert',
            header: m.settings_table_alert(),
            cell: (f: AlertFiring) => <span className="font-medium">{f.alertName}</span>,
          },
        ]),
    { key: 'unit', header: m.common_term_unit(), cell: (f) => f.unitName },
    {
      key: 'edge',
      header: m.settings_table_edge(),
      hide: 'sm',
      cell: (f) => (
        <span className="text-muted-foreground">
          {f.edge === 'start' ? m.common_term_start() : m.common_term_end()}
        </span>
      ),
    },
    ...(firings.some((f) => zoneOf(f) !== '') ? [zoneColumn<AlertFiring>()] : []),
    { key: 'result', header: m.settings_table_result(), cell: (f) => <Result firing={f} /> },
    {
      key: 'card',
      header: m.settings_table_card(),
      align: 'right',
      cell: (f) => {
        const id = cardOf(f);
        return id ? (
          <Link
            to={`/events/${id}`}
            aria-label={m.settings_table_card()}
            className="inline-flex text-muted-foreground hover:text-foreground"
          >
            <ArrowUpRight className="size-4" />
          </Link>
        ) : null;
      },
    },
  ];

  return (
    <div className="grid gap-3">
      <Problem error={error} />
      <FindBar
        placeholder={m.settings_field_search_alerts()}
        chips={
          alertId
            ? [{ key: 'alert', label: picked?.name ?? alertId, onRemove: () => set('alert', null) }]
            : []
        }
        picks={alerts.map((a) => ({
          group: m.shell_nav_alerts(),
          label: a.name,
          pick: () => set('alert', a.id),
        }))}
      />
      <Card className="overflow-hidden p-0">
        <DataTable
          dense
          rows={data?.firings}
          loading={!data && !error}
          columns={columns}
          empty={<EmptyState icon={<History />} title={m.settings_empty_no_firings()} />}
        />
      </Card>
      <Pager
        page={page}
        pages={data ? Math.ceil(data.total / data.pageSize) : 1}
        onPage={(p) => set('page', p === 1 ? null : String(p))}
      />
    </div>
  );
}
