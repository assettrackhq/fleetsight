// A fleet list as a person has it: a CSV file, or cells pasted out of a spreadsheet. Parsed here,
// so the server only ever sees rows.
import type { UnitImportRow } from '@fleetsight/contract';
import { cells } from '@/lib/csv';

/// Header words a list may use for each field, lower-cased with spaces and dashes dropped.
const HEADERS: Record<keyof UnitImportRow, string[]> = {
  ident: ['ident', 'imei', 'deviceid', 'terminalid', 'id'],
  name: ['name', 'unit', 'vehicle'],
  plate: ['plate', 'registration', 'reg', 'numberplate'],
  model: ['model'],
  cameraChannels: ['channels', 'camerachannels'],
  group: ['group', 'unitgroup'],
  protocol: ['protocol', 'type', 'devicetype', 'device'],
};

/// A device type as a list writes it; anything else goes as written, for the server to refuse by name.
const protocolOf = (value: string) => {
  const word = value.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (word.startsWith('teltonika')) return 'teltonika';
  if (word.startsWith('jt808') || word.startsWith('jtt808') || word === 'bsj') return 'jt808';
  if (word.includes('n9m')) return 'n9m';
  return value as UnitImportRow['protocol'];
};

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
      else if (f === 'protocol') row.protocol = protocolOf(value);
      else row[f] = value;
    });
    return row;
  });
  return { rows };
}
