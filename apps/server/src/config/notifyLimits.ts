// The letters and pushes an install sends: how often, how many, how long a relay may take. Part
// of the `limits` table, kept apart only for its length.

import { list, num } from './env.js';
import { HOUR_MS, MINUTE_MS, SECOND_MS } from './time.js';

export const notifyLimits = {
  /// Handing a letter to the relay.
  mail: {
    /// A relay on the same network answers in milliseconds and one over the internet in a second
    /// or two. Past this it is the relay that is not answering, and neither a route nor a sweep
    /// may wait on it.
    deadline: num('FS_MAIL_DEADLINE_SECONDS', 20) * SECOND_MS,
    /// Letters one address is handed in one window. A fleet that cards a hundred alarms a minute
    /// must not spend the relay's reputation, and the hundred-and-first letter says nothing the
    /// first ten did not.
    perAddress: num('FS_MAIL_PER_ADDRESS', 20),
    perAddressWindow: num('FS_MAIL_ADDRESS_WINDOW_MINUTES', 60) * MINUTE_MS,
  },

  /// Which events are worth a letter, and how often the job looks.
  alerts: {
    sweepEvery: num('FS_ALERT_SWEEP_MINUTES', 5) * MINUTE_MS,
    /// How far behind its cursor a sweep reads again. A card is stamped when its batch starts and
    /// visible when the batch commits, so a slow batch can land behind a faster one that already
    /// moved the cursor past it.
    overlap: num('FS_ALERT_OVERLAP_MINUTES', 5) * MINUTE_MS,
    /// How old an alarm may be when it lands and still be news. A camera that uploads a week of its
    /// card at once would otherwise mail a week of alarms.
    fresh: num('FS_ALERT_FRESH_HOURS', 6) * HOUR_MS,
    /// The longest a letter waits: through quiet hours, or for a relay that is down. Past this the
    /// card is on the board and the letter is no longer news.
    held: num('FS_ALERT_HELD_HOURS', 24) * HOUR_MS,
    /// One letter per sweep, listing at most this many cards: ten alarms in five minutes is one
    /// thing to read, not ten.
    batch: num('FS_ALERT_BATCH', 20),
    /// Things one person may have muted at once. Past this the screen is a second intake filter,
    /// and that one belongs in Events and alerts.
    mostMutes: num('FS_ALERT_MOST_MUTES', 100),
    /// The longest template an owner may write. A letter is read on a phone.
    longestTemplate: num('FS_LETTER_LONGEST', 4000),
    /// A button is a few words; a long one wraps badly in a narrow mail client.
    longestButton: num('FS_LETTER_LONGEST_BUTTON', 40),
    /// What closes every letter: a name and a line or two, not a second letter.
    longestSignature: num('FS_LETTER_LONGEST_SIGNATURE', 600),
  },

  /// What an alert does with what its units report.
  firings: {
    /// How old a start or an end may be when it reaches the alert and still be news. A unit that
    /// comes back with a day of buffered fixes would otherwise wake people for every episode in it:
    /// past this a firing is recorded `late` and wakes nobody; only its clip and still are pulled,
    /// and only when the message it was made from has just reached the install. An action still waiting when its firing is older
    /// than this, as after the server was down, is skipped unless it is a webhook, clip or still.
    latest: num('FS_ALERT_LATEST_MINUTES', 60) * MINUTE_MS,
    /// How often the job runs the actions firings wait on. A pop-up is read by somebody watching
    /// the console, and seconds late is still now; ingest never waits on it either way.
    every: num('FS_FIRINGS_EVERY_SECONDS', 10) * SECOND_MS,
    /// Tries an action gets before it is recorded failed. Each waits twice as long as the one
    /// before, from `every`, so six cover a relay restarting or a few minutes of an outage.
    tries: num('FS_FIRINGS_TRIES', 6),
    /// The longest wait between two tries, so a late try is still close to the firing it is about.
    longestWait: num('FS_FIRINGS_LONGEST_WAIT_MINUTES', 10) * MINUTE_MS,
    /// Letters the alerts of one organisation may send in an hour. A fleet of hundreds of units
    /// mailing a few people per firing stays in the tens; an alert that fires on every fix, or
    /// one aimed at a list, would otherwise flood the relay and get the sender blocklisted. A
    /// letter past it is skipped with the reason on its action, never sent in part.
    lettersPerHour: num('FS_ALERT_LETTERS_PER_HOUR', 500),
    /// How long past the moment a clip or a still waits before it is asked of the camera. A camera
    /// writes its card in segments, and the seconds just recorded are not on it yet.
    pullMargin: num('FS_ALERT_PULL_MARGIN_SECONDS', 30) * SECOND_MS,
    /// Clips and stills the alerts of one unit may pull in a local day, late firings included. A
    /// product threshold: HD over cellular is paid by the megabyte, an alert's own cooldown and cap
    /// do not bound the sum of a unit's alerts, and 20 covers a busy day of real events on one van.
    /// A pull past it is skipped with the reason on its action.
    pullsPerDay: num('FS_ALERT_PULLS_PER_DAY', 20),
    /// Days of one unit's history an alert is tested over at most. Protects the server: a test
    /// feeds every stored fix in the window through the engine while somebody waits, and a month
    /// is the window the trips list reads too. A longer ask is refused.
    testDays: num('FS_ALERT_TEST_DAYS', 31),
    /// Firings a test lists at most; the answer says how many there were. Protects the server and
    /// the screen: an alert that fires thousands of times in a month is shown by its first few
    /// hundred.
    testMost: num('FS_ALERT_TEST_MOST', 500),
  },

  /// Notifications pushed to a browser with no tab open.
  push: {
    /// The push services this install posts to. The endpoint is whatever a browser handed over, so
    /// without this list a signed-in person could aim the server's requests anywhere.
    hosts: list('FS_PUSH_HOSTS', [
      'fcm.googleapis.com',
      'updates.push.services.mozilla.com',
      'push.apple.com',
      'notify.windows.com',
    ]),
    /// How long a push service keeps trying a browser that is off. An alarm older than this is on
    /// the board and no longer news.
    ttl: num('FS_PUSH_TTL_MINUTES', 60) * MINUTE_MS,
    /// How far back `latest` looks for the alarm a pushed notification shows.
    latest: num('FS_PUSH_LATEST_MINUTES', 10) * MINUTE_MS,
    /// Browsers one person may have subscribed; the oldest goes when another is added.
    mostPerPerson: num('FS_PUSH_MOST_PER_PERSON', 10),
    deadline: num('FS_PUSH_DEADLINE_SECONDS', 10) * SECOND_MS,
  },

  /// Alert webhooks posted to an address an owner typed in.
  webhook: {
    /// A receiver that answers in under a second is normal; past this it is not answering, and a
    /// try holds a job slot while it waits.
    deadline: num('FS_WEBHOOK_DEADLINE_SECONDS', 10) * SECOND_MS,
    /// Tries a webhook gets before it is recorded failed. More than other actions get, because the
    /// webhooks queued behind it wait for it. The waits start at ten seconds and double to the
    /// longest wait of ten minutes, so twelve tries span only about an hour and fifteen make it
    /// about an hour and a half: a receiver down for an hour loses nothing.
    tries: num('FS_WEBHOOK_TRIES', 15),
    /// After a roll the old secret signs beside the new one for this long unless the roll says
    /// otherwise: a day lets a receiver's owner put the new secret in place without a lost delivery.
    keepHours: num('FS_WEBHOOK_KEEP_HOURS', 24),
    /// The longest a roll may keep the old secret: a leaked secret goes on working for as long, and
    /// a week is what Stripe allows for the same switch.
    keepHoursMost: num('FS_WEBHOOK_KEEP_HOURS_MOST', 168),
  },
} as const;
