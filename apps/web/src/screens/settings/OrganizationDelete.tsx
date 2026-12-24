// The last action an owner takes in Settings. The typed name proves that this organization,
// not an account or a still-present unit, is what the confirmation is about.
import { useState } from 'react';
import { Trash2 } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Input, Row } from '@/components/ui/field';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { ActionRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';

export const organizationNameMatches = (organization: string, typed: string) =>
  organization === typed;

export function OrganizationDelete({
  name,
  units,
  mayDelete,
  onDelete,
}: {
  name: string;
  units: number;
  mayDelete: boolean;
  onDelete: (name: string) => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unavailable = units > 0 || !mayDelete;
  const named = organizationNameMatches(name, typed);
  const close = () => {
    if (confirmed) return;
    setOpen(false);
    setTyped('');
    setError(null);
  };
  const remove = async () => {
    if (!named || confirmed) return;
    setConfirmed(true);
    setError(null);
    try {
      await onDelete(name);
      // next '/' is already inside this dialog; a second replace wins as the dialog unmounts.
      window.location.replace('/');
    } catch (failed) {
      setError((failed as Error).message);
      setConfirmed(false);
    }
  };

  return (
    <>
      <ActionRow
        icon={Trash2}
        label={m.settings_button_delete_organization()}
        value={
          units > 0
            ? m.settings_text_organization_delete_units({ count: units })
            : m.settings_text_organization_delete_ready()
        }
        disabled={unavailable}
        danger
        onClick={() => setOpen(true)}
      />
      {open ? (
        <Modal
          open={open}
          title={m.settings_dialog_delete_organization_title()}
          onClose={close}
          footer={
            <Button
              variant="danger"
              disabled={!named || confirmed}
              onClick={() => void remove()}
              data-autofocus
            >
              {confirmed ? m.common_badge_working() : m.settings_button_delete_organization()}
            </Button>
          }
        >
          <div className="flex flex-col gap-3">
            <p className="text-body text-muted-foreground">
              {m.settings_dialog_delete_organization_body()}
            </p>
            <Row label={m.settings_field_type_organization_name({ name })}>
              <Input
                value={typed}
                onChange={(e) => setTyped(e.currentTarget.value)}
                autoComplete="off"
                spellCheck={false}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && named && !confirmed) void remove();
                }}
              />
            </Row>
            <Problem error={error} />
          </div>
        </Modal>
      ) : null}
    </>
  );
}
