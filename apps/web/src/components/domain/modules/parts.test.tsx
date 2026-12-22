import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import type { Trip } from '@/api';
import { setMeasurement, setThousands } from '@/format';
import { DayHead } from './parts';

const trips = [
  { begin: '2026-12-17T10:00:00.000Z', end: '2026-12-17T11:00:00.000Z', distanceKm: 1234.6 },
] as unknown as Trip[];

const html = () => renderToStaticMarkup(<DayHead ymd="2026-12-17" trips={trips} />);

afterEach(() => {
  setMeasurement({ speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' });
  setThousands('none');
});

describe('the day distance', () => {
  it('follows the install distance unit and thousands grouping', () => {
    setThousands('comma');
    expect(html()).toContain('1,235 km');
    setMeasurement({ speed: 'mph', distance: 'mi', volume: 'l', temperature: 'c' });
    setThousands('none');
    expect(html()).toContain('767 mi');
  });
});
