import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FlatHost } from '@/components/layout/ContentContext';
import { TemplateField } from './template';

const field = (
  <TemplateField
    label="Subject"
    value="{unit}"
    fields={['unit']}
    onDraft={() => {}}
    onKeep={() => {}}
  />
);

describe('TemplateField', () => {
  it('drops the side padding inside a flat host and keeps it outside', () => {
    const outside = renderToStaticMarkup(field);
    expect(outside).toContain('px-4');
    expect(outside).toContain('py-3');
    const inside = renderToStaticMarkup(<FlatHost.Provider value>{field}</FlatHost.Provider>);
    expect(inside).not.toContain('px-4');
    expect(inside).toContain('py-3');
  });
});
