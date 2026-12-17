// A zone's visits under its settings: who came in over a period, newest first, a page at a time,
// narrowed by the unit's name. A row opens that unit's playback at the moment it entered.

import { useDeferredValue, useState } from 'react';
import { useLoad, type ZoneVisit, type ZoneVisits } from '@/api';
import { PeriodField } from '@/components/domain/PeriodField';
import { VehicleFront } from '@/components/icons';
import { useGo } from '@/components/nav';
import { Skeletons } from '@/components/ui/feedback';
import { SearchField } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { PAGE_SIZE, Pager } from '@/components/ui/pager';
import { ActionRow, RowGroup } from '@/components/ui/setting-rows';
import {
  LIST_PRESETS,
  ofDay,
  type Period,
  PRESETS,
  type PresetKey,
  resolve,
} from '@/domain/period';
import { at, clock, day, dayAt, span } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

const NAMED = LIST_PRESETS.map((key) => ({
  key,
  label: PRESETS.find((p) => p.key === key)?.label ?? key,
}));

/** Monitoring's playback of the one unit, over the days of the visit, at its entry. */
export function playbackOf(visit: ZoneVisit, now = new Date()): string {
  const first = ofDay(day(new Date(visit.enteredAt))).from;
  const last = ofDay(day(visit.leftAt ? new Date(visit.leftAt) : now)).to;
  const id = encodeURIComponent(visit.unitId);
  const q = new URLSearchParams({ from: first, to: last, t: visit.enteredAt });
  return `/?view=playback&unit=${id}&units=${id}&focus=${id}&${q}`;
}

/** Entered and left: times alone inside one day, the day too where the visit crosses one. */
function When({ visit }: { visit: ZoneVisit }) {
  const entered = at(visit.enteredAt);
  const sameDay = visit.leftAt && day(new Date(visit.leftAt)) === day(new Date(visit.enteredAt));
  const ms = (visit.leftAt ? Date.parse(visit.leftAt) : Date.now()) - Date.parse(visit.enteredAt);
  return (
    <span
      className="inline-flex gap-3 tabular-nums"
      title={
        visit.leftAt
          ? m.objects_tip_zone_visit({ entered, left: at(visit.leftAt) })
          : m.objects_tip_zone_visit_open({ entered })
      }
    >
      <span>
        {dayAt(visit.enteredAt)}
        {' – '}
        {visit.leftAt ? (
          sameDay ? (
            clock(visit.leftAt)
          ) : (
            dayAt(visit.leftAt)
          )
        ) : (
          <span className="text-foreground">{m.objects_table_inside_now()}</span>
        )}
      </span>
      <span className={cn('w-14 text-right', !visit.leftAt && 'text-foreground')}>{span(ms)}</span>
    </span>
  );
}

export function ZoneVisitRows({ zoneId }: { zoneId: string }) {
  const go = useGo();
  const [page, setPage] = useState(1);
  const [preset, setPreset] = useState<PresetKey | null>('today');
  const [period, setPeriod] = useState<Period>(resolve('today'));
  const [text, setText] = useState('');
  const q = useDeferredValue(text.trim());
  const query = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (period.from) query.set('from', period.from);
  if (period.to) query.set('to', period.to);
  if (q) query.set('q', q);
  const { data, error: failed } = useLoad<ZoneVisits>(
    `/zones/${encodeURIComponent(zoneId)}/visits?${query}`,
  );
  return (
    <RowGroup
      title={
        data
          ? m.objects_panel_zone_visits_count({ count: data.total })
          : m.objects_panel_zone_visits()
      }
    >
      <Problem error={failed} />
      <div className="flex flex-wrap items-center gap-2 px-2 pb-1.5">
        <PeriodField
          value={period}
          presetKey={preset}
          presets={NAMED.map((p) => ({ ...p, period: resolve(p.key) }))}
          onChange={(key, next) => {
            setPreset(key);
            setPeriod(next);
            setPage(1);
          }}
        />
        <SearchField
          aria-label={m.objects_field_search_units()}
          placeholder={m.objects_field_search_units()}
          className="min-w-32 flex-1"
          value={text}
          onChange={(e) => {
            setText(e.currentTarget.value);
            setPage(1);
          }}
        />
      </div>
      {!data ? (
        failed ? null : (
          <Skeletons n={3} className="mx-2 my-1 h-6" />
        )
      ) : data.visits.length === 0 ? (
        <p className="px-2 py-1.5 text-label text-muted-foreground">
          {q || period.from ? m.common_empty_nothing_matches() : m.objects_empty_no_visits()}
        </p>
      ) : (
        data.visits.map((visit) => (
          <ActionRow
            key={`${visit.unitId}:${visit.enteredAt}`}
            icon={VehicleFront}
            label={visit.unitName}
            value={<When visit={visit} />}
            onClick={() => void go(playbackOf(visit))}
          />
        ))
      )}
      <Pager
        page={page}
        pages={data ? Math.ceil(data.total / data.pageSize) : 1}
        onPage={setPage}
        className="px-2 pt-2"
      />
    </RowGroup>
  );
}
