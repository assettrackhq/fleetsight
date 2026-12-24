import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import type { Me, Unit } from '@/api';
import { m } from '@/paraglide/messages.js';
import { ActionsCard } from './actions';
import { refusal } from './meta';
import { OutputsCard } from './outputs';
import type { Commands } from './send';

const unit = {
  id: 'u1',
  name: 'Van 3',
  connected: true,
  protocol: null,
  position: { speed: 0 },
} as Unit;
const me = (role: Me['role']) => ({ role }) as Me;
const commands: Commands = {
  busy: false,
  error: null,
  clear: () => {},
  order: async () => true,
  withdraw: async () => {},
};

test('each action button names its own command', () => {
  const html = renderToStaticMarkup(
    createElement(ActionsCard, { unit, me: me('owner'), commands }),
  );
  expect(html).toMatch(/aria-label="Request position[^"]*Send"/);
  expect(html).toMatch(/aria-label="Reboot[^"]*Send"/);
});

test('a refusal is readable text in the row, not only a hover title', () => {
  const viewer = me('viewer');
  const why = refusal(viewer, unit, 'reboot');
  expect(why).toBe(m.commands_tip_not_allowed());
  const html = renderToStaticMarkup(createElement(ActionsCard, { unit, me: viewer, commands }));
  const button = html.match(/<button[^>]*aria-label="Reboot[^>]*>/)?.[0];
  const id = button?.match(/aria-describedby="([^"]+)"/)?.[1];
  expect(html.split(` id="${id}"`)[1]?.split('</span>')[0]).toContain(String(why));
});

test('each output button names its output and state, and says why it is disabled', () => {
  const owner = renderToStaticMarkup(
    createElement(OutputsCard, { unit, me: me('owner'), commands }),
  );
  expect(owner).toContain('aria-label="Output 1 on"');
  expect(owner).toContain('aria-label="Output 1 off"');

  const viewer = me('viewer');
  const why = refusal(viewer, unit, 'output.set');
  expect(why).toBe(m.commands_tip_owner_only());
  const disabled = renderToStaticMarkup(createElement(OutputsCard, { unit, me: viewer, commands }));
  const id = disabled.match(/aria-describedby="([^"]+)"/)?.[1];
  expect(disabled.split(` id="${id}"`)[1]?.split('</span>')[0]).toContain(String(why));
});
