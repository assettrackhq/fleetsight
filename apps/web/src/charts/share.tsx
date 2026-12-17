// A whole split into its parts, drawn the reader's way: a donut, a waffle of a hundred cells, a half
// dial, or rings one inside the other. The legend beside it is the same in every style.

import { useId } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import type { ReportResult } from '@/api';
import { num } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { Hint, Nothing } from './parts';
import { SLICES_MOST, type Slice, sliced } from './rows';
import { type ChartStyle, INK, mix, Paint, paintUrl, useStyle } from './style';
import { TONES } from './tones';

const tone = (at: number) => TONES[at % TONES.length] ?? INK;
const percent = (one: Slice, whole: number) => Math.round((one.value / whole) * 100);

/// A waffle is a hundred cells, so a cell is a percent and the count is the answer.
const WAFFLE = 100;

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
  /// Five slices and a remainder: a pie of twenty is a colour chart, not an answer.
  const head = all.slice(0, SLICES_MOST);
  const rest = all.slice(SLICES_MOST).reduce((sum, one) => sum + one.value, 0);
  const slices =
    rest > 0 ? [...head, { label: m.kit_term_everything_else(), value: rest, shown: '' }] : head;
  const parts = keyed(slices);
  const whole = slices.reduce((sum, one) => sum + one.value, 0) || 1;

  return (
    <div className="flex h-full min-h-0 items-center gap-3">
      <div
        className={cn(
          'relative h-full min-h-0 shrink-0',
          style === 'segments' ? 'aspect-square max-w-40' : 'w-2/5 max-w-44',
        )}
      >
        {style === 'segments' ? (
          <Waffle slices={parts} whole={whole} />
        ) : style === 'neon' ? (
          <Rings slices={parts} whole={whole} />
        ) : (
          <Donut slices={parts} style={style} whole={whole} />
        )}
      </div>
      {/* The legend is the slice labels: identity is never colour alone. */}
      <ul className="min-w-0 flex-1 space-y-1 overflow-auto text-label">
        {parts.map((slice, index) => (
          <li key={slice.key} className="flex items-center gap-1.5">
            <span
              className={cn(
                'size-2 shrink-0',
                style === 'segments' ? 'rounded-[2px]' : 'rounded-full',
              )}
              style={{ background: tone(index) }}
            />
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
 * hues, which still tells them apart on a greyscale print. Every style but the plain one writes the
 * whole in the middle.
 */
function Donut({ slices, style, whole }: { slices: Part[]; style: ChartStyle; whole: number }) {
  const id = useId();
  const half = style === 'hatch';
  const soft = style === 'gradient';
  return (
    <>
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <defs>
            {slices.map((slice, at) => (
              <Paint key={slice.key} id={`${id}-${at}`} style={style} ink={tone(at)} />
            ))}
          </defs>
          <Pie
            data={slices}
            dataKey="value"
            nameKey="label"
            cy={half ? '78%' : '50%'}
            innerRadius={half ? '62%' : soft ? '70%' : '58%'}
            outerRadius="100%"
            startAngle={half ? 180 : 90}
            endAngle={half ? 0 : -270}
            // The surface gap between neighbours, so two close hues never touch.
            paddingAngle={soft ? 3 : 2}
            cornerRadius={soft ? 6 : 0}
            stroke={half ? undefined : 'var(--card)'}
            strokeWidth={half ? 1 : soft ? 0 : 2}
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
      {style === 'plain' ? null : (
        <span
          className={cn(
            'pointer-events-none absolute inset-x-0 text-center font-semibold tabular-nums',
            half ? 'bottom-[14%] font-serif text-title' : 'top-1/2 -translate-y-1/2 text-title',
          )}
        >
          {num(whole)}
        </span>
      )}
    </>
  );
}

/** A hundred cells filled part by part: a share read as a count, which an angle never is. */
function Waffle({ slices, whole }: { slices: Part[]; whole: number }) {
  /// Each part takes its floor; the leftover cells go to the largest remainders, so the cells add up.
  const counts = slices.map((one) => Math.floor((one.value / whole) * WAFFLE));
  let left = WAFFLE - counts.reduce((sum, one) => sum + one, 0);
  const order = slices
    .map((one, at) => ({ at, rest: (one.value / whole) * WAFFLE - (counts[at] ?? 0) }))
    .sort((a, b) => b.rest - a.rest);
  for (const { at } of order) {
    if (left <= 0) break;
    counts[at] = (counts[at] ?? 0) + 1;
    left -= 1;
  }
  const cells = counts.flatMap((count, at) => Array.from({ length: count }, () => at));
  return (
    <div className="grid h-full grid-cols-10 content-center gap-[2px]">
      {Array.from({ length: WAFFLE }, (_, at) => {
        const part = cells[at];
        return (
          <span
            // A cell is its place in the grid, so that is its key.
            // biome-ignore lint/suspicious/noArrayIndexKey: the grid never reorders.
            key={at}
            className="aspect-square rounded-[2px]"
            style={{ background: part === undefined ? 'var(--muted)' : tone(part) }}
            title={part === undefined ? undefined : slices[part]?.label}
          />
        );
      })}
    </div>
  );
}

/// The rings' box, in its own units: each ring a stroke this wide with this gap to the next.
const RING = { box: 100, width: 5, gap: 3 };

/** Each part as a ring of its own, outermost the largest, glowing on a dark card. */
function Rings({ slices, whole }: { slices: Part[]; whole: number }) {
  const id = useId();
  const centre = RING.box / 2;
  return (
    <svg
      viewBox={`0 0 ${RING.box} ${RING.box}`}
      className="size-full"
      role="img"
      aria-label={slices.map((one) => `${one.label} ${percent(one, whole)}%`).join(', ')}
    >
      <defs>
        <filter id={`${id}-glow`} x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation={1.6} result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      {slices.map((slice, at) => {
        const r = centre - RING.width / 2 - 2 - at * (RING.width + RING.gap);
        if (r < RING.width) return null;
        const round = 2 * Math.PI * r;
        const length = (slice.value / whole) * round;
        return (
          <g key={slice.key} transform={`rotate(-90 ${centre} ${centre})`}>
            <title>{`${slice.label} · ${percent(slice, whole)}%`}</title>
            <circle
              cx={centre}
              cy={centre}
              r={r}
              fill="none"
              stroke={mix(tone(at), 14)}
              strokeWidth={RING.width}
            />
            <circle
              cx={centre}
              cy={centre}
              r={r}
              fill="none"
              stroke={tone(at)}
              strokeWidth={RING.width}
              strokeLinecap="round"
              strokeDasharray={`${length} ${round}`}
              filter={`url(#${id}-glow)`}
            />
          </g>
        );
      })}
    </svg>
  );
}
