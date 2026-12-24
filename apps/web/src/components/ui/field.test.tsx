import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Input, Label, Row, Select } from './field';
import { DayCalendar } from './field/calendar';
import { DateField, TimeField } from './field/date';

const forOf = (html: string) => html.match(/<label[^>]*for="([^"]*)"/)?.[1];
const idOf = (html: string) => html.match(/<(?:input|textarea)[^>]*id="([^"]*)"/)?.[1];

describe('Label', () => {
  it('is a label when it names a control and a caption when it names nothing', () => {
    expect(renderToStaticMarkup(<Label htmlFor="x">Name</Label>)).toContain('<label');
    const alone = renderToStaticMarkup(<Label>Name</Label>);
    expect(alone).not.toContain('<label');
    expect(alone).toContain('<span');
  });
});

describe('Row', () => {
  it('points the caption at the one input under it', () => {
    const html = renderToStaticMarkup(
      <Row label="Email">
        <Input />
      </Row>,
    );
    const target = forOf(html);
    if (!target) throw new Error('the row has no caption target');
    expect(idOf(html)).toBe(target);
  });

  it('leaves an id the call site gave alone', () => {
    const html = renderToStaticMarkup(
      <Row label="Email">
        <Input id="email" />
      </Row>,
    );
    expect(forOf(html)).toBe('email');
    expect(idOf(html)).toBe('email');
  });

  it('names a select with aria-label, because `for` cannot reach a button', () => {
    const html = renderToStaticMarkup(
      <Row label="Role">
        <Select value="admin">
          <option value="admin">Admin</option>
        </Select>
      </Row>,
    );
    expect(forOf(html)).toBeUndefined();
    expect(html).toContain('aria-label="Role"');
  });

  it('does not overwrite an aria-label the call site gave', () => {
    const html = renderToStaticMarkup(
      <Row label="Role">
        <Select value="admin" aria-label="Pick a role">
          <option value="admin">Admin</option>
        </Select>
      </Row>,
    );
    expect(html).toContain('aria-label="Pick a role"');
    expect(html).not.toContain('aria-label="Role"');
  });

  it('names a time field, which is a fieldset', () => {
    const html = renderToStaticMarkup(
      <Row label="From">
        <TimeField value="08:30" onChange={() => {}} />
      </Row>,
    );
    expect(html).toContain('<fieldset');
    expect(html).toContain('aria-label="From"');
    expect(forOf(html)).toBeUndefined();
  });

  it('promises nothing when the row holds more than one control', () => {
    const html = renderToStaticMarkup(
      <Row label="Token">
        <Input value="abc" readOnly />
        <button type="button">Copy</button>
      </Row>,
    );
    expect(forOf(html)).toBeUndefined();
    expect(html).toContain('<span');
  });

  it('promises nothing over plain text', () => {
    const html = renderToStaticMarkup(<Row label="Status">Online</Row>);
    expect(forOf(html)).toBeUndefined();
  });

  it('shows the hint under the control', () => {
    const html = renderToStaticMarkup(
      <Row label="Email" hint="We only use it to sign you in.">
        <Input />
      </Row>,
    );
    expect(html).toContain('We only use it to sign you in.');
  });

  it('draws the month a calendar opens on, with the picked day marked', () => {
    const html = renderToStaticMarkup(
      <DayCalendar
        picked={new Date(2026, 11, 2)}
        from={undefined}
        to={undefined}
        marked={new Set(['2026-12-05'])}
        onPick={() => {}}
        onMonth={undefined}
      />,
    );
    expect(html).toContain('December 2026');
    expect(html).toContain('role="grid"');
    expect(html).toContain('aria-selected="true"');
  });

  it('keeps the calendar out of a closed date field', () => {
    const html = renderToStaticMarkup(
      <DateField value="2026-12-02" onChange={() => {}} aria-label="Day" />,
    );
    expect(html).toContain('aria-label="Day"');
    expect(html).not.toContain('role="grid"');
  });
});
