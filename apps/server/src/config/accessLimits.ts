// Letting a person in: invites, resets, keys, the door's patience. Part of the `limits` table,
// kept apart only for its length.

import { num } from './env.js';
import { DAY_MS, MINUTE_MS, SECOND_MS } from './time.js';

export const accessLimits = {
  /// Letting a person in.
  access: {
    invite: num('FS_INVITE_DAYS', 7) * DAY_MS,
    /// A reset letter is read within the hour or asked for again; a link that lives longer is one
    /// more thing a mailbox someone else reads later can be used for.
    reset: num('FS_RESET_MINUTES', 60) * MINUTE_MS,
    /// How long a minted key lives when the console asks for no term of its own, and the longest
    /// term it may ask for. A key is a password an agent keeps in a config file; it should go stale.
    keyLife: num('FS_KEY_DAYS', 90) * DAY_MS,
    keyLifeMost: num('FS_KEY_DAYS_MOST', 365) * DAY_MS,
    /// How long a fresh two-factor secret waits for its first code before it has to be made again.
    twoFactorPending: num('FS_TWOFACTOR_PENDING_MINUTES', 10) * MINUTE_MS,
    /// Wrong answers at the door before the next try has to wait, how long a run of them is
    /// remembered, and the longest that wait grows to. A wait and not a lock: an account somebody
    /// else can lock is an account its owner can be kept out of.
    attempts: num('FS_SIGN_IN_ATTEMPTS', 5),
    attemptWindow: num('FS_SIGN_IN_WINDOW_MINUTES', 15) * MINUTE_MS,
    attemptWaitMost: num('FS_SIGN_IN_WAIT_SECONDS', 60) * SECOND_MS,
    /// How long one sign-in may hold its account's turn: longer than a password check ever takes.
    attemptHold: num('FS_SIGN_IN_HOLD_SECONDS', 10) * SECOND_MS,
    /// A key's last-used time is stamped at most this often: a busy agent would otherwise turn every
    /// call into a write to the same row.
    keyTouch: num('FS_KEY_TOUCH_SECONDS', 60) * SECOND_MS,
    /// How long a code `fleetsight login` prints waits for a person to approve it, and how often
    /// the terminal asks whether they have. Long enough to sign in to the console first.
    deviceLife: num('FS_DEVICE_MINUTES', 10) * MINUTE_MS,
    devicePoll: num('FS_DEVICE_POLL_SECONDS', 5) * SECOND_MS,
    /// Sign-ins one address may start in a window: a person runs `fleetsight login` a few times,
    /// a script that floods the route fills the table and costs a sweep each time.
    deviceStarts: num('FS_DEVICE_STARTS', 10),
    deviceStartWindow: num('FS_DEVICE_START_WINDOW_MINUTES', 10) * MINUTE_MS,
  },
};
