import { router } from 'expo-router';
import { View } from 'react-native';
import { to } from '@/navigation/routes';
import { useTheme } from '@/theme';
import { Button, Empty } from '@/ui';

export default function NotFound() {
  const { c } = useTheme();
  return (
    <View style={{ flex: 1, justifyContent: 'center', backgroundColor: c.background }}>
      <Empty icon="questionmark.square.dashed">This destination is not part of the app.</Empty>
      <View style={{ alignItems: 'center' }}>
        <Button label="Back to Fleet" kind="tinted" onPress={() => router.replace(to('fleet'))} />
      </View>
    </View>
  );
}
