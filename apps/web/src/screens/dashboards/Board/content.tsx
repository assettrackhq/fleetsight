import type { ComponentProps } from 'react';
import type { Me } from '@/api';
import { Tiles } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { EmptyState, Skeletons } from '@/components/ui/feedback';
import type { When } from '@/domain/period';
import { m } from '@/paraglide/messages.js';
import type { Scope } from '../../unit/general/data/model';
import { ViewGrid } from '../../unit/general/grid';
import type { Spot } from '../../unit/general/layout';
import type { Card } from '../../unit/general/views';
import { BoardPanel } from './panel.tsx';

/** What the dashboard shows under the bar: skeletons while it loads, the empty note, or the grid. */
export function BoardContent({
  loading,
  me,
  when,
  scope,
  cards,
  onCards,
  editing,
  maySave,
  onEdit,
  picked,
  onPick,
  spot,
  onDraw,
  panel,
}: {
  loading: boolean;
  me: Me;
  when: When;
  scope: Scope;
  cards: Card[];
  onCards: (cards: Card[]) => void;
  editing: boolean;
  maySave: boolean;
  onEdit: () => void;
  picked: string | null;
  onPick: (key: string | null) => void;
  spot: Spot | null;
  onDraw: (at: Spot) => void;
  /** The edit panel's props, drawn beside the grid while editing. */
  panel: ComponentProps<typeof BoardPanel>;
}) {
  if (loading) return <Skeletons n={3} className="h-40" />;
  if (cards.length === 0 && !editing)
    return (
      <EmptyState
        framed
        icon={<Tiles />}
        title={m.dashboards_empty_nothing_on_it()}
        text={maySave ? m.dashboards_text_nothing_on_it() : undefined}
        action={
          maySave ? (
            <Button variant="accent" onClick={onEdit}>
              {m.common_button_edit()}
            </Button>
          ) : undefined
        }
      />
    );
  return (
    <ViewGrid
      scope={scope}
      me={me}
      when={when}
      cards={cards}
      editing={editing}
      onChange={editing ? onCards : undefined}
      picked={picked}
      onPick={onPick}
      drawn={spot}
      onDraw={onDraw}
      aside={editing ? <BoardPanel {...panel} /> : null}
    />
  );
}
