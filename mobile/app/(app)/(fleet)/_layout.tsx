// The fleet's own stack: the units, and what a unit opens into. A tab keeps its own history, so
// coming back to this tab comes back to the unit that was open.
import { Stack } from 'expo-router';
import { useTheme } from '@/theme';
import { stackLook } from '@/ui/stack';

export default function FleetStack() {
  const { c } = useTheme();
  return (
    <Stack screenOptions={stackLook(c)}>
      <Stack.Screen name="index" options={{ title: 'Fleet' }} />
      <Stack.Screen name="unit/[id]/index" options={{ title: 'Unit' }} />
      <Stack.Screen name="unit/[id]/track" options={{ title: 'Route' }} />
      <Stack.Screen name="unit/[id]/settings" options={{ title: 'Settings' }} />
      {/* Live is the whole screen, black edge to edge: it is watched, not read. */}
      <Stack.Screen
        name="unit/[id]/live"
        options={{ presentation: 'fullScreenModal', headerShown: false }}
      />
      <Stack.Screen name="drivers" options={{ title: 'Drivers' }} />
      <Stack.Screen name="tacho" options={{ title: 'Tachograph' }} />
      <Stack.Screen name="account" options={{ title: 'Account', presentation: 'formSheet' }} />
    </Stack>
  );
}
