import { can } from '@/access';
import { api, type Me, type StoryComments, useLoad, useSend } from '@/api';
import { Thread } from '@/components/domain/Thread';
import { Problem } from '@/components/ui/notice';

/** The story's thread: the event's when it is one, so a comment shows in both places. */
export function StoryThread({ id, me }: { id: string; me: Me }) {
  const { data, reload, error: loadError } = useLoad<StoryComments>(`/media/${id}/comments`);
  const { send, busy, error } = useSend();
  return (
    <>
      <Problem error={error ?? loadError} />
      <Thread
        comments={data?.comments ?? []}
        you={me.name}
        mayWrite={can(me, 'card.write')}
        busy={busy}
        onPost={async (body) => {
          if ((await send(() => api.post(`/media/${id}/comments`, { body }))) === undefined)
            return false;
          reload();
          return true;
        }}
      />
    </>
  );
}
