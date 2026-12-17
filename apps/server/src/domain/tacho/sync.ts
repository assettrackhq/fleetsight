// The TachoSync import: one linked company per organisation, its remote downloads pulled into the
// archive as if uploaded, each remote id once.
import type { TachoSyncCompany, TachoSyncState } from '@fleetsight/contract';
import { and, count, eq, isNotNull } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { limits } from '../../config/limits.js';
import { DAY_MS } from '../../config/time.js';
import { db } from '../../db/client.js';
import { currentOrg } from '../../db/org.js';
import { tachoSync, tachoSyncSeen } from '../../db/schema.js';
import { log } from '../../infra/log.js';
import { canSeal, seal, unseal } from '../../infra/sealed.js';
import {
  type RemoteKind,
  remoteCompanies,
  remoteDownload,
  remoteFiles,
  TachoSyncError,
} from '../../infra/tachosync.js';
import { intake } from './files.js';

export type SyncRefusal = { error: string; status: 400 | 502 };

const KINDS: RemoteKind[] = ['driver', 'vehicle'];

const sealContext = () => `tachosync:${currentOrg()}`;

function refusal(e: unknown): SyncRefusal {
  if (!(e instanceof TachoSyncError)) throw e;
  if (e.status === 401 || e.status === 403)
    return { error: 'TachoSync refused this API key', status: 400 };
  if (e.status !== null && e.status < 500 && e.status !== 429)
    return { error: e.message, status: 400 };
  return { error: e.message, status: 502 };
}

const reason = (e: unknown) =>
  e instanceof TachoSyncError ? refusal(e).error : e instanceof Error ? e.message : String(e);

/** The first failure, and how many more there were: enough to say where to look. */
function summary(failures: string[]): string | null {
  const [first] = failures;
  if (first === undefined) return null;
  const more = failures.length - 1;
  return first.slice(0, limits.text.errorExcerpt) + (more > 0 ? ` (and ${more} more)` : '');
}

const offline = (): SyncRefusal | null =>
  env.tachoSyncUrl ? null : { error: 'TachoSync is switched off on this install', status: 502 };

export async function syncState(): Promise<TachoSyncState> {
  const [link] = await db.select().from(tachoSync);
  const [seen] = await db
    .select({ n: count() })
    .from(tachoSyncSeen)
    .where(isNotNull(tachoSyncSeen.fileId));
  return {
    configured: Boolean(link),
    company: link ? { id: link.companyId, name: link.companyName } : null,
    canStore: canSeal(),
    checkpoint: link?.checkpoint?.toISOString() ?? null,
    lastRunAt: link?.lastRunAt?.toISOString() ?? null,
    lastError: link?.lastError ?? null,
    imported: seen?.n ?? 0,
  };
}

export async function syncCompanies(
  apiKey: string,
): Promise<{ companies: TachoSyncCompany[] } | SyncRefusal> {
  const off = offline();
  if (off) return off;
  try {
    return { companies: await remoteCompanies(apiKey) };
  } catch (e) {
    return refusal(e);
  }
}

/** Replaces any earlier link; the seen ids of an earlier company go with it. */
export async function linkSync(
  apiKey: string,
  companyId: string,
): Promise<TachoSyncState | SyncRefusal | { error: string; status: 409 }> {
  if (!canSeal())
    return { error: 'set FS_SECRET_KEY on this install to store a TachoSync key', status: 409 };
  const found = await syncCompanies(apiKey);
  if ('error' in found) return found;
  const company = found.companies.find((c) => c.id === companyId);
  if (!company) return { error: 'this API key does not reach that company', status: 400 };
  const sealed = seal(apiKey, sealContext());
  await db.transaction(async (tx) => {
    const [earlier] = await tx.select({ companyId: tachoSync.companyId }).from(tachoSync);
    if (earlier && earlier.companyId !== companyId) await tx.delete(tachoSyncSeen);
    const row = { companyId, companyName: company.name, apiKey: sealed };
    await tx
      .insert(tachoSync)
      .values(row)
      .onConflictDoUpdate({
        target: tachoSync.orgId,
        set: {
          ...row,
          linkedAt: new Date(),
          lastError: null,
          ...(earlier?.companyId === companyId ? {} : { checkpoint: null, lastRunAt: null }),
        },
      });
  });
  return syncState();
}

export async function unlinkSync(): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.delete(tachoSyncSeen);
    const gone = await tx.delete(tachoSync).returning({ orgId: tachoSync.orgId });
    return gone.length > 0;
  });
}

const seenBefore = async (kind: RemoteKind, remoteId: string) =>
  (
    await db
      .select({ id: tachoSyncSeen.remoteId })
      .from(tachoSyncSeen)
      .where(and(eq(tachoSyncSeen.kind, kind), eq(tachoSyncSeen.remoteId, remoteId)))
  ).length > 0;

/**
 * One pass over the window since the checkpoint, less the overlap. A file that fails is not marked
 * seen and holds the checkpoint where it was, so the next sweep asks for it again; the others are
 * kept as they arrive. Says why it did not run when the import is switched off or nothing is linked,
 * decided where it decided not to run rather than asked again after.
 */
export async function syncOnce(
  now = new Date(),
): Promise<TachoSyncState | { skipped: 'offline' | 'unlinked' }> {
  const [link] = await db.select().from(tachoSync);
  if (!link) return { skipped: 'unlinked' };
  if (offline()) return { skipped: 'offline' };
  const failures: string[] = [];
  const from = link.checkpoint
    ? new Date(link.checkpoint.getTime() - limits.tachoSync.overlap)
    : new Date(now.getTime() - limits.tachoSync.backfillDays * DAY_MS);
  let apiKey: string | null = null;
  try {
    apiKey = unseal(link.apiKey, sealContext());
  } catch {
    failures.push('the stored key cannot be opened: FS_SECRET_KEY changed; link TachoSync again');
  }
  for (const kind of apiKey ? KINDS : []) {
    try {
      await pullKind(apiKey as string, kind, link.companyId, { from, to: now }, failures);
    } catch (e) {
      failures.push(`${kind} files: ${reason(e)}`);
    }
  }
  if (failures.length) log.warn({ failures }, 'TachoSync import left files behind');
  await db
    .update(tachoSync)
    .set({
      lastRunAt: now,
      lastError: summary(failures),
      ...(failures.length ? {} : { checkpoint: now }),
    })
    .where(eq(tachoSync.companyId, link.companyId));
  return syncState();
}

async function pullKind(
  apiKey: string,
  kind: RemoteKind,
  companyId: string,
  window: { from: Date; to: Date },
  failures: string[],
) {
  for (let page = 1; ; page++) {
    const got = await remoteFiles(apiKey, kind, { companyId, ...window, page });
    for (const item of got.items) {
      // CompanyId is asked for; whether TachoSync then also answers its child companies is not
      // documented, and a child company is not what was linked.
      if (item.companyId && item.companyId !== companyId) continue;
      if (await seenBefore(kind, item.id)) continue;
      try {
        const bytes = await remoteDownload(apiKey, kind, item.id);
        const { file } = await intake(bytes, { fileName: item.fileName, source: 'tachosync' });
        await db
          .insert(tachoSyncSeen)
          .values({ kind, remoteId: item.id, fileId: file.id })
          .onConflictDoNothing();
      } catch (e) {
        failures.push(`${item.fileName ?? item.id}: ${reason(e)}`);
      }
    }
    if (!got.hasNext || page >= got.totalPages) return;
  }
}
