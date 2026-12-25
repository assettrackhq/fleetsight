import type { AlertEdge } from '@routly/contract';
import type { Transition } from '../../adapters/engine/index.js';

/// A start or an end to write: an engine transition, or a moment shaped as one. A moment brings its
/// own `trigger` and, when the server learned of it later than it happened, when it was `heard`.
export type Firing = {
  t: Pick<Transition, 'id' | 'type' | 'vehicleId' | 'timestamp' | 'data'> & {
    lat?: number | null;
    lon?: number | null;
  };
  alertId: string;
  edge: AlertEdge;
  trigger?: Record<string, unknown>;
  heard?: Date;
  /// What pairs a camera end with its start: the same reason and channel. Not the onset, which an
  /// offline notice moves while the unit stays offline.
  pairs?: { reason: string; channel: number | null };
  /// The zone a zone trigger's firing was for: its id inside, none outside; `zone` is its name.
  place?: { zoneId: string | null; zone: string };
  /// What a firing was made from when that can make a late firing pull: a transition's telemetry
  /// row at its moment, or the event row itself. Absent for camera and connection moments.
  origin?: { kind: 'transition' } | { kind: 'event'; eventId: string };
};
