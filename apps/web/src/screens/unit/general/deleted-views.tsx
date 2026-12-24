// The Deleted views dialog: the views the Settings menu can bring back with their cards and target,
// each showing which units it was for and how long it stays before the sweep drops it for good.

import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { ago, at } from '@/format';
import { m } from '@/paraglide/messages.js';
import { scopeLabel } from './target';
import type { DeletedView } from './views';

type Named = { id: string; name: string };

export function DeletedViews({
  open,
  onClose,
  items,
  unitId,
  units,
  groups,
  busy,
  error,
  onRestore,
}: {
  open: boolean;
  onClose: () => void;
  items: DeletedView[];
  /** The unit's page these are listed on, or null over the fleet. */
  unitId: string | null;
  units: Named[];
  groups: Named[] | null;
  busy: boolean;
  error: string | null;
  onRestore: (view: DeletedView) => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={m.unit_dialog_deleted_views()}
      hint={m.unit_text_deleted_views_hint()}
    >
      <Problem error={error} />
      <ul className="grid gap-2">
        {items.map((view) => (
          <li
            key={view.id}
            className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2"
          >
            <div className="min-w-0">
              <p className="truncate text-body font-medium">{view.name || '—'}</p>
              <p className="text-label text-muted-foreground">
                {scopeLabel(view.shownOn, unitId, units, groups)}
              </p>
              <p className="text-label text-muted-foreground">
                {m.unit_text_deleted_view_kept({
                  when: ago(view.deletedAt),
                  until: at(view.purgeAfter),
                })}
              </p>
            </div>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => onRestore(view)}>
              {m.common_button_restore()}
            </Button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
