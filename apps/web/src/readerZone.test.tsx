// Every screen's times and days follow the reader's zone and not the machine's. Each case names a zone
// a runner is not in, and the clock stands at a moment that is another day there.
import { HOUR_MS } from '@routly/contract';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditPage, ReportResult } from '@/api';

const saved = vi.hoisted(() => vi.fn());
vi.mock('@/lib/csv', async (load) => ({ ...(await load<object>()), save: saved }));
const answers = vi.hoisted(() => ({ audit: null as unknown }));
vi.mock('@/api', async (load) => ({
  ...(await load<typeof import('@/api')>()),
  useLoad: () => ({ data: null, error: null, loading: false, reload: () => {} }),
  api: { get: async () => answers.audit },
  say: () => {},
  sayWhile: (_: string, run: (step: () => void) => unknown) => run(() => {}),
}));

import { windowOf } from '@/charts/lanes-model';
import { timeTicks } from '@/charts/svg';
import { DayStrip } from '@/components/domain/DayStrip';
import { periodText } from '@/components/domain/PeriodField';
import { MomentField } from '@/components/domain/video/footage/time';
import { calendarDayOf, formatDay } from '@/components/ui/field/typed';
import { earlierOf } from '@/domain/compare';
import { addDays, ofDay, resolve } from '@/domain/period';
import { runDays } from '@/domain/reports';
import { fromLocalInput, lastDays, todayYmd, toLocalInput } from '@/domain/time';
import { at, bucket, clock, date, day, dayHeading, fileStamp, month, timeZone } from '@/format';
import { exportAudit } from '@/screens/log/auditExport';
import { csv } from '@/screens/reports/export';
import { neighbourSpans } from '@/screens/unit/series-days';
import { adoptZones, BROWSER_ZONE, forgetZones, organizationZone } from './readerZone';

const NOW = '2026-12-09T20:30:00.000Z';
const read = (readerTimezone: string, organizationTimezone: string | null = null) =>
  adoptZones({ readerTimezone, organizationTimezone });

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW), toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
  forgetZones();
  saved.mockReset();
});

const lengths = (days: string[]) =>
  days.map((ymd) => {
    const { from, to } = ofDay(ymd);
    return (Date.parse(to) + 1 - Date.parse(from)) / HOUR_MS;
  });

describe('a reader in another zone than the browser', () => {
  it('reads moments on their own clock', () => {
    read('Asia/Tokyo');
    expect(at(NOW)).toBe('10 Dec 2026, 05:30');
    expect(clock(NOW)).toBe('05:30');
    expect(month('2026-12-31T20:00:00.000Z')).toBe('January 2027');
    read('America/New_York');
    expect(at(NOW)).toBe('9 Dec 2026, 15:30');
  });

  it('has their own today, and the days counted from it', () => {
    read('Asia/Tokyo');
    expect(todayYmd()).toBe('2026-12-10');
    expect(lastDays(7)).toEqual({ from: '2026-12-04', to: '2026-12-10' });
    expect(resolve('today')).toEqual({
      from: '2026-12-09T15:00:00.000Z',
      to: '2026-12-10T14:59:59.999Z',
    });
    expect(runDays(resolve('yesterday'))).toEqual({ from: '2026-12-09', to: '2026-12-09' });
  });

  it('writes a named day and a bucket as they are, in any zone', () => {
    for (const zone of ['Pacific/Honolulu', 'Pacific/Kiritimati']) {
      read(zone);
      expect(date('2026-12-02')).toBe('2 Dec 2026');
      expect(dayHeading('2026-12-02')).toBe('Wed 2 Dec');
      expect(['2026-12-02', '2026-W49', '2026-12'].map(bucket)).toEqual([
        '2 Dec',
        'Week of 30 Nov',
        'Dec 2026',
      ]);
    }
  });

  it('picks their days on the calendar and the strip', () => {
    read('Asia/Tokyo');
    expect(periodText(resolve('today'))).toBe('10 Dec');
    expect(formatDay(calendarDayOf(new Date(NOW)))).toBe('2026-12-10');
    const html = renderToStaticMarkup(
      <DayStrip unitId="u1" ymd={todayYmd()} onYmd={() => {}} size={3} />,
    );
    expect(html.match(/title="\d+ \w+"/g)).toEqual([
      'title="8 Dec"',
      'title="9 Dec"',
      'title="10 Dec"',
    ]);
    expect(html).toContain('Today');
  });

  it('types a moment on their clock', () => {
    read('America/New_York');
    expect(toLocalInput(NOW)).toBe('2026-12-09T15:30');
    expect(fromLocalInput('2026-12-09T15:30')).toBe(NOW);
    expect(fromLocalInput('')).toBeNull();
    const html = renderToStaticMarkup(
      <MomentField label="Start" value={Date.parse(NOW)} onChange={() => {}} />,
    );
    expect(html.match(/value="\d+"/g)).toEqual(['value="15"', 'value="30"', 'value="00"']);
  });

  it('marks their round hours and midnights on the charts', () => {
    read('Asia/Kolkata');
    const today = resolve('today');
    const ticks = timeTicks(Date.parse(today.from), Date.parse(today.to));
    expect(ticks.map((t) => clock(new Date(t.at).toISOString()))).toEqual([
      '06:00',
      '12:00',
      '18:00',
    ]);
    const span = { from: Date.parse(NOW), to: Date.parse(NOW) + HOUR_MS, kind: 'trip' };
    const lanes = windowOf(
      [{ unit: 'Van', spans: [span], driving: HOUR_MS, parked: () => [] }],
      Date.parse(NOW),
    );
    expect(lanes.marks.slice(0, 3).map((ms) => clock(new Date(ms).toISOString()))).toEqual([
      '02:00',
      '04:00',
      '06:00',
    ]);
    expect(new Date(lanes.end).toISOString()).toBe('2026-12-10T18:30:00.000Z');
  });

  it('saves a report with their times and names the zone over them', () => {
    read('Asia/Tokyo');
    const result: ReportResult = {
      columns: [
        { key: 'day', label: 'Day' },
        { key: 'began', label: 'Began', shape: 'stamp' },
      ],
      rows: [{ day: '2026-12-10', began: '2026-12-09 20:30' }],
      totals: null,
      ranAt: NOW,
    };
    csv(result, 'trips');
    expect(saved.mock.calls[0]?.[0]).toContain('"Day (Asia/Tokyo)","Began (Asia/Tokyo)"');
    expect(saved.mock.calls[0]?.[0]).toContain('"2026-12-10","2026-12-10 05:30"');
  });

  it('saves the audit log with their times and names the zone over them', async () => {
    read('Asia/Tokyo');
    answers.audit = {
      entries: [{ id: 'e1', at: NOW, actor: 'Ada', action: 'media.view', target: '', detail: '' }],
      total: 1,
      page: 1,
      pageSize: 200,
    } as unknown as AuditPage;
    await exportAudit(new URLSearchParams(), {} as Parameters<typeof exportAudit>[1]);
    const [text, name] = saved.mock.calls[0] ?? [];
    expect(text).toContain('Time (Asia/Tokyo)');
    expect(text).toContain('2026-12-10 05:30:00');
    expect(name).toBe('audit-2026-12-10.csv');
  });
});

