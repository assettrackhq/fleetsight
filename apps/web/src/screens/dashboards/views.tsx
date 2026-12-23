// How a widget draws its answer. The plainest forms are here; the ones that read a second grouping
// level or the earlier period live in charts/, and this is where a view kind is matched to one.
import { useId } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { RanWidget, ReportResult } from '@/api';
import { roundTicks, useSideAxis } from '@/charts/axis';
import { litPeak, PEAK_ROOM, paintedBars } from '@/charts/bars';
import { inUserUnits, readable } from '@/charts/cells';
import { Calendar } from '@/charts/days';
import { Bands, Columns, Spark } from '@/charts/flows';
import { Lanes } from '@/charts/lanes';
import { AXIS, Curve, gridOf, Hint, Nothing } from '@/charts/parts';
import { Delta, Meter, Rank, Spread } from '@/charts/ranks';
import { BARS_MOST, measureKey, sliced } from '@/charts/rows';
import { Share } from '@/charts/share';
import { Field, Stack } from '@/charts/stacks';
import { barRadius, beforePaint, Paint, useStyle } from '@/charts/style';
import { Uptime } from '@/charts/uptime';
import { Credits } from '@/components/domain/Credits';
import { Problem } from '@/components/ui/notice';
import { measureLabel, num } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { ReportGrid } from '../reports/ResultTable';

type Drawn = { result: ReportResult; field?: string; before?: ReportResult };
function Figure({
  result,
  field,
  title,
}: {
  result: ReportResult;
  field?: string;
  title?: string;
}) {
  const style = useStyle();
  const key = measureKey(result, field);
  /// Totals first: a number over a grouped question means the whole window, not its first row.
  const cell = key ? (result.totals?.[key] ?? result.rows[0]?.[key]) : undefined;
  const column = result.columns.find((one) => one.key === key);
  if (cell === undefined) return <Nothing note={m.common_empty_nothing_in_period()} />;
  /// The title already says what is counted; the unit word under it is only said when it adds to it.
  const unit = measureLabel(key, column?.label ?? '');
  const said = title?.toLowerCase().includes(unit.toLowerCase());
  return (
    <div className="flex h-full flex-col justify-center gap-1 px-1">
      <p
        className={cn(
          'truncate font-semibold text-hero leading-none whitespace-nowrap tabular-nums',
          // A drawing's figures are set in a book face, the way a plan's legend is lettered.
          style === 'hatch' && 'font-serif',
        )}
      >
        {cell}
      </p>
      {said ? null : <p className="text-label text-muted-foreground">{unit}</p>}
    </div>
  );
}

function Rows({ result }: { result: ReportResult }) {
  if (result.rows.length === 0) return <Nothing note={m.common_empty_nothing_in_period()} />;
  return (
    <div className="-mx-1 h-full overflow-auto">
      <ReportGrid result={result} />
    </div>
  );
}

/** Long category names are why the bars lie down: a vertical bar chart truncates them. */
/// No chart animates in — a slice already did not — because a print taken while the bars were still
/// growing puts an empty chart on paper.
export function Bars({ result, field, before }: Drawn) {
  const style = useStyle();
  // One id per card, or two charts on a screen share a pattern and the second one wins.
  const id = useId();
  const rows = sliced(result, field, before).slice(0, BARS_MOST);
  const side = useSideAxis(rows.map((one) => one.label));
  const ticks = roundTicks(Math.max(0, ...rows.flatMap((one) => [one.value, one.before ?? 0])));
  if (rows.length === 0) return <Nothing note={m.dashboards_empty_no_bars()} />;
  const right = litPeak(style, rows) ? PEAK_ROOM.side : 12;
  return (
    <ResponsiveContainer width="100%" height="100%" onResize={side.onResize}>
      <BarChart data={rows} layout="vertical" margin={{ top: 4, right, bottom: 0, left: 0 }}>
        <defs>
          <Paint id={id} />
        </defs>
        <CartesianGrid horizontal={false} {...gridOf(style)} />
        <XAxis
          type="number"
          ticks={ticks}
          domain={ticks ? [0, ticks.at(-1) ?? 0] : undefined}
          {...AXIS}
        />
        <YAxis
          type="category"
          dataKey="label"
          width={side.width}
          interval={0}
          tick={side.tick}
          {...AXIS}
        />
        <Tooltip content={<Hint />} cursor={{ fill: 'var(--muted)' }} />
        {before ? (
          <Bar
            dataKey="before"
            {...beforePaint(style)}
            radius={barRadius(style, true)}
            maxBarSize={18}
            isAnimationActive={false}
          />
        ) : null}
        {paintedBars({ style, id, rows, most: 18, side: true })}
      </BarChart>
    </ResponsiveContainer>
  );
}

