// The install's report templates as a column of names beside the open one. /reports itself opens
// the report looked at last, or the first; a template keeps no period and no units.

import { useEffect } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { can } from '@/access';
import { type FieldCatalog, type Me, type SavedReport, useLoad } from '@/api';
import { FindBar } from '@/components/domain/FindBar';
import { Report } from '@/components/icons';
import { Page } from '@/components/layout/Page';
import { useGo } from '@/components/nav';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, Skeletons } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { type Column, DataTable } from '@/components/ui/table';
import { useReportTemplates } from '@/domain/reports';
import { cn } from '@/lib/cn';
import { readLocal } from '@/lib/persist';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { sourceLabel } from './reports/spec';

export const LAST_KEY = 'fs.report';

export function Reports({ me }: { me: Me }) {
  const navigate = useGo();
  const { search } = useLocation();
  const { templates, error } = useReportTemplates();
  const maySave = can(me, 'report.save');
  /// An old link names a template the way the page used to pick one.
  const type = new URLSearchParams(search).get('type');
  useEffect(() => {
    if (type || !templates || (!templates.length && !maySave)) return;
    const last = readLocal(LAST_KEY, '');
    const one = templates.find((t) => t.id === last) ?? templates[0];
    navigate(`/reports/${one?.id ?? 'new'}${search}`, { replace: true });
  }, [templates, maySave, navigate, type, search]);
  if (type) return <Navigate to={`/reports/${type}${search}`} replace />;
  if (!templates && error)
    return (
      <Page icon={Report} title={m.common_term_reports()}>
        <Problem error={error} />
      </Page>
    );
  if (templates && !templates.length && !maySave)
    return (
      <Page icon={Report} title={m.common_term_reports()}>
        <Problem error={error} />
        <EmptyState
          framed
          icon={<Report />}
          title={m.reports_empty_none_yet()}
          text={m.reports_text_none_yet_ask()}
        />
      </Page>
    );
  return (
    <Page icon={Report} title={m.common_term_reports()}>
      <Problem error={error} />
      <Skeletons n={3} className="h-40" />
    </Page>
  );
}

/** The column of report names; the open one is highlighted. New report is first in the report's ⚙. */
export function ReportList({
  templates,
  active,
  className,
}: {
  templates: SavedReport[] | null;
  active: string;
  className?: string;
}) {
  const navigate = useGo();
  const { params, set, setMany } = useUrlFilters();
  const { data: catalog, error: catalogError } = useLoad<FieldCatalog>('/reports/fields');
  const query = params.toString();
  const href = (id: string) => `/reports/${id}${query ? `?${query}` : ''}`;
  const q = params.get('q') || null;
  const source = params.get('source') || null;
  const shown = templates?.filter(
    (one) =>
      (!q || one.name.toLowerCase().includes(q.toLowerCase())) &&
      (!source || one.spec.source === source),
  );
  const columns: Column<SavedReport>[] = [
    {
      key: 'name',
      header: m.common_term_template(),
      cell: (one) => <span className="font-medium">{one.name}</span>,
    },
  ];
  return (
    <div className={cn('flex min-h-0 flex-col gap-3', className)}>
      <Problem error={catalogError} />
      <FindBar
        placeholder={m.reports_field_search()}
        chips={[
          ...(q ? [{ key: 'q', label: q, onRemove: () => set('q', null) }] : []),
          ...(source
            ? [{ key: 'source', label: sourceLabel(source), onRemove: () => set('source', null) }]
            : []),
        ]}
        picks={(catalog?.sources ?? []).map((s) => ({
          group: m.common_term_data(),
          label: sourceLabel(s.source),
          pick: () => set('source', s.source),
        }))}
        onText={(text) => set('q', text || null)}
      />
      <Card className="min-h-0 flex-1 overflow-hidden p-0">
        <DataTable
          height="h-full"
          rows={shown}
          loading={!templates}
          columns={columns}
          active={active}
          // The table's own active tint is too faint here; the sidebar's selected row is stronger.
          rowClassName={(one) => one.id === active && 'bg-border/80 text-accent'}
          onRowClick={(one) => navigate(href(one.id))}
          empty={
            q || source ? (
              <EmptyState
                icon={<Report />}
                title={m.common_empty_nothing_matches()}
                text={m.common_text_nothing_matches()}
                action={
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setMany({ q: null, source: null })}
                  >
                    {m.common_button_clear_filters()}
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={<Report />}
                title={m.reports_empty_none_yet()}
                text={m.reports_text_none_yet()}
              />
            )
          }
        />
      </Card>
    </div>
  );
}
