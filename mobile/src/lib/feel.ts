// What the phone says with its own body. A tap that changes something answers in the hand before
// the screen has redrawn, which is the difference between an app that feels native and one that
// looks it. Haptics are decoration: a phone that refuses them must not fail a write, so every
// call here swallows its own refusal.
import * as Haptics from 'expo-haptics';

const quietly = (run: () => Promise<void>) => {
  void run().catch(() => undefined);
};

export const feel = {
  /** Moving through a set of choices: a filter, a day, a unit on the map. */
  select: () => quietly(() => Haptics.selectionAsync()),
  /** A pull-to-refresh let go, or a sheet opened. */
  tap: () => quietly(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  /** The install took the write: a card moved, a comment posted. */
  done: () => quietly(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  /** The install refused, or there was nothing to sign in with. */
  refused: () => quietly(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)),
};
