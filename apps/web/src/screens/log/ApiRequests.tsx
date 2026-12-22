// Log → API requests: what each API key asked for, from where and what came of it, newest first.

import { API_RESULTS } from '@routly/contract';
import { useMemo } from 'react';
import { type ApiRequestPage, type Keys as KeyList, useLoad } from '@/api';
import { FindBar } from '@/components/domain/FindBar';
import { ScrollText } from '@/components/icons';
import { Card, CardHead } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { Pager } from '@/components/ui/pager';
import { DataTable } from '@/components/ui/table';
import { lastDays } from '@/domain/time';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { apiRequestColumns, resultLabel } from './apiRequestColumns';

/** Days back from today, today included, as the audit page counts them. */
const PERIODS = [1, 2, 7, 30] as const;
const periodLabel = (days: number) =>
  days === 1 ? m.common_badge_today() : m.settings_select_audit_last_days({ days });

export function ApiRequests() {
  const { params, set, page, setPage } = useUrlFilters();
  const filters = useMemo(() => {
    const q = new URLSearchParams();
    for (const name of ['key', 'result']) {
      const value = params.get(name);
      if (value) q.set(name, value);
    }
    const days = Number(params.get('period'));
    if (days > 0) q.set('from', lastDays(days).from);
    return q;
  }, [params]);

  const { data, error } = useLoad<ApiRequestPage>(`/api-requests?${filters}&page=${page}`);
  const { data: keys } = useLoad<KeyList>('/keys');
  const columns = useMemo(() => apiRequestColumns((keyId) => set('key', keyId)), [set]);

  const total = data?.total ?? 0;
  const last = Math.max(1, Math.ceil(total / (data?.pageSize ?? 1)));
  const chip = (name: string, text: (value: string) => string) => {
    const value = params.get(name);
    return value ? [{ key: name, label: text(value), onRemove: () => set(name, null) }] : [];
  };

  return (
    <>
      <Problem error={error} />
      <FindBar
        placeholder={m.settings_field_api_requests_filter()}
        chips={[
          ...chip('key', (id) => keys?.keys.find((k) => k.id === id)?.name ?? id),
          ...chip('result', resultLabel),
          ...chip('period', (v) => periodLabel(Number(v))),
        ]}
        picks={[
          ...(keys?.keys ?? []).map((k) => ({
            group: m.settings_term_api_key(),
            label: k.name,
            also: `${k.ownerName ?? ''} ${k.prefix}`,
            pick: () => set('key', k.id),
          })),
          ...API_RESULTS.map((result) => ({
            group: m.settings_term_api_result(),
            label: resultLabel(result),
            pick: () => set('result', result),
          })),
          ...PERIODS.map((days) => ({
            group: m.settings_term_period(),
            label: periodLabel(days),
            pick: () => set('period', String(days)),
          })),
        ]}
      />
      <Card className="overflow-hidden p-0">
        <CardHead
          title={m.shell_nav_api_requests()}
          hint={total > 0 ? m.settings_text_entries({ count: total }) : undefined}
        />
        <DataTable
          rows={data?.entries}
          columns={columns}
          loading={!data && !error}
          empty={
            <EmptyState
              icon={<ScrollText className="size-5" />}
              title={m.common_empty_nothing_matches()}
            />
          }
        />
        {data ? (
          <p className="border-t border-border px-4 py-3 text-caption text-muted-foreground">
            {m.settings_tip_api_capped({ count: data.refusedPerMinute })}
            {data.countryAttribution ? (
              <a
                href="https://db-ip.com"
                target="_blank"
                rel="noreferrer"
                className="mt-1 block w-fit text-accent hover:underline"
              >
                {m.settings_text_api_country_credit()}
              </a>
            ) : null}
          </p>
        ) : null}
        <Pager
          page={page}
          pages={last}
          onPage={setPage}
          className="border-t border-border px-4 py-3"
        />
      </Card>
    </>
  );
}
