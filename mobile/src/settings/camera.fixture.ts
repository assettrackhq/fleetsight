import type { CameraHealthReason, Unit } from '@/api/schema';

export const cameraHealthFixture = (
  code: 'offline' | 'channel_lost' | 'storage' | 'lens_covered',
): Unit['cameraHealth'] => ({
  status: 'attention',
  reasons: [
    {
      code,
      channel: code === 'channel_lost' ? 1 : code === 'lens_covered' ? 2 : null,
      since: code === 'offline' ? '2026-12-24T04:00:00.000Z' : '2026-12-25T04:00:00.000Z',
    },
  ],
});
export const cameraReason = (code: CameraHealthReason['code'], channel: number | null = null) => ({
  code,
  channel,
  since: '2026-12-25T05:00:00.000Z',
});
