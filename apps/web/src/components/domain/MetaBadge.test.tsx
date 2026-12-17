import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { MetaBadge } from './MetaBadge';

const MAP = { ok: { label: 'OK', tone: 'success' } } as const;

it('shows a raw value that names an Object.prototype property', () => {
  const html = renderToStaticMarkup(
    <MetaBadge map={MAP} value={'constructor' as unknown as 'ok'} />,
  );
  expect(html).toContain('constructor');
});
