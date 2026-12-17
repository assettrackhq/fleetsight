import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { atExact } from '@/format';
import { clampTo, keySeek, profilePath, Scrubber } from './scrubber';

test('the speed profile spans the bar and closes on its floor', () => {
  const d = profilePath(
    [
      { at: 0, v: 0 },
      { at: 50, v: 100 },
      { at: 100, v: 50 },
    ],
    { from: 0, to: 100 },
  );
  expect(d.startsWith('M0.0,100L0.0,100.0')).toBe(true);
  expect(d).toContain('L500.0,15.0');
  expect(d.endsWith('L1000.0,100Z')).toBe(true);
  expect(profilePath([], { from: 0, to: 1 })).toBe('');
});

test('clampTo keeps a seek or tick inside the active bounds', () => {
  const bounds = { from: 100, to: 200 };
  expect(clampTo(bounds, 50)).toBe(100);
  expect(clampTo(bounds, 250)).toBe(200);
  expect(clampTo(bounds, 150)).toBe(150);
});

test('slider keys step inside the active scope, not the whole span', () => {
  const range = { from: 100, to: 600 };
  expect(keySeek('ArrowRight', 100, range)).toBe(105);
  expect(keySeek('ArrowUp', 150, range)).toBe(155);
  expect(keySeek('ArrowLeft', 105, range)).toBe(100);
  expect(keySeek('ArrowDown', 150, range)).toBe(145);
  expect(keySeek('PageUp', 200, range)).toBe(250);
  expect(keySeek('PageDown', 200, range)).toBe(150);
  expect(keySeek('Home', 300, range)).toBe(100);
  expect(keySeek('End', 300, range)).toBe(600);
  expect(keySeek('a', 300, range)).toBeNull();
});

test('the slider control is its own element beside the tick and mark buttons', () => {
  const html = renderToStaticMarkup(
    createElement(Scrubber, {
      span: { from: 1000, to: 2000 },
      scope: { from: 1200, to: 1400 },
      trips: [],
      ticks: [{ id: 't1', at: 1300, title: 'Tick' }],
      marks: [{ id: 'm1', from: 1250, to: 1350, title: 'Mark' }],
      t: 1300,
      onSeek: () => {},
      onTick: () => {},
    }),
  );
  expect(html).toContain('role="slider"');
  expect(html).toContain('aria-valuemin="1200"');
  expect(html).toContain('aria-valuemax="1400"');
  expect(html).toContain('aria-orientation="horizontal"');
  expect(html).toContain(`aria-valuetext="${atExact(new Date(1300).toISOString())}"`);
  expect(html).toMatch(/<div[^>]*role="slider"[^>]*><\/div>/);
  expect(html).toContain('<button');
});
