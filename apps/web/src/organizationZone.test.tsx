// What runs or is counted for the whole organization keeps its zone, and says so, whoever reads it.
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type Me, type TachoCompliance } from '@/api';

const seen = vi.hoisted(() => ({
  days: [] as string[],
  zones: [] as (string | undefined)[],
  paths: [] as (string | null)[],
  pick: undefined as ((day: Date) => void) | undefined,
  compliance: null as unknown,
}));
vi.mock('@/api', async (load) => ({
  ...(await load<typeof import('@/api')>()),
  useLoad: (path: string | null) => {
    seen.paths.push(path);
    return {
      data: path?.includes('/compliance') ? seen.compliance : null,
      error: null,
      loading: false,
      reload: () => {},
    };
  },
}));
vi.mock('@/components/ui/modal', () => ({
  Modal: ({ children, footer }: { children: ReactNode; footer: ReactNode }) => (
    <div>
      {children}
      {footer}
    </div>
  ),
}));
vi.mock('@/components/ui/field/date', async (load) => ({
  ...(await load<object>()),
  DateField: ({ value, zone }: { value: string; zone?: string }) => {
    seen.days.push(value);
    seen.zones.push(zone);
    return <i>{value}</i>;
  },
}));
vi.mock('@/components/ui/field/calendar-lazy', async (load) => ({
  ...(await load<object>()),
  LazyDayCalendar: ({ onPick, zone }: { onPick: (day: Date) => void; zone?: string }) => {
    seen.pick = onPick;
    seen.zones.push(zone);
    return null;
  },
}));
vi.mock('@/components/ui/setting-rows', async (load) => ({
  ...(await load<object>()),
  PickRow: ({
    label,
    options,
    value,
    disabled,
    onChange,
  }: {
    label: string;
    options: { value: string; label: string }[];
    value: string;
    disabled?: boolean;
    onChange: (value: string) => void;
  }) => (
    <label>
      {label}
      <select
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  ),
  MenuRow: ({
    value,
    children,
  }: {
    value: ReactNode;
    children: (close: () => void) => ReactNode;
  }) => (
    <div>
      {value}
      {children(() => {})}
    </div>
  ),
}));

import { CalendarDays } from '@/components/icons';
import { DayCalendar } from '@/components/ui/field/calendar';
import { adoptZones, BROWSER_ZONE, forgetZones } from './readerZone';
import { ComplianceDialog } from './screens/objects/Tacho/compliance';
import { ExportDialog } from './screens/objects/Tacho/export';
import { TrackDialog } from './screens/objects/Tacho/track';
import { ScheduleRows } from './screens/settings/Alerts/condition';
import { DayRow } from './screens/settings/Alerts/rows';
import { nightHours, QuietRow } from './screens/settings/notifying/quiet';

const personalMe = (timezone: string | null = null, organizationTimezone: string | null = null) =>
  ({ timezone, readerTimezone: 'Europe/London', organizationTimezone }) as Me;
const put = vi.spyOn(api, 'put');
afterEach(() => put.mockReset());
const { TimeZoneRows } = await import('./screens/settings/TimeZone');

function mount(me: Me, refresh: () => void) {
  let view!: ReturnType<typeof create>;
  act(() => {
    view = create(<TimeZoneRows me={me} refresh={refresh} />);
  });
  return view;
}

it('names the inherited browser zone and refreshes after saving a personal choice', async () => {
  put.mockResolvedValue({ ok: true });
  const refresh = vi.fn();
  const view = mount(personalMe(), refresh);
  const select = view.root.findByType('select');
  const options = select.findAllByType('option');
  expect(select.props.value).toBe('');
  expect(options[0]?.props.children).toBe(`Default (${BROWSER_ZONE})`);
  expect(options.some((one) => one.props.value === 'America/New_York')).toBe(true);
  expect(options.find((one) => one.props.value === 'Europe/London')?.props.children).toContain(
    'London',
  );
  await act(async () => {
    select.props.onChange({ target: { value: 'America/New_York' } });
  });
  expect(put).toHaveBeenCalledWith('/auth/timezone', { timezone: 'America/New_York' });
  expect(refresh).toHaveBeenCalledOnce();
});

