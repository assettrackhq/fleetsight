// The sensor on screen run over the unit's newest messages, as it would read if kept. Asked once
// the draft rests; only the newest question's answer shows, whatever order the answers come in.

import type {
  SensorBody,
  SensorDef,
  SensorPreview,
  SensorPreviewBody,
  SensorTone,
} from '@routly/contract';
import { useEffect, useMemo, useState } from 'react';
import { ApiError } from '@/api/client';
import { SETTLE_MS } from '@/app/settle';
import { TONE_DOT, TONE_TEXT } from '@/components/domain/sensors/look';
import { EmptyState } from '@/components/ui/feedback';
import { previewSensorText } from '@/domain/measure';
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

/** A definition as a preview request: an existing sensor keeps `id` but not its `template`. */
export function previewBody(
  sensor: SensorBody | (Omit<SensorDef, 'type'> & { type: SensorBody['type'] }),
): SensorPreviewBody {
  if (!('template' in sensor)) return sensor;
  const { template: _template, ...own } = sensor;
  return own;
}

/** The formula on screen stays what it was if a refusal answers after newer text was typed. */
export function revertedFormula(current: string, attempted: string, confirmed: string) {
  return current.trim() === attempted ? confirmed : current;
}

export type PreviewState = {
  /** The request body and unit the answer is for; the field may have moved on since. */
  key: string;
  unitId: string;
  formula: string;
  points: SensorPreview['points'] | null;
  /** The server's reason for refusing that formula; a failure to ask is no refusal. */
  error: string | null;
};

/** An answer only while it is still for the body and unit on screen. */
export function previewFor(state: PreviewState | null, unitId: string, key: string) {
  return state && state.unitId === unitId && state.key === key ? state : null;
}

/**
 * `answered` is the answer for exactly this body, and the only one whose refusal is shown. `last`
 * is the unit's newest answer, shown while the next one is on its way.
 */
export function previewView(state: PreviewState | null, unitId: string, key: string) {
  return {
    answered: key ? previewFor(state, unitId, key) : null,
    last: key && state?.unitId === unitId ? state : null,
  };
}

/** Whether the formula on screen is to be sent: changed, and not refused as it stands. */
export function keepsFormula(
  formula: string,
  saved: string,
  preview: Pick<PreviewState, 'formula' | 'error'> | null,
) {
  const next = formula.trim();
  if (!next || next === saved) return false;
  return !(preview?.formula === next && preview.error !== null);
}

export function usePreview(unitId: string, body: SensorPreviewBody | null) {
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
        if ('value' in got)
          setState({ key, unitId, formula, points: got.value.points, error: null });
        else
          setState({
            key,
            unitId,
            formula,
            points: null,
            error: 'refused' in got ? got.refused : null,
          });
      });
    }, SETTLE_MS);
    return () => {
      gone = true;
      clearTimeout(later);
    };
  }, [key, ask]);
  return previewView(state, unitId, key);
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
  sensor: Pick<SensorBody, 'digital' | 'intervals' | 'unit' | 'type'>;
  points: SensorPreview['points'];
}) {
  if (points.length === 0) return <EmptyState title={m.common_empty_no_sensor_readings()} />;
  return (
    <ol className="grid px-2 py-2">
      {[...points].reverse().map((p, i) => {
        const tone = toneOf(sensor, p.state);
        const text = previewSensorText(p.value, sensor.unit ?? '', p.text, sensor.type);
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
              title={p.state === null ? undefined : text}
            >
              {p.state ?? text}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
