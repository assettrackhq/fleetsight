import { Stack } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAccess } from '@/api/access';
import { call } from '@/api/client';
import { readFailure } from '@/api/failure';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { eventLabel, mediaTitle } from '@/domain/meta';
import { go } from '@/flows/go';
import { useDebounced } from '@/lib/debounced';
import { dateTime } from '@/lib/format';
import { Busy, Empty, Group, ListRow, Page } from '@/ui';
import { hitHref } from './destination';
import {
  activeGroups,
  hitId,
  type SearchGroup,
  type SearchHits,
  type SearchState,
  searchIdle,
  searchReader,
} from './reader';
import { searchTransport } from './transport';

const LABELS: Record<SearchGroup, string> = {
  units: 'Units',
  events: 'Events',
  media: 'Media',
  drivers: 'Drivers',
  reports: 'Saved Reports',
};
type One<K extends SearchGroup> = SearchHits[K][number];

function ResultRow<K extends SearchGroup>({
  group,
  hit,
  zone,
}: {
  group: K;
  hit: One<K>;
  zone?: string;
}) {
  const href = hitHref(group, hit);
  switch (group) {
    case 'units': {
      const unit = hit as One<'units'>;
      return (
        <ListRow
          title={unit.name}
          icon="car.fill"
          subtitle={[unit.plate, unit.ident].filter(Boolean).join(' · ') || undefined}
          onPress={href ? go(href) : undefined}
        />
      );
    }
    case 'events': {
      const card = hit as One<'events'>;
      return (
        <ListRow
          title={eventLabel(card.event.type)}
          value={card.vehicleName ?? card.event.ident}
          subtitle={dateTime(card.event.occurredAt, zone)}
          icon="exclamationmark.circle.fill"
          onPress={href ? go(href) : undefined}
        />
      );
    }
    case 'media': {
      const item = hit as One<'media'>;
      return (
        <ListRow
          title={mediaTitle(item)}
          value={item.vehicleName ?? undefined}
          subtitle={dateTime(item.startedAt, zone)}
          icon="video.fill"
          onPress={href ? go(href) : undefined}
        />
      );
    }
    case 'drivers': {
      const row = hit as One<'drivers'>;
      return (
        <ListRow
          title={row.driver.name}
          subtitle={row.driver.employeeNumber ?? undefined}
          value={row.current?.vehicleName ?? 'Not assigned'}
          icon="person.fill"
          onPress={href ? go(href) : undefined}
        />
      );
    }
    case 'reports': {
      const report = hit as One<'reports'>;
      // There is no saved-report detail route, so this result is deliberately not a button.
      return (
        <ListRow
          title={report.name}
          icon="doc.text"
          chevron={false}
          subtitle={
            report.lastRunAt ? `Last run ${dateTime(report.lastRunAt, zone)}` : 'Not run yet'
          }
        />
      );
    }
  }
}

export function SearchSections({
  groups,
  state,
  retry,
  more,
}: {
  groups: readonly SearchGroup[];
  state: SearchState;
  retry: (group: SearchGroup) => void;
  more: (group: SearchGroup) => void;
}) {
  const { readerTimezone } = useSession();
  const zone = readerTimezone ?? undefined;
  return groups.map((group) => {
    const section = state[group];
    return (
      <Group
        key={group}
        title={LABELS[group]}
        note={
          group === 'units' || group === 'reports'
            ? `Matched on this phone; up to ${LIMITS.localSearchMatches} results are shown.`
            : undefined
        }
      >
        {section.busy ? <Busy label={`Finding ${LABELS[group].toLowerCase()}…`} /> : null}
        {section.error ? (
          <ListRow
            title={`Retry ${LABELS[group]} search`}
            subtitle={section.error}
            icon="arrow.clockwise"
            iconTone="danger"
            onPress={() => retry(group)}
          />
        ) : null}
        {section.answered && !section.error && section.rows.length === 0 && !section.busy ? (
          <ListRow title="No matches" chevron={false} />
        ) : null}
        {section.rows.map((hit) => (
          <ResultRow key={hitId(group, hit)} group={group} hit={hit} zone={zone} />
        ))}
        {section.more && !section.busy ? (
          <ListRow
            title={`Load more ${LABELS[group]}`}
            icon="chevron.down"
            onPress={() => more(group)}
          />
        ) : null}
      </Group>
    );
  });
}

export function Finding({
  title = 'Search records',
  only,
}: {
  title?: string;
  only?: SearchGroup;
}) {
  const { base, lost } = useSession();
  const access = useAccess();
  const [needle, setNeedle] = useState('');
  const [state, setState] = useState<SearchState>(searchIdle);
  const q = useDebounced(needle, LIMITS.searchPauseMs);
  const permitted = access.can('drivers.read');
  const active = useMemo(() => activeGroups(only, permitted), [only, permitted]);
  // Access parses its answer per render. Keep the reader and its in-flight requests stable while
  // the latest permission check remains available to every newly issued driver request.
  const allowed = useRef(access.can);
  allowed.current = access.can;
  const reader = useMemo(
    () =>
      searchReader(
        searchTransport(call, base, (action) => allowed.current(action)),
        setState,
        readFailure,
        () => lost(),
      ),
    [base, lost],
  );
  // The settled search owns request lifetime. Cancelling on an intermediate needle can leave the
  // in-flight held query abandoned when the person returns to it before the debounce expires.
  useEffect(() => {
    reader.search(q, active);
    return () => reader.cancel();
  }, [q, active, reader]);

  return (
    <Page>
      <Stack.Screen
        options={{
          title,
          headerSearchBarOptions: {
            placeholder: 'Name, number or identifier',
            hideWhenScrolling: false,
            autoCapitalize: 'none',
            onChangeText: (event) => setNeedle(event.nativeEvent.text),
            onCancelButtonPress: () => setNeedle(''),
          },
        }}
      />
      {!q.trim() ? (
        <Empty icon="magnifyingglass">
          {only
            ? `Search ${LABELS[only].toLowerCase()} by name or identifier.`
            : 'Search the fleet records your role can read.'}
        </Empty>
      ) : (
        <SearchSections groups={active} state={state} retry={reader.retry} more={reader.more} />
      )}
    </Page>
  );
}
