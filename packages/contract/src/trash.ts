// Deleted records kept whole until they are restored or their days are up.
// The list and restore follow the action of each record's kind; dropping needs users.write.
import { z } from 'zod';
import { answer, apiError, isoDate, okAnswer } from './primitives.js';
import type { Route } from './route.js';

export const trashItem = answer({
  id: z.string(),
  kind: z.string(),
  recordId: z.string(),
  label: z.string(),
  deletedBy: z.string().nullable(),
  deletedByName: z.string(),
  deletedAt: isoDate,
  purgeAfter: isoDate,
}).meta({ id: 'TrashItem' });
export type TrashItem = z.infer<typeof trashItem>;

export const trashList = answer({ items: z.array(trashItem) }).meta({ id: 'TrashList' });
export type TrashList = z.infer<typeof trashList>;

export const trashConflict = answer({
  error: z.string(),
  conflict: z.string().optional().describe('The constraint that refused the restore.'),
}).meta({ id: 'TrashConflict' });
export type TrashConflict = z.infer<typeof trashConflict>;

export const TRASH_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/trash',
    summary: 'What this organisation deleted that the caller may restore, newest first.',
    action: null,
    answers: { 200: trashList, 401: apiError },
  },
  {
    method: 'post',
    path: '/v1/trash/{id}/restore',
    summary: 'Restore a deleted record and the rows that hang on it; the kind decides who may.',
    action: null,
    answers: {
      200: trashItem,
      401: apiError,
      403: apiError,
      404: apiError,
      409: trashConflict,
    },
  },
  {
    method: 'delete',
    path: '/v1/trash/{id}',
    summary: 'Drop a deleted record for good, before its days are up.',
    action: 'users.write',
    answers: { 200: okAnswer, 401: apiError, 403: apiError, 404: apiError },
  },
];
