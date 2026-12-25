// One renderer for every report answer: the table a saved report opens on, and every view kind a
// dashboard card can name. Each chart is paired with the same readable table so nothing is drawn
// only as a picture.
import { ScrollView, View } from 'react-native';
import type { Measurement, ReportResult, ResultColumn, ViewKind } from '@/api/schema';
import { GUTTER, SPACE, useTheme } from '@/theme';
import { Bars, Card, Txt } from '@/ui';
import { aligned, cellText, numericColumns } from './cells';

export type KindRender = 'chart' | 'table';

/** Every kind the contract names: a table only, or a chart with its table alternative beside it. */
export const VIEW_RENDER: Record<ViewKind, KindRender> = {
  number: 'chart',
  table: 'table',
  bar: 'chart',
  line: 'chart',
  pie: 'chart',
  stack: 'chart',
  meter: 'chart',
  rank: 'chart',
  spread: 'chart',
  grid: 'chart',
  delta: 'chart',
  text: 'chart',
  column: 'chart',
  area: 'chart',
  spark: 'chart',
  calendar: 'chart',
  lanes: 'chart',
  uptime: 'chart',
};

const SERIES_KINDS = new Set<ViewKind>([
  'bar',
  'line',
  'pie',
  'stack',
  'meter',
  'rank',
  'spread',
  'grid',
  'column',
  'area',
  'spark',
  'calendar',
  'uptime',
]);

const numberAt = (
  row: Record<string, string | number>,
  column: ResultColumn | undefined,
): number => (column ? Number(row[column.key]) : Number.NaN);

function TableHead({ columns }: { columns: ResultColumn[] }) {
  const { c } = useTheme();
  return (
    <View
      accessibilityRole="header"
      style={{
        flexDirection: 'row',
        gap: SPACE.md,
        paddingBottom: SPACE.sm,
        borderBottomWidth: 1,
        borderBottomColor: c.border,
      }}
    >
      {columns.map((column) => (
        <Txt
          key={column.key}
          face="caption"
          tone="muted"
          weight="600"
          heading
          align={aligned(column)}
          style={{ minWidth: column.align === 'right' ? 72 : 120 }}
        >
          {column.label}
        </Txt>
      ))}
    </View>
  );
}

function TableLine({
  columns,
  cells,
  totals,
  units,
  zone,
}: {
  columns: ResultColumn[];
  cells: Record<string, string | number>;
  totals?: boolean;
  units: Measurement;
  zone?: string;
}) {
  return (
    <View
      accessibilityLabel={totals ? 'Totals' : undefined}
      style={{ flexDirection: 'row', gap: SPACE.md, paddingVertical: SPACE.xs }}
    >
      {columns.map((column) => {
        const value = cells[column.key];
        const text = value === undefined && totals ? '' : cellText(value, column, units, zone);
        return (
          <Txt
            key={column.key}
            face={totals ? 'subhead' : 'footnote'}
            weight={totals ? '600' : undefined}
            align={aligned(column)}
            tabular={column.align === 'right'}
            style={{ minWidth: column.align === 'right' ? 72 : 120 }}
          >
            {text}
          </Txt>
        );
      })}
    </View>
  );
}

/** The readable answer: columns as shape and align name them, rows, totals and every credit. */
export function ResultTable({
  result,
  units,
  zone,
}: {
  result: ReportResult;
  units: Measurement;
  zone?: string;
}) {
  const { c } = useTheme();
  const empty = result.rows.length === 0 && !result.totals;
  return (
    <Card padded={false}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator
        accessibilityLabel="Report result table"
        contentContainerStyle={{ padding: GUTTER, minWidth: '100%' }}
      >
        <View style={{ minWidth: '100%' }}>
          {empty ? (
            <Txt face="callout" tone="muted">
              No rows in this period.
            </Txt>
          ) : (
            <>
              <TableHead columns={result.columns} />
              {result.rows.map((row, at) => (
                // Rows have no id in the answer; their position is the stable identity on screen.
                <TableLine
                  // biome-ignore lint/suspicious/noArrayIndexKey: the answer is an ordered row list
                  key={at}
                  columns={result.columns}
                  cells={row}
                  units={units}
                  zone={zone}
                />
              ))}
              {result.totals ? (
                <TableLine
                  columns={result.columns}
                  cells={result.totals}
                  totals
                  units={units}
                  zone={zone}
                />
              ) : null}
            </>
          )}
        </View>
      </ScrollView>
      {result.credits.length > 0 ? (
        <View
          style={{
            borderTopWidth: 1,
            borderTopColor: c.border,
            paddingHorizontal: GUTTER,
            paddingVertical: SPACE.sm,
            gap: SPACE.xs,
          }}
        >
          {result.credits.map((credit) => (
            <Txt key={`${credit.source}:${credit.licence}`} face="caption" tone="muted">
              {`${credit.text} · ${credit.source} · ${credit.licence}`}
            </Txt>
          ))}
        </View>
      ) : null}
    </Card>
  );
}

