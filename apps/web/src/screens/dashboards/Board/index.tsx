// The dashboards as tabs, the open one's units, period, grouping and comparison in the same row,
// and its cards on the grid a unit's view uses. Read, the row applies at once; editing works as a unit view's does, and Save
// keeps the cards with the row's parameters.

import { useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useLocation, useParams } from 'react-router-dom';
import { can } from '@/access';
import { type Dashboard, type Dashboards, type Me, type Units, useLoad, useSend } from '@/api';
import { Tiles } from '@/components/icons';
import { Page } from '@/components/layout/Page';
import { useGo } from '@/components/nav';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/feedback';
import { Confirm } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { useGrouping } from '@/domain/grouping';
import { SpanLimit, useSpan } from '@/domain/period';
import { useUnitGroups } from '@/domain/unitGroups';
import { day } from '@/format';
import { writeLocal } from '@/lib/persist';
import { useKeptSearchParams } from '@/lib/searchParams';
import { m } from '@/paraglide/messages.js';
import { cleanCards } from '../../unit/general/cards';
import type { Spot } from '../../unit/general/layout';
import type { Card } from '../../unit/general/views';
import { ShareScreenDialog } from '../sharing.tsx';
import { pickQuery, shareOver, useBoardActions } from './actions.ts';
import { BoardBar } from './bar.tsx';
import { BoardContent } from './content.tsx';
import { download } from './download.ts';
import { BoardIntro } from './intro.tsx';
import { BoardMore } from './more.tsx';
import type { Visibility } from './panel.tsx';
import { reseeded, seeded, useParameters, useUnitIds } from './params.ts';
import { DashboardTabs, LAST_KEY } from './tabs.tsx';

/** A dashboard asks the report engine, which reads any span: the unit page's 31 days do not hold. */
export function Board({ me }: { me: Me }) {
  const { id = 'new' } = useParams();
  const list = useLoad<Dashboards>('/dashboards');
  useEffect(() => {
    if (id !== 'new') writeLocal(LAST_KEY, id);
  }, [id]);
  return (
    <SpanLimit.Provider value={null}>
      {/* Keyed, so a tab opens with its own edit state rather than the last one's. */}
      <BoardPage
        key={id}
        id={id}
        me={me}
        screens={list.data?.dashboards ?? []}
        listed={list.data !== null}
        failed={list.error}
        onListed={list.reload}
      />
    </SpanLimit.Provider>
  );
}

