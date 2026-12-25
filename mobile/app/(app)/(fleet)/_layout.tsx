// The fleet's own stack: the units, and what a unit opens into. A tab keeps its own history, so
// coming back to this tab comes back to the unit that was open.
import { Stack } from 'expo-router';
import { ColdLinkBack } from '@/navigation/ColdLinkBack';
import { to } from '@/navigation/routes';
import { useTheme } from '@/theme';
import { stackLook } from '@/ui/stack';

const back = () => <ColdLinkBack fallback={to('fleet')} />;

export default function FleetStack() {
  const { c } = useTheme();
  return (
    <Stack screenOptions={stackLook(c)}>
      <Stack.Screen name="index" options={{ title: 'Fleet' }} />
      <Stack.Screen name="search/units" options={{ title: 'Search units', headerLeft: back }} />
      <Stack.Screen name="unit/[id]/index" options={{ title: 'Unit', headerLeft: back }} />
      <Stack.Screen name="unit/[id]/track" options={{ title: 'Route', headerLeft: back }} />
      <Stack.Screen name="unit/[id]/trip" options={{ title: 'Trip', headerLeft: back }} />
      <Stack.Screen name="unit/[id]/settings" options={{ title: 'Settings', headerLeft: back }} />
      <Stack.Screen name="unit/new" options={{ title: 'Add unit', headerLeft: back }} />
      {/* Live is the whole screen, black edge to edge: it is watched, not read. */}
      <Stack.Screen
        name="unit/[id]/live"
        options={{ presentation: 'fullScreenModal', headerShown: false }}
      />
      <Stack.Screen name="drivers" options={{ title: 'Drivers', headerLeft: back }} />
      <Stack.Screen name="tacho" options={{ title: 'Tachograph', headerLeft: back }} />
      <Stack.Screen
        name="account"
        options={{ title: 'Account', presentation: 'formSheet', headerLeft: back }}
      />
    </Stack>
  );
}
