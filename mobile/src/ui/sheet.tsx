// A choice made the way the platform makes one: an action sheet from the bottom of the screen,
// where a thumb is, instead of four chips a thumb has to aim at. Android uses the same sheet inside
// the app because its native alert drops every action after the third.
import { useEffect, useState } from 'react';
// biome-ignore lint/correctness/useReactNativePlatformComponents: the Platform check is the guard
import { ActionSheetIOS, Modal, Platform, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { feel } from '@/lib/feel';
import { GUTTER, RADIUS, SPACE, useTheme } from '@/theme';
import { Button } from './controls';
import { Group, ListRow } from './rows';

export interface Pick {
  label: string;
  /** Red, and never first: iOS puts what cannot be undone apart from what can. */
  destructive?: boolean;
}

interface AndroidPick extends Pick {
  key: string;
}

interface AndroidRequest {
  title: string;
  picks: AndroidPick[];
  then: (at: number | null) => void;
  message?: string;
  nonce: number;
}

let nextNonce = 0;
let requested: AndroidRequest | null = null;
let present: ((request: AndroidRequest | null) => void) | null = null;

/**
 * Asks, and answers with the index chosen, or null for a cancel. iOS gets its own sheet; Android's
 * three-action alert is replaced by the shared host mounted inside the app's session and theme.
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
  const nonce = ++nextNonce;
  requested = {
    title,
    picks: picks.map((pick, index) => ({ ...pick, key: `${nonce}:${index}` })),
    then,
    message,
    nonce,
  };
  present?.(requested);
}

/** The single non-iOS sheet host, mounted above the session's screens. */
export function SheetHost() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const [request, setRequest] = useState<AndroidRequest | null>(requested);

  useEffect(() => {
    present = setRequest;
    setRequest(requested);
    return () => {
      if (present === setRequest) present = null;
      // A row retained by navigation or a callback must not answer after its host has gone away.
      requested = null;
    };
  }, []);

  if (!request) return null;

  const answer = (at: number | null) => {
    // The identity check also makes a repeated press, a replaced request and an unmounted host inert.
    if (requested !== request) return;
    requested = null;
    setRequest(null);
    // Clear first: the callback can open another sheet, whose request must survive this one's close.
    request.then(at);
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => answer(null)}>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: '#00000055' }}>
        <Pressable
          accessibilityLabel="Cancel"
          accessibilityRole="button"
          testID="sheet-dismiss"
          onPress={() => answer(null)}
          style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
        />
        <View
          style={{
            maxHeight: '85%',
            paddingTop: SPACE.md,
            paddingBottom: SPACE.md + insets.bottom,
            backgroundColor: c.background,
            borderTopLeftRadius: RADIUS.lg,
            borderTopRightRadius: RADIUS.lg,
          }}
        >
          <ScrollView style={{ flexGrow: 0 }}>
            <Group title={request.title} note={request.message}>
              {request.picks.map((pick, at) => (
                <ListRow
                  key={pick.key}
                  title={pick.label}
                  tone={pick.destructive ? 'danger' : undefined}
                  onPress={() => answer(at)}
                  chevron={false}
                />
              ))}
            </Group>
          </ScrollView>
          <Button
            label="Cancel"
            kind="plain"
            onPress={() => answer(null)}
            style={{ marginHorizontal: GUTTER }}
          />
        </View>
      </View>
    </Modal>
  );
}