it('clears an override and labels the explicit organization UTC default', async () => {
  put.mockResolvedValue({ ok: true });
  const refresh = vi.fn();
  const view = mount({ ...personalMe('Asia/Tokyo', 'UTC'), readerTimezone: 'Asia/Tokyo' }, refresh);
  const select = view.root.findByType('select');
  expect(select.props.value).toBe('Asia/Tokyo');
  expect(select.findAllByType('option')[0]?.props.children).toBe('Default (UTC)');
  await act(async () => {
    select.props.onChange({ target: { value: '' } });
  });
  expect(put).toHaveBeenCalledWith('/auth/timezone', { timezone: null });
  expect(refresh).toHaveBeenCalledOnce();
});

it('retains a failed choice and disables the request path while pending', async () => {
  put.mockRejectedValue(new Error('offline'));
  const refresh = vi.fn();
  const view = mount(personalMe(), refresh);
  await act(async () => {
    view.root.findByType('select').props.onChange({ target: { value: 'Asia/Tokyo' } });
  });
  expect(refresh).not.toHaveBeenCalled();
  expect(view.root.findByType('select').props.value).toBe('');
  expect(JSON.stringify(view.toJSON())).toContain('Could not save your time zone. Try again.');
  let release: () => void = () => {};
  put.mockReturnValue(new Promise((resolve) => (release = () => resolve({ ok: true }))));
  act(() => {
    view.root.findByType('select').props.onChange({ target: { value: 'Asia/Tokyo' } });
  });
  expect(view.root.findByType('select').props.disabled).toBe(true);
  await act(async () => release());
  expect(view.root.findByType('select').props.disabled).toBe(false);
});

it('names the inherited browser, not the selected personal zone, on default', () => {
  const me = personalMe('Asia/Tokyo');
  me.readerTimezone = 'Asia/Tokyo';
  const view = mount(me, vi.fn());
  expect(view.root.findByType('select').findAllByType('option')[0]?.props.children).toBe(
    `Default (${BROWSER_ZONE})`,
  );
});

// 10 December in Tokyo and still the 9th in Warsaw and in UTC.
const NOW = '2026-12-09T20:30:00.000Z';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW), toFake: ['Date'] });
  seen.days = [];
  seen.paths = [];
  seen.compliance = {
    from: '2026-11-12',
    to: '2026-12-09',
    timeZone: 'Europe/Warsaw',
    files: 1,
    gaps: [],
    infringements: [
      {
        rule: 'daily_driving',
        severity: 'minor',
        start: '2026-12-08T23:30:00.000Z',
        message: 'Drove too long',
        measuredMinutes: 600,
        limitMinutes: 540,
      },
    ],
  } as unknown as TachoCompliance;
});
afterEach(() => {
  vi.useRealTimers();
  forgetZones();
});

const NOTE = 'organization&#x27;s time zone, ';
const zones = (readerTimezone: string, organizationTimezone: string | null) =>
  adoptZones({ readerTimezone, organizationTimezone });

const driver = { id: 'd1', name: 'Ada' };
const schedule = {
  kind: 'schedule' as const,
  days: [1, 2, 3, 4, 5],
  from: '08:00',
  to: '17:00',
  inside: true,
};

describe('the tachograph dialogs', () => {
  it('count from the organization’s today and name its zone', () => {
    zones('Asia/Tokyo', 'Europe/Warsaw');
    const track = renderToStaticMarkup(<TrackDialog onClose={() => {}} onDone={() => {}} />);
    expect(seen.days).toEqual(['2026-12-09']);
    expect(track).toContain(`${NOTE}Europe/Warsaw`);

    seen.days = [];
    const files = renderToStaticMarkup(<ExportDialog driver={driver} onClose={() => {}} />);
    expect(seen.days).toEqual(['2026-11-12', '2026-12-09']);
    expect(files).toContain(`${NOTE}Europe/Warsaw`);
  });

  it('put an infringement on the day the count puts it', () => {
    zones('Asia/Tokyo', 'Europe/Warsaw');
    const html = renderToStaticMarkup(<ComplianceDialog driver={driver} onClose={() => {}} />);
    expect(seen.paths.at(-1)).toContain('from=2026-11-12&to=2026-12-09');
    expect(html).toContain('9 Dec, 00:30');
    expect(html).toContain('Europe/Warsaw');
  });

  it('use UTC when the organization never set a zone', () => {
    zones('Asia/Tokyo', null);
    const html = renderToStaticMarkup(<TrackDialog onClose={() => {}} onDone={() => {}} />);
    expect(seen.days).toEqual(['2026-12-09']);
    expect(html).toContain(`${NOTE}UTC`);
  });
});

