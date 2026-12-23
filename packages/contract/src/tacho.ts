// Tachograph files: the originals a vehicle unit or a driver card gave, kept byte for byte, with
// what was read from them. Card files and the VU records of who drove are personal data, so every
// route names an action of its own and no API key holds one.
import { z } from 'zod';
import { answer, apiError, bytes, isoDate, isoDay, paged, pageQuery } from './primitives.js';
import type { Route } from './route.js';

export const TACHO_FILE_KINDS = ['vu', 'card'] as const;
/// `partial` is a VU download of some periods only (165/2014 Art. 2(2)(n)); `overview_only` holds
/// no activity at all; `damaged` could not be read and is kept for a person to look at.
export const TACHO_COMPLETENESS = ['full', 'partial', 'overview_only', 'damaged'] as const;
export const TACHO_SIGNATURE = ['valid', 'invalid', 'chain_incomplete', 'unchecked'] as const;
export const TACHO_GENERATIONS = ['gen1', 'gen2', 'gen2v2'] as const;
export const TACHO_CARD_TYPES = ['driver', 'workshop', 'control', 'company'] as const;
export const TACHO_SOURCES = ['upload', 'tachosync'] as const;
export type TachoCompleteness = (typeof TACHO_COMPLETENESS)[number];
export type TachoSignature = (typeof TACHO_SIGNATURE)[number];
export type TachoGeneration = (typeof TACHO_GENERATIONS)[number];

const named = answer({ id: z.string(), name: z.string() });

export const tachoFile = answer({
  id: z.string(),
  kind: z.enum(TACHO_FILE_KINDS),
  fileName: z.string().nullable().describe('The name it was uploaded under, if one was given.'),
  size: z.number().int(),
  sha256: z.string(),
  source: z.enum(TACHO_SOURCES),
  receivedAt: isoDate,
  downloadedAt: isoDate.nullable().describe('When the unit or the card was read, from the file.'),
  firstDay: isoDay.nullable().describe('The first day of activity the file holds.'),
  lastDay: isoDay.nullable().describe('The last day of activity the file holds.'),
  completeness: z.enum(TACHO_COMPLETENESS),
  generation: z.enum(TACHO_GENERATIONS).nullable(),
  cardType: z.enum(TACHO_CARD_TYPES).nullable().describe('Null for a VU file.'),
  signature: z.enum(TACHO_SIGNATURE),
  identity: answer({
    vin: z.string().nullable(),
    plate: z.string().nullable(),
    plateNation: z.string().nullable(),
    cardNumber: z.string().nullable(),
    cardNation: z.string().nullable(),
  }).describe('What the file says it belongs to, as written in it.'),
  vehicle: named.nullable().describe('The vehicle a VU file was matched to.'),
  driver: named.nullable().describe('The driver a card file was matched to.'),
}).meta({ id: 'TachoFile' });
export type TachoFile = z.infer<typeof tachoFile>;

export const tachoFileDetail = answer({
  file: tachoFile,
  warnings: z.array(z.string()).describe("What the parser could not read, in the parser's words."),
  verifier: z.string().describe('The parser and version that checked the signature.'),
}).meta({ id: 'TachoFileDetail' });
export type TachoFileDetail = z.infer<typeof tachoFileDetail>;

export const tachoFileList = answer({ files: z.array(tachoFile), ...paged }).meta({
  id: 'TachoFileList',
});
export type TachoFileList = z.infer<typeof tachoFileList>;

export const tachoFileQuery = pageQuery
  .extend({
    kind: z.enum(TACHO_FILE_KINDS).optional(),
    matched: z
      .enum(['true', 'false'])
      .optional()
      .describe('`false` is the queue of files waiting for a person to say whose they are.'),
    vehicleId: z.string().optional(),
    driverId: z.string().optional(),
  })
  .meta({ id: 'TachoFileQuery' });

export const tachoUploadQuery = z
  .object({ name: z.string().optional().describe('The file name, kept for the person only.') })
  .meta({ id: 'TachoUploadQuery' });

/// A VU file is given a vehicle, a card file a driver: the card's number becomes one of the
/// driver's idents, so the next file of that card matches on its own.
export const tachoAssignBody = z
  .object({ vehicleId: z.string().optional(), driverId: z.string().optional() })
  .meta({ id: 'TachoAssignBody' });
export type TachoAssignBody = z.infer<typeof tachoAssignBody>;

/// The files a control or an auditor asks for: everything whose days overlap the period. With
/// `driverId` alone it is that driver's own copy (165/2014 Art. 33(2)).
export const tachoExportQuery = z
  .object({
    from: isoDay,
    to: isoDay,
    vehicleId: z.string().optional(),
    driverId: z.string().optional(),
  })
  .meta({ id: 'TachoExportQuery' });

const refused = { 401: apiError, 403: apiError };

export const TACHO_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/tacho/files',
    summary: 'Tachograph files, newest received first.',
    action: 'tacho.read',
    query: tachoFileQuery,
    answers: { 200: tachoFileList, 400: apiError, ...refused },
  },
  {
    /**
     * The body is the file itself. A file already here answers 200 with the row it has; a file
     * that cannot be read is still kept, as `damaged`, because it may be the only copy.
     */
    method: 'post',
    path: '/v1/tacho/files',
    summary: 'One DDD file in, read, checked and matched. 200 when it was already here.',
    action: 'tacho.upload',
    query: tachoUploadQuery,
    body: bytes,
    answers: {
      200: tachoFile,
      201: tachoFile,
      400: apiError,
      ...refused,
      413: apiError,
      500: apiError,
    },
  },
  {
    method: 'get',
    path: '/v1/tacho/files/{id}',
    summary: 'One tachograph file and what reading it left to say.',
    action: 'tacho.read',
    answers: { 200: tachoFileDetail, ...refused, 404: apiError, 413: apiError },
  },
  {
    method: 'patch',
    path: '/v1/tacho/files/{id}',
    summary: 'Says whose a file is: a vehicle for a VU file, a driver for a card file.',
    action: 'tacho.upload',
    body: tachoAssignBody,
    answers: {
      200: tachoFile,
      400: apiError,
      ...refused,
      404: apiError,
      413: apiError,
      500: apiError,
    },
  },
  {
    method: 'get',
    path: '/v1/tacho/files/{id}/original',
    summary: 'The file byte for byte, as it was received.',
    action: 'tacho.read',
    kind: 'file',
    serves: 'the original DDD file',
    answers: { 200: bytes, ...refused, 404: apiError, 410: apiError, 413: apiError, 500: apiError },
  },
  {
    /**
     * Each original under `<M|C>_<VIN or card>_<downloaded>.ddd`, the name tachograph software
     * reads, and MISSING.txt: the days of the period no file covers for each tracked vehicle and
     * driver in scope, and any original the disk does not hold.
     */
    method: 'get',
    path: '/v1/tacho/export',
    summary: 'The originals overlapping a period as one zip, with a list of what is missing.',
    action: 'tacho.export',
    query: tachoExportQuery,
    kind: 'file',
    serves: 'application/zip',
    answers: { 200: bytes, 400: apiError, ...refused, 413: apiError, 500: apiError },
  },
];
