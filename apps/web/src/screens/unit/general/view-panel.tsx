// The edit mode's side panel while no card is picked: the view itself (its name, its place among
// the tabs, a copy of it, deleting it), and the data a widget may read.

import type { ReactNode } from 'react';
import { ArrowLeft, ArrowRight } from '@/components/icons';
import { Row } from '@/components/ui/field';
import { deleteItem, duplicateItem, MoreMenu } from '@/components/ui/menu';
import { Panel, TitleInput } from '@/components/ui/panel';
import { m } from '@/paraglide/messages.js';
import type { Scope } from './data/model';
import { AddList } from './panel';
import type { Card } from './views';

export function ViewPanel({
  scope,
  target,
  name,
  onName,
  cards,
  onChange,
  onPick,
  first,
  last,
  onMove,
  onDuplicate,
  onDelete,
}: {
  scope: Scope;
  /** Chooses the units the view is for; absent for the standard one, which every unit has. */
  target?: ReactNode;
  name: string;
  onName: (name: string) => void;
  cards: Card[];
  onChange: (cards: Card[]) => void;
  onPick: (key: string) => void;
  first: boolean;
  last: boolean;
  onMove: (by: -1 | 1) => void;
  onDuplicate: () => void;
  /** Absent for the standard view: a unit always has it. */
  onDelete?: () => void;
}) {
  return (
    <Panel
      title={<TitleInput value={name} onChange={(e) => onName(e.currentTarget.value)} />}
      foldable={false}
      menu={
        <MoreMenu
          items={[
            {
              label: m.unit_menu_move_left(),
              icon: <ArrowLeft />,
              disabled: first,
              onSelect: () => onMove(-1),
            },
            {
              label: m.unit_menu_move_right(),
              icon: <ArrowRight />,
              disabled: last,
              onSelect: () => onMove(1),
            },
            duplicateItem(onDuplicate),
            ...(onDelete ? [deleteItem(onDelete)] : []),
          ]}
        />
      }
    >
      <div className="grid gap-3 p-4">
        {target}
        <Row label={m.common_field_add_widget()}>
          <div className="-mx-2.5">
            <AddList scope={scope} cards={cards} onChange={onChange} onPick={onPick} />
          </div>
        </Row>
      </div>
    </Panel>
  );
}
