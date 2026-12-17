// The navigation is data: the sidebar lists the screens, the view tabs above a screen list its
// views, and the command palette searches the same table. Adding a screen means adding a line
// here and a route in app.tsx, in that order.
import { type Action, can } from '@/access';
import type { Me, Unit } from '@/api';
import { FLEET_PAGES } from '@/app/extensions';
import {
  Beacon,
  ClipStack,
  type Icon,
  LensLive,
  Report,
  Shapes,
  Sliders,
  Tiles,
  UserRound,
} from '@/components/icons';
import { m } from '@/paraglide/messages.js';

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

/** Zones, the groups of zones and units, and the drivers: the things the fleet's rules name. Its pages are listed
 * under it in the sidebar, as Settings' are. */
export const OBJECTS: NavItem = {
  to: '/objects/zones',
  label: m.shell_nav_objects(),
  note: m.shell_nav_objects_note(),
  icon: Shapes,
  also: ['/objects'],
  pages: [
    { to: '/objects/zones', label: m.shell_nav_zones(), note: m.shell_nav_zones_note() },
    {
      to: '/objects/unit-groups',
      label: m.shell_nav_unit_groups(),
      note: m.shell_nav_unit_groups_note(),
    },
    {
      to: '/objects/drivers',
      label: m.shell_nav_drivers(),
      note: m.shell_nav_drivers_note(),
      may: 'drivers.read',
    },
    {
      to: '/objects/tacho',
      label: m.shell_nav_tacho(),
      note: m.shell_nav_tacho_note(),
      may: 'tacho.read',
    },
  ],
};

/** The install's own setup, last in the sidebar for everyone; each role sees the pages it may open. */
export const SETTINGS: NavItem = {
  to: '/settings',
  label: m.common_term_settings(),
  note: m.shell_nav_settings_note(),
  icon: Sliders,
  pages: [
    {
      to: '/settings',
      label: m.shell_nav_install(),
      note: m.shell_nav_install_note(),
      end: true,
    },
    ...FLEET_PAGES.map((p) => ({
      to: `/settings/${p.path}`,
      label: p.label,
      note: p.note,
      may: p.may,
    })),
    {
      to: '/settings/units',
      label: m.common_term_units(),
      note: m.shell_nav_units_note(),
      group: m.shell_nav_group_units(),
    },
    {
      to: '/settings/sensor-templates',
      label: m.shell_nav_sensor_templates(),
      note: m.shell_nav_sensor_templates_note(),
      group: m.shell_nav_group_units(),
    },
    {
      to: '/settings/unit-views',
      label: m.shell_nav_unit_views(),
      note: m.shell_nav_unit_views_note(),
      may: 'settings.write',
      group: m.shell_nav_group_units(),
    },
    {
      to: '/settings/alerts',
      label: m.shell_nav_alerts(),
      note: m.shell_nav_alerts_note(),
      may: 'alerts.read',
      group: m.shell_nav_group_alerts(),
    },
    {
      to: '/settings/email',
      label: m.shell_nav_email(),
      note: m.shell_nav_email_note(),
      may: 'settings.write',
      group: m.shell_nav_group_alerts(),
    },
    {
      to: '/settings/users',
      label: m.shell_nav_people(),
      note: m.shell_nav_people_note(),
      group: m.shell_nav_group_users(),
    },
    {
      to: '/settings/keys',
      label: m.shell_nav_keys(),
      note: m.shell_nav_keys_note(),
      may: 'keys.write',
      group: m.shell_nav_group_users(),
    },
    {
      to: '/settings/audit',
      label: m.common_term_audit(),
      note: m.shell_nav_audit_note(),
      may: 'audit.read',
      group: m.shell_nav_group_users(),
    },
  ],
};

/** Your own profile, password, keys and alarms: reached from the account menu, not the sidebar. */
export const ACCOUNT: NavItem = {
  to: '/account',
  label: m.common_term_account(),
  note: m.shell_nav_account_note(),
  icon: UserRound,
};

export const NAV: NavItem[] = [
  {
    to: '/',
    label: m.common_term_monitoring(),
    note: m.shell_nav_monitoring_note(),
    icon: Beacon,
    exact: true,
    also: ['/units'],
  },
  {
    to: '/events',
    label: m.common_term_tasks(),
    note: m.shell_nav_tasks_note(),
    icon: ClipStack,
    badge: 'cards',
  },
  {
    to: '/video/library',
    label: m.common_term_video(),
    note: m.shell_nav_video_note(),
    icon: LensLive,
    also: ['/video'],
    tabbed: true,
    pages: [
      {
        to: '/video/library',
        label: m.shell_nav_media_library(),
        note: m.shell_nav_media_library_note(),
      },
      {
        to: '/video/requests',
        label: m.common_term_requests(),
        note: m.shell_nav_requests_note(),
      },
    ],
  },
  {
    to: '/dashboards',
    label: m.common_term_dashboards(),
    note: m.shell_nav_dashboards_note(),
    icon: Tiles,
    also: ['/dashboards'],
  },
  {
    to: '/reports',
    label: m.common_term_reports(),
    note: m.shell_nav_reports_note(),
    icon: Report,
  },
  OBJECTS,
  SETTINGS,
];

export function isActive(item: NavItem, pathname: string): boolean {
  if (item.exact ? pathname === item.to : pathname.startsWith(item.to)) return true;
  return (item.also ?? []).some((prefix) => pathname.startsWith(prefix));
}

/** The rows for one screen's own pages: what the sidebar lists under it. */
export function subLinks(item: NavItem, pathname: string, me: Me) {
  if (!item.pages || item.tabbed) return [];
  return item.pages
    .filter((page) => !page.may || can(me, page.may))
    .map((page) => ({
      label: page.label,
      to: page.to,
      on: page.end ? pathname === page.to : pathname.startsWith(page.to),
      group: page.group,
    }));
}

/**
 * Every screen the palette can land on: a section's pages stand for it, not the section — except
 * a tabbed one, which is a screen under its own name as well as the tabs it opens on.
 */
export const SCREENS: (NavItem & { may?: Action; end?: boolean })[] = [...NAV, ACCOUNT].flatMap(
  (item) =>
    item.pages
      ? [
          ...(item.tabbed ? [{ ...item, pages: undefined }] : []),
          /// A page holds its own path only: the section's `also` would make every page claim every
          /// other page's path, and the tab would take the longest name in the section.
          ...item.pages.map((page) => ({ ...item, also: undefined, ...page, pages: undefined })),
        ]
      : [item],
);

/** The name of the screen a path is on, for the tab's title: the most specific row that holds it. */
export function screenName(pathname: string): string | undefined {
  return SCREENS.filter((screen) =>
    screen.end ? pathname === screen.to : isActive(screen, pathname),
  ).sort((a, b) => b.to.length - a.to.length)[0]?.label;
}

/** Enough units to pick from without turning the palette into a list to scroll. */
const MAX_UNITS = 6;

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
  // A unit's footage is one more row per unit found: the library, filtered to it.
  const footage = found.map((hit) => ({
    key: `footage-${hit.key}`,
    label: m.shell_text_unit_footage({ name: hit.label }),
    note: m.shell_nav_media_library(),
    to: `/video/library?unit=${hit.key}`,
    group: m.common_term_footage(),
  }));
  return [...found, ...footage, ...screens];
}
