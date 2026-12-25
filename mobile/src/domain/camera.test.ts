import { describe, expect, it } from 'vitest';
import { fixtureUnit } from '@/api/navigation.fixture';
import type { CameraHealthReason, Unit } from '@/api/schema';
import { cameraReason as reason } from '../settings/camera.fixture';
import { cameraHealthLines } from './camera';

const moment = '2026-12-25T05:00:00.000Z';
const unit = (reasons: CameraHealthReason[]): Unit => ({
  ...fixtureUnit(1),
  channels: [
    { name: 'Road', on: true },
    { name: 'Cargo', on: true },
  ],
  cameraHealth: { status: 'attention', reasons },
});

describe('camera health details', () => {
  it('says working and no data without inventing reasons', () => {
    for (const status of ['working', 'no_data'] as const) {
      expect(
        cameraHealthLines({ ...unit([]), cameraHealth: { status, reasons: [] } }, String),
      ).toEqual([]);
    }
  });

  it('covers every offline, lost, storage and covered reason with its own age', () => {
    const lines = cameraHealthLines(
      unit([
        reason('offline'),
        reason('channel_lost', 2),
        reason('storage'),
        reason('lens_covered'),
      ]),
      (iso) => `since ${iso}`,
    );
    expect(lines.map(({ text }) => text)).toEqual([
      `Offline · not reporting · since ${moment}`,
      `No video on Cargo · since ${moment}`,
      `Card missing or failing · since ${moment}`,
      `Lens covered · since ${moment}`,
    ]);
    expect(lines.map(({ reason: item }) => item.code)).toEqual([
      'offline',
      'channel_lost',
      'storage',
      'lens_covered',
    ]);
  });

  it('keeps never-connected and channel-specific covered explanations', () => {
    const lines = cameraHealthLines(
      unit([
        { code: 'offline', since: null, channel: null },
        { code: 'lens_covered', since: null, channel: 1 },
      ]),
      String,
    );
    expect(lines.map(({ text }) => text)).toEqual([
      'Offline · never connected',
      'Lens covered on Road',
    ]);
  });
});
