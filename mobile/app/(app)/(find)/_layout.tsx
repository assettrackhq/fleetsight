import { Stack } from 'expo-router';
import { ColdLinkBack } from '@/navigation/ColdLinkBack';
import { useTheme } from '@/theme';
import { stackLook } from '@/ui/stack';

export default function FindStack() {
  const { c } = useTheme();
  return (
    <Stack screenOptions={stackLook(c)}>
      <Stack.Screen
        name="find"
        options={{
          title: 'Find a moment',
          headerLargeTitle: true,
          headerLeft: () => <ColdLinkBack fallback="/" />,
        }}
      />
    </Stack>
  );
}
