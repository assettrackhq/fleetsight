// Edit mode's side panel, as a unit view's: the kinds of data while a drawn spot waits for one, the
// picked card, or else the dashboard itself and the widgets to add.

import { Row, Select } from '@/components/ui/field';
import { deleteItem, duplicateItem, MoreMenu } from '@/components/ui/menu';
import { Panel, TitleInput } from '@/components/ui/panel';
import type { Period } from '@/domain/period';
import { m } from '@/paraglide/messages.js';
import type { Scope } from '../../unit/general/data/model';
import type { Spot } from '../../unit/general/layout';
import { AddList, CardPanel } from '../../unit/general/panel';
import type { Card } from '../../unit/general/views';

export type Visibility = 'install' | 'private';

export function BoardPanel({
  name,
  onName,
  visibility,
  onVisibility,
  cards,
  onChange,
  picked,
  onPick,
  spot,
  onSpot,
  scope,
  mayAsk,
  period,
  onDuplicate,
  onDelete,
}: {
  name: string;
  onName: (name: string) => void;
  visibility: Visibility;
  onVisibility: (visibility: Visibility) => void;
  cards: Card[];
  onChange: (cards: Card[]) => void;
  picked: string | null;
  onPick: (key: string | null) => void;
  spot: Spot | null;
  onSpot: (spot: Spot | null) => void;
  scope: Scope;
  mayAsk: boolean;
  period: Period;
  /** Absent for a dashboard not kept yet. */
  onDuplicate?: () => void;
  onDelete?: () => void;
}) {
  if (spot)
    return (
      <Panel title={m.common_title_new_widget()} foldable={false} onClose={() => onSpot(null)}>
        <div className="p-2">
          <AddList cards={cards} onChange={onChange} onPick={onPick} at={spot} scope={scope} />
        </div>
      </Panel>
    );
  if (picked)
    return (
      <CardPanel
        picked={picked}
        cards={cards}
        scope={scope}
        mayAsk={mayAsk}
        period={period}
        onChange={onChange}
        onPick={onPick}
      />
    );
  return (
    <Panel
      title={<TitleInput value={name} onChange={(e) => onName(e.currentTarget.value)} />}
      pane="dashboard"
      foldable={false}
      menu={
        onDuplicate && onDelete ? (
          <MoreMenu items={[duplicateItem(onDuplicate), deleteItem(onDelete)]} />
        ) : undefined
      }
    >
      <div className="grid gap-3 p-4">
        <Row label={m.dashboards_field_who_can_see()}>
          <Select
            value={visibility}
            onChange={(e) =>
              onVisibility(e.currentTarget.value === 'private' ? 'private' : 'install')
            }
          >
            <option value="install">{m.dashboards_select_everyone_here()}</option>
            <option value="private">{m.dashboards_select_only_me()}</option>
          </Select>
        </Row>
        <Row label={m.common_field_add_widget()}>
          <div className="-mx-2.5">
            <AddList cards={cards} onChange={onChange} onPick={onPick} scope={scope} />
          </div>
        </Row>
      </div>
    </Panel>
  );
}
