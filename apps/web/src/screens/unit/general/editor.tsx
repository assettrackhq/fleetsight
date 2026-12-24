// The views of a unit, worked as dashboards are: the views as tabs with the toolbar in the same
// row, and a ⚙ at its end. A unit's General shows the views for that unit, Objects every view over
// a unit picked for the purpose. Moving, copying and deleting a view are kept at once; Edit view
// opens the grid's editing, which changes nothing until Save.

import { type ReactNode, useState } from 'react';
import { can } from '@/access';
import { type Me, type Unit, useSend } from '@/api';
import { Button } from '@/components/ui/button';
import { FailedState, Skeletons } from '@/components/ui/feedback';
import { GearMenu } from '@/components/ui/menu';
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
import { DeletedViews } from './deleted-views';
import { ViewGrid } from './grid';
import type { Spot } from './layout';
import { AddList, CardPanel } from './panel';
import { deleteMessage, scopeLabel, TargetField } from './target';
import { ends, viewMenu } from './view-menu';
import { ViewPanel } from './view-panel';
import {
  BUILT_IN,
  type Card,
  deletedOf,
  moved,
  newViewId,
  useFleetViews,
  type View,
  viewsOf,
} from './views';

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
  const { views: saved, deleted, error: loadError, reload, save, restore } = useFleetViews();
  const { groups, error: groupsError } = useUnitGroups();
  const { send, busy, error: sendError, clear } = useSend();
  const [current, setCurrent] = useState<string | null>(null);
  /** Every view as edited, until Save or Cancel. */
  const [draft, setDraft] = useState<View[] | null>(null);
  /** The views the draft was opened from, which the save's changes are measured against. */
  const [base, setBase] = useState<View[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [dropping, setDropping] = useState(false);
  // An error belongs to the attempt that met it, never to the next question.
  const askDrop = (open: boolean) => {
    clear();
    setDropping(open);
  };
  const [deletedOpen, setDeletedOpen] = useState(false);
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
  const named = fleet ?? [unit];
  const gone = deletedOf(deleted ?? [], fleet ? null : unit.id, known);
  const view = shown.find((v) => v.id === current) ?? (shown[0] as View);
  const at = shown.indexOf(view);
  const put = (next: View) => setDraft(views.map((v) => (v.id === view.id ? next : v)));
  const keep = (cards: Card[]) => put({ ...view, cards });
  const stop = () => {
    setDraft(null);
    setBase(null);
    pick(null);
  };
  const copyOf = (): View => ({
    ...view,
    id: newViewId(),
    version: 0,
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
            version: 0,
            name: m.unit_menu_new_view(),
            cards: builtIn(),
            ...(fleet ? {} : { shownOn: { unitId: unit.id } }),
          };
          if (!draft) setBase(saved);
          setDraft([...views, one]);
          setCurrent(one.id);
        },
        onEdit: () => {
          setBase(saved);
          setDraft(saved);
        },
        onDuplicate: () => {
          const copy = copyOf();
          void (async () => {
            const next = await send(() => save(saved, withCopy(copy)));
            if (next) setCurrent(copy.id);
          })();
        },
        onMove: (by) => {
          void send(() => save(saved, moved(saved, shown, view.id, by)));
        },
        onDelete: () => askDrop(true),
        deletedCount: gone.length,
        onDeleted: () => setDeletedOpen(true),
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
            label: m.unit_tab_view_for({
              name: v.name || '—',
              target: scopeLabel(v.shownOn, fleet ? null : unit.id, named, groups),
            }),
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
                  const done = await send(() => save(base ?? saved, next));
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
                  groups={groups}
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
        onClose={() => askDrop(false)}
        title={m.common_dialog_delete_name({ name: view.name })}
        body={sendError ?? deleteMessage(view.shownOn, named, groups)}
        verb={m.common_dialog_delete_confirm()}
        danger
        busy={busy}
        onConfirm={() => {
          void (async () => {
            const next = saved.filter((v) => v.id !== view.id);
            const done = await send(() => save(saved, next));
            if (!done) return;
            setDropping(false);
            setCurrent(null);
          })();
        }}
      />
      {mayEdit ? (
        <DeletedViews
          open={deletedOpen}
          onClose={() => {
            setDeletedOpen(false);
            clear();
          }}
          items={gone}
          unitId={fleet ? null : unit.id}
          units={named}
          groups={groups}
          busy={busy}
          error={sendError}
          onRestore={(one) => {
            void (async () => {
              const done = await send(
                () => restore(one),
                m.unit_receipt_view_restored({ name: one.name }),
              );
              if (!done) return;
              setDeletedOpen(false);
              setCurrent(one.id);
            })();
          }}
        />
      ) : null}
    </>
  );
}
