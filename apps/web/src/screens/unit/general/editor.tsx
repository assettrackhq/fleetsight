// The views of a unit, worked as dashboards are: the views as tabs with the toolbar in the same
// row, and a ⚙ at its end. A unit's General shows the views for that unit, Objects every view over
// a unit picked for the purpose. Moving, copying and deleting a view are kept at once; Edit view
// opens the grid's editing, which changes nothing until Save.

import { type ReactNode, useState } from 'react';
import { can } from '@/access';
import { type Me, type Unit, useSend } from '@/api';
import { ArrowLeft, ArrowRight, Pencil, Plus } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { FailedState, Skeletons } from '@/components/ui/feedback';
import { deleteItem, duplicateItem, GearMenu, type MenuItem } from '@/components/ui/menu';
import { Confirm } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { Panel } from '@/components/ui/panel';
import { TabStrip } from '@/components/ui/tabs';
import type { When } from '@/domain/period';
import { useUnitGroups } from '@/domain/unitGroups';
import { m } from '@/paraglide/messages.js';
import { UnitPeriod } from '../period';
import { builtIn } from './cards';
import { scopeOf } from './data/model';
import { ViewGrid } from './grid';
import type { Spot } from './layout';
import { AddList, CardPanel } from './panel';
import { TargetField, targetName } from './target';
import { ViewPanel } from './view-panel';
import { BUILT_IN, type Card, moved, newViewId, useFleetViews, type View, viewsOf } from './views';

/** Which ways a tab moves: the standard view is always first, so nothing passes it. */
const ends = (at: number, count: number) => ({
  first: at <= 1,
  last: at === 0 || at === count - 1,
});

type MenuArgs = {
  view: View;
  at: number;
  count: number;
  busy: boolean;
  onNew: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onMove: (by: -1 | 1) => void;
  onDelete: () => void;
};

/** The ⚙ menu: a view is moved, copied or deleted at once, and Edit opens the grid's editing. */
function viewMenu(p: MenuArgs) {
  const { view, busy, onNew, onEdit, onDuplicate, onMove, onDelete } = p;
  const { first, last } = ends(p.at, p.count);
  const items: MenuItem[] = [
    {
      label: m.unit_menu_new_view(),
      icon: <Plus />,
      disabled: busy,
      onSelect: onNew,
    },
    { label: m.unit_menu_edit_view(), icon: <Pencil />, disabled: busy, onSelect: onEdit },
    { ...duplicateItem(onDuplicate), disabled: busy },
    {
      label: m.unit_menu_move_left(),
      icon: <ArrowLeft />,
      disabled: busy || first,
      onSelect: () => onMove(-1),
    },
    {
      label: m.unit_menu_move_right(),
      icon: <ArrowRight />,
      disabled: busy || last,
      onSelect: () => onMove(1),
    },
  ];
  if (view.id !== BUILT_IN) {
    items.push({ ...deleteItem(onDelete), disabled: busy });
  }
  return items;
}

type AsideProps = {
  view: View;
  target: ReactNode;
  at: number;
  count: number;
  spot: Spot | null;
  picked: string | null;
  scope: ReturnType<typeof scopeOf>;
  me: Me;
  when: When;
  onChange: (cards: Card[]) => void;
  onPick: (key: string | null) => void;
  onSpot: (spot: Spot | null) => void;
  onRename: (name: string) => void;
  onMove: (by: -1 | 1) => void;
  onDuplicate: () => void;
  onDelete: () => void;
};

/** Beside the grid while editing: the list to add a widget from, the card picked, or the view. */
function ViewAside(p: AsideProps) {
  const { view } = p;
  if (p.spot) {
    return (
      <Panel title={m.common_title_new_widget()} foldable={false} onClose={() => p.onSpot(null)}>
        <div className="p-2">
          <AddList cards={view.cards} onChange={p.onChange} onPick={p.onPick} at={p.spot} />
        </div>
      </Panel>
    );
  }
  if (p.picked) {
    return (
      <CardPanel
        picked={p.picked}
        cards={view.cards}
        scope={p.scope}
        mayAsk={can(p.me, 'report.run')}
        period={p.when.period}
        onChange={p.onChange}
        onPick={p.onPick}
      />
    );
  }
  return (
    <ViewPanel
      target={view.id === BUILT_IN ? undefined : p.target}
      name={view.name}
      onName={p.onRename}
      cards={view.cards}
      onChange={p.onChange}
      onPick={p.onPick}
      {...ends(p.at, p.count)}
      onMove={p.onMove}
      onDuplicate={p.onDuplicate}
      onDelete={view.id === BUILT_IN ? undefined : p.onDelete}
    />
  );
}

