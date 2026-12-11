// The fleet's own stack: the list of units, and what a unit opens into. A tab keeps its own
// history, so coming back to this tab comes back to the unit that was open.
import { Stack } from 'expo-router';
import { useTheme } from '@/theme';
import { stackLook } from '@/ui/stack';

export default function FleetStack() {
  const { c } = useTheme();
  return (
    <Stack screenOptions={stackLook(c)}>
      <Stack.Screen name="index" options={{ title: 'Fleet' }} />
      <Stack.Screen name="unit/[id]/index" options={{ title: 'Unit' }} />
      <Stack.Screen name="unit/[id]/track" options={{ title: 'Track' }} />
    </Stack>
  );
}
