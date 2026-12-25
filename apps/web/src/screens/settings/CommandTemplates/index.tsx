import type { CommandTemplate, CommandTemplates } from '@routly/contract';
import { useEffect, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { can } from '@/access';
import { api, useLoad } from '@/api';
import { FindBar } from '@/components/domain/FindBar';
import { useMove } from '@/components/nav';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, FailedState } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { PAGE_SIZE, Pager } from '@/components/ui/pager';
import { DataTable } from '@/components/ui/table';
import { date } from '@/format';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { COMMAND_LABEL } from '@/screens/unit/commands/meta';
import { SectionHead } from '../SectionHead';
import { useMe } from '../Shell';
import { CommandTemplateEditor } from './editor';
import { CommandResults } from './results';

/** Settings templates own the revision; run results never disappear with their named template. */
export function CommandTemplatesSettings() {
  const me = useMe();
  const mayWrite = can(me, 'commands.template.write');
  const location = useLocation();
  const move = useMove();
  const id = useParams()['*'] || null;
  const { params, set } = useUrlFilters();
  const query = params.get('q') ?? '';
  const rawPage = Number(params.get('page'));
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const path = `/commands/templates?page=${page}&pageSize=${PAGE_SIZE}${query ? `&q=${encodeURIComponent(query)}` : ''}`;
  const { data, error, reload } = useLoad<CommandTemplates>(path);
  const [created, setCreated] = useState<CommandTemplate | null>(null);
  const [showResults, setShowResults] = useState(false);
  const [resultTemplate, setResultTemplate] = useState<string>();
  const [direct, setDirect] = useState<CommandTemplate | null>(null);
  const [directError, setDirectError] = useState<string | null>(null);
  const listed = Boolean(data?.templates.some((one) => one.id === id));
  useEffect(() => {
    setCreated((current) => (current?.id === id ? current : null));
    setDirect((current) => (current?.id === id ? current : null));
    setDirectError(null);
    if (!id || id === 'new' || listed) return;
    let current = true;
    api.get<CommandTemplate>(`/commands/templates/${id}`).then(
      (one) => current && setDirect(one),
      (e: Error) => current && setDirectError(e.message),
    );
    return () => {
      current = false;
    };
  }, [id, listed]);
  const pages = Math.ceil((data?.total ?? 0) / (data?.pageSize ?? PAGE_SIZE));
  useEffect(() => {
    if (data && pages > 0 && page > pages) set('page', pages === 1 ? null : String(pages));
  }, [data, page, pages, set]);
  const template =
    (created?.id === id ? created : null) ??
    (direct?.id === id ? direct : null) ??
    data?.templates.find((one) => one.id === id);
  const selected = query
    ? data?.templates.filter((one) => one.name.toLowerCase().includes(query.toLowerCase()))
    : data?.templates;
  const listHref = `/settings/templates/commands${location.search}`;
  const open = (next: string) => move(`/settings/templates/commands/${next}${location.search}`);
  if (id === 'new' || template)
    return (
      <CommandTemplateEditor
        key={id}
        template={id === 'new' ? null : (template ?? null)}
        onClose={() => move(listHref)}
        onSaved={(made) => {
          setCreated(made);
          setDirect(made);
          reload();
          move(`/settings/templates/commands/${made.id}${location.search}`, { replace: true });
        }}
        onRun={(id) => {
          setResultTemplate(id);
          setShowResults(true);
          move(listHref);
        }}
        onDeleted={() => {
          setCreated(null);
          setDirect(null);
          reload();
          move(listHref);
        }}
      />
    );
  if (id)
    return directError ? (
      <FailedState
        title={m.common_error_unreachable()}
        error={directError}
        onRetry={() => move(listHref)}
      />
    ) : (
      <div className="p-3">{m.common_badge_working()}</div>
    );
  return (
    <div className="grid gap-3">
      <SectionHead />
      <Problem error={error} />
      <FindBar
        placeholder={m.common_term_name()}
        onText={(text) => set('q', text)}
        chips={query ? [{ key: 'q', label: query, onRemove: () => set('q', null) }] : []}
        picks={[]}
        create={
          mayWrite
            ? { label: m.settings_command_button_new(), onSelect: () => open('new') }
            : undefined
        }
      />
      <Button
        variant="ghost"
        size="sm"
        className="justify-self-start"
        onClick={() => {
          setResultTemplate(undefined);
          setShowResults(!showResults);
        }}
        aria-expanded={showResults}
      >
        {m.settings_command_recent_title()}
      </Button>
      {showResults ? <CommandResults templateId={resultTemplate} /> : null}
      <Card className="overflow-hidden p-0">
        <DataTable
          rows={selected}
          loading={!data && !error}
          onRowClick={(one) => open(one.id)}
          active={null}
          empty={
            <EmptyState
              title={query ? m.settings_command_empty_search() : m.settings_command_empty()}
            />
          }
          columns={[
            {
              key: 'name',
              header: m.common_term_name(),
              cell: (one) => <span className="font-medium">{one.name}</span>,
            },
            {
              key: 'command',
              header: m.settings_command_table_command(),
              cell: (one) => COMMAND_LABEL[one.command](),
            },
            {
              key: 'protocol',
              header: m.settings_command_table_protocol(),
              cell: (one) => `${one.protocol} · ${one.profile}`,
            },
            {
              key: 'revision',
              header: m.settings_command_table_revision(),
              cell: (one) => one.revision,
              align: 'right',
            },
            {
              key: 'updated',
              header: m.settings_command_table_updated(),
              cell: (one) => date(one.updatedAt),
            },
          ]}
        />
        {mayWrite ? (
          <Button variant="ghost" size="sm" className="m-2" onClick={() => open('new')}>
            {m.settings_command_button_new_short()}
          </Button>
        ) : null}
        <Pager
          className="px-4 py-2.5"
          page={data?.page ?? page}
          pages={pages}
          onPage={(next) => set('page', next === 1 ? null : String(next))}
        />
      </Card>
    </div>
  );
}
