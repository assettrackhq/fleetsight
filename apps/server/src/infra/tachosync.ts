// Teltonika TachoSync's REST API, as far as the import needs it. Built from the published OpenAPI
// document (api.tacho.teltonika.lt/swagger/v1/swagger.json), not yet from a live account.
import { env } from '../config/env.js';
import { limits } from '../config/limits.js';

export type RemoteKind = 'driver' | 'vehicle';

export type RemoteCompany = { id: string; name: string; parentId: string | null };

export type RemoteFile = {
  id: string;
  fileName: string | null;
  downloadTime: string | null;
  companyId: string | null;
};

export type RemotePage = { items: RemoteFile[]; hasNext: boolean; totalPages: number };

/** `status` is TachoSync's answer, or null when it never answered. */
export class TachoSyncError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
  }
}

const PATHS: Record<RemoteKind, string> = {
  driver: '/v1/DriverFiles',
  vehicle: '/v1/VehicleFiles',
};

const retryable = (status: number) => status === 429 || status >= 500;
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/// TachoSync's errors are `{ statusCode, message, entries: [{ message, field }] }`.
async function said(res: Response): Promise<string> {
  const text = await res.text().catch(() => '');
  try {
    const body = JSON.parse(text) as { message?: unknown; entries?: { message?: unknown }[] };
    const parts = [body.message, ...(body.entries ?? []).map((e) => e.message)].filter(
      (p): p is string => typeof p === 'string' && p.trim() !== '',
    );
    if (parts.length) return parts.join('; ');
  } catch {}
  return `TachoSync answered ${res.status}`;
}

async function call(apiKey: string, path: string, query: URLSearchParams): Promise<Response> {
  const { attempts, backoff, deadline } = limits.tachoSync;
  const url = `${env.tachoSyncUrl}${path}?${query}`;
  let last: TachoSyncError = new TachoSyncError('TachoSync was not asked', null);
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) await pause(backoff * 2 ** (attempt - 1));
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { 'X-Api-Key': apiKey },
        signal: AbortSignal.timeout(deadline),
      });
    } catch {
      last = new TachoSyncError('TachoSync could not be reached', null);
      continue;
    }
    if (res.ok) return res;
    last = new TachoSyncError(await said(res), res.status);
    if (!retryable(res.status)) break;
  }
  throw last;
}

const str = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);

function flatten(node: unknown, parentId: string | null, into: RemoteCompany[]) {
  if (!node || typeof node !== 'object') return;
  const n = node as { id?: unknown; name?: unknown; childCompanies?: unknown };
  const id = str(n.id);
  if (!id) return;
  into.push({ id, name: str(n.name) ?? id, parentId });
  if (Array.isArray(n.childCompanies)) for (const c of n.childCompanies) flatten(c, id, into);
}

/** The company the key belongs to and every company under it. */
export async function remoteCompanies(apiKey: string): Promise<RemoteCompany[]> {
  const res = await call(apiKey, '/v1/Companies', new URLSearchParams());
  const body = (await res.json()) as unknown;
  const out: RemoteCompany[] = [];
  for (const root of Array.isArray(body) ? body : [body]) flatten(root, null, out);
  return out;
}

export async function remoteFiles(
  apiKey: string,
  kind: RemoteKind,
  q: { companyId: string; from: Date; to: Date; page: number },
): Promise<RemotePage> {
  const query = new URLSearchParams({
    PageNumber: String(q.page),
    PageSize: String(limits.tachoSync.pageSize),
    From: q.from.toISOString(),
    To: q.to.toISOString(),
    CompanyId: q.companyId,
  });
  const res = await call(apiKey, PATHS[kind], query);
  const body = (await res.json()) as {
    items?: unknown[] | null;
    hasNext?: unknown;
    totalPages?: unknown;
  };
  const items = (body.items ?? []).flatMap((raw): RemoteFile[] => {
    const i = raw as {
      id?: unknown;
      fileName?: unknown;
      downloadTime?: unknown;
      company?: unknown;
    };
    const id = i.id === undefined || i.id === null ? null : String(i.id);
    if (!id) return [];
    const company = (i.company ?? null) as { id?: unknown } | null;
    return [
      {
        id,
        fileName: str(i.fileName),
        downloadTime: str(i.downloadTime),
        companyId: str(company?.id),
      },
    ];
  });
  return {
    items,
    hasNext: body.hasNext === true,
    totalPages: typeof body.totalPages === 'number' ? body.totalPages : 0,
  };
}

/**
 * One file by its id: one id answers the file itself, several a zip, so files are asked for one at
 * a time. A body shorter than its Content-Length, or over the upload limit, is refused rather than
 * kept as a damaged download.
 */

/// Read a chunk at a time and stopped past the limit: an answer without a length, or one that lies
/// about it, would otherwise be held whole in memory before its size is known.
async function capped(res: Response): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for await (const chunk of res.body ?? []) {
      size += chunk.byteLength;
      if (size > limits.tacho.fileBytes) {
        throw new TachoSyncError('the file is over the upload limit', res.status);
      }
      chunks.push(chunk);
    }
  } catch (e) {
    if (e instanceof TachoSyncError) throw e;
    throw new TachoSyncError('the download was cut off', null);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

export async function remoteDownload(
  apiKey: string,
  kind: RemoteKind,
  id: string,
): Promise<Uint8Array> {
  const res = await call(apiKey, `${PATHS[kind]}/Download`, new URLSearchParams({ Ids: id }));
  const declared = Number(res.headers.get('content-length') ?? Number.NaN);
  if (declared > limits.tacho.fileBytes)
    throw new TachoSyncError('the file is over the upload limit', res.status);
  if (res.headers.get('content-type')?.includes('zip'))
    throw new TachoSyncError('TachoSync answered a zip for one file', res.status);
  const bytes = await capped(res);
  if (Number.isFinite(declared) && declared !== bytes.byteLength)
    throw new TachoSyncError(
      `the download stopped at ${bytes.byteLength} of ${declared} bytes`,
      null,
    );
  if (bytes.byteLength === 0) throw new TachoSyncError('the download is empty', res.status);
  return bytes;
}
