import type { Action } from '@/access';
import type { Unit } from '@/api';
import type { Icon } from '@/components/icons';

export interface NavItem {
  to: string;
  label: string;
  icon: Icon;
  /** One line of what the screen is for, shown beside its name in the command palette. */
  note?: string;
  /** Only the exact path counts as active: without it, "/" would light up everywhere. */
  exact?: boolean;
  /** Other prefixes that belong to this link, like a unit page under Monitoring. */
  also?: string[];
  badge?: 'cards';
  /** Pages of one section, each its own route. */
  /** `end`: only the exact path, for a page that is also the section's root. `may`: role-gated.
   * `group`: the caption the sidebar draws over the first page of each run of one group. */
  pages?: {
    to: string;
    label: string;
    note?: string;
    end?: boolean;
    may?: Action;
    group?: string;
  }[];
  /** The pages are the screen's own tabs: the palette lands on each, the sidebar lists none. */
  tabbed?: boolean;
}

/** One row of the Settings modal's left list: its address under /settings, its label, the group it
 * sits in and whether the role may open it. A disabled row carries a "Soon" badge and no address,
 * so no path ever names it. */
export interface SettingsSection {
  to: string;
  label: string;
  note?: string;
  may?: Action;
  disabled?: boolean;
  group: string;
}

export interface Hit {
  key: string;
  label: string;
  note: string;
  to: string;
  icon?: Icon;
  /** A unit's row draws the unit's own vehicle in the icon's place. */
  unit?: Unit;
  /** The heading the palette shows over the first row of each run of one group. */
  group: string;
  /** What Tab on this row lists instead: the things that can be opened for it. */
  steps?: () => Hit[];
}
