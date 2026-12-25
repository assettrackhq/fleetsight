// One item from the library: watch it, name the story it tells, share it, or delete it.
import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useAccess } from '@/api/access';
import { readFailure } from '@/api/failure';
import { useLoad, useSend } from '@/api/hooks';
import type { MediaItem, MediaRow } from '@/api/schema';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { mediaTitle } from '@/domain/meta';
import { feel } from '@/lib/feel';
import { dateTime } from '@/lib/format';
import { Clip, useShareLink } from '@/media';
import { useBack } from '@/navigation/back';
import { RecordMissing } from '@/navigation/RecordMissing';
import { to } from '@/navigation/routes';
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
  Page,
  Refusal,
  Segments,
} from '@/ui';

const filesOf = (item: MediaItem): MediaRow[] => (item.parts?.length ? item.parts : [item]);
const waiting = (item: MediaItem) => filesOf(item).some((file) => file.status === 'pending');
const fileLabel = (file: MediaRow) => (file.channel === null ? 'File' : `Channel ${file.channel}`);

/** The library item once it has loaded, so the name field starts from the title it holds. */
function Item({ id, item }: { id: string; item: MediaItem }) {
  const files = filesOf(item);
  const shareable = files.filter((file) => file.status !== 'gone');
  const [name, setName] = useState(item.title ?? '');
  const [saved, setSaved] = useState(item.title ?? '');
  const [shown, setShown] = useState(
    (files.find((file) => file.status === 'ready') ?? files[0])?.id ?? id,
  );
  const chosen =
    files.find((file) => file.id === shown) ??
    files.find((file) => file.status === 'ready') ??
    files[0];
  const rename = useSend('patch', '/v1/media/{id}');
  const drop = useSend('delete', '/v1/media/{id}');
  const link = useShareLink();
  const access = useAccess();
  const { readerTimezone } = useSession();
  const title = mediaTitle(item);
  const back = useBack('/videos');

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
        back();
      },
      'It is gone for everyone on the install, and links to it stop working.',
    );

  return (
    <Page>
      <Stack.Screen options={{ title }} />
      <Inset gap={SPACE.md}>
        {!chosen ? null : chosen.status === 'pending' ? (
          <Empty icon="hourglass">The file is still on its way from the camera.</Empty>
        ) : chosen.status === 'gone' ? (
          <Empty icon="trash">This file is no longer on the install.</Empty>
        ) : (
          <Clip key={chosen.id} mediaId={chosen.id} kind={chosen.kind} />
        )}
        {files.length > 1 ? (
          <Segments
            choices={files.map((file) => ({ value: file.id, label: fileLabel(file) }))}
            chosen={chosen?.id ?? id}
            onChoose={setShown}
            label="Camera"
          />
        ) : null}
      </Inset>
      {access.can('card.write') ? (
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
      ) : null}
      <Group>
        <ListRow
          title="Recorded"
          value={dateTime(item.startedAt, readerTimezone ?? undefined)}
          chevron={false}
        />
        {shareable.length > 0 && access.can('media.share') ? (
          <ListRow
            title="Share a link"
            icon="link"
            iconTone="info"
            onPress={() =>
              link.share(
                shareable.map((file) => file.id),
                name || title,
              )
            }
          />
        ) : null}
        {access.can('media.delete') ? (
          <ListRow
            title="Delete"
            icon="trash"
            iconTone="danger"
            tone="danger"
            chevron={false}
            onPress={remove}
          />
        ) : null}
      </Group>
      <Refusal inset>{rename.error ?? drop.error ?? link.error ?? access.error}</Refusal>
    </Page>
  );
}

export default function MediaScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  // A story still receiving a file is watched until it lands; a ready one is read once.
  const item = useLoad('/v1/media/{id}', {
    params: { id },
    every: (held) => (held && waiting(held) ? LIMITS.pollMs : undefined),
  });
  if (item.data) return <Item id={id} item={item.data} />;
  if (!item.error) return <Busy label="Finding the video…" />;
  return (
    <RecordMissing fallback={to('videos')}>{readFailure(item.error, item.cause)}</RecordMissing>
  );
}
