// The print preview of one screen: the same widgets laid out on A4 sheets, with a head on
// every page. The PDF comes from the browser's own print engine — charts stay vector and
// text stays selectable — so the console carries no PDF library to get a file out of this.

import { GRID_COLUMNS } from '@routly/contract/plain';
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import {
  api,
  type Dashboard,
  type Me,
  type RanScreen,
  type RanWidget,
  useLoad,
  useSend,
} from '@/api';
import { adoptMeasurement, useMeasurement } from '@/app/measurement';
import { inkAt } from '@/charts/tones';
import { Mark, Printer } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeletons } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { placed, windowOf } from '@/domain/dashboards';
import { resolve } from '@/domain/period';
import { PX_PER_MM, ROW_MM, SHEET_MM, sheets } from '@/domain/print';
import { todayYmd } from '@/domain/time';
import { at, date, day } from '@/format';
import { m } from '@/paraglide/messages.js';
import { adoptZones } from '@/readerZone';
import { WidgetBody } from './views.tsx';

/** The sheet waits for the session, whose zone cuts the days it asks for and writes its times. */
export function PrintScreen() {
  const { data: me, error } = useLoad<Me>('/auth/me');
  const [adopted, setAdopted] = useState(false);
  useEffect(() => {
    if (!me) return;
    adoptMeasurement(me.measurement);
    adoptZones(me);
    setAdopted(true);
  }, [me]);
  return adopted || error ? <Sheets /> : null;
}

function Sheets() {
  const { id = '' } = useParams();
  const [query] = useSearchParams();
  const { data: screen, error: missing } = useLoad<Dashboard>(`/dashboards/${id}`);
  useMeasurement();
  const [ran, setRan] = useState<RanWidget[] | null>(null);
  const asking = useSend();

  const today = todayYmd();
  const asked = {
    from: query.get('from') ?? '',
    to: query.get('to') ?? '',
  };
  const units = query.get('unitIds') ?? '';
  const groups = query.get('groupIds') ?? '';
  const by = query.get('by');
  const saved = screen?.definition.parameters;
  const named = saved?.range ? resolve(saved.range) : null;
  const kept = named ? { from: day(new Date(named.from)), to: day(new Date(named.to)) } : saved;
  const over = windowOf(
    {
      from: asked.from || kept?.from,
      to: asked.to || kept?.to,
    },
    { from: today, to: today },
  );

  /// A4 landscape is wider than most windows, so the preview is zoomed to the width there is. The
  /// print rules put the zoom back to one, because the paper is the size it always was.
  const [fit, setFit] = useState(1);
  useEffect(() => {
    const fitted = () =>
      setFit(Math.min(1, (document.documentElement.clientWidth - 48) / (SHEET_MM.w * PX_PER_MM)));
    fitted();
    window.addEventListener('resize', fitted);
    return () => window.removeEventListener('resize', fitted);
  }, []);

  /// Paper is white whatever the console is set to, so the sheet is read in the light palette. The
  /// preview opens in its own tab, so this changes nothing behind it.
  useEffect(() => {
    const was = document.documentElement.dataset.theme;
    document.documentElement.dataset.theme = 'light';
    return () => {
      if (was === undefined) document.documentElement.removeAttribute('data-theme');
      else document.documentElement.dataset.theme = was;
    };
  }, []);

  /// One run, on the window the board was showing when Print was pressed: a preview that answered
  /// something else than the screen behind it would be a different document.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the runner is re-made on every render
  useEffect(() => {
    if (!screen) return;
    let live = true;
    setRan(null);
    void asking
      .send(() =>
        api.post<RanScreen>('/dashboards/run', {
          definition: screen.definition,
          from: over.from,
          to: over.to,
          ...(units === '' ? {} : { unitIds: units.split(',') }),
          ...(groups === '' ? {} : { groupIds: groups.split(',') }),
          ...(by === 'day' || by === 'week' || by === 'month' ? { groupBy: by } : {}),
        }),
      )
      .then((answer) => {
        if (live && answer) setRan(answer.widgets);
      });
    return () => {
      live = false;
    };
  }, [screen, over.from, over.to, units, groups, by]);

  if (missing) return <div className="p-10 text-body">{m.dashboards_empty_no_such_screen()}</div>;

  const pages = ran ? sheets(ran) : [];
  const ranAt = ran?.find((one) => one.answer)?.answer?.ranAt ?? null;

  return (
    <div className="min-h-dvh bg-muted/40 py-6 print:bg-transparent print:py-0">
      <div className="no-print mx-auto mb-4 flex w-fit items-center gap-3">
        <Button variant="accent" onClick={() => window.print()} disabled={pages.length === 0}>
          <Printer className="size-4" /> {m.dashboards_button_print()}
        </Button>
        <span className="text-label text-muted-foreground">
          {m.dashboards_text_sheets({ count: pages.length })}
        </span>
      </div>
      <Problem error={asking.error} />
      {ran === null && asking.error === null ? (
        <div className="mx-auto max-w-3xl px-4">
          <Skeletons n={3} className="h-24" />
        </div>
      ) : null}
      <div
        data-print
        className="sheets flex flex-col items-center gap-6 print:gap-0"
        style={{ zoom: fit }}
      >
        {pages.map((widgets, page) => (
          <section
            // biome-ignore lint/suspicious/noArrayIndexKey: the page number is what a sheet is
            key={page}
            className="sheet flex flex-col bg-card text-foreground shadow-sm print:shadow-none"
            style={{
              width: `${SHEET_MM.w}mm`,
              height: `${SHEET_MM.h}mm`,
              padding: `${SHEET_MM.pad}mm`,
            }}
          >
            <div className="mb-2 flex items-baseline justify-between">
              <div className="flex items-center gap-2">
                <span className="grid size-5 place-items-center rounded-(--radius-inner) bg-primary text-primary-foreground">
                  <Mark className="size-3" />
                </span>
                <span className="text-label font-semibold">{screen?.name ?? ''}</span>
                <span className="text-caption text-muted-foreground">
                  {m.dashboards_text_span({ from: date(over.from), to: date(over.to) })}
                </span>
              </div>
              <span className="text-caption text-muted-foreground">
                {ranAt
                  ? m.dashboards_text_answered_page({
                      at: at(ranAt),
                      page: page + 1,
                      pages: pages.length,
                    })
                  : m.dashboards_text_page({ page: page + 1, pages: pages.length })}
              </span>
            </div>
            <div
              className="grid min-h-0 flex-1 gap-2"
              style={{
                gridTemplateColumns: `repeat(${GRID_COLUMNS}, minmax(0, 1fr))`,
                gridAutoRows: `${ROW_MM}mm`,
              }}
            >
              {widgets.map((widget, index) => (
                <div
                  key={widget.id ?? index}
                  style={{
                    ...(widget.layout
                      ? placed(widget.layout)
                      : { gridColumn: `span ${GRID_COLUMNS}` }),
                    ...inkAt(index),
                  }}
                  className="min-w-0"
                >
                  <Card className="flex h-full flex-col p-2.5">
                    <p className="mb-1 min-h-4 truncate text-caption font-medium text-muted-foreground">
                      {widget.title ?? ''}
                    </p>
                    <div className="min-h-0 flex-1">
                      <WidgetBody ran={widget} />
                    </div>
                  </Card>
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
