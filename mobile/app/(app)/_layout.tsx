// The four daily jobs and the real destinations that do not fit them, side by side at the bottom
// of the screen. They are peers, not a screen and links out of it, so they are a tab bar — UIKit's
// own, through native-tabs, which means the system draws it and a long press, a scroll-away and the
// badge all behave as they do in every other app on the phone.
import { Redirect, usePathname } from 'expo-router';
import { NativeTabs } from 'expo-router/native-tabs';
import { View } from 'react-native';
import { usePoll } from '@/api/hooks';
import { useSession } from '@/api/session';
import { useTheme } from '@/theme';
import { Busy, Button, Empty } from '@/ui';

export default function Signed() {
  const { phase, trouble, retry } = useSession();
  const { c } = useTheme();
  // One card is all the answer needed: the queue's own total is what the badge says. Asked here
  // rather than on the queue screen, because a badge is for the tab you are not looking at. While
  // the board itself is in front it is already polling the same route, so the badge pauses; the
  // skip lifting when the person leaves reads once straight away.
  const onEvents = usePathname() === '/events';
  const waiting = usePoll('/v1/events', {
    query: { review: 'new', page: '1', pageSize: '1' },
    skip: phase !== 'in' || onEvents,
  });
  const count = waiting.data?.total ?? 0;

  if (phase === 'starting' && trouble)
    return (
      <View style={{ flex: 1, justifyContent: 'center', backgroundColor: c.background }}>
        <Empty icon="wifi.exclamationmark">{trouble}</Empty>
        <View style={{ alignItems: 'center' }}>
          <Button label="Try again" kind="tinted" onPress={retry} />
        </View>
      </View>
    );
  if (phase === 'starting') return <Busy label="Looking for your install…" />;
  if (phase === 'out') return <Redirect href="/sign-in" />;

  return (
    <NativeTabs tintColor={c.accent} minimizeBehavior="onScrollDown">
      <NativeTabs.Trigger name="(fleet)">
        <NativeTabs.Trigger.Icon sf={{ default: 'truck.box', selected: 'truck.box.fill' }} />
        {/* Hidden, the label is still the tab's VoiceOver name: UITabBarItem takes a string. */}
        {/* biome-ignore lint/correctness/noReactNativeRawText: NativeTabs takes the string */}
        <NativeTabs.Trigger.Label hidden>Fleet</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(queue)">
        <NativeTabs.Trigger.Icon sf={{ default: 'bell', selected: 'bell.fill' }} />
        {/* biome-ignore lint/correctness/noReactNativeRawText: NativeTabs takes the string */}
        <NativeTabs.Trigger.Label hidden>Events</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Badge hidden={count === 0}>{String(count)}</NativeTabs.Trigger.Badge>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(find)">
        <NativeTabs.Trigger.Icon sf="location.magnifyingglass" />
        {/* biome-ignore lint/correctness/noReactNativeRawText: NativeTabs takes the string */}
        <NativeTabs.Trigger.Label hidden>Find</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(videos)">
        <NativeTabs.Trigger.Icon
          sf={{
            default: 'play.rectangle.on.rectangle',
            selected: 'play.rectangle.on.rectangle.fill',
          }}
        />
        {/* biome-ignore lint/correctness/noReactNativeRawText: NativeTabs takes the string */}
        <NativeTabs.Trigger.Label hidden>Videos</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(more)">
        <NativeTabs.Trigger.Icon
          sf={{ default: 'ellipsis.circle', selected: 'ellipsis.circle.fill' }}
        />
        {/* biome-ignore lint/correctness/noReactNativeRawText: NativeTabs takes the string */}
        <NativeTabs.Trigger.Label hidden>More</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
