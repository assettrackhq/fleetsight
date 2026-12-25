import { useEffect, useRef, useState } from 'react';
import { Modal, ScrollView, View } from 'react-native';
import type { People, UnitGroups, Units } from '@/api/schema';
import { CARD_ORDER, CARD_STATUS, LEVEL, LEVEL_ORDER } from '@/domain/meta';
import { GUTTER, SPACE, useTheme } from '@/theme';
import { ask, Button, Group, ListRow, RowField, Txt } from '@/ui';
import {
  type EventFilterName,
  type EventFilters,
  filterParams,
  filterValues,
  joinFilter,
} from './query';

type FilterData = {
  units: Units | null;
  groups: UnitGroups | null;
  people: People | null;
  self: { id: string; name: string } | null;
};
type TextFilter = Exclude<EventFilterName, 'review'>;

function Many({
  title,
  choices,
  selected,
  change,
}: {
  title: string;
  choices: { id: string; title: string; note?: string }[];
  selected: string[];
  change: (ids: string[]) => void;
}) {
  const toggle = (id: string) =>
    change(selected.includes(id) ? selected.filter((value) => value !== id) : [...selected, id]);
  return (
    <Group
      title={title}
      note="Choose one or more. The server receives their comma-separated identifiers."
    >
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
      {choices.length === 0 ? (
        <Txt face="footnote" tone="muted">
          The choices have not loaded yet; any identifiers entered above are preserved.
        </Txt>
      ) : null}
    </Group>
  );
}

/** Only existing GET /v1/events query fields are offered; types are open server search tokens. */
export function EventFilterFields({
  filters,
  change,
  units,
  groups,
  people,
  self,
}: {
  filters: EventFilters;
  change: (next: EventFilters) => void;
} & FilterData) {
  const set = (key: TextFilter) => (value: string) => change({ ...filters, [key]: value });
  const join = (key: 'units' | 'groups') => (ids: string[]) =>
    change({ ...filters, [key]: joinFilter(ids), ...(key === 'units' ? { unit: undefined } : {}) });
  const peopleChoices = [
    ...(self ? [{ id: self.id, title: `Myself — ${self.name}` }] : []),
    ...(people?.users
      .filter((user) => user.id !== self?.id)
      .map((user) => ({ id: user.id, title: user.name })) ?? []),
    { id: 'none', title: 'Unassigned' },
  ];
  return (
    <>
      <RowField
        label="Search"
        value={filters.q ?? ''}
        onChangeText={set('q')}
        placeholder="Type, unit, plate or address"
      />
      <RowField
        label="Event type"
        value={filters.type ?? ''}
        onChangeText={set('type')}
        placeholder="One exact type; the server lowercases it"
      />
      <RowField
        label="From"
        value={filters.from ?? ''}
        onChangeText={set('from')}
        placeholder="YYYY-MM-DD or ISO time"
      />
      <RowField
        label="To"
        value={filters.to ?? ''}
        onChangeText={set('to')}
        placeholder="YYYY-MM-DD or ISO time"
      />
      <RowField
        label="Unit IDs"
        value={filterValues(filters.units ?? filters.unit).join(',')}
        onChangeText={(units) => change({ ...filters, units, unit: undefined })}
        placeholder="Or select known units below"
      />
      <Many
        title="Units"
        choices={
          units?.vehicles.map((unit) => ({ id: unit.id, title: unit.name, note: unit.plate })) ?? []
        }
        selected={filterValues(filters.units ?? filters.unit)}
        change={join('units')}
      />
      <RowField
        label="Group IDs"
        value={filters.groups ?? ''}
        onChangeText={set('groups')}
        placeholder="Or select known groups below"
      />
      <Many
        title="Unit groups"
        choices={groups?.groups.map((group) => ({ id: group.id, title: group.name })) ?? []}
        selected={filterValues(filters.groups)}
        change={join('groups')}
      />
      <Button
        label={`Severity: ${filters.severity ?? 'Any'}`}
        kind="tinted"
        onPress={() =>
          ask(
            'Minimum severity',
            [...LEVEL_ORDER.map((level) => ({ label: LEVEL[level].label })), { label: 'Any' }],
            (at) => {
              if (at !== null)
                set('severity')(
                  at === LEVEL_ORDER.length ? '' : String(LEVEL[LEVEL_ORDER[at] ?? 'low'].floor),
                );
            },
          )
        }
      />
      <Button
        label={`Assignee: ${filters.assignee === 'none' ? 'Unassigned' : filters.assignee === 'self' ? 'My work' : (peopleChoices.find((user) => user.id === filters.assignee)?.title ?? filters.assignee ?? 'Any')}`}
        kind="tinted"
        disabled={!people && !self}
        onPress={() =>
          ask(
            'Assignee',
            [
              ...peopleChoices.map(({ title: label }) => ({ label })),
              ...(self ? [{ label: 'My work (open cards)' }] : []),
              { label: 'Any' },
            ],
            (at) => {
              if (at === null) return;
              const myself = self ? peopleChoices.length : -1;
              set('assignee')(
                at === myself
                  ? 'self'
                  : at === peopleChoices.length + (self ? 1 : 0)
                    ? ''
                    : (peopleChoices[at]?.id ?? ''),
              );
            },
          )
        }
      />
      <Button
        label={`State: ${CARD_STATUS[filters.review].label}`}
        kind="tinted"
        onPress={() =>
          ask(
            'Review state',
            CARD_ORDER.map((status) => ({ label: CARD_STATUS[status].label })),
            (at) => {
              if (at !== null) change({ ...filters, review: CARD_ORDER[at] ?? filters.review });
            },
          )
        }
      />
    </>
  );
}

