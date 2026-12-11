// One item from the library: watch it, name the story it tells, share it, or delete it.
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useLoad, useSend } from '@/api/hooks';
import type { MediaItem } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { mediaTitle } from '@/domain/meta';
import { feel } from '@/lib/feel';
import { dateTime } from '@/lib/format';
import { Clip, useShareLink } from '@/media';
import { SPACE } from '@/theme';
import {
  ask,
  Busy,
  Button,
  Empty,
  Field,
  Group,
  Inset,
  ListRow,
  Missing,
  Page,
  Refusal,
} from '@/ui';

/** The library item once it has loaded, so the name field starts from the title it holds. */
function Item({ id, item }: { id: string; item: MediaItem }) {
  const [name, setName] = useState(item.title ?? '');
  const [saved, setSaved] = useState(item.title ?? '');
  const rename = useSend('patch', '/v1/media/{id}');
  const drop = useSend('delete', '/v1/media/{id}');
  const link = useShareLink();
  const title = mediaTitle(item);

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

  return (
    <Page>
      <Stack.Screen options={{ title }} />
      <Inset>
        {item.status !== 'ready' ? (
          <Empty icon="hourglass">The file is still on its way from the camera.</Empty>
        ) : (
          <Clip mediaId={id} />
        )}
      </Inset>
      <Inset gap={SPACE.md}>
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
      </Inset>
      <Group>
        <ListRow title="Recorded" value={dateTime(item.startedAt)} chevron={false} />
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
      <Refusal inset>{rename.error ?? drop.error ?? link.error}</Refusal>
    </Page>
  );
}

export default function MediaScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  // A file still on its way is watched until it lands; a ready one is read once.
  const item = useLoad('/v1/media/{id}', {
    params: { id },
    every: (held) => (held && held.status !== 'ready' ? LIMITS.pollMs : undefined),
  });
  if (item.data) return <Item id={id} item={item.data} />;
  if (!item.error) return <Busy label="Finding the video…" />;
  return <Missing>{item.error}</Missing>;
}