function BoardPage({
  id,
  me,
  screens,
  listed,
  failed,
  onListed,
}: {
  id: string;
  me: Me;
  screens: Dashboards['dashboards'];
  /** The list has been read, so an empty one is empty rather than not loaded yet. */
  listed: boolean;
  failed: string | null;
  /** The tabs read the list again after a save, a copy or a new one. */
  onListed: () => void;
}) {
  const fresh = id === 'new';
  const navigate = useGo();
  const { search } = useLocation();
  const [params, setParams] = useKeptSearchParams();
  const when = useSpan();
  const { unitIds, groupIds, setPick } = useUnitIds();
  const { groups, error: groupsFailed } = useUnitGroups();
  const parameters = useParameters();
  const { by } = useGrouping();
  const scope = useMemo(() => ({ unitIds, groupIds }), [unitIds, groupIds]);
  /// Print and share are asked over dates, whatever the bar keeps by name.
  const dates = { from: day(new Date(when.period.from)), to: day(new Date(when.period.to)) };

  const {
    data: screen,
    error: missing,
    reload: reloadScreen,
  } = useLoad<Dashboard>(fresh ? null : `/dashboards/${id}`);
  const { data: units, error: unitsFailed } = useLoad<Units>('/vehicles');

  const [name, setName] = useState<string>(m.dashboards_button_new());
  const [visibility, setVisibility] = useState<Visibility>('install');
  const [cards, setCards] = useState<Card[]>([]);
  const [version, setVersion] = useState<number>(() => screen?.version ?? 1);
  const [editing, setEditing] = useState(fresh);
  const [picked, setPicked] = useState<string | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  /// What Cancel puts back: the dashboard as it was when the edit began.
  const before = useRef({ name, visibility, cards });
  const [sharing, setSharing] = useState(false);
  const [dropping, setDropping] = useState(false);
  /// A first visit with nothing saved asks what to start from before it opens an empty grid.
  const [starting, setStarting] = useState(true);

  const { send, busy, error, clear } = useSend();
  const maySave = can(me, 'report.save');

  useEffect(() => {
    if (!screen) return;
    const next = {
      name: screen.name,
      visibility: screen.visibility,
      cards: cleanCards(screen.definition.cards),
    };
    setName(next.name);
    setVisibility(next.visibility);
    setCards(next.cards);
    setVersion(screen.version);
    before.current = next;
  }, [screen]);

  /// Set by Reload: the address still holds the draft's parameters, and the stored ones replace them.
  const rereading = useRef(false);
  /// Opened from a bare link, the address takes the saved parameters; any it names win.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per dashboard, not per address change
  useEffect(() => {
    if (!fresh && !screen) return;
    const next = (rereading.current ? reseeded : seeded)(params, screen?.definition.parameters);
    rereading.current = false;
    if (next) setParams(next, { replace: true });
  }, [screen, fresh]);

  const pick = (key: string | null) => {
    setPicked(key);
    setSpot(null);
  };
  const begin = () => {
    before.current = { name, visibility, cards };
    setEditing(true);
  };
  const leave = () => {
    setEditing(false);
    pick(null);
  };
  const cancel = () => {
    if (fresh) {
      navigate('/dashboards');
      return;
    }
    setName(before.current.name);
    setVisibility(before.current.visibility);
    setCards(before.current.cards);
    leave();
  };
  const definition = { parameters, cards };

  const { keep, duplicate, drop, conflict, clearConflict } = useBoardActions({
    id,
    fresh,
    search,
    name,
    visibility,
    definition,
    version,
    send,
    navigate,
    leave,
    onListed,
    onSaved: (saved) => {
      setVersion(saved.version);
      reloadScreen();
    },
    onDropped: () => setDropping(false),
  });

  /// Reads the screen as the server now keeps it, dropping the draft this edit was based on.
  const reloadBoard = () => {
    clear();
    clearConflict();
    rereading.current = true;
    reloadScreen();
  };

  if (fresh && !maySave) return <Navigate to="/dashboards" replace />;

  const print = () =>
    window.open(
      `/dashboards/${id}/print?from=${dates.from}&to=${dates.to}&by=${by}${pickQuery({ unitIds, groupIds })}`,
      '_blank',
    );

  const tabs = <DashboardTabs screens={screens} id={id} name={name} />;
  const intro = fresh && starting && listed && screens.length === 0 && cards.length === 0;

  if (missing) {
    return (
      <Page icon={Tiles} title={m.common_term_dashboards()} filters={tabs}>
        <EmptyState
          framed
          icon={<Tiles />}
          title={m.dashboards_empty_no_such()}
          text={m.common_text_gone()}
        />
      </Page>
    );
  }

  if (intro) return <BoardIntro me={me} onNew={maySave ? () => setStarting(false) : undefined} />;

  return (
    <Page
      icon={Tiles}
      title={m.common_term_dashboards()}
      filters={
        <BoardBar
          tabs={tabs}
          units={units?.vehicles ?? []}
          groups={groups ?? []}
          value={{ unitIds, groupIds }}
          onPick={setPick}
          editing={editing}
          fresh={fresh}
          busy={busy}
          onCancel={cancel}
          onSave={() => void keep()}
          more={
            screen ? (
              <BoardMore
                maySave={maySave}
                send={send}
                onShare={() => setSharing(true)}
                onExport={() => download(name, definition)}
                onPrint={print}
                onDuplicate={() => void duplicate()}
                onEdit={begin}
                onDelete={() => setDropping(true)}
              />
            ) : undefined
          }
        />
      }
    >
      <Problem
        error={error ?? failed ?? unitsFailed ?? groupsFailed}
        action={
          conflict ? (
            <Button variant="outline" size="sm" onClick={reloadBoard}>
              {m.dashboards_button_reload()}
            </Button>
          ) : undefined
        }
      />

      <BoardContent
        loading={!fresh && !screen}
        me={me}
        when={when}
        scope={scope}
        cards={cards}
        onCards={setCards}
        editing={editing}
        maySave={maySave}
        onEdit={begin}
        picked={picked}
        onPick={pick}
        spot={spot}
        onDraw={(at) => {
          setPicked(null);
          setSpot(at);
        }}
        panel={{
          name,
          onName: setName,
          visibility,
          onVisibility: setVisibility,
          cards,
          onChange: setCards,
          picked,
          onPick: pick,
          spot,
          onSpot: setSpot,
          scope,
          mayAsk: can(me, 'report.run'),
          period: when.period,
          ...(fresh
            ? {}
            : { onDuplicate: () => void duplicate(), onDelete: () => setDropping(true) }),
        }}
      />

      <ShareScreenDialog
        screen={sharing && !fresh ? { id, name } : null}
        over={shareOver(dates, { unitIds, groupIds })}
        onClose={() => setSharing(false)}
      />
      <Confirm
        open={dropping}
        onClose={() => setDropping(false)}
        title={m.dashboards_dialog_delete_title()}
        verb={m.common_dialog_delete_confirm()}
        danger
        busy={busy}
        onConfirm={() => void drop()}
      />
    </Page>
  );
}
