// Everything the install holds as video, in the three ways a person comes looking: what was saved,
// what is still being pulled off a camera, and what has been handed to someone outside.
import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { FlatList, RefreshControl, ScrollView, View } from 'react-native';
import { usePoll, useSend } from '@/api/hooks';
import type { MediaItem, SdRequest, ShareLink } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { MEDIA_SOURCE, mediaTitle, PULL_STATUS } from '@/domain/meta';
import { feel } from '@/lib/feel';
import { bytes, dateTime, duration, time } from '@/lib/format';
import { useAppended } from '@/lib/pages';
import { usePull } from '@/lib/pull';
import { GUTTER, SPACE, useTheme } from '@/theme';
import {
  ask,
  Busy,
  Empty,
  Group,
  ListRow,
  Pill,
  Refusal,
  RowDivider,
  Search,
  Segments,
} from '@/ui';

type Shelf = 'saved' | 'pulled' | 'shared';
const SHELVES: { value: Shelf; label: string }[] = [
  { value: 'saved', label: 'Saved' },
  { value: 'pulled', label: 'Pulled' },
  { value: 'shared', label: 'Shared' },
];

const open = (item: MediaItem) => {
  feel.select();
  router.push({ pathname: '/media/[id]', params: { id: item.id } });
};

function Saved({ header }: { header: React.ReactElement }) {
  const { c } = useTheme();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const load = usePoll('/v1/media', {
    query: {
      page: String(page),
      pageSize: String(LIMITS.pageSize),
      ...(q.trim() ? { q: q.trim() } : {}),
    },
  });
  const { rows, more } = useAppended(load.data, load.data?.media, (item) => item.id, q);
  const { pulling, pull } = usePull(load);
  return (
    <FlatList
      data={rows}
      keyExtractor={(item) => item.id}
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={<RefreshControl refreshing={pulling} onRefresh={pull} />}
      ListHeaderComponent={
        <View style={{ gap: SPACE.md }}>
          {header}
          <View style={{ paddingHorizontal: GUTTER, paddingBottom: SPACE.sm }}>
            <Search
              value={q}
              onChangeText={(text) => {
                setQ(text);
                setPage(1);
              }}
              placeholder="Name of a story"
            />
          </View>
          {load.error ? <Refusal>{load.error}</Refusal> : null}
        </View>
      }
      ItemSeparatorComponent={RowDivider}
      ListEmptyComponent={
        load.loading ? (
          <Busy />
        ) : (
          <Empty icon="film">Nothing saved yet. Record from Live or pull from an SD card.</Empty>
        )
      }
      onEndReachedThreshold={0.5}
      onEndReached={() => more && setPage((n) => n + 1)}
      renderItem={({ item }) => {
        const source = MEDIA_SOURCE[item.source];
        return (
          <View style={{ backgroundColor: c.card }}>
            <ListRow
              title={mediaTitle(item)}
              subtitle={`${dateTime(item.startedAt)} · ${duration(item.durationMs)} · ${bytes(item.sizeBytes)}`}
              icon={source.icon}
              iconTone={source.tone}
              trailing={item.shared ? <Pill label="Shared" tone="info" icon="link" /> : null}
              onPress={() => open(item)}
            />
          </View>
        );
      }}
    />
  );
}

function Pulled() {
  const load = usePoll('/v1/sd/requests');
  const retry = useSend('post', '/v1/sd/requests/{id}/retry');
  const drop = useSend('delete', '/v1/sd/requests/{id}');
  const act = async (went: Promise<unknown>) => {
    if ((await went) === null) return feel.refused();
    feel.done();
    load.reload();
  };

  const choose = (request: SdRequest) => {
    const first = request.mediaIds[0];
    const picks = [
      ...(first
        ? [
            {
              label: 'Watch',
              run: () =>
                router.push({
                  pathname: '/media/[id]',
                  params: {
                    id: first,
                    title: request.vehicleName,
                    name: '',
                    at: request.from,
                    ready: 'true',
                  },
                }),
            },
          ]
        : []),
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
      picks,
      (at) => (at === null ? undefined : picks[at]?.run()),
      request.error ?? undefined,
    );
  };

  if (load.loading) return <Busy />;
  const requests = load.data?.requests ?? [];
  return (
    <Group note="A camera that is offline is asked again as soon as it dials in.">
      {load.error || retry.error || drop.error ? (
        <Refusal>{load.error ?? retry.error ?? drop.error}</Refusal>
      ) : null}
      {requests.length === 0 ? <Empty icon="sdcard">No pulls asked for.</Empty> : null}
      {requests.map((request) => {
        const state = PULL_STATUS[request.status];
        return (
          <ListRow
            key={request.id}
            title={request.vehicleName}
            subtitle={`${dateTime(request.from)}–${time(request.to)} · ch ${request.channels.join(', ')}`}
            icon={state.icon}
            iconTone={state.tone}
            value={
              request.status === 'running' ? `${Math.round(request.progress * 100)}%` : state.label
            }
            onPress={() => choose(request)}
          />
        );
      })}
    </Group>
  );
}

function Shared() {
  const load = usePoll('/v1/media/shares');
  const revoke = useSend('delete', '/v1/media/shares/{id}');
  const choose = (link: ShareLink) =>
    ask(
      link.mediaName,
      [{ label: 'Close the link', destructive: true }],
      async (at) => {
        if (at !== 0) return;
        if ((await revoke.send({ params: { id: link.id } })) === null) return feel.refused();
        feel.done();
        load.reload();
      },
      'Whoever has it can no longer watch.',
    );

  if (load.loading) return <Busy />;
  const now = Date.now();
  const links = (load.data?.links ?? []).filter(
    (link) => !link.revokedAt && new Date(link.expiresAt).getTime() > now,
  );
  return (
    <Group note="Links that were closed or ran out are left off.">
      {load.error || revoke.error ? <Refusal>{load.error ?? revoke.error}</Refusal> : null}
      {links.length === 0 ? <Empty icon="link">Nothing is shared right now.</Empty> : null}
      {links.map((link) => (
        <ListRow
          key={link.id}
          title={link.mediaName}
          subtitle={`Open until ${dateTime(link.expiresAt)} · opened ${link.opens}×`}
          icon="link"
          iconTone="info"
          onPress={() => choose(link)}
        />
      ))}
    </Group>
  );
}

export default function Videos() {
  const [shelf, setShelf] = useState<Shelf>('saved');
  const header = (
    <View style={{ paddingHorizontal: GUTTER, paddingTop: SPACE.md }}>
      <Segments choices={SHELVES} chosen={shelf} onChoose={setShelf} label="Shelf" />
    </View>
  );
  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: 'Videos' }} />
      {shelf === 'saved' ? (
        <Saved header={header} />
      ) : (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ gap: SPACE.lg, paddingBottom: SPACE.xxl }}
        >
          {header}
          {shelf === 'pulled' ? <Pulled /> : <Shared />}
        </ScrollView>
      )}
    </View>
  );
}
