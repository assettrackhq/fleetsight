// API keys for scripts and the MCP endpoint an assistant talks to, on one page. A row opens the key
// beside the list; a new one is made there too. A key's secret exists for one screenful; after that
// the console only holds its hash.

import { useState } from 'react';
import { can, keyCeiling } from '@/access';
import { type ApiKey, api, type Keys as KeyList, type KeyMade, useLoad, useSend } from '@/api';
import { stateColumn } from '@/components/domain/columns';
import { FindBar } from '@/components/domain/FindBar';
import { MetaBadge } from '@/components/domain/MetaBadge';
import { KeyRound, Plus } from '@/components/icons';
import { SplitView } from '@/components/layout/SplitView';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Copyable } from '@/components/ui/copyable';
import { EmptyState } from '@/components/ui/feedback';
import { Confirm, Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { type Column, DataTable } from '@/components/ui/table';
import { permissionName, ROLE_META } from '@/domain/meta';
import { ago, at } from '@/format';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { useMe } from '../Shell';
import { McpCard } from './mcp';
import { type KeyDraft, KeyPanel, NewKeyPanel } from './panel';

const expired = (at: string | null) => at !== null && Date.parse(at) <= Date.now();

const stateOf = (key: ApiKey) =>
  key.revokedAt
    ? m.common_badge_revoked()
    : expired(key.expiresAt)
      ? m.common_badge_expired()
      : m.common_badge_active();

/// The role's whole ceiling to start with, narrowed by hand: the common case is a key that may do
/// what its role may, and the narrow case is the one worth clicking for.
const BLANK: KeyDraft = { name: '', role: 'viewer', actions: keyCeiling('viewer'), days: '90' };

export function KeysSettings() {
  const me = useMe();
  const { data, error: loadError, reload } = useLoad<KeyList>('/keys');
  const { send, busy, error } = useSend();
  const { params, set } = useUrlFilters();
  const [draft, setDraft] = useState<KeyDraft | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [made, setMade] = useState<KeyMade | null>(null);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const mayWrite = can(me, 'keys.write');
  const q = params.get('q')?.toLowerCase();
  const shown = data?.keys.filter((k) => !q || `${k.name} ${k.prefix}`.toLowerCase().includes(q));
  const picked = data?.keys.find((k) => k.id === open) ?? null;

  const startKey = () => {
    setOpen(null);
    setDraft(BLANK);
  };

  async function make() {
    if (!draft) return;
    const { name, role, actions, days } = draft;
    const key = await send(() =>
      api.post<KeyMade>('/keys', { name, role, actions, expiresInDays: Number(days) }),
    );
    // A refusal keeps the form, with what was typed in it.
    if (!key) return;
    setMade(key);
    setOpen(key.id);
    setDraft(null);
    reload();
  }

  async function revoke() {
    const key = revoking;
    if (!key) return;
    // Closed first: a refusal shows on the page, which the dialog would cover.
    setRevoking(null);
    await send(
      () => api.del(`/keys/${key.id}`),
      m.settings_receipt_key_revoked({ name: key.name }),
    );
    reload();
  }

  const columns: Column<ApiKey>[] = [
    {
      key: 'name',
      header: m.common_term_name(),
      cell: (key) => (
        <span className="flex items-baseline gap-2">
          <span className="font-medium">{key.name}</span>
          <span className="font-mono text-muted-foreground">{key.prefix}…</span>
        </span>
      ),
    },
    {
      key: 'role',
      header: m.settings_term_role(),
      cell: (key) => <MetaBadge map={ROLE_META} value={key.role} />,
    },
    {
      // What it is allowed, spelled out: a key's name says what somebody meant it for, and only
      // this says what it can actually reach.
      key: 'actions',
      header: m.settings_term_permissions(),
      hide: 'md',
      className: 'max-w-72 truncate text-muted-foreground',
      cell: (key) =>
        key.actions.length > 0 ? key.actions.map(permissionName).join(', ') : m.common_badge_none(),
    },
    {
      key: 'used',
      header: m.settings_term_last_used(),
      hide: 'sm',
      cell: (key) => (
        <span
          className="text-muted-foreground"
          title={key.lastUsedAt ? at(key.lastUsedAt) : undefined}
        >
          {ago(key.lastUsedAt)}
        </span>
      ),
    },
    {
      key: 'expires',
      header: m.common_term_expires(),
      hide: 'sm',
      cell: (key) => (
        <span
          className="text-muted-foreground"
          title={key.expiresAt ? at(key.expiresAt) : undefined}
        >
          {ago(key.expiresAt)}
        </span>
      ),
    },
    stateColumn((key) =>
      key.revokedAt ? (
        <span title={at(key.revokedAt)}>
          <Badge tone="danger">{m.common_badge_revoked()}</Badge>
        </span>
      ) : expired(key.expiresAt) ? (
        <span title={at(key.expiresAt)}>
          <Badge tone="danger">{m.common_badge_expired()}</Badge>
        </span>
      ) : (
        <Badge tone="success">{m.common_badge_active()}</Badge>
      ),
    ),
  ];

  return (
    <>
      <Problem error={error ?? loadError} />
      <SplitView
        editor
        aside={
          draft ? (
            <NewKeyPanel
              draft={draft}
              onDraft={setDraft}
              busy={busy}
              onMake={() => void make()}
              onClose={() => setDraft(null)}
            />
          ) : picked ? (
            <KeyPanel
              key={picked.id}
              apiKey={picked}
              state={stateOf(picked)}
              mayWrite={mayWrite}
              onClose={() => setOpen(null)}
              onRevoke={() => setRevoking(picked)}
            />
          ) : null
        }
      >
        <div className="grid gap-3">
          <FindBar
            placeholder={m.settings_field_search_keys()}
            chips={q ? [{ key: 'q', label: q, onRemove: () => set('q', null) }] : []}
            picks={[]}
            onText={(text) => set('q', text)}
            {...(mayWrite
              ? { create: { label: m.settings_button_new_key(), onSelect: startKey } }
              : {})}
          />
          <Card className="overflow-hidden p-0">
            <DataTable
              dense
              rows={shown}
              loading={!data && !loadError}
              columns={columns}
              active={open}
              onRowClick={(key) => {
                setDraft(null);
                setOpen(key.id);
              }}
              empty={
                <EmptyState
                  icon={<KeyRound className="size-5" />}
                  title={q ? m.common_empty_nothing_matches() : m.settings_empty_no_keys()}
                  action={
                    mayWrite && !q ? (
                      <Button variant="primary" onClick={startKey}>
                        <Plus className="size-4" /> {m.settings_button_new_key()}
                      </Button>
                    ) : undefined
                  }
                />
              }
            />
          </Card>
          <McpCard />
        </div>
      </SplitView>

      <Modal
        open={made !== null}
        onClose={() => setMade(null)}
        title={m.settings_dialog_copy_key_title()}
        footer={
          <Button variant="accent" size="sm" onClick={() => setMade(null)}>
            {m.settings_dialog_copy_key_confirm()}
          </Button>
        }
      >
        {made ? <Copyable value={made.secret} /> : null}
      </Modal>

      <Confirm
        open={revoking !== null}
        onClose={() => setRevoking(null)}
        onConfirm={() => void revoke()}
        title={
          revoking
            ? m.settings_dialog_revoke_name({ name: revoking.name })
            : m.settings_dialog_revoke_key()
        }
        verb={m.settings_dialog_revoke_confirm()}
        danger
      />
    </>
  );
}
