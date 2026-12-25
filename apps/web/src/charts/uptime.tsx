// Every camera day by day, the silent ones first: a row per unit with a cell per day it recorded
// all of, part of, or none of, and what to do about the ones that went quiet.

import { type CSSProperties, useState } from 'react';
import type { ReportResult, Units } from '@/api';
import { useLoad } from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { Ban, Check, type Icon, TriangleExclamationPoint } from '@/components/icons';
import { Link } from '@/components/nav';
import { Badge } from '@/components/ui/badge';
import { buttonStyles } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { Segmented } from '@/components/ui/tabs';
import type { Tone } from '@/components/ui/tone';
import { todayYmd } from '@/domain/time';
import { ago, bucket } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { Nothing } from './parts';
import { pivoted } from './pivot';
import { type ChartStyle, hatchCss, useStyle } from './style';
import { type Camera, type Cell as CellOf, cameras, filmed, type Health } from './uptime-model';

const CELL = {
  ok: 'var(--success)',
  gap: 'var(--warning)',
  off: 'var(--danger)',
};
const CELL_SHAPE: Record<ChartStyle, string> = {
  plain: 'rounded-(--radius-inner)',
  hatch: 'rounded-none',
};

/**
 * A day's cell. `hatch` keeps the full cell for a full day and outlines the rest, so a greyscale
 * print still tells part from none.
 */
function cellPaint(style: ChartStyle, cell: CellOf): CSSProperties {
  const ink = CELL[cell.state];
  if (style === 'plain') return { background: ink };
  return cell.state === 'ok'
    ? { background: ink }
    : cell.state === 'gap'
      ? {
          background: hatchCss(ink),
          boxShadow: `inset 0 0 0 1px ${ink}`,
        }
      : { boxShadow: `inset 0 0 0 1px ${ink}` };
}
const ORDER: Health[] = ['silent', 'gaps', 'healthy'];
type Filter = 'all' | Health;

const META: Record<Health, { tone: Tone; icon: Icon; label: () => string }> = {
  silent: { tone: 'danger', icon: Ban, label: () => m.dashboards_badge_silent() },
  gaps: { tone: 'warning', icon: TriangleExclamationPoint, label: () => m.dashboards_badge_gaps() },
  healthy: { tone: 'success', icon: Check, label: () => m.dashboards_badge_healthy() },
};

const GRID =
  'grid grid-cols-[minmax(9rem,12.5rem)_4.5rem_8rem_minmax(8rem,1fr)_4.5rem_8rem_7rem] items-center gap-x-3 px-3';

export function Uptime({ result, field }: { result: ReportResult; field?: string }) {
  const { data: fleet, error: fleetError } = useLoad<Units>('/vehicles', POLL_MS.slow, 'units');
  const units = fleet?.vehicles ?? [];
  const pivot = pivoted(filmed(result, units), field);
  const [filter, setFilter] = useState<Filter>('all');
  if (!pivot || pivot.labels.length === 0)
    return <Nothing note={m.dashboards_empty_no_camera_days()} />;
  const rows = cameras(pivot);
  const byName = new Map(units.map((one) => [one.name, one]));
  const count = (one: Health) => rows.filter((row) => row.health === one).length;
  const shown = ORDER.filter((one) => filter === 'all' || filter === one);
  const lastDay = pivot.bands.at(-1);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <Segmented<Filter>
        className="self-start"
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'all', label: m.common_select_all(), count: rows.length },
          { value: 'silent', label: m.dashboards_tab_silent(), count: count('silent') },
          { value: 'gaps', label: m.dashboards_tab_gaps(), count: count('gaps') },
          { value: 'healthy', label: m.dashboards_tab_healthy(), count: count('healthy') },
        ]}
      />
      <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-border">
        <div className="min-w-[52rem] text-label">
          <div
            className={cn(
              GRID,
              'sticky top-0 z-10 h-row border-b border-border bg-card text-caption text-muted-foreground',
            )}
          >
            <span>{m.common_term_unit()}</span>
            <span>{m.common_term_channels()}</span>
            <span>{m.common_term_status()}</span>
            <span className="flex justify-between gap-2 whitespace-nowrap">
              <span>{pivot.bands[0]}</span>
              <span>{m.dashboards_table_recording_by_day()}</span>
              <span>{lastDay === bucket(todayYmd()) ? m.dashboards_table_today() : lastDay}</span>
            </span>
            <span className="text-right">{m.dashboards_table_uptime()}</span>
            <span>{m.dashboards_table_last_video()}</span>
            <span />
          </div>
          {shown.map((health) => {
            const group = rows.filter((row) => row.health === health);
            if (group.length === 0) return null;
            return (
              <div key={health}>
                <div className="flex h-row items-center gap-2 border-b border-border bg-muted px-3 text-caption font-medium text-muted-foreground">
                  {META[health].label()}
                  <span className="tabular-nums">{group.length}</span>
                </div>
                {group.map((row) => (
                  <Row key={row.unit} row={row} unit={byName.get(row.unit)} days={pivot.bands} />
                ))}
              </div>
            );
          })}
        </div>
      </div>
      <Problem error={fleetError} />
      <Legend />
    </div>
  );
}

