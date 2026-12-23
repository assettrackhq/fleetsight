// The request log of API keys: what each key asked of /v1/mcp, from where and what came of it.
import { z } from 'zod';
import { answer, apiError, isoDate } from './primitives.js';
import type { Route } from './route.js';

/// `refused` is the caller's to fix, `error` the server's.
export const API_RESULTS = ['ok', 'refused', 'error'] as const;
export type ApiResult = (typeof API_RESULTS)[number];

export const apiRequest = answer({
  id: z.string(),
  at: isoDate,
  keyId: z.string(),
  keyName: z.string(),
  ownerId: z.string().nullable(),
  ownerName: z.string().describe("The owner's name as it was; empty when the key had none."),
  name: z
    .string()
    .describe(
      'The tool, `resource.unit`, `resource.event` or `resource`, or the method and route of a ' +
        'request refused as a whole.',
    ),
  result: z.enum(API_RESULTS),
  code: z.string().nullable().describe('Why it was not `ok`; null exactly when it was.'),
  ms: z.number().int().describe('How long the request took; the messages of one batch share it.'),
  ip: z.string().describe('Empty when no readable address came with the request.'),
  country: z
    .string()
    .nullable()
    .describe('ISO 3166 alpha-2, from a database on the server; null when unknown.'),
  userAgent: z.string(),
}).meta({ id: 'ApiRequest' });
export type ApiRequest = z.infer<typeof apiRequest>;

export const apiRequestPage = answer({
  entries: z.array(apiRequest),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
  refusedPerMinute: z
    .number()
    .int()
    .describe(
      'Rows kept per key per minute for a dead key and for rate limit refusals; past it none are.',
    ),
  countryAttribution: z
    .boolean()
    .describe('Whether the countries come from DB-IP, whose licence asks for a visible link.'),
}).meta({ id: 'ApiRequestPage' });
export type ApiRequestPage = z.infer<typeof apiRequestPage>;

export const apiRequestsQuery = z.object({
  key: z.string().optional().describe("Only this key's requests, by its id."),
  result: z.enum(API_RESULTS).optional(),
  from: z.string().optional().describe("A day or an instant; a day is read in the reader's zone."),
  to: z.string().optional().describe('As `from`, the day or instant included.'),
  page: z.coerce.number().int().optional(),
  pageSize: z.coerce.number().int().optional(),
});

export const API_REQUEST_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/api-requests',
    summary: 'What API keys asked for, newest first.',
    action: 'audit.read',
    readerZone: true,
    query: apiRequestsQuery,
    answers: { 200: apiRequestPage, 401: apiError, 403: apiError, 413: apiError },
  },
];
