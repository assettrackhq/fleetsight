// Everything the install holds as video, in the three ways a person comes looking: what was saved,
// what is still being pulled off a camera, and what has been handed to someone outside.
import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { FlatList, RefreshControl, ScrollView, View } from 'react-native';
import { useAccess } from '@/api/access';
import { usePoll, useSend } from '@/api/hooks';
import type { SdRequest, ShareLink } from '@/api/schema';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { MEDIA_SOURCE, mediaTitle, PULL_STATUS } from '@/domain/meta';
import { go } from '@/flows/go';
import { useDebounced } from '@/lib/debounced';
import { feel } from '@/lib/feel';
import { bytes, dateTime, duration, time } from '@/lib/format';
import { usePaged, usePaging } from '@/lib/pages';
import { type MediaVisibility, storyHeld, visibleMedia } from '@/media/retention';
import { to } from '@/navigation/routes';
import { GUTTER, SPACE, useTheme } from '@/theme';
import {
  ask,
  Busy,
  Button,
  Empty,
  Group,
  Icon,
  ListRow,
  Pill,
  Refusal,
  RowDivider,
  Search,
  Segments,
  Tap,
} from '@/ui';

type Shelf = 'saved' | 'pulled' | 'shared';
const SHELVES: { value: Shelf; label: string }[] = [
  { value: 'saved', label: 'Saved' },
  { value: 'pulled', label: 'Pulled' },
  { value: 'shared', label: 'Shared' },
];

function Saved({ header }: { header: React.ReactElement }) {
  const { c } = useTheme();
  const { readerTimezone } = useSession();
  const zone = readerTimezone ?? undefined;
  const [q, setQ] = useState('');
  const settled = useDebounced(q, LIMITS.searchPauseMs).trim();
  const paging = usePaging(settled);
  const [visibility, setVisibility] = useState<MediaVisibility>('all');
  const totals = usePoll('/v1/media/held');
  const load = usePoll('/v1/media', {
    query: {
      page: String(paging.page),
      pageSize: String(LIMITS.pageSize),
      ...(settled ? { q: settled } : {}),
    },
  });
  const { rows, more, pulling, pull, next } = usePaged(
    paging,
    load,
    (answer) => answer.media,
    (item) => item.id,
  );
  const visible = visibleMedia(rows, visibility);
  return (
    <FlatList
      data={visible}
      keyExtractor={(item) => item.id}
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={<RefreshControl refreshing={pulling} onRefresh={pull} />}
      ListHeaderComponent={
        <View style={{ gap: SPACE.md }}>
          {header}
          <View style={{ paddingHorizontal: GUTTER, paddingBottom: SPACE.sm, gap: SPACE.md }}>
            <Search value={q} onChangeText={setQ} placeholder="Name of a story" />
            <Segments
              choices={[
                { value: 'all', label: 'All' },
                { value: 'held', label: 'Held' },
              ]}
              chosen={visibility}
              onChoose={setVisibility}
              label="Retention filter"
            />
            {totals.data ? (
              <ListRow
                title="Held files on this install"
                value={`${totals.data.held} · ${bytes(totals.data.sizeBytes)}`}
                chevron={false}
              />
            ) : null}
            {visibility === 'held' ? (
              <ListRow
                title="Showing held stories on loaded pages"
                subtitle="Load more to include earlier stories; the totals above cover the whole install."
                chevron={false}
              />
            ) : null}
          </View>
          <Refusal>{load.error}</Refusal>
          <Refusal>{totals.error}</Refusal>
        </View>
      }
      ItemSeparatorComponent={RowDivider}
      ListEmptyComponent={
        load.error ? undefined : load.loading ? (
          <Busy />
        ) : visibility === 'held' ? (
          <Empty icon="lock">No held stories on the loaded pages.</Empty>
        ) : (
          <Empty icon="film">Nothing saved yet. Record from Live or pull from an SD card.</Empty>
        )
      }
      ListFooterComponent={
        more ? <Button label="Load more" kind="plain" onPress={next} /> : undefined
      }
      onEndReachedThreshold={0.5}
      onEndReached={next}
      renderItem={({ item }) => {
        const source = MEDIA_SOURCE[item.source];
        return (
          <View style={{ backgroundColor: c.card }}>
            <ListRow
              title={mediaTitle(item)}
              subtitle={`${dateTime(item.startedAt, zone)} · ${duration(item.durationMs)} · ${bytes(item.sizeBytes)}`}
              icon={source.icon}
              iconTone={source.tone}
              trailing={
                <View style={{ flexDirection: 'row', gap: SPACE.xs }}>
                  {storyHeld(item) ? <Pill label="Held" tone="warning" icon="lock.fill" /> : null}
                  {item.shared ? <Pill label="Shared" tone="info" icon="link" /> : null}
                </View>
              }
              onPress={go({ pathname: '/media/[id]', params: { id: item.id } })}
            />
          </View>
        );
      }}
    />
  );
}

