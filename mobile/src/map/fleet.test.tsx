import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, test, vi } from 'vitest';
import type { Unit } from '@/api/schema';
import { FleetMap } from './fleet';

vi.mock('@maplibre/maplibre-react-native', () => ({
  GeoJSONSource: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Layer: ({ id, type, layout }: { id: string; type: string; layout?: object }) => (
    <div data-layer={id} data-kind={type} data-layout={JSON.stringify(layout)} />
  ),
}));
vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  StyleSheet: { hairlineWidth: 0.5 },
}));
vi.mock('@/theme', () => ({
  FIXED: { ink: '#111111' },
  toneColor: () => '#007aff',
  useTheme: () => ({ c: { card: '#ffffff', foreground: '#111111' } }),
}));
vi.mock('./frame', () => ({
  Frame: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock('./zones', () => ({ ZoneLayer: () => null }));

const units = [
  { id: 'fixture-one', status: 'idle', position: { latitude: 57.7, longitude: 12 } },
  { id: 'fixture-two', status: 'idle', position: { latitude: 57.71, longitude: 12.01 } },
] as Unit[];

afterEach(() => vi.unstubAllEnvs());

async function drawn(): Promise<ReactTestRenderer> {
  let widget!: ReactTestRenderer;
  await act(async () => {
    widget = create(<FleetMap units={units} />);
  });
  return widget;
}

async function remove(widget: ReactTestRenderer): Promise<void> {
  await act(async () => widget.unmount());
}

function layer(widget: ReactTestRenderer, id: string) {
  return widget.root.find((node) => node.type === 'div' && node.props['data-layer'] === id);
}

test('normal maps retain the cluster count text and font', async () => {
  vi.stubEnv('EXPO_PUBLIC_HOSTED_MAP_OFFLINE', 'false');
  const widget = await drawn();
  expect(layer(widget, 'fleet-counts').props['data-kind']).toBe('symbol');
  expect(layer(widget, 'fleet-counts').props['data-layout']).toContain('Open Sans Bold');
  expect(layer(widget, 'fleet-counts').props['data-layout']).toContain('point_count_abbreviated');
  expect(layer(widget, 'fleet-clusters').props['data-kind']).toBe('circle');
  await remove(widget);
});

test('offline hosted maps keep cluster circles and dots without emitting a font text layer', async () => {
  vi.stubEnv('EXPO_PUBLIC_HOSTED_MAP_OFFLINE', 'true');
  const widget = await drawn();
  expect(() => layer(widget, 'fleet-counts')).toThrow();
  expect(layer(widget, 'fleet-clusters').props['data-kind']).toBe('circle');
  expect(layer(widget, 'fleet-dots').props['data-kind']).toBe('circle');
  expect(
    widget.root.findAll(
      (node) =>
        node.type === 'div' &&
        node.props['data-kind'] === 'symbol' &&
        JSON.stringify(node.props['data-layout']).includes('text-font'),
    ),
  ).toHaveLength(0);
  await remove(widget);
});
