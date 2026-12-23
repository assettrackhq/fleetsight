// The weather of new events, against a stand-in for MET Norway and a clock the test moves: what is
// asked, how often, and what is kept.
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { env } = await import('../../config/env.js');
const { limits } = await import('../../config/limits.js');
const { HOUR_MS, MINUTE_MS, SECOND_MS } = await import('../../config/time.js');
const { db } = await import('../../db/client.js');
const { asOwner, currentOrg, withOrg } = await import('../../db/org.js');
const { event, organization } = await import('../../db/schema.js');
const { log } = await import('../../infra/log.js');
const { openForecasts } = await import('./forecast.js');
const { fillWeather, iceRiskOf } = await import('./weather.js');

await asOwner(() => db.insert(organization).values({ id: 'other', name: 'Other' }));

const CONTACT = 'ops@fleet.se';
const NOON = Date.parse('2026-12-23T12:00:00Z');
const YARD = { lat: 57.7089, lon: 11.9746 };
const weather = limits.weather as { perRun: number; squares: number };
const was = { ...weather };
const settings = env as { weatherContact: string };

let now = NOON;
let source = openForecasts();
type Call = { url: string; headers: Record<string, string>; at: number };
let calls: Call[] = [];
let answer: (call: Call) => Response | Promise<Response>;
const warn = vi.spyOn(log, 'warn');

const iso = (ms: number) => new Date(ms).toISOString();
const http = (ms: number) => new Date(ms).toUTCString();

/// A day of hours from `start`. The hour is in the temperature, so a value says which step it is.
const forecast = (start: number, headers: Record<string, string> = {}, status = 200) =>
  new Response(
    JSON.stringify({
      properties: {
        timeseries: Array.from({ length: 24 }, (_, i) => ({
          time: iso(start + i * HOUR_MS),
          data: {
            instant: { details: { air_temperature: new Date(start + i * HOUR_MS).getUTCHours() } },
            next_1_hours: { details: { precipitation_amount: 0.4 } },
          },
        })),
      },
    }),
    { status, headers },
  );

const restart = () => {
  source = openForecasts({
    now: () => now,
    sleep: async (ms) => {
      now += ms;
    },
  });
};
const run = (signal?: AbortSignal) => fillWeather(signal, source);
const minutes = (n: number) => n * MINUTE_MS;

let made = 0;
async function add(ago: number, at: { lat: number | null; lon: number | null } = YARD) {
  made += 1;
  const id = `ev-${made}`;
  await db.insert(event).values({
    id,
    key: id,
    ident: 'cam-1',
    type: 'harsh_brake',
    occurredAt: new Date(now - ago),
    receivedAt: new Date(now),
    ...at,
  });
  return id;
}
/// `n` events, each in a square of its own.
const spread = async (n: number, from = 0) => {
  for (let i = 0; i < n; i++) await add(minutes(5), { lat: 50 + (from + i) / 10, lon: 10 });
};
const kept = async (id: string) => (await db.select().from(event).where(eq(event.id, id)))[0]!;

