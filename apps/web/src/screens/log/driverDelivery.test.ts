import { type CommandState, driverMessageHistory } from '@routly/contract';
import { expect, it } from 'vitest';
import { m } from '@/paraglide/messages.js';
import { deliveryFailed, deliveryLabel, driverDeliveries } from './driverDelivery';

it('parses transport-only audit results before command evidence', () => {
  const results = driverMessageHistory.parse({
    target: { driverIds: ['legacy'], groupIds: [] },
    results: [{ driverId: 'legacy', outcome: 'accepted' }],
  }).results;
  expect(results).toEqual([
    { driverId: 'legacy', outcome: 'accepted', error: null, delivery: null },
  ]);
});

it('names transport evidence without claiming a human read receipt', () => {
  const labels = new Map<CommandState, string>([
    ['queued', m.settings_badge_driver_delivery_awaiting()],
    ['sent', m.settings_badge_driver_delivery_accepted()],
    ['answered', m.settings_badge_driver_delivery_replied()],
    ['failed', m.settings_badge_driver_delivery_failed()],
    ['expired', m.settings_badge_driver_delivery_failed()],
  ]);
  for (const [state, label] of labels) expect(deliveryLabel(state, null)).toBe(label);
  expect(deliveryLabel(null, null)).toBe(m.settings_badge_driver_delivery_awaiting());
  expect(deliveryFailed('answered', null)).toBe(false);
  expect(deliveryFailed('failed', 'device: exact refusal')).toBe(true);
  expect(m.settings_tip_driver_delivery_ack()).toContain('not a human receipt');
});

it('shows several assignment paths for one reach only once and preserves the error', () => {
  const delivery = {
    commandId: 'command-1',
    state: 'failed',
    evidence: 'command_registry',
    driverAction: 'not_reported',
  } as const;
  const result = {
    driverId: 'driver-1',
    outcome: 'send_failed',
    error: 'device: exact refusal',
    delivery,
  } as const;
  const results = driverDeliveries(JSON.stringify({ results: [result, result, result] }));
  expect(results).toHaveLength(1);
  expect(results[0]).toMatchObject({ key: 'command-1', error: 'device: exact refusal' });
  expect(driverDeliveries('{malformed')).toEqual([]);
});
