// The person's passkeys: listed, added through the browser's own dialog, removed.

import { PASSKEY_NAME_MOST } from '@routly/contract';
import { useId, useState } from 'react';
import {
  api,
  type Me,
  type Passkey,
  type PasskeyCreation,
  type Passkeys,
  say,
  useLoad,
  useSend,
} from '@/api';
import { useBrand } from '@/app/brand';
import { Fingerprint, Pencil, Plus } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/feedback';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { ActionRow, InputRow, RowSection } from '@/components/ui/setting-rows';
import { type Column, DataTable } from '@/components/ui/table';
import { ago, at } from '@/format';
import { makePasskey, passkeysWork } from '@/lib/passkeys';
import { m } from '@/paraglide/messages.js';
import type { AccountProps } from '.';
import { ProofRows } from './proofRows';

/** What Continue sends, or null while the form cannot be submitted. */
export function passkeyAsk(
  me: Pick<Me, 'twoFactor'>,
  typed: { name: string; password: string; code: string },
) {
  const name = typed.name.trim();
  const code = typed.code.trim();
  if (!name || !typed.password || (me.twoFactor && !/^\d{6}$/.test(code))) return null;
  return { name, proof: { password: typed.password, ...(me.twoFactor ? { code } : {}) } };
}

export function AddPasskeyDialog({ me, onClose }: { me: Me; onClose: (added: boolean) => void }) {
  const { send, busy, error } = useSend();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const ask = passkeyAsk(me, { name, password, code });
  const formId = useId();

  async function add() {
    if (!ask) return;
    const added = await send(async () => {
      const options = await api.post<PasskeyCreation>('/auth/passkeys/start', ask.proof);
      const answer = await makePasskey(options);
      return answer && api.post<Passkey>('/auth/passkeys', { name: ask.name, answer });
    });
    // The server takes a code once, so another try needs the next one.
    if (!added) return setCode('');
    say(m.account_receipt_passkey_added({ name: added.name }));
    onClose(true);
  }

  return (
    <Modal
      open
      onClose={() => onClose(false)}
      title={m.account_button_add_passkey()}
      footer={
        // The button sits in the footer, outside the form: form= keeps Enter in a field submitting.
        <Button type="submit" form={formId} variant="accent" size="sm" disabled={busy || !ask}>
          {busy ? m.common_badge_working() : m.account_button_continue()}
        </Button>
      }
    >
      <form
        id={formId}
        className="grid grid-cols-[minmax(0,1fr)] gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void add();
        }}
      >
        <InputRow
          icon={Pencil}
          label={m.common_term_name()}
          maxLength={PASSKEY_NAME_MOST}
          placeholder={m.account_text_passkey_name_example()}
          data-autofocus
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
        />
        <ProofRows
          me={me}
          password={password}
          setPassword={setPassword}
          code={code}
          setCode={setCode}
        />
        <Problem error={error} />
      </form>
    </Modal>
  );
}

/** What Remove sends: a password or a code, either one alone. Null while neither is typed. */
export function removalProof(me: Pick<Me, 'twoFactor'>, typed: { password: string; code: string }) {
  const code = typed.code.trim();
  if (me.twoFactor && /^\d{6}$/.test(code))
    return typed.password ? { password: typed.password, code } : { code };
  return typed.password ? { password: typed.password } : null;
}

