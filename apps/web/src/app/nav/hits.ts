import { can } from '@/access';
import type { Me, Unit } from '@/api';
import { hasCamera } from '@/domain/camera';
import { m } from '@/paraglide/messages.js';
import { SCREENS } from './items';
import type { Hit } from './types';

/** Enough units to pick from without turning the palette into a list to scroll. */
const MAX_UNITS = 6;

/** What the palette offers for a query: screens by name, units by name, plate or device number. */
export function hitsFor(query: string, units: readonly Unit[] | null, me: Me): Hit[] {
  const needle = query.trim().toLowerCase();
  const screens = SCREENS.filter(
    (screen) =>
      (!screen.may || can(me, screen.may)) &&
      (!needle || screen.label.toLowerCase().includes(needle)),
  ).map((screen) => ({
    // A section and its first page share a path, so the name tells their rows apart.
    key: `${screen.to} ${screen.label}`,
    label: screen.label,
    note: screen.note ?? '',
    to: screen.to,
    icon: screen.icon,
    group: m.shell_dialog_group_screens(),
  }));
  if (!needle) return screens;
  const found = (units ?? [])
    .filter((unit) => `${unit.name} ${unit.plate} ${unit.ident}`.toLowerCase().includes(needle))
    .slice(0, MAX_UNITS)
    .map((unit) => ({
      key: unit.id,
      label: unit.name,
      note: [unit.plate, unit.ident].filter(Boolean).join(' · '),
      to: `/?unit=${unit.id}`,
      unit,
      group: m.common_term_units(),
    }));
  // A camera's footage is one more row per unit found: the library, filtered to it.
  const footage = found
    .filter((hit) => hasCamera(hit.unit))
    .map((hit) => ({
      key: `footage-${hit.key}`,
      label: m.shell_text_unit_footage({ name: hit.label }),
      note: m.shell_nav_media_library(),
      to: `/video/library?unit=${hit.key}`,
      group: m.common_term_footage(),
    }));
  return [...found, ...footage, ...screens];
}
