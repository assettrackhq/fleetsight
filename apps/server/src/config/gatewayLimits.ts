// Talking to the gateway and the commands that go through it. Part of the `limits` table, kept
// apart only for its length.

import { num } from './env.js';
import { HOUR_MS, SECOND_MS } from './time.js';

const deadline = num('FS_GATEWAY_DEADLINE_SECONDS', 10) * SECOND_MS;

export const gatewayLimits = {
  /// Talking to the gateway about one camera.
  gateway: {
    /// A command the terminal takes answers in well under a second, and one it ignores comes back
    /// as the gateway's own refusal after about four. Past this the gateway itself is the one not
    /// answering, and a request nobody will ever reply to must not hold a route open.
    deadline,
    /// How long `/health` waits for the gateway's own liveness answer. A probe runs every half
    /// minute and has to finish well inside Docker's own timeout for it.
    healthDeadline: num('FS_GATEWAY_HEALTH_SECONDS', 2) * SECOND_MS,
    /// A still off the card: the camera dials the media server after the order, in about three
    /// seconds and now and then in thirty, and the gateway itself gives up at 45.
    frameDeadline: num('FS_GATEWAY_FRAME_SECONDS', 50) * SECOND_MS,
  },

  /// Protects each result page: one run's recent target rows. Older submissions are opened by
  /// run id and page their targets independently, rather than making every group on a page expand.
  commandTemplateResults: num('FS_COMMAND_TEMPLATE_RESULTS', 50),
  /// Protects the server: one submission queues at most a modest fleet. Larger groups are refused
  /// whole, never truncated, and a person can split them explicitly into smaller groups.
  commandTemplateGroup: num('FS_COMMAND_TEMPLATE_GROUP', 250),
  commands: {
    /// A command for a parked vehicle waits for the next morning's ignition; one older than a day
    /// is no longer what anyone meant.
    ttl: num('FS_COMMAND_TTL_HOURS', 24) * HOUR_MS,
    /// A device that heard the command three times and never answered is not going to answer the
    /// fourth.
    attempts: num('FS_COMMAND_ATTEMPTS', 3),
    /// How late a command can reach a unit that has just connected.
    dispatchEvery: num('FS_COMMAND_DISPATCH_SECONDS', 10) * SECOND_MS,
    /// Protects the server: one sweep talks to the gateway this many times at most.
    perRun: num('FS_COMMAND_PER_RUN', 20),
    /// A command still marked sent this long after it went out lost its answer to a restart: the
    /// request that sent it gave up at the gateway deadline, so at twice that none is still waiting.
    stuckAfter: 2 * deadline,
  },
};