function Line({ result, field, before }: Drawn) {
  const rows = sliced(result, field, before);
  if (rows.length === 0) return <Nothing note={m.common_empty_nothing_in_period()} />;
  return <Curve rows={rows} compared={Boolean(before)} />;
}

/**
 * One widget's answer, whatever it turned out to be: a view, a refusal or a window with nothing.
 * `before` is the same question over an earlier period, which bars and a line draw faintly behind.
 * An answer the server cut to what one card holds says how many rows it had, and one that holds
 * somebody else's data says whose.
 */
export function WidgetBody(props: { ran: RanWidget; before?: ReportResult }) {
  const { rowsTotal, answer } = props.ran;
  if (!answer || (rowsTotal === undefined && answer.credits.length === 0))
    return <Body {...props} />;
  /// A table runs to the card's edges, so a line under it takes the inset of its cells.
  const inset = props.ran.view.kind === 'table' && 'px-3 pb-2';
  return (
    <div className="flex h-full flex-col gap-1">
      <div className="min-h-0 flex-1">
        <Body {...props} />
      </div>
      {rowsTotal === undefined ? null : (
        <p className={cn('shrink-0 text-caption text-muted-foreground tabular-nums', inset)}>
          {m.dashboards_text_rows_cut({
            shown: num(answer.rows.length),
            all: num(rowsTotal),
            count: rowsTotal,
          })}
        </p>
      )}
      <Credits credits={answer.credits} className={cn('shrink-0', inset)} />
    </div>
  );
}

function Body({ ran: asked, before }: { ran: RanWidget; before?: ReportResult }) {
  const ran = readable(asked);
  const earlier = before ? inUserUnits(before) : undefined;
  if (ran.error)
    return (
      <div className="flex h-full items-center">
        <Problem error={ran.error} />
      </div>
    );

  if (ran.view.kind === 'text')
    return (
      <p className="h-full overflow-auto whitespace-pre-wrap text-body leading-relaxed text-muted-foreground">
        {ran.view.text}
      </p>
    );

  if (!ran.answer) return <Nothing note={m.dashboards_empty_not_run()} />;

  switch (ran.view.kind) {
    case 'number':
      return <Figure result={ran.answer} field={ran.view.field} title={ran.title} />;
    case 'table':
      return <Rows result={ran.answer} />;
    case 'bar':
      return <Bars result={ran.answer} field={ran.view.field} before={earlier} />;
    case 'line':
      return <Line result={ran.answer} field={ran.view.field} before={earlier} />;
    case 'pie':
      return <Share result={ran.answer} field={ran.view.field} />;
    case 'stack':
      return (
        <Stack
          result={ran.answer}
          field={ran.view.field}
          plain={<Bars result={ran.answer} field={ran.view.field} before={earlier} />}
        />
      );
    case 'meter':
      return <Meter result={ran.answer} field={ran.view.field} />;
    case 'rank':
      return <Rank result={ran.answer} field={ran.view.field} />;
    case 'spread':
      return <Spread result={ran.answer} field={ran.view.field} />;
    case 'grid':
      return (
        <Field
          result={ran.answer}
          field={ran.view.field}
          plain={<Rank result={ran.answer} field={ran.view.field} />}
        />
      );
    case 'delta':
      return (
        <Delta
          result={ran.answer}
          field={ran.view.field}
          before={earlier}
          plain={<Bars result={ran.answer} field={ran.view.field} />}
        />
      );
    case 'column':
      return <Columns result={ran.answer} field={ran.view.field} before={earlier} />;
    case 'area':
      return (
        <Bands
          result={ran.answer}
          field={ran.view.field}
          plain={<Line result={ran.answer} field={ran.view.field} before={earlier} />}
        />
      );
    case 'spark': {
      /// The figure is written the console's way and the line reads the same answer as numbers.
      const written = readable({ ...asked, view: { ...asked.view, kind: 'number' } }).answer;
      return (
        <Spark
          result={ran.answer}
          field={ran.view.field}
          figure={
            written ? <Figure result={written} field={ran.view.field} title={ran.title} /> : null
          }
        />
      );
    }
    case 'calendar':
      return (
        <Calendar
          result={ran.answer}
          field={ran.view.field}
          plain={<Columns result={ran.answer} field={ran.view.field} />}
        />
      );
    case 'lanes':
      return <Lanes result={ran.answer} />;
    case 'uptime':
      return <Uptime result={ran.answer} field={ran.view.field} />;
  }
}
