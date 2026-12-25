// Event-origin state is a moment with no telemetry columns, subject to the same page cursor.
import { limits } from '../../config/limits.js';
import type { MomentBound } from './along.js';
import { type CapturedInput, capturedInputs } from './capturedInputs.js';

/** The same exclusive back-page bound as `readPage`, with an unbounded latest page. */
export async function capturedPage(
  units: { ident: string; before?: MomentBound | null }[],
  size = limits.sensors.evaluateMessages,
): Promise<Map<string, CapturedInput[]>> {
  return capturedInputs(
    units.map((u) => ({
      ident: u.ident,
      from: new Date(0),
      to: u.before instanceof Date ? u.before : (u.before?.at ?? new Date(0)),
      before: u.before,
      limit: size,
      forward: false,
    })),
  );
}

/** The exclusive after cursor of a forward replay page; its first page has no lower bound. */
export async function capturedForward(
  units: { ident: string; before?: MomentBound | null }[],
  size: number,
): Promise<Map<string, CapturedInput[]>> {
  return capturedInputs(
    units.map((u) => ({
      ident: u.ident,
      from: u.before instanceof Date ? u.before : (u.before?.at ?? new Date(0)),
      to: new Date('9999-12-31T23:59:59.999Z'),
      before: u.before,
      limit: size,
      forward: true,
      exclusiveFrom: u.before !== null && u.before !== undefined,
    })),
  );
}

/** Stored event moments for replay or export. None supplies coordinates or unrelated telemetry. */
export async function capturedWindow(
  ident: string,
  from: Date,
  to: Date,
  size: number,
  receivedBefore?: Date,
  enabled = true,
): ReturnType<typeof capturedInputs> {
  if (!enabled) return Promise.resolve(new Map());
  return capturedInputs([
    {
      ident,
      from,
      to,
      receivedBefore,
      limit: size,
      forward: true,
    },
  ]);
}
