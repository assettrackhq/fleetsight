// A template drawn small, before anyone takes it: where each card sits on the twelve columns and
// a schematic of what it draws. Nothing is fetched; the marks are the same for every template.

import type { ReactNode } from 'react';
import type { TemplateTile, ViewKind } from '@/api';
import { inkAt } from '@/charts/tones';

/** One grid row of the thumbnail in pixels; a number tile is two, so the heights read as sizes. */
const ROW = 9;

const INK = 'var(--ink, var(--chart-1))';
const FAINT = 'var(--muted-foreground)';

/// Every glyph is drawn in a 40 × 20 box and stretched to its tile, so a wide card gets a wide mark.
const GLYPH: Record<ViewKind, ReactNode> = {
  number: (
    <>
      <rect x="2" y="4" width="18" height="6" rx="1" fill={FAINT} opacity="0.7" />
      <rect x="2" y="13" width="10" height="2" rx="1" fill={FAINT} opacity="0.35" />
    </>
  ),
  spark: (
    <>
      <rect x="2" y="2" width="14" height="5" rx="1" fill={FAINT} opacity="0.7" />
      <polyline
        points="2,17 9,14 15,15 22,11 29,12 38,8"
        fill="none"
        stroke={INK}
        strokeWidth="1.5"
      />
    </>
  ),
  table: (
    <>
      {[3, 8, 13].map((y) => (
        <rect key={y} x="2" y={y} width="36" height="2.5" rx="1" fill={FAINT} opacity="0.35" />
      ))}
    </>
  ),
  bar: (
    <>
      {[
        [3, 30],
        [8, 22],
        [13, 14],
      ].map(([y, w]) => (
        <rect key={y} x="2" y={y} width={w} height="3.5" rx="1" fill={INK} />
      ))}
    </>
  ),
  column: (
    <>
      {[
        [3, 10],
        [11, 6],
        [19, 12],
        [27, 4],
        [35, 8],
      ].map(([x, y]) => (
        <rect key={x} x={x} y={y} width="4" height={18 - (y ?? 0)} rx="1" fill={INK} />
      ))}
    </>
  ),
  line: <polyline points="2,15 10,9 18,12 26,5 38,8" fill="none" stroke={INK} strokeWidth="1.5" />,
  area: (
    <>
      <polygon points="2,18 2,12 12,8 22,10 30,5 38,7 38,18" fill={INK} opacity="0.35" />
      <polygon points="2,18 2,15 12,13 22,14 30,11 38,12 38,18" fill={INK} opacity="0.7" />
    </>
  ),
  pie: (
    <>
      <circle cx="20" cy="10" r="7" fill={INK} opacity="0.35" />
      <path d="M20 10 L20 3 A7 7 0 0 1 26.7 12 Z" fill={INK} />
    </>
  ),
  stack: (
    <>
      {[
        [3, 8],
        [11, 5],
        [19, 10],
        [27, 4],
        [35, 7],
      ].map(([x, y]) => (
        <g key={x}>
          <rect x={x} y={y} width="4" height={(18 - (y ?? 0)) / 2} fill={INK} opacity="0.4" />
          <rect x={x} y={((y ?? 0) + 18) / 2} width="4" height={(18 - (y ?? 0)) / 2} fill={INK} />
        </g>
      ))}
    </>
  ),
  meter: (
    <>
      <rect x="2" y="8" width="22" height="4" fill={INK} />
      <rect x="24" y="8" width="14" height="4" fill={INK} opacity="0.35" />
    </>
  ),
  rank: (
    <>
      {[
        [3, 34],
        [8, 26],
        [13, 18],
      ].map(([y, w]) => (
        <g key={y}>
          <rect x="2" y={y} width="36" height="2.5" rx="1" fill={FAINT} opacity="0.2" />
          <rect x="2" y={y} width={w} height="2.5" rx="1" fill={INK} />
        </g>
      ))}
    </>
  ),
  spread: (
    <>
      <line x1="4" y1="10" x2="36" y2="10" stroke={FAINT} strokeWidth="1" />
      {[8, 14, 17, 22, 30].map((x) => (
        <circle key={x} cx={x} cy="10" r="1.8" fill={INK} />
      ))}
    </>
  ),
  grid: (
    <>
      {Array.from({ length: 18 }, (_, at) => at).map((at) => (
        <rect
          key={`cell${at}`}
          x={2 + (at % 6) * 6.2}
          y={2 + Math.floor(at / 6) * 5.8}
          width="5.4"
          height="5"
          rx="0.8"
          fill={INK}
          opacity={0.15 + ((at * 7) % 10) / 12}
        />
      ))}
    </>
  ),
  calendar: (
    <>
      {Array.from({ length: 21 }, (_, at) => at).map((at) => (
        <rect
          key={`cell${at}`}
          x={2 + (at % 7) * 5.3}
          y={2 + Math.floor(at / 7) * 5.8}
          width="4.6"
          height="5"
          rx="0.8"
          fill={INK}
          opacity={0.12 + ((at * 5) % 9) / 11}
        />
      ))}
    </>
  ),
  delta: (
    <>
      {[
        [3, 24, 30],
        [8, 18, 14],
        [13, 28, 20],
      ].map(([y, was, now]) => (
        <g key={y}>
          <rect x="2" y={y} width={was} height="3.5" rx="1" fill={INK} opacity="0.3" />
          <rect x="2" y={(y ?? 0) + 1} width={now} height="1.5" fill={INK} />
        </g>
      ))}
    </>
  ),
  lanes: (
    <>
      {[
        [
          3,
          [
            [4, 9],
            [17, 6],
            [27, 10],
          ],
        ],
        [
          9,
          [
            [2, 14],
            [22, 12],
          ],
        ],
        [
          15,
          [
            [8, 5],
            [16, 18],
          ],
        ],
      ].map(([y, spans]) => (
        <g key={String(y)}>
          <rect x="2" y={Number(y)} width="36" height="3" rx="0.8" fill={FAINT} opacity="0.15" />
          {(spans as number[][]).map(([x, w], at) => (
            <rect
              key={x}
              x={x}
              y={Number(y)}
              width={w}
              height="3"
              rx="0.8"
              fill={at % 2 ? 'var(--chart-4)' : INK}
            />
          ))}
        </g>
      ))}
    </>
  ),
  uptime: (
    <>
      {[3, 8, 13].map((y, row) => (
        <g key={y}>
          <rect x="2" y={y} width="8" height="3" rx="0.8" fill={FAINT} opacity="0.3" />
          {[0, 1, 2, 3, 4, 5, 6].map((day) => (
            <rect
              key={day}
              x={13 + day * 3.6}
              y={y}
              width="3"
              height="3"
              rx="0.6"
              fill={INK}
              opacity={row === 2 && day > 3 ? 0.15 : 1}
            />
          ))}
        </g>
      ))}
    </>
  ),
  text: (
    <>
      {[4, 9, 14].map((y, at) => (
        <rect
          key={y}
          x="2"
          y={y}
          width={at === 2 ? 20 : 34}
          height="2"
          rx="1"
          fill={FAINT}
          opacity="0.35"
        />
      ))}
    </>
  ),
};

/** The template's cards on a miniature grid, each with the mark of the view it draws. */
export function Thumbnail({ tiles }: { tiles: TemplateTile[] }) {
  const rows = Math.max(1, ...tiles.map((one) => one.y + one.h));
  return (
    <div
      aria-hidden
      className="grid grid-cols-12 gap-0.5 rounded-md bg-muted p-1"
      style={{ gridTemplateRows: `repeat(${rows}, ${ROW}px)` }}
    >
      {tiles.map((one, index) => (
        <div
          key={`${one.x}-${one.y}`}
          className="overflow-hidden rounded-(--radius-inner) bg-card p-0.5 ring-1 ring-border/60"
          style={{
            gridColumn: `${one.x + 1} / span ${one.w}`,
            gridRow: `${one.y + 1} / span ${one.h}`,
            ...inkAt(index),
          }}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 40 20"
            preserveAspectRatio={one.kind === 'pie' ? 'xMidYMid meet' : 'none'}
            className="size-full"
          >
            {GLYPH[one.kind]}
          </svg>
        </div>
      ))}
    </div>
  );
}
