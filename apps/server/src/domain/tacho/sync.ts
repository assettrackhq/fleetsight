// The TachoSync import: one linked company per organisation, its remote downloads pulled into the
// archive as if uploaded, each remote id once.
import type { TachoSyncCompany, TachoSyncState } from '@routly/contract';
import { and, count, eq, isNotNull } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { limits } from '../../config/limits.js';
import { DAY_MS } from '../../config/time.js';
import { db, detached, type Tx } from '../../db/client.js';
import { currentOrg, withOrg } from '../../db/org.js';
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
import { jobs } from '../../ports/index.js';
import { lockKey } from '../core/index.js';
import { lockLiveOrganization, organizationIsLive } from '../settings/index.js';
import { intake } from './files.js';

export type SyncRefusal = { error: string; status: 400 | 502 };

export const TACHO_SYNC_JOB = 'tachosync';

const KINDS: RemoteKind[] = ['driver', 'vehicle'];

type Link = typeof tachoSync.$inferSelect;
type LinkIdentity = Pick<Link, 'companyId' | 'apiKey' | 'linkedAt'>;

const sameLink = (left: LinkIdentity, right: LinkIdentity) =>
  left.companyId === right.companyId &&
  left.apiKey === right.apiKey &&
  left.linkedAt.getTime() === right.linkedAt.getTime();

const sealContext = () => `tachosync:${currentOrg()}`;
/// One transaction-scoped lock per organization orders link changes, guarded imports and the pass's
/// final write. Where a writer also takes the organization row lock and the link row, it takes this
/// key first. Deletion needs no advisory lock: its `update` on the organization row waits for the
/// `key share` that guarded imports and final writes hold.
const syncKey = (org: string) => `tacho-sync:${org}`;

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
  const linked = await db.transaction(async (tx) => {
    await lockKey(syncKey(currentOrg()));
    // The remote lookup happened before this transaction. Hold a live organization until commit so
    // its link cannot land after a deletion that finished while the remote answer was in flight.
    if (!(await lockLiveOrganization(tx, 'key share'))) return false;
    const [earlier] = await tx
      .select({ companyId: tachoSync.companyId, linkedAt: tachoSync.linkedAt })
      .from(tachoSync);
    const sameCompany = earlier?.companyId === companyId;
    if (!sameCompany) await tx.delete(tachoSyncSeen);
    const row = { companyId, companyName: company.name, apiKey: sealed };
    /// Advances even when two replacements land in the same millisecond, so every pass's identity
    /// check sees the new link generation.
    const linkedAt = new Date(Math.max(Date.now(), (earlier?.linkedAt.getTime() ?? 0) + 1));
    await tx
      .insert(tachoSync)
      .values(row)
      .onConflictDoUpdate({
        target: tachoSync.orgId,
        set: {
          ...row,
          linkedAt,
          lastError: null,
          ...(sameCompany ? {} : { checkpoint: null, lastRunAt: null }),
        },
      });
    return true;
  });
  if (!linked) return { error: 'organization is already deleted', status: 409 };
  return syncState();
}

