// The report's side panel in edit mode, laid out as a widget's: the name in the head, then what the
// table reads (source, columns, filter) and how its rows fall (grouping, order, totals, length).

import type { FieldCatalog, ReportTemplate } from '@/api';
import { DriverScopeRows } from '@/components/domain/DriverScopeRows';
import {
  ArrowDownUp,
  Columns3,
  Layers,
  ListFilter,
  Rows3,
  Sigma,
  SortAsc,
  Split,
} from '@/components/icons';
import { Select } from '@/components/ui/field';
import { deleteItem, duplicateItem, MoreMenu } from '@/components/ui/menu';
import { Panel, TitleInput } from '@/components/ui/panel';
import { MenuRow, PickRow, RowGroup, SegmentRow, SwitchRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';
import { AGG_NAME, aggsOf, freeOf } from '../unit/general/data/custom-panel';
import { filterSummary, isCondition, WidgetFilters } from '../unit/general/data/filters';
import { FieldsPicker } from '../unit/general/fields';
import {
  columnsOf,
  groupingOf,
  groupingsOf,
  metricOf,
  orderingOf,
  sourceLabel,
  startOf,
  withAgg,
  withColumns,
  withGrouping,
} from './spec';

const LIMITS = [10, 25, 50, 100, 500];
const fieldIsDriver = (field: { key: string }) => ['driverId', 'driverGroup'].includes(field.key);

/** The two ways a sort runs, named for what the column holds. */
const DIRECTIONS = {
  time: [m.reports_select_oldest_first, m.reports_select_newest_first],
  text: [m.reports_select_a_to_z, m.reports_select_z_to_a],
  number: [m.reports_select_lowest_first, m.reports_select_highest_first],
} as const;

const directionsOf = (ordering: keyof typeof DIRECTIONS) => {
  const [up, down] = DIRECTIONS[ordering];
  return [
    { value: 'asc' as const, label: up() },
    { value: 'desc' as const, label: down() },
  ];
};

export function ReportPanel({
  name,
  onName,
  spec,
  onSpec,
  catalog,
  labels,
  mayScope,
  onDuplicate,
  onDelete,
}: {
  name: string;
  onName: (name: string) => void;
  spec: ReportTemplate;
  onSpec: (spec: ReportTemplate) => void;
  catalog: FieldCatalog;
  /** The last run's column labels, for columns the catalogue does not name. */
  labels: Record<string, string>;
  mayScope: boolean;
  /** Absent for a report not kept yet. */
  onDuplicate?: () => void;
  onDelete?: () => void;
}) {
  const fieldsOf = (source: string) =>
    catalog.sources.find((s) => s.source === source)?.fields ?? [];
  const fields = fieldsOf(spec.source);
  const all = columnsOf(spec, fields, labels);
  const columns = spec.columns ?? [];
  const shown = columns.length === 0 ? all : all.filter((c) => columns.includes(c.key));
  const filter = spec.filter ?? [];
  const conditions = filter.filter(isCondition);
  const branches = filter.filter((one) => !isCondition(one));
  const sort = spec.sort?.[0];
  const set = (patch: Partial<ReportTemplate>) => onSpec({ ...spec, ...patch });
  const aggs = aggsOf(catalog);

  return (
    <Panel
      title={<TitleInput value={name} onChange={(e) => onName(e.currentTarget.value)} />}
      foldable={false}
      menu={
        onDuplicate && onDelete ? (
          <MoreMenu items={[duplicateItem(onDuplicate), deleteItem(onDelete)]} />
        ) : undefined
      }
    >
      <RowGroup title={m.common_term_data()}>
        <PickRow
          icon={Layers}
          label={m.common_term_source()}
          value={spec.source}
          options={catalog.sources.map((s) => ({ value: s.source, label: sourceLabel(s.source) }))}
          onChange={(source) => {
            if (source !== spec.source) onSpec(startOf(source, fieldsOf(source)));
          }}
        />
        <MenuRow
          icon={Columns3}
          label={m.common_term_columns()}
          value={
            columns.length === 0
              ? m.common_select_all()
              : m.common_select_shown_of({ shown: shown.length, all: all.length })
          }
          className="w-72"
        >
          {() => (
            <FieldsPicker
              all={all}
              picked={columns}
              onChange={(next) => {
                const picked = withColumns(spec, next, fields);
                // No columns listed means all of them, so there is nothing to prune a sort against.
                const keptSort = picked.sort?.filter((s) => !next.length || next.includes(s.by));
                onSpec({ ...picked, sort: keptSort?.length ? keptSort : undefined });
              }}
              aside={(key) => {
                const metric = metricOf(spec, key);
                if (!metric) return null;
                const offered = aggs.includes(metric.agg) ? aggs : [...aggs, metric.agg];
                return (
                  <Select
                    aria-label={m.reports_field_aggregate()}
                    value={metric.agg}
                    className="h-control-sm w-auto"
                    onChange={(e) => onSpec(withAgg(spec, key, e.currentTarget.value))}
                  >
                    {offered.map((agg) => (
                      <option key={agg} value={agg}>
                        {AGG_NAME[agg] ?? agg}
                      </option>
                    ))}
                  </Select>
                );
              }}
            />
          )}
        </MenuRow>
        <MenuRow
          icon={ListFilter}
          label={m.common_term_filter()}
          value={filterSummary(filter, fields)}
          className="w-max max-w-[min(32rem,calc(100vw-1rem))] p-3"
          look="editor"
        >
          {() => (
            <WidgetFilters
              conditions={conditions}
              setConditions={(next) => {
                const all = [...branches, ...next];
                set({ filter: all.length ? all : undefined });
              }}
              fields={freeOf(fields)}
              catalog={catalog}
            />
          )}
        </MenuRow>
      </RowGroup>
      {mayScope && fields.some(fieldIsDriver) ? (
        <DriverScopeRows scope={spec} onScope={set} />
      ) : null}
      <RowGroup title={m.reports_panel_group_rows()}>
        <PickRow
          icon={Split}
          label={m.common_term_group_by()}
          value={groupingOf(spec)}
          options={groupingsOf(fields).map((g) => ({ value: g.key, label: g.label }))}
          onChange={(grouping) => {
            if (grouping !== groupingOf(spec)) onSpec(withGrouping(spec, grouping, fields));
          }}
        />
        <PickRow
          icon={SortAsc}
          label={m.reports_field_sort()}
          value={sort?.by ?? 'none'}
          options={[
            { value: 'none', label: m.common_badge_none() },
            ...shown.map((c) => ({ value: c.key, label: c.label })),
          ]}
          onChange={(by) =>
            set({
              sort: by === 'none' ? undefined : [{ by, ...(sort?.dir ? { dir: sort.dir } : {}) }],
            })
          }
        />
        {sort ? (
          <SegmentRow
            icon={ArrowDownUp}
            label={m.reports_field_order()}
            value={sort.dir ?? 'asc'}
            options={directionsOf(orderingOf(spec, sort.by, fields))}
            onChange={(dir) => set({ sort: [{ by: sort.by, ...(dir === 'desc' ? { dir } : {}) }] })}
          />
        ) : null}
        <SwitchRow
          icon={Sigma}
          label={m.reports_field_totals()}
          checked={spec.totals === true}
          onChange={(on) => set({ totals: on ? true : undefined })}
        />
        <PickRow
          icon={Rows3}
          label={m.reports_field_row_limit()}
          value={String(spec.limit ?? 'all')}
          options={[
            { value: 'all', label: m.reports_select_no_limit() },
            ...LIMITS.map((n) => ({
              value: String(n),
              label: m.reports_select_first_n({ count: n }),
            })),
          ]}
          onChange={(limit) => set({ limit: limit === 'all' ? undefined : Number(limit) })}
        />
      </RowGroup>
    </Panel>
  );
}
