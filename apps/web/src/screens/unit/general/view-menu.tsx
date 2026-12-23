// The ⚙ menu of the views editor: its entries and what the tab arrows do at either end.
import { ArrowLeft, ArrowRight, History, Pencil, Plus } from '@/components/icons';
import { deleteItem, duplicateItem, type MenuItem } from '@/components/ui/menu';
import { m } from '@/paraglide/messages.js';
import { BUILT_IN, type View } from './views';

/** Which ways a tab moves: the standard view is always first, so nothing passes it. */
export const ends = (at: number, count: number) => ({
  first: at <= 1,
  last: at === 0 || at === count - 1,
});

export type MenuArgs = {
  view: View;
  at: number;
  count: number;
  busy: boolean;
  onNew: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onMove: (by: -1 | 1) => void;
  onDelete: () => void;
  /** How many deleted views this page can bring back; the row shows only when some can. */
  deletedCount: number;
  onDeleted: () => void;
};

/** The ⚙ menu: a view is moved, copied or deleted at once, and Edit opens the grid's editing. */
export function viewMenu(p: MenuArgs) {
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
  if (p.deletedCount > 0) {
    items.push({
      label: m.unit_menu_deleted_views(),
      icon: <History />,
      disabled: busy,
      onSelect: p.onDeleted,
    });
  }
  return items;
}
