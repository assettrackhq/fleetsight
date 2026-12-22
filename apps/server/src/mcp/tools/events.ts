import { limits } from '../../config/limits.js';
import { eventDetail, fleetDigest, searchEvents } from '../../domain/events/index.js';
import { installZone } from '../../domain/settings/index.js';
import { pick, READ, type ToolShape } from '../shapes.js';
import { fail, ok, page, window } from '../wire.js';
import { schemas } from './schemas.js';

export const EVENT_READS: Record<string, ToolShape> = {
  list_events: {
    title: 'List the cards',
    input: schemas.list_events,
    annotations: READ,
    run: async (input) => {
      const asked = window(input.cursor as string | undefined, input.limit as number);
      const offset = asked.offset;
      /// Held to the board's own cap before it becomes a page number: a page counted in 500s that
      /// the domain answers in 200s turns offset 200 back into page one.
      const limit = Math.min(asked.limit, limits.pages.events.most);
      /// The domain takes the board's own query string, so the numbers here become the strings the
      /// console sends: one filter implementation, not a second one that drifts from it.
      const found = await searchEvents(
        {
          from: input.from as string | undefined,
          to: input.to as string | undefined,
          type: input.type as string | undefined,
          unit: input.unit as string | undefined,
          units: input.units as string | undefined,
          groups: input.groups as string | undefined,
          assignee: input.assignee as string | undefined,
          severity: input.severity === undefined ? undefined : String(input.severity),
          review: input.review as string | undefined,
          q: input.q as string | undefined,
          page: String(Math.floor(offset / limit) + 1),
          pageSize: String(limit),
        },
        await installZone(),
      );
      /// What the domain really skipped, not what the caller asked to skip: a cursor built from the
      /// page it answered cannot walk past rows or repeat them.
      const skipped = (found.page - 1) * found.pageSize;
      /// On a live board a card landing mid-walk shifts the pages under the caller, so a page may
      /// repeat one card. A model that tracks ids can live with that; a model counting cannot.
      const rows = found.events.map((card) => pick(card, input.fields as string[]));
      return ok(
        `${found.total} card${found.total === 1 ? '' : 's'} match, ${rows.length} on this page.`,
        page(rows, found.total, skipped),
      );
    },
  },

  get_fleet_digest: {
    title: 'The morning digest',
    input: schemas.get_fleet_digest,
    annotations: READ,
    run: async (input) => {
      const digest = await fleetDigest(
        (input.days as number | undefined) ?? limits.digest.defaultDays,
      );
      const { fleet, attention } = digest;
      return ok(
        `${fleet.total} unit${fleet.total === 1 ? '' : 's'}: ${fleet.moving} moving, ${fleet.idle} idle, ${fleet.stopped} stopped, ${fleet.offline} off the air; ${attention.length} need attention.`,
        digest,
      );
    },
  },

  get_event: {
    title: 'Read one card',
    input: schemas.get_event,
    annotations: READ,
    run: async (input) => {
      const id = String(input.eventId ?? '');
      const found = await eventDetail(id);
      if (!found) {
        return fail(
          'not_found',
          `no card with id ${id}`,
          'Card ids come from `list_events`. An event nobody put on the board has no card to read.',
        );
      }
      const clips = found.media.length;
      return ok(
        `${found.event.type} on ${found.vehicleName ?? 'an unclaimed camera'}, ${found.event.reviewStatus}, ${clips} clip${clips === 1 ? '' : 's'}.`,
        found,
      );
    },
  },
};
