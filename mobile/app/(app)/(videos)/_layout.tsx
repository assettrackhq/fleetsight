import { Stack } from 'expo-router';
import { ColdLinkBack } from '@/navigation/ColdLinkBack';
import { to } from '@/navigation/routes';
import { useTheme } from '@/theme';
import { stackLook } from '@/ui/stack';

const back = () => <ColdLinkBack fallback={to('videos')} />;

export default function VideosStack() {
  const { c } = useTheme();
  return (
    <Stack screenOptions={stackLook(c)}>
      <Stack.Screen name="videos" options={{ title: 'Videos', headerLargeTitle: true }} />
      <Stack.Screen name="search/media" options={{ title: 'Search media', headerLeft: back }} />
      <Stack.Screen name="media/[id]" options={{ title: 'Video', headerLeft: back }} />
    </Stack>
  );
}