it('offers no tracking day where the browser does not know the organization’s zone', () => {
  zones('Asia/Tokyo', 'Mars/Base');
  seen.days = [];
  const track = renderToStaticMarkup(<TrackDialog onClose={() => {}} onDone={() => {}} />);
  expect(seen.days).toEqual(['']);
  expect(track).toContain(`${NOTE}Mars/Base`);
});

describe('the alert schedule editor', () => {
  const rows = () => renderToStaticMarkup(<ScheduleRows value={schedule} onChange={() => {}} />);

  it('names the zone schedules run in only when the reader’s differs', () => {
    zones('Asia/Tokyo', 'Europe/Warsaw');
    expect(rows()).toContain(`${NOTE}Europe/Warsaw`);
    zones('Asia/Tokyo', null);
    expect(rows()).toContain(`${NOTE}UTC`);
    zones('Europe/Warsaw', 'Europe/Warsaw');
    expect(rows()).not.toContain(NOTE);
  });

  it('starts and stops an alert at the organization’s midnight', () => {
    zones('Asia/Tokyo', 'Europe/Warsaw');
    const onChange = vi.fn();
    const draw = (value: string | null, end: boolean) =>
      renderToStaticMarkup(
        <DayRow icon={CalendarDays} label="Day" value={value} end={end} onChange={onChange} />,
      );
    draw(null, false);
    seen.pick?.(new Date(2026, 11, 9));
    draw(null, true);
    seen.pick?.(new Date(2026, 11, 9));
    expect(onChange.mock.calls).toEqual([
      ['2026-12-08T23:00:00.000Z'],
      ['2026-12-09T23:00:00.000Z'],
    ]);
    expect(draw('2026-12-08T23:00:00.000Z', false)).toContain('9 Dec 2026');
    expect(draw('2026-12-09T23:00:00.000Z', true)).toContain('9 Dec 2026');
  });
});

it('marks the organization’s today on the calendars its days are picked from', () => {
  zones('Asia/Tokyo', 'Europe/Warsaw');
  seen.zones = [];
  renderToStaticMarkup(<TrackDialog onClose={() => {}} onDone={() => {}} />);
  renderToStaticMarkup(<ExportDialog driver={driver} onClose={() => {}} />);
  renderToStaticMarkup(<ComplianceDialog driver={driver} onClose={() => {}} />);
  renderToStaticMarkup(<DayRow icon={CalendarDays} label="Day" value={null} onChange={() => {}} />);
  expect(seen.zones.length).toBeGreaterThanOrEqual(4);
  expect(new Set(seen.zones)).toEqual(new Set(['Europe/Warsaw']));

  const today = (zone?: string) =>
    renderToStaticMarkup(
      <DayCalendar
        picked={undefined}
        from={undefined}
        to={undefined}
        marked={undefined}
        onPick={() => {}}
        onMonth={undefined}
        zone={zone}
      />,
    ).match(/<td[^>]*data-today="true"[^>]*>/)?.[0];
  expect(today()).toContain('2026-12-10');
  expect(today('Europe/Warsaw')).toContain('2026-12-09');
});

it('offers quiet hours in the reader’s zone', () => {
  zones('Asia/Tokyo', 'Europe/Warsaw');
  expect(nightHours()).toMatchObject({ zone: 'Asia/Tokyo' });
  const row = renderToStaticMarkup(<QuietRow quiet={null} onSave={async () => {}} />);
  expect(row).toContain('Quiet hours');
});
