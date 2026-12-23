import { expect, it } from 'vitest';
import { answer } from './dashboards/answer';
import { events } from './fixtures';
import { hotspotsOf } from './hotspots';

it('names the places of a demo report as the demo map does', () => {
  const spec = {
    source: 'events',
    window: { from: '2026-12-01', to: '2026-12-07' },
    groupBy: [{ field: 'place' }],
    metrics: [{ field: 'events', agg: 'sum' as const }],
    columns: ['place', 'events'],
  };
  const places = answer(spec).rows.map((row) => row.place);
  expect(places.length).toBeGreaterThan(1);
  expect(places).toEqual(hotspotsOf(events).hotspots.map((one) => one.name));
});
