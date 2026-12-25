import Constants from 'expo-constants';
import { Stack } from 'expo-router';
import { Linking, Platform } from 'react-native';
import { aboutMetadata, contacts, DOCUMENTATION_URL, UNAVAILABLE } from '@/about/metadata';
import { useLoad } from '@/api/hooks';
import { useSession } from '@/api/session';
import { go } from '@/flows/go';
import { to } from '@/navigation/routes';
import { Busy, Group, ListRow, Page, Refusal } from '@/ui';

const open = (url: string) => {
  void Linking.openURL(url);
};

/** A public brand URL can only open an ordinary http(s) browser destination. */
export function publicLink(url: string): boolean {
  try {
    return ['http:', 'https:'].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

function Link({
  title,
  url,
  icon = 'questionmark.circle',
}: {
  title: string;
  url?: string;
  icon?: 'questionmark.circle' | 'hand.raised' | 'doc.text';
}) {
  if (!url || url === UNAVAILABLE || !publicLink(url)) {
    return <ListRow title={title} value={UNAVAILABLE} chevron={false} />;
  }
  return <ListRow title={title} icon={icon} onPress={() => open(url)} />;
}

export default function Help() {
  const { base } = useSession();
  const brand = useLoad('/v1/brand');
  const contact = contacts(brand.data);
  const platform = Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : undefined;
  const build = aboutMetadata(Constants.expoConfig, platform, {
    version: Constants.nativeAppVersion,
    build: Constants.nativeBuildVersion,
  });
  return (
    <Page>
      <Stack.Screen options={{ title: 'Help & About' }} />
      {brand.error ? <Refusal inset>Could not load public support details.</Refusal> : null}
      <Group title={contact.name}>
        <Link title="Documentation" url={DOCUMENTATION_URL} />
        <Link title="Support website" url={contact.supportUrl} />
        <Link title="Privacy" url={contact.privacyUrl} icon="hand.raised" />
        <Link title="Terms" url={contact.termsUrl} icon="doc.text" />
        {contact.email !== UNAVAILABLE ? (
          <ListRow
            title="Email support"
            subtitle={contact.email}
            icon="envelope"
            onPress={() => open(`mailto:${encodeURIComponent(contact.email)}`)}
          />
        ) : (
          <ListRow title="Email support" value={UNAVAILABLE} chevron={false} />
        )}
        {contact.phone !== UNAVAILABLE ? (
          <ListRow
            title="Call support"
            subtitle={contact.phone}
            icon="phone"
            onPress={() => open(`tel:${contact.phone}`)}
          />
        ) : (
          <ListRow title="Call support" value={UNAVAILABLE} chevron={false} />
        )}
      </Group>
      <Group title="About this app">
        {build.map(([label, value]) => (
          <ListRow key={label} title={label} value={value} chevron={false} />
        ))}
        <ListRow title="Install" value={base || UNAVAILABLE} chevron={false} lines={2} />
        <ListRow
          title="Legal notices"
          subtitle="Apache License 2.0 and AssetTrack HQ copyright and attributions"
          icon="doc.text"
          onPress={go(to('about'))}
        />
      </Group>
      {brand.loading ? <Busy label="Loading public support details…" /> : null}
    </Page>
  );
}
