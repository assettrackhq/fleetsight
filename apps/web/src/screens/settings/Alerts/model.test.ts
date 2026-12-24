import { ALERT_CLIP_SIDE_MAX_S, type Alert, alertBody } from '@routly/contract';
import { afterEach, describe, expect, it } from 'vitest';
import { setMeasurement } from '@/format';
import { linkOf } from '@/screens/log/Alerts';
import {
  blank,
  bodyOf,
  conditionName,
  cutName,
  draftOf,
  missingOf,
  NAME_MAX,
  toggleBody,
} from './draft';
import {
  actionOf,
  channelOptions,
  conditionText,
  type Draft,
  filterKindsOf,
  filterOf,
  filterText,
  holds,
  keptEnd,
  shownEnd,
  triggerOf,
  triggerText,
  withDays,
  withWindow,
} from './model';
import { actionValue } from './parts';

const zero = { forAtLeastS: 0 };

afterEach(() => setMeasurement({ speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' }));

describe('conditionText', () => {
  it('reads a speed test with its unit and how long it must hold', () => {
    expect(conditionText({ kind: 'speed', test: 'above', above: 90 }, zero, ['start'])).toBe(
      'Speed above 90 km/h',
    );
    expect(
      conditionText({ kind: 'speed', test: 'between', above: 60, below: 90 }, { forAtLeastS: 30 }, [
        'start',
      ]),
    ).toBe('Speed between 60 and 90 km/h longer than 30s');
  });

  it('reads speed bounds in the person’s speed unit while sensor bounds stay as stored', () => {
    setMeasurement({ speed: 'mph', distance: 'km', volume: 'l', temperature: 'c' });
    expect(conditionText({ kind: 'speed', test: 'above', above: 90 }, zero, ['start'])).toBe(
      'Speed above 56 mph',
    );
    expect(
      conditionText({ kind: 'speed', test: 'between', above: 60, below: 90 }, zero, ['start']),
    ).toBe('Speed between 37 and 56 mph');
    expect(
      conditionText({ kind: 'sensor', sensor: 'Coolant', test: 'above', above: 90 }, zero, [
        'start',
      ]),
    ).toBe('Coolant above 90');
    expect(
      conditionText({ kind: 'sensor', sensor: 'Coolant', test: 'above', above: 90 }, zero, [
        'start',
      ]),
    ).not.toContain('mph');
    expect(
      bodyOf(draft({ trigger: { kind: 'speed', test: 'above', above: 90 } }))?.trigger,
    ).toEqual({ kind: 'speed', test: 'above', above: 90 });
  });

  it('says which edge acts when it is not the start', () => {
    expect(conditionText({ kind: 'idle' }, { forAtLeastS: 600 }, ['end'])).toBe(
      'Idling longer than 10m, at the end',
    );
    expect(conditionText({ kind: 'trip' }, zero, ['start', 'end'])).toBe('Trip, start and end');
  });

  it('names a few event types and counts the rest, and ignores timing for a moment', () => {
    expect(
      conditionText(
        { kind: 'event', types: ['fatigue', 'phone_use', 'smoking'] },
        { forAtLeastS: 30 },
        ['start'],
      ),
    ).toBe('Fatigue, Phone use +1 more');
  });

  it('names each fault a device fault is narrowed to', () => {
    const types = ['device_fault'];
    expect(conditionText({ kind: 'event', types }, zero, ['start'])).toBe('Device fault');
    expect(
      conditionText(
        { kind: 'event', types, faults: ['video.loss.alarm', 'video.blind.alarm'] },
        zero,
        ['start'],
      ),
    ).toBe('Device fault: Video loss, Device fault: Camera covered');
  });

  it('reads a sensor by its name and a schedule by its window', () => {
    expect(conditionText({ kind: 'sensor', sensor: 'Door', test: 'on' }, zero, ['start'])).toBe(
      'Door on',
    );
    expect(
      filterText({ kind: 'schedule', days: [1, 2], from: '08:00', to: '17:00', inside: false }),
    ).toBe('Outside Mon, Tue 08:00–17:00');
  });
});

const draft = (patch: Partial<Draft>): Draft => ({ ...blank(), name: 'Speeding', ...patch });

describe('a window ending at midnight', () => {
  it('is kept as 24:00 and shown as 00:00', () => {
    expect(keptEnd('00:00')).toBe('24:00');
    expect(keptEnd('17:00')).toBe('17:00');
    expect(shownEnd('24:00')).toBe('00:00');
    expect(
      filterText({ kind: 'schedule', days: [1], from: '22:00', to: '24:00', inside: true }),
    ).toBe('Mon 22:00–00:00');
  });
});

describe('the media actions', () => {
  it('keeps a webhook url and names a channel list', () => {
    const url = 'https://h.example/x';
    const body = bodyOf(draft({ actions: [{ kind: 'webhook', url }] }));
    expect(body?.actions).toEqual([{ kind: 'webhook', url }]);
    expect(actionValue(actionOf('image'), [])).toBe('1');
  });

  it('saves a clip of 30 seconds each side and refuses a longer one', () => {
    const clip = (beforeS: number, afterS: number) =>
      draft({
        actions: [{ kind: 'video', channels: [1], beforeS, afterS, quality: 'sd', mode: 'now' }],
      });
    expect(missingOf(clip(30, 30))).toBeNull();
    expect(missingOf(clip(31, 0))).toBe('Before and after are at most 30 seconds');
    expect(missingOf(clip(0, 31))).toBe('Before and after are at most 30 seconds');
  });
});

describe('a new alert', () => {
  it('starts with the defaults that make it valid', () => {
    const one = blank('u1');
    expect(one.units).toEqual({ unitIds: [], groupIds: [] });
    expect(one.trigger).toEqual({ kind: 'speed', test: 'above', above: 90 });
    expect(one.level).toBe('medium');
    expect(one.actions).toEqual([{ kind: 'task', assignee: 'u1', note: '' }]);
    expect(bodyOf(one)).not.toBeNull();
  });

  it('names a blank alert from its condition and waits for an action', () => {
    expect(bodyOf(draft({ name: '  ' }))?.name).toBe('Speed above 90 km/h');
    expect(conditionName(draft({ trigger: { kind: 'speed', test: 'above', above: 80 } }))).toBe(
      'Speed above 80 km/h',
    );
    expect(bodyOf(draft({ actions: [] }))).toBeNull();
  });

  it('names the first missing part', () => {
    expect(missingOf(blank('u1'))).toBeNull();
    expect(missingOf(draft({ actions: [] }))).toBe('Add at least one action');
    expect(missingOf(draft({ trigger: triggerOf('zone') }))).toBe('Choose a zone or zone group');
    expect(
      missingOf(
        draft({
          trigger: { kind: 'idle' },
          filters: [{ kind: 'schedule', days: [1], from: '09:00', to: '09:00', inside: true }],
        }),
      ),
    ).toBe('Set the schedule window');
  });

  it('cuts a derived name to the limit on a word boundary with an ellipsis', () => {
    expect(cutName('one two three four', 10)).toBe('one two…');
    expect(cutName('short', 10)).toBe('short');
    const long = draft({
      name: ' ',
      trigger: {
        kind: 'sensor',
        sensor:
          'Engine coolant temperature sensor on the main vehicle chassis number one plus extra',
        test: 'on',
      },
    });
    const body = bodyOf(long);
    expect(body?.name.length).toBeLessThanOrEqual(NAME_MAX);
    expect(body?.name.endsWith('…')).toBe(true);
    expect(body?.name.endsWith(' plus…')).toBe(true);
  });

  it('flags a typed name over the limit', () => {
    const long = 'N'.repeat(NAME_MAX + 1);
    expect(missingOf(draft({ name: long }))).toBe('Name is at most 80 characters');
    expect(missingOf(draft({ name: 'N'.repeat(NAME_MAX) }))).toBeNull();
    expect(bodyOf(draft({ name: long }))).toBeNull();
  });
});

describe('a stored alert', () => {
  const old: Alert = {
    id: 'a1',
    name: 'Old push',
    enabled: true,
    level: 'medium',
    units: { unitIds: [], groupIds: [] },
    trigger: { kind: 'speed', test: 'above', above: 80 },
    filters: [],
    timing: { forAtLeastS: 0, ignoreUnderS: 0, cooldownMin: 0, capPerDay: null },
    edges: ['start'],
    actions: [{ kind: 'push', to: { userIds: [], roles: [], groupPeople: false } }],
    activeFrom: null,
    activeTo: null,
    lastFiredAt: null,
    createdBy: null,
    createdByName: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };

  it('switches off in the list even when the stricter checks find a missing part', () => {
    expect(bodyOf(draftOf(old))).toBeNull();
    const toggled = toggleBody(old);
    expect(toggled.enabled).toBe(false);
    expect(toggled.actions).toEqual(old.actions);
    expect(alertBody.safeParse(toggled).success).toBe(true);
  });

  it('switches off a stored alert whose clip is longer than the side limit, clamping it', () => {
    const long: Alert = {
      ...old,
      actions: [
        { kind: 'video', channels: [1], beforeS: 200, afterS: 200, quality: 'sd', mode: 'now' },
      ],
    };
    const toggled = toggleBody(long);
    expect(toggled.enabled).toBe(false);
    expect(toggled.actions).toEqual([
      {
        kind: 'video',
        channels: [1],
        beforeS: ALERT_CLIP_SIDE_MAX_S,
        afterS: ALERT_CLIP_SIDE_MAX_S,
        quality: 'sd',
        mode: 'now',
      },
    ]);
    expect(alertBody.safeParse(toggled).success).toBe(true);
  });
});

describe('bodyOf', () => {
  it('sends a body the contract accepts, with only the bounds its test reads', () => {
    const body = bodyOf(
      draft({ name: ' Fast ', trigger: { kind: 'speed', test: 'above', above: 90, below: 50 } }),
    );
    expect(body?.name).toBe('Fast');
    expect(body?.trigger).toEqual({ kind: 'speed', test: 'above', above: 90 });
    expect(alertBody.safeParse(body).success).toBe(true);
  });

  it('gives a moment its start only and no hold, and keeps a speed filter beside it', () => {
    const body = bodyOf(
      draft({
        trigger: { kind: 'event', types: ['fatigue'] },
        edges: ['start', 'end'],
        timing: { forAtLeastS: 30, ignoreUnderS: 5, cooldownMin: 10, capPerDay: 3 },
        filters: [{ kind: 'speed', test: 'above', above: 50 }],
      }),
    );
    expect(body?.edges).toEqual(['start']);
    expect(body?.timing).toEqual({
      forAtLeastS: 0,
      ignoreUnderS: 0,
      cooldownMin: 10,
      capPerDay: 3,
    });
    expect(body?.filters).toHaveLength(1);
  });

  it('drops a speed or sensor filter a state trigger cannot take, and keeps a schedule', () => {
    const schedule = {
      kind: 'schedule' as const,
      days: [1],
      from: '08:00',
      to: '17:00',
      inside: true,
    };
    const body = bodyOf(
      draft({
        trigger: { kind: 'idle' },
        filters: [{ kind: 'sensor', sensor: 'Door', test: 'on' }, schedule],
      }),
    );
    expect(body?.filters).toEqual([schedule]);
  });
});

const window9to5 = {
  kind: 'schedule' as const,
  days: [1, 2, 3, 4, 5],
  from: '09:00',
  to: '17:00',
  inside: true,
};
const ALL = [1, 2, 3, 4, 5, 6, 7];

describe('a connection trigger', () => {
  it('neither holds nor takes a filter, and its body says so', () => {
    expect(holds('connection')).toBe(false);
    expect(filterKindsOf('connection')).toEqual([]);
    const body = bodyOf(
      draft({
        trigger: { kind: 'connection' },
        timing: { forAtLeastS: 60, ignoreUnderS: 30, cooldownMin: 5, capPerDay: null },
        filters: [window9to5],
      }),
    );
    expect(body?.timing).toMatchObject({ forAtLeastS: 0, ignoreUnderS: 0, cooldownMin: 5 });
    expect(body?.filters).toEqual([]);
  });
});

describe('a camera trigger', () => {
  it('neither holds nor bridges breaks, so its body sends no such timing', () => {
    expect(holds('camera')).toBe(false);
    const body = bodyOf(
      draft({
        trigger: { kind: 'camera', reasons: ['lens_covered'] },
        timing: { forAtLeastS: 60, ignoreUnderS: 30, cooldownMin: 5, capPerDay: null },
      }),
    );
    expect(body?.timing).toMatchObject({ forAtLeastS: 0, ignoreUnderS: 0, cooldownMin: 5 });
  });
});

describe('a schedule outside its window', () => {
  it('takes every day when outside is picked', () => {
    expect(withWindow(window9to5, { inside: false }).days).toEqual(ALL);
  });

  it('goes back inside when a day is left out', () => {
    const outside = withWindow(window9to5, { inside: false });
    expect(withDays(outside, [1, 2, 3, 4, 5, 6])).toMatchObject({
      inside: true,
      days: [1, 2, 3, 4, 5, 6],
    });
  });
});

describe('a schedule past midnight', () => {
  it('takes every day when the window wraps', () => {
    expect(withWindow(window9to5, { from: '22:00', to: '06:00' }).days).toEqual(ALL);
  });

  it('keeps every day while it wraps', () => {
    const night = withWindow(window9to5, { from: '22:00', to: '06:00' });
    expect(withDays(night, [1, 2])).toBe(night);
  });

  it('does not wrap when it ends at midnight', () => {
    expect(withWindow(window9to5, { from: '22:00', to: '24:00' }).days).toEqual(window9to5.days);
  });
});

describe('an empty window', () => {
  it('cannot be saved', () => {
    const empty = { ...window9to5, from: '09:00', to: '09:00' };
    expect(bodyOf(draft({ trigger: { kind: 'idle' }, filters: [empty] }))).toBeNull();
  });
});

describe('a firing action links', () => {
  const action = (kind: 'video' | 'image' | 'popup', result: Record<string, unknown> | null) => ({
    index: 0,
    kind,
    status: 'done' as const,
    tries: 1,
    result,
    error: null,
    updatedAt: '2026-12-15T10:00:00.000Z',
  });

  it('a clip on a card to the card', () => {
    expect(linkOf(action('video', { requestId: 'r-1', eventId: 'e-1' }))).toBe('/events/e-1');
  });

  it('a clip without a card to the pull list', () => {
    expect(linkOf(action('video', { requestId: 'r-1' }))).toBe('/log/video-requests');
  });

  it('a still to the library item', () => {
    expect(linkOf(action('image', { mediaIds: ['m-1'] }))).toBe('/video/library?open=m-1');
  });

  it('nothing for a pop-up', () => {
    expect(linkOf(action('popup', null))).toBeNull();
  });
});

describe('the channels an action offers', () => {
  const units = [
    {
      id: 'a',
      name: 'A',
      channels: [
        { name: 'Road', on: true },
        { name: 'Cabin', on: true },
      ],
    },
    {
      id: 'b',
      name: 'B',
      channels: [
        { name: 'CH1', on: true },
        { name: 'CH2', on: true },
        { name: 'CH3', on: true },
      ],
    },
  ];

  it("names one chosen unit's channels", () => {
    expect(channelOptions(units, { unitIds: ['a'], groupIds: [] })).toEqual([
      { value: '1', label: 'Road' },
      { value: '2', label: 'Cabin' },
    ]);
  });

  it('leaves a switched-off channel out unless the action already names it', () => {
    const off = [
      {
        id: 'c',
        channels: [
          { name: 'Road', on: true },
          { name: 'Cabin', on: false },
        ],
      },
    ];
    const pick = { unitIds: ['c'], groupIds: [] };
    expect(channelOptions(off, pick).map((o) => o.label)).toEqual(['Road']);
    expect(channelOptions(off, pick, [2]).map((o) => o.label)).toEqual(['Road', 'Cabin']);
    expect(channelOptions(off, pick, [3]).map((o) => o.label)).toEqual(['Road', '3']);
  });

  it('numbers up to the most channels otherwise', () => {
    expect(channelOptions(units, { unitIds: [], groupIds: [] }).map((o) => o.label)).toEqual([
      '1',
      '2',
      '3',
    ]);
  });
});

describe('a zone trigger', () => {
  it('starts inside with no zone, and Save waits for one', () => {
    expect(triggerOf('zone')).toEqual({ kind: 'zone', zoneIds: [], groupIds: [], inside: true });
    expect(bodyOf({ ...blank(), name: 'Depot', trigger: triggerOf('zone') })).toBeNull();
  });
  it('takes a schedule but no zone filter, and other triggers take a zone filter', () => {
    expect(filterKindsOf('zone')).toEqual(['schedule']);
    expect(filterKindsOf('trip')).toEqual(['schedule', 'zone']);
    expect(filterKindsOf('event')).toEqual(['speed', 'sensor', 'schedule', 'zone']);
    expect(filterKindsOf('connection')).toEqual([]);
  });
  it('reads as inside or outside the zones by name', () => {
    const places = new Map([
      ['a', 'Depot'],
      ['b', 'Yard'],
      ['g', 'Sites'],
    ]);
    expect(
      triggerText({ kind: 'zone', zoneIds: ['a'], groupIds: ['g'], inside: true }, places),
    ).toBe('Inside Depot, Sites');
    expect(
      filterText({ kind: 'zone', zoneIds: ['a', 'b'], groupIds: [], inside: false }, places),
    ).toBe('Outside Depot, Yard');
  });
});

describe('filterOf', () => {
  it('starts a weekly window the server takes: outside a window goes with every day', () => {
    expect(filterOf('schedule')).toMatchObject({ inside: false, days: [1, 2, 3, 4, 5, 6, 7] });
  });
});
