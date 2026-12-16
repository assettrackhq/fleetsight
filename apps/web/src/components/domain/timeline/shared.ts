import { SECOND_MS } from '@fleetsight-core/contract';
import { TONES } from '@/charts/tones';
import type { Tone } from '@/components/ui/tone';
import type { Codec } from '@/lib/persist';

export type Span = { from: number; to: number };

/** The window may not shrink below this, or a zoom would leave nothing to read. */
export const MIN_WINDOW_MS = 10 * SECOND_MS;

/** A charted sensor and its hue: the hue stays with the sensor when another is taken off. */
export type Picked = { key: string; slot: number };

export const pickedFrom = (raw: string): Picked[] =>
  raw
    .split(',')
    .map((part) => part.split(':'))
    .filter(([key]) => key)
    .map(([key, slot], i) => ({ key: key ?? '', slot: Number(slot ?? i) % TONES.length }));
export const pickedTo = (picked: Picked[]) => picked.map((p) => `${p.key}:${p.slot}`).join(',');
export const pickedCodec: Codec<Picked[]> = { decode: pickedFrom, encode: pickedTo };

/** An event on the time axis, in its level's tone; the one the footage is of is `current`. */
export type Mark = { at: number; label: string; tone?: Tone; current?: boolean };

export const MARK_BG: Record<Tone, string> = {
  neutral: 'bg-muted-foreground',
  info: 'bg-info',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  accent: 'bg-accent',
};
export const MARK_STROKE: Record<Tone, string> = {
  neutral: 'stroke-muted-foreground',
  info: 'stroke-info',
  success: 'stroke-success',
  warning: 'stroke-warning',
  danger: 'stroke-danger',
  accent: 'stroke-accent',
};
