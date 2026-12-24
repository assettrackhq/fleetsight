// The link to Teltonika TachoSync: one company per organisation, whose remote downloads are
// imported as tachograph files. The API key goes in and never comes back out.
import { z } from 'zod';
import { answer, apiError, okAnswer } from './primitives.js';
import type { Route } from './route.js';

const apiKey = z.string().trim().min(1).max(512);

export const tachoSyncCompaniesBody = z.object({ apiKey }).meta({ id: 'TachoSyncCompaniesBody' });

export const tachoSyncLinkBody = z
  .object({ apiKey, companyId: z.uuid() })
  .meta({ id: 'TachoSyncLinkBody' });
export type TachoSyncLinkBody = z.infer<typeof tachoSyncLinkBody>;

export const tachoSyncCompany = answer({
  id: z.string(),
  name: z.string(),
  parentId: z.string().nullable(),
}).meta({ id: 'TachoSyncCompany' });
export type TachoSyncCompany = z.infer<typeof tachoSyncCompany>;

export const tachoSyncCompanies = answer({
  companies: z.array(tachoSyncCompany).describe('The companies the key reaches, flattened.'),
}).meta({ id: 'TachoSyncCompanies' });
export type TachoSyncCompanies = z.infer<typeof tachoSyncCompanies>;

export const tachoSyncState = answer({
  configured: z.boolean().describe('A company is linked and its key is stored.'),
  company: answer({ id: z.string(), name: z.string() }).nullable(),
  canStore: z.boolean().describe('FS_SECRET_KEY is set, so a key can be stored at all.'),
  /** Whether an import is under way; `lastRunAt` and `lastError` are of the last one that ended. */
  running: z.boolean(),
  checkpoint: z.iso
    .datetime()
    .nullable()
    .describe('Every remote download before this moment is imported.'),
  lastRunAt: z.iso.datetime().nullable(),
  lastError: z.string().nullable(),
  imported: z.number().int().nonnegative().describe('Remote downloads imported so far.'),
}).meta({ id: 'TachoSyncState' });
export type TachoSyncState = z.infer<typeof tachoSyncState>;

const refused = { 401: apiError, 403: apiError };

export const TACHO_SYNC_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/tacho/sync',
    summary: 'Whether TachoSync is linked, to which company, and how far its import has come.',
    action: 'tacho.read',
    answers: { 200: tachoSyncState, ...refused, 413: apiError },
  },
  {
    /** The key is used for this one call and not kept. */
    method: 'post',
    path: '/v1/tacho/sync/companies',
    summary: 'The TachoSync companies an API key reaches, to pick the one to link.',
    action: 'settings.write',
    body: tachoSyncCompaniesBody,
    answers: { 200: tachoSyncCompanies, 400: apiError, ...refused, 413: apiError, 502: apiError },
  },
  {
    /**
     * Replaces any earlier link. The key is checked against TachoSync and stored sealed with the
     * install's FS_SECRET_KEY; without that variable the link is refused with 409.
     */
    method: 'put',
    path: '/v1/tacho/sync',
    summary: 'Links a TachoSync company to this organisation.',
    action: 'settings.write',
    body: tachoSyncLinkBody,
    answers: {
      200: tachoSyncState,
      400: apiError,
      ...refused,
      409: apiError,
      413: apiError,
      502: apiError,
    },
  },
  {
    /** Files already imported stay; the record of which remote downloads were seen goes. */
    method: 'delete',
    path: '/v1/tacho/sync',
    summary: 'Unlinks TachoSync and forgets its key.',
    action: 'settings.write',
    answers: { 200: okAnswer, ...refused, 413: apiError },
  },
  {
    /** Answers without waiting for the import: `running` in the state says when it has ended. */
    method: 'post',
    path: '/v1/tacho/sync/run',
    summary: 'Starts the import now instead of at the next sweep, or joins the one under way.',
    action: 'settings.write',
    answers: { 200: tachoSyncState, ...refused, 404: apiError, 413: apiError, 502: apiError },
  },
];
