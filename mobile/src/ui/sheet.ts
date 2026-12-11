// A choice made the way the platform makes one: an action sheet from the bottom of the screen,
// where a thumb is, instead of four chips a thumb has to aim at.
// One file, not a .ios one: the alert below is the other platform's answer to the same question,
// and splitting them would hide that the two are the same choice.
// biome-ignore lint/correctness/useReactNativePlatformComponents: the Platform check is the guard
import { ActionSheetIOS, Alert, Platform } from 'react-native';
import { feel } from '@/lib/feel';

export interface Pick {
  label: string;
  /** Red, and never first: iOS puts what cannot be undone apart from what can. */
  destructive?: boolean;
}

/**
 * Asks, and answers with the index chosen, or null for a cancel. iOS gets its own sheet; nothing
 * else has one, so there the same choice is an alert, which every platform does have.
 */
export function ask(
  title: string,
  picks: Pick[],
  then: (at: number | null) => void,
  message?: string,
): void {
  feel.tap();
  const bad = picks.findIndex((pick) => pick.destructive);
  if (Platform.OS === 'ios') {
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title,
        message,
        options: [...picks.map((pick) => pick.label), 'Cancel'],
        cancelButtonIndex: picks.length,
        destructiveButtonIndex: bad === -1 ? undefined : bad,
      },
      (at) => then(at === picks.length ? null : at),
    );
    return;
  }
  Alert.alert(title, message, [
    ...picks.map((pick, at) => ({
      text: pick.label,
      style: pick.destructive ? ('destructive' as const) : ('default' as const),
      onPress: () => then(at),
    })),
    { text: 'Cancel', style: 'cancel', onPress: () => then(null) },
  ]);
}
