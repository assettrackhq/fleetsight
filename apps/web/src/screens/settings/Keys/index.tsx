// Every user's API keys, for review, restriction and revocation. Keys are made under each person's Account, so
// nothing here mints one. A row opens the key beside the list.

import { useState } from 'react';
import { can } from '@/access';
import { type ApiKey, api, type Keys as KeyList, useLoad, useSend } from '@/api';
import { FindBar } from '@/components/domain/FindBar';
import { KeyRestrictionsDialog } from '@/components/domain/KeyRestrictions';
import { KeyRound } from '@/components/icons';
import { SplitView } from '@/components/layout/SplitView';
import { EmptyState } from '@/components/ui/feedback';
import { Confirm } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { SectionHead } from '../SectionHead';
import { useMe } from '../Shell';
import { KeyPanel } from './panel';
import { KeyTable, stateOf } from './table';

export function KeysSettings() {
  const me = useMe();
  const { data, error: loadError, reload } = useLoad<KeyList>('/keys');
  const { send, error } = useSend();
  const { params, set } = useUrlFilters();
  const [open, setOpen] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const [restricting, setRestricting] = useState<ApiKey | null>(null);
  const mayWrite = can(me, 'keys.write');
  const q = params.get('q')?.toLowerCase();
  const shown = data?.keys.filter(
    (k) => !q || `${k.name} ${k.prefix} ${k.ownerName ?? ''}`.toLowerCase().includes(q),
  );
  const picked = data?.keys.find((k) => k.id === open) ?? null;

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

  return (
    <>
      <SectionHead />
      <Problem error={error ?? loadError} />
      <SplitView
        editor
        aside={
          picked ? (
            <KeyPanel
              key={picked.id}
              apiKey={picked}
              state={stateOf(picked)}
              mayWrite={mayWrite}
              onClose={() => setOpen(null)}
              onRestrict={() => setRestricting(picked)}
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
          />
          <KeyTable
            keys={shown}
            loading={!data && !loadError}
            open={open}
            onOpen={(key) => setOpen(key.id)}
            empty={
              <EmptyState
                icon={<KeyRound className="size-5" />}
                title={q ? m.common_empty_nothing_matches() : m.settings_empty_no_keys()}
              />
            }
          />
        </div>
      </SplitView>

      {restricting ? (
        <KeyRestrictionsDialog
          apiKey={restricting}
          path="/keys"
          credit={data?.countryAttribution ?? false}
          onClose={() => setRestricting(null)}
          onSaved={reload}
        />
      ) : null}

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
    </>
  );
}
