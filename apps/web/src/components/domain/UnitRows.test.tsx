import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChannelMenu } from './UnitRows';

describe('ChannelMenu', () => {
  it('names the channel switch by its channel, not by On or Off', () => {
    const html = renderToStaticMarkup(
      <ChannelMenu
        index={0}
        channel={{ name: 'Front', on: true }}
        onChange={() => {}}
        close={() => {}}
      />,
    );
    expect(html).toContain('aria-label="Channel 1"');
    expect(html).toContain('>On<');
  });
});
