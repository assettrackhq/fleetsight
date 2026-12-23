// A whole split into its parts, drawn the reader's way: a donut, or in Hatch a half dial. The
// legend beside it is the same in every style.

import { roundConverted } from '@routly/contract/plain';
import { useId } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import type { ReportResult } from '@/api';
import { num } from '@/format';
import { m } from '@/paraglide/messages.js';
import { columnConverted } from './cells';
import { Hint, Nothing } from './parts';
import { measureKey, SLICES_MOST, type Slice, sliced } from './rows';
import { type ChartStyle, INK, Paint, paintUrl, useStyle } from './style';
import { TONES } from './tones';

const tone = (at: number) => TONES[at % TONES.length] ?? INK;
const percent = (one: Slice, whole: number) => Math.round((one.value / whole) * 100);

type Part = Slice & { key: string };

/** Labels repeat for real groups and the remainder, so a slice's key also carries its occurrence. */
function keyed(slices: Slice[]): Part[] {
  const seen = new Map<string, number>();
  return slices.map((one) => {
    const count = (seen.get(one.label) ?? 0) + 1;
    seen.set(one.label, count);
    return { ...one, key: `${one.label}-${count}` };
  });
}

export function Share({ result, field }: { result: ReportResult; field?: string }) {
  const style = useStyle();
  const all = sliced(result, field).filter((one) => one.value > 0);
  if (all.length === 0) return <Nothing note={m.kit_empty_nothing_to_share()} />;
  const measure = measureKey(result, field);
  const converted = columnConverted(result.columns.find((one) => one.key === measure));
  /// Five slices and a remainder: a pie of twenty is a colour chart, not an answer.
  const head = all.slice(0, SLICES_MOST);
  const rest = roundConverted(
    all.slice(SLICES_MOST).reduce((sum, one) => sum + one.value, 0),
    converted,
  );
  const slices =
    rest > 0 ? [...head, { label: m.kit_term_everything_else(), value: rest, shown: '' }] : head;
  const parts = keyed(slices);
  const whole =
    roundConverted(
      slices.reduce((sum, one) => sum + one.value, 0),
      converted,
    ) || 1;

  return (
    <div className="flex h-full min-h-0 items-center gap-3">
      <div className="relative h-full min-h-0 w-2/5 max-w-44 shrink-0">
        <Donut slices={parts} style={style} whole={whole} />
      </div>
      {/* The legend is the slice labels: identity is never colour alone. */}
      <ul className="min-w-0 flex-1 space-y-1 overflow-auto text-label">
        {parts.map((slice, index) => (
          <li key={slice.key} className="flex items-center gap-1.5">
            <span className="size-2 shrink-0 rounded-full" style={{ background: tone(index) }} />
            <span className="truncate text-muted-foreground" title={slice.label}>
              {slice.label}
            </span>
            <span className="ml-auto tabular-nums">{percent(slice, whole)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The donut, and in `hatch` the half dial: the first part solid and the rest hatched in their own
 * hues, which still tells them apart on a greyscale print. Plain leaves the middle open.
 */
function Donut({ slices, style, whole }: { slices: Part[]; style: ChartStyle; whole: number }) {
  const id = useId();
  const half = style === 'hatch';
  return (
    <>
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <defs>
            {slices.map((slice, at) => (
              <Paint key={slice.key} id={`${id}-${at}`} ink={tone(at)} />
            ))}
          </defs>
          <Pie
            data={slices}
            dataKey="value"
            nameKey="label"
            cy={half ? '78%' : '50%'}
            innerRadius={half ? '62%' : '58%'}
            outerRadius="100%"
            startAngle={half ? 180 : 90}
            endAngle={half ? 0 : -270}
            // The surface gap between neighbours, so two close hues never touch.
            paddingAngle={2}
            stroke={half ? undefined : 'var(--card)'}
            strokeWidth={half ? 1 : 2}
            isAnimationActive={false}
          >
            {slices.map((slice, at) => (
              <Cell
                key={slice.key}
                fill={half && at > 0 ? paintUrl(`${id}-${at}`, 'hatch') : tone(at)}
                stroke={half ? tone(at) : undefined}
              />
            ))}
          </Pie>
          <Tooltip content={<Hint />} />
        </PieChart>
      </ResponsiveContainer>
      {half ? (
        <span className="pointer-events-none absolute inset-x-0 bottom-[14%] text-center font-serif text-title font-semibold tabular-nums">
          {num(whole)}
        </span>
      ) : null}
    </>
  );
}