beforeEach(async () => {
  await db.delete(event);
  now = NOON + minutes(50);
  calls = [];
  settings.weatherContact = CONTACT;
  Object.assign(weather, was);
  warn.mockClear();
  restart();
  answer = () => forecast(NOON - 3 * HOUR_MS);
  vi.stubGlobal('fetch', async (url: string, init: { headers: Record<string, string> }) => {
    const call = { url, headers: init.headers, at: now };
    calls.push(call);
    return answer(call);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('what an event keeps', () => {
  it('is the hour it happened in, not the hour it arrived in', async () => {
    now = NOON + minutes(20);
    const late = await add(minutes(40));
    await run();
    expect(await kept(late)).toMatchObject({
      weatherAt: new Date(NOON - HOUR_MS),
      temperatureC: 11,
      precipitationMm: 0.4,
      iceRisk: false,
      weatherSource: 'met-norway',
    });
  });

  it('is the first hour of a forecast that begins just after it', async () => {
    now = NOON + minutes(20);
    answer = () => forecast(NOON);
    const id = await add(minutes(40));
    await run();
    expect((await kept(id)).weatherAt).toEqual(new Date(NOON));
  });

  it('is nothing for an hour the source gives no precipitation for', async () => {
    const step = {
      time: iso(NOON),
      data: { instant: { details: { air_temperature: 1 } } },
    };
    answer = () => Response.json({ properties: { timeseries: [step] } });
    const id = await add(minutes(5));
    await run();
    expect((await kept(id)).weatherAt).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('is written once: a second run asks nothing and changes nothing', async () => {
    const id = await add(minutes(5));
    await run();
    const first = await kept(id);
    restart();
    answer = () => forecast(NOON - 10 * HOUR_MS);
    await run();
    expect(calls).toHaveLength(1);
    expect(await kept(id)).toEqual(first);
  });

  it('has the ice-risk flag on each side of every threshold', () => {
    const { iceMinC, iceMaxC, iceLeastMm } = limits.weather;
    expect(iceRiskOf(iceMinC, iceLeastMm)).toBe(true);
    expect(iceRiskOf(iceMaxC, iceLeastMm)).toBe(true);
    expect(iceRiskOf(iceMinC - 0.1, iceLeastMm)).toBe(false);
    expect(iceRiskOf(iceMaxC + 0.1, iceLeastMm)).toBe(false);
    expect(iceRiskOf(0, iceLeastMm - 0.01)).toBe(false);
  });
});

describe('what is never asked for', () => {
  it('is an event past the cutoff, ahead of the clock or without a usable position', async () => {
    await add(limits.weather.cutoff + SECOND_MS);
    await add(-minutes(5));
    await add(minutes(5), { lat: null, lon: null });
    await add(minutes(5), { lat: 0, lon: 0 });
    await add(minutes(5), { lat: 91, lon: 12 });
    await add(minutes(5), { lat: 57, lon: -181 });
    expect(await run()).toEqual({ kept: 0, asked: 0, left: 0 });
    expect(calls).toEqual([]);
  });

  it('is anything at all while no contact is set', async () => {
    settings.weatherContact = '';
    await add(minutes(5));
    await run();
    expect(calls).toEqual([]);
  });
});

describe('switching it on', () => {
  it('fills the events already stored back to the cutoff, and sends no position from before it', async () => {
    settings.weatherContact = '';
    const { cutoff } = limits.weather;
    const edge = await add(cutoff, { lat: 57.1, lon: 11.1 });
    const older = await add(cutoff + SECOND_MS, { lat: 58.2, lon: 12.2 });
    await run();
    expect(calls).toEqual([]);

    settings.weatherContact = CONTACT;
    expect(await run()).toEqual({ kept: 1, asked: 1, left: 0 });
    expect((await kept(edge)).weatherAt).not.toBeNull();
    expect((await kept(older)).weatherAt).toBeNull();
    expect(calls.map((call) => new URL(call.url).search)).toEqual(['?lat=57.10&lon=11.10']);
  });
});

describe('the traffic', () => {
  it('is one request for a square, whoever has events in it, and names only the square', async () => {
    const here = currentOrg();
    await add(minutes(5));
    await add(minutes(9), { lat: 57.7091, lon: 11.9702 });
    await run();
    expect(here).not.toBe('other');
    const theirs = await withOrg('other', async () => {
      const id = await add(minutes(5));
      await run();
      return kept(id);
    });
    expect(theirs.weatherAt).not.toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(
      'https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=57.71&lon=11.97',
    );
    expect(calls[0]!.headers['user-agent']).toMatch(/^Routly\/\d+\.\d+\.\d+ ops@fleet\.se$/);
    await withOrg('other', () => db.delete(event));
  });

  it('keeps the gap between requests and the cap of a run, across organisations', async () => {
    weather.perRun = 3;
    await spread(5);
    expect(await run()).toEqual({ kept: 3, asked: 3, left: 2 });
    await withOrg('other', async () => {
      await spread(1, 40);
      expect((await run()).asked).toBe(1);
      await db.delete(event);
    });
    expect(calls).toHaveLength(4);
    for (const [i, call] of calls.slice(1).entries())
      expect(call.at - calls[i]!.at).toBeGreaterThanOrEqual(limits.weather.gap);
    expect(await run()).toEqual({ kept: 2, asked: 2, left: 0 });
  });

  it('ends between two requests when the server stops', async () => {
    await spread(3);
    const stopping = new AbortController();
    answer = () => {
      stopping.abort();
      return forecast(NOON);
    };
    expect((await run(stopping.signal)).asked).toBe(1);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('a reply', () => {
  /// The moment the square is asked for again, looked for a minute at a time.
  async function lifetime(): Promise<number> {
    await add(minutes(5));
    await run();
    const [first] = calls;
    for (let waited = 10; waited <= 26 * 60; waited += 10) {
      now = first!.at + minutes(waited);
      if (source.known('lat=57.71&lon=11.97') === null) return waited;
    }
    return Number.POSITIVE_INFINITY;
  }

  it.each([
    ['a normal', () => http(now + 5 * HOUR_MS), 5 * 60],
    ['a missing', () => undefined, 180],
    ['an unreadable', () => 'soon', 180],
    ['a past', () => http(now - HOUR_MS), 180],
    ['a far', () => http(now + 90 * HOUR_MS), 24 * 60],
  ])('lives by %s Expires', async (_, expires, expected) => {
    const said = expires();
    answer = () => forecast(NOON, said ? { expires: said } : {});
    /// An HTTP date has no fractions of a second, so the end may fall a step early, never late.
    expect(Math.abs((await lifetime()) - expected)).toBeLessThanOrEqual(10);
  });

  it('is renewed with If-Modified-Since, and asked for whole once a day old', async () => {
    const modified = http(NOON);
    answer = () => forecast(NOON, { 'last-modified': modified });
    await add(minutes(5));
    await run();
    expect(calls[0]!.headers['if-modified-since']).toBeUndefined();

    now += 4 * HOUR_MS;
    answer = () => new Response(null, { status: 304 });
    const id = await add(minutes(5));
    await run();
    expect(calls[1]!.headers['if-modified-since']).toBe(modified);
    expect((await kept(id)).weatherAt).toEqual(new Date(NOON + 4 * HOUR_MS));
    await add(minutes(5));
    await run();
    expect(calls).toHaveLength(2);

    now += 24 * HOUR_MS;
    answer = () => forecast(now - HOUR_MS);
    await add(minutes(5));
    await run();
    expect(calls[2]!.headers['if-modified-since']).toBeUndefined();
  });

  it('that says "nothing here" is kept too', async () => {
    answer = () => new Response(null, { status: 422 });
    await add(minutes(5));
    await run();
    await run();
    expect(calls).toHaveLength(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it('in use is never dropped for a new square, and an expired one is', async () => {
    weather.squares = 2;
    await spread(3);
    expect(await run()).toEqual({ kept: 2, asked: 2, left: 1 });
    expect((await run()).asked).toBe(0);
    now += 4 * HOUR_MS;
    await add(minutes(5), { lat: 60, lon: 10 });
    expect((await run()).asked).toBe(1);
  });
});

describe('a failure', () => {
  const failing = (status: number, headers = {}) => new Response(null, { status, headers });
  const timedOut = () => {
    throw new DOMException('lat=57.71', 'TimeoutError');
  };

  /// Whether a run at this moment asks. Every event is new, so there is always something to ask for.
  async function asks(): Promise<boolean> {
    const before = calls.length;
    await add(minutes(1));
    await withOrg('other', async () => {
      await add(minutes(1));
      await run();
    });
    await run();
    return calls.length > before;
  }

  it.each([
    ['429', () => failing(429), 15, 30],
    ['a 5xx', () => failing(503), 5, 10],
    ['a timeout', timedOut, 5, 10],
    ['an unreadable reply', () => new Response('<html>'), 5, 10],
    ['403', () => failing(403), 360, 360],
  ])(
    '%s pauses every organisation, longer each time, until a success',
    async (_, bad, first, second) => {
      answer = bad;
      expect(await asks()).toBe(true);
      /// One request found out: neither organisation asked again.
      expect(calls).toHaveLength(1);
      let failedAt = now;
      now = failedAt + minutes(first) - SECOND_MS;
      expect(await asks()).toBe(false);
      now = failedAt + minutes(first) + SECOND_MS;
      expect(await asks()).toBe(true);
      failedAt = now;
      now = failedAt + minutes(second) - SECOND_MS;
      expect(await asks()).toBe(false);

      now = failedAt + minutes(second) + SECOND_MS;
      answer = () => forecast(now - HOUR_MS);
      expect(await asks()).toBe(true);
      now += 25 * HOUR_MS;
      answer = bad;
      expect(await asks()).toBe(true);
      now += minutes(first) + 2 * SECOND_MS;
      expect(await asks()).toBe(true);
      await withOrg('other', () => db.delete(event));

      const said = JSON.stringify(warn.mock.calls);
      expect(said).toContain('api.met.no');
      for (const secret of [CONTACT, '57.7', '11.97']) expect(said).not.toContain(secret);
    },
  );

  it('is waited out for as long as the source asks, when that is longer', async () => {
    answer = () => failing(429, { 'retry-after': String(8 * 3600) });
    await asks();
    now += 8 * HOUR_MS - minutes(1);
    expect(await asks()).toBe(false);
    now += minutes(2);
    expect(await asks()).toBe(true);
    await withOrg('other', () => db.delete(event));
  });
});
