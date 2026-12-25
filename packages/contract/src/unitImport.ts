// Bringing a fleet in from a list: one row per camera, matched by ident, so the same list sent
// again changes nothing and a corrected list changes only what was corrected.
import { z } from 'zod';
import { answer, apiError } from './primitives.js';
import type { Route } from './route.js';
import { UNIT_PROTOCOLS } from './unitProtocols.js';

/// One row as the list had it. Only `ident` is required; an empty cell leaves a unit's field alone.
export const unitImportRow = z
  .object({
    ident: z.string(),
    protocol: z
      .enum(UNIT_PROTOCOLS)
      .optional()
      .describe('What the device speaks; the ident is read for it. Today’s rules when absent.'),
    name: z.string().optional().describe('The plate, then the ident, when absent.'),
    plate: z.string().optional(),
    model: z.string().optional(),
    cameraChannels: z
      .number()
      .int()
      .optional()
      .describe('0 to 16; 0 for no camera; 2 for a new unit when absent.'),
    group: z.string().optional().describe('A group by name, made when there is none yet.'),
  })
  .meta({ id: 'UnitImportRow' });
export type UnitImportRow = z.infer<typeof unitImportRow>;

export const unitImport = z
  .object({
    rows: z
      .array(unitImportRow)
      .min(1)
      .describe(
        "Up to the install's limit. A row that breaks this shape comes back as an error line, not a refusal of the list.",
      ),
    dryRun: z.boolean().optional().describe('Say what each row would do and write nothing.'),
  })
  .meta({ id: 'UnitImport' });
export type UnitImport = z.infer<typeof unitImport>;

/// `same` is a row that matches its unit already; `error` is a row left out, with the reason.
export const IMPORT_OUTCOMES = ['add', 'update', 'same', 'error'] as const;

export const unitImportLine = answer({
  ident: z.string(),
  outcome: z.enum(IMPORT_OUTCOMES),
  error: z.string().nullable(),
  changes: z.array(z.string()).describe('The fields an update changes, group included.'),
  unitId: z.string().nullable().describe('Null for an error, and for an add on a dry run.'),
  knocking: z.boolean().describe('A camera with this ident has dialled in already.'),
}).meta({ id: 'UnitImportLine' });
export type UnitImportLine = z.infer<typeof unitImportLine>;

/// One line per row, in the order sent.
export const unitImported = answer({
  lines: z.array(unitImportLine),
  newGroups: z
    .array(z.string())
    .describe('The groups the import made, or on a dry run would make.'),
  applied: z.boolean(),
}).meta({ id: 'UnitImported' });
export type UnitImported = z.infer<typeof unitImported>;

export const UNIT_IMPORT_ROUTES: Route[] = [
  {
    method: 'post',
    path: '/v1/vehicles/import',
    summary: 'Add and update units from a list by ident; a dry run says what it would do.',
    action: 'settings.write',
    body: unitImport,
    answers: { 200: unitImported, 400: apiError, 401: apiError, 403: apiError, 413: apiError },
  },
];
