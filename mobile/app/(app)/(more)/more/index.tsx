import type { Href } from 'expo-router';
import { useAccess } from '@/api/access';
import type { Action } from '@/api/schema';
import { dashboardsHref } from '@/dashboards/nav';
import { go } from '@/flows/go';
import { to } from '@/navigation/routes';
import type { SFSymbol } from '@/ui';
import { Group, ListRow, Page } from '@/ui';

const ENTRIES: {
  name: string;
  title: string;
  subtitle: string;
  icon: SFSymbol;
  href: Href;
  action?: Action;
}[] = [
  {
    name: 'alertRules',
    title: 'Alert rules',
    subtitle: 'Read-only rules and firings; changed in the console',
    icon: 'bell.badge.fill',
    href: to('alertRules'),
    action: 'alerts.read',
  },
  {
    name: 'sensorTemplates',
    title: 'Sensor templates',
    subtitle: 'Read-only templates; changed in the console',
    icon: 'square.stack.3d.up',
    href: to('sensorTemplates'),
  },
  {
    name: 'recordSearch',
    title: 'Search records',
    subtitle: 'Units, events, media, drivers and Saved Reports',
    icon: 'magnifyingglass',
    href: to('recordSearch'),
  },
  {
    name: 'zones',
    title: 'Zones',
    subtitle: 'Geofences, what they cover and who visited',
    icon: 'mappin.and.ellipse',
    href: to('zones'),
  },
  {
    name: 'drivers',
    title: 'Drivers',
    subtitle: 'People and the vehicles assigned to them',
    icon: 'person.2',
    href: to('drivers'),
  },
  {
    name: 'tachograph',
    title: 'Tachograph',
    subtitle: 'Upcoming vehicle-unit and driver-card downloads',
    icon: 'calendar.badge.clock',
    href: to('tachograph'),
    action: 'tacho.read',
  },
  {
    name: 'dashboards',
    title: 'Dashboards',
    subtitle: 'Run shared screens with native parameters',
    icon: 'rectangle.grid.2x2',
    href: dashboardsHref,
    action: 'report.run',
  },
  {
    name: 'reports',
    title: 'Reports',
    subtitle: 'Saved reports, periods and exports',
    icon: 'doc.text',
    href: to('reports'),
  },
  {
    name: 'account',
    title: 'Account',
    subtitle: 'Identity, alarm preference and sign-out',
    icon: 'person.crop.circle',
    href: to('account'),
  },
  {
    name: 'help',
    title: 'Help & About',
    subtitle: 'Documentation, support, version and legal notices',
    icon: 'questionmark.circle',
    href: to('help'),
  },
];

export default function More() {
  const access = useAccess();
  // A row is offered only when the install says the action is allowed; a direct link still checks.
  const entries = ENTRIES.filter((entry) => !entry.action || access.can(entry.action));
  return (
    <Page>
      <Group>
        {entries.map((entry) => (
          <ListRow
            key={entry.name}
            title={entry.title}
            subtitle={entry.subtitle}
            icon={entry.icon}
            onPress={go(entry.href)}
          />
        ))}
      </Group>
    </Page>
  );
}
