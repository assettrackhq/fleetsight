// The weather an event happened in: found once, soon after the event arrives, and kept on its row.
// Nothing that reads an event asks the source, so an event says the same thing years later.
import { type EventWeather, WEATHER_CREDITS } from '@routly/contract';
import { and, asc, between, inArray, isNull, ne, or } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { type Event, event } from '../../db/schema.js';
import { log } from '../../infra/log.js';
import { type Forecasts, openForecasts, type Step, squareOf, stepFor } from './forecast.js';

type Kept = Pick<
  Event,
  'weatherAt' | 'temperatureC' | 'precipitationMm' | 'iceRisk' | 'weatherSource'
>;

/** An event row with its weather columns as the one object an answer carries, or null. */
export function withWeather<T extends Kept>(
  row: T,
): Omit<T, keyof Kept> & { weather: (Omit<EventWeather, 'at'> & { at: string }) | null } {
  const { weatherAt, temperatureC, precipitationMm, iceRisk, weatherSource, ...rest } = row;
  /// The five are written together, so one missing is none known.
  const known =
    weatherAt !== null &&
    temperatureC !== null &&
    precipitationMm !== null &&
    iceRisk !== null &&
    weatherSource !== null;
  return {
    ...rest,
    weather: known
      ? {
          at: weatherAt.toISOString(),
          temperature: temperatureC,
          precipitation: precipitationMm,
          iceRisk,
          credit: WEATHER_CREDITS[weatherSource],
        }
      : null,
  };
}

/** Whether ice was likely: near freezing, with something falling to freeze. */
export function iceRiskOf(temperatureC: number, precipitationMm: number): boolean {
  const { iceMinC, iceMaxC, iceLeastMm } = limits.weather;
  return temperatureC >= iceMinC && temperatureC <= iceMaxC && precipitationMm >= iceLeastMm;
}

type Waiting = { id: string; at: number };

async function keep(waiting: Waiting[], steps: Step[]): Promise<number> {
  const byStep = new Map<Step, string[]>();
  for (const { id, at } of waiting) {
    const step = stepFor(steps, at, limits.weather.cutoff);
    if (step?.precipitation != null) byStep.set(step, [...(byStep.get(step) ?? []), id]);
  }
  let kept = 0;
  for (const [step, ids] of byStep) {
    const precipitationMm = step.precipitation as number;
    await db
      .update(event)
      .set({
        weatherAt: new Date(step.at),
        temperatureC: step.temperature,
        precipitationMm,
        iceRisk: iceRiskOf(step.temperature, precipitationMm),
        weatherSource: 'met-norway',
      })
      .where(and(inArray(event.id, ids), isNull(event.weatherAt)));
    kept += ids.length;
  }
  return kept;
}

/// One for the process: every organisation shares its cache, its pace and its pauses.
const shared = openForecasts();

/**
 * One run for the current organisation: the events still inside the cutoff get their weather, first
 * from the replies already held, then from at most `perRun` requests. What is left waits for the
 * next run.
 */
export async function fillWeather(signal?: AbortSignal, source: Forecasts = shared) {
  const { cutoff, queue, perRun } = limits.weather;
  if (!env.weatherContact) return { kept: 0, asked: 0, left: 0 };
  const now = source.now();
  const rows = await db
    .select({ id: event.id, lat: event.lat, lon: event.lon, at: event.occurredAt })
    .from(event)
    .where(
      and(
        isNull(event.weatherAt),
        /// An event stamped ahead of the clock waits until its moment has come.
        between(event.occurredAt, new Date(now - cutoff), new Date(now)),
        /// Where reports place an event too: a fix on the globe, and not the 0, 0 of a camera
        /// without one.
        between(event.lat, -90, 90),
        between(event.lon, -180, 180),
        or(ne(event.lat, 0), ne(event.lon, 0)),
      ),
    )
    .orderBy(asc(event.occurredAt))
    .limit(queue);

  const squares = new Map<string, Waiting[]>();
  for (const { id, lat, lon, at } of rows) {
    const square = squareOf(lat as number, lon as number);
    squares.set(square, [...(squares.get(square) ?? []), { id, at: at.getTime() }]);
  }

  let kept = 0;
  for (const [square, waiting] of squares) {
    const steps = source.known(square);
    if (!steps) continue;
    kept += await keep(waiting, steps);
    squares.delete(square);
  }
  let asked = 0;
  for (const [square, waiting] of squares) {
    if (asked >= perRun) break;
    const did = await source.ask(square, signal);
    if (did === 'paused' || did === 'stopped') break;
    /// No room for a new square, but one further on may be a refresh of a square already held.
    if (did === 'full') continue;
    asked += 1;
    kept += await keep(waiting, source.known(square) ?? []);
    squares.delete(square);
  }
  const left = [...squares.values()].reduce((sum, waiting) => sum + waiting.length, 0);
  if (asked > 0) log.info({ kept, asked, left }, 'weather');
  return { kept, asked, left };
}
