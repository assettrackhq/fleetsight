import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Tag } from '@/components/icons';
import { commitField, FieldRow } from './field-row';

it('keeps a changed value, ignores one as stored, and refuses a blank unless allowed', () => {
  expect(commitField('  Depot ', 'Fleet', false)).toBe('Depot');
  expect(commitField('Fleet', 'Fleet', false)).toBeNull();
  expect(commitField('   ', 'Fleet', false)).toBeNull();
  expect(commitField('', 'Name', true)).toBe('');
});

it('draws the field in the row at the shared control width, without a popover', () => {
  const html = renderToStaticMarkup(
    <FieldRow icon={Tag} label="Name" value="Fleet" onCommit={() => {}} />,
  );
  expect(html).toContain('<label');
  expect(html).toMatch(/<input[^>]*value="Fleet"/);
  expect(html).toContain('w-64');
  expect(html).not.toContain('aria-haspopup');
  expect(html).not.toContain('Chevron');
});

it('shows a unit beside the field and names the input with it as its description', () => {
  const html = renderToStaticMarkup(
    <FieldRow icon={Tag} label="Above" value="90" unit="km/h" onCommit={() => {}} />,
  );
  expect(html).toContain('km/h');
  const described = html.match(/aria-describedby="([^"]+)"/)?.[1];
  if (!described) throw new Error('the field has no unit description');
  expect(html).toContain(`id="${described}"`);
  expect(html).toMatch(/<input[^>]*aria-label="Above"/);
});

it('starts focused and named by its label and placeholder in a creation form', () => {
  const html = renderToStaticMarkup(
    <FieldRow
      icon={Tag}
      label="Name"
      placeholder="Name"
      value=""
      autoFocus
      blank
      onInput={() => {}}
      onCommit={() => {}}
      onEnter={() => {}}
    />,
  );
  expect(html).toMatch(/<label[^>]*>.*Name.*<input/);
  expect(html).toMatch(/<input[^>]*autofocus/);
  expect(html).toMatch(/<input[^>]*data-autofocus=""/);
  expect(html).toContain('placeholder="Name"');
});
