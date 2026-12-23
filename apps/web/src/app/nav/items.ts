// The navigation is data: the sidebar lists the screens, the view tabs above a screen list its
// views, and the command palette searches the same table. Adding a screen means adding a line
// here and a route in app.tsx, in that order.
import { type Action, can } from '@/access';
import type { Me } from '@/api';
import {
  Beacon,
  ClipStack,
  History,
  LensLive,
  Report,
  Shapes,
  Sliders,
  Tiles,
} from '@/components/icons';
import { isSettingsPath } from '@/lib/location';
import { m } from '@/paraglide/messages.js';
import { SETTINGS_SECTIONS, settingsSectionOf } from './settings';
import type { NavItem } from './types';

/** Units, drivers, zones and tachograph: the things the fleet's rules name. Its pages are listed
 * under it in the sidebar, as Settings' are. */
export const OBJECTS: NavItem = {
  to: '/objects/units',
  label: m.shell_nav_objects(),
  note: m.shell_nav_objects_note(),
  icon: Shapes,
  also: ['/objects'],
  pages: [
    { to: '/objects/units', label: m.common_term_units(), note: m.shell_nav_units_note() },
    {
      to: '/objects/drivers',
      label: m.shell_nav_drivers(),
      note: m.shell_nav_drivers_note(),
      may: 'drivers.read',
    },
    {
      to: '/objects/zones',
      label: m.shell_nav_zones(),
      note: m.shell_nav_zones_note(),
    },
    {
      to: '/objects/tacho',
      label: m.shell_nav_tacho(),
      note: m.shell_nav_tacho_note(),
      may: 'tacho.read',
    },
  ],
};

/** What the console wrote down: the audit, the fired alerts and the footage asked of the cameras. */
export const LOG: NavItem = {
  to: '/log/audit',
  label: m.shell_nav_log(),
  note: m.shell_nav_log_note(),
  icon: History,
  also: ['/log'],
  pages: [
    {
      to: '/log/audit',
      label: m.common_term_audit(),
      note: m.shell_nav_audit_note(),
      may: 'audit.read',
    },
    {
      to: '/log/api-requests',
      label: m.shell_nav_api_requests(),
      note: m.shell_nav_api_requests_note(),
      may: 'audit.read',
    },
    {
      to: '/log/alerts',
      label: m.shell_nav_alerts(),
      note: m.shell_nav_alerts_log_note(),
      may: 'alerts.read',
    },
    {
      to: '/log/video-requests',
      label: m.shell_nav_video_requests(),
      note: m.shell_nav_requests_note(),
    },
  ],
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
  LOG,
];

export function isActive(item: NavItem, pathname: string): boolean {
  const at = pathname.toLowerCase();
  if (item.exact ? at === item.to.toLowerCase() : at.startsWith(item.to.toLowerCase())) return true;
  return (item.also ?? []).some((prefix) => at.startsWith(prefix.toLowerCase()));
}

/** The rows for one screen's own pages: what the sidebar lists under it. */
export function subLinks(item: NavItem, pathname: string, me: Me) {
  if (!item.pages || item.tabbed) return [];
  const at = pathname.toLowerCase();
  return item.pages
    .filter((page) => !page.may || can(me, page.may))
    .map((page) => ({
      label: page.label,
      to: page.to,
      on: page.end ? at === page.to.toLowerCase() : at.startsWith(page.to.toLowerCase()),
      group: page.group,
    }));
}

/** The first page of a section the role may open: the row's link and the section's index route both
 * land here, so a section whose first page is gated opens on the first it may read. */
export function landing(item: NavItem, me: Me): string {
  return item.pages?.find((page) => !page.may || can(me, page.may))?.to ?? item.to;
}

/**
 * Every screen the palette can land on: a section's pages stand for it, not the section — except
 * a tabbed one, which is a screen under its own name as well as the tabs it opens on.
 */
export const SCREENS: (NavItem & { may?: Action; end?: boolean })[] = [
  ...NAV.flatMap((item) =>
    item.pages
      ? [
          ...(item.tabbed ? [{ ...item, pages: undefined }] : []),
          /// A page holds its own path only: the section's `also` would make every page claim every
          /// other page's path, and the tab would take the longest name in the section.
          ...item.pages.map((page) => ({ ...item, also: undefined, ...page, pages: undefined })),
        ]
      : [item],
  ),
  /// The settings sections are screens of their own, so the palette lands on each and the tab title
  /// names it. Disabled rows have no screen and no address, so they are left out.
  ...SETTINGS_SECTIONS.filter((s) => !s.disabled).map((s) => ({
    to: s.to,
    label: s.label,
    note: s.note,
    may: s.may,
    icon: Sliders,
  })),
];

/** The name of the screen a path is on, for the tab's title: the most specific row that holds it. */
export function screenName(pathname: string): string | undefined {
  /// A settings address names its section; `/settings` alone opens Account, and an address that is
  /// not a section (a disabled row, or one that moved) falls back to Account too.
  if (isSettingsPath(pathname)) return settingsSectionOf(pathname).label;
  return SCREENS.filter((screen) =>
    screen.end ? pathname === screen.to : isActive(screen, pathname),
  ).sort((a, b) => b.to.length - a.to.length)[0]?.label;
}
