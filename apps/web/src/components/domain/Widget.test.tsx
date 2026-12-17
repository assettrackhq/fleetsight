import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { keyPicks, WidgetFrame } from './Widget';

describe('WidgetFrame', () => {
  it('takes the body out of reach while editing so its controls do not act under the card', () => {
    const editing = renderToStaticMarkup(
      <WidgetFrame title="Card" editing>
        <button type="button">Inner</button>
      </WidgetFrame>,
    );
    expect(editing).toContain('inert');
    const view = renderToStaticMarkup(
      <WidgetFrame title="Card">
        <button type="button">Inner</button>
      </WidgetFrame>,
    );
    expect(view).not.toContain('inert');
  });

  it('picks on Enter or Space once, and stops the default', () => {
    const pick = vi.fn();
    const press = (key: string, repeat = false) => {
      const preventDefault = vi.fn();
      keyPicks({ key, repeat, preventDefault }, pick);
      return preventDefault.mock.calls.length > 0;
    };
    expect(press('Enter')).toBe(true);
    expect(press(' ')).toBe(true);
    expect(press('Enter', true)).toBe(false);
    expect(press('a')).toBe(false);
    expect(pick).toHaveBeenCalledTimes(2);
  });
});
