// The review queue's own stack. Its root carries a large title, which the fleet's cannot: a
// collapsing title needs the screen's own scroll under it, and the fleet screen's top half is a
// map that does not scroll.
import { Stack } from 'expo-router';
import { ColdLinkBack } from '@/navigation/ColdLinkBack';
import { to } from '@/navigation/routes';
import { useTheme } from '@/theme';
import { stackLook } from '@/ui/stack';

const back = () => <ColdLinkBack fallback={to('events', {})} />;

export default function QueueStack() {
  const { c } = useTheme();
  return (
    <Stack screenOptions={stackLook(c)}>
      <Stack.Screen name="events" options={{ title: 'Events', headerLargeTitle: true }} />
      <Stack.Screen name="search/events" options={{ title: 'Search events', headerLeft: back }} />
      <Stack.Screen name="event/[id]" options={{ title: 'Event', headerLeft: back }} />
      <Stack.Screen name="firings" options={{ title: 'Alerts' }} />
    </Stack>
  );
}
