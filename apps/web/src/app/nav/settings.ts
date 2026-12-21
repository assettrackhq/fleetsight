import { can } from '@/access';
import type { Me } from '@/api';
import { FLEET_PAGES } from '@/app/extensions';
import { m } from '@/paraglide/messages.js';
import type { SettingsSection } from './types';

/** Internal keys for the list's three groups, in the order the dividers run between them. */
const GROUP_YOU = 'You';
const GROUP_ORGANIZATION = 'Organization';
const GROUP_TEMPLATES = 'Templates';

/** The Settings modal's sections, in the order its left list draws them. Enterprise pages join the
 * Organization group after Access, as the sidebar once listed them beside these screens. */
export const SETTINGS_SECTIONS: SettingsSection[] = [
  {
    to: '/settings/account',
    label: m.common_term_account(),
    note: m.shell_nav_account_note(),
    group: GROUP_YOU,
  },
  {
    to: '/settings/measurement',
    label: m.settings_nav_measurement(),
    group: GROUP_YOU,
    disabled: true,
  },
  { to: '/settings/appearance', label: m.common_term_appearance(), group: GROUP_YOU },
  { to: '/settings/notifications', label: m.common_term_notifications(), group: GROUP_YOU },
  {
    to: '/settings/general',
    label: m.shell_nav_install(),
    note: m.shell_nav_install_note(),
    group: GROUP_ORGANIZATION,
  },
  {
    to: '/settings/users',
    label: m.shell_nav_people(),
    note: m.shell_nav_people_note(),
    group: GROUP_ORGANIZATION,
  },
  {
    to: '/settings/access',
    label: m.settings_nav_access(),
    note: m.shell_nav_keys_note(),
    may: 'keys.write',
    group: GROUP_ORGANIZATION,
  },
  {
    to: '/settings/email',
    label: m.shell_nav_email(),
    note: m.shell_nav_email_note(),
    may: 'settings.write',
    group: GROUP_ORGANIZATION,
  },
  {
    to: '/settings/trash',
    label: m.settings_nav_trash(),
    note: m.settings_nav_trash_note(),
    group: GROUP_ORGANIZATION,
  },
  ...FLEET_PAGES.map((p) => ({
    to: `/settings/${p.path}`,
    label: p.label,
    note: p.note,
    may: p.may,
    group: GROUP_ORGANIZATION,
  })),
  {
    to: '/settings/templates/sensors',
    label: m.common_term_sensors(),
    note: m.shell_nav_sensor_templates_note(),
    group: GROUP_TEMPLATES,
  },
  {
    to: '/settings/templates/alerts',
    label: m.shell_nav_alerts(),
    note: m.shell_nav_alerts_note(),
    may: 'alerts.read',
    group: GROUP_TEMPLATES,
  },
  {
    to: '/settings/commands',
    label: m.settings_nav_commands(),
    group: GROUP_TEMPLATES,
    disabled: true,
  },
];

/** The section a settings address names: the longest section path that holds it, else Account. A
 * disabled row has an address nowhere, so it is never the answer. Addresses match case-insensitively,
 * as the router matches them. */
export function settingsSectionOf(pathname: string): SettingsSection {
  const at = pathname.toLowerCase();
  return (
    SETTINGS_SECTIONS.filter((s) => !s.disabled && at.startsWith(s.to.toLowerCase())).sort(
      (a, b) => b.to.length - a.to.length,
    )[0] ?? SETTINGS_SECTIONS[0]!
  );
}

/** The rows the modal's left list shows for a role and a search: role-gated rows it may not open
 * are left out, and the search keeps the rows whose label holds it. */
export function settingsSectionsFor(me: Me, query = ''): SettingsSection[] {
  const q = query.trim().toLowerCase();
  return SETTINGS_SECTIONS.filter(
    (s) => (!s.may || can(me, s.may)) && (q === '' || s.label.toLowerCase().includes(q)),
  );
}

export interface SettingsListRow {
  section: SettingsSection;
  /** True on the first visible row of a group when another group sits above it. */
  divider: boolean;
}

/** The list rows in order, with one divider before each visible group after the first. Empty
 * groups leave no divider behind, so two in a row or one at either end never appear. */
export function settingsListFor(me: Me, query = ''): SettingsListRow[] {
  const rows = settingsSectionsFor(me, query);
  return rows.map((section, i) => ({
    section,
    divider: i > 0 && section.group !== rows[i - 1]?.group,
  }));
}
