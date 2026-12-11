import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it } from 'vitest';
import { dist, setDistanceUnit } from '@/format';
import { useDistanceUnit } from './useDistanceUnit';

afterEach(() => setDistanceUnit('km'));

function Reading() {
  return <>{dist(10)}</>;
}

function Shell({ unit }: { unit: 'km' | 'mi' | undefined }) {
  useDistanceUnit(unit);
  return <Reading />;
}

it('formats in miles in the same pass that learns the unit', () => {
  expect(renderToStaticMarkup(<Shell unit="mi" />)).toBe('6.2 mi');
});

it('keeps the last unit while the setting is not loaded', () => {
  renderToStaticMarkup(<Shell unit="mi" />);
  expect(renderToStaticMarkup(<Shell unit={undefined} />)).toBe('6.2 mi');
});
