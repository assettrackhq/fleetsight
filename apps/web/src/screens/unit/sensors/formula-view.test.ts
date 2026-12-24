import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { FormulaInput } from './formula';

it('links the formula field to its error and leaves it a textbox', () => {
  const html = renderToStaticMarkup(
    createElement(FormulaInput, {
      label: 'Formula',
      value: 'a +',
      onChange: () => {},
      parameters: [],
      names: [],
      error: 'unexpected end',
    }),
  );
  expect(html).not.toContain('role="combobox"');
  const errorId = html.match(/<p id="([^"]+)" role="alert"/)?.[1];
  if (!errorId) throw new Error('the formula error has no id');
  expect(html).toContain(`aria-describedby="${errorId}"`);
  expect(html).toContain('unexpected end');
});
