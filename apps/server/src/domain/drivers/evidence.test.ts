import { expect, it } from 'vitest';
import type { Raw } from '../../reports/engine/index.js';
import { annotateFleetDrivers } from './evidence.js';

const at = (hour: number) => Date.parse(`2026-01-01T${String(hour).padStart(2, '0')}:00:00.000Z`);
const spans = [
  {
    driverId: 'outgoing',
    driverName: 'Outgoing',
    from: at(8),
    to: at(9),
    groupIds: [],
    groupNames: {},
  },
  {
    driverId: 'incoming',
    driverName: 'Incoming',
    from: at(9),
    to: at(10),
    groupIds: [],
    groupNames: {},
  },
];

it('attributes a point at handover to the incoming driver only', async () => {
  const rows = await annotateFleetDrivers(
    [{ unitId: 'unit', at: at(9), events: 1 }],
    'events',
    async () => spans,
  );
  const point = rows[0] as Raw;
  expect(point.driverSpans).toEqual([
    {
      id: 'incoming',
      name: 'Incoming',
      from: at(9),
      to: at(9),
      groupIds: [],
    },
  ]);
});

it('keeps an ended assignment out and a final handover point with the incoming driver', async () => {
  const rows = [
    { unitId: 'unit', at: at(8), events: 1 },
    { unitId: 'unit', at: at(9), events: 1 },
  ];
  const evidence = async (withIncoming: boolean, start: number, end: number) =>
    (withIncoming ? spans : spans.slice(0, 1))
      .filter((span) => span.from < end && span.to > start)
      .map((span) => ({
        ...span,
        from: Math.max(start, span.from),
        to: Math.min(end, span.to),
      }));
  const ended = await annotateFleetDrivers(rows, 'events', (_unit, start, end) =>
    evidence(false, start, end),
  );
  expect(ended[1]?.driverSpans).toEqual([]);
  const handover = await annotateFleetDrivers(rows, 'events', (_unit, start, end) =>
    evidence(true, start, end),
  );
  expect(handover[1]?.driverSpans).toEqual([
    { id: 'incoming', name: 'Incoming', from: at(9), to: at(9), groupIds: [] },
  ]);
});
