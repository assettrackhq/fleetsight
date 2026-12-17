import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { StageControls } from './stage';

describe('StageControls', () => {
  it('names the playback rate in the speed button label', () => {
    const html = renderToStaticMarkup(
      <StageControls
        playing={false}
        muted={false}
        full={false}
        rate={2}
        alone={false}
        onToggle={() => {}}
        onMute={() => {}}
        onRate={() => {}}
        onAll={() => {}}
        onFull={() => {}}
      >
        <span />
        <span />
      </StageControls>,
    );
    expect(html).toContain('aria-label="Speed 2×"');
    expect(html).toContain('>2×</button>');
  });
});
