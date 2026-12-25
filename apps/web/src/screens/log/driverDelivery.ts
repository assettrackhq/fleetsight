import {
  type CommandState,
  type DriverMessageResult,
  driverMessageHistory,
} from '@routly/contract';
import { m } from '@/paraglide/messages.js';

type Result = Pick<DriverMessageResult, 'driverId' | 'outcome' | 'error' | 'delivery'>;
export type DriverDelivery = Result & { key: string };

/** Repeated assignment paths in old audit payloads name one command only once. */
export function driverDeliveries(detail: string | null): DriverDelivery[] {
  const parsed = driverMessageHistory.safeParse(parse(detail));
  if (!parsed.success) return [];
  const unique = new Map<string, DriverDelivery>();
  for (const result of parsed.data.results) {
    if (!result.delivery && result.outcome !== 'accepted' && !result.error) continue;
    const key = result.delivery?.commandId ?? result.driverId;
    if (!unique.has(key)) unique.set(key, { ...result, key });
  }
  return [...unique.values()];
}

const parse = (detail: string | null): unknown => {
  try {
    return detail ? JSON.parse(detail) : null;
  } catch {
    return null;
  }
};

export function deliveryFailed(state: CommandState | null, error: string | null): boolean {
  return state === null ? error !== null : ['failed', 'expired', 'cancelled'].includes(state);
}

export function deliveryLabel(state: CommandState | null, error: string | null): string {
  if (state === null)
    return error
      ? m.settings_badge_driver_delivery_failed()
      : m.settings_badge_driver_delivery_awaiting();
  return {
    queued: m.settings_badge_driver_delivery_awaiting(),
    sent: m.settings_badge_driver_delivery_accepted(),
    answered: m.settings_badge_driver_delivery_replied(),
    failed: m.settings_badge_driver_delivery_failed(),
    expired: m.settings_badge_driver_delivery_failed(),
    cancelled: m.settings_badge_driver_delivery_failed(),
  }[state];
}
