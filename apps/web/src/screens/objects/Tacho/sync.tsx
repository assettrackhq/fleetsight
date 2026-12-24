// The link to Teltonika TachoSync, for an owner: a key, the company it reaches, and the hourly
// import's last result. The key is typed once and never read back.

import { useEffect, useState } from 'react';
import {
  api,
  type TachoSyncCompanies,
  type TachoSyncLinkBody,
  type TachoSyncState,
  useLoad,
  useSend,
} from '@/api';
import { pollWhileVisible } from '@/api/poll';
import { Button } from '@/components/ui/button';
import { Input, Row, Select } from '@/components/ui/field';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { at } from '@/format';
import { m } from '@/paraglide/messages.js';

/** How often the dialog asks whether the import under way has ended. */
const RUNNING_MS = 2_000;

export function SyncDialog({
  onClose,
  onImported,
}: {
  onClose: () => void;
  onImported: () => void;
}) {
  const { data: loaded, error: failed } = useLoad<TachoSyncState>('/tacho/sync');
  const [state, setState] = useState<TachoSyncState | null>(null);
  const shown = state ?? loaded;
  const { send, busy, error } = useSend();
  const [apiKey, setApiKey] = useState('');
  const [companies, setCompanies] = useState<TachoSyncCompanies['companies'] | null>(null);
  const [companyId, setCompanyId] = useState('');

  const find = async () => {
    const found = await send(() =>
      api.post<TachoSyncCompanies>('/tacho/sync/companies', { apiKey }),
    );
    if (!found) return;
    setCompanies(found.companies);
    setCompanyId(found.companies.length === 1 ? (found.companies[0]?.id ?? '') : '');
  };
  const link = async () => {
    const linked = await send(
      () =>
        api.put<TachoSyncState>('/tacho/sync', { apiKey, companyId } satisfies TachoSyncLinkBody),
      m.tacho_receipt_tachosync_linked(),
    );
    if (!linked) return;
    setState(linked);
    setApiKey('');
    setCompanies(null);
  };
  const unlink = async () => {
    const done = await send(() => api.del('/tacho/sync'), m.tacho_receipt_tachosync_unlinked());
    if (done && shown) setState({ ...shown, configured: false, company: null, imported: 0 });
  };
  const run = async () => {
    const ran = await send(
      () => api.post<TachoSyncState>('/tacho/sync/run'),
      m.tacho_receipt_tachosync_started(),
    );
    if (ran) setState(ran);
  };

  const running = shown?.running ?? false;
  // biome-ignore lint/correctness/useExhaustiveDependencies: one watch per import, not per render
  useEffect(() => {
    if (!running) return;
    let watching = true;
    const stop = pollWhileVisible(RUNNING_MS, () => {
      /// A failed read says nothing about the import: the next turn asks again.
      api.get<TachoSyncState>('/tacho/sync').then(
        (now) => {
          if (!watching || now.running) return;
          setState(now);
          onImported();
        },
        () => {},
      );
    });
    return () => {
      watching = false;
      stop();
    };
  }, [running]);

  const linked = shown?.configured ? shown : null;
  return (
    <Modal
      open
      onClose={onClose}
      title={m.tacho_dialog_tachosync_title()}
      hint={m.tacho_tip_tachosync()}
      footer={
        linked ? (
          <>
            <Button variant="ghost" disabled={busy} onClick={() => void unlink()}>
              {m.tacho_button_unlink()}
            </Button>
            <Button variant="accent" disabled={busy || running} onClick={() => void run()}>
              {m.tacho_button_import_now()}
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              {m.common_button_cancel()}
            </Button>
            {companies ? (
              <Button variant="accent" disabled={busy || !companyId} onClick={() => void link()}>
                {m.tacho_button_link()}
              </Button>
            ) : (
              <Button
                variant="accent"
                disabled={busy || !apiKey.trim() || !shown?.canStore}
                onClick={() => void find()}
              >
                {m.tacho_button_find_companies()}
              </Button>
            )}
          </>
        )
      }
    >
      <div className="grid gap-3">
        <Problem error={failed ?? error} />
        {linked ? (
          <div className="grid gap-1 text-body">
            <p className="font-medium">
              {m.tacho_text_tachosync_linked({ company: linked.company?.name ?? '' })}
            </p>
            <p className="text-muted-foreground">
              {running
                ? m.tacho_text_tachosync_running()
                : linked.lastRunAt
                  ? m.tacho_text_tachosync_last_run({ at: at(linked.lastRunAt) })
                  : m.tacho_text_tachosync_never()}
              {' · '}
              {m.tacho_text_tachosync_imported({ count: linked.imported })}
            </p>
            <Problem error={running ? null : linked.lastError} />
          </div>
        ) : shown && !shown.canStore ? (
          <Problem error={m.tacho_error_tachosync_no_secret()} />
        ) : (
          <>
            <Row label={m.tacho_field_api_key()}>
              <Input
                type="password"
                autoComplete="off"
                disabled={busy}
                value={apiKey}
                onChange={(e) => {
                  setApiKey(e.target.value);
                  setCompanies(null);
                }}
              />
            </Row>
            {companies ? (
              <Row label={m.tacho_field_company()}>
                <Select value={companyId} onChange={(e) => setCompanyId(e.currentTarget.value)}>
                  <option value="">{m.tacho_select_pick_company()}</option>
                  {companies.map((company) => (
                    <option key={company.id} value={company.id}>
                      {company.name}
                    </option>
                  ))}
                </Select>
              </Row>
            ) : null}
          </>
        )}
      </div>
    </Modal>
  );
}
