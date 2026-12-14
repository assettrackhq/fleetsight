// The sensor on screen run over the unit's newest messages, as it would read if kept. Asked once
// the draft rests; only the newest question's answer shows, whatever order the answers come in.

import type {
  SensorBody,
  SensorPreview,
  SensorPreviewBody,
  SensorTone,
} from '@fleetsight-core/contract';
import { useEffect, useMemo, useState } from 'react';
import { SETTLE_MS } from '@/app/settle';
import { TONE_DOT, TONE_TEXT } from '@/components/domain/sensors/look';
import { EmptyState } from '@/components/ui/feedback';
import { atExact, clockExact } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { sensorApi } from './api';

type Answer<T> = { value: T } | { error: string };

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
      return mine === newest ? { error: (e as Error).message } : null;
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
  error: string | null;
};

export function usePreview(unitId: string, body: SensorPreviewBody | null): PreviewState | null {
  const ask = useMemo(() => latestWins(sensorApi(unitId).preview), [unitId]);
  const [state, setState] = useState<PreviewState | null>(null);
  const key = body ? JSON.stringify(body) : '';
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key is the body, by value
  useEffect(() => {
    if (!body) return;
    let gone = false;
    const later = setTimeout(() => {
      void ask(body).then((got) => {
        if (!got || gone) return;
        setState(
          'value' in got
            ? { formula: body.formula, points: got.value.points, error: null }
            : { formula: body.formula, points: null, error: got.error },
        );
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
      {[...points].reverse().map((p) => {
        const tone = toneOf(sensor, p.state);
        return (
          <li
            key={p.at}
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
            >
              {p.state ?? p.text}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
