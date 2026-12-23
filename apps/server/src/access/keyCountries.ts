// The countries a key has been used from, and the notices its owner is still owed about new ones. Both
// are on the key row, so the request log's retention cannot make an old country new again.

import { and, eq, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { type ApiKey, apiKey, user } from '../db/schema.js';
import { failed } from '../infra/log.js';

/**
 * Remembers where a key was used from, and owes its owner a notice unless it is the key's first
 * country. One statement that asks again whether the country is there, so of racing requests one
 * claims it. Never throws: a request is not refused because its country could not be written down.
 */
export async function noteCountry(
  key: Pick<ApiKey, 'id' | 'countriesSeen'>,
  country: string | null,
): Promise<void> {
  if (!country || key.countriesSeen.includes(country)) return;
  const seen = JSON.stringify([country]);
  const due = JSON.stringify([{ country, at: new Date().toISOString() }]);
  try {
    await db
      .update(apiKey)
      .set({
        countriesSeen: sql`${apiKey.countriesSeen} || ${seen}::jsonb`,
        noticesDue: sql`case when ${apiKey.countriesSeen} = '[]'::jsonb then ${apiKey.noticesDue}
          else ${apiKey.noticesDue} || ${due}::jsonb end`,
      })
      .where(and(eq(apiKey.id, key.id), sql`not ${apiKey.countriesSeen} @> ${seen}::jsonb`));
  } catch (err) {
    failed('api key country', err, { key: key.id });
  }
}

export interface CountryNotice {
  keyId: string;
  keyName: string;
  /** Null when the key has no owner left to tell. */
  email: string | null;
  country: string;
  at: Date;
}

/** Every notice still owed, oldest first. */
export async function countryNotices(): Promise<CountryNotice[]> {
  const rows = await db
    .select({
      keyId: apiKey.id,
      keyName: apiKey.name,
      due: apiKey.noticesDue,
      email: user.email,
    })
    .from(apiKey)
    .leftJoin(user, and(eq(user.id, apiKey.ownerUserId), eq(user.orgId, apiKey.orgId)))
    .where(sql`${apiKey.noticesDue} <> '[]'::jsonb`);
  return rows
    .flatMap(({ due, ...key }) =>
      due.map(({ country, at }) => ({ ...key, country, at: new Date(at) })),
    )
    .sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** Takes one notice off its key and leaves the others, one added meanwhile included. */
export async function settleNotice({ keyId, country }: CountryNotice): Promise<void> {
  await db
    .update(apiKey)
    .set({
      noticesDue: sql`(select coalesce(jsonb_agg(one), '[]'::jsonb)
        from jsonb_array_elements(${apiKey.noticesDue}) one where one->>'country' <> ${country})`,
    })
    .where(eq(apiKey.id, keyId));
}
