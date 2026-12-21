import type { Me, User } from '@/api';
import { MetaBadge } from '@/components/domain/MetaBadge';
import { Users as UsersIcon } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { type Column, DataTable } from '@/components/ui/table';
import { ROLE_META } from '@/domain/meta';
import { ago, at } from '@/format';
import { m } from '@/paraglide/messages.js';

export function PeopleCard({
  users,
  me,
  open,
  failed,
  onOpen,
}: {
  users: User[] | null;
  me: Me;
  open: string | null;
  failed: string | null;
  onOpen: (id: string) => void;
}) {
  const columns: Column<User>[] = [
    {
      key: 'name',
      header: m.common_term_name(),
      cell: (user) => (
        <span className="font-medium">
          {user.name}
          {user.id === me.id ? (
            <span className="ml-1.5 text-muted-foreground">{m.settings_text_you()}</span>
          ) : null}
        </span>
      ),
    },
    {
      key: 'email',
      header: m.common_term_email(),
      hide: 'sm',
      cell: (user) => <span className="text-muted-foreground">{user.email}</span>,
    },
    {
      key: 'twoFactor',
      header: m.settings_table_two_factor(),
      hide: 'md',
      cell: (user) => (user.twoFactor ? <Badge tone="success">{m.common_badge_on()}</Badge> : null),
    },
    {
      key: 'seen',
      header: m.common_term_last_seen(),
      hide: 'sm',
      cell: (user) => (
        <span
          className="text-muted-foreground"
          title={user.lastSeenAt ? at(user.lastSeenAt) : undefined}
        >
          {ago(user.lastSeenAt)}
        </span>
      ),
    },
    {
      key: 'role',
      header: m.settings_term_role(),
      cell: (user) => <MetaBadge map={ROLE_META} value={user.role} />,
    },
  ];

  return (
    <Card className="overflow-hidden p-0">
      <DataTable
        rows={users ?? undefined}
        loading={!users && !failed}
        columns={columns}
        active={open}
        onRowClick={(user) => onOpen(user.id)}
        empty={<EmptyState icon={<UsersIcon />} title={m.common_empty_nothing_matches()} />}
      />
    </Card>
  );
}
