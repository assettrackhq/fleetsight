// Events as work, not as a log: a four-column board, and the full list by month.
// The board is the default, because an event nobody has looked at is the thing that matters.

import { EVENT_TYPES } from '@routly/contract/plain';
import { type BoardCounts, type Me, type People, type Settings, type Units, useLoad } from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { FindBar, Setting } from '@/components/domain/FindBar';
import { ClipStack, Columns3, List } from '@/components/icons';
import { Page } from '@/components/layout/Page';
import { SplitView } from '@/components/layout/SplitView';
import { useGo } from '@/components/nav';
import { Switch } from '@/components/ui/field';
import { Segmented } from '@/components/ui/tabs';
import { CARD_ORDER } from '@/domain/cardOrder';
import { CARD_META, eventName } from '@/domain/meta';
import { useSavedView } from '@/lib/savedView';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { Board } from './events/Board';
import { Listing } from './events/Listing';
import { EventPane } from './monitoring/EventPane';

type View = 'board' | 'list';

export function Events({ me }: { me: Me }) {
  const { params, set } = useUrlFilters();
  const navigate = useGo();
  const asked = params.get('view');
  const view: View = asked === 'list' ? asked : 'board';
  // The event beside the view is in the address, so a reload or a shared link keeps it open.
  const open = params.get('open');
  const openHref = (id: string) => {
    const next = new URLSearchParams(params);
    next.set('open', id);
    return `?${next}`;
  };
  const show = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('open', id);
    else {
      next.delete('open');
      // A card closed at full screen: the next one opens beside the board again.
      next.delete('full');
    }
    navigate({ search: `?${next}` });
  };
  const query = new URLSearchParams();
  for (const key of ['type', 'unit', 'assignee'] as const) {
    const value = params.get(key);
    if (value) query.set(key, value);
  }

  const { data: units } = useLoad<Units>('/vehicles');
  const { data: people } = useLoad<People>('/users');
  const { data: settings } = useLoad<Settings>('/settings');
  const { data: counts, reload: reloadCounts } = useLoad<BoardCounts>(
    '/events/counts',
    POLL_MS.steady,
    'events',
  );

  useSavedView('events', ['type', 'unit', 'assignee', 'review', 'view']);
  const unitName = (id: string) => units?.vehicles.find((u) => u.id === id)?.name ?? id;
  const personName = (id: string) =>
    id === me.id
      ? m.events_select_me()
      : id === 'none'
        ? m.events_select_nobody()
        : (people?.users.find((p) => p.id === id)?.name ?? id);
  const chip = (key: string, text: (v: string) => string) => {
    const value = params.get(key);
    return value ? [{ key, label: text(value), onRemove: () => set(key, null) }] : [];
  };
  const narrowed = ['unit', 'type', 'assignee'].some((key) => params.has(key));
  const filters = (
    <FindBar
      placeholder={m.events_field_search()}
      chips={[
        ...chip('unit', unitName),
        ...chip('type', eventName),
        ...(view === 'list'
          ? chip('review', (v) => CARD_META[v as keyof typeof CARD_META]?.label ?? v)
          : []),
        ...chip('assignee', personName),
      ]}
      picks={[
        ...(units?.vehicles ?? []).map((u) => ({
          group: m.common_term_unit(),
          label: u.name,
          also: `${u.plate} ${u.ident}`,
          pick: () => set('unit', u.id),
        })),
        ...(settings?.eventTypes ?? EVENT_TYPES).map((t) => ({
          group: m.common_term_event(),
          label: eventName(t),
          pick: () => set('type', t),
        })),
        ...(view === 'list'
          ? CARD_ORDER.map((st) => ({
              group: m.common_term_status(),
              label: CARD_META[st].label,
              // note: the counts are the whole board's, so they show only while nothing else narrows
              // it; per-unit and per-type counts need facets from the server.
              ...(counts && !narrowed ? { count: counts[st] } : {}),
              pick: () => set('review', st),
            }))
          : []),
        ...[
          { id: me.id, name: m.events_select_me() },
          { id: 'none', name: m.events_select_nobody() },
          ...(people?.users ?? []),
        ]
          .filter((p, i, all) => all.findIndex((x) => x.id === p.id) === i)
          .map((p) => ({
            group: m.common_term_assignee(),
            label: p.name,
            pick: () => set('assignee', p.id),
          })),
      ]}
      settings={
        <>
          <Setting label={m.common_term_layout()}>
            <Segmented<View>
              value={view}
              onChange={(next) => set('view', next === 'board' ? null : next)}
              options={[
                {
                  value: 'board',
                  label: m.events_select_board(),
                  icon: <Columns3 className="size-3.5" />,
                },
                { value: 'list', label: m.common_term_list(), icon: <List className="size-3.5" /> },
              ]}
            />
          </Setting>
          <Switch
            label={m.events_field_only_mine()}
            checked={params.get('assignee') === me.id}
            onChange={(on) => set('assignee', on ? me.id : null)}
          />
        </>
      }
    />
  );

  const pane = open ? <EventPane key={open} id={open} me={me} onClose={() => show(null)} /> : null;
  return (
    <Page icon={ClipStack} title={m.common_term_tasks()} filters={filters}>
      {/* A new key: a width saved for the pane beside the board was a share of a narrower box. */}
      <SplitView overlay storageKey="fs.split.tasks" aside={pane}>
        {view === 'board' ? (
          <Board
            me={me}
            query={query}
            counts={counts}
            people={people}
            onMoved={reloadCounts}
            open={open}
            openHref={openHref}
          />
        ) : (
          <Listing
            me={me}
            query={query}
            counts={counts}
            people={people}
            onChanged={reloadCounts}
            open={open}
            openHref={openHref}
          />
        )}
      </SplitView>
    </Page>
  );
}
