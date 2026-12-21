// Invitations still outstanding: a list, and the one opened beside it with its link and what can be
// done with it under the ⋯.

import type { Invite } from '@/api';
import { byColumn } from '@/components/domain/columns';
import { MetaBadge } from '@/components/domain/MetaBadge';
import { CalendarClock, Link2, Mail, Shield, Trash2, UserRound } from '@/components/icons';
import { Card, CardHead } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { MoreMenu } from '@/components/ui/menu';
import { Panel } from '@/components/ui/panel';
import { RowGroup, ValueRow } from '@/components/ui/setting-rows';
import { type Column, DataTable } from '@/components/ui/table';
import { ROLE_META } from '@/domain/meta';
import { ago, at } from '@/format';
import { m } from '@/paraglide/messages.js';

const COLUMNS: Column<Invite>[] = [
  {
    key: 'email',
    header: m.common_term_email(),
    cell: (inv) => <span className="font-medium">{inv.email}</span>,
  },
  {
    key: 'role',
    header: m.settings_term_role(),
    cell: (inv) => <MetaBadge map={ROLE_META} value={inv.role} />,
  },
  {
    key: 'expires',
    header: m.common_term_expires(),
    hide: 'sm',
    cell: (inv) => (
      <span className="text-muted-foreground" title={at(inv.expiresAt)}>
        {ago(inv.expiresAt)}
      </span>
    ),
  },
  byColumn((inv) => inv.invitedBy),
];

export function InvitationsCard({
  invites,
  open,
  failed,
  onOpen,
}: {
  invites: Invite[] | undefined;
  open: string | null;
  failed: string | null;
  onOpen: (id: string) => void;
}) {
  return (
    <Card className="overflow-hidden p-0">
      <CardHead title={m.settings_panel_invitations()} />
      <DataTable
        rows={invites}
        loading={!invites && !failed}
        columns={COLUMNS}
        active={open}
        onRowClick={(inv) => onOpen(inv.id)}
        empty={
          <EmptyState
            icon={<Link2 className="size-5" />}
            title={m.settings_empty_no_invitations()}
          />
        }
      />
    </Card>
  );
}

export function InvitationPanel({
  invite,
  link,
  mailed,
  mayWrite,
  busy,
  onNewLink,
  onWithdraw,
  onClose,
}: {
  invite: Invite;
  /** The link, while this session still holds it: the server keeps only its hash. */
  link: string | null;
  mailed: boolean;
  mayWrite: boolean;
  busy: boolean;
  onNewLink: () => void;
  onWithdraw: () => void;
  onClose: () => void;
}) {
  return (
    <Panel
      title={invite.email}
      foldable={false}
      onClose={onClose}
      menu={
        mayWrite ? (
          <MoreMenu
            items={[
              {
                label: m.settings_menu_new_link(),
                icon: <Link2 />,
                onSelect: onNewLink,
                disabled: busy,
              },
              {
                label: m.settings_menu_withdraw(),
                icon: <Trash2 />,
                onSelect: onWithdraw,
                disabled: busy,
                danger: true,
              },
            ]}
          />
        ) : null
      }
    >
      <RowGroup title={m.settings_panel_invitation()}>
        <ValueRow
          icon={Shield}
          label={m.settings_term_role()}
          value={ROLE_META[invite.role].label}
        />
        <ValueRow icon={UserRound} label={m.settings_field_invited_by()} value={invite.invitedBy} />
        <ValueRow
          icon={CalendarClock}
          label={m.common_term_expires()}
          value={ago(invite.expiresAt)}
        />
      </RowGroup>
      <RowGroup title={m.common_term_link()}>
        {link ? (
          <ValueRow
            icon={Link2}
            label={m.common_term_link()}
            value={m.common_button_copy()}
            copy={link}
          />
        ) : (
          <ValueRow icon={Link2} label={m.common_term_link()} value={m.settings_text_not_kept()} />
        )}
        <ValueRow
          icon={Mail}
          label={m.settings_field_mailed()}
          value={mailed ? m.common_badge_yes() : m.common_badge_no()}
        />
      </RowGroup>
    </Panel>
  );
}
