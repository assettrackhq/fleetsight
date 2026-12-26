import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { ApiError } from '@/api/client';
import { useLoad } from '@/api/hooks';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { bytes, dateTime, dayChoices, dayStamp, dayWindow } from '@/lib/format';
import { dayParam } from '@/navigation/params';
import { CardClips, RecordingRefusal } from '@/recordings/sections';
import {
  FrameFormatError,
  readFailure,
  readFrame,
  type Frame as Still,
  secondAt,
  wallClock,
} from '@/recordings/state';
import { SPACE } from '@/theme';
import {
  Busy,
  Button,
  Chips,
  Empty,
  Field,
  Frame,
  Group,
  Inset,
  ListRow,
  Page,
  Refusal,
  Txt,
} from '@/ui';
import { FrameImage } from './parts';

type Request = { channel: number; at: string; attempt: number; owner: string };
const nameOf = (unit: { channels: { name: string }[] }, channel: number) =>
  unit.channels[channel - 1]?.name ?? `Channel ${channel}`;

export default function Recordings() {
  const { id, day: linkedDay } = useLocalSearchParams<{ id: string; day?: string | string[] }>();
  const { base, lost, readerTimezone } = useSession();
  const zone = readerTimezone ?? undefined;
  const today = dayStamp(0, zone);
  const recent = useMemo(() => dayChoices(LIMITS.historyDays, zone, today), [zone, today]);
  const selected = dayParam(
    linkedDay,
    recent.map((choice) => choice.value),
    today,
  );
  const choices = recent.some((choice) => choice.value === selected)
    ? recent
    : [...recent, { value: selected, label: selected }];
  const [day, setDay] = useState(selected);
  useEffect(() => {
    setDay(selected);
    if (linkedDay !== selected) router.setParams({ day: selected });
  }, [selected, linkedDay]);
  const unit = useLoad('/v1/vehicles/{id}', { params: { id }, resetOnKeyChange: true });
  const window = dayWindow(day, zone);
  const card = useLoad('/v1/vehicles/{vehicleId}/sd', {
    params: { vehicleId: id },
    query: window,
    resetOnKeyChange: true,
  });
  const actual = unit.data;
  const [selection, setSelection] = useState<{ unit: string; channel: number | null }>({
    unit: id,
    channel: 1,
  });
  const channel = selection.unit === id ? selection.channel : null;
  const selectedChannel = actual?.channels.length
    ? channel !== null && actual.channels[channel - 1]
      ? channel
      : 1
    : null;
  useEffect(() => {
    setSelection((previous) =>
      previous.unit === id && previous.channel === selectedChannel
        ? previous
        : { unit: id, channel: selectedChannel },
    );
  }, [id, selectedChannel]);
  const owner = `${id}/${zone ?? ''}/${day}/${selectedChannel ?? 'none'}`;
  const [clock, setClock] = useState(() => wallClock(new Date().toISOString(), zone));
  const [requested, setRequested] = useState<Request | null>(null);
  const [still, setStill] = useState<Still | null>(null);
  const [busy, setBusy] = useState(false);
  const [cause, setCause] = useState<unknown>(null);

  // A changed unit, zone, day or channel withdraws its read and every returned byte immediately.
  // biome-ignore lint/correctness/useExhaustiveDependencies: selection identity cancels the old still even though it is not read inside
  useEffect(() => {
    setRequested(null);
    setStill(null);
    setCause(null);
    setBusy(false);
  }, [id, day, selectedChannel, zone]);
  useEffect(() => {
    if (requested === null || requested.owner !== owner) return;
    const mine = new AbortController();
    // A replacement's cleanup aborts the old request, not the new one's visible pending state.
    setBusy(true);
    setStill(null);
    setCause(null);
    readFrame(base, id, requested.channel, requested.at, mine.signal)
      .then((answer) => {
        if (!mine.signal.aborted) setStill(answer);
      })
      .catch((reason: unknown) => {
        if (mine.signal.aborted) return;
        setCause(reason);
        if (reason instanceof ApiError && reason.status === 401) lost();
      })
      .finally(() => {
        if (!mine.signal.aborted) setBusy(false);
      });
    return () => {
      mine.abort();
    };
  }, [base, id, lost, owner, requested]);

  const resetFrame = () => {
    setRequested(null);
    setStill(null);
    setCause(null);
    setBusy(false);
  };
  const read = () => {
    if (busy || selectedChannel === null || !actual?.channels[selectedChannel - 1]) return;
    setStill(null);
    const at = secondAt(day, clock, zone);
    if (at === null) {
      setRequested(null);
      setBusy(false);
      setCause(new Error('Use a local time in HH:mm:ss format.'));
      return;
    }
    setCause(null);
    setBusy(true);
    setRequested((previous) => ({
      channel: selectedChannel,
      at,
      attempt: (previous?.attempt ?? 0) + 1,
      owner,
    }));
  };
  if ((unit.loading && !unit.data) || unit.pending) return <Busy label="Reading unit…" />;
  if (!unit.data || unit.error) {
    return (
      <Page>
        <RecordingRefusal failure={readFailure(unit.cause, 'unit')} onRetry={unit.reload} />
      </Page>
    );
  }
  const current = unit.data;
  const failure =
    cause && (!requested || requested.owner === owner)
      ? cause instanceof ApiError || cause instanceof FrameFormatError || !(cause instanceof Error)
        ? readFailure(cause, 'still')
        : { title: 'The still could not be read.', reason: cause.message }
      : null;

  return (
    <Page>
      <Stack.Screen options={{ title: 'Recordings' }} />
      <Chips
        choices={choices}
        chosen={day}
        label="Recordings day"
        onChoose={(picked) => {
          const next = picked ?? today;
          setDay(next);
          resetFrame();
          router.setParams({ day: next });
        }}
      />
      <Inset gap={SPACE.sm}>
        <Txt face="title2" heading>
          {current.name}
        </Txt>
        <Txt face="footnote" tone="muted">
          Card clips for {day} in {readerTimezone ?? 'the phone time zone'}. Only sizes returned for
          this day enter the total.
        </Txt>
      </Inset>
      {card.pending ? (
        <Busy label="Reading SD card…" />
      ) : card.error || !card.data ? (
        <Inset>
          <RecordingRefusal
            failure={readFailure(card.cause ?? card.error, 'card')}
            onRetry={card.reload}
          />
        </Inset>
      ) : card.data.offline ? (
        <Empty icon="video.slash">
          Camera is offline. The card cannot be read until a connection returns. No recordings are
          shown.
        </Empty>
      ) : (
        <CardClips
          clips={card.data.clips}
          timezone={zone}
          onChoose={(nextChannel, nextClock) => {
            setSelection({ unit: id, channel: nextChannel });
            setClock(nextClock);
            resetFrame();
          }}
        />
      )}
      <Group
        title="Read a still"
        note="The install acquires and retains the returned JPEG. It is not a Live picture. Every signed-in role may attempt the read; the install answers per channel."
      >
        <ListRow title="Unit" value={current.name} chevron={false} />
        <ListRow
          title="Channel"
          value={
            current.channels.length === 0 ? 'None available' : nameOf(current, selectedChannel ?? 1)
          }
          chevron={false}
        />
      </Group>
      {current.channels.length === 0 ? (
        <Empty icon="camera">This unit has no camera channels. A still cannot be requested.</Empty>
      ) : (
        <>
          <Chips
            choices={current.channels.map((actual, index) => ({
              value: String(index + 1),
              label: actual.on ? actual.name : `${actual.name} · Off`,
            }))}
            chosen={String(selectedChannel)}
            label="Still channel"
            onChoose={(picked) => {
              if (picked !== null) setSelection({ unit: id, channel: Number(picked) });
            }}
          />
          <Inset gap={SPACE.md}>
            <Field
              label={`Local time (HH:mm:ss) · ${readerTimezone ?? 'phone time zone'}`}
              value={clock}
              keyboard="numbers-and-punctuation"
              placeholder="14:30:00"
              onChangeText={(next) => {
                setClock(next);
                resetFrame();
              }}
              onSubmitEditing={read}
            />
            <Button label="Read still" busy={busy} onPress={read} />
            {failure ? (
              secondAt(day, clock, zone) === null ? (
                <Refusal>Use a local time in HH:mm:ss format.</Refusal>
              ) : (
                <RecordingRefusal failure={failure} onRetry={read} />
              )
            ) : null}
            {still && requested && requested.owner === owner ? (
              <View role="group" accessibilityLabel="Returned still">
                <Txt face="headline" heading>
                  Returned JPEG
                </Txt>
                <Txt face="footnote" tone="muted">
                  {current.name} · {nameOf(current, requested.channel)} ·{' '}
                  {dateTime(requested.at, zone)}:{wallClock(requested.at, zone).slice(-2)}
                </Txt>
                <Frame height={240}>
                  <FrameImage
                    uri={still.uri}
                    label={`${current.name}, ${nameOf(current, requested.channel)}, ${wallClock(requested.at, zone)}, ${readerTimezone ?? 'phone time zone'}`}
                    onError={() => {
                      setStill(null);
                      setCause(
                        new Error('The returned JPEG cannot be displayed. No still is shown.'),
                      );
                    }}
                  />
                </Frame>
                <Txt face="footnote" tone="muted" tabular>
                  {bytes(still.byteCount)} returned by this read.
                </Txt>
              </View>
            ) : !busy && !failure ? (
              <Empty icon="camera">
                Choose a channel and local second, then Read still. Selecting a clip fills in its
                begin time.
              </Empty>
            ) : null}
          </Inset>
        </>
      )}
    </Page>
  );
}
