import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { fixtureUnit } from '@/api/navigation.fixture';
import UnitScreen from '../../app/(app)/(fleet)/unit/[id]/index';

const navigation = vi.hoisted(() => ({ href: vi.fn() }));
vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ id: 'fixture-1' }),
}));
vi.mock('@/api/hooks', () => ({
  usePoll: (path: string) => ({
    data: path === '/v1/vehicles/{id}' ? fixtureUnit(1) : { sensors: [] },
    error: null,
    pending: false,
    loading: false,
  }),
  useSend: () => ({ send: vi.fn(async () => null) }),
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    readerTimezone: 'Europe/Berlin',
    measurement: { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' },
  }),
}));
vi.mock('@/flows/go', () => ({ go: (href: unknown) => () => navigation.href(href) }));
vi.mock('@/map', () => ({ FleetMap: () => null }));
vi.mock('@/media', () => ({ LiveView: () => null }));
vi.mock('@/provenance/UnitSensorSources', () => ({ UnitSensorSources: () => null }));
vi.mock('react-native', () => ({
  StyleSheet: { hairlineWidth: 1 },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/ui', () => ({
  Busy: () => null,
  Button: () => null,
  Group: ({ children, title }: { children?: ReactNode; title?: string }) => (
    <section>
      {title}
      {children}
    </section>
  ),
  Icon: () => null,
  Inset: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  ListRow: ({ title, onPress }: { title: string; onPress?: () => void }) => (
    <button type="button" onClick={onPress}>
      {title}
    </button>
  ),
  Page: ({ children }: { children?: ReactNode }) => <main>{children}</main>,
  Pill: () => null,
  Refusal: ({ children }: { children?: ReactNode }) => <aside>{children}</aside>,
  Row: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Tap: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  TownsCredit: () => null,
  Txt: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));

describe('unit recordings entry', () => {
  it('composes its real reader-local daily route without a role or device-capability gate', () => {
    vi.setSystemTime(new Date('2026-12-25T12:00:00.000Z'));
    expect(renderToStaticMarkup(<UnitScreen />)).toContain('SD card &amp; stills');
    expect(navigation.href).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('preserves the unit input and uses the typed recordings destination', async () => {
    const { act, create } = await import('react-test-renderer');
    let screen: ReturnType<typeof create> | undefined;
    await act(async () => {
      screen = create(<UnitScreen />);
    });
    await act(async () => screen?.root.findByProps({ title: 'SD card & stills' }).props.onPress());
    expect(navigation.href).toHaveBeenCalledWith({
      pathname: '/unit/[id]/recordings',
      params: { id: 'fixture-1', day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) },
    });
    await act(async () => screen?.unmount());
  });
});