function ChartSummary({
  result,
  kind,
  units,
  zone,
}: {
  result: ReportResult;
  kind: ViewKind;
  units: Measurement;
  zone?: string;
}) {
  const numeric = new Set(numericColumns(result.columns).map((column) => column.key));
  const labelColumn = result.columns.find((column) => !numeric.has(column.key));
  const valueColumn = result.columns.find((column) => numeric.has(column.key));
  const values = result.rows.map((row) => numberAt(row, valueColumn));
  const finite = values.filter((value) => Number.isFinite(value));
  const first = result.rows[0];
  const headline = first
    ? cellText(
        valueColumn ? first[valueColumn.key] : first[result.columns[0]?.key ?? ''],
        valueColumn ?? result.columns[0] ?? { key: '', label: '', shape: 'text' },
        units,
        zone,
      )
    : 'No rows';
  const series = SERIES_KINDS.has(kind) && finite.length > 0;
  return (
    <View
      accessible
      accessibilityLabel={`${kind} chart with ${result.rows.length} rows`}
      style={{ gap: SPACE.sm }}
    >
      <Txt face="subhead" tone="muted">
        {`${kind} · ${result.rows.length} rows`}
      </Txt>
      {series ? (
        <Bars
          values={values.map((value) => (Number.isFinite(value) ? Math.max(0, value) : 0))}
          label={`${kind} chart series`}
        />
      ) : kind === 'text' || kind === 'number' || kind === 'delta' ? (
        <Txt face="title2" weight="600" tabular>
          {headline}
        </Txt>
      ) : kind === 'lanes' ? (
        <View style={{ gap: SPACE.xs }}>
          {result.rows.slice(0, 8).map((row, at) => (
            // A short visual preview; the table below has every row and column.
            // biome-ignore lint/suspicious/noArrayIndexKey: the answer is an ordered row list
            <Txt key={at} face="footnote">
              {result.columns
                .slice(0, 3)
                .map((column) => cellText(row[column.key], column, units, zone))
                .join(' · ')}
            </Txt>
          ))}
        </View>
      ) : (
        <View style={{ gap: SPACE.xs }}>
          {result.rows.slice(0, 6).map((row, at) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the answer is an ordered row list
            <Txt key={at} face="footnote">
              {[
                labelColumn ? cellText(row[labelColumn.key], labelColumn, units, zone) : null,
                valueColumn ? cellText(row[valueColumn.key], valueColumn, units, zone) : null,
              ]
                .filter((text) => text !== null && text !== '')
                .join(': ')}
            </Txt>
          ))}
        </View>
      )}
    </View>
  );
}

/** A saved report runs as a table. A dashboard card may ask for a chart; it keeps a table too. */
export function ResultView({
  result,
  kind = 'table',
  units,
  zone,
}: {
  result: ReportResult;
  kind?: ViewKind;
  units: Measurement;
  zone?: string;
}) {
  const charted = VIEW_RENDER[kind] === 'chart';
  return (
    <View style={{ gap: SPACE.md }}>
      {charted ? (
        <Card>
          <Txt face="subhead" weight="600" heading>
            {kind}
          </Txt>
          <ChartSummary result={result} kind={kind} units={units} zone={zone} />
        </Card>
      ) : null}
      {charted ? (
        <Txt face="footnote" tone="muted" heading>
          Table alternative
        </Txt>
      ) : null}
      <ResultTable result={result} units={units} zone={zone} />
    </View>
  );
}
