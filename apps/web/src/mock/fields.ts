// The field catalogue the demo offers, written by the server's `pnpm gen:mock` from its own
// catalog, so a demo never offers a source, aggregate or template the real one refuses.
import type { FieldCatalog, ReportResult } from '@/api';
import data from './fields.json';

export const catalog = data as FieldCatalog;

/** The column the server answers for each key a template may list, by source. */
export const columnsOf = (
  data as unknown as { columns: Record<string, Record<string, ReportResult['columns'][number]>> }
).columns;
