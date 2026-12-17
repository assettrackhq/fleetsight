import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Delta } from './badge';

it('draws no change as neither growth nor a fall', () => {
  const html = renderToStaticMarkup(<Delta value={0} suffix="%" />);
  expect(html).toContain('text-muted-foreground');
  expect(html).not.toMatch(/[▲▼+]/);
});

it('marks a rise and a fall', () => {
  expect(renderToStaticMarkup(<Delta value={3} />)).toContain('▲');
  expect(renderToStaticMarkup(<Delta value={-3} />)).toContain('▼');
});
