import { Stack } from 'expo-router';
import { useTheme } from '@/theme';
import { stackLook } from '@/ui/stack';

export default function VideosStack() {
  const { c } = useTheme();
  return (
    <Stack screenOptions={stackLook(c)}>
      <Stack.Screen name="videos" options={{ title: 'Videos', headerLargeTitle: true }} />
      <Stack.Screen name="media/[id]" options={{ title: 'Video' }} />
    </Stack>
  );
}
