import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, test, vi } from 'vitest';
import type { Zone } from '@/api/schema';
import { ZoneLayer } from './zones';

vi.mock('@maplibre/maplibre-react-native', () => ({
  GeoJSONSource: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Layer: ({ id, type, layout }: { id: string; type: string; layout?: object }) => (
    <div data-layer={id} data-kind={type} data-layout={JSON.stringify(layout)} />
  ),
}));
vi.mock('react-native', () => ({ StyleSheet: { hairlineWidth: 0.5 } }));
vi.mock('@/theme', () => ({ useTheme: () => ({ c: { card: '#fff' } }) }));
vi.mock('@/ui', () => ({
  Frame: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

const zone = {
  id: 'fixture-yard',
  name: 'Depot yard',
  colour: '#007aff',
  shape: { kind: 'circle', lat: 36.72, lon: -4.52, radiusM: 180 },
} as Zone;

afterEach(() => vi.unstubAllEnvs());

async function drawn(): Promise<ReactTestRenderer> {
  let widget!: ReactTestRenderer;
  await act(async () => {
    widget = create(<ZoneLayer zones={[zone]} />);
  });
  return widget;
}

function layer(widget: ReactTestRenderer, id: string) {
  return widget.root.find((node) => node.type === 'div' && node.props['data-layer'] === id);
}

async function remove(widget: ReactTestRenderer): Promise<void> {
  await act(async () => widget.unmount());
}

test('normal maps retain zone names and their font', async () => {
  vi.stubEnv('EXPO_PUBLIC_HOSTED_MAP_OFFLINE', 'false');
  const widget = await drawn();
  expect(layer(widget, 'zone-names').props['data-kind']).toBe('symbol');
  expect(layer(widget, 'zone-names').props['data-layout']).toContain('Open Sans Bold');
  await remove(widget);
});

test('offline hosted maps retain zone fill and outlines without emitting a name text layer', async () => {
  vi.stubEnv('EXPO_PUBLIC_HOSTED_MAP_OFFLINE', 'true');
  const widget = await drawn();
  expect(() => layer(widget, 'zone-names')).toThrow();
  for (const id of ['zones-band', 'zones-fill', 'zones-line']) {
    expect(layer(widget, id).props['data-kind']).toBe(id === 'zones-fill' ? 'fill' : 'line');
  }
  await remove(widget);
});
