// A unit's telemetry over the span: what is picked, on one chart over the table of its messages.
// The wheel zooms the chart and a sideways scroll or a drag pans it, on across days: the readings
// either side load as the view nears them.

import { useEffect, useMemo, useState } from 'react';
import { api, type SensorSeries, say, sayWhile, type Unit, useLoad, useSend } from '@/api';
import type { Span } from '@/charts/zoom';
import { type Picked, pickedCodec, SensorPanel } from '@/components/domain/timeline';
import { Download } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/feedback';
import { GearMenu } from '@/components/ui/menu';
import { Problem } from '@/components/ui/notice';
import { ofDay, type When } from '@/domain/period';
import { day } from '@/format';
import { save, toCsv } from '@/lib/csv';
import { readLocal, usePersisted, writeLocal } from '@/lib/persist';
import { m } from '@/paraglide/messages.js';
import { csvLines, inView } from './fields';
import { History, useMessageColumns } from './history';
import { withParams } from './params';
import { UnitPeriod } from './period';
import { TelemetryPicker } from './picker';
import { fitSpan, seriesPath, useSeriesDays } from './series-days';

// Kept per unit, as a device sends its own parameters; a unit not yet seen starts from the last pick.
const SENSORS_KEY = 'fs.unit.chart';

export function UnitTelemetry({ unit, when }: { unit: Unit; when: When }) {
  // Keyed, as the picks are read once per unit.
  return <Telemetry key={unit.id} unit={unit} when={when} />;
}

function Telemetry({ unit, when }: { unit: Unit; when: When }) {
  const [chart, setChart] = usePersisted(
    `${SENSORS_KEY}.${unit.id}`,
    readLocal(SENSORS_KEY, 'speed:0'),
    pickedCodec,
  );
  const pick = (next: Picked[]) => {
    setChart(next);
    writeLocal(SENSORS_KEY, pickedCodec.encode(next));
  };
  const period = { from: Date.parse(when.period.from), to: Date.parse(when.period.to) };
  return (
    <TelemetryPeriod
      key={`${period.from} ${period.to}`}
      unit={unit}
      period={period}
      chart={chart}
      onPicked={pick}
    />
  );
}

function TelemetryPeriod({
  unit,
  period,
  chart,
  onPicked,
}: {
  unit: Unit;
  period: Span;
  chart: Picked[];
  onPicked: (next: Picked[]) => void;
}) {
  const {
    data: first,
    error: firstError,
    reload: reloadFirst,
  } = useLoad<SensorSeries>(seriesPath(unit.id, period));
  const last = unit.lastSeenAt ? Date.parse(unit.lastSeenAt) : null;
  const back =
    first?.points.length === 0 && period.to >= Date.now() && last !== null && last < period.from;
  const lastDay = back && last !== null ? ofDay(day(new Date(last))) : null;
  const home = lastDay ? { from: Date.parse(lastDay.from), to: Date.parse(lastDay.to) } : period;
  return (
    <TelemetryHome
      key={`${unit.id} ${home.from} ${home.to}`}
      unit={unit}
      home={home}
      first={first}
      own={lastDay !== null}
      firstError={firstError}
      reloadFirst={reloadFirst}
      chart={chart}
      onPicked={onPicked}
    />
  );
}

function TelemetryHome({
  unit,
  home,
  first,
  own,
  firstError,
  reloadFirst,
  chart,
  onPicked,
}: {
  unit: Unit;
  home: Span;
  first: SensorSeries | null;
  own: boolean;
  firstError: string | null;
  reloadFirst: () => void;
  chart: Picked[];
  onPicked: (next: Picked[]) => void;
}) {
  const {
    data: ownData,
    error: ownError,
    reload: reloadOwn,
  } = useLoad<SensorSeries>(own ? seriesPath(unit.id, home) : null);
  const base = own ? ownData : first;
  const baseError = own ? ownError : firstError;
  const reloadBase = own ? reloadOwn : reloadFirst;
  const {
    extent,
    series,
    near,
    error: daysError,
    retry: retryDays,
  } = useSeriesDays(unit, home, base);
  const [shown, setShown] = useState<Span | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const read = useMemo(() => (series ? withParams(series) : null), [series]);
  const table = useMessageColumns(unit, read?.items ?? [], read?.steps ?? []);
  // The view opens on the hours that have readings: two hours drawn across a day is a spike.
  const fit = fitSpan(home, base?.points ?? []);
  const view = shown ?? fit;
  const visible = (t: number | null) => (t !== null && t >= view.from && t <= view.to ? t : null);
  const hoverAt = visible(hover);
  const pinnedAt = visible(pinned);
  const loadError = baseError ?? daysError;
  const retryLoad = () => {
    if (baseError) reloadBase();
    if (daysError) retryDays();
  };
  const loaded = base !== null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: the view and the loaded stretch decide what to ask next
  useEffect(() => {
    if (loaded) near(view);
  }, [view.from, view.to, extent.from, extent.to, loaded]);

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
            onPicked={onPicked}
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
      {loadError ? (
        <div className="flex flex-wrap items-center gap-2">
          <Problem error={loadError} />
          <Button size="sm" onClick={retryLoad}>
            {m.common_button_try_again()}
          </Button>
        </div>
      ) : null}
      <Problem error={exported.error} />
      {read ? (
        <>
          <Card className="overflow-hidden">
            <SensorPanel
              bare
              series={read.series}
              picked={chart}
              onPicked={onPicked}
              window={view}
              clip={null}
              now={pinnedAt}
              onSeek={setPinned}
              hover={hoverAt}
              onHover={setHover}
              ticks={[]}
              nav={{ whole: extent, onView: setShown, max: home.to - home.from }}
            />
          </Card>
          <History
            series={read.series}
            table={table}
            view={view}
            at={hoverAt ?? pinnedAt}
            onHover={setHover}
            onPin={setPinned}
          />
        </>
      ) : loadError ? null : (
        <Skeleton className="h-48 w-full" />
      )}
    </>
  );
}
