// The request log of API keys: its one writer, the page the console reads and the retention cut.

import type { ApiResult } from '@routly/contract';
import { and, count, desc, eq, gte, lt, type SQL, sql } from 'drizzle-orm';
import { deleteInBites } from '../../db/bites.js';
import { columns, db } from '../../db/client.js';
import { apiKey, apiRequest } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { periodOf } from './period.js';

export interface RequestRow {
  keyId: string;
  ownerId: string | null;
  ownerName: string;
  name: string;
  result: ApiResult;
  code: string | null;
  ms: number;
  ip: string;
  country: string | null;
  userAgent: string;
}

export async function writeRequests(rows: RequestRow[]): Promise<void> {
  if (rows.length === 0) return;
  const at = new Date();
  await db.insert(apiRequest).values(rows.map((row) => ({ ...row, id: newId(), at })));
}

export interface RequestFilter {
  key?: string;
  result?: ApiResult;
  /// Days in the zone the list is asked in, `to` included, or instants.
  from?: string;
  to?: string;
  page: number;
  pageSize: number;
}

export async function listRequests(filter: RequestFilter, zone: string) {
  const where: SQL[] = [];
  if (filter.key) where.push(eq(apiRequest.keyId, filter.key));
  if (filter.result) where.push(eq(apiRequest.result, filter.result));
  const { from, to } = periodOf(filter.from, filter.to, zone);
  if (from) where.push(gte(apiRequest.at, from));
  if (to) where.push(lt(apiRequest.at, to));
  const clause = where.length ? and(...where) : undefined;

  const total = (await db.select({ n: count() }).from(apiRequest).where(clause))[0]?.n ?? 0;
  const rows = await db
    .select({ row: columns(apiRequest), keyName: apiKey.name })
    .from(apiRequest)
    .leftJoin(apiKey, eq(apiKey.id, apiRequest.keyId))
    .where(clause)
    .orderBy(desc(apiRequest.at), desc(apiRequest.id))
    .limit(filter.pageSize)
    .offset((filter.page - 1) * filter.pageSize);
  return { rows: rows.map(({ row, keyName }) => ({ ...row, keyName: keyName ?? '' })), total };
}

export const dropRequestsBefore = (cut: Date): Promise<number> =>
  deleteInBites(
    (bite) => sql`
      delete from ${apiRequest} where ${apiRequest.id} in (
        select id from ${apiRequest} where ${lt(apiRequest.at, cut)} limit ${bite}
      )`,
  );
