// The link to Teltonika TachoSync, for an owner: a key, the company it reaches, and the hourly
// import's last result. The key is typed once and never read back.

import { useEffect, useState } from 'react';
import {
  api,
  say,
  type TachoSyncCompanies,
  type TachoSyncLinkBody,
  type TachoSyncState,
  useLoad,
  useSend,
} from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { Button } from '@/components/ui/button';
import { Input, Row, Select } from '@/components/ui/field';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { at } from '@/format';
import { m } from '@/paraglide/messages.js';

export function SyncDialog({
  onClose,
  onImported,
}: {
  onClose: () => void;
  onImported: () => void;
}) {
  const [watching, setWatching] = useState<TachoSyncState | null>(null);
  const { data: loaded, error: failed } = useLoad<TachoSyncState>(
    '/tacho/sync',
    watching ? POLL_MS.live : undefined,
  );
  const [state, setState] = useState<TachoSyncState | null>(null);
  const shown = state ?? loaded;
  const { send, busy, error } = useSend();
  const [apiKey, setApiKey] = useState('');
  const [companies, setCompanies] = useState<TachoSyncCompanies['companies'] | null>(null);
  const [companyId, setCompanyId] = useState('');

  useEffect(() => {
    if (loaded) setState(loaded);
  }, [loaded]);

  // A pass writes its time, count and error when it ends, not while it runs; files imported so
  // far may already raise the count. Only a new lastRunAt completes what Sync now started; an
  // unlink, a relink or a reset to never-run invalidates it without claiming a result.
  useEffect(() => {
    if (!watching || !loaded) return;
    if (!loaded.configured || loaded.company?.id !== watching.company?.id) {
      setWatching(null);
      return;
    }
    if (loaded.lastRunAt === watching.lastRunAt) return;
    setWatching(null);
    if (loaded.lastRunAt === null) return;
    say(m.tacho_receipt_tachosync_ran());
    onImported();
  }, [loaded, watching, onImported]);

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
    setWatching(null);
    setState(linked);
    setApiKey('');
    setCompanies(null);
  };
  const unlink = async () => {
    const done = await send(() => api.del('/tacho/sync'), m.tacho_receipt_tachosync_unlinked());
    if (done && shown) {
      setWatching(null);
      setState({ ...shown, configured: false, company: null, imported: 0 });
    }
  };
  const run = async () => {
    const ran = await send(
      () => api.post<TachoSyncState>('/tacho/sync/run'),
      m.tacho_receipt_tachosync_started(),
    );
    if (!ran) return;
    setState(ran);
    setWatching(ran);
  };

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
            <Button
              variant="accent"
              disabled={busy || watching !== null}
              onClick={() => void run()}
            >
              {watching ? m.common_badge_working() : m.tacho_button_import_now()}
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
              {linked.lastRunAt
                ? m.tacho_text_tachosync_last_run({ at: at(linked.lastRunAt) })
                : m.tacho_text_tachosync_never()}
              {' · '}
              {m.tacho_text_tachosync_imported({ count: linked.imported })}
            </p>
            <Problem error={linked.lastError} />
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
