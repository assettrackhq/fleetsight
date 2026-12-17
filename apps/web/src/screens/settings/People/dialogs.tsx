import type { User } from '@/api';
import { Confirm } from '@/components/ui/modal';
import { m } from '@/paraglide/messages.js';

export function RemoveDialog({
  dropping,
  setDropping,
  drop,
  busy,
}: {
  dropping: User | null;
  setDropping: (user: User | null) => void;
  drop: () => Promise<void>;
  busy: boolean;
}) {
  return (
    <Confirm
      open={dropping !== null}
      onClose={() => setDropping(null)}
      onConfirm={() => void drop()}
      title={
        dropping
          ? m.settings_dialog_remove_name({ name: dropping.name })
          : m.settings_dialog_remove_person()
      }
      verb={m.settings_dialog_remove_person_confirm()}
      danger
      busy={busy}
    />
  );
}
