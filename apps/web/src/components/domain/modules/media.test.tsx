import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Me, Media, MediaPage, Unit } from '@/api';
import { adoptLimits } from '@/app/limits';
import { addDays, ofDay, type When } from '@/domain/period';
import { todayYmd } from '@/domain/time';
import { m } from '@/paraglide/messages.js';
import { TIMELINE_DAYS } from './feed';

const { load } = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useLoad: load,
}));
vi.mock('@/components/domain/media/card', () => ({
  MediaCard: ({ item }: { item: Media }) => <span>{item.id}</span>,
}));

adoptLimits({ mediaPageMost: 100 } as Parameters<typeof adoptLimits>[0]);

const { inReachWindow, MediaModule } = await import('./media');

const idle = { data: null, error: null, loading: false, reload: () => {} };
const when = (ymd: string): When => ({ ymd, period: ofDay(ymd), setYmd: () => {} });
const unit = {
  id: 'v1',
  name: 'Van 1',
  connected: true,
  channels: [],
  cameraLastClipAt: null,
} as unknown as Unit;
const me = { role: 'owner' } as unknown as Me;
const draw = (ymd: string) =>
  renderToStaticMarkup(
    <MediaModule unit={unit} me={me} when={when(ymd)} picked={null} onPick={() => {}} />,
  );

afterEach(() => {
  load.mockReset();
});

describe('the media reach window', () => {
  const today = '2026-12-17';

  it('covers the last TIMELINE_DAYS days ending today, not earlier ones', () => {
    expect(inReachWindow(today, today)).toBe(true);
    expect(inReachWindow(addDays(today, 1 - TIMELINE_DAYS), today)).toBe(true);
    expect(inReachWindow(addDays(today, -TIMELINE_DAYS), today)).toBe(false);
    expect(inReachWindow(addDays(today, 1), today)).toBe(false);
  });

  it('shows a retry state when the reach read fails', () => {
    load.mockReturnValue({ ...idle, error: 'boom' });
    const html = draw(todayYmd());
    expect(html).toContain(m.common_error_unreachable());
    expect(html).toContain('boom');
    expect(html).toContain(m.common_button_try_again());
  });

  it('reads a day outside the reach on its own and shows its failure', () => {
    const today = todayYmd();
    const old = addDays(today, -TIMELINE_DAYS - 10);
    const reachFrom = ofDay(addDays(today, 1 - TIMELINE_DAYS)).from;
    const empty: MediaPage = { media: [], total: 0, page: 1, pageSize: 100 };
    load.mockImplementation((path: string | null) => {
      if (!path) return idle;
      const from = new URLSearchParams(path.split('?')[1]).get('from');
      if (from === reachFrom) return { ...idle, data: empty };
      return { ...idle, error: 'own failed' };
    });
    const html = draw(old);
    expect(html).toContain('own failed');
    expect(html).toContain(m.common_button_try_again());
  });

  it('says when a day shows only the newest page of its media', () => {
    const today = todayYmd();
    const old = addDays(today, -TIMELINE_DAYS - 10);
    const reachFrom = ofDay(addDays(today, 1 - TIMELINE_DAYS)).from;
    const one: Media = {
      id: 'm1',
      ident: 'cam1',
      vehicleId: 'v1',
      vehicleName: 'Van 1',
      kind: 'clip',
      source: 'live',
      startedAt: `${old}T10:00:00.000Z`,
      durationMs: 1000,
      sizeBytes: 100,
      status: 'ready',
      story: { kind: 'file', id: 's1', by: null, at: null },
    } as unknown as Media;
    load.mockImplementation((path: string | null) => {
      if (!path) return idle;
      const from = new URLSearchParams(path.split('?')[1]).get('from');
      if (from === reachFrom)
        return { ...idle, data: { media: [], total: 0, page: 1, pageSize: 100 } };
      if (from === ofDay(old).from)
        return { ...idle, data: { media: [one], total: 2, page: 1, pageSize: 1 } };
      return { ...idle, data: { media: [], total: 0, page: 1, pageSize: 100 } };
    });
    const html = draw(old);
    expect(html).toContain('m1');
    expect(html).toContain('Newest 1 of 2');
  });
});
