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
    /// How long the link that confirms a new sign-in address works, for the same reason.
    emailChange: num('FS_EMAIL_CHANGE_MINUTES', 60) * MINUTE_MS,
    /// How long a fresh two-factor secret waits for its first code before it has to be made again.
    twoFactorPending: num('FS_TWOFACTOR_PENDING_MINUTES', 10) * MINUTE_MS,
    /// Wrong answers at the door before the next try has to wait, how long a run of them is
    /// remembered, and the longest that wait grows to. A wait and not a lock: an account somebody
    /// else can lock is an account its owner can be kept out of.
    attempts: num('FS_SIGN_IN_ATTEMPTS', 5),
    attemptWindow: num('FS_SIGN_IN_WINDOW_MINUTES', 15) * MINUTE_MS,
    attemptWaitMost: num('FS_SIGN_IN_WAIT_SECONDS', 60) * SECOND_MS,
    /// Password attempts one address may start in a window, including ones across accounts: the
    /// account count alone lets a guesser evade its wait before another expensive scrypt check.
    /// An office shares one address, so this is a ceiling on a flood rather than a few colleagues.
    signInStarts: num('FS_SIGN_IN_STARTS', 60),
    signInStartWindow: num('FS_SIGN_IN_START_WINDOW_MINUTES', 10) * MINUTE_MS,
    /// How long one sign-in may hold its account's turn: longer than a password check ever takes.
    attemptHold: num('FS_SIGN_IN_HOLD_SECONDS', 10) * SECOND_MS,
    /// A key's last-used time is stamped at most this often: a busy agent would otherwise turn every
    /// call into a write to the same row.
    keyTouch: num('FS_KEY_TOUCH_SECONDS', 60) * SECOND_MS,
    /// API keys one person may hold live at once. Protects the server: each key is a row read in
    /// the owner's list, and a script minting in a loop would grow the key table and its audit log
    /// without limit. A revoked key does not count, so revoking one makes room for the next.
    keysMost: num('FS_KEYS_MOST', 25),
    /// How long a code `routly login` prints waits for a person to approve it, and how often
    /// the terminal asks whether they have. Long enough to sign in to the console first.
    deviceLife: num('FS_DEVICE_MINUTES', 10) * MINUTE_MS,
    devicePoll: num('FS_DEVICE_POLL_SECONDS', 5) * SECOND_MS,
    /// Sign-ins one address may start in a window: a person runs `routly login` a few times,
    /// a script that floods the route fills the table and costs a sweep each time.
    deviceStarts: num('FS_DEVICE_STARTS', 10),
    deviceStartWindow: num('FS_DEVICE_START_WINDOW_MINUTES', 10) * MINUTE_MS,
    /// How long a passkey's challenge waits for the browser's answer: time to find a security key,
    /// and no longer than an open dialog is worth.
    passkeyPending: num('FS_PASSKEY_PENDING_MINUTES', 5) * MINUTE_MS,
    /// Passkey sign-ins one address may start in a window. Protects the server: anyone may ask, and
    /// each start keeps a challenge. More than for a terminal, because an office shares one address.
    passkeyStarts: num('FS_PASSKEY_STARTS', 60),
    passkeyStartWindow: num('FS_PASSKEY_START_WINDOW_MINUTES', 10) * MINUTE_MS,
    /// Passkeys one person may hold. Protects the server: the browser is sent all of them each time
    /// one is added, and nobody has twenty devices to sign in from.
    passkeysMost: num('FS_PASSKEYS_MOST', 20),
  },
};
