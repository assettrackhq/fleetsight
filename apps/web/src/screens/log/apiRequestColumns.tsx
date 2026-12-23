import type { ApiResult } from '@routly/contract';
import type { ApiRequest } from '@/api';
import { timeColumn } from '@/components/domain/columns';
import { Badge } from '@/components/ui/badge';
import type { Column } from '@/components/ui/table';
import { at, country } from '@/format';
import { m } from '@/paraglide/messages.js';

export const resultLabel = (result: string): string =>
  result === 'ok'
    ? m.settings_badge_api_ok()
    : result === 'error'
      ? m.settings_badge_api_error()
      : m.settings_badge_api_refused();

const TONE = { ok: 'success', refused: 'warning', error: 'danger' } as const satisfies Record<
  ApiResult,
  string
>;

const countryLabel = (row: ApiRequest): string =>
  row.country ? country(row.country) : m.settings_text_api_country_unknown();

export function apiRequestColumns(onKey: (keyId: string) => void): Column<ApiRequest>[] {
  const key = (row: ApiRequest) => (
    <button type="button" className="truncate hover:underline" onClick={() => onKey(row.keyId)}>
      {row.keyName}
    </button>
  );
  return [
    {
      ...timeColumn((row: ApiRequest) => row.at),
      // The date wraps under itself on a phone, where the row has no width to spare.
      cell: (row) => (
        <span className="block w-24 whitespace-normal tabular-nums sm:w-auto sm:whitespace-nowrap">
          {at(row.at)}
        </span>
      ),
    },
    {
      key: 'key',
      header: m.settings_term_api_key(),
      hide: 'sm',
      cell: (row) => (
        <div className="flex flex-col items-start">
          {key(row)}
          <span className="text-caption text-muted-foreground">{row.ownerName}</span>
        </div>
      ),
    },
    {
      key: 'request',
      header: m.settings_table_api_request(),
      fixed: true,
      cell: (row) => (
        <div className="flex flex-col items-start">
          <span className="font-mono text-caption break-all">{row.name}</span>
          {/* A narrow screen drops the columns beside this one, so what they say sits here. */}
          <span className="text-caption text-muted-foreground sm:hidden">{key(row)}</span>
          {row.code ? (
            <span className="font-mono text-caption break-all text-muted-foreground sm:hidden">
              {row.code}
            </span>
          ) : null}
          <span className="text-caption tabular-nums text-muted-foreground md:hidden">
            {row.ip}
          </span>
          <span className="text-caption text-muted-foreground md:hidden">{countryLabel(row)}</span>
        </div>
      ),
    },
    {
      key: 'result',
      header: m.settings_table_api_result(),
      fixed: true,
      cell: (row) => (
        <div className="flex flex-col items-start gap-0.5">
          <Badge tone={TONE[row.result]}>{resultLabel(row.result)}</Badge>
          {row.code ? (
            <span className="hidden font-mono text-caption text-muted-foreground sm:inline">
              {row.code}
            </span>
          ) : null}
        </div>
      ),
    },
    {
      key: 'duration',
      header: m.settings_table_api_duration(),
      hide: 'lg',
      align: 'right',
      className: 'tabular-nums whitespace-nowrap text-muted-foreground',
      cell: (row) => m.settings_text_api_ms({ ms: row.ms }),
    },
    {
      key: 'from',
      header: m.settings_table_api_from(),
      hide: 'md',
      className: 'text-muted-foreground',
      cell: (row) => (
        <div className="flex max-w-56 flex-col">
          <span className="tabular-nums">{row.ip}</span>
          <span className="text-caption">{countryLabel(row)}</span>
          <span className="truncate text-caption" title={row.userAgent}>
            {row.userAgent}
          </span>
        </div>
      ),
    },
  ];
}
