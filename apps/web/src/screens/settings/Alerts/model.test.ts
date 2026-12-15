import { alertBody } from '@fleetsight-core/contract';
import { describe, expect, it } from 'vitest';
import {
  actionOf,
  blank,
  bodyOf,
  conditionText,
  type Draft,
  filterKindsOf,
  filterText,
  holds,
  keptEnd,
  shownEnd,
  withDays,
  withWindow,
} from './model';
import { actionValue } from './parts';

const zero = { forAtLeastS: 0 };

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
});

describe('bodyOf', () => {
  it('waits for a name and an action', () => {
    expect(bodyOf(draft({ name: '  ' }))).toBeNull();
    expect(bodyOf(draft({ actions: [] }))).toBeNull();
  });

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
