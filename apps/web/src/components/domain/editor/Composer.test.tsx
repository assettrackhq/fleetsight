import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Composer } from './Composer';

describe('Composer', () => {
  it('marks only the format tools as pressed toggles', () => {
    const markup = renderToStaticMarkup(<Composer busy={false} onPost={async () => {}} />);
    expect(markup.match(/aria-pressed=/g) ?? []).toHaveLength(3);
  });
});
