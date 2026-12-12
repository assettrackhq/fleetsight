import type { SQL } from 'drizzle-orm';
import { limits } from '../config/limits.js';
import { changed, db } from './client.js';

/// Deletes a bite at a time until one comes up short, and says how many rows went: one statement
/// over a long outage's worth of rows would hold the one writable connection for the whole delete.
/// `statement` takes the bite size as its limit. Lives apart from client.ts because limits reads
/// the environment, and the test setup imports the client before a test sets its own.
export async function deleteInBites(statement: (bite: number) => SQL): Promise<number> {
  const bite = limits.retention.batch;
  let deleted = 0;
  for (;;) {
    const n = changed(await db.execute(statement(bite)));
    deleted += n;
    if (n < bite) return deleted;
  }
}
