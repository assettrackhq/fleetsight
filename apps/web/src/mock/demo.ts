// A fleet that exists only in the browser: every /v1 call answered from memory.
// Built for screenshots and for working on a screen before its endpoint exists, nothing else.

import { freshEvent, unitGroups, units } from './fixtures';
import { demoFrame } from './frame';
import type { Body } from './handle';
import { handle } from './handle';
import { advance } from './live';

/** How often the demo's stream says the fleet moved; the server says it on every fix. */
const TICK_MS = 2_000;
/** How often an alarm comes in somewhere in the fleet: often enough to watch, not to drown in. */
const ALARM_MS = 12_000;

/** The stream's stand-in: opens once, then a units signal every tick, as the server's would. */
class DemoStream extends EventTarget {
  private timer = setInterval(
    () => this.dispatchEvent(new MessageEvent('units', { data: '{"kind":"units"}' })),
    TICK_MS,
  );
  private alarms = setInterval(() => this.alarm(), ALARM_MS);
  constructor() {
    super();
    queueMicrotask(() => this.dispatchEvent(new Event('open')));
  }
  close() {
    clearInterval(this.timer);
    clearInterval(this.alarms);
  }
  private alarm() {
    const now = Date.now();
    advance(units, now);
    const row = freshEvent(now);
    if (!row) return;
    const { event } = row;
    const unitId = event.vehicleId;
    const alarm = {
      kind: 'alarm',
      id: event.id,
      unit: row.vehicleName,
      unitId,
      groups: unitId ? unitGroups.filter((g) => g.unitIds.includes(unitId)).map((g) => g.id) : [],
      type: event.type,
      severity: event.severity,
      at: event.occurredAt,
    };
    this.dispatchEvent(new MessageEvent('alarm', { data: JSON.stringify(alarm) }));
    this.dispatchEvent(new MessageEvent('events', { data: '{"kind":"events"}' }));
  }
}

/**
 * One patched fetch, so the api client never learns that any of this exists. Writes mutate the
 * fixtures the router reads, which is what makes a drag across the board stay where it was dropped.
 */
export function installDemo(): void {
  window.EventSource = DemoStream as unknown as typeof EventSource;
  const real = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith('/v1')) return real(input, init);
    const parsed = new URL(url, location.origin);
    if (parsed.pathname.endsWith('/file')) return real(input, init);
    if (parsed.pathname.endsWith('/frame'))
      return demoFrame(parsed.pathname.split('/')[3] ?? '', parsed.searchParams);
    const method = (init?.method ?? 'GET').toUpperCase();
    let body: Body = {};
    try {
      body = init?.body ? (JSON.parse(String(init.body)) as Body) : {};
    } catch {
      body = {};
    }
    advance(units, Date.now());
    const answer = handle(method, parsed.pathname.slice(3), parsed.searchParams, body);
    if (answer instanceof Response) return answer;
    const found = answer !== undefined;
    return new Response(
      JSON.stringify(found ? answer : { error: 'Not found in the demo fleet.' }),
      {
        status: found ? 200 : 404,
        headers: { 'content-type': 'application/json' },
      },
    );
  };
}