function Pulled() {
  const { readerTimezone } = useSession();
  const zone = readerTimezone ?? undefined;
  const paging = usePaging('pulled');
  const load = usePoll('/v1/sd/requests', {
    query: { page: String(paging.page), pageSize: String(LIMITS.pageSize) },
  });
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

  const choose = (request: SdRequest) => {
    const first = request.mediaIds[0];
    const picks = [
      ...(first
        ? [
            {
              label: 'Watch',
              run: go({ pathname: '/media/[id]', params: { id: first } }),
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
  const refusal = load.error ?? retry.error ?? drop.error;
  return (
    <Group note="A camera that is offline is asked again as soon as it dials in.">
      <Refusal>{refusal}</Refusal>
      {refusal || requests.length > 0 ? null : <Empty icon="sdcard">No pulls asked for.</Empty>}
      {requests.map((request) => {
        const state = PULL_STATUS[request.status];
        return (
          <ListRow
            key={request.id}
            title={request.vehicleName}
            subtitle={`${dateTime(request.from, zone)}–${time(request.to, zone)} · ch ${request.channels.join(', ')}`}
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

export function Shared() {
  const { readerTimezone } = useSession();
  const { can } = useAccess();
  const zone = readerTimezone ?? undefined;
  const paging = usePaging('shared');
  const load = usePoll('/v1/media/shares', {
    query: { page: String(paging.page), pageSize: String(LIMITS.pageSize) },
  });
  const revoke = useSend('delete', '/v1/media/shares/{id}');
  const { rows, more, reload, next } = usePaged(
    paging,
    load,
    (answer) => answer.links,
    (link) => link.id,
  );
  const choose = (link: ShareLink) =>
    ask(
      link.mediaName,
      [{ label: 'Revoke the link', destructive: true }],
      async (at) => {
        if (at !== 0) return;
        if ((await revoke.send({ params: { id: link.id } })) === null) return feel.refused();
        feel.done();
        reload();
      },
      'Whoever has it can no longer watch.',
    );

  if (load.loading) return <Busy />;
  const refusal = load.error ?? revoke.error;
  const now = Date.now();
  return (
    <Group note="A link's password is shown once when it is made. If it is lost, it cannot be recovered. Revoked and expired links stay in this history.">
      <Refusal>{refusal}</Refusal>
      {load.data ? (
        <ListRow
          title={`${load.data.active} active of ${load.data.total} ${load.data.total === 1 ? 'link' : 'links'} ever made`}
          subtitle="Both counts cover every link the install keeps, not just this page."
          chevron={false}
        />
      ) : null}
      {refusal || rows.length > 0 ? null : <Empty icon="link">No links have ever been made.</Empty>}
      {rows.map((link) => {
        // Revocation remains visible even when the original expiry is later than the revocation.
        const state = link.revokedAt
          ? { label: `Revoked ${dateTime(link.revokedAt, zone)}`, active: false }
          : new Date(link.expiresAt).getTime() <= now
            ? { label: `Expired ${dateTime(link.expiresAt, zone)}`, active: false }
            : { label: `Open until ${dateTime(link.expiresAt, zone)}`, active: true };
        const canRevoke = state.active && can('media.share');
        return (
          <ListRow
            key={link.id}
            title={link.mediaName}
            subtitle={`${state.label} · opened ${link.opens}×`}
            icon="link"
            iconTone={state.active ? 'info' : 'neutral'}
            chevron={canRevoke}
            onPress={canRevoke ? () => choose(link) : undefined}
          />
        );
      })}
      {more ? <Button label="Load more" kind="plain" onPress={next} /> : null}
    </Group>
  );
}

export default function Videos() {
  const { shelf: requested } = useLocalSearchParams<{ shelf?: string }>();
  const initial: Shelf = requested === 'pulled' || requested === 'shared' ? requested : 'saved';
  const [shelf, setShelf] = useState<Shelf>(initial);
  useEffect(() => {
    if (requested === 'pulled' || requested === 'shared' || requested === 'saved')
      setShelf(requested);
  }, [requested]);
  const header = (
    <View style={{ paddingHorizontal: GUTTER, paddingTop: SPACE.md }}>
      <Segments choices={SHELVES} chosen={shelf} onChoose={setShelf} label="Shelf" />
    </View>
  );
  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          title: 'Videos',
          headerRight: () => (
            <Tap onPress={go(to('mediaSearch'))} label="Search media">
              <Icon name="magnifyingglass" size={22} tone="accent" />
            </Tap>
          ),
        }}
      />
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