export function RemovePasskeyDialog({
  me,
  passkey,
  onClose,
}: {
  me: Pick<Me, 'twoFactor'>;
  passkey: Passkey;
  onClose: (removed: boolean) => void;
}) {
  const { send, busy, error } = useSend();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const proof = removalProof(me, { password, code });
  const formId = useId();

  async function remove() {
    if (!proof) return;
    const removed = await send(
      () => api.post(`/auth/passkeys/${passkey.id}/remove`, proof),
      m.account_receipt_passkey_removed({ name: passkey.name }),
    );
    // The server takes a code once, so another try needs the next one.
    if (!removed) return setCode('');
    onClose(true);
  }

  return (
    <Modal
      open
      onClose={() => onClose(false)}
      title={m.account_dialog_remove_passkey_title({ name: passkey.name })}
      footer={
        <>
          <Button variant="ghost" onClick={() => onClose(false)}>
            {m.common_button_cancel()}
          </Button>
          <Button type="submit" form={formId} variant="danger" disabled={busy || !proof}>
            {busy ? m.common_badge_working() : m.common_button_remove()}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="grid grid-cols-[minmax(0,1fr)] gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void remove();
        }}
      >
        <p className="text-body text-muted-foreground">
          {m.account_dialog_remove_passkey_text()}
          {me.twoFactor ? ` ${m.account_dialog_remove_passkey_proof()}` : null}
        </p>
        <ProofRows
          focus
          me={me}
          password={password}
          setPassword={setPassword}
          code={code}
          setCode={setCode}
        />
        <Problem error={error} />
      </form>
    </Modal>
  );
}

export function PasskeyRows({
  passkeys,
  loading,
  onRemove,
}: {
  passkeys: Passkey[];
  loading?: boolean;
  onRemove: (one: Passkey) => void;
}) {
  const columns: Column<Passkey>[] = [
    {
      key: 'name',
      header: m.common_term_name(),
      cell: (one) => <span className="font-medium wrap-anywhere">{one.name}</span>,
    },
    {
      key: 'created',
      header: m.account_table_created(),
      hide: 'sm',
      cell: (one) => (
        <span className="text-muted-foreground" title={at(one.createdAt)}>
          {ago(one.createdAt)}
        </span>
      ),
    },
    {
      key: 'used',
      header: m.account_table_last_used(),
      cell: (one) => (
        <span
          className="text-muted-foreground"
          title={one.lastUsedAt ? at(one.lastUsedAt) : undefined}
        >
          {one.lastUsedAt ? ago(one.lastUsedAt) : m.account_text_never()}
        </span>
      ),
    },
    {
      key: 'remove',
      header: '',
      className: 'text-right',
      cell: (one) => (
        <Button variant="ghost" size="sm" onClick={() => onRemove(one)}>
          {m.common_button_remove()}
        </Button>
      ),
    },
  ];
  return (
    <DataTable
      rows={passkeys}
      loading={loading}
      rowsPerSkeleton={1}
      columns={columns}
      empty={
        <EmptyState
          icon={<Fingerprint className="size-5" />}
          title={m.account_empty_no_passkeys()}
        />
      }
    />
  );
}

/** Nothing at all for a person who holds none and could not add one here. */
export function PasskeysSection({ me }: AccountProps) {
  const canAdd = passkeysWork(useBrand()?.passkeyOrigin);
  const { data, error, loading, reload } = useLoad<Passkeys>('/auth/passkeys');
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Passkey | null>(null);
  const passkeys = data?.passkeys ?? [];
  if (!canAdd && passkeys.length === 0) return null;

  return (
    <RowSection title={m.account_panel_passkeys()}>
      <Problem error={error} />
      {data || !error ? (
        <PasskeyRows passkeys={passkeys} loading={loading} onRemove={setRemoving} />
      ) : null}
      {canAdd ? (
        <ActionRow
          icon={Plus}
          label={m.account_button_add_passkey()}
          onClick={() => setAdding(true)}
        />
      ) : null}
      {passkeys.length > 0 ? (
        <p className="pt-1 text-label text-muted-foreground">
          {m.account_text_passkeys_on_device()}
        </p>
      ) : null}
      {adding ? (
        <AddPasskeyDialog
          me={me}
          onClose={(added) => {
            setAdding(false);
            if (added) reload();
          }}
        />
      ) : null}
      {removing ? (
        <RemovePasskeyDialog
          me={me}
          passkey={removing}
          onClose={(removed) => {
            setRemoving(null);
            if (removed) reload();
          }}
        />
      ) : null}
    </RowSection>
  );
}
