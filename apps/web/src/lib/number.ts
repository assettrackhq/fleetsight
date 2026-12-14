// A number as a person types it into a row, where a comma is as good as a point.

/**
 * A number, or null for an empty or unreadable cell. A comma is a decimal point unless `comma` is
 * false, for a paste whose cells the comma splits.
 */
export function numberOf(text: string, comma = true): number | null {
  const t = comma ? text.trim().replace(',', '.') : text.trim();
  const n = Number(t);
  return t && Number.isFinite(n) ? n : null;
}

/** A bound as typed: empty is none, and text that is not a number keeps the saved bound. */
export const boundOf = (text: string, saved: number | null) =>
  text.trim() ? (numberOf(text) ?? saved) : null;
