import { PeriodField } from '@/components/domain/PeriodField';
import { Select } from '@/components/ui/field';
import { COMPARE_LABEL, COMPARES, earlierOf, useCompare } from '@/domain/compare';
import { TIME_LABEL, TIMES, type Time, useGrouping } from '@/domain/grouping';
import {
  type Period,
  PRESETS,
  resolve,
  UNIT_PRESETS,
  useSpan,
  useSpanLimit,
} from '@/domain/period';
import { day } from '@/format';
import { m } from '@/paraglide/messages.js';

const UNIT_NAMED = UNIT_PRESETS.map((key) => ({
  key,
  label: PRESETS.find((p) => p.key === key)?.label ?? key,
}));

/**
 * The span every tab of a unit reads, on the right of the tab's own first row. It reads the span
 * from the address itself: a tab is handed `When`, which cannot set it. With `compare`, the stretch
 * the charts draw by follows, and the period they set beside it, off until one is picked.
 */
export function UnitPeriod({ compare = false }: { compare?: boolean }) {
  const when = useSpan();
  const most = useSpanLimit() ?? undefined;
  return (
    <div className="ml-auto flex flex-wrap items-center gap-2">
      <PeriodField
        value={when.period}
        presetKey={when.key}
        presets={UNIT_NAMED.map((p) => ({ ...p, period: resolve(p.key) }))}
        mostDays={most}
        onChange={when.setPeriod}
      />
      {compare ? (
        <>
          <Grouping />
          <Compare />
        </>
      ) : null}
    </div>
  );
}

/** Off, a dashed chip that opens the choices; on, the chip names the choice and can turn it off. */
function Compare() {
  const { period } = useSpan();
  const { key, earlier, on, setCompare } = useCompare();
  const most = useSpanLimit() ?? undefined;
  return (
    <PeriodField
      label={m.unit_field_compare()}
      off={!on}
      onClear={() => setCompare(null, null)}
      custom={m.unit_select_custom()}
      value={earlier ?? earlierOf(period, 'previous') ?? period}
      presetKey={key}
      presets={COMPARES.map((k) => ({
        key: k,
        label: COMPARE_LABEL[k],
        period: earlierOf(period, k),
      }))}
      mostDays={most}
      onChange={setCompare}
    />
  );
}

/** Whether a span falls within one local calendar day, across a 23h or 25h clock-change day. */
export const oneDayPeriod = (period: Period) =>
  day(new Date(period.from)) === day(new Date(period.to));

/** A single day has one point whatever it is grouped by, so the choice waits for a longer span. */
function Grouping() {
  const { period } = useSpan();
  const { by, setBy } = useGrouping();
  const oneDay = oneDayPeriod(period);
  return (
    <Select
      aria-label={m.common_term_group_by()}
      className="w-auto"
      value={by}
      disabled={oneDay}
      onChange={(e) => setBy(e.currentTarget.value as Time)}
    >
      {TIMES.map((t) => (
        <option key={t} value={t}>
          {TIME_LABEL[t]}
        </option>
      ))}
    </Select>
  );
}
