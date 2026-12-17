import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FootageVideo } from './video';
import type { EventClock, FootageSource } from './window';

const photo = { id: 'p1', channel: 1 } as unknown as FootageSource['media'][number];
const source = (src?: (id: string) => string): FootageSource => ({
  vehicleId: null,
  media: [],
  window: { from: 0, to: 1 },
  mark: null,
  src,
});

const htmlOf = (src?: (id: string) => string) =>
  renderToStaticMarkup(
    <FootageVideo
      source={source(src)}
      clips={[]}
      waiting={[]}
      photos={[photo]}
      name={() => 'Camera'}
      state={{ off: [], setOff: () => {}, zoomed: 'p1', setZoomed: () => {} }}
      map={{ on: false, set: () => {} }}
      mapTile={null}
      ticks={[]}
      clock={{ player: { current: null } } as unknown as EventClock}
    />,
  );

const count = (html: string, needle: string) => html.split(needle).length - 1;

describe('FootageVideo', () => {
  it('loads a shared photo thumbnail and lightbox through the source resolver', () => {
    const html = htmlOf((id) => `/v1/share/token/file?k=secret&id=${id}`).replaceAll('&amp;', '&');
    expect(count(html, 'src="/v1/share/token/file?k=secret&id=p1"')).toBe(2);
    expect(html).not.toContain('/v1/media/p1/file');
  });

  it('falls back to the media route when no resolver is given', () => {
    const html = htmlOf();
    expect(count(html, 'src="/v1/media/p1/file"')).toBe(2);
  });
});
