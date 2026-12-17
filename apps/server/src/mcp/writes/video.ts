import { PULL_MODES, QUALITIES } from '@fleetsight/contract';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { limits } from '../../config/limits.js';
import { MINUTE_MS } from '../../config/time.js';
import { CHANNELS_MAX } from '../../domain/fleet/index.js';
import { requestFootage, shareClip, shareRefusal } from '../../domain/media/index.js';
import { actorOf, audited } from '../caller.js';
import { noUnit } from '../common.js';
import { type ToolShape, WRITE } from '../shapes.js';
import { fail, ok } from '../wire.js';
import { idempotencyKey, once } from './shared.js';

export const VIDEO_WRITES: Record<string, ToolShape> = {
  request_footage: {
    title: 'Pull footage off a unit',
    /**
     * Not destructive and not idempotent: every call queues another pull over a link somebody pays
     * for by the megabyte, which is exactly why this one takes a key. Open world, because the pull
     * leaves this server for a camera that may be parked in a basement.
     */
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    input: {
      vehicleId: z.string().describe('The unit, from `list_units`.'),
      channels: z.array(z.number().int()).describe(`Camera channels, 1 to ${CHANNELS_MAX}.`),
      from: z
        .string()
        .describe(
          `Start of the window, ISO. ${limits.footage.longestPull / MINUTE_MS} minutes at the most in one pull.`,
        ),
      to: z.string().describe('End of the window, ISO.'),
      mode: z
        .enum(PULL_MODES)
        .optional()
        .describe('`now` wakes the link and costs data; `when_online` waits for wifi.'),
      quality: z
        .enum(QUALITIES)
        .optional()
        .describe(
          '`sd` (default) is the light sub stream; `hd` the main one, about five times the data.',
        ),
      idempotencyKey,
    },
    run: (input, caller) =>
      once('request_footage', caller, input, async () => {
        const made = await requestFootage(input, actorOf(caller));
        if (made === null) {
          return noUnit(String(input.vehicleId ?? ''));
        }
        /// A queued pull carries an `error` of its own — null until the camera gives one — so the
        /// refusal is told apart by the id a pull has and a refusal does not.
        if (!('id' in made)) {
          return fail(
            'bad_request',
            made.error,
            `A pull wants a unit, channels 1 to ${CHANNELS_MAX}, a window of ${limits.footage.longestPull / MINUTE_MS} minutes at the most, and a mode of now or when_online.`,
          );
        }
        await audited(caller, 'sd.request', made.vehicleId, {
          requestId: made.id,
          channels: made.channels,
          mode: made.mode,
          quality: made.quality,
        });
        return ok(
          `Queued ${made.channels.length} channel${made.channels.length === 1 ? '' : 's'} off ${made.vehicleName || made.vehicleId}, ${made.mode === 'now' ? 'now' : 'when it is next online'}.`,
          {
            id: made.id,
            unit: made.vehicleName,
            unitId: made.vehicleId,
            channels: made.channels,
            from: made.from,
            to: made.to,
            mode: made.mode,
            quality: made.quality,
            status: made.status,
          },
        );
      }),
  },

  share_clip: {
    title: 'Share a clip by link',
    /// A link that leaves this install, so a second one nobody knows about is the harm a key stops.
    annotations: { ...WRITE, destructiveHint: false, idempotentHint: false },
    input: {
      mediaId: z.string().describe('The clip, from a card or `get_fleet_digest`.'),
      days: z
        .number()
        .int()
        .optional()
        .describe(
          `How long the link lasts, 1 to ${limits.shares.mostDays}. The owner's default under Settings → Sharing when left out.`,
        ),
      idempotencyKey,
    },
    run: (input, caller) =>
      once(
        'share_clip',
        caller,
        input,
        async () => {
          const id = String(input.mediaId ?? '');
          /// The key's role passed `guard`, so `rbac` has allowed this. What it cannot answer is
          /// whether the owner has since turned sharing off for that role, which is a setting.
          const role = caller.key?.role;
          const refused = role && (await shareRefusal(role, 'clip'));
          if (refused) {
            return fail(
              'not_allowed',
              refused,
              'An owner changes that under Settings \u2192 Sharing. Hand the clip over in the console instead.',
            );
          }
          const made = await shareClip(id, input, actorOf(caller));
          if (made === null) {
            return fail(
              'not_found',
              `no clip with id ${id}`,
              'Clip ids come from a card or a listing. A clip the camera has already dropped cannot be shared.',
            );
          }
          if ('error' in made) {
            return fail(
              'bad_request',
              made.error,
              'Send `days` between 1 and 30, or leave it out.',
            );
          }
          /// The audit row names the link and not its token: that log is read on a screen, and a
          /// token on a screen is a password nobody meant to hand out.
          await audited(caller, 'media.share', made.mediaId, { linkId: made.id, days: made.days });
          /**
           * The link is built from `FS_PUBLIC_HOST` and never from the request: an MCP call has no
           * origin worth trusting, and a link on the wrong host is a link nobody can open. With no
           * host configured the path is answered on its own, which is honest about what is missing.
           */
          const path = `/share/${made.token}`;
          return ok(
            `A link for clip ${made.mediaId}, good for ${made.days} day${made.days === 1 ? '' : 's'}. The password is shown here once.`,
            {
              id: made.id,
              mediaId: made.mediaId,
              url: env.publicHost ? `${env.publicHost.replace(/\/+$/, '')}${path}` : path,
              ...(env.publicHost
                ? {}
                : { hint: 'FS_PUBLIC_HOST is not set, so this is a path and not a link.' }),
              password: made.password,
              expiresAt: made.expiresAt.toISOString(),
              days: made.days,
            },
          );
        },
        /// The password is shown once and stored nowhere, here least of all: a retry is told the
        /// link already exists and that nobody can look the password up again.
        (data) => ({
          ...data,
          password: null,
          passwordShownOnce: true,
          hint: 'The password was answered once, to the first call. Share again under a new idempotencyKey to get a new link and a new password.',
        }),
      ),
  },
};
