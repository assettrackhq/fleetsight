import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Scrubber, snap } from './chrome';

afterEach(() => {
  vi.unstubAllGlobals();
});

const scrubber = (max: number, marks: { at: number; label: string }[]) =>
  renderToStaticMarkup(<Scrubber value={0} max={max} onSeek={() => {}} marks={marks} />);

function sliderHtml(html: string) {
  const start = html.lastIndexOf('<div', html.indexOf('role="slider"'));
  let depth = 0;
  for (const tag of html.slice(start).matchAll(/<(\/?)div\b[^>]*>/g)) {
    depth += tag[1] ? -1 : 1;
    if (depth === 0) return html.slice(start, start + (tag.index ?? 0) + tag[0].length);
  }
  return '';
}

describe('Scrubber', () => {
  it('places a mark at zero without dividing by a zero max', () => {
    const html = scrubber(0, [{ at: 0, label: 'Now' }]);
    expect(html).not.toContain('NaN');
    expect(html).toContain('aria-label="Now"');
  });

  it('renders marks as siblings of the slider, not inside it', () => {
    const html = scrubber(10, [{ at: 5, label: 'Event' }]);
    expect(sliderHtml(html)).toContain('role="slider"');
    expect(sliderHtml(html)).not.toContain('<button');
    expect(html).toContain('<button');
    expect(html).toContain('aria-label="Event"');
  });
});

describe('snap', () => {
  it('names the file with the local save time rather than UTC', () => {
    class LocalDate extends Date {
      constructor() {
        super('2026-12-17T23:45:06.000Z');
      }
      getFullYear() {
        return 2026;
      }
      getMonth() {
        return 11;
      }
      getDate() {
        return 18;
      }
      getHours() {
        return 7;
      }
      getMinutes() {
        return 45;
      }
      getSeconds() {
        return 6;
      }
    }
    vi.stubGlobal('Date', LocalDate);
    const click = vi.fn();
    const link = { download: '', href: '', click };
    const drawImage = vi.fn();
    vi.stubGlobal('document', {
      createElement: (tag: string) =>
        tag === 'canvas'
          ? {
              width: 0,
              height: 0,
              getContext: () => ({ drawImage }),
              toDataURL: () => 'data:image/png;base64,x',
            }
          : link,
    });

    snap({ videoWidth: 100, videoHeight: 50 } as HTMLVideoElement, 'Front cam');

    expect(link.download).toBe('Front-cam-2026-12-18-07-45-06.png');
    expect(click).toHaveBeenCalledOnce();
  });
});
