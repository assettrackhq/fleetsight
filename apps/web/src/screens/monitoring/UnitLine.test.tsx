import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';
import type { Sensor, Unit } from '@/api';
import { unit } from '@/mock/fixtures/units';
import { chosenChips } from './lines';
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
const line = (names: string[], sensors: Sensor[] | undefined, of = van(), tasks = true) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <UnitLine
        unit={of}
        chosen={false}
        onPick={() => {}}
        tasks={tasks}
        chips={chosenChips(
          names.map((n) => `sensor:${n}`),
          [],
        )}
        sensors={sensors}
        actions={<button type="button">Act</button>}
      />
    </MemoryRouter>,
  );

it('lays every target beside the name, never inside another', () => {
  const html = line(['a', 'b'], [sensor('A'), sensor('B')], van({ openEvents: 2 }));
  let depth = 0;
  for (const [tag] of html.matchAll(/<\/?(?:button|a)\b/g)) {
    depth += tag.startsWith('</') ? -1 : 1;
    expect(depth).toBeLessThanOrEqual(1);
  }
  // The name, two sensors, "+N" and the action.
  expect(html.match(/<button/g)).toHaveLength(5);
  expect(html).not.toContain('AB 1');
});

it('counts open tasks to nine, links them to Tasks, and keeps the slot at none', () => {
  const many = line([], [], van({ openEvents: 12 }));
  expect(many).toContain('href="/events?unit=v1"');
  expect(many).toContain('aria-label="12 open tasks"');
  expect(many).toContain('9+<');
  expect(line([], [], van({ openEvents: 1 }))).toContain('aria-label="1 open task"');
  const none = line([], [], van({ openEvents: 0 }));
  expect(none).not.toContain('open task');
  expect(none).toContain('w-10');
  expect(line([], [], van({ openEvents: 2 }), false)).not.toContain('open task');
});

it('writes a value tight, and a dash where there is none or no such sensor', () => {
  expect(line(['a'], [sensor('A')])).toContain('>12.6V<');
  expect(line(['a'], [sensor('A', { value: 'N/A', raw: null, at: null })])).toContain('>—<');
  expect(line(['b'], [sensor('A')])).toContain('aria-label="b: —"');
  // Not known yet is not "none".
  expect(line(['a'], undefined)).not.toContain('—');
});

it('is red behind "+N" when a sensor there is, and wears no colour once offline', () => {
  const sensors = [sensor('A'), sensor('B', { tone: 'red' })];
  expect(line(['a', 'b'], sensors)).toContain('1 more sensor, in alarm');
  expect(line(['b', 'a'], sensors)).toMatch(/1 more sensor</);
  const quiet = line(['a', 'b'], sensors, van({}, 'offline'));
  expect(quiet).toContain('Offline');
  expect(quiet).not.toContain('text-danger');
});
