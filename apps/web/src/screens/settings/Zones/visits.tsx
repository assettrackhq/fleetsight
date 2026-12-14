// A zone's visits under its settings: who was inside, when they came and for how long, newest
// first, a page at a time; when they left is in the hover.

import { useState } from 'react';
import { useLoad, type ZoneVisit, type ZoneVisits } from '@/api';
import { VehicleFront } from '@/components/icons';
import { Skeletons } from '@/components/ui/feedback';
import { Pager } from '@/components/ui/pager';
import { RowGroup, ValueRow } from '@/components/ui/setting-rows';
import { at, dayAt, span } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

const PAGE_SIZE = 50;

function When({ visit }: { visit: ZoneVisit }) {
  const entered = at(visit.enteredAt);
  return (
    <span
      className="inline-flex gap-3 tabular-nums"
      title={
        visit.leftAt
          ? m.settings_tip_zone_visit({ entered, left: at(visit.leftAt) })
          : m.settings_tip_zone_visit_open({ entered })
      }
    >
      <span>{dayAt(visit.enteredAt)}</span>
      <span className={cn('w-18 text-right', !visit.leftAt && 'text-foreground')}>
        {visit.leftAt ? span(visit.dwellS * 1000) : m.settings_table_inside_now()}
      </span>
    </span>
  );
}

export function ZoneVisitRows({ zoneId }: { zoneId: string }) {
  const [page, setPage] = useState(1);
  const { data } = useLoad<ZoneVisits>(
    `/zones/${encodeURIComponent(zoneId)}/visits?page=${page}&pageSize=${PAGE_SIZE}`,
  );
  return (
    <RowGroup title={m.settings_panel_zone_visits()}>
      {!data ? (
        <Skeletons n={3} className="mx-2 my-1 h-6" />
      ) : data.visits.length === 0 ? (
        <p className="px-2 py-1.5 text-label text-muted-foreground">
          {m.settings_empty_no_visits()}
        </p>
      ) : (
        data.visits.map((visit) => (
          <ValueRow
            key={`${visit.unitId}:${visit.enteredAt}`}
            icon={VehicleFront}
            label={visit.unitName}
            value={<When visit={visit} />}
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
