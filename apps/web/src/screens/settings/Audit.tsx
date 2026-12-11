// Who did what, and when: the write trail an owner needs when a clip leaves the building.
// Read-only by construction — nothing on this page can change what it shows.

import { useMemo, useState } from 'react';
import {
  type AuditPage,
  type Keys as KeyList,
  type People,
  type Units,
  useLoad,
  useSend,
} from '@/api';
import { FindBar } from '@/components/domain/FindBar';
import { Download, ScrollText } from '@/components/icons';
import { Card, CardHead } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { GearMenu } from '@/components/ui/menu';
import { Problem } from '@/components/ui/notice';
import { Pager } from '@/components/ui/pager';
import { DataTable, type Order } from '@/components/ui/table';
import { Segmented } from '@/components/ui/tabs';
import { lastDays } from '@/domain/time';
import { useUnitGroups } from '@/domain/unitGroups';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { auditColumns } from './auditColumns';
import { exportAudit } from './auditExport';
import { type AuditRow, foldRuns } from './auditRuns';
import { actionLabel, actionTone, IMPORTANT_ACTIONS, KNOWN_ACTIONS, type Names } from './auditText';

/** Days back from today, today included; the address keeps the count so a link stays relative. */
const PERIODS = [1, 7, 30] as const;
const periodLabel = (days: number) =>
  days === 1 ? m.common_badge_today() : m.settings_select_audit_last_days({ days });

const WHO = ['person', 'agent'] as const;

/** The column a header sorts, as the server names it. */
const SORTS: Record<string, string> = { time: 'at', actor: 'actor', action: 'action' };

export function AuditSettings() {
  const { params, set, setMany, page, setPage } = useUrlFilters();
  const important = params.get('only') === 'important';
  const who = WHO.find((k) => k === params.get('kind')) ?? 'all';
  const sort = params.get('sort');
  const order: Order = sort
    ? {
        key: Object.keys(SORTS).find((k) => SORTS[k] === sort) ?? 'time',
        dir: params.get('dir') === 'asc' ? 'asc' : 'desc',
      }
    : null;

  /** The filters alone, without the page: what the export walks. */
  const filters = useMemo(() => {
    const q = new URLSearchParams();
    for (const key of ['q', 'actor', 'kind', 'target', 'sort', 'dir']) {
      const value = params.get(key);
      if (value) q.set(key, value);
    }
    const action = important ? IMPORTANT_ACTIONS.join(',') : params.get('action');
    if (action) q.set('action', action);
    const days = Number(params.get('period'));
    if (days > 0) q.set('from', lastDays(days).from);
    return q;
  }, [params, important]);

  const { data, error, loading } = useLoad<AuditPage>(`/audit?${filters}&page=${page}`);
  const { data: people } = useLoad<People>('/users');
  const { data: keys } = useLoad<KeyList>('/keys');
  const { data: units } = useLoad<Units>('/vehicles');
  const { groups } = useUnitGroups();
  const names = useMemo<Names>(
    () => ({
      units: new Map(
        (units?.vehicles ?? []).flatMap((u) => [
          [u.id, u.name],
          [u.ident, u.name],
        ]),
      ),
      groups: new Map((groups ?? []).map((g) => [g.id, g.name])),
      people: new Map((people?.users ?? []).map((u) => [u.id, u.name])),
    }),
    [units, groups, people],
  );
  const unitIds = useMemo(
    () =>
      new Map(
        (units?.vehicles ?? []).flatMap((u) => [
          [u.id, u.id],
          [u.ident, u.id],
        ]),
      ),
    [units],
  );
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) =>
    setOpen((was) => {
      const next = new Set(was);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  // A run is a stretch of time, so it folds only while the rows are in the order they happened.
  const rows = useMemo<AuditRow[] | undefined>(
    () => (data && !sort ? foldRuns(data.entries, open) : data?.entries),
    [data, sort, open],
  );
  const exported = useSend();

  const chip = (key: string, text: (v: string) => string) => {
    const value = params.get(key);
    return value ? [{ key, label: text(value), onRemove: () => set(key, null) }] : [];
  };

  const columns = useMemo(
    () =>
      auditColumns({
        names,
        unitIds,
        open,
        onActor: (row) =>
          setMany({ actor: row.actor, kind: row.actorKind === 'public' ? null : row.actorKind }),
      }),
    [names, unitIds, open, setMany],
  );

  const total = data?.total ?? 0;
  const last = Math.max(1, Math.ceil(total / (data?.pageSize ?? 1)));
  const actors = [
    ...(people?.users ?? []).map((u) => ({ name: u.name, also: u.email })),
    ...(keys?.keys ?? []).map((k) => ({ name: k.name, also: m.settings_badge_key() })),
  ];

  return (
    <>
      <Problem error={error ?? exported.error} />
      <FindBar
        placeholder={m.settings_field_search_audit()}
        onText={(q) => set('q', q)}
        chips={[
          ...chip('period', (v) => periodLabel(Number(v))),
          ...chip('action', actionLabel),
          ...chip('actor', (v) => v),
          ...chip('target', (v) => m.settings_text_audit_about({ ids: v })),
          ...chip('q', (v) => v),
        ]}
        picks={[
          ...PERIODS.map((days) => ({
            group: m.settings_term_period(),
            label: periodLabel(days),
            pick: () => set('period', String(days)),
          })),
          ...KNOWN_ACTIONS.map((a) => ({
            group: m.settings_term_action(),
            label: a.label,
            pick: () => setMany({ action: a.value, only: null }),
          })),
          ...actors.map((a) => ({
            group: m.common_term_user(),
            label: a.name,
            also: a.also,
            pick: () => set('actor', a.name),
          })),
        ]}
      />
      <Card className="overflow-hidden p-0">
        <CardHead
          title={m.common_term_audit()}
          hint={total > 0 ? m.settings_text_entries({ count: total }) : undefined}
          action={
            <div className="flex flex-wrap gap-2">
              <Segmented
                value={who}
                onChange={(next) => set('kind', next === 'all' ? null : next)}
                options={[
                  { value: 'all', label: m.common_select_all() },
                  { value: 'person', label: m.settings_select_audit_people() },
                  { value: 'agent', label: m.settings_select_audit_agents() },
                ]}
              />
              <Segmented
                value={important ? 'important' : 'all'}
                onChange={(next) =>
                  setMany({ only: next === 'important' ? 'important' : null, action: null })
                }
                options={[
                  { value: 'all', label: m.common_select_all() },
                  { value: 'important', label: m.settings_select_audit_important() },
                ]}
              />
              <GearMenu
                items={[
                  {
                    label: exported.busy ? m.common_badge_working() : m.common_menu_export_csv(),
                    icon: <Download />,
                    disabled: exported.busy || total === 0,
                    onSelect: () => void exported.send(() => exportAudit(filters, names)),
                  },
                ]}
              />
            </div>
          }
        />
        <DataTable
          dense
          rows={rows}
          columns={columns}
          loading={loading || !data}
          order={order}
          onOrder={(next) =>
            setMany({
              sort: next ? (SORTS[next.key] ?? null) : null,
              dir: next?.dir === 'asc' ? 'asc' : null,
            })
          }
          onRowClick={(row) => (row.run ? toggle(row.id) : undefined)}
          rowClassName={(row) =>
            row.inRun
              ? 'bg-muted/40'
              : !row.run && actionTone(row.action) === 'danger' && 'bg-danger/5'
          }
          empty={
            <EmptyState
              icon={<ScrollText className="size-5" />}
              title={m.common_empty_nothing_matches()}
            />
          }
        />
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
