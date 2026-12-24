// A person beside the list: their role, kept the moment it is picked, their API keys, and removing
// them under the ⋯. An invitation is made in the same place.

import { useState } from 'react';
import { type ApiKey, api, type Keys, type Role, type User, useLoad, useSend } from '@/api';
import { History, Mail, Shield, ShieldCheck } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { deleteItem, MoreMenu } from '@/components/ui/menu';
import { Confirm } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { Panel } from '@/components/ui/panel';
import { FieldRow, PickRow, RowGroup, ValueRow } from '@/components/ui/setting-rows';
import { ROLE_META, ROLES } from '@/domain/meta';
import { ago } from '@/format';
import { m } from '@/paraglide/messages.js';
import { KeyRows } from '../../account/keys';

const ROLE_OPTIONS = ROLES.map((r) => ({ value: r, label: ROLE_META[r].label }));

export function PersonPanel({
  user,
  self,
  mayRole,
  mayRemove,
  mayKeys,
  busy,
  onRole,
  onRemove,
  onClose,
}: {
  user: User;
  self: boolean;
  mayRole: boolean;
  mayRemove: boolean;
  /** keys.write: the keys are listed, and revocable, only for someone who may revoke anyone's. */
  mayKeys: boolean;
  busy: boolean;
  onRole: (role: Role) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  return (
    <Panel
      title={self ? m.settings_text_name_you({ name: user.name }) : user.name}
      foldable={false}
      onClose={onClose}
      menu={
        mayRemove ? <MoreMenu items={[deleteItem(onRemove, m.common_button_remove())]} /> : null
      }
    >
      <RowGroup title={m.common_term_person()}>
        <ValueRow icon={Mail} label={m.common_term_email()} value={user.email} />
        <PickRow
          icon={Shield}
          label={m.settings_term_role()}
          options={ROLE_OPTIONS}
          value={user.role}
          disabled={!mayRole || busy}
          onChange={(role) => {
            if (role !== user.role) onRole(role as Role);
          }}
        />
        <ValueRow
          icon={ShieldCheck}
          label={m.settings_field_two_step()}
          value={user.twoFactor ? m.common_badge_on() : m.common_badge_off()}
        />
        <ValueRow icon={History} label={m.common_term_last_seen()} value={ago(user.lastSeenAt)} />
      </RowGroup>
      {mayKeys ? <UserKeys userId={user.id} /> : null}
    </Panel>
  );
}

function UserKeys({ userId }: { userId: string }) {
  const {
    data,
    error: loadError,
    loading,
    reload,
  } = useLoad<Keys>(`/keys?owner=${encodeURIComponent(userId)}`);
  const { send, error } = useSend();
  const [revoking, setRevoking] = useState<ApiKey | null>(null);

  async function revoke() {
    const key = revoking;
    if (!key) return;
    // Closed first: a refusal shows in the panel, which the dialog would cover.
    setRevoking(null);
    await send(
      () => api.del(`/keys/${key.id}`),
      m.settings_receipt_key_revoked({ name: key.name }),
    );
    reload();
  }

  return (
    <RowGroup title={m.shell_nav_keys()}>
      <Problem error={error ?? loadError} />
      <KeyRows
        keys={data?.keys.filter((k) => !k.revokedAt) ?? []}
        loading={loading}
        onRevoke={setRevoking}
      />
      <Confirm
        open={revoking !== null}
        onClose={() => setRevoking(null)}
        onConfirm={() => void revoke()}
        title={
          revoking
            ? m.settings_dialog_revoke_name({ name: revoking.name })
            : m.settings_dialog_revoke_key()
        }
        body={m.settings_dialog_revoke_key_text()}
        verb={m.common_button_revoke()}
        danger
      />
    </RowGroup>
  );
}

export function InvitePanel({
  email,
  onEmail,
  role,
  onRole,
  busy,
  onInvite,
  onClose,
}: {
  email: string;
  onEmail: (email: string) => void;
  role: Role;
  onRole: (role: Role) => void;
  busy: boolean;
  onInvite: () => void;
  onClose: () => void;
}) {
  return (
    <Panel
      title={m.settings_button_invite()}
      foldable={false}
      onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {m.common_button_cancel()}
          </Button>
          <Button variant="accent" disabled={busy || !email.includes('@')} onClick={onInvite}>
            {m.settings_button_make_link()}
          </Button>
        </div>
      }
    >
      <RowGroup title={m.settings_panel_invitation()}>
        <FieldRow
          icon={Mail}
          label={m.common_term_email()}
          type="email"
          value={email}
          placeholder={m.settings_field_email_placeholder()}
          blank
          onInput={onEmail}
          onCommit={onEmail}
        />
        <PickRow
          icon={Shield}
          label={m.settings_term_role()}
          options={ROLE_OPTIONS}
          value={role}
          onChange={(next) => onRole(next as Role)}
        />
      </RowGroup>
    </Panel>
  );
}
