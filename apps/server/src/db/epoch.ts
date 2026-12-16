// A timestamp as epoch milliseconds inside SQL, for a subquery the column's own mapping cannot reach.
import { SECOND_MS } from '@fleetsight-core/contract';
import { type SQL, type SQLWrapper, sql } from 'drizzle-orm';

const MS = sql.raw(String(SECOND_MS));

/** A moment as epoch ms, or an interval's length in ms. */
export const epochMs = (moment: SQLWrapper): SQL => sql`extract(epoch from ${moment}) * ${MS}`;
