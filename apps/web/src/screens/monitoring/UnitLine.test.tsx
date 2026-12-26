import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';
import type { Sensor, Unit } from '@/api';
import { unit } from '@/mock/fixtures/units';
import { chosenChips } from './badges';
import { UnitLine } from './UnitLine';

const sensor = (label: string, over: Partial<Sensor> = {}): Sensor => ({
  key: `id-${label}`,
  label,
  value: '12.6 V',
  at: '2026-01-01T00:00:00Z',
  type: 'custom',
  unit: 'V',
  icon: 'battery',
  state: null,
  raw: 12.6,
  ...over,
});
const van = (over: Partial<Unit> = {}, status: Unit['status'] = 'moving') =>
  unit('v1', 'Van 1', 'AB 1', status, { address: 'Main St 1', ...over } as never);
const keyOf = (name: string) => (name === 'events' ? 'open_tasks' : `sensor:${name}`);
const line = (names: string[], sensors: Sensor[] | undefined, of = van()) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <UnitLine
        unit={of}
        chosen={false}
        onPick={() => {}}
        chips={chosenChips(names.map(keyOf), [])}
        sensors={sensors}
      />
    </MemoryRouter>,
  );
const badgeTags = (html: string) => html.match(/<(?:a|button)\b[^>]*\bdata-badge\b[^>]*>/g) ?? [];
const classNames = (tag: string) =>
  (tag.match(/\bclass="([^"]*)"/)?.[1] ?? '').split(/\s+/).filter(Boolean);
const hidden = (tag: string) => classNames(tag).some((name) => name.startsWith('hidden'));

it('lays every target beside the name, never inside another', () => {
  const html = line(['events', 'a', 'b'], [sensor('A'), sensor('B')], van({ openEvents: 12 }));
  let depth = 0;
  for (const [tag] of html.matchAll(/<\/?(?:button|a)\b/g)) {
    depth += tag.startsWith('</') ? -1 : 1;
    expect(depth).toBeLessThanOrEqual(1);
  }
  // The name, two sensors, and the Events link.
  expect(html.match(/<button/g)).toHaveLength(3);
  expect(html.match(/<a\b/g)).toHaveLength(1);
  expect(html).not.toContain('AB 1');
});

it('links the Events badge to the open tasks, with the count read', () => {
  const many = line(['events'], [], van({ openEvents: 12 }));
  expect(many).toContain('href="/events?unit=v1"');
  expect(many).toContain('aria-label="12 open tasks"');
  expect(many).toContain('>12<');
  expect(line(['events'], [], van({ openEvents: 1 }))).toContain('aria-label="1 open task"');
});

it('leaves the Events badge out at none or when it is not chosen', () => {
  const none = line(['events'], [], van({ openEvents: 0 }));
  expect(none).not.toContain('/events?unit=v1');
  expect(none).not.toContain('open task');
  const other = line(['a'], [], van({ openEvents: 12 }));
  expect(other).not.toContain('/events?unit=v1');
});

it('writes a value as it is, and a dash where there is none or no such sensor', () => {
  expect(line(['a'], [sensor('A')])).toContain('>12.6 V<');
  expect(line(['a'], [sensor('A', { value: 'N/A', raw: null, at: null })])).toContain('>–<');
  expect(line(['b'], [sensor('A')])).toContain('aria-label="b: –"');
  // Not known yet is not "none".
  expect(line(['a'], undefined)).not.toContain('–');
  expect(line(['a'], undefined)).toMatch(/<button[^>]*data-badge[^>]*disabled/);
  expect(line(['a'], [])).not.toContain('disabled');
});

it('colours a red reading as danger, and green or blue as quiet', () => {
  expect(line(['a'], [sensor('A', { tone: 'red' })])).toContain('text-danger');
  expect(line(['a'], [sensor('A', { tone: 'green' })])).not.toContain('text-danger');
  expect(line(['a'], [sensor('A', { tone: 'blue' })])).not.toContain('text-danger');
});

it('reads an offline unit at its address, quietens danger, and keeps its Events badge accented', () => {
  const html = line(
    ['events', 'a'],
    [sensor('A', { tone: 'red' })],
    van({ openEvents: 1 }, 'offline'),
  );
  expect(html).toContain('Offline, Main St 1');
  expect(html).not.toContain('text-danger');
  expect(html).toContain('text-accent');
});

it('hides the third badge on the narrowest line, unless zero open events leaves room', () => {
  const three = line(['events', 'a', 'b'], [sensor('A'), sensor('B')], van({ openEvents: 12 }));
  const tags = badgeTags(three);
  expect(tags).toHaveLength(3);
  expect(hidden(tags[0]!)).toBe(false);
  expect(hidden(tags[1]!)).toBe(false);
  expect(hidden(tags[2]!)).toBe(true);

  const zero = line(['events', 'a', 'b'], [sensor('A'), sensor('B')], van({ openEvents: 0 }));
  const drawn = badgeTags(zero);
  expect(drawn).toHaveLength(2);
  expect(drawn[1]).toContain('aria-label="b: 12.6 V"');
  expect(hidden(drawn[1]!)).toBe(false);
});
