import Constants from 'expo-constants';
import { Stack } from 'expo-router';
import { Linking, Platform, ScrollView } from 'react-native';
import { aboutMetadata, DOCUMENTATION_URL, legalNotice, UNAVAILABLE } from '@/about/metadata';
import { useSession } from '@/api/session';
import { GUTTER, SPACE } from '@/theme';
import { Group, ListRow, Page, Txt } from '@/ui';

export default function About() {
  const { base } = useSession();
  const platform = Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : undefined;
  const build = aboutMetadata(Constants.expoConfig, platform, {
    version: Constants.nativeAppVersion,
    build: Constants.nativeBuildVersion,
  });
  return (
    <Page>
      <Stack.Screen options={{ title: 'Legal notices' }} />
      <Group title="About this app">
        {build.map(([label, value]) => (
          <ListRow key={label} title={label} value={value} chevron={false} />
        ))}
        <ListRow title="Install" value={base || UNAVAILABLE} chevron={false} lines={2} />
        <ListRow
          title="Source and public documentation"
          icon="book"
          onPress={() => void Linking.openURL(DOCUMENTATION_URL)}
        />
      </Group>
      <ScrollView style={{ marginHorizontal: GUTTER, maxHeight: 520 }}>
        <Txt
          face="footnote"
          style={{ fontFamily: 'monospace', lineHeight: 20, paddingVertical: SPACE.md }}
        >
          {legalNotice(Constants.expoConfig)}
        </Txt>
      </ScrollView>
    </Page>
  );
}
