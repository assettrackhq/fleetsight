import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EventPlayer, onScreen, rebased } from './player';

const START = '2026-03-10T09:00:00.000Z';
const part = (id: string, lane: string, src = `/${id}.mp4`) => ({
  id,
  src,
  startedAt: START,
  durationMs: 60_000,
  label: id,
  lane,
});

describe('onScreen', () => {
  it('keeps hidden and soloed-away clips out of the clock', () => {
    expect(onScreen('a', 'A', ['a'], null)).toBe(true);
    expect(onScreen('a', 'A', ['b'], null)).toBe(false);
    expect(onScreen('a', 'A', ['a', 'b'], 'B')).toBe(false);
    expect(onScreen('b', 'B', ['a', 'b'], 'B')).toBe(true);
    expect(onScreen('b', 'B', ['a', 'b'], 'map')).toBe(false);
  });
});

describe('rebased', () => {
  it('keeps the same instant when an earlier clip moves the bar start', () => {
    const zero = Date.parse(START);
    expect(rebased(5, zero, zero - 2_000)).toBe(7);
    expect(rebased(5, zero, zero)).toBe(5);
  });
});

describe('EventPlayer', () => {
  it('plays the sound of the visible front lane and mutes hidden lanes', () => {
    const html = renderToStaticMarkup(
      <EventPlayer
        parts={[part('hidden', 'A'), part('visible', 'B')]}
        shown={['visible']}
        ticks={[]}
      />,
    );
    const tag = (id: string) =>
      html.match(new RegExp(`<video[^>]*src="/${id}\\.mp4"[^>]*>`))?.[0] ?? '';
    expect(tag('hidden')).toContain('muted=""');
    expect(tag('visible')).not.toContain('muted=""');
  });

  it('adds download to a source that already has a query', () => {
    const html = renderToStaticMarkup(
      <EventPlayer
        parts={[part('clip', 'A', '/v1/share/token/file?k=1&id=clip')]}
        shown={['clip']}
        ticks={[]}
        mayDownload
      />,
    );
    const decoded = html.replaceAll('&amp;', '&');
    expect(decoded).toContain('href="/v1/share/token/file?k=1&id=clip&download=1"');
  });
});
