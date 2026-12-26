import type { UnitGroups, Units } from '@/api/schema';
import { Group, ListRow } from '@/ui';
import type { PullRequestFilters } from './pulls';

interface Choice {
  id: string;
  title: string;
  note?: string;
}

function Choices({
  title,
  note,
  choices,
  selected,
  toggle,
}: {
  title: string;
  note: string;
  choices: Choice[];
  selected: readonly string[];
  toggle: (id: string) => void;
}) {
  return (
    <Group title={title} note={note}>
      {choices.map((choice) => (
        <ListRow
          key={choice.id}
          title={choice.title}
          subtitle={choice.note}
          icon={selected.includes(choice.id) ? 'checkmark.circle.fill' : 'circle'}
          onPress={() => toggle(choice.id)}
          chevron={false}
        />
      ))}
    </Group>
  );
}

/** Only real IDs read from the install are offered; the route itself needs no named action. */
export function PullFilterFields({
  filters,
  change,
  units,
  groups,
}: {
  filters: PullRequestFilters;
  change: (next: PullRequestFilters) => void;
  units: Units | null;
  groups: UnitGroups | null;
}) {
  const toggle = (kind: 'units' | 'groups', id: string) => {
    const selected = filters[kind] ?? [];
    const next = selected.includes(id)
      ? selected.filter((value) => value !== id)
      : [...selected, id];
    change({ ...filters, [kind]: next });
  };
  return (
    <>
      <Choices
        title="Units"
        note="Choose one or more units whose pulls you want to see."
        choices={
          units?.vehicles.map((unit) => ({
            id: unit.id,
            title: unit.name,
            note: unit.plate,
          })) ?? []
        }
        selected={filters.units ?? []}
        toggle={(id) => toggle('units', id)}
      />
      <Choices
        title="Unit groups"
        note="Choose one or more groups; their members join the selected units."
        choices={
          groups?.groups.map((group) => ({ id: group.id, title: group.name })) ?? []
        }
        selected={filters.groups ?? []}
        toggle={(id) => toggle('groups', id)}
      />
    </>
  );
}
