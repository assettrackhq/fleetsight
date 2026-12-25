import { expect, it } from 'vitest';
import type { ReportResult } from '@/api';
import { filmed } from './uptime-model';

it('leaves a unit without a camera out, and keeps one the fleet no longer names', () => {
  const rows = ['Van', 'Tracker', 'Sold'].map((unit) => ({ day: '2026-05-01', unit, hours: 8 }));
  const fleet = [
    { name: 'Van', cameraChannels: 2 },
    { name: 'Tracker', cameraChannels: null },
  ];
  const left = filmed({ rows } as unknown as ReportResult, fleet).rows.map((row) => row.unit);
  expect(left).toEqual(['Van', 'Sold']);
});
