// The two halves of the job, side by side at the bottom of the screen: where the fleet is, and
// what is waiting to be reviewed. They are peers, not a screen and a link out of it, so they are
// a tab bar — UIKit's own, through native-tabs, which means the system draws it and a long press,
// a scroll-away and the badge all behave as they do in every other app on the phone.
import { Redirect } from 'expo-router';
import { NativeTabs } from 'expo-router/native-tabs';
import { usePoll } from '@/api/hooks';
import { useSession } from '@/api/session';
import { useTheme } from '@/theme';
import { Busy } from '@/ui';

export default function Signed() {
  const { phase } = useSession();
  const { c } = useTheme();
  // One card is all the answer needed: the queue's own total is what the badge says. Asked here
  // rather than on the queue screen, because a badge is for the tab you are not looking at.
  const waiting = usePoll('/v1/events', {
    query: { review: 'new', page: '1', pageSize: '1' },
    skip: phase !== 'in',
  });
  const count = waiting.data?.total ?? 0;

  if (phase === 'starting') return <Busy label="Looking for your install…" />;
  if (phase === 'out') return <Redirect href="/sign-in" />;

  return (
    <NativeTabs tintColor={c.accent} minimizeBehavior="onScrollDown">
      <NativeTabs.Trigger name="(fleet)">
        <NativeTabs.Trigger.Icon sf={{ default: 'car', selected: 'car.fill' }} />
        {/* The label is the tab bar's own text node, not a view's: UITabBarItem takes a string. */}
        {/* biome-ignore lint/correctness/noReactNativeRawText: NativeTabs takes the string */}
        <NativeTabs.Trigger.Label>Fleet</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(queue)">
        <NativeTabs.Trigger.Icon sf={{ default: 'bell', selected: 'bell.fill' }} />
        {/* biome-ignore lint/correctness/noReactNativeRawText: NativeTabs takes the string */}
        <NativeTabs.Trigger.Label>Events</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Badge hidden={count === 0}>{String(count)}</NativeTabs.Trigger.Badge>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
