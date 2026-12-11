// The inputs the domain calls take, and the Actor they are told about.
// Permissive where the handlers are permissive: a tighter field here would be a behaviour change.
import { CARD_STATUS, type CardStatus } from '@fleetsight-core/contract';
import { z } from 'zod';

/// Who is asking. A person today, an API key tomorrow, which is why the caller passes it in
/// instead of the domain reading a Hono context it will not have.
export interface Actor {
  id: string | null;
  name: string;
}

/// The four states a card moves through, named by the contract so the console, the agent tools and
/// this layer cannot drift apart. A query naming anything else filters nothing rather than erroring:
/// the console builds these links itself, so a bad one is a bug there.
export { CARD_STATUS, type CardStatus };

/// The board's query string as Hono hands it over: keys and values are strings, and an unknown key
/// is ignored by the filters rather than refused.
export type EventSearch = Record<string, string | undefined>;

/**
 * A review patch, and the one input worth a schema: a status outside the four is the single thing
 * this layer refuses outright. The contract names the body a client should send, with the other two
 * fields typed; this schema stays looser about them, because the handler only ever copied them and
 * checking them here would start rejecting what it accepted.
 */
export const eventReview = z.object({
  status: z.enum(CARD_STATUS).optional(),
  assigneeId: z.unknown().optional(),
  outcome: z.unknown().optional(),
});
export type EventReview = z.infer<typeof eventReview>;

/**
 * A pull request's body, unchecked on purpose: every field is checked in handler order by
 * `requestFootage`, because the refusals depend on each other — a bad vehicle outranks a bad
 * channel, and a schema here would answer the wrong one of the five messages first.
 */
export type FootageRequest = {
  vehicleId?: unknown;
  channels?: unknown;
  from?: unknown;
  to?: unknown;
  mode?: unknown;
  quality?: unknown;
  /// Asks for a card on the board as well, at `at`, which the pulled files land on.
  card?: unknown;
};

/// The only field a share takes is a day count, coerced with `Number()`, which accepts more than a
/// number would: the handler takes whatever arrived and the domain decides.
export type ClipShare = {
  days?: unknown;
  until?: unknown;
  ids?: unknown;
  map?: unknown;
  sensors?: unknown;
};