describe('the zone itself', () => {
  it('is UTC when the server answers UTC, whatever zone the browser is in', () => {
    read('UTC');
    expect(timeZone()).toBe('UTC');
    expect(fileStamp(Date.parse(NOW))).toBe('2026-12-09 20:30');
    expect(ofDay('2026-12-09').from).toBe('2026-12-09T00:00:00.000Z');
  });

  it('falls back when this browser does not know it, rather than throwing', () => {
    read('Mars/Olympus', 'Mars/Olympus');
    expect(timeZone()).toBe(BROWSER_ZONE);
    expect(organizationZone()).toBe('UTC');
  });

  it('is the browser’s again once nobody is signed in', () => {
    read('Asia/Tokyo', 'Asia/Tokyo');
    forgetZones();
    expect(timeZone()).toBe(BROWSER_ZONE);
    expect(organizationZone()).toBe('UTC');
  });
});

describe('the days the clocks change on', () => {
  beforeEach(() => read('Europe/Warsaw'));

  it('are 23 and 25 hours long, and the days beside them 24', () => {
    expect(lengths(['2026-03-28', '2026-03-29', '2026-03-30'])).toEqual([24, 23, 24]);
    expect(lengths(['2026-10-24', '2026-10-25', '2026-10-26'])).toEqual([24, 25, 24]);
    expect(addDays('2026-10-25', 1)).toBe('2026-10-26');
  });

  it('step on the strip and the scrolled chart from midnight to midnight', () => {
    const { from, to } = ofDay('2026-03-29');
    const { before, after } = neighbourSpans({ from: Date.parse(from), to: Date.parse(to) });
    expect(before.to + 1).toBe(Date.parse(from));
    expect(after.from).toBe(Date.parse(to) + 1);
    expect((after.to + 1 - after.from) / HOUR_MS).toBe(24);
    vi.setSystemTime('2026-10-25T23:30:00.000Z');
    const html = renderToStaticMarkup(
      <DayStrip unitId="u1" ymd={todayYmd()} onYmd={() => {}} size={3} />,
    );
    expect(html.match(/title="\d+ \w+"/g)).toEqual([
      'title="24 Oct"',
      'title="25 Oct"',
      'title="26 Oct"',
    ]);
  });

  it('keep whole days whole in a comparison', () => {
    expect(earlierOf(ofDay('2026-03-30'), 'previous')).toEqual(ofDay('2026-03-29'));
    expect(earlierOf(ofDay('2026-11-01'), 'week')).toEqual(ofDay('2026-10-25'));
  });

  it('keep the charts on the clock across the change', () => {
    for (const ymd of ['2026-03-29', '2026-10-25']) {
      const { from, to } = ofDay(ymd);
      const ticks = timeTicks(Date.parse(from), Date.parse(to));
      expect(ticks.map((t) => clock(new Date(t.at).toISOString()))).toEqual([
        '06:00',
        '12:00',
        '18:00',
      ]);
    }
    const trip = (iso: string) => ({
      from: Date.parse(iso),
      to: Date.parse(iso) + 1,
      kind: 'trip',
    });
    const spans = [trip('2026-10-24T10:00:00.000Z'), trip('2026-10-26T10:00:00.000Z')];
    const { marks, end } = windowOf(
      [{ unit: 'Van', spans, driving: 2, parked: () => [] }],
      Date.parse(NOW),
    );
    expect([...marks, end].map((ms) => day(new Date(ms)))).toEqual([
      '2026-10-24',
      '2026-10-25',
      '2026-10-26',
      '2026-10-27',
    ]);
    expect([...marks, end].map((ms) => clock(new Date(ms).toISOString()))).toEqual(
      Array(4).fill('00:00'),
    );
  });
});