export async function unlinkSync(): Promise<boolean> {
  return db.transaction(async (tx) => {
    await lockKey(syncKey(currentOrg()));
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

const identity = {
  companyId: tachoSync.companyId,
  apiKey: tachoSync.apiKey,
  linkedAt: tachoSync.linkedAt,
};

/** Whether the row this pass started from is still linked, unchanged, under a live organization. */
async function stillCurrent(link: Link, org: string): Promise<boolean> {
  if (!(await organizationIsLive())) return false;
  const [now] = await db.select(identity).from(tachoSync).where(eq(tachoSync.orgId, org));
  return now !== undefined && sameLink(now, link);
}

/** Holds the link and organization the pass started from until the transaction ends. */
async function lockCurrentLink(tx: Tx, link: Link, org: string): Promise<boolean> {
  await lockKey(syncKey(org));
  if (!(await lockLiveOrganization(tx, 'key share'))) return false;
  const [now] = await tx
    .select(identity)
    .from(tachoSync)
    .where(eq(tachoSync.orgId, org))
    .for('update');
  return now !== undefined && sameLink(now, link);
}

/**
 * Starts one pass in the background, beside those of other organisations, and answers the state as
 * it stands now. With a pass of this organisation under way it starts none, unless that one turns
 * out to have ended without a result for the link as it is now: then one more follows it. Refuses
 * before starting when TachoSync is switched off or nothing is linked, so the route's answers stay
 * the same without waiting for the import.
 */
export async function startSync(
  now = new Date(),
): Promise<TachoSyncState | { skipped: 'offline' | 'unlinked' }> {
  // Read before the pass starts so a pass that finishes quickly still answers with the previous
  // result, and the console polls for the new lastRunAt instead of mistaking it for the start. Read
  // before `asked` too: a result saved between the two is new to the console, while the other way
  // round it would count as this start's and the console would wait for another that never comes.
  const before = await syncState();
  const asked = await lastPass();
  if (!asked) return { skipped: 'unlinked' };
  if (offline()) return { skipped: 'offline' };
  const org = currentOrg();
  const inOrg = (work: () => Promise<unknown>) => () => detached(() => withOrg(org, work));
  jobs().background(
    `${TACHO_SYNC_JOB}:${org}`,
    inOrg(() => syncOnce(now)),
    inOrg(async () => {
      const last = await lastPass();
      const served =
        last?.linkedAt.getTime() === asked.linkedAt.getTime() &&
        last.lastRunAt?.getTime() !== asked.lastRunAt?.getTime();
      if (!served) await syncOnce();
    }),
  );
  return before;
}

/** Which link is stored and when a pass last left a result on it. */
async function lastPass() {
  const [link] = await db
    .select({ linkedAt: tachoSync.linkedAt, lastRunAt: tachoSync.lastRunAt })
    .from(tachoSync);
  return link;
}

/**
 * One pass over the window since the checkpoint, less the overlap. A file that fails is not marked
 * seen and holds the checkpoint where it was, so the next sweep asks for it again; the others are
 * kept as they arrive. Says why it did not run when the import is switched off or nothing is linked,
 * decided where it decided not to run rather than asked again after. An unlinked, relinked or
 * deleted organization invalidates the pass: it stops before its next write and leaves no result.
 */
export async function syncOnce(
  now = new Date(),
): Promise<TachoSyncState | { skipped: 'offline' | 'unlinked' }> {
  const [link] = await db.select().from(tachoSync);
  if (!link) return { skipped: 'unlinked' };
  if (offline()) return { skipped: 'offline' };
  const org = currentOrg();
  const current = () => stillCurrent(link, org);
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
    if (!(await current())) return syncState();
    try {
      if (
        !(await pullKind(apiKey as string, kind, link, org, { from, to: now }, failures, current))
      ) {
        return syncState();
      }
    } catch (e) {
      if (!(await current())) return syncState();
      failures.push(`${kind} files: ${reason(e)}`);
    }
  }
  if (!(await current())) return syncState();
  const saved = await db.transaction(async (tx) => {
    if (!(await lockCurrentLink(tx, link, org))) return false;
    const updated = await tx
      .update(tachoSync)
      .set({
        lastRunAt: now,
        lastError: summary(failures),
        ...(failures.length ? {} : { checkpoint: now }),
      })
      .where(eq(tachoSync.orgId, org))
      .returning({ orgId: tachoSync.orgId });
    return updated.length > 0;
  });
  if (saved && failures.length) log.warn({ failures }, 'TachoSync import left files behind');
  return syncState();
}

async function pullKind(
  apiKey: string,
  kind: RemoteKind,
  link: Link,
  org: string,
  window: { from: Date; to: Date },
  failures: string[],
  current: () => Promise<boolean>,
): Promise<boolean> {
  const companyId = link.companyId;
  for (let page = 1; ; page++) {
    const got = await remoteFiles(apiKey, kind, { companyId, ...window, page });
    if (!(await current())) return false;
    for (const item of got.items) {
      // CompanyId is asked for; whether TachoSync then also answers its child companies is not
      // documented, and a child company is not what was linked.
      if (item.companyId && item.companyId !== companyId) continue;
      if (await seenBefore(kind, item.id)) continue;
      if (!(await current())) return false;
      try {
        const bytes = await remoteDownload(apiKey, kind, item.id);
        if (!(await current())) return false;
        const taken = await intake(
          bytes,
          { fileName: item.fileName, source: 'tachosync' },
          {
            guard: (tx) => lockCurrentLink(tx, link, org),
            record: async (tx, fileId) => {
              await tx
                .insert(tachoSyncSeen)
                .values({ kind, remoteId: item.id, fileId })
                .onConflictDoNothing();
            },
          },
        );
        if ('cancelled' in taken) return false;
      } catch (e) {
        if (!(await current())) return false;
        failures.push(`${item.fileName ?? item.id}: ${reason(e)}`);
      }
    }
    if (!got.hasNext || page >= got.totalPages) return true;
  }
}
