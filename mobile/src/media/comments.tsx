import { useState } from 'react';
import { useLoad, useSend } from '@/api/hooks';
import { feel } from '@/lib/feel';
import { Busy, Refusal } from '@/ui';
import { Thread } from '@/ui/event';
import { postMediaComment } from './comment';

export function MediaComments({
  id,
  zone,
  canWrite,
}: {
  id: string;
  zone?: string;
  canWrite: boolean;
}) {
  const thread = useLoad('/v1/media/{id}/comments', { params: { id } });
  const say = useSend('post', '/v1/media/{id}/comments');
  const [draft, setDraft] = useState('');

  const comment = async () => {
    const body = draft.trim();
    if (!body) return;
    const sent = await postMediaComment(
      draft,
      (body) => say.send({ params: { id }, body: { body } }),
      () => {
        setDraft('');
        thread.reload();
      },
    );
    // Keep the exact draft, including its leading and trailing whitespace, after a refused send.
    if (!sent && draft.trim()) feel.refused();
  };

  if (thread.loading) return <Busy label="Reading the thread…" />;
  if (!thread.data) return <Refusal inset>{thread.error ?? 'The thread is unavailable.'}</Refusal>;
  return (
    <Thread
      zone={zone}
      entries={thread.data.comments}
      draft={draft}
      onDraft={setDraft}
      onPost={() => void comment()}
      busy={say.busy}
      error={say.error}
      canWrite={canWrite}
    />
  );
}
