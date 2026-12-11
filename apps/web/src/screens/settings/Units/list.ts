// A fleet list as a person has it: a CSV file, or cells pasted out of a spreadsheet. Parsed here,
// so the server only ever sees rows.
import type { UnitImportRow } from '@fleetsight-core/contract';

/// Header words a list may use for each field, lower-cased with spaces and dashes dropped.
const HEADERS: Record<keyof UnitImportRow, string[]> = {
  ident: ['ident', 'imei', 'deviceid', 'terminalid', 'id'],
  name: ['name', 'unit', 'vehicle'],
  plate: ['plate', 'registration', 'reg', 'numberplate'],
  model: ['model'],
  cameraChannels: ['channels', 'camerachannels'],
  group: ['group', 'unitgroup'],
};

/// The delimiter is the one the header line uses most: a paste from a spreadsheet is tabs, a CSV
/// saved by Excel in most of Europe is semicolons.
function delimiterOf(head: string): string {
  const counts = ['\t', ';', ','].map((d) => [d, head.split(d).length] as const);
  return counts.reduce((best, next) => (next[1] > best[1] ? next : best))[0];
}

/// RFC 4180 quoting: a quoted cell may hold the delimiter, line breaks and doubled quotes.
export function cells(text: string): string[][] {
  const body = text.replace(/^﻿/, '');
  const delimiter = delimiterOf(body.split(/\r?\n/, 1)[0] ?? '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && body[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) rows.push([...row, cell]);
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export type Parsed = { rows: UnitImportRow[] } | { error: 'no_ident' | 'empty' };

/// The first line names the columns; a column nobody recognises is left out.
export function parseList(text: string): Parsed {
  const [head, ...body] = cells(text);
  if (!head || !body.length) return { error: 'empty' };
  const field = head.map((h) => {
    const key = h
      .trim()
      .toLowerCase()
      .replace(/[\s_-]/g, '');
    return (Object.keys(HEADERS) as (keyof UnitImportRow)[]).find((f) => HEADERS[f].includes(key));
  });
  if (!field.includes('ident')) return { error: 'no_ident' };
  const rows = body.map((line) => {
    const row: UnitImportRow = { ident: '' };
    field.forEach((f, i) => {
      const value = line[i]?.trim() ?? '';
      if (!f || !value) return;
      if (f === 'cameraChannels') row.cameraChannels = Number(value);
      else row[f] = value;
    });
    return row;
  });
  return { rows };
}
