// The unit list's ⋯: which group narrows the list and the map, whether the list is split into
// groups (only offered when the install has one), and, on the map, the editor of its badges.

import type { UnitGroup } from '@/api';
import { Check, Sliders } from '@/components/icons';
import { MoreMenu } from '@/components/ui/menu';
import { m } from '@/paraglide/messages.js';

export function ListMenu({
  groups,
  group,
  onGroup,
  grouped,
  onGrouped,
  onBadges,
}: {
  /** The install's groups by name; null while they load. */
  groups: UnitGroup[] | null;
  /** The group the list is narrowed to, if one was picked. */
  group: string | null;
  onGroup: (id: string | null) => void;
  grouped: boolean;
  onGrouped: (on: boolean) => void;
  /** Opens the editor of the badges; absent where the list only picks units. */
  onBadges?: () => void;
}) {
  const mark = (on: boolean) =>
    on ? <Check className="text-accent!" /> : <span className="size-4" />;
  return (
    <MoreMenu
      label={m.common_term_settings()}
      items={[
        {
          label: m.unit_select_all_units(),
          icon: mark(group === null),
          onSelect: () => onGroup(null),
        },
        ...(groups ?? []).map((one) => ({
          label: one.name,
          icon: mark(one.id === group),
          onSelect: () => onGroup(one.id),
        })),
        ...(onBadges
          ? [
              {
                label: m.monitoring_title_badges(),
                icon: <Sliders />,
                onSelect: onBadges,
              },
            ]
          : []),
      ]}
      checks={
        groups?.length
          ? [
              {
                label: m.monitoring_menu_group_list(),
                checked: grouped,
                onChange: onGrouped,
              },
            ]
          : []
      }
    />
  );
}
