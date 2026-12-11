// The fleet's views of a unit, worked as dashboards are: the views as tabs with the toolbar in the
// same row, and a ⚙ at its end. Settings and a unit's General both show this; only the unit the
// cards read differs. Moving, copying and deleting a view are kept at once; Edit view opens the
// grid's editing, which changes nothing until Save.

import { type ReactNode, useState } from 'react';
import { can } from '@/access';
import type { Me, Unit } from '@/api';
import { ArrowLeft, ArrowRight, Pencil, Plus } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Skeletons } from '@/components/ui/feedback';
import { deleteItem, duplicateItem, GearMenu, type MenuItem } from '@/components/ui/menu';
import { Confirm } from '@/components/ui/modal';
import { Panel } from '@/components/ui/panel';
import { TabStrip } from '@/components/ui/tabs';
import type { When } from '@/domain/period';
import { m } from '@/paraglide/messages.js';
import { UnitPeriod } from '../period';
import { builtIn } from './cards';
import { scopeOf } from './data/model';
import { ViewGrid } from './grid';
import type { Spot } from './layout';
import { AddList, CardPanel } from './panel';
import { ViewPanel } from './view-panel';
import { type Card, newViewId, useFleetViews, type View } from './views';

const moved = (views: View[], id: string, by: -1 | 1) => {
  const at = views.findIndex((v) => v.id === id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= views.length) return views;
  const next = [...views];
  const [one] = next.splice(at, 1);
  if (one) next.splice(to, 0, one);
  return next;
};

type MenuArgs = {
  views: View[];
  at: number;
  onNew: (view: View) => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onMove: (by: -1 | 1) => void;
  onDelete: () => void;
};

/** The ⚙ menu: a view is moved, copied or deleted at once, and Edit opens the grid's editing. */
function viewMenu({ views, at, onNew, onEdit, onDuplicate, onMove, onDelete }: MenuArgs) {
  const items: MenuItem[] = [
    {
      label: m.unit_menu_new_view(),
      icon: <Plus />,
      onSelect: () => onNew({ id: newViewId(), name: m.unit_menu_new_view(), cards: builtIn() }),
    },
    { label: m.unit_menu_edit_view(), icon: <Pencil />, onSelect: onEdit },
    duplicateItem(onDuplicate),
    {
      label: m.unit_menu_move_left(),
      icon: <ArrowLeft />,
      disabled: at === 0,
      onSelect: () => onMove(-1),
    },
    {
      label: m.unit_menu_move_right(),
      icon: <ArrowRight />,
      disabled: at === views.length - 1,
      onSelect: () => onMove(1),
    },
  ];
  if (views.length > 1) {
    items.push(deleteItem(onDelete));
  }
  return items;
}

type AsideProps = {
  view: View;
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
      name={view.name}
      onName={p.onRename}
      cards={view.cards}
      onChange={p.onChange}
      onPick={p.onPick}
      first={p.at === 0}
      last={p.at === p.count - 1}
      onMove={p.onMove}
      onDuplicate={p.onDuplicate}
      onDelete={p.count > 1 ? p.onDelete : undefined}
    />
  );
}

export function ViewsEditor({
  unit,
  me,
  when,
  picker,
}: {
  unit: Unit | undefined;
  me: Me;
  when: When;
  /** What picks the unit the cards read, where the page does not already name one. */
  picker?: ReactNode;
}) {
  const { views: saved, save } = useFleetViews();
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

  if (!saved) return <Skeletons n={3} className="h-40" />;
  const mayEdit = can(me, 'settings.write');
  const views = draft ?? saved;
  const view = views.find((v) => v.id === current) ?? (views[0] as View);
  const at = views.indexOf(view);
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
  const withCopy = (copy: View) => [...views.slice(0, at + 1), copy, ...views.slice(at + 1)];

  const items = mayEdit
    ? viewMenu({
        views,
        at,
        onNew: (one) => {
          setDraft([...views, one]);
          setCurrent(one.id);
        },
        onEdit: () => setDraft(saved),
        onDuplicate: () => {
          const copy = copyOf();
          void save(withCopy(copy));
          setCurrent(copy.id);
        },
        onMove: (by) => void save(moved(views, view.id, by)),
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
          options={views.map((v) => ({ value: v.id, label: v.name || '—' }))}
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
              disabled={draft.some((v) => !v.name.trim())}
              onClick={() => {
                void save(draft.map((v) => ({ ...v, name: v.name.trim() })));
                stop();
              }}
            >
              {m.common_button_save()}
            </Button>
          </>
        ) : (
          <GearMenu items={items} />
        )}
      </div>
      {unit ? (
        <ViewGrid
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
                at={at}
                count={views.length}
                spot={spot}
                picked={picked}
                scope={scopeOf(unit)}
                me={me}
                when={when}
                onChange={keep}
                onPick={pick}
                onSpot={setSpot}
                onRename={(name) => put({ ...view, name })}
                onMove={(by) => setDraft(moved(views, view.id, by))}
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
      ) : null}
      <Confirm
        open={dropping}
        onClose={() => setDropping(false)}
        title={m.common_dialog_delete_name({ name: view.name })}
        verb={m.common_dialog_delete_confirm()}
        danger
        onConfirm={() => {
          setDropping(false);
          setCurrent(null);
          void save(views.filter((v) => v.id !== view.id));
        }}
      />
    </>
  );
}
