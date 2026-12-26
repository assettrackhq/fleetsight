import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { Measurement, UnitCard } from '@/api/schema';
import { DashboardCards } from './Cards';
import { boardItems } from './params';

const probe = vi.hoisted(() => ({ styles: [] as { flexDirection?: string }[] }));
vi.mock('react-native', () => ({
  View: ({ children, style }: { children?: ReactNode; style: { flexDirection?: string } }) => {
    probe.styles.push(style);
    return <div>{children}</div>;
  },
  ScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/theme', () => ({ GUTTER: 16, SPACE: { sm: 4, md: 8, xl: 16 } }));
vi.mock('@/ui', () => ({
  Card: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Empty: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Refusal: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Txt: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Bars: () => <div />,
}));

const card = (key: string, title: string): UnitCard => ({
  key,
  x: 0,
  y: 0,
  w: 12,
  h: 4,
  config: { data: 'map', show: 'map', title, fields: [], only: {} },
});
const units: Measurement = { speed: 'kmh', distance: 'km', temperature: 'c', volume: 'l' };

it('renders saved grid cards in order in one phone column, never as nested twelve-column grids', () => {
  const items = boardItems([card('first', 'Live vehicles'), card('second', 'Fleet list')], []);
  const markup = renderToStaticMarkup(<DashboardCards items={items} units={units} />);
  expect(probe.styles[0]?.flexDirection).toBe('column');
  expect(markup.indexOf('Live vehicles')).toBeLessThan(markup.indexOf('Fleet list'));
  expect(markup).toContain('console');
  expect(probe.styles.some((style) => style.flexDirection === 'row')).toBe(false);
});
