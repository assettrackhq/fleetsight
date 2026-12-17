// The two charts the Charts card draws above its rows: a line and a column chart made of the real
// chart parts, so every switch below them changes what is on screen and not a picture of it.

import { useId } from 'react';
import { BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { litPeak, PEAK_ROOM, paintedBars } from '@/charts/bars';
import { useLook } from '@/charts/look';
import { AXIS, Curve, gridOf, Hint } from '@/charts/parts';
import { Paint, useStyle } from '@/charts/style';
import { TONES } from '@/charts/tones';
import { m } from '@/paraglide/messages.js';

/** Enough buckets for a line to have a shape, and a dip to show what the join does to it. */
const LINE = [12, 19, 14, 27, 22, 31, 24, 38].map((value, at) => ({
  label: m.settings_text_sample_day({ n: at + 1 }),
  value,
  shown: String(value),
}));

const COLUMNS = [9, 16, 24, 31, 22, 14, 27].map((value, at) => ({
  label: m.settings_text_sample_day({ n: at + 1 }),
  value,
  shown: String(value),
}));

function Columns() {
  const look = useLook();
  const style = useStyle();
  const id = useId();
  const top = litPeak(style, COLUMNS, look.labels) ? PEAK_ROOM.top : 14;
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={COLUMNS} margin={{ top, right: 8, bottom: 0, left: 0 }}>
        <defs>
          <Paint id={id} style={style} />
        </defs>
        {look.grid ? <CartesianGrid vertical={false} {...gridOf(style)} /> : null}
        <XAxis dataKey="label" interval={0} {...AXIS} />
        <YAxis width={28} allowDecimals={false} {...AXIS} />
        <Tooltip content={<Hint />} cursor={{ fill: 'var(--muted)' }} />
        {paintedBars({ style, id, rows: COLUMNS, labels: look.labels, most: 32 })}
      </BarChart>
    </ResponsiveContainer>
  );
}

export function ChartSample() {
  return (
    <div className="space-y-4 border-b border-border p-4">
      <div className="grid gap-4 md:grid-cols-2">
        <figure className="space-y-2">
          <figcaption className="text-label text-muted-foreground">
            {m.settings_text_sample_line()}
          </figcaption>
          <div className="h-44">
            <Curve rows={LINE} />
          </div>
        </figure>
        <figure className="space-y-2">
          <figcaption className="text-label text-muted-foreground">
            {m.settings_text_sample_columns()}
          </figcaption>
          <div className="h-44">
            <Columns />
          </div>
        </figure>
      </div>
      <ul className="flex gap-1.5">
        {TONES.map((tone, at) => (
          <li
            key={tone}
            className="h-2 flex-1 rounded-full"
            style={{ background: tone }}
            aria-label={m.settings_tip_series({ n: at + 1 })}
          />
        ))}
      </ul>
    </div>
  );
}
