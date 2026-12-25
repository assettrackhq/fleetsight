// Telemetry and event evidence share one bounded, ordered page and one exclusive cursor.
import { compareMoments, type Moment, type MomentBound, momentAt } from './along.js';
import type { CapturedInput } from './capturedInputs.js';
import { capturedForward, capturedPage } from './capturedPage.js';
import { type PageReader, readPage, readRows } from './lookBack.js';

type Page = { ident: string; before: MomentBound | null; captured?: boolean };

/** Newest moments before the cursor, newest first. Events never become telemetry rows. */
export const readMoments = (units: Page[], size: number, fixed = false) =>
  page(withEvidence(units), size, false, fixed);

/** Oldest moments after the cursor, oldest first, for replay. */
export const forwardMoments = (units: Page[], size: number): Promise<Map<string, Moment[]>> =>
  page(
    units.map((u) => ({ ...u, captured: u.captured ?? true })),
    size,
    true,
    false,
  );

/** A caller-supplied telemetry reader keeps its seam and instrumentation; evidence is extra. */
export const momentReader =
  (read: PageReader): PageReader =>
  async (units, size, fixed = false) => {
    // A caller that requested no evidence keeps the telemetry function it supplied: its seam,
    // instrumentation and read count are unchanged. A telemetry cursor is just its timestamp here.
    if (fixed || units.length === 0 || units.every((u) => u.captured !== true))
      return read(
        units.map((u) => ({ ...u, before: u.before === null ? null : momentAt(u.before) })),
        size,
        fixed,
      );
    // Null remains the unbounded latest page. A raw Date stays a strict timestamp boundary;
    // an emitted event cursor additionally carries its id, unlike a completed telemetry row.
    return page(withEvidence(units), size, false, fixed);
  };

function withEvidence(units: Page[]): Page[] {
  return units.map((u) => ({
    ...u,
    captured: u.captured ?? true,
  }));
}

async function page(
  units: Page[],
  size: number,
  forward: boolean,
  fixed: boolean,
): Promise<Map<string, Moment[]>> {
  if (fixed || units.every((u) => u.captured !== true)) {
    const telemetryUnits = units.map((u) => ({ ident: u.ident, bound: momentAt(u.before) }));
    return forward ? readRows(telemetryUnits, size, true, fixed) : readPage(units, size, fixed);
  }
  const [rows, events] = await Promise.all([
    forward
      ? readRows(
          units.map((u) => ({ ident: u.ident, bound: momentAt(u.before) })),
          size,
          true,
          fixed,
        )
      : readRows(
          units.map((u) => ({
            ident: u.ident,
            bound: momentAt(u.before),
            // A bare timestamp or previous-telemetry cursor is past that telemetry. On an event
            // cursor it still follows any earlier event siblings in the backwards page.
            inclusive:
              u.before !== null && !(u.before instanceof Date) && u.before.captured !== null,
          })),
          size,
          false,
          fixed,
        ),
    forward
      ? capturedForward(
          units.filter((u) => u.captured === true),
          size,
        )
      : capturedPage(
          units.filter((u) => u.captured === true),
          size,
        ),
  ]);
  return merge(units, size, forward, rows, events);
}

function merge(
  units: Page[],
  size: number,
  forward: boolean,
  rows: Map<string, Moment[]>,
  events: Map<string, CapturedInput[]>,
): Map<string, Moment[]> {
  const out = new Map<string, Moment[]>();
  for (const u of units) {
    const page: Moment[] = [...(rows.get(u.ident) ?? []), ...(events.get(u.ident) ?? [])];
    page.sort((a, b) => compareMoments(a, b) * (forward ? 1 : -1));
    out.set(u.ident, page.slice(0, size));
  }
  return out;
}
