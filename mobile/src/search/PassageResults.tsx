// A passage answer is kept apart from the next draft; a server refusal is not an empty result.
import { useAccess } from '@/api/access';
import { ApiError } from '@/api/client';
import { readFailure } from '@/api/failure';
import type { Pass, Unit } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { usableChannels } from '@/domain/channels';
import { around } from '@/domain/find';
import { go } from '@/flows/go';
import { dateTime, shortDistance, speed } from '@/lib/format';
import { PULL_LANDS, usePullClip } from '@/media';
import { to } from '@/navigation/routes';
import { Busy, Button, Empty, Group, Inset, ListRow, Refusal, Txt, unitTitle } from '@/ui';
import type { usePassage } from './passageState';

export function PassageResults({ find }: { find: ReturnType<typeof usePassage> }) {
  if (find.cancelled) {
    return <Empty icon="magnifyingglass">Search cancelled. Your question is still here.</Empty>;
  }
  if (!find.question) return null;
  if (find.read.loading || find.read.pending) return <Busy label="Finding passages…" />;
  if (find.read.error) {
    const invalid = find.read.cause instanceof ApiError && find.read.cause.status === 400;
    return (
      <Inset gap={12}>
        <Refusal>
          {invalid
            ? `The install refused this place or search window. ${find.read.error}`
            : readFailure(find.read.error, find.read.cause)}
        </Refusal>
        <Button label="Try this search again" kind="tinted" onPress={find.retry} />
      </Inset>
    );
  }
  const answer = find.current;
  if (!answer) return null;
  const units = new Map(find.units.data?.vehicles.map((unit) => [unit.id, unit]));
  return (
    <Group
      title={`${answer.passes.length} ${answer.passes.length === 1 ? 'passage' : 'passages'}`}
      note={`Within ${shortDistance(find.question.radiusM, find.measurement)} of the chosen place.`}
    >
      {answer.passes.length === 0 ? (
        <Empty icon="mappin.slash">Nobody came inside the ring in that window.</Empty>
      ) : null}
      {answer.passes.map((pass) => (
        <PassRow
          key={`${pass.vehicleId}-${pass.at}-${pass.metres}-${pass.position?.speed}`}
          pass={pass}
          unit={units.get(pass.vehicleId)}
          zone={find.readerTimezone ?? undefined}
          units={find.measurement}
        />
      ))}
    </Group>
  );
}

export function PassRow({
  unit,
  pass,
  units,
  zone,
}: {
  unit: Unit | undefined;
  pass: Pass;
  units: Parameters<typeof speed>[1];
  zone?: string;
}) {
  const clip = usePullClip();
  const access = useAccess();
  const channels = unit ? usableChannels(unit).map(({ n }) => n) : [];
  const canPull = access.can('sd.request');
  const get = async () => {
    if (!unit || !canPull || channels.length === 0) return;
    await clip.pull({ vehicleId: unit.id, channels, ...around(pass.at, LIMITS.clipPadS) });
  };
  return (
    <>
      <ListRow
        title={unit ? unitTitle(unit) : 'Unit is no longer in this fleet'}
        subtitle={`${dateTime(pass.at, zone)} · ${shortDistance(pass.metres, units)} · ${speed(pass.position.speed, units)}`}
        icon="car.fill"
        iconTone="info"
        onPress={unit ? go(to('unit', { id: unit.id })) : undefined}
        chevron={Boolean(unit)}
      />
      <Inset gap={8}>
        {canPull && channels.length > 0 ? (
          <Button
            label={clip.asked ? 'Clip asked' : 'Get clip'}
            kind="tinted"
            busy={clip.busy}
            disabled={clip.asked || clip.busy}
            onPress={() => void get()}
          />
        ) : null}
        {clip.asked ? (
          <>
            <Txt face="footnote" tone="muted">
              Asked the SD card. {PULL_LANDS}
            </Txt>
            <Button
              label="Open pulled clips"
              kind="plain"
              onPress={go(to('videos', { shelf: 'pulled' }))}
            />
          </>
        ) : null}
        <Refusal>{clip.error}</Refusal>
      </Inset>
    </>
  );
}
