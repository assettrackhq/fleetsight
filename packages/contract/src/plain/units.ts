// The units the platform counts in, written once so no file on either side multiplies them again.
// Arithmetic, not configuration: an hour is an hour on every install.

export const SECOND_MS = 1_000;
export const MINUTE_MS = 60 * SECOND_MS;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

export const MINUTE_S = 60;
export const HOUR_S = 60 * MINUTE_S;
export const DAY_S = 24 * HOUR_S;
export const MINUTES_PER_DAY = 24 * 60;

export const METRES_PER_KM = 1_000;
export const GRAMS_PER_KG = 1_000;
/** The decimal kilobyte a size limit is told in. */
export const BYTES_PER_KB = 1_000;
