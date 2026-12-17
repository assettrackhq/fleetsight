// A person beside the list: their role, kept the moment it is picked, and removing them under the
// ⋯. An invitation is made in the same place.

import type { Role, User } from '@/api';
import { History, Mail, Shield, ShieldCheck } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { deleteItem, MoreMenu } from '@/components/ui/menu';
import { Panel } from '@/components/ui/panel';
import { PickRow, RowGroup, TextRow, ValueRow } from '@/components/ui/setting-rows';
import { ROLE_META, ROLES } from '@/domain/meta';
import { ago } from '@/format';
import { m } from '@/paraglide/messages.js';

const ROLE_OPTIONS = ROLES.map((r) => ({ value: r, label: ROLE_META[r].label }));

export function PersonPanel({
  user,
  self,
  mayRole,
  mayRemove,
  busy,
  onRole,
  onRemove,
  onClose,
}: {
  user: User;
  self: boolean;
  mayRole: boolean;
  mayRemove: boolean;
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
    </Panel>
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
        <TextRow
          icon={Mail}
          label={m.common_term_email()}
          type="email"
          value={email}
          placeholder={m.settings_field_email_placeholder()}
          onChange={onEmail}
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