export function EventFiltersSheet({
  visible,
  close,
  filters,
  onApply,
  units,
  groups,
  people,
  self,
}: {
  visible: boolean;
  close: () => void;
  filters: EventFilters;
  onApply: (filters: EventFilters) => void;
} & FilterData) {
  const { c } = useTheme();
  const [draft, setDraft] = useState(filters);
  const route = useRef({ open: visible, filters: JSON.stringify(filters) });
  useEffect(() => {
    const incoming = JSON.stringify(filters);
    // A poll creates an equal filters object; only an opening or changed route resets a draft.
    if (visible && (!route.current.open || route.current.filters !== incoming)) setDraft(filters);
    route.current = { open: visible, filters: incoming };
  }, [visible, filters]);
  const reset = () =>
    ask(
      'Clear every filter except this review state?',
      [{ label: 'Clear filters', destructive: true }],
      (at) => {
        if (at !== 0) return;
        onApply({ review: draft.review });
        close();
      },
    );
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <View
        style={{ flex: 1, justifyContent: 'flex-end' }}
        onTouchStart={(event) => {
          if (event.target === event.currentTarget) close();
        }}
      >
        <ScrollView
          style={{
            backgroundColor: c.background,
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            maxHeight: '90%',
          }}
          contentContainerStyle={{ padding: GUTTER, paddingBottom: SPACE.xxl, gap: SPACE.md }}
          keyboardShouldPersistTaps="handled"
        >
          <Group
            title="Filter events"
            note="Only the install's filters are sent. Counts omit state and assignee by contract."
          >
            <EventFilterFields
              filters={draft}
              change={setDraft}
              units={units}
              groups={groups}
              people={people}
              self={self}
            />
          </Group>
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              gap: SPACE.sm,
              justifyContent: 'flex-end',
            }}
          >
            <Button label="Cancel" kind="plain" onPress={close} />
            <Button label="Clear filters" kind="plain" onPress={reset} />
            <Button
              label="Apply filters"
              kind="tinted"
              onPress={() => {
                onApply(draft);
                close();
              }}
            />
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

export const activeEventFilters = (filters: EventFilters) =>
  Object.keys(filterParams(filters)).filter((key) => key !== 'review').length;
