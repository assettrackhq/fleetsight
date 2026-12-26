// One story from the library: every camera's file, playback, discussion and the story's actions.
import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useAccess } from '@/api/access';
import { readFailure } from '@/api/failure';
import { useLoad, useSend } from '@/api/hooks';
import type { MediaItem } from '@/api/schema';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { mediaTitle } from '@/domain/meta';
import { feel } from '@/lib/feel';
import { dateTime } from '@/lib/format';
import { Clip, useShareLink } from '@/media';
import { MediaComments } from '@/media/comments';
import { FileDetails, fileLabel } from '@/media/files';
import { MediaHold } from '@/media/holdControl';
import { PackageSave } from '@/media/packageSave';
import { mediaFiles } from '@/media/retention';
import { ShareOptions } from '@/media/shareOptions';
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

const waiting = (item: MediaItem) => mediaFiles(item).some((file) => file.status === 'pending');

/** The library item once it has loaded, so the name field starts from the title it holds. */
function Item({
  id,
  item,
  onItem,
}: {
  id: string;
  item: MediaItem;
  onItem: (item: MediaItem) => void;
}) {
  const files = mediaFiles(item);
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
  const zone = readerTimezone ?? undefined;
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
        {!chosen ? (
          <Empty icon="film">This story has no files.</Empty>
        ) : (
          <Clip
            key={chosen.id}
            mediaId={chosen.id}
            kind={chosen.kind}
            contentType={chosen.contentType}
            status={chosen.status}
            label={files.length > 1 ? fileLabel(chosen) : undefined}
          />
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
        <ListRow title="Recorded" value={dateTime(item.startedAt, zone)} chevron={false} />
        {shareable.length > 0 && access.can('media.share') ? (
          <ShareOptions
            busy={link.busy}
            onShare={(preferences) =>
              link.share(
                shareable.map((file) => file.id),
                name || title,
                preferences,
              )
            }
          />
        ) : null}
        {chosen && access.can('media.download') ? <PackageSave file={chosen} /> : null}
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
      {access.can('media.hold') ? (
        <MediaHold id={id} item={item} zone={zone} onItem={onItem} />
      ) : null}
      <Refusal inset>{rename.error ?? drop.error ?? link.error ?? access.error}</Refusal>
      {files.map((file) => (
        <FileDetails
          key={file.id}
          file={file}
          zone={zone}
          canDownload={access.can('media.download')}
        />
      ))}
      <MediaComments id={id} zone={zone} canWrite={access.can('card.write')} />
    </Page>
  );
}

export default function MediaScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [result, setResult] = useState<{ base: MediaItem; item: MediaItem } | null>(null);
  // A story still receiving a file is watched until it lands; a ready one is read once.
  const item = useLoad('/v1/media/{id}', {
    params: { id },
    every: (held) => (held && waiting(held) ? LIMITS.pollMs : undefined),
  });
  // A later ordinary read supersedes the post-write result. Until then that exact returned object
  // stays on screen, including when a release leaves no held files behind.
  if (item.data) {
    const base = item.data;
    return (
      <Item
        key={id}
        id={id}
        item={result?.base === base ? result.item : base}
        onItem={(returned) => setResult({ base, item: returned })}
      />
    );
  }
  if (!item.error) return <Busy label="Finding the video…" />;
  return (
    <RecordMissing fallback={to('videos')}>{readFailure(item.error, item.cause)}</RecordMissing>
  );
}
