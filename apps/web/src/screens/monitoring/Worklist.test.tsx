import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';
import type { Sensor } from '@/api';
import { ClipStack } from '@/components/icons';
import { unit } from '@/mock/fixtures/units';
import { chosenChips, EVENTS } from './badges';
import { Worklist } from './Worklist';

const icon = renderToStaticMarkup(<ClipStack className="size-3.25" />);

const list = (openEvents: number, badged = true) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <Worklist
        units={[unit('v1', 'Van 1', 'AB 1', 'moving', { openEvents })]}
        chosen={null}
        onPick={() => {}}
        lines={
          badged ? { chips: [EVENTS], readings: null, error: null, onSensor: () => {} } : undefined
        }
      />
    </MemoryRouter>,
  );

it('says how many tasks are open, with the icon Tasks has, and nothing at none', () => {
  const three = list(3);
  expect(three).toContain('aria-label="3 open tasks"');
  expect(three).toContain('title="3 open tasks"');
  expect(three).toContain(`${icon}3<`);
  expect(list(1)).toContain('aria-label="1 open task"');
  for (const none of [list(0), list(3, false)]) {
    expect(none).not.toContain('open task');
    expect(none).not.toContain(icon);
  }
});

it('shows no reading of a card or lens for a unit without a camera', () => {
  const card: Sensor = {
    key: 'c',
    label: 'Card',
    type: 'storage',
    value: '61 %',
    raw: 61,
    unit: '%',
    icon: 'dot',
    state: null,
    at: '2026-01-01T00:00:00Z',
  };
  const badge = (cameraChannels: number | null) =>
    renderToStaticMarkup(
      <MemoryRouter>
        <Worklist
          units={[unit('v1', 'Van 1', 'AB 1', 'moving', { cameraChannels })]}
          chosen={null}
          onPick={() => {}}
          lines={{
            chips: chosenChips(['sensor:card'], []),
            readings: new Map([['v1', [card]]]),
            error: null,
            onSensor: () => {},
          }}
        />
      </MemoryRouter>,
    );
  expect(badge(2)).toContain('61 %');
  expect(badge(null)).not.toContain('61 %');
  expect(badge(null)).toContain('>–<');
});
