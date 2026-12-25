import { go } from '@/flows/go';
import { to } from '@/navigation/routes';
import { Group, ListRow, Page } from '@/ui';

const ENTRIES = [
  {
    name: 'recordSearch',
    title: 'Search records',
    subtitle: 'Units, events, media, drivers and Saved Reports',
    icon: 'magnifyingglass',
  },
  {
    name: 'drivers',
    title: 'Drivers',
    subtitle: 'People and the vehicles assigned to them',
    icon: 'person.2',
  },
  {
    name: 'tachograph',
    title: 'Tachograph',
    subtitle: 'Upcoming vehicle-unit and driver-card downloads',
    icon: 'calendar.badge.clock',
  },
  {
    name: 'account',
    title: 'Account',
    subtitle: 'Identity, alarm preference and sign-out',
    icon: 'person.crop.circle',
  },
  {
    name: 'help',
    title: 'Help & About',
    subtitle: 'Documentation, support, version and legal notices',
    icon: 'questionmark.circle',
  },
] as const;

export default function More() {
  return (
    <Page>
      <Group>
        {ENTRIES.map((entry) => (
          <ListRow
            key={entry.name}
            title={entry.title}
            subtitle={entry.subtitle}
            icon={entry.icon}
            onPress={go(to(entry.name))}
          />
        ))}
      </Group>
    </Page>
  );
}
