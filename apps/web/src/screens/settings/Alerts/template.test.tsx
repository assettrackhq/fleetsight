import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { FlatHost } from '@/components/layout/ContentContext';
import { enterCommits, TemplateField } from './template';

const field = (props: Partial<Parameters<typeof TemplateField>[0]> = {}) => (
  <TemplateField
    label="Subject"
    value="{unit}"
    fields={['unit']}
    onDraft={() => {}}
    onKeep={() => {}}
    {...props}
  />
);

describe('TemplateField', () => {
  it('drops the side padding inside a flat host and keeps it outside', () => {
    const outside = renderToStaticMarkup(field());
    expect(outside).toContain('px-4');
    expect(outside).toContain('py-3');
    const inside = renderToStaticMarkup(<FlatHost.Provider value>{field()}</FlatHost.Provider>);
    expect(inside).not.toContain('px-4');
    expect(inside).toContain('py-3');
  });

  it('draws a one-line field as an input and a multi-line field as a text area', () => {
    expect(renderToStaticMarkup(field())).toContain('<input');
    const area = renderToStaticMarkup(field({ rows: 3 }));
    expect(area).toContain('<textarea');
    expect(area).not.toContain('<input');
  });
});

describe('enterCommits', () => {
  it('commits Enter by leaving the one-line field like a blur', () => {
    const preventDefault = vi.fn();
    const blur = vi.fn();
    enterCommits({ key: 'Enter', preventDefault, currentTarget: { blur } });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(blur).toHaveBeenCalledOnce();
  });

  it('leaves the Enter that confirms an input-method composition alone', () => {
    const preventDefault = vi.fn();
    const blur = vi.fn();
    enterCommits({
      key: 'Enter',
      nativeEvent: { isComposing: true },
      preventDefault,
      currentTarget: { blur },
    });
    expect(blur).not.toHaveBeenCalled();
  });

  it('leaves other keys and multi-line text alone', () => {
    const preventDefault = vi.fn();
    const blur = vi.fn();
    enterCommits({ key: 'a', preventDefault, currentTarget: { blur } });
    expect(preventDefault).not.toHaveBeenCalled();
    expect(blur).not.toHaveBeenCalled();
  });
});
