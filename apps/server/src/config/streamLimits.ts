// The live stream to open consoles. Part of the `limits` table, kept apart only for its length.

import { num } from './env.js';
import { SECOND_MS } from './time.js';

export const streamLimits = {
  /// The stream the console listens on, and what it is allowed to say over it.
  stream: {
    /// A comment down the wire this often. A proxy with an idle timeout closes a stream that says
    /// nothing, and the console cannot tell that from a server that went away.
    heartbeat: num('FS_STREAM_HEARTBEAT_SECONDS', 25) * SECOND_MS,
    /// Positions arrive by the batch and several batches a second; a screen redrawn that often is
    /// the jitter this stream exists to remove. Every signal but an alarm waits out this window and
    /// goes once.
    coalesce: num('FS_STREAM_COALESCE_SECONDS', 2) * SECOND_MS,
    /// Alarms go one by one, because each is its own notification — until this many in one window.
    /// Past that a camera is uploading its card, and that is one thing to look at, not thirty.
    mostAlarms: num('FS_STREAM_MOST_ALARMS', 5),
    /// Open streams at once. One console tab holds one, so this is a ceiling on tabs, not on
    /// people, and it is here so a client reconnecting in a loop cannot take the process down.
    mostListeners: num('FS_STREAM_MOST_LISTENERS', 200),
    /// And how many of those one person may hold, so that one signed-in account cannot spend the
    /// whole ceiling and leave the rest of the install without a stream.
    mostPerPerson: num('FS_STREAM_MOST_PER_PERSON', 8),
  },
};