export function ViewsEditor({
  unit,
  me,
  when,
  fleet,
  picker,
}: {
  unit: Unit;
  me: Me;
  when: When;
  /** Every unit, where every view is listed and not only this unit's. */
  fleet?: Unit[];
  /** What picks the unit the cards read, where the page does not already name one. */
  picker?: ReactNode;
}) {
  const { views: saved, error: loadError, reload, save } = useFleetViews();
  const { groups, error: groupsError } = useUnitGroups();
  const { send, busy, error: sendError } = useSend();
  const [current, setCurrent] = useState<string | null>(null);
  /** Every view as edited, until Save or Cancel. */
  const [draft, setDraft] = useState<View[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [dropping, setDropping] = useState(false);
  const pick = (key: string | null) => {
    setPicked(key);
    setSpot(null);
  };

  if (!saved) {
    if (loadError !== null)
      return (
        <FailedState title={m.common_error_unreachable()} error={loadError} onRetry={reload} />
      );
    return <Skeletons n={3} className="h-40" />;
  }
  if (!groups && groupsError === null) return <Skeletons n={3} className="h-40" />;
  const known = groups ?? [];
  const mayEdit = can(me, 'settings.write');
  const views = draft ?? saved;
  const shown = fleet ? views : viewsOf(views, unit.id, known);
  const view = shown.find((v) => v.id === current) ?? (shown[0] as View);
  const at = shown.indexOf(view);
  const put = (next: View) => setDraft(views.map((v) => (v.id === view.id ? next : v)));
  const keep = (cards: Card[]) => put({ ...view, cards });
  const stop = () => {
    setDraft(null);
    pick(null);
  };
  const copyOf = (): View => ({
    ...view,
    id: newViewId(),
    name: m.common_text_copy_name({ name: view.name }),
  });
  const withCopy = (copy: View) => views.flatMap((v) => (v.id === view.id ? [v, copy] : [v]));

  const items = mayEdit
    ? viewMenu({
        view,
        at,
        count: shown.length,
        busy,
        onNew: () => {
          const one: View = {
            id: newViewId(),
            name: m.unit_menu_new_view(),
            cards: builtIn(),
            ...(fleet ? {} : { shownOn: { unitId: unit.id } }),
          };
          setDraft([...views, one]);
          setCurrent(one.id);
        },
        onEdit: () => setDraft(saved),
        onDuplicate: () => {
          const copy = copyOf();
          void (async () => {
            const next = await send(() => save(withCopy(copy)));
            if (next) setCurrent(copy.id);
          })();
        },
        onMove: (by) => {
          void send(() => save(moved(views, shown, view.id, by)));
        },
        onDelete: () => setDropping(true),
      })
    : [];

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <TabStrip
          value={view.id}
          onChange={(id) => {
            setCurrent(id);
            pick(null);
          }}
          options={shown.map((v) => ({
            value: v.id,
            label:
              fleet && v.shownOn
                ? m.unit_tab_view_for({
                    name: v.name || '—',
                    target: targetName(v.shownOn, fleet, known),
                  })
                : v.name || '—',
          }))}
        />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {picker}
          <UnitPeriod compare />
        </div>
        {draft ? (
          <>
            <Button variant="ghost" onClick={stop}>
              {m.common_button_cancel()}
            </Button>
            <Button
              variant="accent"
              disabled={busy || draft.some((v) => !v.name.trim())}
              onClick={() => {
                void (async () => {
                  const next = draft.map((v) => ({ ...v, name: v.name.trim() }));
                  const done = await send(() => save(next));
                  if (done) stop();
                })();
              }}
            >
              {m.common_button_save()}
            </Button>
          </>
        ) : (
          <GearMenu items={items} />
        )}
      </div>
      <Problem error={sendError ?? loadError ?? groupsError} />
      <ViewGrid
        key={unit.id}
        scope={scopeOf(unit)}
        me={me}
        when={when}
        cards={view.cards}
        editing={draft !== null}
        onChange={keep}
        picked={picked}
        onPick={pick}
        drawn={spot}
        onDraw={(spot) => {
          setPicked(null);
          setSpot(spot);
        }}
        aside={
          draft ? (
            <ViewAside
              view={view}
              target={
                <TargetField
                  value={view.shownOn}
                  unit={unit}
                  fleet={fleet}
                  groups={known}
                  onChange={(shownOn) => put({ ...view, shownOn })}
                />
              }
              at={at}
              count={shown.length}
              spot={spot}
              picked={picked}
              scope={scopeOf(unit)}
              me={me}
              when={when}
              onChange={keep}
              onPick={pick}
              onSpot={setSpot}
              onRename={(name) => put({ ...view, name })}
              onMove={(by) => setDraft(moved(views, shown, view.id, by))}
              onDuplicate={() => {
                const copy = copyOf();
                setDraft(withCopy(copy));
                setCurrent(copy.id);
              }}
              onDelete={() => {
                setDraft(views.filter((v) => v.id !== view.id));
                setCurrent(null);
              }}
            />
          ) : null
        }
      />
      <Confirm
        open={dropping}
        onClose={() => setDropping(false)}
        title={m.common_dialog_delete_name({ name: view.name })}
        body={sendError ?? undefined}
        verb={m.common_dialog_delete_confirm()}
        danger
        busy={busy}
        onConfirm={() => {
          void (async () => {
            const next = views.filter((v) => v.id !== view.id);
            const done = await send(() => save(next));
            if (!done) return;
            setDropping(false);
            setCurrent(null);
          })();
        }}
      />
    </>
  );
}
