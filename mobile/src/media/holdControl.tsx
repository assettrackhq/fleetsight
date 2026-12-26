import { useState } from 'react';
import { ApiError, call } from '@/api/client';
import { useSend } from '@/api/hooks';
import type { MediaItem } from '@/api/schema';
import { useSession } from '@/api/session';
import { feel } from '@/lib/feel';
import { Group, ListRow, Refusal } from '@/ui';
import {
  applyReturnedMedia,
  fileLabel,
  heldNow,
  holdMessage,
  mediaFiles,
  missingMessage,
  releaseMessage,
} from './retention';

/** Holds and releases are one write followed by an exact read; counts never invent file winners. */
export function MediaHold({
  id,
  item,
  zone,
  onItem,
}: {
  id: string;
  item: MediaItem;
  zone?: string;
  onItem: (item: MediaItem) => void;
}) {
  const files = mediaFiles(item);
  const active = files.some((file) => heldNow(file));
  const { base, phase, lost } = useSession();
  const hold = useSend('post', '/v1/media/hold');
  const release = useSend('post', '/v1/media/release');
  const [action, setAction] = useState<'hold' | 'release'>('hold');
  const [note, setNote] = useState<string | null>(null);
  const [resultError, setResultError] = useState<string | null>(null);
  const busy = hold.busy || release.busy;
  const writeError = action === 'hold' ? hold.error : release.error;
  // The server names no id in "no such clip". A one-file story has one real last-known identifier;
  // a multi-file failure stays unidentified instead of borrowing the route id or another camera.
  const only = files.length === 1 ? files[0] : undefined;
  const brief = writeError && only ? `${fileLabel(only)}: ${writeError}` : writeError;

  const change = async () => {
    const next = active ? ('release' as const) : ('hold' as const);
    setAction(next);
    setNote(null);
    setResultError(null);
    if (phase !== 'in' || !base) {
      setResultError('Sign in to change media holds. The details on screen were not changed.');
      feel.refused();
      return;
    }
    const ids = files.map((file) => file.id);
    const answer =
      next === 'hold' ? await hold.send({ body: { ids } }) : await release.send({ body: { ids } });
    if (answer === null) {
      feel.refused();
      return;
    }
    try {
      const returned = await call(base, 'get', '/v1/media/{id}', { params: { id } });
      const applied = applyReturnedMedia(item, returned);
      onItem(applied.item);
      const outcome =
        'held' in answer ? holdMessage(files, answer, zone) : releaseMessage(files, answer);
      setNote(`${outcome}${missingMessage(applied.missing)}`);
      feel.done();
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) lost();
      const detail = reason instanceof Error ? reason.message : String(reason);
      setResultError(
        `The install accepted the ${next}, but its current story could not be read. The details on screen were not changed. ${detail}`,
      );
      feel.refused();
    }
  };

  return (
    <Group
      title="Retention"
      note={note ?? 'The follow-up read decides which files show a hold or a release.'}
    >
      <ListRow
        title={busy ? 'Changing holds…' : active ? 'Release all holds' : 'Hold all files'}
        subtitle={
          active
            ? 'Retention can take the files after the install confirms the release.'
            : 'The install chooses the hold duration; no file is promised to be kept forever.'
        }
        icon={active ? 'lock.open' : 'lock.fill'}
        iconTone="warning"
        chevron={false}
        onPress={busy ? undefined : () => void change()}
      />
      <Refusal>{resultError ?? brief}</Refusal>
    </Group>
  );
}
