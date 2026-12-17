import type { Message, Unit } from '@fleetsight/contract';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const load = vi.hoisted(() => ({
  data: null as { messages: Message[]; more: boolean } | null,
  error: null as string | null,
}));

vi.mock('@/api', async (real) => ({
  ...(await real<Record<string, unknown>>()),
  useLoad: () => ({ ...load, loading: false, reload: () => {} }),
}));

import { delay, MessageDetails } from './MessageDetails';

const timed = (timestamp: string, receivedAt: string | null): Message =>
  ({ timestamp, receivedAt }) as Message;

const message: Message = {
  timestamp: '2026-01-01T00:00:00.000Z',
  receivedAt: '2026-01-01T00:00:02.000Z',
  kind: null,
  position: {
    latitude: 1,
    longitude: 2,
    altitude: 3,
    speed: 4,
    direction: 5,
    satellites: null,
  },
  alarms: [],
  params: {
    'position.valid': true,
    'engine.ignition.status': false,
    'gsm.signal.level': 5,
    'vehicle.mileage': 100,
  },
  sensors: {},
};

const unit = { id: 'u1' } as Unit;
const at = '2026-01-01T00:00:00.000Z';

beforeEach(() => {
  load.data = null;
  load.error = null;
});

describe('delay', () => {
  it('reads a delay just under an hour as one hour, not sixty minutes', () => {
    expect(delay(timed('2026-01-01T00:00:00.000Z', '2026-01-01T00:59:30.000Z'))).toBe('+1 h');
  });
});

describe('MessageDetails', () => {
  it('shows the load error instead of skeletons that never end', () => {
    load.error = 'Server unavailable';
    const out = renderToStaticMarkup(<MessageDetails unit={unit} at={at} />);
    expect(out).toContain('Server unavailable');
  });

  it('shows a dash for satellites the device did not report', () => {
    load.data = { messages: [message], more: false };
    const out = renderToStaticMarkup(<MessageDetails unit={unit} at={at} />);
    const value = out.match(/Satellites<\/dt><dd[^>]*><span[^>]*>([^<]*)</)?.[1];
    expect(value).toBe('—');
  });
});
