// Moments cross the plain SQL here as epoch milliseconds, the number the engine counts in.
import { SECOND_MS } from '@fleetsight-core/contract';

/** A timestamp column read out as epoch ms. */
export const ms = (column: string) => `(extract(epoch from ${column}) * ${SECOND_MS})::float8`;

/** The numbered parameter, given in epoch ms, as a timestamp. */
export const at = (param: number) => `to_timestamp($${param}::float8 / ${SECOND_MS})`;
