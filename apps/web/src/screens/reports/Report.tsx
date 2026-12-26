// One report beside the list of them: its table over the period and units the bar picks, neither
// of which it keeps. Editing works as a dashboard's does: the panel beside the table changes the
// template, the table follows as it changes, and Save keeps it for every card that shows it.

import { useEffect, useRef, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { can } from '@/access';
import {
  type FieldCatalog,
  type Me,
  type ReportResult,
  type ReportTemplate,
  type Units,
  useLoad,
  useSend,
} from '@/api';
import type { UnitsPick } from '@/components/domain/UnitsField';
import {
  Download,
  FileText,
  Pencil,
  Plus,
  Printer,
  Report as ReportIcon,
} from '@/components/icons';
import { Page } from '@/components/layout/Page';
import { SplitView } from '@/components/layout/SplitView';
import { useGo } from '@/components/nav';
import { Button } from '@/components/ui/button';
import { EmptyState, FailedState, Skeletons } from '@/components/ui/feedback';
import { deleteItem, duplicateItem, GearMenu, type MenuItem } from '@/components/ui/menu';
import { Confirm } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { type Period, type PresetKey, recut, resolve } from '@/domain/period';
import { useReportTemplates } from '@/domain/reports';
import { useUnitGroups } from '@/domain/unitGroups';
import { day, timeZone } from '@/format';
import { writeLocal } from '@/lib/persist';
import { m } from '@/paraglide/messages.js';
import { readerZoneName } from '@/readerZone';
import { LAST_KEY, ReportList } from '../Reports';
import { Controls } from './Controls';
import { csv, markdown } from './export';
import { ReportPanel } from './panel';
import { ordered, ResultTable, type Sort } from './ResultTable';
import { Schedules } from './schedules/index';
import { runnable, startOf } from './spec';
export function Report({ me }: { me: Me }) {
  const { id = 'new' } = useParams();
  const store = useReportTemplates();
  /// The list is the same whichever report is open, so a reload of it never blanks it.
  const held = useRef(store.templates);
  if (store.templates) held.current = store.templates;
  const known = store.templates?.some((one) => one.id === id);
  useEffect(() => {
    if (known) writeLocal(LAST_KEY, id);
  }, [known, id]);
  return (
    <Page icon={ReportIcon} title={m.common_term_reports()}>
      <div className="flex min-h-0 flex-1 gap-3 max-md:flex-col">
        <ReportList
          templates={store.templates ?? held.current}
          active={id}
          className="md:w-60 md:shrink-0"
        />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
          {/* Keyed, so another report starts from its own state rather than this one's. */}
          <ReportBody key={id} id={id} me={me} store={store} />
        </div>
      </div>
    </Page>
  );
}
function ReportBody({
  id,
  me,
  store,
}: {
  id: string;
  me: Me;
  store: ReturnType<typeof useReportTemplates>;
}) {
  const fresh = id === 'new';
  const navigate = useGo();
  const { templates, error: failed, reload: reloadTemplates, run, create, update, remove } = store;
  const kept = templates?.find((one) => one.id === id);
  const {
    data: catalog,
    error: catalogError,
    reload: reloadCatalog,
  } = useLoad<FieldCatalog>('/reports/fields');
  const { data: units } = useLoad<Units>('/vehicles');
  const { groups } = useUnitGroups();
  const { send, busy, error } = useSend();
  const maySave = can(me, 'report.save');
  const mayRun = can(me, 'report.run');
  const [span, setSpan] = useState<{ key: PresetKey | null; period: Period }>(() => ({
    key: '7d',
    period: resolve('7d'),
  }));
  const [pick, setPick] = useState<UnitsPick>({ unitIds: [], groupIds: [] });
  const [name, setName] = useState<string>(m.reports_menu_new());
  const [spec, setSpec] = useState<ReportTemplate | null>(null);
  const [editing, setEditing] = useState(fresh);
  const [dropping, setDropping] = useState(false);
  const [result, setResult] = useState<ReportResult | null>(null);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  /// A header's sort while reading, which the report does not keep; undefined is the report's own.
  const [viewSort, setViewSort] = useState<Sort | undefined>();
  /// What Cancel puts back: the report as it was when the edit began.
  const before = useRef<{ name: string; spec: ReportTemplate | null }>({ name, spec });
  /// The list reloads after every run by id; that must not overwrite a draft being edited.
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const specRef = useRef(spec);
  specRef.current = spec;
  useEffect(() => {
    if (kept && (!editingRef.current || !specRef.current)) {
      setName(kept.name);
      setSpec(kept.spec);
      if (editingRef.current) before.current = { name: kept.name, spec: kept.spec };
    }
  }, [kept]);
  useEffect(() => {
    if (fresh && catalog && !spec) {
      const trips = catalog.sources.find((s) => s.source === 'trips') ?? catalog.sources[0];
      if (trips) setSpec(startOf(trips.source, trips.fields));
    }
  }, [fresh, catalog, spec]);

  /// Settings opens over the report, so the zone can change under it: the period is cut again and
  /// run again, and an answer cut in the old zone never stands under the new one's name.
  const zone = timeZone();
  const serverZone = readerZoneName();
  const [cutIn, setCutIn] = useState({ zone, serverZone });
  if (cutIn.zone !== zone || cutIn.serverZone !== serverZone) {
    setCutIn({ zone, serverZone });
    setSpan({ key: span.key, period: recut(span.key, span.period, cutIn.zone) });
    setResult(null);
  }

  /// Read, a kept report runs by its id, which stamps its last run; a draft runs as it stands.
  const asked = spec && JSON.stringify([editing ? spec : id, span.period, pick, zone, serverZone]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked stands for the run's inputs
  useEffect(() => {
    if (!mayRun || !spec) return;
    let live = true;
    const wait = setTimeout(async () => {
      setRunning(true);
      setRunError(null);
      try {
        const answer = await run(editing || fresh ? runnable(spec) : id, span.period, pick);
        if (live) setResult(answer);
      } catch (failure) {
        if (live) setRunError((failure as Error).message);
      } finally {
        if (live) setRunning(false);
      }
    }, 300);
    return () => {
      live = false;
      clearTimeout(wait);
    };
  }, [asked, mayRun]);

  const sort = (!editing && viewSort !== undefined ? viewSort : spec?.sort?.[0]) ?? null;
  const onSort = (next: Sort) =>
    editing && spec ? setSpec({ ...spec, sort: next ? [next] : undefined }) : setViewSort(next);

  const begin = () => {
    before.current = { name, spec };
    setViewSort(undefined);
    setEditing(true);
  };
  const cancel = () => {
    if (fresh) return navigate('/reports');
    setName(before.current.name);
    setSpec(before.current.spec);
    setEditing(false);
  };
  async function keep() {
    if (!spec) return;
    const body = { name: name.trim() || m.common_term_report(), spec: runnable(spec) };
    if (fresh) {
      const made = await send(() => create(body), m.reports_receipt_saved());
      if (made) {
        setEditing(false);
        navigate(`/reports/${made.id}`, { replace: true });
      }
      return;
    }
    if (await send(() => update(id, body), m.reports_receipt_saved())) setEditing(false);
  }
  async function duplicate() {
    if (!spec) return;
    const made = await send(
      () => create({ name: m.common_text_copy_name({ name }), spec: runnable(spec) }),
      m.reports_receipt_duplicated(),
    );
    if (made) navigate(`/reports/${made.id}`);
  }
  async function drop() {
    const gone = await send(() => remove(id), m.reports_receipt_deleted());
    setDropping(false);
    if (gone) navigate('/reports');
  }

  if (fresh && !maySave) return <Navigate to="/reports" replace />;

  const file = `${name}-${day(new Date(span.period.from))}-to-${day(new Date(span.period.to))}`;
  if (!fresh && templates && !kept)
    return (
      <>
        <Problem error={failed} />
        <EmptyState
          framed
          icon={<ReportIcon />}
          title={m.reports_empty_no_such()}
          text={m.common_text_gone()}
        />
      </>
    );

  const shown = result && ordered(result, sort);
  const gear: MenuItem[] = [
    ...(maySave
      ? [
          // The way to make another sits first in the ⚙, as New dashboard does on a dashboard.
          { label: m.reports_menu_new(), icon: <Plus />, onSelect: () => navigate('/reports/new') },
          { label: m.reports_menu_edit(), icon: <Pencil />, onSelect: begin },
        ]
      : []),
    ...(maySave ? [duplicateItem(() => void duplicate())] : []),
    ...(shown
      ? [
          {
            label: m.common_menu_export_csv(),
            icon: <Download />,
            onSelect: () => csv(shown, file),
          },
          {
            label: m.reports_menu_export_markdown(),
            icon: <FileText />,
            onSelect: () => markdown(shown, file),
          },
          { label: m.common_menu_pdf(), icon: <Printer />, onSelect: () => window.print() },
        ]
      : []),
    ...(maySave ? [deleteItem(() => setDropping(true))] : []),
  ];

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Controls
          span={span}
          units={units?.vehicles ?? []}
          groups={groups ?? []}
          pick={pick}
          onSpan={(key, period) => setSpan({ key, period })}
          onUnits={setPick}
        />
        <span className="text-label text-muted-foreground">
          {m.common_text_times_zone({ zone })}
        </span>
        <div className="ml-auto flex items-center gap-2">
          {editing ? (
            <>
              <Button variant="ghost" onClick={cancel}>
                {m.common_button_cancel()}
              </Button>
              <Button variant="accent" disabled={busy || !spec} onClick={() => void keep()}>
                {m.common_button_save()}
              </Button>
            </>
          ) : (
            <GearMenu items={gear} />
          )}
        </div>
      </div>
      <Problem error={error ?? runError ?? failed ?? catalogError} />
      {!spec ? (
        error || runError || failed || catalogError ? (
          <FailedState
            title={m.common_error_unreachable()}
            error={error ?? runError ?? failed ?? catalogError}
            onRetry={() => {
              reloadCatalog();
              reloadTemplates();
            }}
          />
        ) : (
          <Skeletons n={6} className="h-8 w-full" />
        )
      ) : (
        <div className="min-h-0 flex-1">
          <SplitView
            fill
            editor
            aside={
              editing && catalog ? (
                <ReportPanel
                  name={name}
                  onName={setName}
                  spec={spec}
                  onSpec={setSpec}
                  catalog={catalog}
                  labels={Object.fromEntries(result?.columns.map((c) => [c.key, c.label]) ?? [])}
                  mayScope={can(me, 'drivers.read')}
                  {...(fresh
                    ? {}
                    : { onDuplicate: () => void duplicate(), onDelete: () => setDropping(true) })}
                />
              ) : !fresh ? (
                <div className="h-full overflow-y-auto rounded-md border border-border bg-card p-4">
                  <Schedules reportId={id} me={me} />
                </div>
              ) : null
            }
          >
            <div data-print className="h-full overflow-y-auto">
              <h2 className="hidden pb-3 text-title font-semibold print:block">
                {name} · {day(new Date(span.period.from))} – {day(new Date(span.period.to))} ·{' '}
                {m.common_text_times_zone({ zone })}
              </h2>
              <ResultTable
                result={result}
                // The report runs by itself once its spec is in, so before the first answer it is
                // on its way rather than not run.
                busy={running || (mayRun && !result && !runError)}
                sort={sort}
                onSort={onSort}
              />
            </div>
          </SplitView>
        </div>
      )}
      <Confirm
        open={dropping}
        onClose={() => setDropping(false)}
        title={m.reports_dialog_delete_title()}
        verb={m.common_dialog_delete_confirm()}
        danger
        busy={busy}
        onConfirm={() => void drop()}
      />
    </>
  );
}