function Row({
  row,
  unit,
  days,
}: {
  row: Camera;
  unit: Units['vehicles'][number] | undefined;
  days: string[];
}) {
  const style = useStyle();
  const meta = META[row.health];
  const Icon = meta.icon;
  return (
    <div className={cn(GRID, 'h-row border-b border-border/60 last:border-b-0')}>
      <span className="flex min-w-0 items-baseline gap-1.5">
        <span className="truncate font-semibold" title={row.unit}>
          {row.unit}
        </span>
        {unit?.plate ? (
          <span className="truncate text-caption text-muted-foreground">{unit.plate}</span>
        ) : null}
      </span>
      <span className="tabular-nums text-muted-foreground">{unit?.cameraChannels ?? '—'}</span>
      <span>
        <Badge tone={meta.tone}>
          <Icon className="size-3" aria-hidden />
          {row.health === 'silent'
            ? m.dashboards_badge_silent_days({ count: row.silentDays })
            : meta.label()}
        </Badge>
      </span>
      <span className="flex h-4.5 gap-0.5">
        {row.cells.map((cell, at) => (
          <span
            key={days[at]}
            className={cn('flex-1', CELL_SHAPE[style])}
            style={cellPaint(style, cell)}
            title={`${days[at]} · ${m.dashboards_text_online_hours({ hours: cell.hours.toFixed(1) })}`}
          />
        ))}
      </span>
      <span
        className={cn(
          'text-right tabular-nums',
          row.health === 'silent' && 'font-semibold text-danger',
        )}
      >
        {Math.round(row.uptime * 100)}%
      </span>
      <span className="truncate text-muted-foreground">{ago(unit?.cameraLastClipAt ?? null)}</span>
      <span className="text-right">
        {unit && row.health !== 'healthy' ? (
          <Link to={`/units/${unit.id}`} className={buttonStyles('outline', 'sm')}>
            {m.common_button_open_unit_page()}
          </Link>
        ) : null}
      </span>
    </div>
  );
}

function Legend() {
  const item = (state: keyof typeof CELL, label: string) => (
    <li key={state} className="flex items-center gap-1.5">
      <span className="size-2.5 rounded-(--radius-inner)" style={{ background: CELL[state] }} />
      {label}
    </li>
  );
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-muted-foreground">
      <ul className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {item('ok', m.dashboards_term_online_all_day())}
        {item('gap', m.dashboards_term_online_part_day())}
        {item('off', m.dashboards_term_not_online())}
      </ul>
      <span className="ml-auto">{m.dashboards_tip_uptime()}</span>
    </div>
  );
}
