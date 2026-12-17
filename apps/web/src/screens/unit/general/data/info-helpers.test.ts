import { describe, expect, it } from 'vitest';
import { events } from '../../../../mock/fixtures/events';
import { unit } from '../../../../mock/fixtures/units';
import { headingText, locatedUnits, marksFor, showsVin } from './info-helpers';

describe('the Info card helpers', () => {
  it('keeps only fixed units on the fleet map', () => {
    const fixed = unit('v1', 'Van 1', 'A', 'moving', {});
    const waiting = unit('v2', 'Van 2', 'B', 'offline', { fix: false });
    expect(locatedUnits([fixed, waiting]).map((u) => u.id)).toEqual(['v1']);
  });

  it('leaves out the position mark of a unit without a fix', () => {
    const waiting = unit('v1', 'Van 1', 'A', 'offline', {
      fix: false,
      position: { latitude: 0, longitude: 0 },
    });
    const none = marksFor({
      unit: waiting,
      here: true,
      tasks: false,
      events: null,
      onTask: () => {},
      onPosition: () => {},
    });
    expect(none).toEqual([]);
    const fixed = unit('v1', 'Van 3', 'A', 'moving', {});
    const marks = marksFor({
      unit: fixed,
      here: true,
      tasks: false,
      events: null,
      onTask: () => {},
      onPosition: () => {},
    });
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({
      lat: fixed.position.latitude,
      lon: fixed.position.longitude,
      title: 'Van 3',
    });
  });

  it('maps task events and passes their ids on click', () => {
    const fixed = unit('v1', 'Van 3', 'A', 'moving', {});
    const picked: string[] = [];
    const marks = marksFor({
      unit: fixed,
      here: false,
      tasks: true,
      events: events.slice(0, 2),
      onTask: (id) => picked.push(id),
      onPosition: () => {},
    });
    expect(marks).toHaveLength(2);
    marks[0]?.onClick?.();
    expect(picked).toEqual([events[0]?.event.id]);
  });

  it('composes the heading from its compass and degrees', () => {
    expect(headingText(0)).toBe('N · 0°');
    expect(headingText(225)).toBe('SW · 225°');
  });

  it('reads a decoded VIN only for the fields it fills', () => {
    expect(showsVin([{ key: 'status' }])).toBe(false);
    expect(showsVin([{ key: 'make' }])).toBe(true);
  });
});
