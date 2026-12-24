// What the console puts in the frame: its links, its settings, its tab titles, and what ⌘K finds
// in it. Another app on the same frame hands over its own `FrameNav` instead.
import { useContext, useEffect, useState } from 'react';
import { type BoardCounts, type EventPage, type Me, type Unit, useLoad } from '@/api';
import { FleetUnits } from '@/components/domain/vehicle-icon';
import type { FrameNav, SidebarCard } from '@/components/layout/Frame';
import { CAMERAS, camerasToLook } from '@/domain/camera';
import { eventName } from '@/domain/meta';
import { DAY_MS } from '@/domain/time';
import { at as when } from '@/format';
import { m } from '@/paraglide/messages.js';
import { type Hit, hitsFor, NAV, screenName } from './nav';
import { recentHits, remember, unitSteps } from './recent';

/** How far back events are searched, and how many are shown. */
const EVENT_REACH_MS = 90 * DAY_MS;
const MAX_EVENTS = 6;

/** The value once it has stopped changing for a moment, so typing does not fire a request a key. */
function useSettled(value: string, ms: number) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/**
 * Places opened lately on an empty query, then units and their footage, events by type, unit or
 * plate, and screens. Tab on a unit lists what can be opened for it.
 */
export function useConsoleHits(query: string, me: Me): Hit[] {
  const units = useContext(FleetUnits);
  const wanted = query.trim();
  const typed = useSettled(wanted, 200);
  // Fixed while the palette is open: a path that moved with the clock would load again every render.
  const [since] = useState(() => Date.now() - EVENT_REACH_MS);
  const searching = typed === wanted && typed.length >= 2;
  const { data: found } = useLoad<EventPage>(
    searching
      ? `/events?q=${encodeURIComponent(typed)}&from=${since}&pageSize=${MAX_EVENTS}`
      : null,
  );
  const events: Hit[] = searching
    ? (found?.events ?? []).map((row) => ({
        key: `event-${row.event.id}`,
        label: eventName(row.event.type, row.event.detail),
        note: `${row.vehicleName ?? row.event.ident} · ${when(row.event.occurredAt)}`,
        to: `/events/${row.event.id}`,
        group: m.common_term_tasks(),
      }))
    : [];
  const base = hitsFor(query, units, me).map((hit) => {
    const unit = hit.unit;
    return unit ? { ...hit, steps: () => unitSteps(unit) } : hit;
  });
  const screens = m.shell_dialog_group_screens();
  return [
    ...(wanted ? [] : recentHits(units)),
    ...base.filter((hit) => hit.group !== screens),
    ...events,
    ...base.filter((hit) => hit.group === screens),
  ];
}

export const CONSOLE_NAV: FrameNav = {
  items: NAV,
  settings: '/settings',
  useHits: useConsoleHits,
  opened: remember,
  screenName,
};

/**
 * One sentence, read off what the console already knows, or no card at all: a fixed
 * "set the install up" panel at the foot of a sidebar outlives the thing it asks for.
 */
export function consoleCard(
  units: readonly Unit[] | null,
  cards: BoardCounts | null,
): SidebarCard | null {
  if (!units) return null;
  if (units.length === 0)
    return {
      title: m.common_empty_no_units(),
      action: m.shell_panel_open_settings(),
      to: '/objects/units',
    };
  if (cards && cards.action_needed > 0)
    return {
      title: m.shell_panel_tasks_need_action({ count: cards.action_needed }),
      action: m.shell_panel_open_board(),
      to: '/events',
    };
  const looking = camerasToLook(units).length;
  if (looking > 0)
    return {
      title: m.shell_panel_cameras_need_looking({ count: looking }),
      action: m.shell_panel_see_which(),
      to: `/?status=${CAMERAS}`,
    };
  return null;
}
