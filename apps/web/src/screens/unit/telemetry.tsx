// A unit's telemetry over the span: what is picked, on one chart over the table of its messages.
// The wheel zooms the chart and a sideways scroll or a drag pans it, on across days: the readings
// either side load as the view nears them.

import { useEffect, useMemo, useState } from 'react';
import { api, type SensorSeries, say, sayWhile, type Unit, useSend } from '@/api';
import type { Span } from '@/charts/zoom';
import { pickedCodec, SensorPanel } from '@/components/domain/timeline';
import { Download } from '@/components/icons';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/feedback';
import { GearMenu } from '@/components/ui/menu';
import { Problem } from '@/components/ui/notice';
import type { When } from '@/domain/period';
import { day } from '@/format';
import { save, toCsv } from '@/lib/csv';
import { readLocal, usePersisted, writeLocal } from '@/lib/persist';
import { m } from '@/paraglide/messages.js';
import { csvLines, inView } from './fields';
import { History, useMessageColumns } from './history';
import { withParams } from './params';
import { UnitPeriod } from './period';
import { TelemetryPicker } from './picker';
import { useSeriesDays } from './series-days';

// Kept per unit, as a device sends its own parameters; a unit not yet seen starts from the last pick.
const SENSORS_KEY = 'fs.unit.chart';

export function UnitTelemetry({ unit, when }: { unit: Unit; when: When }) {
  // Keyed, as the picks are read once per unit.
  return <Telemetry key={unit.id} unit={unit} when={when} />;
}

function Telemetry({ unit, when }: { unit: Unit; when: When }) {
  const period = { from: Date.parse(when.period.from), to: Date.parse(when.period.to) };
  const { home, extent, series: sent, base, near } = useSeriesDays(unit, period);
  const [shown, setShown] = useState<Span | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const [chart, setChart] = usePersisted(
    `${SENSORS_KEY}.${unit.id}`,
    readLocal(SENSORS_KEY, 'speed:0'),
    pickedCodec,
  );
  const pick = (next: typeof chart) => {
    setChart(next);
    writeLocal(SENSORS_KEY, pickedCodec.encode(next));
  };
  const read = useMemo(() => (sent ? withParams(sent) : null), [sent]);
  const table = useMessageColumns(unit, read?.items ?? [], read?.steps ?? []);
  // The view opens on the hours that have readings: two hours drawn across a day is a spike.
  const times = (base?.points ?? []).map((p) => Date.parse(p.at));
  const first = Math.min(...times);
  const last = Math.max(...times);
  const fit: Span =
    last > first ? { from: Math.max(home.from, first), to: Math.min(home.to, last) } : home;
  const view = shown ?? fit;

  // biome-ignore lint/correctness/useExhaustiveDependencies: another span starts unzoomed
  useEffect(() => setShown(null), [home.from, home.to]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a move of the view asks for more
  useEffect(() => near(view), [view.from, view.to, extent.from, extent.to]);

  // Every message in the view as stored, not the chart's thinned points the table lists.
  const exported = useSend();
  const exportCsv = () =>
    exported.send(async () => {
      const range = `from=${new Date(view.from).toISOString()}&to=${new Date(view.to).toISOString()}`;
      const all = await sayWhile(m.unit_receipt_exporting(), () =>
        api.get<SensorSeries>(`/vehicles/${unit.id}/sensors/series?${range}&every=1`),
      );
      const lines = csvLines(table.fields, table.chosen, inView(all.points, view.from, view.to));
      const span = `${day(new Date(view.from))}-${day(new Date(view.to))}`;
      save(toCsv(lines), `${unit.name}-telemetry-${span}.csv`, 'text/csv');
      if (all.truncated) say(m.unit_receipt_export_truncated({ count: all.points.length }));
    });

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {read ? (
          <TelemetryPicker
            items={read.items.filter((i) => !i.text)}
            picked={chart}
            onPicked={pick}
          />
        ) : null}
        <UnitPeriod />
        <GearMenu
          items={[
            {
              label: exported.busy ? m.common_badge_working() : m.common_menu_export_csv(),
              icon: <Download />,
              disabled: !read || exported.busy,
              onSelect: () => void exportCsv(),
            },
          ]}
        />
      </div>
      <Problem error={exported.error} />
      {read ? (
        <>
          <Card className="overflow-hidden">
            <SensorPanel
              bare
              series={read.series}
              steps={read.steps}
              picked={chart}
              onPicked={pick}
              window={view}
              clip={null}
              now={pinned}
              onSeek={setPinned}
              hover={hover}
              onHover={setHover}
              ticks={[]}
              nav={{ whole: extent, onView: setShown, max: home.to - home.from }}
            />
          </Card>
          <History
            series={read.series}
            table={table}
            view={view}
            at={hover ?? pinned}
            onHover={setHover}
            onPin={setPinned}
          />
        </>
      ) : (
        <Skeleton className="h-48 w-full" />
      )}
    </>
  );
}
