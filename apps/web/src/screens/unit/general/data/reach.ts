// Reach: whether a connected camera answers now, asked once as the card showing it opens, and the
// camera's line in words.

import { SECOND_MS } from '@routly/contract/plain';
import { useEffect, useState } from 'react';
import { api, type Reach, type Unit } from '@/api';
import { ago, num } from '@/format';
import { m } from '@/paraglide/messages.js';

/// Two cards showing the camera, or a card mounted twice in development, share one question: each
/// one makes the gateway send the camera a command.
const asking = new Map<string, Promise<Reach | null>>();
const askReach = (id: string) => {
  let asked = asking.get(id);
  if (!asked) {
    asked = api.post<Reach>(`/vehicles/${id}/reach`).catch(() => null);
    asking.set(id, asked);
    asked.finally(() => setTimeout(() => asking.delete(id), 10_000));
  }
  return asked;
};

export type Asked = { id: string; reach: Reach | null };

/** The answer for this exact unit and question; another unit or a closed question never reads it. */
export function reachFor(unit: Unit, wanted: boolean, asked: Asked | null): Reach | null {
  if (!wanted || !unit.connected || asked?.id !== unit.id) return null;
  return asked.reach;
}

/** Whether a connected camera answers now, asked once as its card opens; null until it says. */
export function useReach(unit: Unit, wanted: boolean): Reach | null {
  const [asked, setAsked] = useState<Asked | null>(null);
  const ask = wanted && unit.connected;
  useEffect(() => {
    if (!ask) {
      setAsked(null);
      return;
    }
    let live = true;
    askReach(unit.id).then((reach) => live && setAsked({ id: unit.id, reach }));
    return () => {
      live = false;
    };
  }, [unit.id, ask]);
  return reachFor(unit, wanted, asked);
}

/** The camera's line: whether it is connected, and once asked whether it answers. */
export function cameraText(unit: Unit, reach: Reach | null): string {
  if (!unit.connected)
    return m.unit_badge_quiet_since({ ago: ago(unit.lastActiveAt ?? unit.lastSeenAt) });
  if (reach?.state === 'answered' && reach.rttMs !== null)
    return m.unit_badge_online_answers({ seconds: num(reach.rttMs / SECOND_MS, 1) });
  if (reach?.state === 'silent' || reach?.state === 'not_connected')
    return m.unit_badge_online_silent();
  return unit.lastActiveAt
    ? m.unit_badge_online_active({ ago: ago(unit.lastActiveAt) })
    : m.unit_badge_online();
}
