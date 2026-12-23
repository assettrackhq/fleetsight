// The person's own API keys: made by name, the secret shown once, listed, restricted, revoked.

import { useState } from 'react';
import {
  type ApiKey,
  api,
  type Keys as KeyList,
  type KeyMade,
  type McpInfo,
  useLoad,
  useSend,
} from '@/api';
import {
  expired,
  KeyRestrictionsDialog,
  restrictionsOf,
} from '@/components/domain/KeyRestrictions';
import { KeyRound, Network, Plus } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Copyable } from '@/components/ui/copyable';
import { EmptyState } from '@/components/ui/feedback';
import { Input, Row } from '@/components/ui/field';
import { Confirm, Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { ActionRow, ValueRow } from '@/components/ui/setting-rows';
import { type Column, DataTable } from '@/components/ui/table';
import { ago, at } from '@/format';
import { m } from '@/paraglide/messages.js';
import type { AccountProps } from '.';

export function KeyRows({
  keys,
  loading,
  onRestrict,
  onRevoke,
}: {
  keys: ApiKey[];
  loading?: boolean;
  /** Left out where the list is only for review and revocation. */
  onRestrict?: (k: ApiKey) => void;
  onRevoke: (k: ApiKey) => void;
}) {
  const columns: Column<ApiKey>[] = [
    {
      key: 'name',
      header: m.common_term_name(),
      cell: (k) => (
        <div className="flex flex-col">
          <span className="font-medium">{k.name}</span>
          <span className="text-caption text-muted-foreground">{restrictionsOf(k)}</span>
        </div>
      ),
    },
    {
      key: 'created',
      header: m.account_table_created(),
      hide: 'sm',
      cell: (k) => (
        <span className="text-muted-foreground" title={at(k.createdAt)}>
          {ago(k.createdAt)}
        </span>
      ),
    },
    {
      key: 'used',
      header: m.account_table_last_used(),
      cell: (k) => (
        <span className="text-muted-foreground" title={k.lastUsedAt ? at(k.lastUsedAt) : undefined}>
          {k.lastUsedAt ? ago(k.lastUsedAt) : m.account_text_never()}
        </span>
      ),
    },
    {
      key: 'revoke',
      header: '',
      className: 'text-right',
      cell: (k) => (
        <div className="flex flex-wrap justify-end gap-1">
          {onRestrict && !expired(k) ? (
            <Button variant="ghost" size="sm" onClick={() => onRestrict(k)}>
              {m.common_button_key_restrictions()}
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" onClick={() => onRevoke(k)}>
            {m.common_button_revoke()}
          </Button>
        </div>
      ),
    },
  ];
  return (
    <DataTable
      rows={keys}
      loading={loading}
      rowsPerSkeleton={2}
      columns={columns}
      empty={
        <EmptyState icon={<KeyRound className="size-5" />} title={m.account_empty_no_keys()} />
      }
    />
  );
}

export function KeysSection(_: AccountProps) {
  const { data, error: loadError, loading, reload } = useLoad<KeyList>('/auth/keys');
  const mcp = useLoad<McpInfo>('/mcp').data;
  const { send, busy, error, clear } = useSend();
  const { send: sendRevoke, error: revokeError } = useSend();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [made, setMade] = useState<KeyMade | null>(null);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const [restricting, setRestricting] = useState<ApiKey | null>(null);

  const close = () => {
    clear();
    setCreating(false);
    setMade(null);
    setName('');
  };

  async function create() {
    const key = await send(() => api.post<KeyMade>('/auth/keys', { name: name.trim() }));
    if (!key) return;
    setMade(key);
    reload();
  }

  async function revoke() {
    const key = revoking;
    if (!key) return;
    // Closed first: a refusal shows above the list, which the dialog would cover.
    setRevoking(null);
    await sendRevoke(
      () => api.del(`/auth/keys/${key.id}`),
      m.account_receipt_key_revoked({ name: key.name }),
    );
    reload();
  }

  return (
    <>
      <Problem error={revokeError ?? loadError} />
      {data || !loadError ? (
        <KeyRows
          keys={data?.keys ?? []}
          loading={loading}
          onRestrict={setRestricting}
          onRevoke={setRevoking}
        />
      ) : null}
      <ActionRow
        icon={Plus}
        label={m.account_button_create_key()}
        onClick={() => setCreating(true)}
      />
      <ValueRow
        icon={Network}
        label={m.account_field_mcp_endpoint()}
        value={<span className="font-mono text-label">{mcp?.endpoint}</span>}
        copy={mcp?.endpoint ?? ''}
      />

      <Modal
        open={creating}
        onClose={close}
        title={m.account_button_create_key()}
        footer={
          made ? (
            <Button variant="accent" size="sm" onClick={close}>
              {m.common_button_done()}
            </Button>
          ) : (
            <Button
              variant="accent"
              size="sm"
              disabled={busy || !name.trim()}
              onClick={() => void create()}
            >
              {m.account_button_create()}
            </Button>
          )
        }
      >
        {made ? (
          <div className="grid gap-3">
            <p className="text-body">{m.account_dialog_copy_key_text()}</p>
            <Copyable value={made.secret} />
          </div>
        ) : (
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy && name.trim()) void create();
            }}
          >
            <Row label={m.common_term_name()}>
              <Input autoFocus value={name} onChange={(e) => setName(e.currentTarget.value)} />
            </Row>
            <Problem error={error} />
          </form>
        )}
      </Modal>

      {restricting ? (
        <KeyRestrictionsDialog
          apiKey={restricting}
          path="/auth/keys"
          credit={data?.countryAttribution ?? false}
          onClose={() => setRestricting(null)}
          onSaved={reload}
        />
      ) : null}

      <Confirm
        open={revoking !== null}
        onClose={() => setRevoking(null)}
        onConfirm={() => void revoke()}
        title={m.account_dialog_revoke_title({ name: revoking?.name ?? '' })}
        body={m.account_dialog_revoke_text()}
        verb={m.common_button_revoke()}
        danger
      />
    </>
  );
}
