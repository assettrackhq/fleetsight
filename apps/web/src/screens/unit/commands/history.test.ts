import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CommandHistory } from './history';

const html = (commands: [] | null) =>
  renderToStaticMarkup(
    createElement(CommandHistory, {
      commands,
      loading: false,
      mayWithdraw: () => false,
      onWithdraw: () => {},
      busy: false,
      pager: null,
    }),
  );

describe('CommandHistory', () => {
  it('calls the history empty only once it has loaded', () => {
    expect(html([])).toContain('No commands yet');
    expect(html(null)).not.toContain('No commands yet');
  });
});
