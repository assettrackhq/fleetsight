// Where each unit's last sensor span for the engine ended, per path: the memory `engineInputs` in
// the ingest module carries prev() on from. One process feeds the engine (ruled), so this is the only
// memory; were there more, each reads strictly after its own and a span too far behind it is read in
// pages, so a stale memory costs a look back, never a wrong value or an unbounded read.
import type { EvalState, SensorValue } from '../../domain/sensors/index.js';

export interface Span {
  /// The recompute's ask, or `live`.
  thread: string;
  /// The sensors the span was evaluated with.
  set: string;
  after: Date;
  values: Map<string, SensorValue>;
  state: EvalState;
}

export type SpanPath = 'live' | 'replay' | 'heard';

export const spans = new Map<string, Span>();

export const spanKey = (vehicleId: string, path: SpanPath) => `${vehicleId}\u0000${path}`;

/** A unit's memory on one path, or on all. */
export function forgetSpans(vehicleId: string, path?: SpanPath): void {
  for (const one of path ? [path] : (['live', 'replay', 'heard'] as const))
    spans.delete(spanKey(vehicleId, one));
}

/** Both of a recompute's memories: the placed fixes and the heard messages. */
export function forgetReplaySpans(vehicleId: string): void {
  forgetSpans(vehicleId, 'replay');
  forgetSpans(vehicleId, 'heard');
}
