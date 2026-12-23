// MET Norway's forecast for a square of about a kilometre, asked for as seldom as its terms want:
// one request at a time, a reply kept until it expires, and a pause for everybody after a failure.
import { setTimeout as wait } from 'node:timers/promises';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { limits } from '../../config/limits.js';
import { HOUR_MS, SECOND_MS } from '../../config/time.js';
import { log } from '../../infra/log.js';
import { VERSION } from '../../infra/version.js';

const HOST = 'api.met.no';
const PATH = '/weatherapi/locationforecast/2.0/compact';

/// One hour of a forecast. `precipitation` is null for a step the source gives no next hour for.
export type Step = { at: number; temperature: number; precipitation: number | null };

type Reply = { steps: Step[]; downloadedAt: number; freshUntil: number; modified: string | null };

const body = z.object({
  properties: z.object({
    timeseries: z.array(
      z.object({
        time: z.string(),
        data: z.object({
          instant: z.object({ details: z.object({ air_temperature: z.number() }) }),
          next_1_hours: z
            .object({ details: z.object({ precipitation_amount: z.number() }) })
            .optional(),
        }),
      }),
    ),
  }),
});

/** The square a position is in, which is all of it the source is told. */
export function squareOf(lat: number, lon: number): string {
  /// Through a number and back, so that -0.001 and 0.001 are one square and not "-0.00" and "0.00".
  const cut = (degrees: number) => Number(degrees.toFixed(2)).toFixed(2);
  return `lat=${cut(lat)}&lon=${cut(lon)}`;
}

/**
 * The step holding a moment, by its time and never by its place in the list. A forecast that begins
 * after the moment answers with its first step when that is no further off than `ahead`.
 */
export function stepFor(steps: Step[], moment: number, ahead: number): Step | null {
  const holding = steps.find((step) => step.at <= moment && moment < step.at + HOUR_MS);
  if (holding) return holding;
  const [first] = steps;
  return first && first.at > moment && first.at - moment <= ahead ? first : null;
}

const CLOCK = {
  now: () => Date.now(),
  sleep: (ms: number, signal?: AbortSignal): Promise<unknown> => wait(ms, undefined, { signal }),
};

/// `asked` made a request, whatever came of it; `paused` and `full` made none.
export type Asked = 'asked' | 'paused' | 'full' | 'stopped';

export type Forecasts = ReturnType<typeof openForecasts>;

/** The source as one process uses it. Its cache, its pace and its pauses are shared by every caller. */
export function openForecasts({ now, sleep }: typeof CLOCK = CLOCK) {
  const { weather } = limits;
  // note: in memory, so a restart may ask for a square before it expires; a table is the upgrade.
  const replies = new Map<string, Reply>();
  let nextAt = 0;
  let pausedUntil = 0;
  /// Failures in a row of whatever kind: a source that is failing is not asked more often because
  /// it now fails differently.
  let failures = 0;
  let toldDeprecated = false;

  function pause(first: number, reason: string, status?: number, retryAfter = 0): void {
    const doubled = Math.min(first * 2 ** failures, weather.pauseMost);
    const length = Math.max(doubled, retryAfter);
    failures += 1;
    pausedUntil = now() + length;
    /// Never the error itself: it may quote the address asked for, which holds a position.
    log.warn(
      { host: HOST, status, reason, pauseSeconds: Math.round(length / SECOND_MS) },
      'weather source paused',
    );
  }

  const freshUntil = (res: Response): number => {
    const expires = Date.parse(res.headers.get('expires') ?? '') || 0;
    return Math.min(Math.max(expires, now() + weather.keep), now() + weather.keepMost);
  };

  function retryAfter(res: Response): number {
    const said = res.headers.get('retry-after') ?? '';
    if (/^\d+$/.test(said)) return Number(said) * SECOND_MS;
    return Math.max(0, (Date.parse(said) || 0) - now());
  }

  /// Room for one more square: the longest expired reply goes, and never one still in use, since
  /// dropping that would lead to asking for it again before it expires.
  function makeRoom(): boolean {
    if (replies.size < weather.squares) return true;
    const [oldest] = [...replies].sort(([, a], [, b]) => a.freshUntil - b.freshUntil);
    if (!oldest || oldest[1].freshUntil > now()) return false;
    return replies.delete(oldest[0]);
  }

  /** The steps for a square that need no request; null when it has to be asked for. */
  function known(square: string): Step[] | null {
    const reply = replies.get(square);
    return reply && reply.freshUntil > now() ? reply.steps : null;
  }

  /** One request for a square, after the gap. The caller asks only for a square that is not `known`. */
  async function ask(square: string, signal?: AbortSignal): Promise<Asked> {
    if (pausedUntil > now()) return 'paused';
    const had = replies.get(square);
    if (!had && !makeRoom()) return 'full';
    try {
      if (nextAt > now()) await sleep(nextAt - now(), signal);
    } catch {}
    if (signal?.aborted) return 'stopped';

    const old = had && now() - had.downloadedAt < weather.keepMost ? had : undefined;
    try {
      const res = await fetch(`https://${HOST}${PATH}?${square}`, {
        headers: {
          'user-agent': `Routly/${VERSION} ${env.weatherContact}`,
          ...(old?.modified ? { 'if-modified-since': old.modified } : {}),
        },
        signal: AbortSignal.timeout(weather.deadline),
      });
      await read(square, res, old);
    } catch (err) {
      const late = err instanceof Error && err.name === 'TimeoutError';
      pause(weather.pauseFailed, late ? 'timeout' : 'no readable reply');
    } finally {
      nextAt = now() + weather.gap;
    }
    return 'asked';
  }

  async function read(square: string, res: Response, old: Reply | undefined): Promise<void> {
    if (res.status === 304 && old) {
      old.freshUntil = freshUntil(res);
    } else if (res.status === 200 || res.status === 203) {
      if (res.status === 203 && !toldDeprecated) {
        toldDeprecated = true;
        log.warn({ host: HOST, status: 203 }, 'the weather product in use is deprecated');
      }
      const series = body.parse(await res.json()).properties.timeseries;
      const steps = series.map(
        ({ time, data }): Step => ({
          at: Date.parse(time),
          temperature: data.instant.details.air_temperature,
          precipitation: data.next_1_hours?.details.precipitation_amount ?? null,
        }),
      );
      replies.set(square, {
        steps: steps.filter((step) => step.at <= now() + weather.steps),
        downloadedAt: now(),
        freshUntil: freshUntil(res),
        modified: res.headers.get('last-modified'),
      });
    } else {
      await res.body?.cancel();
      if (res.status === 429) return pause(weather.pauseBusy, 'busy', 429, retryAfter(res));
      if (res.status === 403) return pause(weather.pauseMost, 'refused', 403, retryAfter(res));
      if (![400, 404, 422].includes(res.status))
        return pause(weather.pauseFailed, 'failed', res.status, retryAfter(res));
      /// The source has nothing for this square, which is an answer to keep like any other.
      const until = now() + weather.keep;
      replies.set(square, { steps: [], downloadedAt: now(), freshUntil: until, modified: null });
    }
    failures = 0;
  }

  return { now, known, ask };
}
