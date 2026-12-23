// The audit as a spreadsheet, under the filters the page shows: what an owner hands an auditor.

import { type AuditEntry, type AuditPage, api, say, sayWhile } from '@/api';
import { todayYmd } from '@/domain/time';
import { fileStampExact, timeZone } from '@/format';
import { type Cell, save, toCsv } from '@/lib/csv';
import { m } from '@/paraglide/messages.js';
import { actionLabel, type Names, parseDetail, targetLabel } from './auditText';

/** The server's largest page. */
const PAGE = 200;
// note: the browser walks the pages, so the file stops at this many rows; a streamed CSV route on
// the server is the upgrade path if an install needs a whole year in one file.
const MOST = 20_000;

/** Every entry the query matches, newest first, up to MOST. */
async function everyEntry(
  query: URLSearchParams,
  step: (part: number) => void,
): Promise<{ entries: AuditEntry[]; total: number }> {
  const entries: AuditEntry[] = [];
  let total = 0;
  for (let page = 1; entries.length < MOST; page++) {
    const q = new URLSearchParams(query);
    q.set('page', String(page));
    q.set('pageSize', String(PAGE));
    const answer = await api.get<AuditPage>(`/audit?${q}`);
    total = answer.total;
    entries.push(...answer.entries);
    step(entries.length / Math.min(total, MOST));
    if (answer.entries.length < answer.pageSize || entries.length >= total) break;
  }
  return { entries: entries.slice(0, MOST), total };
}

export async function exportAudit(query: URLSearchParams, names: Names) {
  const { entries, total } = await sayWhile(m.settings_receipt_audit_exporting(), (step) =>
    everyEntry(query, step),
  );
  const lines: Cell[][] = [
    [
      `${m.common_term_time()} (${timeZone()})`,
      // An hour shown twice and a dropped fraction leave the reader's time short of one exact moment.
      `${m.common_term_time()} (UTC)`,
      m.common_term_user(),
      m.settings_term_action(),
      m.settings_table_target(),
      m.common_term_details(),
    ],
    ...entries.map((e) => [
      fileStampExact(Date.parse(e.at)),
      e.at,
      e.actor,
      actionLabel(e.action),
      targetLabel(e, names),
      parseDetail(e.detail)
        .map(([key, value]) => (key ? `${key}: ${value}` : value))
        .join('; '),
    ]),
  ];
  save(toCsv(lines), `audit-${todayYmd()}.csv`, 'text/csv');
  if (total > entries.length) say(m.settings_receipt_audit_export_cut({ count: entries.length }));
}
