// The sensor on screen run over the unit's newest messages, as it would read if kept. Asked once
// the draft rests; only the newest question's answer shows, whatever order the answers come in.

import type {
  SensorBody,
  SensorPreview,
  SensorPreviewBody,
  SensorTone,
} from '@fleetsight-core/contract';
import { useEffect, useMemo, useState } from 'react';
import { ApiError } from '@/api/client';
import { SETTLE_MS } from '@/app/settle';
import { TONE_DOT, TONE_TEXT } from '@/components/domain/sensors/look';
import { EmptyState } from '@/components/ui/feedback';
import { atExact, clockExact } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { sensorApi } from './api';

/** A refusal is the server reading the draft and saying why not (400); anything else is a failure. */
type Answer<T> = { value: T } | { refused: string } | { failed: true };

/** `ask`, answering null for every question a later one has overtaken. */
export function latestWins<A, T>(ask: (question: A) => Promise<T>) {
  let newest = 0;
  return async (question: A): Promise<Answer<T> | null> => {
    newest += 1;
    const mine = newest;
    try {
      const value = await ask(question);
      return mine === newest ? { value } : null;
    } catch (e) {
      if (mine !== newest) return null;
      return e instanceof ApiError && e.status === 400 ? { refused: e.message } : { failed: true };
    }
  };
}

/** What to ask about, or null when nothing may be: the route needs `sensors.write`. */
export function previewOf<T extends { type: string; formula: string }>(
  mayWrite: boolean,
  body: T,
): T | null {
  return !mayWrite || body.type === 'system' || !body.formula.trim() ? null : body;
}

export type PreviewState = {
  /** The formula the answer is for; the field may have moved on since. */
  formula: string;
  points: SensorPreview['points'] | null;
  /** The server's reason for refusing that formula; a failure to ask is no refusal. */
  error: string | null;
};

/** Whether the formula on screen is to be sent: changed, and not refused as it stands. */
export function keepsFormula(formula: string, saved: string, preview: PreviewState | null) {
  const next = formula.trim();
  if (!next || next === saved) return false;
  return !(preview?.formula === next && preview.error !== null);
}

export function usePreview(unitId: string, body: SensorPreviewBody | null): PreviewState | null {
  const ask = useMemo(() => latestWins(sensorApi({ kind: 'unit', id: unitId }).preview), [unitId]);
  const [state, setState] = useState<PreviewState | null>(null);
  const key = body ? JSON.stringify(body) : '';
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key is the body, by value
  useEffect(() => {
    if (!body) return;
    let gone = false;
    const later = setTimeout(() => {
      void ask(body).then((got) => {
        if (!got || gone) return;
        const { formula } = body;
        if ('value' in got) setState({ formula, points: got.value.points, error: null });
        else setState({ formula, points: null, error: 'refused' in got ? got.refused : null });
      });
    }, SETTLE_MS);
    return () => {
      gone = true;
      clearTimeout(later);
    };
  }, [key, ask]);
  return body ? state : null;
}

/** The tone of the word a value read as: a digital word, or an interval's. */
function toneOf(
  sensor: Pick<SensorBody, 'digital' | 'intervals'>,
  state: string | null,
): SensorTone {
  if (state === null) return 'neutral';
  const words = [
    ...(sensor.digital ? [sensor.digital.on, sensor.digital.off] : []),
    ...(sensor.intervals ?? []),
  ];
  return words.find((w) => w.word === state)?.tone ?? 'neutral';
}

/** Newest first: the time, and what the value read as. */
export function PreviewList({
  sensor,
  points,
}: {
  sensor: Pick<SensorBody, 'digital' | 'intervals'>;
  points: SensorPreview['points'];
}) {
  if (points.length === 0) return <EmptyState title={m.common_empty_no_sensor_readings()} />;
  return (
    <ol className="grid px-2 py-2">
      {[...points].reverse().map((p, i) => {
        const tone = toneOf(sensor, p.state);
        return (
          <li
            // Two messages may share a second, so the time alone is no key; the list is never reordered.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            key={`${i}-${p.at}`}
            className="flex h-row items-center gap-2.5 rounded-md px-2 text-body"
            title={atExact(p.at)}
          >
            <span
              className={cn(
                'size-2 shrink-0 rounded-full',
                TONE_DOT[tone],
                tone === 'neutral' && 'invisible',
              )}
            />
            <span className="tabular-nums text-muted-foreground">{clockExact(p.at)}</span>
            <span
              className={cn(
                'ml-auto min-w-0 truncate tabular-nums',
                tone !== 'neutral' && TONE_TEXT[tone],
              )}
              title={p.state === null ? undefined : p.text}
            >
              {p.state ?? p.text}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
