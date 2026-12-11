// One item from the library: watch it, name the story it tells, share it, or delete it.
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useLoad, useSend } from '@/api/hooks';
import { mediaTitle } from '@/domain/meta';
import { feel } from '@/lib/feel';
import { dateTime } from '@/lib/format';
import { Clip, useShareLink } from '@/media';
import { GUTTER, SPACE } from '@/theme';
import { ask, Busy, Button, Empty, Field, Group, ListRow, Refusal } from '@/ui';

export default function MediaScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const item = useLoad('/v1/media/{id}', { params: { id } });
  const [name, setName] = useState('');
  const [saved, setSaved] = useState('');
  useEffect(() => {
    setName(item.data?.title ?? '');
    setSaved(item.data?.title ?? '');
  }, [item.data?.title]);
  const rename = useSend('patch', '/v1/media/{id}');
  const drop = useSend('delete', '/v1/media/{id}');
  const link = useShareLink();

  const save = async () => {
    const went = await rename.send({ params: { id }, body: { title: name.trim() || null } });
    if (went === null) return feel.refused();
    setSaved(name);
    feel.done();
  };

  const remove = () =>
    ask(
      'Delete this video?',
      [{ label: 'Delete', destructive: true }],
      async (pick) => {
        if (pick !== 0) return;
        if ((await drop.send({ params: { id } })) === null) return feel.refused();
        feel.done();
        router.back();
      },
      'It is gone for everyone on the install, and links to it stop working.',
    );

  if (!item.data)
    return item.error ? <Refusal>{item.error}</Refusal> : <Busy label="Finding the video…" />;
  const title = mediaTitle(item.data);

  return (
    <ScrollView
      contentContainerStyle={{ paddingVertical: GUTTER, gap: SPACE.xl }}
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="interactive"
    >
      <Stack.Screen options={{ title }} />
      <View style={{ paddingHorizontal: GUTTER }}>
        {item.data.status !== 'ready' ? (
          <Empty icon="hourglass">The file is still on its way from the camera.</Empty>
        ) : (
          <Clip mediaId={id} />
        )}
      </View>
      <View style={{ paddingHorizontal: GUTTER, gap: SPACE.md }}>
        <Field
          label="Name"
          value={name}
          onChangeText={setName}
          placeholder="What this shows"
          autoCapitalize="sentences"
        />
        <Button
          label="Save name"
          kind="tinted"
          busy={rename.busy}
          disabled={name.trim() === saved.trim()}
          onPress={() => void save()}
        />
      </View>
      <Group>
        <ListRow title="Recorded" value={dateTime(item.data.startedAt)} chevron={false} />
        <ListRow
          title="Share a link"
          icon="link"
          iconTone="info"
          onPress={() => link.share([id], name || title)}
        />
        <ListRow
          title="Delete"
          icon="trash"
          iconTone="danger"
          tone="danger"
          chevron={false}
          onPress={remove}
        />
      </Group>
      {rename.error || drop.error || link.error ? (
        <View style={{ paddingHorizontal: GUTTER }}>
          <Refusal>{rename.error ?? drop.error ?? link.error}</Refusal>
        </View>
      ) : null}
    </ScrollView>
  );
}
