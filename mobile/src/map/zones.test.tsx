import { forwardRef, type ReactNode, useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Zone } from '@/api/schema';
import { ZoneMap } from './zones';

const probe = vi.hoisted(() => ({ fail: true }));
const FALLBACK_TEXT = 'The map is unavailable. The shape is still described below.';
const MAP_MARKER = 'map-ready';

vi.mock('@maplibre/maplibre-react-native', () => ({
  Map: ({
    onDidFailLoadingMap,
    children,
  }: {
    onDidFailLoadingMap?: (event: object) => void;
    children?: ReactNode;
  }) => {
    useEffect(() => {
      if (probe.fail) onDidFailLoadingMap?.({});
    }, [onDidFailLoadingMap]);
    return (
      <div>
        {MAP_MARKER}
        {children}
      </div>
    );
  },
  Camera: forwardRef(() => <div />),
  GeoJSONSource: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Layer: () => null,
}));
vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  StyleSheet: { hairlineWidth: 0.5 },
}));
vi.mock('@/theme', () => ({
  LIFT: {},
  SPACE: { md: 4, xl: 8, xxl: 12 },
  TOUCH: 44,
  useTheme: () => ({ mode: 'light', c: { card: '#ffffff' } }),
}));
vi.mock('@/ui', () => ({
  Glass: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Tap: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Icon: () => null,
}));

const zone: Zone = {
  id: 'fixture-yard',
  name: 'Depot yard',
  shape: { kind: 'circle', lat: 36.72, lon: -4.52, radiusM: 180 },
  colour: '#007aff',
  description: null,
  unitGroups: [],
  zoneGroups: [],
  unitsInside: 2,
  createdAt: '2026-12-25T06:00:00.000Z',
  updatedAt: '2026-12-25T06:00:00.000Z',
};

const text = (widget: ReactTestRenderer) => JSON.stringify(widget.toJSON());

beforeEach(() => {
  probe.fail = true;
});

describe('ZoneMap map unavailability', () => {
  it('shows the caller text equivalent when the native map cannot load', async () => {
    let widget: ReactTestRenderer;
    await act(async () => {
      widget = create(<ZoneMap zone={zone} fallback={<span>{FALLBACK_TEXT}</span>} />);
    });
    expect(text(widget!)).toContain('The map is unavailable. The shape is still described below.');
    expect(text(widget!)).not.toContain(MAP_MARKER);
    await act(async () => widget!.unmount());
  });

  it('draws the map when loading succeeds and keeps the fallback out of view', async () => {
    probe.fail = false;
    let widget: ReactTestRenderer;
    await act(async () => {
      widget = create(<ZoneMap zone={zone} fallback={<span>{FALLBACK_TEXT}</span>} />);
    });
    expect(text(widget!)).toContain(MAP_MARKER);
    expect(text(widget!)).not.toContain('The map is unavailable');
    await act(async () => widget!.unmount());
  });
});
