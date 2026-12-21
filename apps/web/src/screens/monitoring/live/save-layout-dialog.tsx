import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { Modal } from '@/components/ui/modal';
import { m } from '@/paraglide/messages.js';

export function SaveLayoutDialog({
  open,
  name,
  busy,
  disabled,
  onName,
  onClose,
  onConfirm,
}: {
  open: boolean;
  name: string;
  busy: boolean;
  disabled: boolean;
  onName: (name: string) => void;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={m.monitoring_dialog_save_layout()}
      footer={
        <>
          <Button variant="ghost" size="sm" disabled={busy} onClick={onClose}>
            {m.common_button_cancel()}
          </Button>
          <Button variant="accent" size="sm" disabled={busy || disabled} onClick={onConfirm}>
            {m.common_button_save()}
          </Button>
        </>
      }
    >
      <Input
        data-autofocus
        aria-label={m.monitoring_field_layout_name()}
        placeholder={m.monitoring_field_layout_name()}
        value={name}
        onChange={(e) => onName(e.currentTarget.value)}
      />
    </Modal>
  );
}
