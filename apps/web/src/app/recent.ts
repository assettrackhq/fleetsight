// The console's palette beyond a plain search: what can be opened for one unit, and the places
// opened lately.
import type { Unit } from '@/api';
import { ClipStack, History, LensLive, MapIcon, Radio, VehicleFront } from '@/components/icons';
import { hasCamera } from '@/domain/camera';
import { readLocal, writeLocal } from '@/lib/persist';
import { m } from '@/paraglide/messages.js';
import { type Hit, SCREENS } from './nav';

const livePath = (unitId: string) => `/?view=live&unit=${unitId}`;
const footagePath = (unitId: string) => `/video/library?unit=${unitId}`;

/** Everything the palette can open for one unit, a step below the unit's own row. */
export function unitSteps(unit: Unit): Hit[] {
  const row = (key: string, label: string, to: string, icon: Hit['icon']): Hit => ({
    key: `step-${key}-${unit.id}`,
    label,
    note: '',
    to,
    icon,
    group: m.shell_dialog_group_actions(),
  });
  const camera = hasCamera(unit);
  return [
    row('map', m.common_term_map(), `/?unit=${unit.id}`, MapIcon),
    ...(camera ? [row('live', m.common_badge_live(), livePath(unit.id), Radio)] : []),
    row(
      'playback',
      m.monitoring_tab_playback(),
      `/?view=playback&unit=${unit.id}&units=${unit.id}&focus=${unit.id}`,
      History,
    ),
    row('unit', m.shell_menu_unit_page(), `/units/${unit.id}`, VehicleFront),
    row('tasks', m.common_term_tasks(), `/events?unit=${unit.id}`, ClipStack),
    ...(camera ? [row('footage', m.common_term_footage(), footagePath(unit.id), LensLive)] : []),
  ];
}

const RECENT_KEY = 'fs.palette.recent';
/** Enough to come back to this morning's work, few enough to read at a glance. */
const MAX_RECENT = 5;

type Kept = Pick<Hit, 'label' | 'note' | 'to'> & { unitId?: string };

function readKept(): Kept[] {
  try {
    const list = JSON.parse(readLocal(RECENT_KEY, '[]'));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** Puts an opened row at the head of the recent list, once. */
export function remember(hit: Hit) {
  const kept: Kept = {
    label: hit.label,
    note: hit.note,
    to: hit.to,
    ...(hit.unit ? { unitId: hit.unit.id } : {}),
  };
  const rest = readKept().filter((k) => k.to !== hit.to);
  writeLocal(RECENT_KEY, JSON.stringify([kept, ...rest].slice(0, MAX_RECENT)));
}

/**
 * The rows opened lately, newest first, drawn again with their unit or screen icon. A unit that has
 * since gone is dropped rather than shown as a link to nothing, and so is the video of a unit that
 * has no camera now.
 */
export function recentHits(units: readonly Unit[] | null): Hit[] {
  const noVideo = (units ?? [])
    .filter((u) => !hasCamera(u))
    .flatMap((u) => [livePath(u.id), footagePath(u.id)]);
  return readKept().flatMap((k): Hit[] => {
    const unit = k.unitId ? units?.find((u) => u.id === k.unitId) : undefined;
    if ((k.unitId && units && !unit) || noVideo.includes(k.to)) return [];
    const icon = SCREENS.find((s) => s.to === k.to)?.icon;
    return [
      {
        ...k,
        key: `recent-${k.to}`,
        group: m.shell_dialog_group_recent(),
        ...(unit ? { unit } : {}),
        ...(icon ? { icon } : {}),
      },
    ];
  });
}
