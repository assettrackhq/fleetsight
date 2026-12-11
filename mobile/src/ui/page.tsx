// The frame of a detail screen: sections stacked on the grouped background, scrolling under the
// bar, and the margin a section that is not a Group keeps from the screen edge.
import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { GUTTER, RADIUS, SPACE } from '@/theme';
import { Refusal } from './base';

export function Page({ children }: { children: ReactNode }) {
  return (
    <ScrollView
      contentContainerStyle={{ paddingVertical: GUTTER, gap: SPACE.xl }}
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="interactive"
    >
      {children}
    </ScrollView>
  );
}

/** A section's content at the screen margin, which a Group keeps on its own. */
export function Inset({ children, gap }: { children: ReactNode; gap?: number }) {
  return <View style={{ paddingHorizontal: GUTTER, gap }}>{children}</View>;
}

/** A map or a picture as a section of a page: inset, and cut with the card's corner. */
export function Frame({ height, children }: { height: number; children: ReactNode }) {
  return (
    <View
      style={{
        height,
        marginHorizontal: GUTTER,
        borderRadius: RADIUS.lg,
        borderCurve: 'continuous',
        overflow: 'hidden',
      }}
    >
      {children}
    </View>
  );
}

/** A detail screen whose subject the install did not give: the refusal, where the page would be. */
export function Missing({ children }: { children: ReactNode }) {
  return (
    <Page>
      <Refusal inset>{children}</Refusal>
    </Page>
  );
}
