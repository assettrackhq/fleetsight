// Pulled lists real requests: filters use the server's groups/units, not local playback guesses.
import { useState } from 'react';
import { usePoll, useSend } from '@/api/hooks';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { PULL_STATUS } from '@/domain/meta';
import { go } from '@/flows/go';
import { feel } from '@/lib/feel';
import { dateTime, time } from '@/lib/format';
import { usePaged, usePaging } from '@/lib/pages';
import { PullFilterFields } from '@/media/PullFilterFields';
import {
  firstPullMedia,
  type PullRequestFilters,
  pullFilterKey,
  pullRequestQuery,
} from '@/media/pulls';
import { ask, Busy, Button, Empty, Group, ListRow, Refusal } from '@/ui';

export function Pulled() {
  const { readerTimezone } = useSession();
  const [filters, setFilters] = useState<PullRequestFilters>({});
  const paging = usePaging(pullFilterKey(filters));
  const load = usePoll('/v1/sd/requests', {
    query: pullRequestQuery(filters, paging.page, LIMITS.pageSize),
  });
  const units = usePoll('/v1/vehicles');
  const groups = usePoll('/v1/unit-groups');
  const retry = useSend('post', '/v1/sd/requests/{id}/retry');
  const drop = useSend('delete', '/v1/sd/requests/{id}');
  const {
    rows: requests,
    more,
    reload,
    next,
  } = usePaged(
    paging,
    load,
    (answer) => answer.requests,
    (request) => request.id,
  );

  const act = async (went: Promise<unknown>) => {
    if ((await went) === null) return feel.refused();
    feel.done();
    reload();
  };

  const choose = (request: (typeof requests)[number]) => {
    const first = firstPullMedia(request);
    const media = first
      ? [{ label: 'Watch', run: go({ pathname: '/media/[id]', params: { id: first } }) }]
      : [];
    const chooses = [
      ...media,
      ...(request.status === 'failed'
        ? [{ label: 'Try again', run: () => void act(retry.send({ params: { id: request.id } })) }]
        : []),
      {
        label: request.status === 'done' ? 'Remove from the list' : 'Cancel the pull',
        destructive: true,
        run: () => void act(drop.send({ params: { id: request.id } })),
      },
    ];
    ask(
      request.vehicleName,
      chooses,
      (at) => (at === null ? undefined : chooses[at]?.run()),
      request.error ??
        (first ? undefined : 'No stored media is attached yet; this pull cannot be watched.'),
    );
  };

  if (load.loading) return <Busy />;
  const refusal = load.error ?? retry.error ?? drop.error;
  return (
    <Group note="A camera that is offline is asked again as soon as it dials in.">
      <PullFilterFields
        filters={filters}
        change={setFilters}
        units={units.data}
        groups={groups.data}
      />
      <Refusal>{refusal}</Refusal>
      <Refusal>{units.error}</Refusal>
      <Refusal>{groups.error}</Refusal>
      {refusal || requests.length > 0 ? null : (
        <Empty icon="sdcard">No pulls match these filters.</Empty>
      )}
      {requests.map((request) => {
        const state = PULL_STATUS[request.status];
        return (
          <ListRow
            key={request.id}
            title={request.vehicleName}
            subtitle={`${dateTime(request.from, readerTimezone ?? undefined)}–${time(request.to, readerTimezone ?? undefined)} · ch ${request.channels.join(', ')}`}
            icon={state.icon}
            iconTone={state.tone}
            value={
              request.status === 'running' ? `${Math.round(request.progress * 100)}%` : state.label
            }
            progress={request.status === 'running' ? request.progress : undefined}
            onPress={() => choose(request)}
          />
        );
      })}
      {more ? <Button label="Load more" kind="plain" onPress={next} /> : null}
    </Group>
  );
}
