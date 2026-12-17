import type { ReactNode } from 'react';
import type { ApiKey } from '@/api';
import { stateColumn } from '@/components/domain/columns';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { type Column, DataTable } from '@/components/ui/table';
import { ago, at } from '@/format';
import { m } from '@/paraglide/messages.js';

const expired = (at: string | null) => at !== null && Date.parse(at) <= Date.now();

export const stateOf = (key: ApiKey) =>
  key.revokedAt
    ? m.common_badge_revoked()
    : expired(key.expiresAt)
      ? m.common_badge_expired()
      : m.common_badge_active();

const when = (iso: string | null) => (
  <span className="text-muted-foreground" title={iso ? at(iso) : undefined}>
    {ago(iso)}
  </span>
);

export const keyColumns: Column<ApiKey>[] = [
  {
    key: 'name',
    header: m.common_term_name(),
    cell: (key) => <span className="font-medium">{key.name}</span>,
  },
  {
    key: 'owner',
    header: m.settings_table_owner(),
    cell: (key) =>
      key.ownerName ?? <span className="text-muted-foreground">{m.settings_text_no_owner()}</span>,
  },
  {
    key: 'created',
    header: m.settings_table_created(),
    hide: 'md',
    cell: (k) => when(k.createdAt),
  },
  { key: 'used', header: m.settings_term_last_used(), hide: 'sm', cell: (k) => when(k.lastUsedAt) },
  stateColumn((key) => (
    <span title={key.revokedAt ? at(key.revokedAt) : key.expiresAt ? at(key.expiresAt) : undefined}>
      <Badge tone={key.revokedAt || expired(key.expiresAt) ? 'danger' : 'success'}>
        {stateOf(key)}
      </Badge>
    </span>
  )),
];

export function KeyTable({
  keys,
  loading,
  open,
  onOpen,
  empty,
}: {
  keys: ApiKey[] | undefined;
  loading: boolean;
  open: string | null;
  onOpen: (key: ApiKey) => void;
  empty: ReactNode;
}) {
  return (
    <Card className="overflow-hidden p-0">
      <DataTable
        dense
        rows={keys}
        loading={loading}
        columns={keyColumns}
        active={open}
        onRowClick={onOpen}
        empty={empty}
      />
    </Card>
  );
}
